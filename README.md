<img src="assets/docina-icon.svg" width="72" height="72" alt="">

# Docina

Deine Dokumentenzentrale: Dokumente **importieren, per Texterkennung (OCR) durchsuchbar machen, in Ordnern ablegen, wiederfinden und ansehen** – in einer bunten, animierten Oberfläche im Stil von Medina und Cleana. Für Linux, Windows und macOS.

![Docina im Rundgang: Übersicht, Dokumente, Ordner, Suche, Betrachter mit markierten Treffern und alle Farbwelten](docs/bilder/docina-rundgang.gif)

## Bilder

Alle Bilder zeigen erfundene Beispieldaten.

| | |
|---|---|
| ![Übersicht in Aurora, dunkel](docs/bilder/uebersicht-aurora-dunkel.png)<br>Übersicht – Aurora, dunkel | ![Alle Dokumente in Iris, hell](docs/bilder/dokumente-iris-hell.png)<br>Alle Dokumente – Iris, hell |
| ![Volltextsuche in Ozean, dunkel](docs/bilder/suche-ozean-dunkel.png)<br>Volltextsuche mit markierten Treffern – Ozean, dunkel | ![Betrachter in Sonnenuntergang, hell](docs/bilder/betrachter-sonnenuntergang-hell.png)<br>Betrachter: Suchtreffer im eingescannten Brief markiert – Sonnenuntergang, hell |
| ![Schlagwort in Wald, dunkel](docs/bilder/schlagwort-wald-dunkel.png)<br>Schlagwort „Wichtig“ – Wald, dunkel | ![Übersicht in Klassisch, hell](docs/bilder/uebersicht-klassisch-hell.png)<br>Übersicht – Klassisch, hell |

## Herunterladen

