// Ordner: Baum in der Seitenleiste, Anlegen, Umbenennen, Farbe, Löschen, Verschieben (auch per Ziehen)
import { api, esc, icon, toast, modal, confirmDialog, promptDialog, menu, $, hydrateIcons } from './ui.js';
import { store, local, setLocal } from './store.js';

export const COLORS = ['violet', 'indigo', 'blue', 'cyan', 'emerald', 'lime', 'amber', 'orange', 'rose', 'pink', 'slate'];

// Die Baumansicht und die Übersicht verwenden dieselbe sortierte Ordnerstruktur.
const byId = new Map(), byParent = new Map(), totals = new Map();
const sortNames = new Intl.Collator('de', { numeric: true });

export async function loadFolders() {
  store.folders = await api('/api/folders');
  byId.clear();
  byParent.clear();
  totals.clear();
  for (const folder of store.folders) {
    byId.set(folder.id, folder);
    const parent = folder.parentId || null;
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(folder);
  }
  for (const list of byParent.values()) list.sort((a, b) => sortNames.compare(a.name, b.name));
  return store.folders;
}
export async function loadTags() {
  store.tags = await api('/api/tags');
  return store.tags;
}
export const folderById = id => byId.get(id);
export const childrenOf = id => byParent.get(id || null) || [];
export function deepCount(id) {
  if (totals.has(id)) return totals.get(id);
  const f = folderById(id);
  if (!f) return 0;
  totals.set(id, 0);
  const count = childrenOf(id).reduce((sum, child) => sum + deepCount(child.id), f.count);
  totals.set(id, count);
  return count;
}
export function pathOf(id) {
  const out = [];
  let cur = folderById(id), guard = 0;
  while (cur && guard++ < 100) { out.unshift(cur); cur = folderById(cur.parentId); }
  return out;
}
const isInside = (id, ancestor) => pathOf(id).some((f) => f.id === ancestor);

// ---------------------------------------------------------------- Baum
const openState = () => local('tree.open', {});
function setOpen(id, on) { const s = openState(); if (on) s[id] = 1; else delete s[id]; setLocal('tree.open', s); }

export function renderTree() {
  const root = $('#folder-tree');
  if (!root) return;
  const active = store.currentFolder;
  // aktiven Ordner sichtbar machen (Eltern aufklappen)
  if (active) pathOf(active).slice(0, -1).forEach((f) => setOpen(f.id, true));
  const open = openState();
  const node = (f, depth) => {
    const kids = childrenOf(f.id);
    const isOpen = !!open[f.id];
    return `<div class="fnode" role="treeitem" aria-expanded="${isOpen}">
      <div class="frow ${f.id === active ? 'active' : ''}" data-c="${esc(f.color || 'violet')}" style="--depth:${depth}" data-fid="${f.id}" data-drop-folder="${f.id}" draggable="true">
        <span class="ftw ${kids.length ? (isOpen ? 'open' : '') : 'none'}" data-tw>${icon('chevron-right')}</span>
        <span class="fic">${icon(isOpen && kids.length ? 'folder-open' : 'folder')}</span>
        <span class="fname">${esc(f.name)}</span><span class="fcount">${deepCount(f.id) || ''}</span>
      </div>
      ${kids.length && isOpen ? `<div class="fkids">${kids.map((k) => node(k, depth + 1)).join('')}</div>` : ''}
    </div>`;
  };
  const tops = childrenOf(null);
  root.innerHTML = tops.length ? tops.map((f) => node(f, 0)).join('')
    : '<div class="ftree-empty">Noch keine Ordner. <button data-newroot>Ersten Ordner anlegen</button></div>';
}

