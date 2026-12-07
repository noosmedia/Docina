// Dokumentenliste: Alle, Ordner, Favoriten, Zuletzt, Schlagwort, Ohne Ordner, Fehler, Papierkorb
import { api, esc, icon, toast, confirmDialog, debounce, hydrateIcons, fmtSize } from '../ui.js';
import { store, local, setLocal } from '../store.js';
import { viewControl } from '../viewctl.js';
import { folderById, childrenOf, deepCount, pathOf, newFolder, folderMenu, editFolder, refreshFolders } from '../folders.js';
import { docCard, listHead, bindGrid, fillTextPreviews, Selection, setBarContext, exportDialog } from '../docs.js';
import { openViewer } from '../viewer.js';
import { openImportDialog } from '../importer.js';

const PAGE = 200;
const META = {
  docs: { title: 'Alle Dokumente', icon: 'files', c1: '#6366f1', c2: '#ec4899', sub: 'Deine gesamte Ablage' },
  favorites: { title: 'Favoriten', icon: 'star', c1: '#fbbf24', c2: '#f97316', sub: 'Mit Stern markierte Dokumente', q: 'fav=1' },
  recent: { title: 'Zuletzt hinzugefügt', icon: 'clock', c1: '#12d6a0', c2: '#22d3ee', sub: 'Importe der letzten 30 Tage', q: 'recent=1' },
  trash: { title: 'Papierkorb', icon: 'trash', c1: '#fb7185', c2: '#f97316', sub: 'Gelöschte Dokumente – wiederherstellen oder endgültig löschen', q: 'trash=1' },
  errors: { title: 'Mit Fehlern', icon: 'alert', c1: '#ef4444', c2: '#f97316', sub: 'Dokumente, bei denen die Verarbeitung fehlgeschlagen ist', q: 'errors=1' },
  unfiled: { title: 'Ohne Ordner', icon: 'inbox', c1: '#94a3b8', c2: '#a78bfa', sub: 'Dokumente, die noch keinem Ordner zugeordnet sind', q: 'folder=none' },
};
const KINDS = [['', 'Alle'], ['pdf', 'PDF'], ['image', 'Bilder'], ['office', 'Office'], ['text', 'Text'], ['other', 'Sonstige']];
const SORTS = [['added', 'Hinzugefügt'], ['date', 'Dokumentdatum'], ['title', 'Name'], ['size', 'Größe'], ['pages', 'Seitenzahl'], ['kind', 'Dateityp']];

