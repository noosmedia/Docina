// Dokumente: Kacheln/Liste, Auswahl, Rechtsklickmenü, Sammelaktionen, Export
import { api, esc, icon, toast, modal, confirmDialog, promptDialog, menu, menuAt, fmtSize, fmtDate, relTime, $, hydrateIcons, pickFolder } from './ui.js';
import { store, local, setLocal } from './store.js';
import { folderById, pickFolderDialog, refreshFolders, pathOf } from './folders.js';

export const KIND = {
  pdf: { label: 'PDF', icon: 'file-text' }, image: { label: 'Bild', icon: 'image' }, office: { label: 'Office', icon: 'file-text' },
  text: { label: 'Text', icon: 'type' }, other: { label: 'Datei', icon: 'file' },
};
export function badge(d) {
  const e = (d.ext || '').toUpperCase();
  if (d.kind === 'image' && d.viewAs === 'pdf') return e || 'Bild';
  return e && e.length <= 5 ? e : KIND[d.kind]?.label || 'Datei';
}
const officeIcon = (ext) => /xls|ods|csv/.test(ext) ? 'sheet' : /ppt|odp/.test(ext) ? 'presentation' : 'file-text';

// ---------------------------------------------------------------- Kachel / Listenzeile
export function docCard(d, { trash = false } = {}) {
  const f = d.folderId ? folderById(d.folderId) : null;
  const ic = d.kind === 'office' ? officeIcon(d.ext) : KIND[d.kind]?.icon || 'file';
  const sel = Selection.has(d.id);
  const status = d.status === 'error' ? `<div class="dc-status err">${icon('alert')}<span>Fehler bei der Verarbeitung</span></div>`
    : d.status !== 'done' ? `<div class="dc-status"><span class="scanbar"></span><div class="spinner"></div><span>${esc(d.stage || 'Wartet …')}</span></div>` : '';
  const paper = d.thumb
    ? `<img src="/api/documents/${d.id}/thumb?v=${d.modified}" alt="" loading="lazy" onload="this.classList.add('loaded')">`
    : d.kind === 'text' && d.status === 'done' ? `<div class="dc-textprev" data-prev="${d.id}"></div>`
      : `<div class="dc-fallback">${icon(ic)}<b>${esc(badge(d))}</b></div>`;
  return `<div class="dcard ${sel ? 'selected' : ''}" data-id="${d.id}" data-k="${d.kind}" tabindex="0" draggable="true">
    <div class="dc-paper">${paper}
      <span class="dc-badge">${esc(badge(d))}</span>
      ${d.ocr ? `<span class="dc-ocr" title="Texterkennung durchgeführt – durchsuchbar">${icon('scan')}OCR</span>` : ''}
      ${status}
    </div>
    <button class="dc-check" data-act="check" title="Auswählen">${icon('check')}</button>
    ${trash ? '' : `<button class="dc-fav ${d.favorite ? 'on' : ''}" data-act="fav" title="${d.favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}">${icon(d.favorite ? 'star-fill' : 'star')}</button>`}
    <div class="dc-info">
      <div class="dc-title" title="${esc(d.title)}">${esc(d.title)}</div>
      <div class="dc-meta grid-only">${d.docDate ? `<span>${fmtDate(d.docDate, { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>` : ''}${d.pages > 1 ? `<span>· ${d.pages} Seiten</span>` : ''}</div>
      ${d.tags?.length ? `<div class="dc-tags">${d.tags.slice(0, 3).map((t) => `<span class="tagpill sm" data-c="${esc(t.color)}">${esc(t.name)}</span>`).join('')}</div>` : ''}
    </div>
    <div class="dc-col c-folder">${f ? `<span data-c="${esc(f.color)}">${esc(f.name)}</span>` : '<span class="muted">–</span>'}</div>
    <div class="dc-col c-date">${d.docDate ? fmtDate(d.docDate, { day: '2-digit', month: '2-digit', year: 'numeric' }) : '–'}</div>
    <div class="dc-col c-pages">${d.pages || '–'}</div>
    <div class="dc-col c-size">${fmtSize(d.size)}</div>
  </div>`;
}
export function listHead(sort, order) {
  const col = (k, l) => `<button data-sort="${k}" class="${sort === k ? 'on' : ''}">${l}${sort === k ? icon(order === 'asc' ? 'arrow-up' : 'arrow-down') : ''}</button>`;
  return `<div class="dlist-head"><span></span><span></span>${col('title', 'Titel')}<span>Ordner</span>${col('date', 'Datum')}${col('pages', 'Seiten')}${col('size', 'Größe')}<span></span></div>`;
}
// Textvorschau für Textdateien nachladen
export async function fillTextPreviews(root) {
  for (const el of root.querySelectorAll('[data-prev]:empty')) {
    try { const t = await api(`/api/documents/${el.dataset.prev}/text`); el.textContent = (t.pages[0]?.body || '').slice(0, 900); } catch { /* egal */ }
  }
}

// ---------------------------------------------------------------- Auswahl
export const Selection = {
  ids: new Set(), anchor: null, onChange: null,
  has(id) { return this.ids.has(id); },
  set(ids) { this.ids = new Set(ids); this.changed(); },
  toggle(id) { this.ids.has(id) ? this.ids.delete(id) : this.ids.add(id); this.anchor = id; this.changed(); },
  clear() { if (!this.ids.size) return; this.ids.clear(); this.changed(); },
  changed() {
    document.querySelectorAll('.dcard').forEach((c) => c.classList.toggle('selected', this.ids.has(c.dataset.id)));
    document.querySelectorAll('.dgrid').forEach((g) => g.classList.toggle('selecting', this.ids.size > 0));
    renderSelectBar();
    this.onChange && this.onChange();
  },
};

let barCtx = { trash: false, getDocs: () => [] };
export function setBarContext(ctx) { barCtx = ctx; renderSelectBar(); }
function renderSelectBar() {
  const bar = $('#selectbar');
  const n = Selection.ids.size;
  if (!n) { bar.hidden = true; return; }
  bar.hidden = false;
  const ids = [...Selection.ids];
  bar.innerHTML = `<span class="sb-count"><b>${n}</b> ausgewählt</span>
    ${barCtx.trash ? `<button class="btn" data-b="restore">${icon('undo')} Wiederherstellen</button><button class="btn danger" data-b="delete">${icon('trash')} Endgültig löschen</button>`
    : `<button class="btn" data-b="move">${icon('folder-input')} Verschieben</button>
       <button class="btn" data-b="tag">${icon('tag')} Schlagwort</button>
       <button class="btn" data-b="fav">${icon('star')} Favorit</button>
       <button class="btn" data-b="export">${icon('download')} Exportieren</button>
       <button class="btn" data-b="more">${icon('more')}</button>
       <button class="btn danger" data-b="trash">${icon('trash')} Löschen</button>`}
    <button class="icon-btn sm" data-b="clear" title="Auswahl aufheben (Esc)">${icon('x')}</button>`;
  bar.onclick = (e) => {
    const b = e.target.closest('[data-b]');
    if (!b) return;
    const a = b.dataset.b;
    if (a === 'clear') Selection.clear();
    else if (a === 'move') moveDocs(ids);
    else if (a === 'tag') tagDocs(ids);
    else if (a === 'fav') bulk(ids, 'favorite', { value: true }, 'Zu Favoriten hinzugefügt');
    else if (a === 'export') exportDialog({ ids, label: `${n} ausgewählte ${n === 1 ? 'Dokument' : 'Dokumente'}` });
    else if (a === 'trash') trashDocs(ids);
    else if (a === 'restore') bulk(ids, 'restore', {}, 'Wiederhergestellt');
    else if (a === 'delete') deleteDocs(ids);
    else if (a === 'more') menuAt(b, [
      { label: 'Aus Favoriten entfernen', icon: 'star', action: () => bulk(ids, 'favorite', { value: false }, 'Aus Favoriten entfernt') },
      { label: 'Texterkennung erneut (nur Seiten ohne Text)', icon: 'scan', action: () => bulk(ids, 'reocr', {}, 'Wird erneut verarbeitet') },
      { label: 'Texterkennung vollständig neu', icon: 'wand', action: () => bulk(ids, 'reocr', { force: true }, 'Wird vollständig neu erkannt') },
    ]);
  };
}

export async function bulk(ids, action, extra = {}, msg) {
  try {
    const r = await api('/api/documents/bulk', { method: 'POST', body: { ids, action, ...extra } });
    if (msg) toast(`${msg} (${r.count})`);
    if (['trash', 'restore', 'delete', 'move'].includes(action)) Selection.clear();
    await refreshFolders();
    window.dispatchEvent(new Event('docina:reload'));
    return r;
  } catch (e) { toast(e.message, 'error'); }
}
export async function moveDocs(ids) {
  const first = ids.length === 1 ? store.docCache?.get(ids[0]) : null;
  const dest = await pickFolderDialog({ title: ids.length === 1 ? `„${first?.title || 'Dokument'}“ verschieben nach …` : `${ids.length} Dokumente verschieben nach …`, current: first?.folderId || null });
  if (dest === undefined) return;
  await bulk(ids, 'move', { folderId: dest }, `Verschoben nach „${dest ? folderById(dest)?.name : 'Ohne Ordner'}“`);
}
export async function tagDocs(ids) {
  const name = await tagPrompt(ids.length);
  if (!name) return;
  await bulk(ids, 'addTag', { tag: name }, `Schlagwort „${name}“ vergeben`);
}
function tagPrompt(n) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`<h2>${icon('tag')} Schlagwort vergeben</h2><p class="sub">${n === 1 ? 'Für das Dokument' : `Für ${n} Dokumente`} – neues Schlagwort eingeben oder ein vorhandenes wählen.</p>
      <form class="form"><input class="input" name="t" placeholder="z. B. Rechnung, wichtig, 2025 …" required>
      <div class="chips">${store.tags.map((t) => `<button type="button" class="tagpill" data-c="${esc(t.color)}" data-t="${esc(t.name)}">${esc(t.name)}</button>`).join('')}</div>
      <div class="actions"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn primary">Vergeben</button></div></form>`,
      { onClose: () => { if (!done) resolve(null); } });
    m.root.addEventListener('click', (e) => { const t = e.target.closest('[data-t]'); if (t) { done = true; m.close(); resolve(t.dataset.t); } });
    m.root.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); const v = m.root.querySelector('input').value.trim(); if (v) { done = true; m.close(); resolve(v); } });
  });
}
export async function trashDocs(ids) {
  await bulk(ids, 'trash', {}, ids.length === 1 ? 'In den Papierkorb verschoben' : 'In den Papierkorb verschoben');
}
export async function deleteDocs(ids) {
  const ok = await confirmDialog(ids.length === 1 ? 'Dokument endgültig löschen?' : `${ids.length} Dokumente endgültig löschen?`, 'Die Dateien werden aus Docina entfernt. Das kann nicht rückgängig gemacht werden.', { ok: 'Endgültig löschen', danger: true });
  if (ok) await bulk(ids, 'delete', {}, 'Endgültig gelöscht');
}
export async function renameDoc(d) {
  const t = await promptDialog('Dokument umbenennen', { label: 'Titel', value: d.title, ok: 'Umbenennen' });
  if (!t || t === d.title) return;
  try { await api('/api/documents/' + d.id, { method: 'PUT', body: { title: t } }); toast('Umbenannt'); window.dispatchEvent(new Event('docina:reload')); } catch (e) { toast(e.message, 'error'); }
}
export async function toggleFav(d) {
  try {
    await api('/api/documents/' + d.id, { method: 'PUT', body: { favorite: !d.favorite } });
    d.favorite = !d.favorite;
    toast(d.favorite ? 'Zu Favoriten hinzugefügt' : 'Aus Favoriten entfernt');
    refreshFolders();
    return d.favorite;
  } catch (e) { toast(e.message, 'error'); }
}
export async function openExternal(d, original = false) {
  try { await api(`/api/documents/${d.id}/open`, { method: 'POST', body: { original } }); toast('Wird im Standardprogramm geöffnet'); } catch (e) { toast(e.message, 'error'); }
}

