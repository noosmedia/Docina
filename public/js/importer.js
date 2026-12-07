// Import: Ziehen & Ablegen (Dateien und ganze Ordner), Dateiauswahl, Import von der Festplatte mit Ordnerstruktur
import { api, esc, icon, toast, modal, el, pickFolder, $, hydrateIcons } from './ui.js';
import { store, local, setLocal } from './store.js';
import { folderById, pickFolderDialog, pathOf, refreshFolders } from './folders.js';

const folderLabel = (id) => id ? pathOf(id).map((f) => f.name).join(' › ') : 'Ohne Ordner (oberste Ebene)';

// ---------------------------------------------------------------- Dialog
export function openImportDialog(folderId = store.currentFolder || null) {
  let target = folderId && folderById(folderId) ? folderId : null;
  const opts = local('import.opts', { structure: true, recursive: true, onlyDocs: true });
  const m = modal(`<h2>${icon('upload')} Dokumente importieren</h2>
    <p class="sub">Alles wird per Texterkennung durchsuchbar gemacht und als PDF/A (archivtauglich) gespeichert. Originale bleiben erhalten.</p>
    <div class="field">Ziel in Docina<button class="btn" data-target style="justify-content:flex-start">${icon('folder')} <span data-tl>${esc(folderLabel(target))}</span></button></div>
    <div class="dropzone" data-dz style="margin-top:16px;padding:30px">
      <div class="dz-icon">${icon('upload')}</div><h3>Dateien oder Ordner hierher ziehen</h3><p>PDF, Bilder (JPG, PNG, TIFF …), Word, Excel, OpenOffice, Text</p>
    </div>
    <div class="imp-grid">
      <button class="imp-opt" data-a="files" style="--c1:#8b5cf6;--c2:#22d3ee"><span class="io-ic">${icon('files')}</span><b>Dateien auswählen</b><span>Eine oder mehrere Dateien</span></button>
      <button class="imp-opt" data-a="folder" style="--c1:#12d6a0;--c2:#3b82f6"><span class="io-ic">${icon('folder-tree')}</span><b>Ganzen Ordner</b><span>Von Festplatte, USB oder Netzlaufwerk – mit Unterordnern</span></button>
      <button class="imp-opt" data-a="disk" style="--c1:#ff5e62;--c2:#ffb347"><span class="io-ic">${icon('hard-drive')}</span><b>Von der Festplatte</b><span>Dateien und Ordner ankreuzen</span></button>
    </div>
    <div class="imp-opts">
      <label class="check"><input type="checkbox" name="structure" ${opts.structure ? 'checked' : ''}> Ordnerstruktur übernehmen (Ordner und Unterordner werden in Docina angelegt)</label>
      <label class="check"><input type="checkbox" name="recursive" ${opts.recursive ? 'checked' : ''}> Unterordner einbeziehen</label>
      <label class="check"><input type="checkbox" name="onlyDocs" ${opts.onlyDocs ? 'checked' : ''}> Nur Dokumente übernehmen (Programme, Videos usw. überspringen)</label>
    </div>
    <input type="file" multiple hidden data-file>
    <div class="actions"><button class="btn" data-close>Schließen</button></div>`, { wide: true });
  const getOpts = () => {
    const o = { structure: m.root.querySelector('[name=structure]').checked, recursive: m.root.querySelector('[name=recursive]').checked, onlyDocs: m.root.querySelector('[name=onlyDocs]').checked };
    setLocal('import.opts', o);
    return o;
  };
  m.root.querySelector('[data-target]').addEventListener('click', async () => {
    const d = await pickFolderDialog({ title: 'Importieren nach …', current: target, ok: 'Als Ziel nehmen' });
    if (d === undefined) return;
    target = d;
    m.root.querySelector('[data-tl]').textContent = folderLabel(target);
  });
  const fileIn = m.root.querySelector('[data-file]');
  fileIn.addEventListener('change', () => {
    const files = [...fileIn.files].map((f) => ({ file: f, path: f.name }));
    if (files.length) { m.close(); uploadEntries(files, target, false); }
  });
  m.root.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (e.target.closest('[data-dz]')) { fileIn.click(); return; }
    if (!a) return;
    if (a === 'files') fileIn.click();
    else if (a === 'folder') {
      const p = await pickFolder(local('import.lastDir', ''), { title: 'Ordner importieren', sub: 'Der gewählte Ordner wird mit allen Dokumenten übernommen.', ok: 'Diesen Ordner importieren' });
      if (p) { setLocal('import.lastDir', p); m.close(); importPaths([p], target, getOpts()); }
    } else if (a === 'disk') {
      const ps = await pickFolder(local('import.lastDir', ''), { title: 'Von der Festplatte importieren', sub: 'Kreuze Dateien und Ordner an – auch aus verschiedenen Ordnern nacheinander.', ok: 'Angekreuzte importieren', files: true });
      if (ps?.length) { setLocal('import.lastDir', ps[0].replace(/\/[^/]+$/, '')); m.close(); importPaths(ps, target, getOpts()); }
    }
  });
  const dz = m.root.querySelector('[data-dz]');
  dz.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.stopPropagation(); dz.classList.add('over'); } });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', async (e) => {
    e.preventDefault(); e.stopPropagation();
    dz.classList.remove('over');
    const entries = await entriesFromDrop(e.dataTransfer);
    const o = getOpts();
    m.close();
    uploadEntries(entries, target, o.structure);
  });
}

