import SwiftUI
import WebKit
import PDFKit

// Die Heft-Oberfläche (web/) in einer Web-Ansicht – dieselbe wie am Mac.
// Swift spricht mit ihr über PadBridge („heft“) und meldet Ereignisse per
// window.HeftNative.emit(name, daten).

struct WebContainer: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebController { WebController() }
    func updateUIViewController(_ vc: WebController, context: Context) {}
}

final class WebController: UIViewController, PadHost, WKNavigationDelegate, WKUIDelegate, UIPencilInteractionDelegate {
    private(set) var webView: WKWebView!
    private var bridge: PadBridge!
    private var timer: Timer?
    var presenter: UIViewController? { self }
    private let focusPolicy = FocusPolicy()
    private(set) var pdfEditor: PadPDFEditor?
    private(set) var overlay: PadOverlay?

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(PadSchemeHandler(), forURLScheme: "heft")
        bridge = PadBridge(host: self)
        let ucc = WKUserContentController()
        ucc.addScriptMessageHandler(bridge, contentWorld: .page, name: "heft")
        // Die Oberfläche soll wissen, dass sie auf dem iPad läuft
        // Ist ein Apple Pencil gekoppelt? („Nur mit Apple Pencil zeichnen“ ist dann meist an)
        let pencil = UIPencilInteraction.prefersPencilOnlyDrawing ? "true" : "false"
        ucc.addUserScript(WKUserScript(source: "window.HeftPlatform = 'ipad'; window.HeftPencil = \(pencil); document.documentElement.classList.add('ipad');",
                                       injectionTime: .atDocumentStart, forMainFrameOnly: true))
        #if DEBUG
        // Fehler der Oberfläche sammeln (zum Abfragen über die Testschnittstelle)
        ucc.addUserScript(WKUserScript(source: """
            window.__heftErrors = [];
            window.addEventListener('error', e => __heftErrors.push('Fehler: ' + e.message + ' @' + (e.filename||'').split('/').pop() + ':' + e.lineno));
            window.addEventListener('unhandledrejection', e => __heftErrors.push('Promise: ' + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason)));
            const ce = console.error.bind(console);
            console.error = (...a) => { __heftErrors.push('console: ' + a.map(String).join(' ')); ce(...a); };
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        #endif
        config.userContentController = ucc
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
        webView = HeftWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isInspectable = true
        webView.allowsLinkPreview = false
        view.addSubview(webView)
        view.backgroundColor = .systemBackground
        // Tastatur auch dann zeigen, wenn ein Feld erst kurz nach dem Antippen
        // den Fokus bekommt (Formelfelder entstehen erst nach dem Tippen)
        let watcher = TouchWatcher()
        // Erste Berührung mit dem Pencil: der Oberfläche Bescheid geben (Schreibfeld für Formeln)
        watcher.onPencil = { [weak self] in self?.emit("pencil-seen", [:]) }
        webView.addGestureRecognizer(watcher)
        // Doppeltippen auf den Pencil: Schreiben ↔ Blöcke (siehe penmode.js)
        let pencilTap = UIPencilInteraction()
        pencilTap.delegate = self
        webView.addInteraction(pencilTap)
        let setter = NSSelectorFromString("_setInputDelegate:")
        if webView.responds(to: setter) { webView.perform(setter, with: focusPolicy) }
        webView.load(URLRequest(url: URL(string: "heft://app/index.html")!))

        // Neues vom Mac: iCloud meldet ein neues Verzeichnis sofort; dazu als Rückfall alle 15 s nachsehen
        MirrorStore.shared.onManifestChange = { [weak self] in DispatchQueue.main.async { self?.checkMirrorSoon() } }
        timer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in self?.checkMirror() }
        NotificationCenter.default.addObserver(self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(dttgDone(_:)), name: DTTGSync.doneNotification, object: nil)
        // Tastenkürzel aus dem App-Menü (HeftCommands) an die Oberfläche
        NotificationCenter.default.addObserver(self, selector: #selector(menuCommand(_:)), name: .heftCommand, object: nil)
        #if DEBUG
        DebugHooks.start(controller: self)
        #endif
    }

    // MARK: - Hardware-Tastatur
    //
    // Mit angeschlossener Tastatur nimmt iPadOS Tab (und die Pfeiltasten) für den
    // eigenen Fokus: Es umrandet die ganze Web-Ansicht blau und schickt die Taste
    // nie an die Oberfläche. Darum bekommt in Heft keine Ansicht UIKit-Fokus, und
    // Tab geht als Befehl mit Vorrang direkt an keynav.js (window.HeftKeys).

    override func shouldUpdateFocus(in context: UIFocusUpdateContext) -> Bool { false }

    private lazy var tabCommands: [UIKeyCommand] = {
        let mods: [UIKeyModifierFlags] = [[], .shift, .control, [.control, .shift]]
        return mods.map { m in
            let c = UIKeyCommand(input: "\t", modifierFlags: m, action: #selector(tabKey(_:)))
            c.wantsPriorityOverSystemBehavior = true
            return c
        }
    }()

    override var keyCommands: [UIKeyCommand]? {
        // Nicht, solange ein Arbeitsblatt-Textfeld o. Ä. außerhalb der Web-Ansicht tippt
        if let r = UIResponder.heftCurrentFirstResponder(), r is UITextInput, !isInWebView(r) { return super.keyCommands }
        return (super.keyCommands ?? []) + tabCommands
    }

    @objc private func tabKey(_ cmd: UIKeyCommand) {
        let shift = cmd.modifierFlags.contains(.shift), ctrl = cmd.modifierFlags.contains(.control)
        focusWeb()
        webView.evaluateJavaScript("window.HeftKeys && window.HeftKeys.tab(\(shift), \(ctrl))", completionHandler: nil)
    }

    @objc private func menuCommand(_ note: Notification) {
        guard let cmd = note.userInfo?["cmd"] as? String else { return }
        // Tastatureingaben sollen danach wieder bei der Oberfläche ankommen
        // (nicht beim zuletzt angetippten Arbeitsblatt)
        if !cmd.hasPrefix("undo") && !cmd.hasPrefix("redo") { focusWeb() }
        emit("menu", ["cmd": cmd])
    }

    /// Hardware-Tastatur: Tasten gehen an die Web-Ansicht, auch ohne vorheriges Antippen
    func focusWeb() {
        guard let webView, presentedViewController == nil else { return }
        if let r = UIResponder.heftCurrentFirstResponder() {
            // Schon in der Web-Ansicht – oder ein eigenes Textfeld der App hat gerade die Tastatur
            if r === webView || isInWebView(r) || r is UITextInput { return }
        }
        webView.becomeFirstResponder()
    }

    private func isInWebView(_ r: UIResponder) -> Bool {
        var v = r as? UIView
        while let x = v { if x === webView { return true }; v = x.superview }
        return false
    }

    @objc private func becameActive() {
        emit("app-active", [:])
        checkMirror()
    }

    /// Kurzbefehl „Heft-Abgleich“ ist zurück: Baum neu zeigen, Fehler melden
    @objc private func dttgDone(_ note: Notification) {
        checkMirror()
        emit("tree-changed", [:])
        for m in note.userInfo?["messages"] as? [String] ?? [] {
            emit("toast", ["message": "DEVONthink To Go: \(m)", "type": "error"])
        }
        emit("sync-changed", ["done": note.userInfo?["done"] ?? 0])
    }

    // Mehrere Meldungen kurz hintereinander zählen einmal
    private var checkWork: DispatchWorkItem?
    private func checkMirrorSoon() {
        checkWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.checkMirror() }
        checkWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: w)
    }

    private func checkMirror() {
        DispatchQueue.global(qos: .utility).async {
            let changed = MirrorStore.shared.reloadManifest().treeChanged
            let up = MirrorStore.shared.takeNews()
            DispatchQueue.main.async {
                if changed { self.emit("tree-changed", [:]) }
                // Offener Eintrag vom Mac geändert: neu laden (wenn hier nichts Ungesichertes ist)
                if !up.notes.isEmpty { self.emit("notes-changed", ["uuids": up.notes]) }
                for f in up.failures {
                    self.emit("toast", ["message": "Der Mac konnte eine Änderung nicht in DEVONthink eintragen – \(f)", "type": "error"])
                }
            }
        }
    }

    func emit(_ name: String, _ payload: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: PadBridge.sanitize(payload), options: [.fragmentsAllowed]),
              let json = String(data: data, encoding: .utf8),
              let nameData = try? JSONSerialization.data(withJSONObject: name, options: [.fragmentsAllowed]),
              let nameJSON = String(data: nameData, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.HeftNative && window.HeftNative.emit(\(nameJSON), \(json))", completionHandler: nil)
    }

    // MARK: - Arbeitsblatt (PDF-Editor über der Oberfläche)

    // Stellen aus der Oberfläche (CSS-Pixel im WebView) in eigene Koordinaten
    private func frame(for rect: CGRect) -> CGRect { webView.convert(rect, to: view) }

    func openPDF(uuid: String, rect: CGRect) throws -> Int {
        closePDF()
        let document: PDFDocument
        let bytes: Int
        if let pending = PadPDFEditor.documentBeingSaved(uuid) {
            (document, bytes) = pending
        } else {
            guard let data = MirrorStore.shared.fileData(for: uuid) else {
                throw NSError(domain: "Heft", code: 5, userInfo: [NSLocalizedDescriptionKey: "Das Blatt ist noch nicht aus iCloud geladen – gleich noch einmal versuchen"])
            }
            guard let copy = PDFDocument(data: data) else {
                throw NSError(domain: "Heft", code: 5, userInfo: [NSLocalizedDescriptionKey: "PDF kann nicht geöffnet werden"])
            }
            (document, bytes) = (copy, data.count)
        }
        let editor = PadPDFEditor(uuid: uuid, document: document, fileBytes: bytes, host: self)
        editor.frame = frame(for: rect)
        view.addSubview(editor)
        pdfEditor = editor
        return document.pageCount
    }

    func closePDF() {
        guard let e = pdfEditor else { return }
        e.saveNow()
        e.removeFromSuperview()
        pdfEditor = nil
        focusWeb()
    }

    func setPDFRect(_ rect: CGRect) { pdfEditor?.frame = frame(for: rect) }

    func pdfVisible(_ visible: Bool) -> String? {
        guard let e = pdfEditor else { return nil }
        if visible { e.isHidden = false; return nil }
        let snap = e.snapshot()
        e.isHidden = true
        return snap
    }

    // MARK: - Weitere Dateiansichten

    func openOverlay(_ o: PadOverlay, rect: CGRect) {
        closeOverlay()
        o.attach(to: self)
        o.view.frame = frame(for: rect)
        (o as? RichTextOverlay)?.layout()
        overlay = o
    }

    func closeOverlay() {
        guard let o = overlay else { return }
        o.detach()
        overlay = nil
        focusWeb()
    }

    func setOverlayRect(_ rect: CGRect) {
        overlay?.view.frame = frame(for: rect)
        (overlay as? RichTextOverlay)?.layout()
    }

    func overlayVisible(_ visible: Bool) -> String? {
        guard let o = overlay else { return nil }
        if visible { o.view.isHidden = false; return nil }
        let snap = o.snapshot()
        o.view.isHidden = true
        return snap
    }

    // MARK: - Pencil-Modus im Hefteintrag

    // Blöcke: Der Pencil fasst Blöcke an (Menü, Verschieben) statt zu schreiben.
    // Dafür bekommt die Web-Ansicht ihre Scribble-Erkennung für die Zeit weggenommen.
    // Umschalten per Doppeltippen oder über den Knopf der Oberfläche („pen.mode“).
    private var penBlocks = false
    private var removedScribble: [(UIView, UIInteraction)] = []

    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        // Arbeitsblätter haben ihr eigenes Doppeltippen (PadPDFEditor)
        if let e = pdfEditor, !e.isHidden { return }
        if let o = overlay, !o.view.isHidden { return }
        if UIPencilInteraction.preferredTapAction == .ignore { return }
        setPenBlocks(!penBlocks)
    }

    func setPenBlocks(_ on: Bool) {
        guard on != penBlocks else { return }
        penBlocks = on
        if on {
            removedScribble = []
            var stack: [UIView] = [webView]
            while let v = stack.popLast() {
                // UIIndirectScribbleInteraction ist generisch – am Namen erkennen
                for i in v.interactions where i is UIScribbleInteraction || String(describing: type(of: i)).contains("ScribbleInteraction") {
                    v.removeInteraction(i)
                    removedScribble.append((v, i))
                }
                stack.append(contentsOf: v.subviews)
            }
        } else {
            for (v, i) in removedScribble { v.addInteraction(i) }
            removedScribble = []
        }
        emit("pen-mode", ["blocks": on])
    }

    // Seite neu geladen: wieder schreiben, Tastatur-Fokus in die Oberfläche
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if penBlocks { setPenBlocks(false) }
        focusWeb()
    }

    // Links nach außen im Browser öffnen, heft:// bleibt in der App
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.scheme != "heft", action.navigationType == .linkActivated {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // alert/confirm aus der Oberfläche
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Abbrechen", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
}

// Merkt sich das letzte Antippen mit dem Finger – erkennt selbst nie etwas
final class TouchWatcher: UIGestureRecognizer {
    static var lastFingerTouch = Date.distantPast
    var onPencil: (() -> Void)?
    private var pencilSeen = false

    override init(target: Any? = nil, action: Selector? = nil) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if touches.contains(where: { $0.type == .direct }) { Self.lastFingerTouch = Date() }
        if touches.contains(where: { $0.type == .pencil }), !pencilSeen {
            pencilSeen = true
            onPencil?()
        }
        state = .failed
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
}

// WebKit fragt hier, ob ein Feld die Tastatur bekommt. Normalerweise nur, wenn
// der Fokus direkt aus dem Antippen kommt – Formelfelder bekommen ihn aber erst
// einen Moment später. Kurz nach einem Finger-Tipp deshalb ja, sonst wie immer
// (beim Schreiben mit dem Pencil entscheidet weiter iPadOS).
final class FocusPolicy: NSObject {
    /// Bis dahin kommt die Tastatur auf jeden Fall – die Oberfläche bittet darum
    /// (Taste „Text“ der Mathe-Tastatur), auch wenn sie mit dem Pencil gedrückt wurde
    static var allowUntil = Date.distantPast

    @objc(_webView:decidePolicyForFocusedElement:)
    func decidePolicy(_ webView: WKWebView, focusedElement info: AnyObject) -> Int {
        if Date() < Self.allowUntil { return 1 }
        return Date().timeIntervalSince(TouchWatcher.lastFingerTouch) < 1.5 ? 1 : 0   // 1 = zeigen, 0 = wie immer
    }
}

#if DEBUG
// Testzugang (nur in Entwicklungsversionen): JavaScript-Dateien in
// „<Heft-Ordner>/Debug/*.js“ werden ausgeführt, das Ergebnis landet daneben als
// .json; eine leere „*.snap“-Datei erzeugt ein Bildschirmfoto „*.png“.
enum DebugHooks {
    private static var timer: Timer?

    static func start(controller: WebController) {
        timer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in
            guard let root = MirrorStore.shared.root else { return }
            let dir = root.appendingPathComponent("Debug", isDirectory: true)
            let fm = FileManager.default
            try? fm.startDownloadingUbiquitousItem(at: dir)
            var names: [String] = []
            NSFileCoordinator().coordinate(readingItemAt: dir, options: [], error: nil) { u in
                names = (try? fm.contentsOfDirectory(atPath: u.path)) ?? []
            }
            for n in names {
                // iCloud-Platzhalter (.name.icloud) erst herunterladen
                if n.hasPrefix("."), n.hasSuffix(".icloud") {
                    let real = String(n.dropFirst().dropLast(7))
                    try? fm.startDownloadingUbiquitousItem(at: dir.appendingPathComponent(real))
                    continue
                }
                let url = dir.appendingPathComponent(n)
                if n.hasSuffix(".js") {
                    var js: String?
                    NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: nil) { u in js = try? String(contentsOf: u, encoding: .utf8) }
                    try? fm.removeItem(at: url)
                    guard let js else { continue }
                    let out = url.deletingPathExtension().appendingPathExtension("json")
                    controller.webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
                        var obj: Any
                        switch result {
                        case .success(let v): obj = ["ok": true, "result": PadBridge.sanitize(v)]
                        case .failure(let e): obj = ["ok": false, "error": "\(e)"]
                        }
                        if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .fragmentsAllowed]) {
                            NSFileCoordinator().coordinate(writingItemAt: out, options: .forReplacing, error: nil) { u in try? data.write(to: u) }
                        }
                    }
                } else if n.hasSuffix(".snap") {
                    try? fm.removeItem(at: url)
                    let out = url.deletingPathExtension().appendingPathExtension("png")
                    // Ganze Ansicht samt PDF-Editor und anderen nativen Ebenen
                    let v: UIView = controller.view
                    let image = UIGraphicsImageRenderer(bounds: v.bounds).image { _ in v.drawHierarchy(in: v.bounds, afterScreenUpdates: true) }
                    if let png = image.pngData() {
                        NSFileCoordinator().coordinate(writingItemAt: out, options: .forReplacing, error: nil) { u in try? png.write(to: u) }
                    }
                }
            }
        }
    }
}
#endif

// Aktuellen Ersthelfer finden (für focusWeb)
extension UIResponder {
    private static weak var heftFound: UIResponder?
    static func heftCurrentFirstResponder() -> UIResponder? {
        heftFound = nil
        UIApplication.shared.sendAction(#selector(heftReport), to: nil, from: nil, for: nil)
        return heftFound
    }
    @objc private func heftReport() { UIResponder.heftFound = self }
}

// Web-Ansicht ohne UIKit-Fokus: kein blauer Rahmen um die ganze Oberfläche,
// Tasten bleiben bei der Seite (siehe WebController, Hardware-Tastatur)
final class HeftWebView: WKWebView {
    override var canBecomeFocused: Bool { false }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        Self.noFocusEffect(self)
    }

    override func didAddSubview(_ subview: UIView) {
        super.didAddSubview(subview)
        Self.noFocusEffect(subview)
    }

    static func noFocusEffect(_ v: UIView) {
        v.focusEffect = nil
        for s in v.subviews { noFocusEffect(s) }
    }
}
