// Docina – Start der Oberfläche, Navigation, Hintergrund, Suche, Live-Aktualisierung
import { api, hydrateIcons, $, $$, toast, esc, icon, debounce, el, fmtDate } from './ui.js';
import { store, setLocal } from './store.js';
import { initControls, applyMode, Controls } from './controls.js';
import { initTree, initFolderDrops, refreshFolders, renderTree, renderTags, folderById, pathOf } from './folders.js';
import { openViewer, closeViewer, isViewerOpen } from './viewer.js';
import { openImportDialog, entriesFromDrop, uploadEntries, onImportProgress } from './importer.js';
import { Selection } from './docs.js';
import * as home from './views/home.js';
import * as browse from './views/browse.js';
import * as searchView from './views/search.js';
import * as settings from './views/settings.js';

store.docCache = new Map();
const routes = { '': home, home, docs: browse, favorites: browse, recent: browse, folder: browse, tag: browse, trash: browse, errors: browse, unfiled: browse, search: searchView, settings };
let cleanup = null;
let navToken = 0;

export function applySettings() {
  const s = store.settings;
  document.documentElement.dataset.theme = s.theme || 'aurora';
  setLocal('theme', s.theme || 'aurora');
  document.documentElement.classList.toggle('no-anim', s.animations === false);
  applyMode();
  background.refreshColors();
}

let current = { mod: home, ctx: { name: 'home', args: [], query: new URLSearchParams() } };
let pendingRerender = false;

async function navigate() {
  if (isViewerOpen()) closeViewer();
  document.querySelectorAll('.modal-back, .menu').forEach((m) => m.remove());
  Controls.close();
  closeSearchPop();
  Selection.clear();
  const hash = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = hash.split('?');
  const [name, ...rest] = pathPart.split('/');
  const mod = routes[name] || home;
  const navName = routes[name] ? (name || 'home') : 'home';
  store.currentFolder = name === 'folder' ? rest[0] : null;
  store.currentTag = name === 'tag' ? rest[0] : null;
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === navName));
  renderTree(); renderTags();
  if (name !== 'search') $('#search').value = '';
  current = { mod, ctx: { name: navName, args: rest.map(decodeURIComponent), query: new URLSearchParams(queryPart || '') } };
  if (document.startViewTransition && store.settings.animations !== false) document.startViewTransition(() => renderCurrent(true));
  else renderCurrent(true);
}

// aktuelle Seite (neu) zeichnen; fresh=false behält die Scrollposition
async function renderCurrent(fresh = false) {
  const token = ++navToken;
  const view = $('#view');
  const keep = fresh ? 0 : view.scrollTop;
  if (cleanup) { try { cleanup(); } catch { /* ignorieren */ } }
  cleanup = null;
  const page = document.createElement('div');
  if (!fresh) page.style.animation = 'none';
  try {
    const c = await current.mod.render(page, current.ctx);
    if (token !== navToken) { if (typeof c === 'function') c(); return; }
    cleanup = typeof c === 'function' ? c : null;
  } catch (e) {
    console.error(e);
    page.innerHTML = `<div class="empty-state"><h3>Da ist etwas schiefgelaufen</h3><p>${esc(e.message)}</p></div>`;
  }
  view.innerHTML = '';
  view.append(page);
  hydrateIcons(view);
  view.scrollTop = keep;
}
window.addEventListener('docina:rerender', () => {
  if (isViewerOpen() || document.querySelector('.modal-back')) { pendingRerender = true; return; }
  renderCurrent(false);
});
window.addEventListener('docina:viewer-closed', () => { if (pendingRerender) { pendingRerender = false; renderCurrent(false); } });
window.addEventListener('docina:apply-settings', () => applySettings());

// ---------------------------------------------------------------- Uhr & Zähler in der Seitenleiste
function tickClock() {
  const now = new Date();
  $('#clock').innerHTML = `<div class="t">${now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</div>
    <div class="d">${now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</div>`;
}
const refreshCounts = debounce(async () => {
  try {
    const s = await api('/api/stats');
    $('#cnt-all').textContent = s.docs || '';
    $('#cnt-fav').textContent = s.favorites || '';
    $('#cnt-trash').textContent = s.trash || '';
    store.stats = s;
  } catch { /* egal */ }
}, 400);