// ---------------------------------------------------------------- Import von der Festplatte (Server liest direkt)
export async function importPaths(paths, folderId, o) {
  try {
    const r = await api('/api/import/path', { method: 'POST', body: { paths, folderId, ...o } });
    toast(`${r.files} ${r.files === 1 ? 'Datei wird' : 'Dateien werden'} importiert`);
    showPanel({ title: 'Import von der Festplatte', sub: 'Dateien werden übernommen …', pct: 0 });
  } catch (e) { toast(e.message, 'error'); }
}

// ---------------------------------------------------------------- Ablegen: Dateien und Ordner aus dem Dateimanager lesen
export async function entriesFromDrop(dt) {
  const items = [...(dt.items || [])].filter((i) => i.kind === 'file');
  const roots = items.map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!roots.length) return [...dt.files].map((f) => ({ file: f, path: f.name }));
  const out = [];
  const readAll = (reader) => new Promise((res) => {
    const acc = [];
    const next = () => reader.readEntries((batch) => { if (!batch.length) return res(acc); acc.push(...batch); next(); }, () => res(acc));
    next();
  });
  async function walk(entry, prefix) {
    if (entry.isFile) {
      const file = await new Promise((res) => entry.file(res, () => res(null)));
      if (file) out.push({ file, path: prefix + file.name });
    } else if (entry.isDirectory) {
      const kids = await readAll(entry.createReader());
      for (const k of kids) await walk(k, prefix + entry.name + '/');
    }
  }
  for (const r of roots) await walk(r, '');
  return out;
}

// ---------------------------------------------------------------- Hochladen mit Fortschritt
let uploading = 0;
export async function uploadEntries(entries, folderId, structure) {
  entries = entries.filter((e) => e.file && !/(^|\/)\./.test(e.path));
  if (!entries.length) return toast('Keine Dateien gefunden', 'error');
  const total = entries.length;
  const totalBytes = entries.reduce((s, e) => s + e.file.size, 0) || 1;
  let done = 0, bytes = 0, added = 0, dup = 0, failed = 0;
  uploading++;
  const panel = showPanel({ title: `${total} ${total === 1 ? 'Datei' : 'Dateien'} importieren`, sub: 'Wird hochgeladen …', pct: 0 });
  const queue = [...entries];
  const worker = async () => {
    while (queue.length) {
      const e = queue.shift();
      const q = new URLSearchParams({ path: e.path, structure: structure ? '1' : '0', mtime: String(e.file.lastModified || '') });
      if (folderId) q.set('folder', folderId);
      try {
        const r = await fetch('/api/upload?' + q, { method: 'POST', body: e.file });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Fehler');
        if (j.skipped === 'duplicate') dup++; else if (j.id) added++;
      } catch (er) { failed++; console.error(er); }
      done++; bytes += e.file.size;
      panel.update({ sub: `${done} von ${total} · ${e.path.split('/').pop()}`, pct: (bytes / totalBytes) * 100 });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  uploading--;
  panel.update({ sub: `Fertig: ${added} neu${dup ? `, ${dup} schon vorhanden` : ''}${failed ? `, ${failed} fehlgeschlagen` : ''} – Texterkennung läuft im Hintergrund`, pct: 100, done: true });
  if (structure) refreshFolders();
  toast(`${added} ${added === 1 ? 'Dokument' : 'Dokumente'} importiert${dup ? ` · ${dup} Duplikat${dup > 1 ? 'e' : ''} übersprungen` : ''}`, failed && !added ? 'error' : 'ok');
}

// Fortschrittsfenster unten rechts
let panelEl = null, panelTimer = null;
function showPanel({ title, sub, pct }) {
  clearTimeout(panelTimer);
  if (!panelEl) {
    panelEl = el(`<div class="upload-panel"><h4>${icon('upload')} <span data-t></span></h4><div class="up-sub" data-s></div><div class="meter"><div data-m></div></div></div>`);
    document.body.append(panelEl);
    hydrateIcons(panelEl);
  }
  const p = panelEl;
  const api2 = {
    update({ title: t, sub: s, pct: v, done }) {
      if (t) p.querySelector('[data-t]').textContent = t;
      if (s) p.querySelector('[data-s]').textContent = s;
      if (v !== undefined) p.querySelector('[data-m]').style.width = Math.min(100, v) + '%';
      if (done) { clearTimeout(panelTimer); panelTimer = setTimeout(() => { p.remove(); if (panelEl === p) panelEl = null; }, 4500); }
    },
  };
  api2.update({ title, sub, pct });
  return api2;
}
// Fortschritt des Festplatten-Imports (Live-Ereignis vom Server)
export function onImportProgress(st) {
  if (!st.total) return;
  const p = showPanel({ title: 'Import von der Festplatte', sub: `${st.done} von ${st.total} übernommen${st.skipped ? ` · ${st.skipped} schon vorhanden` : ''}`, pct: (st.done / st.total) * 100 });
  if (!st.running) {
    p.update({ sub: `Fertig: ${st.added} neu${st.skipped ? `, ${st.skipped} schon vorhanden` : ''}${st.failed ? `, ${st.failed} fehlgeschlagen` : ''} – Texterkennung läuft im Hintergrund`, pct: 100, done: true });
    refreshFolders();
  }
}
export const isUploading = () => uploading > 0;
