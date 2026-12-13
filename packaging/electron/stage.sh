#!/usr/bin/env bash
# Legt alles bereit, was in das Electron-Paket kommt:
#   app-src/  Server, Oberfläche, Symbole und die benötigten Node-Module aus dem Projekt
#   tools/    Werkzeuge für die Texterkennung (Python mit OCRmyPDF, Tesseract, Poppler) für das Zielsystem
# Aufruf: stage.sh win|linux|mac-arm64|mac-x64   (für tools/ muss micromamba bereitstehen)
# Mit DOCINA_SKIP_TOOLS=1 wird tools/ nicht gebaut (zum schnellen Ausprobieren).
set -euo pipefail
TARGET="${1:?win, linux, mac-arm64 oder mac-x64 angeben}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
cd "$HERE"
# Versionsnummer aus dem Projekt übernehmen
npm pkg set version="$(node -p "require('../../package.json').version")"
rm -rf app-src npm-dl
mkdir -p app-src/assets app-src/node_modules npm-dl

# Programmdateien
cp -r "$ROOT/server" "$ROOT/public" app-src/
cp "$ROOT/package.json" app-src/
cp "$ROOT/assets/docina-icon.svg" app-src/assets/
cp "$ROOT/assets/docina-icon.svg" app-src/assets/icon.svg   # im Repo eine Verknüpfung, Windows legt die nicht an
cp build/icon.png app-src/assets/docina-icon.png
# nur die Module, die der Server ausliefert (pdf.js, Schriften)
# (eigener Ordner, damit das node_modules des Projekts unberührt bleibt)
cp "$ROOT/package.json" "$ROOT/package-lock.json" npm-dl/
( cd npm-dl && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null )
cp -r npm-dl/node_modules/pdfjs-dist npm-dl/node_modules/@fontsource-variable app-src/node_modules/
rm -rf npm-dl

# Werkzeuge für die Texterkennung
if [ "${DOCINA_SKIP_TOOLS:-0}" != 1 ]; then
  case "$TARGET" in
    win) PLATFORM=win-64 ;; linux) PLATFORM=linux-64 ;; mac-arm64) PLATFORM=osx-arm64 ;; mac-x64) PLATFORM=osx-64 ;;
    *) echo "Unbekanntes Ziel: $TARGET" >&2; exit 1 ;;
  esac
  bash "$ROOT/packaging/tools/build-env.sh" "$HERE/tools" "$PLATFORM"
else
  mkdir -p tools
fi
echo "bereit für $TARGET: $(du -sh app-src | cut -f1) Programm, $(du -sh tools | cut -f1) Werkzeuge"