export async function render(page, { name, args, query }) {
  let meta = META[name] ? { ...META[name] } : null;
  const isTrash = name === 'trash';
  let folder = null, tag = null;
  if (name === 'folder') {
    folder = folderById(args[0]);
    if (!folder) { page.innerHTML = `<div class="empty-state"><div class="es-icon">${icon('folder')}</div><h3>Ordner nicht gefunden</h3><p>Vielleicht wurde er gelöscht.</p><a class="btn primary" href="#/docs">Alle Dokumente</a></div>`; return; }
    meta = { title: folder.name, icon: 'folder', color: folder.color };
  } else if (name === 'tag') {
    tag = store.tags.find((t) => t.id === args[0]);
    if (!tag) { page.innerHTML = `<div class="empty-state"><div class="es-icon">${icon('tag')}</div><h3>Schlagwort nicht gefunden</h3></div>`; return; }
    meta = { title: tag.name, icon: 'tag', color: tag.color, sub: 'Dokumente mit diesem Schlagwort' };
  }
  const key = name === 'folder' ? 'folder' : name;
  const st = {
    kind: query.get('kind') || '', filter: '', sort: local(`sort.${key}`, name === 'folder' || name === 'tag' ? 'title' : 'added'),
    order: local(`order.${key}`, name === 'folder' || name === 'tag' ? 'asc' : 'desc'), deep: local('folder.deep', false),
    items: [], total: 0, kinds: {},
  };
  if (name === 'docs') st.deep = true;

  const vc = viewControl('docs.' + key, { size: 180, min: 120, max: 340, step: 10 });
  const subs = folder ? childrenOf(folder.id) : [];
  const subCounts = subs.map((f) => deepCount(f.id));
  const trail = folder ? pathOf(folder.id) : [];
  const colorAttr = meta.color ? `data-c="${esc(meta.color)}"` : `style="--c1:${meta.c1};--c2:${meta.c2}"`;

  page.innerHTML = `
    ${folder ? `<nav class="crumbs"><a href="#/docs" data-drop-folder="">${icon('home', 'icon-sm')} Alle Dokumente</a>${trail.slice(0, -1).map((f) => `${icon('chevron-right', 'icon-sm')}<a href="#/folder/${f.id}" data-drop-folder="${f.id}">${esc(f.name)}</a>`).join('')}</nav>` : ''}
    <div class="page-head" ${colorAttr}>
      <div><h1><span class="hicon">${icon(meta.icon)}</span><span>${esc(meta.title)}</span></h1>
        <div class="sub" data-sub>${esc(meta.sub || '')}</div></div>
      <div class="head-actions">
        ${folder ? `<button class="btn" data-a="sub">${icon('folder-plus')} Unterordner</button><button class="btn primary" data-a="import">${icon('upload')} Hierher importieren</button><button class="icon-btn" data-a="fmenu" title="Ordner-Aktionen">${icon('more')}</button>` : ''}
        ${name === 'docs' ? `<button class="btn" data-a="exportall">${icon('download')} Alles exportieren</button><button class="btn primary" data-a="import">${icon('upload')} Importieren</button>` : ''}
        ${isTrash ? `<button class="btn danger" data-a="empty">${icon('trash')} Papierkorb leeren</button>` : ''}
        ${name === 'errors' ? `<button class="btn primary" data-a="retry">${icon('refresh')} Alle erneut versuchen</button>` : ''}
      </div>
    </div>
    ${folder ? `<div class="ftiles stagger" data-subs style="margin-bottom:22px">${subs.map((f) => `<div class="ftile" data-c="${esc(f.color)}" data-fid="${f.id}" data-drop-folder="${f.id}" style="min-height:104px">
        <span class="ft-more" data-more>${icon('more')}</span><span class="ft-ic">${icon('folder')}</span>
        <div><div class="ft-name" style="margin-top:8px">${esc(f.name)}</div><div class="ft-meta">${deepCount(f.id)} ${deepCount(f.id) === 1 ? 'Dokument' : 'Dokumente'}</div></div></div>`).join('')}
      <button class="ftile new" data-a="sub" style="min-height:104px"><span class="ft-ic">${icon('folder-plus')}</span><b>Unterordner</b></button></div>` : ''}
    <div class="toolbar" data-toolbar>
      <div class="chips" data-kinds></div>
      ${folder && subs.length ? `<label class="check" style="font-size:13px;margin-left:6px"><input type="checkbox" data-deep ${st.deep ? 'checked' : ''}> mit Unterordnern</label>` : ''}
      <span class="spacer"></span>
      <div class="filter-in">${icon('filter')}<input placeholder="Titel filtern …" data-filter></div>
      <select data-sort>${SORTS.map(([k, l]) => `<option value="${k}" ${st.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="icon-btn sm" data-a="order" title="Reihenfolge umkehren">${icon(st.order === 'asc' ? 'arrow-up' : 'arrow-down')}</button>
      <button class="icon-btn sm" data-a="selall" title="Alle auswählen (Strg+A)">${icon('check-square')}</button>
      <span data-vc></span>
    </div>
    <div class="dgrid" data-grid></div>
    <div class="load-more" data-more-box hidden><button class="btn" data-a="more">${icon('chevron-down')} Weitere laden</button></div>
    <div data-sentinel style="height:1px"></div>`;
  page.querySelector('[data-vc]').replaceWith(vc.node);
  hydrateIcons(page);
  const grid = page.querySelector('[data-grid]');
  vc.attach(grid);
  setBarContext({ trash: isTrash });

  const params = (offset, limit) => {
    const p = new URLSearchParams(meta.q || '');
    if (folder) { p.set('folder', folder.id); if (st.deep) p.set('deep', '1'); }
    if (tag) p.set('tag', tag.id);
    if (st.kind) p.set('kind', st.kind);
    if (st.filter) p.set('filter', st.filter);
    p.set('sort', st.sort); p.set('order', st.order);
    p.set('offset', offset); p.set('limit', limit);
    return p;
  };
  let loading = false;
  async function load(reset = true) {
    if (loading) return;
    loading = true;
    try {
      const limit = reset ? Math.max(PAGE, st.items.length) : PAGE;
      const r = await api('/api/documents?' + params(reset ? 0 : st.items.length, limit));
      st.items = reset ? r.items : st.items.concat(r.items);
      st.total = r.total; st.kinds = r.kinds;
      st.items.forEach((d) => store.docCache.set(d.id, d));
      draw(reset);
    } catch (e) { toast(e.message, 'error'); }
    loading = false;
  }
  function drawKinds() {
    const box = page.querySelector('[data-kinds]');
    const all = Object.values(st.kinds).reduce((a, b) => a + b, 0);
    box.innerHTML = KINDS.filter(([k]) => !k || st.kinds[k] || st.kind === k).map(([k, l]) => `<button class="chip ${st.kind === k ? 'active' : ''}" data-kind="${k}" ${k ? `data-k="${k}"` : ''}>${l} <span class="n">${k ? (st.kinds[k] || 0) : (st.kind ? '' : all)}</span></button>`).join('');
  }
  function draw() {
    drawKinds();
    const sub = page.querySelector('[data-sub]');
    const bytes = st.items.reduce((s, d) => s + (d.size || 0), 0);
    sub.textContent = `${st.total.toLocaleString('de-DE')} ${st.total === 1 ? 'Dokument' : 'Dokumente'}${st.items.length ? ` · ${fmtSize(bytes)}${st.items.length < st.total ? ' (geladen)' : ''}` : ''}${meta.sub && !folder ? ' · ' + meta.sub : ''}`;
    if (!st.items.length) {
      grid.classList.remove('as-list');
      grid.style.display = 'block';
      grid.innerHTML = emptyHtml();
    } else {
      grid.style.display = '';
      vc.attach(grid);
      grid.innerHTML = listHead(st.sort, st.order) + st.items.map((d) => docCard(d, { trash: isTrash })).join('');
      grid.classList.toggle('selecting', Selection.ids.size > 0);
      // Einblenden nur beim ersten Aufbau – beim Live-Aktualisieren sollen die Kacheln ruhig stehen bleiben
      if (st.drawnOnce) grid.classList.add('calm'); else st.drawnOnce = true;
    }
    page.querySelector('[data-more-box]').hidden = st.items.length >= st.total;
    hydrateIcons(grid);
    fillTextPreviews(grid);
  }
  function emptyHtml() {
    if (st.filter || st.kind) return `<div class="empty-state"><div class="es-icon">${icon('filter')}</div><h3>Nichts gefunden</h3><p>Kein Dokument passt zu diesem Filter.</p></div>`;
    if (isTrash) return `<div class="empty-state" style="--c1:#fb7185;--c2:#f97316"><div class="es-icon">${icon('trash')}</div><h3>Der Papierkorb ist leer</h3><p>Gelöschte Dokumente landen hier und können wiederhergestellt werden.</p></div>`;
    if (name === 'favorites') return `<div class="empty-state" style="--c1:#fbbf24;--c2:#f97316"><div class="es-icon">${icon('star')}</div><h3>Noch keine Favoriten</h3><p>Klick bei einem Dokument auf den Stern, damit es hier erscheint.</p></div>`;
    if (name === 'errors') return `<div class="empty-state" style="--c1:#10b981;--c2:#22d3ee"><div class="es-icon">${icon('check')}</div><h3>Alles in Ordnung</h3><p>Bei keinem Dokument ist ein Fehler aufgetreten.</p></div>`;
    if (folder && subs.length && !st.deep) return `<div class="empty-state"><p>In diesem Ordner liegen direkt keine Dokumente – schau in die Unterordner oder setze oben den Haken „mit Unterordnern“.</p></div>`;
    return `<div class="dropzone" data-a="import"><div class="dz-icon">${icon('upload')}</div><h3>${folder ? `„${esc(folder.name)}“ ist noch leer` : 'Noch keine Dokumente'}</h3><p>Dateien oder ganze Ordner hierher ziehen oder klicken zum Auswählen.</p></div>`;
  }

  bindGrid(grid, { getDocs: () => st.items, open: (d) => openViewer(d.id, { list: st.items }), trash: isTrash });

  page.addEventListener('click', async (e) => {
    const kind = e.target.closest('[data-kind]');
    if (kind) { st.kind = kind.dataset.kind; load(); return; }
    const sortB = e.target.closest('.dlist-head [data-sort]');
    if (sortB) {
      const k = sortB.dataset.sort;
      if (st.sort === k) st.order = st.order === 'asc' ? 'desc' : 'asc'; else { st.sort = k; st.order = k === 'title' ? 'asc' : 'desc'; }
      setLocal(`sort.${key}`, st.sort); setLocal(`order.${key}`, st.order);
      page.querySelector('[data-sort]').value = st.sort;
      updateOrderBtn(); load(); return;
    }
    if (e.target.closest('[data-more]')) {
      e.stopPropagation();
      const t = e.target.closest('[data-fid]'); const r = e.target.closest('[data-more]').getBoundingClientRect();
      folderMenu(folderById(t.dataset.fid), r.left, r.bottom + 4); return;
    }
    const ft = e.target.closest('.ftile[data-fid]');
    if (ft) { location.hash = '#/folder/' + ft.dataset.fid; return; }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'import') openImportDialog(folder?.id || null);
    else if (a === 'sub') newFolder(folder.id);
    else if (a === 'fmenu') { const r = e.target.closest('[data-a]').getBoundingClientRect(); folderMenu(folder, r.left - 160, r.bottom + 6); }
    else if (a === 'order') { st.order = st.order === 'asc' ? 'desc' : 'asc'; setLocal(`order.${key}`, st.order); updateOrderBtn(); load(); }
    else if (a === 'selall') {
      // zweiter Klick: sind schon alle ausgewählt, wird die Auswahl aufgehoben
      if (allSelected()) Selection.clear(); else selectAll();
    }
    else if (a === 'more') load(false);
    else if (a === 'exportall') exportDialog({ all: true, label: `Alle ${st.total} Dokumente` });
    else if (a === 'empty') {
      if (!st.total) return toast('Der Papierkorb ist schon leer');
      if (await confirmDialog('Papierkorb leeren?', `${st.total} ${st.total === 1 ? 'Dokument wird' : 'Dokumente werden'} endgültig gelöscht. Das kann nicht rückgängig gemacht werden.`, { ok: 'Endgültig löschen', danger: true })) {
        try { const r = await api('/api/trash/empty', { method: 'POST' }); toast(`${r.count} Dokumente endgültig gelöscht`); refreshFolders(); load(); } catch (er) { toast(er.message, 'error'); }
      }
    } else if (a === 'retry') {
      const r = await api('/api/maintenance/retry-errors', { method: 'POST' });
      toast(`${r.count} Dokumente werden erneut verarbeitet`);
      setTimeout(load, 600);
    }
  });
  page.addEventListener('contextmenu', (e) => {
    const ft = e.target.closest('.ftile[data-fid]');
    if (ft) { e.preventDefault(); folderMenu(folderById(ft.dataset.fid), e.clientX, e.clientY); }
  });
  const updateOrderBtn = () => { const b = page.querySelector('[data-a="order"]'); b.innerHTML = icon(st.order === 'asc' ? 'arrow-up' : 'arrow-down'); };
  page.querySelector('[data-sort]').addEventListener('change', (e) => { st.sort = e.target.value; setLocal(`sort.${key}`, st.sort); load(); });
  page.querySelector('[data-filter]').addEventListener('input', debounce((e) => { st.filter = e.target.value.trim(); load(); }, 250));
  page.querySelector('[data-deep]')?.addEventListener('change', (e) => { st.deep = e.target.checked; setLocal('folder.deep', st.deep); load(); });

  // Werkzeugleiste beim Scrollen hervorheben, weitere Dokumente beim Erreichen des Endes nachladen
  const view = document.getElementById('view');
  const tb = page.querySelector('[data-toolbar]');
  const onScroll = () => tb.classList.toggle('stuck', tb.getBoundingClientRect().top <= view.getBoundingClientRect().top + 2);
  view.addEventListener('scroll', onScroll, { passive: true });
  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting && st.items.length < st.total && !loading) load(false); }, { root: view, rootMargin: '600px' });
  io.observe(page.querySelector('[data-sentinel]'));

  // Alle passenden Dokumente auswählen – auch die noch nicht nachgeladenen (Kennungen in Blöcken vom Server holen)
  const allSelected = () => st.total > 0 && Selection.ids.size >= st.total && st.items.every((d) => Selection.has(d.id));
  async function selectAll() {
    if (st.items.length >= st.total) { Selection.set(st.items.map((d) => d.id)); return; }
    try {
      const ids = [];
      for (let off = 0; off < st.total; off += 1000) {
        const r = await api('/api/documents?' + params(off, 1000));
        r.items.forEach((d) => ids.push(d.id));
        if (r.items.length < 1000) break;
      }
      Selection.set(ids);
    } catch (e) { toast(e.message, 'error'); }
  }
  // Strg+A: alle auswählen
  const onKey = (e) => {
    if (e.ctrlKey && e.key.toLowerCase() === 'a' && !e.target.closest('input, textarea') && !document.querySelector('.modal-back, .viewer:not([hidden])')) { e.preventDefault(); selectAll(); }
  };
  document.addEventListener('keydown', onKey);

  // Live-Aktualisierung
  const reload = debounce(() => { if (page.isConnected) load(); }, 500);
  const onDoc = async (e) => {
    const ev = e.detail;
    if (ev.type !== 'update' && ev.type !== 'done') return reload();
    const i = st.items.findIndex((d) => d.id === ev.id);
    if (i < 0) return;
    try {
      const d = await api('/api/documents/' + ev.id);
      st.items[i] = d; store.docCache.set(d.id, d);
      const card = grid.querySelector(`.dcard[data-id="${d.id}"]`);
      if (card) { grid.classList.add('calm'); card.outerHTML = docCard(d, { trash: isTrash }); hydrateIcons(grid); fillTextPreviews(grid); }
    } catch { /* egal */ }
  };
  const onFolders = () => {
    if (folder && !folderById(folder.id)) return;
    if (folder) {
      // Unterordner-Kacheln und Kopf neu, wenn sich Ordner geändert haben
      const f = folderById(folder.id);
      if (f.name !== folder.name || f.color !== folder.color || childrenOf(f.id).length !== subs.length || childrenOf(f.id).some((c, i) => c.id !== subs[i]?.id || c.name !== subs[i]?.name || deepCount(c.id) !== subCounts[i])) {
        window.dispatchEvent(new Event('docina:rerender'));
        return;
      }
    }
    reload();
  };
  window.addEventListener('docina:doc', onDoc);
  window.addEventListener('docina:reload', reload);
  window.addEventListener('docina:folders-drawn', onFolders);

  await load();
  return () => {
    window.removeEventListener('docina:doc', onDoc);
    window.removeEventListener('docina:reload', reload);
    window.removeEventListener('docina:folders-drawn', onFolders);
    document.removeEventListener('keydown', onKey);
    view.removeEventListener('scroll', onScroll);
    io.disconnect();
    vc.attach(null);
  };
}