Die fertigen Programmdateien liegen bei den [Releases](https://github.com/noosmedia/Docina/releases/latest):

| System | Datei | Installation |
|---|---|---|
| **Windows** | `Docina-…-win-x64.exe` | Ausführen und dem Einrichtungsassistenten folgen. Windows warnt eventuell, weil das Programm nicht kostenpflichtig zertifiziert ist: „Weitere Informationen“ → „Trotzdem ausführen“. |
| **macOS** (Apple-Chip, M1 und neuer) | `Docina-…-mac-arm64.dmg` | Öffnen und Docina in den Programme-Ordner ziehen. Beim ersten Start: Rechtsklick auf Docina, dann „Öffnen“ (die App ist nicht bei Apple signiert). Meldet macOS „beschädigt“, im Terminal einmal `xattr -cr /Applications/Docina.app` ausführen. |
| **macOS** (Intel) | `Docina-…-mac-x64.dmg` | wie oben |
| **Linux** (Debian, Ubuntu, Mint) | `docina_…_amd64.deb` | `sudo apt install ./docina_…_amd64.deb` |
| **Linux** (alle anderen) | `Docina-…-linux-x86_64.AppImage` | `chmod +x Docina-…-linux-x86_64.AppImage` und starten |

Windows, macOS und AppImage bringen die Texterkennung (OCRmyPDF, Tesseract mit Deutsch und Englisch) selbst mit. Das .deb-Paket installiert sie über die Paketverwaltung nach.
Für Word-, Excel- und OpenOffice-Dateien muss zusätzlich LibreOffice installiert sein.

## Selbst bauen (Linux, aus dem Quellcode)

```bash
npm install                # einmalig
./bin/install-desktop.sh   # einmalig: Server-Dienst, Startmenü-Eintrag und Symbol einrichten
./bin/docina               # oder „Docina“ im Startmenü
```

Docina öffnet ein eigenes Programmfenster (GTK + WebKit, `bin/docina-app.py`) und merkt sich Größe, Position und „maximiert“
(`~/.config/docina/window.json`). Läuft Docina schon, holt ein weiterer Start das Fenster nach vorne.
Der Server läuft als Benutzerdienst `docina.service` (systemd, Port 7790, nur vom eigenen Rechner erreichbar).
Zustand: `systemctl --user status docina`.

## Darstellung

Über die Palette neben „Importieren“ oder unter **Einstellungen → Darstellung** wählst du Farbwelt, Helligkeit, Panorama und Ansichtsgröße.
Die Schnellwahl bietet 80, 90, 100, 110 und 120 Prozent. Mit **Strg und Plus** oder **Strg und Minus** sind Stufen von 70 bis 150 Prozent möglich.
**Strg+0** stellt die ursprüngliche Größe wieder her. Ohne Strg steuern Plus, Minus und 0 weiterhin die Dokumentansicht.

Die Übersicht zeigt bis zu acht Dokumentjahre mit Einträgen oder die Importe der letzten zwölf Monate.
Bei mehr als acht Hauptordnern öffnet „Alle anzeigen“ die vollständige Liste. Die Bereichssuche berücksichtigt auch eingeklappte Bereiche.

## Was Docina kann

| Bereich | Funktionen |
|---|---|
| **Import** | Ziehen & Ablegen von Dateien und ganzen Ordnern (überall im Fenster, auch direkt auf einen Ordner) · Dateiauswahl · ganze Ordner von Festplatte, USB oder Netzlaufwerk · Ordnerstruktur wird auf Wunsch samt Inhalt übernommen · doppelte Dateien werden erkannt · Eingangsordner (z. B. für den Scanner) wird automatisch übernommen |
| **Texterkennung** | OCRmyPDF + Tesseract (Deutsch, Englisch) · Scans, Fotos, Bild-PDFs werden zu durchsuchbaren **PDF/A** · Seiten automatisch drehen, schräge Scans begradigen · Word/Excel/OpenOffice werden über LibreOffice in PDF umgewandelt · Originale bleiben erhalten · Dokumentdatum wird aus dem Text erkannt |
| **Suche** | Volltextsuche über alle Dokumente (auch ohne Akzente: „muller“ findet „Müller“, Wortanfänge: „Versich“ findet „Versicherung“, "genaue Wortgruppe" in Anführungszeichen) · Sofort-Ergebnisse oben · Ergebnisseite mit Textausschnitt, Trefferzahl und Seiten · Filter nach Ordner und Dateityp |
| **Ansehen** | PDF-Ansicht mit Seitenübersicht · **alle Suchwörter farbig hervorgehoben** (jedes Wort eigene Farbe) · springt direkt an die Fundstelle · Weiter/Zurück durch alle Treffer · Suche im Dokument · Zoom, an Breite anpassen · erkannten Text anzeigen · zwischen Dokumenten blättern |
| **Ordner** | Bereiche und Unterordner anlegen, umbenennen, einfärben, verschieben (auch per Ziehen im Baum), löschen (Dokumente gehen in den Papierkorb, Struktur wird beim Wiederherstellen neu angelegt) |
| **Dokumente** | Umbenennen, verschieben (Ziehen auf Ordner), Schlagworte, Favoriten, Notizen, Dokumentdatum · Mehrfachauswahl mit Sammelaktionen · Papierkorb · Texterkennung erneut ausführen · im Standardprogramm öffnen/drucken |
| **Ansichten** | Kachelansicht mit einstellbarer Kachelgröße · Listenansicht mit sortierbaren Spalten · Sortierung, Filter nach Dateityp und Titel · Übersicht mit Bereichssuche, Dokumentjahren, monatlichen Importen und OCR-Status |
| **Export** | Einzelne Dokumente, Auswahl, ganze Ordner oder alles · als einzelne Dateien oder ZIP · mit Ordnerstruktur · durchsuchbare PDFs oder Originale |
| **Allgemein** | 12 Farbwelten · hell, dunkel, wie System · optionales Bergpanorama · abschaltbare Animationen · einklappbare Seitenleiste |

## Tastenkürzel

`Strg+K` / `/` Suchen · `Strg+I` Importieren · `Strg+A` alle auswählen · `Strg`/`Umschalt`+Klick Mehrfachauswahl · `F2` Umbenennen · `Entf` Löschen ·
im Dokument: `Enter`/`F3` nächster Treffer, `Umschalt+Enter` vorheriger, `+`/`−` Zoom, `0` Breite, `Alt+←/→` blättern, `Esc` schließen · `Strg+B` Seitenleiste · `F11` Vollbild

## Daten

- Bibliothek (Datenbank, durchsuchbare PDFs, Originale, Vorschaubilder): `~/.local/share/docina/`
- Zwischenablage & Protokoll: `~/.cache/docina/` (`server.log`)
- Fenster: `~/.config/docina/window.json`

Benötigt: Node.js ≥ 22.13 (eingebautes SQLite), `ocrmypdf`, `tesseract-ocr` mit `tesseract-ocr-deu`, `poppler-utils`, LibreOffice (für Office-Dateien), Python 3 mit GTK/WebKit2 4.1 und Pillow.

## Lizenz

[MIT](LICENSE) – frei nutzbar, veränderbar und weitergebbar.
