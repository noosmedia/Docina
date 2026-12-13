#!/usr/bin/env bash
# Baut das .deb-Paket von Docina (natives GTK/WebKit-Fenster wie bin/docina-app.py).
#   /opt/docina                    Programm, mit eigenem Node.js (Ubuntu 24.04 hat nur Node 18, Docina braucht 22.13+)
#   /usr/bin/docina                Startbefehl
#   /usr/lib/systemd/user/docina.service   Server als Benutzerdienst
#   Startmenü-Eintrag und Symbole
# Die Texterkennung (OCRmyPDF, Tesseract, Poppler) kommt aus den Paketquellen des Systems.
# Aufruf: packaging/deb/build-deb.sh   → Ergebnis in packaging/deb/dist/
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
NODE_MAJOR=24
WORK="$HERE/work"
PKG="$WORK/docina_${VERSION}_amd64"
OPT="$PKG/opt/docina"
rm -rf "$WORK"
mkdir -p "$OPT/bin" "$OPT/assets" "$OPT/node_modules" "$PKG/DEBIAN" "$PKG/usr/bin" \
  "$PKG/usr/lib/systemd/user" "$PKG/usr/share/applications" "$PKG/usr/share/icons/hicolor/scalable/apps" \
  "$PKG/usr/share/icons/hicolor/512x512/apps" "$HERE/dist"

# Programmdateien
cp -r "$ROOT/server" "$ROOT/public" "$OPT/"
cp "$ROOT/package.json" "$OPT/"
cp "$ROOT/bin/docina" "$ROOT/bin/docina-app.py" "$OPT/bin/"
cp "$ROOT/assets/docina-icon.svg" "$OPT/assets/"
ln -s docina-icon.svg "$OPT/assets/icon.svg"

# Node-Module, die der Server ausliefert (eigener Ordner, das node_modules des Projekts bleibt unberührt)
mkdir -p "$WORK/npm"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$WORK/npm/"
( cd "$WORK/npm" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null )
cp -r "$WORK/npm/node_modules/pdfjs-dist" "$WORK/npm/node_modules/@fontsource-variable" "$OPT/node_modules/"

# Node.js (offizieller Build, nur das Programm selbst, Prüfsumme wird kontrolliert)
SUMS="$(curl -fsSL "https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/SHASUMS256.txt")"
NODE_TAR="$(echo "$SUMS" | grep -oE "node-v[0-9.]+-linux-x64\.tar\.xz" | head -1)"
curl -fsSL -o "$WORK/node.tar.xz" "https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/$NODE_TAR"
( cd "$WORK" && echo "$SUMS" | grep " $NODE_TAR\$" | sed "s#$NODE_TAR#node.tar.xz#" | sha256sum -c - >/dev/null )
mkdir -p "$OPT/node/bin"
tar -xJf "$WORK/node.tar.xz" -C "$WORK"
cp "$WORK/${NODE_TAR%.tar.xz}/bin/node" "$OPT/node/bin/node"
cp "$WORK/${NODE_TAR%.tar.xz}/LICENSE" "$OPT/node/LICENSE"

# Startbefehl, Dienst, Startmenü, Symbole
ln -s /opt/docina/bin/docina "$PKG/usr/bin/docina"
cat > "$PKG/usr/lib/systemd/user/docina.service" <<'UNIT'
[Unit]
Description=Docina – Dokumentenzentrale (Server)
After=default.target

[Service]
Type=simple
WorkingDirectory=/opt/docina
ExecStartPre=/bin/mkdir -p %h/.cache/docina
ExecStart=/opt/docina/node/bin/node --no-warnings /opt/docina/server/index.js
Restart=on-failure
RestartSec=2
StandardOutput=append:%h/.cache/docina/server.log
StandardError=append:%h/.cache/docina/server.log

[Install]
WantedBy=default.target
UNIT
cat > "$PKG/usr/share/applications/docina.desktop" <<'DESK'
[Desktop Entry]
Type=Application
Name=Docina
GenericName=Dokumentenzentrale
Comment=Dokumente organisieren, per Texterkennung durchsuchen und ansehen
Exec=/usr/bin/docina
Icon=docina
Terminal=false
Categories=Office;Viewer;Utility;
Keywords=Dokumente;PDF;OCR;Scan;Archiv;Suche;Ablage;DMS;
StartupWMClass=Docina
DESK
cp "$ROOT/assets/docina-icon.svg" "$PKG/usr/share/icons/hicolor/scalable/apps/docina.svg"
cp "$ROOT/packaging/electron/build/icon.png" "$PKG/usr/share/icons/hicolor/512x512/apps/docina.png"

# Rechte
find "$PKG" -type d -exec chmod 755 {} +
find "$PKG" -type f -exec chmod 644 {} +
chmod 755 "$OPT/bin/docina" "$OPT/bin/docina-app.py" "$OPT/node/bin/node"

# Paketbeschreibung
SIZE="$(du -sk "$PKG" | cut -f1)"
cat > "$PKG/DEBIAN/control" <<CTRL
Package: docina
Version: ${VERSION}
Section: utils
Priority: optional
Architecture: amd64
Maintainer: noosmedia
Installed-Size: ${SIZE}
Depends: python3, python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1, python3-pil, ocrmypdf, tesseract-ocr, tesseract-ocr-deu, tesseract-ocr-eng, poppler-utils, curl
Recommends: libreoffice-writer, libreoffice-calc, libreoffice-impress
Homepage: https://github.com/noosmedia/Docina
Description: Dokumentenzentrale mit Texterkennung, Ordnern und Volltextsuche
 Docina importiert Dokumente, macht sie per Texterkennung (OCRmyPDF und
 Tesseract) durchsuchbar, legt sie in Ordnern ab und zeigt sie an.
 Der Server läuft als Benutzerdienst (systemctl --user) und wird vom
 Fenster bei Bedarf gestartet.
CTRL
cat > "$PKG/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -f -t /usr/share/icons/hicolor || true
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications || true
exit 0
POST
cp "$PKG/DEBIAN/postinst" "$PKG/DEBIAN/postrm"
chmod 755 "$PKG/DEBIAN/postinst" "$PKG/DEBIAN/postrm"

fakeroot dpkg-deb --build -Zxz "$PKG" "$HERE/dist/docina_${VERSION}_amd64.deb" >/dev/null
rm -rf "$WORK"
ls -la "$HERE/dist/docina_${VERSION}_amd64.deb"