export function docMenu(d, x, y, { trash = false, onOpen } = {}) {
  const sel = Selection.ids.size > 1 && Selection.has(d.id) ? [...Selection.ids] : null;
  if (sel) {
    return menu(x, y, trash ? [
      { label: `${sel.length} wiederherstellen`, icon: 'undo', action: () => bulk(sel, 'restore', {}, 'Wiederhergestellt') },
      { label: `${sel.length} endgültig löschen`, icon: 'trash', danger: true, action: () => deleteDocs(sel) },
    ] : [
      { label: `${sel.length} verschieben nach …`, icon: 'folder-input', action: () => moveDocs(sel) },
      { label: 'Schlagwort vergeben …', icon: 'tag', action: () => tagDocs(sel) },
      { label: 'Zu Favoriten', icon: 'star', action: () => bulk(sel, 'favorite', { value: true }, 'Zu Favoriten hinzugefügt') },
      { label: 'Exportieren …', icon: 'download', action: () => exportDialog({ ids: sel, label: `${sel.length} ausgewählte Dokumente` }) },
      '-',
      { label: `${sel.length} in den Papierkorb`, icon: 'trash', danger: true, key: 'Entf', action: () => trashDocs(sel) },
    ]);
  }
  if (trash) {
    return menu(x, y, [
      { label: 'Ansehen', icon: 'eye', action: () => onOpen && onOpen(d) },
      { label: 'Wiederherstellen', icon: 'undo', action: () => bulk([d.id], 'restore', {}, 'Wiederhergestellt') },
      '-',
      { label: 'Endgültig löschen', icon: 'trash', danger: true, action: () => deleteDocs([d.id]) },
    ]);
  }
  menu(x, y, [
    { label: 'Öffnen', icon: 'eye', key: 'Enter', action: () => onOpen && onOpen(d) },
    { label: 'Im Standardprogramm öffnen / drucken', icon: 'printer', action: () => openExternal(d) },
    '-',
    { label: 'Umbenennen', icon: 'edit', key: 'F2', action: () => renameDoc(d) },
    { label: 'Verschieben nach …', icon: 'folder-input', action: () => moveDocs([d.id]) },
    { label: 'Schlagwort vergeben …', icon: 'tag', action: () => tagDocs([d.id]) },
    { label: d.favorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten', icon: 'star', action: () => toggleFav(d).then(() => window.dispatchEvent(new Event('docina:reload'))) },
    { label: 'Exportieren …', icon: 'download', action: () => exportDialog({ ids: [d.id], label: `„${d.title}“` }) },
    { label: 'Texterkennung erneut ausführen', icon: 'scan', action: () => bulk([d.id], 'reocr', { force: true }, 'Wird neu erkannt') },
    '-',
    { label: 'In den Papierkorb', icon: 'trash', danger: true, key: 'Entf', action: () => trashDocs([d.id]) },
  ]);
}

// ---------------------------------------------------------------- Export
export function exportDialog({ ids, folderId, all, label }) {
  const last = local('export.dir', '');
  const m = modal(`<h2>${icon('download')} Exportieren</h2><p class="sub">${esc(label || 'Dokumente')} exportieren.</p>
    <div class="form">
      <div class="field">Format<div class="tabs" data-fmt><button type="button" data-v="files" class="active">${icon('files', 'icon-sm')} Einzelne Dateien</button><button type="button" data-v="zip">${icon('archive', 'icon-sm')} ZIP-Archiv</button></div></div>
      <div class="field">Zielordner<div class="row"><input class="input" name="dir" value="${esc(last)}" placeholder="z. B. /home/…/Downloads"><button type="button" class="btn" data-pick>${icon('folder-open')} Wählen</button></div></div>
      <div class="imp-opts">
        <label class="check"><input type="checkbox" name="structure" checked> Ordnerstruktur übernehmen</label>
        <label class="check"><input type="checkbox" name="original"> Originaldateien statt durchsuchbarer PDFs</label>
      </div>
    </div>
    <div class="actions"><button class="btn" data-close>Abbrechen</button><button class="btn primary" data-go>${icon('download')} Exportieren</button></div>`);
  let fmt = 'files';
  const dirIn = m.root.querySelector('[name=dir]');
  if (!last) api('/api/fs').then((d) => { dirIn.value = d.places.find((p) => /Downloads$/.test(p)) || d.path; }).catch(() => {});
  m.root.querySelector('[data-fmt]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    fmt = b.dataset.v;
    m.root.querySelectorAll('[data-fmt] button').forEach((x) => x.classList.toggle('active', x === b));
  });
  m.root.querySelector('[data-pick]').addEventListener('click', async () => {
    const p = await pickFolder(dirIn.value, { title: 'Zielordner für den Export', sub: 'Wohin sollen die Dokumente kopiert werden?' });
    if (p) dirIn.value = p;
  });
  m.root.querySelector('[data-go]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = '<div class="spinner" style="width:18px;height:18px;border-width:2px"></div> Exportiere …';
    try {
      const r = await api('/api/export', { method: 'POST', body: {
        ids, folderId, all, dir: dirIn.value, format: fmt,
        structure: m.root.querySelector('[name=structure]').checked, original: m.root.querySelector('[name=original]').checked,
      } });
      setLocal('export.dir', dirIn.value);
      m.close();
      const done = modal(`<h2>${icon('check')} Export fertig</h2><p class="sub">${r.count} ${r.count === 1 ? 'Dokument' : 'Dokumente'} gespeichert in:</p>
        <div class="fs-path">${esc(r.path)}</div>
        <div class="actions"><button class="btn" data-reveal>${icon('folder-open')} Im Dateimanager zeigen</button><button class="btn primary" data-close>Fertig</button></div>`);
      done.root.querySelector('[data-reveal]').addEventListener('click', () => { api('/api/reveal', { method: 'POST', body: { path: r.path } }); done.close(); });
    } catch (er) { toast(er.message, 'error'); btn.disabled = false; btn.innerHTML = `${icon('download')} Exportieren`; }
  });
}