// ---------------------------------------------------------------- Animierter Hintergrund (wie Medina)
const background = (() => {
  const canvas = $('#bg');
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, colors = [], bgColor = '#07061a', last = 0, light = false;
  const blobs = Array.from({ length: 5 }, (_, i) => ({ x: Math.random(), y: Math.random(), r: 0.35 + Math.random() * 0.3, sx: (Math.random() - 0.5) * 0.00004, sy: (Math.random() - 0.5) * 0.00004, ph: Math.random() * 6.28, c: i % 4 }));
  // schwebende „Papierfetzen“ statt Sterne – passend zu Dokumenten
  const flakes = Array.from({ length: 26 }, () => ({ x: Math.random(), y: Math.random(), s: 3 + Math.random() * 6, r: Math.random() * 6.28, vr: (Math.random() - .5) * .0004, vy: .000006 + Math.random() * .00001, a: .05 + Math.random() * .1 }));
  function resize() { w = canvas.width = Math.round(innerWidth * 0.5); h = canvas.height = Math.round(innerHeight * 0.5); }
  function refreshColors() {
    const cs = getComputedStyle(document.documentElement);
    colors = ['--blob-1', '--blob-2', '--blob-3', '--blob-4'].map((v) => cs.getPropertyValue(v).trim() || '#6d28d9');
    bgColor = getComputedStyle(document.body).backgroundColor || '#07061a';
    light = document.documentElement.dataset.mode === 'light';
    draw(performance.now(), true);
  }
  const hexA = (hex, a) => { const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex); return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : `rgba(109,40,217,${a})`; };
  function draw(t, force) {
    if (!force && t - last < 33) return;
    const dt = Math.min(120, t - last);
    last = t;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = bgColor; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const k = light ? 0.5 : 1;
    for (const b of blobs) {
      b.x += b.sx * dt; b.y += b.sy * dt;
      if (b.x < -0.1 || b.x > 1.1) b.sx *= -1;
      if (b.y < -0.1 || b.y > 1.1) b.sy *= -1;
      const R = Math.max(w, h) * b.r * (1 + Math.sin(t / 4000 + b.ph) * 0.12);
      const g = ctx.createRadialGradient(b.x * w, b.y * h, 0, b.x * w, b.y * h, R);
      g.addColorStop(0, hexA(colors[b.c], 0.42 * k)); g.addColorStop(0.5, hexA(colors[b.c], 0.12 * k)); g.addColorStop(1, hexA(colors[b.c], 0));
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    ctx.globalCompositeOperation = 'source-over';
    for (const f of flakes) {
      f.y -= f.vy * dt; f.r += f.vr * dt;
      if (f.y < -0.05) { f.y = 1.05; f.x = Math.random(); }
      ctx.save();
      ctx.translate(f.x * w, f.y * h); ctx.rotate(f.r);
      ctx.fillStyle = light ? `rgba(60,50,140,${f.a * .6})` : `rgba(255,255,255,${f.a})`;
      ctx.fillRect(-f.s / 2, -f.s * .65, f.s, f.s * 1.3);
      ctx.restore();
    }
  }
  function loop(t) {
    requestAnimationFrame(loop);
    if (document.hidden || isViewerOpen() || store.settings?.animations === false) return;
    draw(t);
  }
  addEventListener('resize', () => { resize(); draw(performance.now(), true); });
  addEventListener('mode:change', () => { refreshColors(); requestAnimationFrame(() => refreshColors()); });
  resize();
  return { start: () => requestAnimationFrame(loop), refreshColors };
})();

