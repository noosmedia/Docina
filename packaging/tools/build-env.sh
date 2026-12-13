#!/usr/bin/env bash
# Baut die Werkzeug-Umgebung für die Texterkennung (Windows, macOS, AppImage):
#   Python mit OCRmyPDF 17, Tesseract (Deutsch, Englisch), Poppler (pdftotext, pdftoppm, pdfinfo), Pillow
# Quelle: conda-forge über micromamba. OCRmyPDF 17 braucht kein Ghostscript mehr.
# Aufruf: build-env.sh <Zielordner> [Plattform]
#   Plattform: linux-64, win-64, osx-arm64 oder osx-64 (ohne Angabe: das laufende System)
#   micromamba wird aus dem Suchpfad genommen oder von micro.mamba.pm geladen.
set -euo pipefail
DEST="${1:?Zielordner angeben}"
HERE="$(cd "$(dirname "$0")" && pwd)"
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) HOST=linux-64 ;;
  Darwin-arm64) HOST=osx-arm64 ;;
  Darwin-x86_64) HOST=osx-64 ;;
  MINGW*|MSYS*|CYGWIN*) HOST=win-64 ;;
  *) echo "Unbekanntes System: $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac
PLATFORM="${2:-$HOST}"
# macOS-Umgebung auf einem anderen System anlegen: die macOS-Version muss angegeben werden
case "$PLATFORM" in osx-*) [ "${HOST%%-*}" = osx ] || export CONDA_OVERRIDE_OSX="${CONDA_OVERRIDE_OSX:-11.0}" ;; esac
export MAMBA_ROOT_PREFIX="${MAMBA_ROOT_PREFIX:-$(dirname "$DEST")/.mamba}"
MM="${MAMBA_EXE:-$(command -v micromamba || true)}"
if [ -z "$MM" ]; then
  mkdir -p "$MAMBA_ROOT_PREFIX/dl"
  curl -fsSL "https://micro.mamba.pm/api/micromamba/$HOST/latest" -o "$MAMBA_ROOT_PREFIX/dl/mm.tar.bz2"
  tar -xjf "$MAMBA_ROOT_PREFIX/dl/mm.tar.bz2" -C "$MAMBA_ROOT_PREFIX/dl"
  MM="$MAMBA_ROOT_PREFIX/dl/bin/micromamba"
  [ "$HOST" = win-64 ] && MM="$MAMBA_ROOT_PREFIX/dl/Library/bin/micromamba.exe"
fi
"$MM" --version
rm -rf "$DEST"
"$MM" create -y -q -p "$DEST" --platform "$PLATFORM" -c conda-forge --override-channels \
  'ocrmypdf>=17' tesseract poppler pillow
"$MM" clean -y -a -q >/dev/null 2>&1 || true
bash "$HERE/trim-env.sh" "$DEST"
