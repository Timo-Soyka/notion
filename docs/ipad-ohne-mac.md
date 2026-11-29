# Heft aufs iPad ohne Mac (SideStore)

Mit einem kostenlosen Apple-Account lässt sich eine IPA-Datei nicht einfach aus GitHub herunterladen und installieren: iOS verlangt eine Signatur mit dem eigenen Zertifikat, und die gilt nur 7 Tage. **SideStore** übernimmt genau das direkt auf dem iPad. Nach einer einmaligen Einrichtung am Computer installiert und erneuert man Heft nur noch auf dem iPad.

## Was GitHub macht

Bei jedem Push auf `ipad-test` baut die Action **iPad-IPA** (`.github/workflows/ipad-ipa.yml`) die App unsigniert und legt sie im Vorab-Release **ipad-neueste** ab:

- `Heft.ipa` – die App
- `source.json` – eine SideStore-Quelle, über die SideStore neue Versionen anzeigt

Quelle: `https://github.com/Timo-Soyka/notion/releases/download/ipad-neueste/source.json`

Von Hand starten: GitHub → Actions → iPad-IPA → „Run workflow“.

## Einmalige Einrichtung (ca. 15 Minuten, einmal Computer nötig)

1. Auf dem iPad aus dem App Store **LocalDevVPN** installieren.
2. Am Mac **iloader** von [iloader.app](https://iloader.app) oder [github.com/nab138/iloader](https://github.com/nab138/iloader) laden (nur diese beiden Quellen sind offiziell). iPad per Kabel anschließen, mit der Apple-ID anmelden, „SideStore installieren“ wählen. iloader legt dabei auch die Kopplungsdatei aufs iPad.
3. Auf dem iPad: Einstellungen → Allgemein → VPN & Geräteverwaltung → Entwickler vertrauen. Entwicklermodus muss an sein (ist er schon).
4. LocalDevVPN starten und verbinden, dann SideStore öffnen und mit der Apple-ID anmelden.
5. In SideStore → Quellen → „+“ → die Quellen-Adresse oben einfügen. Heft erscheint dort, „Installieren“ tippen.
6. In Heft einmal den Ordner „Heft“ in iCloud Drive auswählen (SideStore kann die App als eigene Kopie neben der Xcode-Version anlegen; die per Xcode installierte Version dann löschen).

## Danach, ohne Mac

- **Alle 7 Tage erneuern:** LocalDevVPN verbinden, SideStore öffnen → Meine Apps → „Alle aktualisieren“ (Refresh). Mit verbundenem VPN versucht SideStore das auch im Hintergrund.
- **Neue Version:** Nach einem Push auf `ipad-test` zeigt SideStore bei Heft ein Update an, antippen genügt.

## Grenzen des kostenlosen Accounts

- Höchstens 3 selbst signierte Apps gleichzeitig (SideStore selbst zählt mit).
- Läuft der 7-Tage-Zeitraum ab, startet Heft nicht mehr, bis man erneuert. Daten bleiben erhalten.
- Ein iOS-Update oder Zurücksetzen des iPads kann die Kopplungsdatei ungültig machen. Dann Schritt 2 mit iloader wiederholen.

## Kostenpflichtige Alternative

Mit dem Apple Developer Program (99 €/Jahr) geht es ganz ohne SideStore: Die Action lädt nach TestFlight hoch, das iPad installiert über die TestFlight-App, ein Build gilt 90 Tage. Dafür wären ein App-Store-Connect-API-Schlüssel und ein Signaturzertifikat als GitHub-Secrets nötig.