// ---------------------------------------------------------------- Suchfeld oben: Sofort-Ergebnisse
let popIdx = -1;
function closeSearchPop() { $('#search-pop').hidden = true; popIdx = -1; }
function highlightSnippet(s) {
  return esc(s || '').replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
}
function initSearch() {
  const inp = $('#search'), pop = $('#search-pop');
  let token = 0;
  const run = debounce(async () => {
    const q = inp.value.trim();
    if (q.length < 2) { closeSearchPop(); return; }
    const my = ++token;
    try {
      const r = await api('/api/search?limit=6&q=' + encodeURIComponent(q));
      if (my !== token || document.activeElement !== inp) return;
      pop.innerHTML = (r.results.length ? r.results.map((e, i) => `<div class="sp-item" data-i="${i}">
          <div class="sp-thumb">${e.doc.thumb ? `<img src="/api/documents/${e.doc.id}/thumb?v=${e.doc.modified}" alt="">` : icon('file-text')}</div>
          <div class="sp-body"><div class="sp-title">${esc(e.doc.title)}</div>
          ${e.snippet ? `<div class="sp-snip">${highlightSnippet(e.snippet)}</div>` : ''}
          <div class="sp-meta">${esc(e.folderPath.map((f) => f.name).join(' › ') || 'Ohne Ordner')}${e.hits ? ` · ${e.hits} Treffer` : ''}${e.pages.length ? ` · Seite ${e.pages.slice(0, 4).map((p) => p.page).join(', ')}${e.pages.length > 4 ? ' …' : ''}` : ''}</div></div></div>`).join('')
        : `<div class="sp-empty">Keine Dokumente mit „${esc(q)}“ gefunden</div>`)
        + (r.results.length ? `<div class="sp-all" data-all>${icon('search', 'icon-sm')} Alle ${r.total} Ergebnisse anzeigen <kbd>Enter</kbd></div>` : '');
      pop.hidden = false; popIdx = -1;
      pop._r = r; pop._q = q;
    } catch { /* egal */ }
  }, 220);
  inp.addEventListener('input', run);
  inp.addEventListener('focus', () => { if (inp.value.trim().length >= 2) run(); });
  inp.addEventListener('blur', () => setTimeout(closeSearchPop, 180));
  inp.addEventListener('keydown', (e) => {
    const items = $$('.sp-item, .sp-all', pop);
    if (e.key === 'ArrowDown' && !pop.hidden) { e.preventDefault(); popIdx = Math.min(items.length - 1, popIdx + 1); items.forEach((x, i) => x.classList.toggle('hover', i === popIdx)); }
    else if (e.key === 'ArrowUp' && !pop.hidden) { e.preventDefault(); popIdx = Math.max(-1, popIdx - 1); items.forEach((x, i) => x.classList.toggle('hover', i === popIdx)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (popIdx >= 0 && items[popIdx]) { items[popIdx].dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return; }
      const q = inp.value.trim();
      if (q) { closeSearchPop(); location.hash = '#/search/' + encodeURIComponent(q); inp.blur(); }
    } else if (e.key === 'Escape') { inp.value = ''; closeSearchPop(); inp.blur(); }
  });
  pop.addEventListener('mousedown', (e) => {
    e.preventDefault();
    if (e.target.closest('[data-all]')) { closeSearchPop(); location.hash = '#/search/' + encodeURIComponent(pop._q); inp.blur(); return; }
    const it = e.target.closest('[data-i]');
    if (!it) return;
    const r = pop._r.results[+it.dataset.i];
    closeSearchPop(); inp.blur();
    openViewer(r.doc.id, { q: pop._q, list: pop._r.results.map((x) => x.doc) });
  });
}

// ---------------------------------------------------------------- Dateien aus dem Dateimanager ablegen
function initGlobalDrop() {
  const ov = $('#drop-overlay');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const targetFolder = (e) => {
    const t = e.target.closest?.('[data-drop-folder]');
    if (t) return t.dataset.dropFolder || null;
    return store.currentFolder || null;
  };
  document.addEventListener('dragenter', (e) => {
    if (!hasFiles(e) || document.querySelector('.modal-back')) return;
    depth++;
    const f = targetFolder(e);
    $('#drop-target').textContent = `Ziel: ${f ? pathOf(f).map((x) => x.name).join(' › ') : 'Ohne Ordner'} – ganze Ordner werden mit ihrer Struktur übernommen und per Texterkennung durchsuchbar.`;
    ov.hidden = false;
  });
  document.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) ov.hidden = true; });
  document.addEventListener('dragover', (e) => {
    if (!hasFiles(e) || document.querySelector('.modal-back')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const f = targetFolder(e);
    const t = `Ziel: ${f ? pathOf(f).map((x) => x.name).join(' › ') : 'Ohne Ordner'} – ganze Ordner werden mit ihrer Struktur übernommen und per Texterkennung durchsuchbar.`;
    if ($('#drop-target').textContent !== t) $('#drop-target').textContent = t;
  });
  document.addEventListener('drop', async (e) => {
    depth = 0; ov.hidden = true;
    if (!hasFiles(e) || document.querySelector('.modal-back')) return;
    e.preventDefault();
    const folder = targetFolder(e);
    const entries = await entriesFromDrop(e.dataTransfer);
    uploadEntries(entries, folder, true);
  });
}

