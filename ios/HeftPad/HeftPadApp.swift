import SwiftUI
import UniformTypeIdentifiers

// Heft für das iPad.
//
// Beim ersten Start wählt man einmal den Ordner „Heft“ in iCloud Drive, den
// Heft am Mac anlegt (Einstellungen → iPad). Danach zeigt die App dieselbe
// Oberfläche wie am Mac und arbeitet auf dieser Kopie.

@main
struct HeftPadApp: App {
    var body: some Scene {
        WindowGroup { RootView() }
            .commands { HeftCommands() }
    }
}

// Tastenkürzel der App. Sie stehen in der Menüleiste und in der Übersicht, die
// beim Gedrückthalten von ⌘ erscheint, und gehen als „menu“-Ereignis an die
// Oberfläche – genau wie die Menübefehle am Mac (App.command in app.js).
extension Notification.Name {
    static let heftCommand = Notification.Name("HeftCommand")
}

struct HeftCommands: Commands {
    private func item(_ title: String, _ cmd: String, _ key: KeyEquivalent, _ mods: EventModifiers = .command) -> some View {
        Button(title) { NotificationCenter.default.post(name: .heftCommand, object: nil, userInfo: ["cmd": cmd]) }
            .keyboardShortcut(key, modifiers: mods)
    }

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            item("Neuer Eintrag", "newNote", "n")
            item("Neuer Ordner", "newFolder", "n", [.command, .shift])
            item("Suchen …", "search", "o")
            Divider()
            item("Arbeitsblatt importieren …", "importPDF", "i", [.command, .shift])
            Button("Arbeitsblatt scannen") { NotificationCenter.default.post(name: .heftCommand, object: nil, userInfo: ["cmd": "scan"]) }
            Divider()
            item("Als PDF ablegen", "companion", "p", [.command, .shift])
            item("Drucken …", "print", "p")
        }
        CommandGroup(replacing: .undoRedo) {
            item("Widerrufen", "undo", "z")
            item("Wiederholen", "redo", "z", [.command, .shift])
        }
        CommandGroup(replacing: .appSettings) {
            item("Einstellungen …", "settings", ",")
        }
        CommandGroup(before: .toolbar) {
            item("Seitenleiste ein/aus", "toggleSidebar", "\\")
            item("Modus: Schreiben ↔ Blöcke", "toggleMode", "m", [.command, .shift])
        }
        // Steuerung nur mit gedrückter ⌃ und ⌥ (keynav.js), sonst tippt man normal
        CommandMenu("Steuerung") {
            item("Nächstes Element", "kb:next", .tab, [.control, .option])
            item("Voriges Element", "kb:prev", .tab, [.control, .option, .shift])
            item("Nach unten", "kb:down", .downArrow, [.control, .option])
            item("Nach oben", "kb:up", .upArrow, [.control, .option])
            item("Aufklappen / weiter", "kb:right", .rightArrow, [.control, .option])
            item("Zuklappen / zurück", "kb:left", .leftArrow, [.control, .option])
            item("Auslösen", "kb:activate", .return, [.control, .option])
            item("Kontextmenü", "kb:menu", "k", [.control, .option])
            item("Zurück / Schließen (Escape)", "kb:escape", ".", [.control, .option])
            Divider()
            item("Startseite", "kb:home", "0", [.control, .option])
            item("Seitenleiste", "kb:sidebar", "1", [.control, .option])
            item("Inhalt", "kb:content", "2", [.control, .option])
            item("Kopfzeile", "kb:topbar", "3", [.control, .option])
            Divider()
            item("Neuer Eintrag", "kb:newNote", "n", [.control, .option])
            item("Suchen", "kb:search", "f", [.control, .option])
            item("Seitenleiste ein/aus", "kb:toggleSidebar", "s", [.control, .option])
            item("Modus: Schreiben ↔ Blöcke", "kb:mode", "m", [.control, .option])
        }
    }
}

struct RootView: View {
    @State private var ready = MirrorStore.shared.openFolder() && MirrorStore.shared.looksValid()

    var body: some View {
        Group {
            if ready {
                WebContainer().ignoresSafeArea(.container, edges: .bottom)
            } else {
                SetupView { ready = true }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .heftResetFolder)) { _ in ready = false }
        // Rücksprung vom Kurzbefehl „Heft-Abgleich“ (DEVONthink To Go)
        .onOpenURL { DTTGSync.handle($0) }
        .onAppear { DTTGSync.prepare() }
    }
}

struct SetupView: View {
    let done: () -> Void
    @State private var picking = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Heft auf dem iPad").font(.largeTitle.bold())
            Text("Deine Einträge kommen über iCloud Drive vom Mac. Heft am Mac legt dafür den Ordner „Heft“ in iCloud Drive an und trägt alles, was du hier änderst, in DEVONthink ein.")
                .font(.body)
            VStack(alignment: .leading, spacing: 8) {
                Label("Am Mac: Heft öffnen → Einstellungen → iPad → „Abgleich mit dem iPad“ einschalten", systemImage: "1.circle")
                Label("Hier: unten tippen und in iCloud Drive den Ordner „Heft“ auswählen", systemImage: "2.circle")
            }
            .font(.callout)
            Button {
                picking = true
            } label: {
                Label("Ordner „Heft“ auswählen", systemImage: "folder.badge.plus").font(.headline).padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .keyboardShortcut(.defaultAction)
            if let problem {
                Text(problem).foregroundStyle(.red).font(.callout)
            }
            Spacer()
        }
        .padding(40)
        .frame(maxWidth: 640)
        .sheet(isPresented: $picking) {
            FolderPicker { url in
                picking = false
                guard let url else { return }
                do {
                    try MirrorStore.shared.setFolder(url)
                    if MirrorStore.shared.looksValid() { done() }
                    else {
                        MirrorStore.shared.forgetFolder()
                        problem = "In diesem Ordner fehlt „Heft.json“. Bitte den Ordner „Heft“ wählen, den Heft am Mac in iCloud Drive angelegt hat."
                    }
                } catch {
                    problem = "Ordner kann nicht geöffnet werden: \(error.localizedDescription)"
                }
            }
        }
    }
}

// Ordnerauswahl über die Dateien-App
struct FolderPicker: UIViewControllerRepresentable {
    let done: (URL?) -> Void

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        picker.allowsMultipleSelection = false
        picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let done: (URL?) -> Void
        init(done: @escaping (URL?) -> Void) { self.done = done }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { done(urls.first) }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done(nil) }
    }
}
