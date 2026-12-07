#!/usr/bin/env bash
# Richtet Docina ein: Benutzerdienst für den Server, Startmenü-Eintrag, Symbol.
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
APPS="${HOME}/.local/share/applications"
ICONS="${HOME}/.local/share/icons/hicolor"
UNITS="${HOME}/.config/systemd/user"
NODE="$(command -v node || true)"
[ -z "$NODE" ] && [ -x "${HOME}/.local/bin/node" ] && NODE="${HOME}/.local/bin/node"
[ -z "$NODE" ] && { echo "Node.js nicht gefunden"; exit 1; }
mkdir -p "$APPS" "$ICONS/scalable/apps" "$UNITS" "${HOME}/.cache/docina"

# Server-Dienst (wird von bin/docina bei Bedarf gestartet)
sed -e "s#@DIR@#${DIR}#g" -e "s#@NODE@#${NODE}#g" "$DIR/bin/docina.service" > "$UNITS/docina.service"
systemctl --user daemon-reload

# Symbol + Zwischenspeicher erneuern (-t: auch ohne index.theme, -f: erzwingen)
cp "$DIR/assets/docina-icon.svg" "$ICONS/scalable/apps/docina.svg"
# zusätzlich PNG in üblichen Größen (manche Leisten und Menüs bevorzugen PNG)
python3 - "$DIR/assets/docina-icon.svg" "$ICONS" <<'PY' || true
import sys, os, gi
gi.require_version('GdkPixbuf', '2.0')
from gi.repository import GdkPixbuf
src, base = sys.argv[1], sys.argv[2]
for s in (16, 22, 24, 32, 48, 64, 128, 256, 512):
    d = os.path.join(base, f'{s}x{s}', 'apps'); os.makedirs(d, exist_ok=True)
    GdkPixbuf.Pixbuf.new_from_file_at_size(src, s, s).savev(os.path.join(d, 'docina.png'), 'png', [], [])
PY
gtk-update-icon-cache -f -t "$ICONS" >/dev/null 2>&1 || true

cat > "$APPS/docina.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Docina
GenericName=Dokumentenzentrale
Comment=Dokumente organisieren, per Texterkennung durchsuchen und ansehen
Exec=$DIR/bin/docina
Icon=docina
Terminal=false
Categories=Office;Viewer;Utility;
Keywords=Dokumente;PDF;OCR;Scan;Archiv;Suche;Ablage;DMS;
StartupWMClass=Docina
DESK
chmod +x "$APPS/docina.desktop"
update-desktop-database "$APPS" >/dev/null 2>&1 || true
echo "Docina eingerichtet: Dienst $UNITS/docina.service, Startmenü $APPS/docina.desktop"