// ---------------------------------------------------------------- Warteschlange (Texterkennung) oben rechts
let queueMax = 0;
function showQueue(q) {
  const btn = $('#queue-btn');
  const busy = q.total > 0;
  btn.hidden = !busy;
  if (!busy) { queueMax = 0; $('.queue-pop')?.remove(); return; }
  queueMax = Math.max(queueMax, q.total + q.done + q.failed);
  const doneN = queueMax - q.total;
  $('#queue-n').textContent = q.total;
  $('#qr-fg').style.strokeDashoffset = String(94.25 * (1 - (queueMax ? doneN / queueMax : 0)));
  btn.dataset.tip = `Texterkennung: ${q.running.length} in Arbeit, ${q.waiting} warten`;
  const pop = $('.queue-pop');
  if (pop) fillQueuePop(pop, q);
}
function fillQueuePop(pop, q) {
  pop.innerHTML = `<h4>${icon('scan')} Verarbeitung</h4>
    ${q.running.map((r) => `<div class="qp-item"><div class="spinner"></div><div style="min-width:0"><b>${esc(r.title)}</b><span>${esc(r.stage || '')}</span></div></div>`).join('')}
    ${q.waiting ? `<div class="muted" style="font-size:13px;padding:4px 2px">${q.waiting} weitere ${q.waiting === 1 ? 'wartet' : 'warten'} …</div>` : ''}
    <div class="muted" style="font-size:12px;margin-top:8px">Du kannst währenddessen ganz normal weiterarbeiten.</div>`;
  hydrateIcons(pop);
}
function initQueue() {
  $('#queue-btn').addEventListener('click', async (e) => {
    e.stopPropagation();
    const ex = $('.queue-pop');
    if (ex) { ex.remove(); return; }
    const pop = el('<div class="queue-pop"></div>');
    document.body.append(pop);
    fillQueuePop(pop, await api('/api/queue'));
    const off = (ev) => { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('mousedown', off); } };
    setTimeout(() => document.addEventListener('mousedown', off));
  });
}

// ---------------------------------------------------------------- Live-Ereignisse vom Server
function initEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('doc', (e) => {
    const d = JSON.parse(e.data);
    window.dispatchEvent(new CustomEvent('docina:doc', { detail: d }));
    if (d.type !== 'update') refreshCounts();
  });
  es.addEventListener('queue', (e) => showQueue(JSON.parse(e.data)));
  es.addEventListener('import', (e) => onImportProgress(JSON.parse(e.data)));
  es.addEventListener('folders', debounce(() => { refreshFolders(); refreshCounts(); }, 300));
  window.addEventListener('docina:reload', refreshCounts);
}

// ---------------------------------------------------------------- Tastenkürzel
function initKeys() {
  document.addEventListener('keydown', (e) => {
    const inField = e.target.closest?.('input, textarea');
    if (isViewerOpen() || document.querySelector('.modal-back')) return;
    if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !inField)) { e.preventDefault(); $('#search').focus(); $('#search').select(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 'i') { e.preventDefault(); openImportDialog(); }
    else if (e.key === 'Escape' && !inField && Selection.ids.size) Selection.clear();
  });
}

// ---------------------------------------------------------------- Start
async function boot() {
  hydrateIcons();
  try {
    const st = await api('/api/state');
    store.settings = st.settings;
    store.state = st;
  } catch (e) {
    toast('Server nicht erreichbar: ' + e.message, 'error');
    store.settings = { theme: 'aurora', animations: true, mode: 'dark' };
  }
  initControls();
  applySettings();
  background.start();
  tickClock();
  setInterval(tickClock, 15000);
  initTree();
  initFolderDrops(() => { refreshFolders(); refreshCounts(); window.dispatchEvent(new Event('docina:reload')); });
  await refreshFolders().catch(() => {});
  refreshCounts();
  initSearch();
  initGlobalDrop();
  initQueue();
  initEvents();
  initKeys();
  if (store.state?.queue) showQueue(store.state.queue);
  $('#import-btn').addEventListener('click', () => openImportDialog());
  addEventListener('hashchange', navigate);
  navigate();
}
boot();

export { openViewer, folderById, fmtDate };
