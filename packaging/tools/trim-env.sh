#!/usr/bin/env bash
# Kürzt die Werkzeug-Umgebung (conda-forge) auf das, was Docina zur Laufzeit braucht.
# Aufruf: trim-env.sh <Ordner der Umgebung>
set -euo pipefail
ENV="${1:?Ordner der Umgebung angeben}"
cd "$ENV"

# Sprachdaten: nur Deutsch, Englisch und die Lageerkennung (osd) behalten (Ort je System verschieden)
find . -type f -name '*.traineddata' ! -name deu.traineddata ! -name eng.traineddata ! -name osd.traineddata -delete

# Windows legt die Programme unter Library/ ab, Linux und macOS direkt im Ordner
for base in . Library; do
  [ -d "$base" ] || continue
  rm -rf "$base/include" "$base/share/gir-1.0" "$base/share/locale" "$base/share/man" "$base/share/doc" \
    "$base/share/info" "$base/share/terminfo" "$base/share/gtk-doc" "$base/share/bash-completion" \
    "$base/lib/pkgconfig" "$base/lib/cmake" "$base/share/pkgconfig" "$base/lib/girepository-1.0"
  find "$base/lib" -maxdepth 1 -name '*.a' -delete 2>/dev/null || true
done

# Python: Tests, Entwicklungs- und Oberflächenteile entfernen
for py in lib/python3.* Lib; do
  [ -d "$py" ] || continue
  rm -rf "$py/test" "$py/idlelib" "$py/tkinter" "$py/turtledemo" "$py/ensurepip" "$py/lib2to3" "$py/pydoc_data"
  find "$py" -type d \( -name tests -o -name test \) -path '*site-packages*' -prune -exec rm -rf {} + 2>/dev/null || true
done
find . -type d -name __pycache__ -prune -exec rm -rf {} + 2>/dev/null || true
# Testdateien fremder Pakete (enthalten öffentliche Beispiel-Schlüssel, die Prüfprogramme melden)
rm -rf etc/conda/test-files Library/etc/conda/test-files 2>/dev/null || true
rm -rf conda-meta pkgs lib/libtcl* lib/libtk* lib/tcl* lib/tk* Library/lib/tcl* Library/lib/tk* 2>/dev/null || true
echo "Umgebung gekürzt: $(du -sh . | cut -f1)"