export function initTree() {
  const root = $('#folder-tree');
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-newroot]')) return newFolder(null);
    const row = e.target.closest('.frow');
    if (!row) return;
    const id = row.dataset.fid;
    if (e.target.closest('[data-tw]')) { setOpen(id, !openState()[id]); renderTree(); return; }
    location.hash = '#/folder/' + id;
  });
  root.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.frow');
    if (row && !e.target.closest('[data-tw]')) { setOpen(row.dataset.fid, !openState()[row.dataset.fid]); renderTree(); }
  });
  root.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('.frow');
    if (!row) return;
    e.preventDefault();
    folderMenu(folderById(row.dataset.fid), e.clientX, e.clientY);
  });
  root.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.frow');
    if (!row) return;
    e.dataTransfer.setData('application/x-docina-folder', row.dataset.fid);
    e.dataTransfer.effectAllowed = 'move';
  });
  $('#new-root-folder').addEventListener('click', () => newFolder(null));
}

// ---------------------------------------------------------------- Ziehen & Ablegen auf Ordner (Dokumente und Ordner)
// Ziel: jedes Element mit data-drop-folder ("" = ohne Ordner / oberste Ebene)
export function initFolderDrops(onMoved) {
  let over = null;
  const target = (e) => e.target.closest?.('[data-drop-folder]');
  const accepts = (e) => [...e.dataTransfer.types].some((t) => t === 'application/x-docina-docs' || t === 'application/x-docina-folder');
  document.addEventListener('dragover', (e) => {
    const t = target(e);
    if (!t || !accepts(e)) { if (over) { over.classList.remove('drop-ok'); over = null; } return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (over !== t) { over?.classList.remove('drop-ok'); over = t; t.classList.add('drop-ok'); }
  });
  document.addEventListener('dragleave', (e) => { if (over && !over.contains(e.relatedTarget)) { over.classList.remove('drop-ok'); over = null; } });
  document.addEventListener('drop', async (e) => {
    const t = target(e);
    over?.classList.remove('drop-ok'); over = null;
    if (!t || !accepts(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const dest = t.dataset.dropFolder || null;
    const docs = e.dataTransfer.getData('application/x-docina-docs');
    const fold = e.dataTransfer.getData('application/x-docina-folder');
    try {
      if (docs) {
        const ids = JSON.parse(docs);
        await api('/api/documents/bulk', { method: 'POST', body: { ids, action: 'move', folderId: dest } });
        toast(`${ids.length === 1 ? '1 Dokument' : ids.length + ' Dokumente'} verschoben nach „${dest ? folderById(dest)?.name : 'Ohne Ordner'}“`);
      } else if (fold) {
        if (fold === dest || (dest && isInside(dest, fold))) return toast('Ein Ordner kann nicht in sich selbst verschoben werden', 'error');
        await api('/api/folders/' + fold, { method: 'PUT', body: { parentId: dest } });
        if (dest) setOpen(dest, true);
        toast(`Ordner „${folderById(fold)?.name}“ verschoben`);
      }
      onMoved && onMoved();
    } catch (er) { toast(er.message, 'error'); }
  }, true);
}

// ---------------------------------------------------------------- Aktionen
export async function newFolder(parentId) {
  const r = await folderDialog({ title: parentId ? `Unterordner in „${folderById(parentId)?.name}“` : 'Neuer Ordner', ok: 'Anlegen' });
  if (!r) return null;
  try {
    const { id } = await api('/api/folders', { method: 'POST', body: { name: r.name, color: r.color, parentId } });
    if (parentId) setOpen(parentId, true);
    await refreshFolders();
    toast(`Ordner „${r.name}“ angelegt`);
    return id;
  } catch (e) { toast(e.message, 'error'); return null; }
}
export async function editFolder(f) {
  const r = await folderDialog({ title: 'Ordner bearbeiten', ok: 'Speichern', name: f.name, color: f.color });
  if (!r) return;
  try { await api('/api/folders/' + f.id, { method: 'PUT', body: { name: r.name, color: r.color } }); await refreshFolders(); toast('Ordner gespeichert'); } catch (e) { toast(e.message, 'error'); }
}
export async function deleteFolder(f) {
  const n = deepCount(f.id);
  const subs = store.folders.filter((x) => x.id !== f.id && isInside(x.id, f.id)).length;
  const ok = await confirmDialog(`Ordner „${f.name}“ löschen?`,
    n ? `${n} ${n === 1 ? 'Dokument wandert' : 'Dokumente wandern'} in den Papierkorb${subs ? `, ${subs} Unterordner werden entfernt` : ''}. Beim Wiederherstellen wird die Ordnerstruktur neu angelegt.`
      : `Der Ordner ist leer${subs ? ` (${subs} leere Unterordner)` : ''}.`, { ok: 'Löschen', danger: true });
  if (!ok) return;
  try {
    await api('/api/folders/' + f.id, { method: 'DELETE' });
    if (store.currentFolder && (store.currentFolder === f.id || isInside(store.currentFolder, f.id))) location.hash = f.parentId ? '#/folder/' + f.parentId : '#/docs';
    await refreshFolders();
    toast(`Ordner „${f.name}“ gelöscht`);
  } catch (e) { toast(e.message, 'error'); }
}
export async function moveFolderDialog(f) {
  const dest = await pickFolderDialog({ title: `„${f.name}“ verschieben nach …`, exclude: f.id, rootLabel: 'Oberste Ebene' });
  if (dest === undefined) return;
  try { await api('/api/folders/' + f.id, { method: 'PUT', body: { parentId: dest } }); await refreshFolders(); toast('Ordner verschoben'); } catch (e) { toast(e.message, 'error'); }
}

export function folderMenu(f, x, y) {
  if (!f) return;
  menu(x, y, [
    { label: 'Öffnen', icon: 'folder-open', action: () => { location.hash = '#/folder/' + f.id; } },
    { label: 'Unterordner anlegen', icon: 'folder-plus', action: () => newFolder(f.id) },
    { label: 'Dateien hierher importieren', icon: 'upload', action: () => import('./importer.js').then((m) => m.openImportDialog(f.id)) },
    '-',
    { label: 'Umbenennen / Farbe', icon: 'edit', key: 'F2', action: () => editFolder(f) },
    { label: 'Verschieben nach …', icon: 'folder-input', action: () => moveFolderDialog(f) },
    { label: 'Exportieren …', icon: 'download', action: () => import('./docs.js').then((m) => m.exportDialog({ folderId: f.id, label: `Ordner „${f.name}“ (${deepCount(f.id)} Dokumente)` })) },
    '-',
    { label: 'Ordner löschen', icon: 'trash', danger: true, action: () => deleteFolder(f) },
  ]);
}

function folderDialog({ title, ok, name = '', color }) {
  return new Promise((resolve) => {
    let done = false;
    let col = color || COLORS[Math.floor(Math.random() * 10)];
    const m = modal(`<h2>${icon('folder-plus')} ${esc(title)}</h2>
      <form class="form" style="margin-top:18px"><label class="field">Name<input class="input" name="n" value="${esc(name)}" required placeholder="z. B. Steuern, Versicherungen, Auto …"></label>
      <div class="field">Farbe<div class="color-row">${COLORS.map((c) => `<button type="button" class="color-dot ${c === col ? 'on' : ''}" data-c="${c}" data-col="${c}" title="${c}"></button>`).join('')}</div></div>
      <div class="actions"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn primary">${esc(ok)}</button></div></form>`,
      { onClose: () => { if (!done) resolve(null); } });
    m.root.addEventListener('click', (e) => {
      const d = e.target.closest('[data-col]');
      if (!d) return;
      col = d.dataset.col;
      m.root.querySelectorAll('.color-dot').forEach((x) => x.classList.toggle('on', x === d));
    });
    m.root.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const n = m.root.querySelector('input').value.trim();
      if (!n) return;
      done = true; m.close(); resolve({ name: n, color: col });
    });
  });
}

// Zielordner wählen (für „Verschieben nach“, Import-Ziel, Eingangsordner). Rückgabe: id, null (= oberste Ebene/ohne Ordner) oder undefined (abgebrochen)
export function pickFolderDialog({ title = 'Ordner wählen', exclude = null, rootLabel = 'Ohne Ordner', current = null, ok = 'Hierher' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    let sel = current;
    const open = new Set(current ? pathOf(current).map((f) => f.id) : []);
    const m = modal(`<h2>${icon('folder-input')} ${esc(title)}</h2><p class="sub">Wähle den Zielordner.</p>
      <div class="fs-list pick-tree" style="max-height:380px"></div>
      <div class="actions"><button class="btn" data-new>${icon('folder-plus')} Neuer Ordner</button><span class="spacer"></span><button class="btn" data-close>Abbrechen</button><button class="btn primary" data-ok>${esc(ok)}</button></div>`,
      { wide: true, onClose: () => { if (!done) resolve(undefined); } });
    const list = m.root.querySelector('.pick-tree');
    const draw = () => {
      const row = (f, depth) => {
        if (f.id === exclude) return '';
        const kids = childrenOf(f.id).filter((k) => k.id !== exclude);
        return `<button data-id="${f.id}" class="${sel === f.id ? 'picked' : ''}" style="padding-left:${14 + depth * 22}px" data-c="${esc(f.color)}">
          <span class="ftw ${kids.length ? (open.has(f.id) ? 'open' : '') : 'none'}" data-tw style="width:18px;display:grid;place-items:center">${icon(kids.length ? (open.has(f.id) ? 'chevron-down' : 'chevron-right') : 'chevron-right', 'icon-sm')}</span>
          <span class="fic" style="width:24px;height:24px;border-radius:7px;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,var(--c1),var(--c2))">${icon('folder', 'icon-sm')}</span>
          <span style="flex:1">${esc(f.name)}</span>${sel === f.id ? icon('check') : ''}</button>`
          + (open.has(f.id) ? kids.map((k) => row(k, depth + 1)).join('') : '');
      };
      list.innerHTML = `<button data-id="" class="${sel === null ? 'picked' : ''}">${icon('home')}<span style="flex:1">${esc(rootLabel)}</span>${sel === null ? icon('check') : ''}</button>`
        + childrenOf(null).map((f) => row(f, 0)).join('');
      list.querySelectorAll('button.picked').forEach((b) => { b.style.background = 'color-mix(in oklab, var(--accent-1) 22%, transparent)'; });
      list.querySelectorAll('.ftw.none').forEach((t) => { t.style.visibility = 'hidden'; });
    };
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-id]');
      if (!b) return;
      const id = b.dataset.id || null;
      if (e.target.closest('[data-tw]') && id) { open.has(id) ? open.delete(id) : open.add(id); draw(); return; }
      sel = id;
      if (id) open.add(id);
      draw();
    });
    list.addEventListener('dblclick', (e) => { const b = e.target.closest('[data-id]'); if (b) { done = true; m.close(); resolve(b.dataset.id || null); } });
    m.root.querySelector('[data-ok]').addEventListener('click', () => { done = true; m.close(); resolve(sel); });
    m.root.querySelector('[data-new]').addEventListener('click', async () => {
      const name = await promptDialog(sel ? `Unterordner in „${folderById(sel)?.name}“` : 'Neuer Ordner', { label: 'Name', ok: 'Anlegen' });
      if (!name) return;
      try {
        const { id } = await api('/api/folders', { method: 'POST', body: { name, parentId: sel } });
        await loadFolders(); renderTree();
        if (sel) open.add(sel);
        sel = id; draw();
      } catch (er) { toast(er.message, 'error'); }
    });
    draw();
  });
}

// Seitenleiste neu zeichnen (Ordner, Schlagworte, Zähler)
export async function refreshFolders() {
  await Promise.all([loadFolders(), loadTags()]);
  renderTree();
  renderTags();
  window.dispatchEvent(new Event('docina:folders-drawn'));
}
export function renderTags() {
  const box = $('#tag-list');
  if (!box) return;
  box.innerHTML = store.tags.filter((t) => t.count > 0 || store.tags.length < 30).map((t) => `<a class="tagpill ${store.currentTag === t.id ? 'active' : ''}" data-c="${esc(t.color)}" href="#/tag/${t.id}">${esc(t.name)}<span class="n">${t.count}</span></a>`).join('');
  hydrateIcons(box);
}