// ---------------------------------------------------------------- Raster mit Auswahl, Ziehen, Tastatur
// getDocs(): aktuelle Liste; open(d): Dokument öffnen
export function bindGrid(grid, { getDocs, open, trash = false }) {
  const byId = (id) => getDocs().find((d) => d.id === id);
  grid.addEventListener('click', async (e) => {
    const card = e.target.closest('.dcard');
    if (!card) return;
    const d = byId(card.dataset.id);
    if (!d) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'fav') {
      e.stopPropagation();
      const on = await toggleFav(d);
      const b = card.querySelector('.dc-fav');
      if (b && on !== undefined) { b.classList.toggle('on', on); b.innerHTML = icon(on ? 'star-fill' : 'star'); }
      return;
    }
    if (act === 'check' || e.ctrlKey || e.metaKey) { e.stopPropagation(); Selection.toggle(d.id); return; }
    if (e.shiftKey && Selection.anchor) {
      const list = getDocs().map((x) => x.id);
      const a = list.indexOf(Selection.anchor), b = list.indexOf(d.id);
      if (a >= 0 && b >= 0) { Selection.set(list.slice(Math.min(a, b), Math.max(a, b) + 1)); return; }
    }
    if (Selection.ids.size) { Selection.toggle(d.id); return; }
    open(d);
  });
  grid.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.dcard');
    if (!card) return;
    e.preventDefault();
    const d = byId(card.dataset.id);
    if (d) docMenu(d, e.clientX, e.clientY, { trash, onOpen: open });
  });
  grid.addEventListener('keydown', (e) => {
    const card = e.target.closest('.dcard');
    if (!card) return;
    const d = byId(card.dataset.id);
    if (!d) return;
    if (e.key === 'Enter') { e.preventDefault(); open(d); }
    else if (e.key === ' ') { e.preventDefault(); Selection.toggle(d.id); }
    else if (e.key === 'F2' && !trash) { e.preventDefault(); renameDoc(d); }
    else if (e.key === 'Delete') { e.preventDefault(); const ids = Selection.ids.size ? [...Selection.ids] : [d.id]; trash ? deleteDocs(ids) : trashDocs(ids); }
    else if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const cards = [...grid.querySelectorAll('.dcard')];
      const i = cards.indexOf(card);
      const cols = grid.classList.contains('as-list') ? 1 : Math.max(1, Math.round(grid.clientWidth / (card.offsetWidth + 18)));
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
      cards[Math.max(0, Math.min(cards.length - 1, i + step))]?.focus();
    }
  });
  if (!trash) {
    grid.addEventListener('dragstart', (e) => {
      const card = e.target.closest('.dcard');
      if (!card) return;
      const ids = Selection.has(card.dataset.id) ? [...Selection.ids] : [card.dataset.id];
      e.dataTransfer.setData('application/x-docina-docs', JSON.stringify(ids));
      e.dataTransfer.effectAllowed = 'move';
      const g = document.createElement('div');
      g.className = 'drag-ghost';
      g.innerHTML = `${icon('files')} ${ids.length === 1 ? esc(byId(ids[0])?.title || '1 Dokument') : ids.length + ' Dokumente'}`;
      document.body.append(g);
      e.dataTransfer.setDragImage(g, 20, 20);
      setTimeout(() => g.remove(), 0);
      card.classList.add('dragging');
    });
    grid.addEventListener('dragend', (e) => e.target.closest?.('.dcard')?.classList.remove('dragging'));
  }
}

// Ordnerpfad als Text (für Suchtreffer, Infos)
export function folderTrail(folderId) {
  return folderId ? pathOf(folderId).map((f) => f.name).join(' › ') : 'Ohne Ordner';
}
export { relTime };
export function hydrate(root) { hydrateIcons(root); }
