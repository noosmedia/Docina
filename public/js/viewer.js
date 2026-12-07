// Dokumentansicht: PDF (pdf.js mit Textebene), Bilder, Textdateien
// Suchwörter werden farbig hervorgehoben (jedes Wort eigene Farbe); Sprung zur Fundstelle mit Weiter/Zurück.
import { api, esc, icon, toast, fmtSize, fmtDate, $, hydrateIcons, menuAt, debounce } from './ui.js';
import { store, local, setLocal } from './store.js';
import { pathOf, pickFolderDialog, refreshFolders, folderById } from './folders.js';
import { badge, openExternal, exportDialog, renameDoc, trashDocs, bulk, deleteDocs } from './docs.js';

let pdfjs = null;
async function loadPdfjs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import('/vendor/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.mjs';
  return pdfjs;
}

// gleiche Vereinfachung wie auf dem Server (klein, ohne Akzente, Länge bleibt gleich)
export function fold(s) {
  let out = '';
  for (const ch of String(s)) {
    const f = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    out += f.length === 1 ? f : (ch.toLowerCase().length === 1 ? ch.toLowerCase() : ch);
  }
  return out;
}
const isWordChar = (c) => /[\p{L}\p{N}]/u.test(c || '');
export function parseTerms(q) {
  const out = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(String(q || '')))) {
    const raw = (m[1] || m[2]).trim().replace(m[1] ? /^$/ : /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (raw && /[\p{L}\p{N}]/u.test(raw)) out.push(raw);
  }
  return out.slice(0, 12);
}
// Fundstellen in einem Text: [{start, end, t}] – Treffer am Wortanfang, wie die Suche
function findRanges(text, terms) {
  const f = fold(text);
  const out = [];
  terms.forEach((t, ti) => {
    const n = fold(t);
    if (!n) return;
    let i = f.indexOf(n);
    while (i !== -1) {
      if (i === 0 || !isWordChar(f[i - 1])) out.push({ start: i, end: i + n.length, t: ti });
      i = f.indexOf(n, i + n.length);
    }
  });
  out.sort((a, b) => a.start - b.start || b.end - a.end);
  const res = [];
  let last = -1;
  for (const r of out) if (r.start >= last) { res.push(r); last = r.end; }
  return res;
}
// Textknoten eines Elements mit <mark> versehen (Wortgrenzen über Elemente hinweg werden je Element geprüft)
export function highlightIn(root, terms, selector) {
  if (!terms.length) return 0;
  let n = 0;
  const targets = selector ? root.querySelectorAll(selector) : [root];
  for (const el of targets) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (node.parentElement?.closest('mark')) continue;
      const text = node.nodeValue;
      const ranges = findRanges(text, terms);
      if (!ranges.length) continue;
      const frag = document.createDocumentFragment();
      let pos = 0;
      for (const r of ranges) {
        if (r.start > pos) frag.append(text.slice(pos, r.start));
        const m = document.createElement('mark');
        m.className = 'hl'; m.dataset.t = String(r.t % 6);
        m.textContent = text.slice(r.start, r.end);
        frag.append(m);
        pos = r.end; n++;
      }
      if (pos < text.length) frag.append(text.slice(pos));
      node.replaceWith(frag);
    }
  }
  return n;
}
export function clearHighlights(root) {
  root.querySelectorAll('mark.hl').forEach((m) => m.replaceWith(document.createTextNode(m.textContent)));
  root.normalize?.();
}

// ================================================================ Ansicht
let V = null; // aktueller Zustand

export function isViewerOpen() { return !!V; }
export function closeViewer() {
  if (!V) return;
  const v = V; V = null;
  v.abort.abort();
  v.io?.disconnect(); v.tio?.disconnect();
  try { v.pdf?.destroy(); } catch { /* egal */ }
  const box = $('#viewer');
  box.hidden = true; box.innerHTML = '';
  document.body.style.overflow = '';
  v.lastFocus?.focus?.();
  window.dispatchEvent(new Event('docina:viewer-closed'));
}

// list: Dokumente zum Blättern; q: Suchbegriffe; page: Startseite
export async function openViewer(docOrId, { list = null, q = '', page = null } = {}) {
  const id = typeof docOrId === 'string' ? docOrId : docOrId.id;
  const prev = V;
  const keepUi = prev ? { thumbs: prev.showThumbs, info: prev.showInfo } : null;
  if (prev) { prev.abort.abort(); prev.io?.disconnect(); prev.tio?.disconnect(); try { prev.pdf?.destroy(); } catch { /* egal */ } }
  let doc;
  try { doc = await api('/api/documents/' + id); } catch (e) { toast(e.message, 'error'); return; }
  V = {
    doc, list: list || prev?.list || null, q: q || '', terms: parseTerms(q), scale: 1, fit: local('viewer.fit', 'width'), zoom: local('viewer.zoom', 1),
    pages: [], find: { pages: [], pi: 0, mi: 0 }, abort: new AbortController(), textMode: false,
    showThumbs: keepUi ? keepUi.thumbs : local('viewer.thumbs', true), showInfo: keepUi ? keepUi.info : local('viewer.info', true),
    lastFocus: prev ? prev.lastFocus : document.activeElement, startPage: page,
  };
  api(`/api/documents/${id}/opened`, { method: 'POST' }).catch(() => {});
  build();
  await showContent();
}

function build() {
  const d = V.doc;
  const box = $('#viewer');
  const idx = V.list ? V.list.findIndex((x) => x.id === d.id) : -1;
  box.hidden = false;
  box.innerHTML = `
    <div class="v-top">
      <button class="icon-btn sm" data-v="close" title="Schließen (Esc)">${icon('arrow-left')}</button>
      <div class="v-title"><h2 title="${esc(d.title)}">${esc(d.title)}</h2>
        <div class="v-sub"><span>${esc(d.folderPath?.length ? d.folderPath.map((f) => f.name).join(' › ') : 'Ohne Ordner')}</span>
        ${d.docDate ? `<span>· ${fmtDate(d.docDate)}</span>` : ''}${d.pages ? `<span>· ${d.pages} ${d.pages === 1 ? 'Seite' : 'Seiten'}</span>` : ''}<span>· ${esc(badge(d))}</span></div></div>
      <div class="v-find">${icon('search')}<input type="search" placeholder="Im Dokument suchen …" value="${esc(V.q)}" data-v="find">
        <span class="v-count" data-v="count"></span>
        <button class="icon-btn sm" data-v="fprev" title="Vorheriger Treffer (Umschalt+Enter)">${icon('chevron-up')}</button>
        <button class="icon-btn sm" data-v="fnext" title="Nächster Treffer (Enter / F3)">${icon('chevron-down')}</button></div>
      <span class="v-sep"></span>
      <button class="icon-btn sm" data-v="zout" title="Verkleinern (−)">${icon('zoom-out')}</button>
      <span class="v-zoom" data-v="zlabel">100 %</span>
      <button class="icon-btn sm" data-v="zin" title="Vergrößern (+)">${icon('zoom-in')}</button>
      <button class="icon-btn sm" data-v="fitw" title="An Breite anpassen (0)">${icon('fit-width')}</button>
      <span class="v-sep"></span>
      <button class="icon-btn sm ${V.showThumbs ? 'on' : ''}" data-v="thumbs" title="Seitenübersicht">${icon('layers')}</button>
      <button class="icon-btn sm" data-v="textmode" title="Erkannten Text anzeigen">${icon('type')}</button>
      <button class="icon-btn sm ${V.showInfo ? 'on' : ''}" data-v="info" title="Informationen & Bearbeiten">${icon('panel')}</button>
      <button class="icon-btn sm" data-v="ext" title="Im Standardprogramm öffnen / drucken">${icon('printer')}</button>
      <button class="icon-btn sm" data-v="export" title="Exportieren / speichern unter …">${icon('download')}</button>
      <button class="icon-btn sm" data-v="more" title="Weitere Aktionen">${icon('more')}</button>
    </div>
    <div class="v-body">
      <div class="v-thumbs ${V.showThumbs ? '' : 'hide'}" data-v="thumbbox"></div>
      <div class="v-main">
        ${idx > 0 ? `<button class="v-nav prev" data-v="dprev" title="Vorheriges Dokument (Alt+←)">${icon('chevron-left')}</button>` : ''}
        <div class="v-pages" data-v="scroller"><div class="v-pages-inner" data-v="inner"></div></div>
        ${idx >= 0 && idx < V.list.length - 1 ? `<button class="v-nav next" data-v="dnext" title="Nächstes Dokument (Alt+→)">${icon('chevron-right')}</button>` : ''}
      </div>
      <aside class="v-info ${V.showInfo ? '' : 'hide'}" data-v="infobox"></aside>
    </div>`;
  hydrateIcons(box);
  const q = (k) => box.querySelector(`[data-v="${k}"]`);
  V.el = { box, scroller: q('scroller'), inner: q('inner'), thumbs: q('thumbbox'), info: q('infobox'), count: q('count'), find: q('find'), zlabel: q('zlabel') };
  const sig = { signal: V.abort.signal };
  box.addEventListener('click', onClick, sig);
  V.el.find.addEventListener('input', debounce(() => runFind(V.el.find.value), 280), sig);
  V.el.find.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.stopPropagation(); if (V.el.find.value) { V.el.find.value = ''; runFind(''); } else V.el.find.blur(); }
  }, sig);
  document.addEventListener('keydown', onKey, { ...sig, capture: true });
  V.el.scroller.addEventListener('scroll', debounce(trackPage, 80), sig);
  window.addEventListener('resize', debounce(() => { if (V?.fit === 'width') relayout(); }, 200), sig);
  window.addEventListener('docina:doc', (e) => {
    const ev = e.detail;
    if (V && ev.id === V.doc.id && ev.type === 'done') openViewer(V.doc.id, { q: V.el.find.value, list: V.list });
  }, sig);
  renderInfo();
}

function onClick(e) {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  const d = V.doc;
  switch (b.dataset.v) {
    case 'close': closeViewer(); break;
    case 'fprev': step(-1); break;
    case 'fnext': step(1); break;
    case 'zin': zoomBy(1.2); break;
    case 'zout': zoomBy(1 / 1.2); break;
    case 'fitw': V.fit = 'width'; setLocal('viewer.fit', 'width'); relayout(); break;
    case 'thumbs': V.showThumbs = !V.showThumbs; setLocal('viewer.thumbs', V.showThumbs); b.classList.toggle('on', V.showThumbs); V.el.thumbs.classList.toggle('hide', !V.showThumbs); if (V.fit === 'width') relayout(); break;
    case 'info': V.showInfo = !V.showInfo; setLocal('viewer.info', V.showInfo); b.classList.toggle('on', V.showInfo); V.el.info.classList.toggle('hide', !V.showInfo); if (V.fit === 'width') relayout(); break;
    case 'textmode': V.textMode = !V.textMode; b.classList.toggle('on', V.textMode); showContent(); break;
    case 'ext': openExternal(d); break;
    case 'export': exportDialog({ ids: [d.id], label: `„${d.title}“` }); break;
    case 'dprev': navDoc(-1); break;
    case 'dnext': navDoc(1); break;
    case 'more': menuAt(b, [
      { label: 'Umbenennen', icon: 'edit', action: async () => { await renameDoc(d); reloadDoc(); } },
      { label: 'Verschieben nach …', icon: 'folder-input', action: () => moveThis() },
      { label: 'Original im Standardprogramm öffnen', icon: 'external-link', off: !d.hasOriginal, action: () => openExternal(d, true) },
      { label: 'Texterkennung erneut (nur Seiten ohne Text)', icon: 'scan', action: () => bulk([d.id], 'reocr', {}, 'Wird erneut verarbeitet') },
      { label: 'Texterkennung vollständig neu', icon: 'wand', action: () => bulk([d.id], 'reocr', { force: true }, 'Wird vollständig neu erkannt') },
      '-',
      d.trashed ? { label: 'Wiederherstellen', icon: 'undo', action: async () => { await bulk([d.id], 'restore', {}, 'Wiederhergestellt'); reloadDoc(); } }
        : { label: 'In den Papierkorb', icon: 'trash', danger: true, action: async () => { await trashDocs([d.id]); closeViewer(); } },
      ...(d.trashed ? [{ label: 'Endgültig löschen', icon: 'trash', danger: true, action: async () => { await deleteDocs([d.id]); closeViewer(); } }] : []),
    ]); break;
    default: break;
  }
}

function onKey(e) {
  if (!V) return;
  if (document.querySelector('.modal-back')) return;
  const inField = e.target.closest?.('input, textarea, [contenteditable]');
  if (e.key === 'Escape' && !inField) { e.preventDefault(); e.stopPropagation(); closeViewer(); return; }
  if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (e.key === '/' && !inField)) { e.preventDefault(); e.stopPropagation(); V.el.find.focus(); V.el.find.select(); return; }
  if (e.key === 'F3') { e.preventDefault(); step(e.shiftKey ? -1 : 1); return; }
  if (inField) return;
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); navDoc(-1); }
  else if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); navDoc(1); }
  else if (e.key === '+' || (e.ctrlKey && e.key === '=')) { e.preventDefault(); zoomBy(1.2); }
  else if (e.key === '-' && !e.ctrlKey) { e.preventDefault(); zoomBy(1 / 1.2); }
  else if (e.key === '0') { e.preventDefault(); V.fit = 'width'; relayout(); }
  else if (e.key === 'n') { e.preventDefault(); step(1); }
  else if (e.key === 'N') { e.preventDefault(); step(-1); }
}

function navDoc(dir) {
  if (!V?.list) return;
  const i = V.list.findIndex((x) => x.id === V.doc.id);
  const n = V.list[i + dir];
  if (n) openViewer(n.id, { list: V.list, q: V.el.find.value });
}
async function reloadDoc() {
  if (!V) return;
  try { V.doc = await api('/api/documents/' + V.doc.id); } catch { return; }
  const h = V.el.box.querySelector('.v-title h2');
  h.textContent = V.doc.title;
  renderInfo();
}
async function moveThis() {
  const dest = await pickFolderDialog({ title: `„${V.doc.title}“ verschieben nach …`, current: V.doc.folderId });
  if (dest === undefined) return;
  await bulk([V.doc.id], 'move', { folderId: dest }, `Verschoben nach „${dest ? folderById(dest)?.name : 'Ohne Ordner'}“`);
  reloadDoc();
}

// ---------------------------------------------------------------- Inhalt
async function showContent() {
  const d = V.doc;
  const inner = V.el.inner;
  V.io?.disconnect(); V.tio?.disconnect();
  inner.innerHTML = ''; V.el.thumbs.innerHTML = ''; V.pages = [];
  if (d.status !== 'done' && d.status !== 'error' && d.viewAs === 'none') {
    inner.innerHTML = `<div class="v-none"><div class="spinner" style="margin:0 auto 14px"></div><h3>${esc(d.stage || 'Wird verarbeitet …')}</h3><p>Die Ansicht öffnet sich automatisch, sobald die Texterkennung fertig ist.</p></div>`;
    return;
  }
  if (V.textMode || d.viewAs === 'text') return showText();
  if (d.viewAs === 'pdf') return showPdf();
  if (d.viewAs === 'image') {
    inner.innerHTML = `<img class="v-image" src="/api/documents/${d.id}/file?v=${d.modified}" alt="">`;
    V.el.thumbs.classList.add('hide');
    V.imgEl = inner.querySelector('img');
    applyImageZoom();
    setCount();
    return;
  }
  V.el.thumbs.classList.add('hide');
  inner.innerHTML = `<div class="v-none"><div class="es-icon" style="width:80px;height:80px;margin:0 auto 16px;border-radius:24px;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,var(--accent-1),var(--accent-2))">${icon('file', '')}</div>
    <h3>Keine Vorschau für diesen Dateityp</h3><p>Die Datei ist sicher in Docina abgelegt und kann im passenden Programm geöffnet werden.</p>
    <button class="btn primary" data-v="ext">${icon('external-link')} Im Standardprogramm öffnen</button></div>`;
  hydrateIcons(inner);
  setCount();
}

// Textdateien und „erkannter Text“
async function showText() {
  V.el.thumbs.classList.add('hide');
  const { pages } = await api(`/api/documents/${V.doc.id}/text`);
  if (!V) return;
  if (!pages.length) { V.el.inner.innerHTML = '<div class="v-none"><h3>Kein Text vorhanden</h3><p>In diesem Dokument wurde kein Text gefunden.</p></div>'; setCount(); return; }
  V.el.inner.innerHTML = pages.map((p) => `<div class="v-text" data-page="${p.page}">${pages.length > 1 ? `<div class="muted" style="font-size:11px;margin-bottom:10px">Seite ${p.page}</div>` : ''}${esc(p.body)}</div>`).join('');
  V.pages = pages.map((p) => ({ n: p.page, div: V.el.inner.querySelector(`[data-page="${p.page}"]`), rendered: true, text: true }));
  V.pages.forEach((p) => highlightIn(p.div, V.terms));
  zoomText();
  await runFind(V.el.find.value, { keepTerms: true });
}

async function showPdf() {
  const lib = await loadPdfjs();
  const d = V.doc;
  const myV = V;
  let pdf;
  try {
    pdf = await lib.getDocument({
      url: `/api/documents/${d.id}/file?v=${d.modified}`, cMapUrl: '/vendor/cmaps/', cMapPacked: true,
      standardFontDataUrl: '/vendor/standard_fonts/', wasmUrl: '/vendor/wasm/', isEvalSupported: false,
    }).promise;
  } catch (e) {
    V.el.inner.innerHTML = `<div class="v-none"><h3>Das PDF konnte nicht geöffnet werden</h3><p>${esc(e.message)}</p></div>`;
    return;
  }
  if (V !== myV) { pdf.destroy(); return; }
  V.pdf = pdf;
  const first = await pdf.getPage(1);
  const base = first.getViewport({ scale: 1 });
  V.base = { w: base.width, h: base.height };
  V.scale = computeScale();
  const inner = V.el.inner;
  for (let i = 1; i <= pdf.numPages; i++) {
    const div = document.createElement('div');
    div.className = 'v-page loading';
    div.dataset.page = i;
    div.innerHTML = `<span class="v-pn">${i}</span>`;
    inner.append(div);
    V.pages.push({ n: i, div, w: base.width, h: base.height, rendered: 0, task: null });
  }
  sizePages();
  V.io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      const p = V.pages[+en.target.dataset.page - 1];
      if (!p) continue;
      if (en.isIntersecting) renderPage(p);
      else if (p.rendered && Math.abs(en.boundingClientRect.top) > 6000) unloadPage(p);
    }
  }, { root: V.el.scroller, rootMargin: '1400px 0px' });
  V.pages.forEach((p) => V.io.observe(p.div));
  buildThumbs();
  setZoomLabel();
  await runFind(V.el.find.value, { keepTerms: true });
  if (!V.q && V.startPage) gotoPage(V.startPage);
}

function availWidth() { return Math.max(240, V.el.scroller.clientWidth - 60 - 50); }
function computeScale() {
  if (V.fit === 'width') return Math.min(2.4, availWidth() / V.base.w);
  return V.zoom;
}
function sizePages() {
  for (const p of V.pages) {
    p.div.style.width = Math.floor(p.w * V.scale) + 'px';
    p.div.style.height = Math.floor(p.h * V.scale) + 'px';
  }
}
function setZoomLabel() { if (V.el.zlabel) V.el.zlabel.textContent = Math.round(V.scale * 100) + ' %'; }

function zoomBy(f) {
  if (!V) return;
  if (V.doc.viewAs === 'image' && !V.textMode) { V.imgZoom = Math.max(.1, Math.min(6, (V.imgZoom || 1) * f)); applyImageZoom(); return; }
  if (V.textMode || V.doc.viewAs === 'text') { V.textZoom = Math.max(.6, Math.min(2.6, (V.textZoom || 1) * f)); zoomText(); return; }
  if (!V.pdf) return;
  V.fit = 'zoom'; setLocal('viewer.fit', 'zoom');
  V.zoom = Math.max(.25, Math.min(5, V.scale * f)); setLocal('viewer.zoom', V.zoom);
  relayout();
}
function applyImageZoom() {
  if (!V.imgEl) return;
  const z = V.imgZoom || 1;
  V.imgEl.style.width = z === 1 ? '' : `${z * 100}%`;
  V.imgEl.style.maxWidth = z === 1 ? '100%' : 'none';
  V.el.zlabel.textContent = Math.round(z * 100) + ' %';
}
function zoomText() {
  const z = V.textZoom || 1;
  V.el.inner.querySelectorAll('.v-text').forEach((t) => { t.style.fontSize = (14 * z) + 'px'; });
  V.el.zlabel.textContent = Math.round(z * 100) + ' %';
}
// neue Größe: Position im Dokument halten, sichtbare Seiten neu zeichnen
function relayout() {
  if (!V) return;
  if (V.textMode || V.doc.viewAs === 'text') { V.textZoom = 1; zoomText(); return; }
  if (V.doc.viewAs === 'image') { V.imgZoom = 1; applyImageZoom(); return; }
  if (!V.pdf) return;
  const sc = V.el.scroller;
  const rel = sc.scrollHeight ? (sc.scrollTop + sc.clientHeight / 2) / sc.scrollHeight : 0;
  V.scale = computeScale();
  sizePages();
  setZoomLabel();
  sc.scrollTop = rel * sc.scrollHeight - sc.clientHeight / 2;
  for (const p of V.pages) if (p.rendered) { unloadPage(p); }
  // Beobachter neu anstoßen
  V.pages.forEach((p) => { V.io.unobserve(p.div); V.io.observe(p.div); });
  // aktuellen Treffer wieder anzeigen
  if (V.find.pages.length) setTimeout(() => markCurrent(false), 350);
}

function unloadPage(p) {
  p.task?.cancel?.();
  p.task = null;
  p.div.querySelector('canvas')?.remove();
  p.div.querySelector('.textLayer')?.remove();
  p.div.classList.add('loading');
  p.rendered = 0;
  p.promise = null;
  p.pscale = 0;
}

function renderPage(p) {
  if (p.promise && p.pscale === V.scale) return p.promise;
  const myV = V;
  p.pscale = V.scale;
  p.promise = (async () => {
    const page = await V.pdf.getPage(p.n);
    if (V !== myV) return;
    const scale = V.scale;
    const vp = page.getViewport({ scale });
    const vp1 = page.getViewport({ scale: 1 });
    if (p.w !== vp1.width || p.h !== vp1.height) { p.w = vp1.width; p.h = vp1.height; p.div.style.width = Math.floor(vp.width) + 'px'; p.div.style.height = Math.floor(vp.height) + 'px'; }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    p.div.style.setProperty('--scale-factor', scale);
    p.div.style.setProperty('--total-scale-factor', scale);
    p.div.style.setProperty('--user-unit', 1);
    const task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
    p.task = task;
    try { await task.promise; } catch { return; }
    if (V !== myV || V.scale !== scale) return;
    p.div.querySelector('canvas')?.remove();
    p.div.querySelector('.textLayer')?.remove();
    p.div.prepend(canvas);
    p.div.classList.remove('loading');
    const tl = document.createElement('div');
    tl.className = 'textLayer';
    p.div.append(tl);
    try {
      const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: vp });
      await layer.render();
    } catch (e) { console.warn("[docina] Textebene", p.n, e); }
    if (V !== myV) return;
    highlightIn(tl, V.terms, 'span');
    p.rendered = scale;
  })();
  return p.promise;
}

// Seitenübersicht links
function buildThumbs() {
  const box = V.el.thumbs;
  box.innerHTML = V.pages.map((p) => `<div class="v-tp" data-tp="${p.n}" style="aspect-ratio:${p.w}/${p.h}"><span class="n">${p.n}</span></div>`).join('');
  const myV = V;
  V.tio = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const el = en.target;
      V.tio.unobserve(el);
      const n = +el.dataset.tp;
      V.pdf.getPage(n).then(async (page) => {
        if (V !== myV) return;
        const vp = page.getViewport({ scale: 200 / page.getViewport({ scale: 1 }).width });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.catch(() => {});
        if (V === myV) el.prepend(c);
      });
    }
  }, { root: box, rootMargin: '400px 0px' });
  box.querySelectorAll('.v-tp').forEach((t) => V.tio.observe(t));
  box.addEventListener('click', (e) => { const t = e.target.closest('[data-tp]'); if (t) gotoPage(+t.dataset.tp); });
}
function gotoPage(n) {
  const p = V.pages[n - 1];
  if (!p) return;
  V.el.scroller.scrollTo({ top: p.div.offsetTop - 16, behavior: 'smooth' });
}
function trackPage() {
  if (!V || !V.pages.length || V.pages[0].text) return;
  const sc = V.el.scroller;
  const mid = sc.scrollTop + sc.clientHeight / 3;
  let cur = 1;
  for (const p of V.pages) { if (p.div.offsetTop <= mid) cur = p.n; else break; }
  if (cur === V.curPage) return;
  V.curPage = cur;
  V.el.thumbs.querySelectorAll('.v-tp').forEach((t) => t.classList.toggle('cur', +t.dataset.tp === cur));
  const t = V.el.thumbs.querySelector(`[data-tp="${cur}"]`);
  if (t && !V.el.thumbs.classList.contains('hide')) {
    const r = t.getBoundingClientRect(), br = V.el.thumbs.getBoundingClientRect();
    if (r.top < br.top || r.bottom > br.bottom) t.scrollIntoView({ block: 'nearest' });
  }
}

// ---------------------------------------------------------------- Suche im Dokument
async function runFind(q, { keepTerms = false } = {}) {
  if (!V) return;
  const myV = V;
  V.q = q;
  const terms = parseTerms(q);
  const changed = terms.join('\u0001') !== V.terms.join('\u0001');
  V.terms = terms;
  if (changed || !keepTerms) {
    for (const p of V.pages) {
      if (p.text) { clearHighlights(p.div); highlightIn(p.div, terms); }
      else if (p.rendered) { const tl = p.div.querySelector('.textLayer'); if (tl) { clearHighlights(tl); tl.querySelectorAll('span').forEach((s) => s.normalize()); highlightIn(tl, terms, 'span'); } }
    }
  }
  V.el.thumbs.querySelectorAll('.hits').forEach((h) => h.remove());
  if (!terms.length) { V.find = { pages: [], pi: 0, mi: 0 }; setCount(); return; }
  let r;
  try { r = await api(`/api/documents/${V.doc.id}/find?q=${encodeURIComponent(q)}`); } catch { return; }
  if (V !== myV) return;
  V.find = { pages: r.pages, pi: 0, mi: 0 };
  for (const p of r.pages) {
    const t = V.el.thumbs.querySelector(`[data-tp="${p.page}"]`);
    if (t) t.insertAdjacentHTML('beforeend', `<span class="hits">${p.count}</span>`);
  }
  if (V.startPage) {
    const i = r.pages.findIndex((p) => p.page === V.startPage);
    if (i >= 0) V.find.pi = i;
    V.startPage = null;
  }
  setCount();
  if (r.pages.length) await markCurrent(true);
}

function pageObj(n) { return V.pages.find((p) => p.n === n); }
function marksOf(p) { return p ? [...p.div.querySelectorAll('mark.hl')] : []; }
async function ensure(p) { if (p && !p.text && p.rendered !== V.scale) { try { await renderPage(p); } catch { /* egal */ } } }

async function markCurrent(scroll = true) {
  const f = V.find;
  if (!f.pages.length) return;
  V.el.inner.querySelectorAll('mark.hl.cur').forEach((m) => m.classList.remove('cur'));
  const p = pageObj(f.pages[f.pi].page);
  if (!p) return;
  if (!p.text) {
    // Seite sofort in den sichtbaren Bereich holen, damit sie gezeichnet wird
    if (scroll) V.el.scroller.scrollTop = p.div.offsetTop - 20;
    await ensure(p);
  }
  if (!V) return;
  const marks = marksOf(p);
  if (!marks.length) { setCount(); return; }
  f.mi = Math.max(0, Math.min(f.mi, marks.length - 1));
  const m = marks[f.mi];
  m.classList.add('cur');
  if (scroll) {
    const sc = V.el.scroller;
    const r = m.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    sc.scrollTo({ top: sc.scrollTop + (r.top - sr.top) - sc.clientHeight * 0.35, left: Math.max(0, sc.scrollLeft + (r.left - sr.left) - sc.clientWidth / 2), behavior: 'smooth' });
  }
  setCount();
}

async function step(dir) {
  const f = V?.find;
  if (!f || !f.pages.length) { if (V?.el.find.value.trim()) toast('Keine Treffer in diesem Dokument', 'error'); return; }
  let p = pageObj(f.pages[f.pi].page);
  await ensure(p);
  let n = marksOf(p).length;
  f.mi += dir;
  let guard = 0;
  while ((f.mi < 0 || f.mi >= n) && guard++ < f.pages.length + 1) {
    f.pi = (f.pi + (f.mi < 0 ? -1 : 1) + f.pages.length) % f.pages.length;
    p = pageObj(f.pages[f.pi].page);
    await ensure(p);
    n = marksOf(p).length;
    f.mi = dir < 0 ? n - 1 : 0;
  }
  await markCurrent(true);
}

function setCount() {
  const c = V?.el.count;
  if (!c) return;
  const f = V.find;
  if (!V.terms.length) { c.textContent = ''; c.classList.remove('none'); return; }
  if (!f.pages.length) { c.textContent = 'Kein Treffer'; c.classList.add('none'); return; }
  c.classList.remove('none');
  // Zählung: gezeichnete Seiten mit echter Anzahl, sonst Zählung des Servers
  let before = 0, total = 0;
  f.pages.forEach((pg, i) => {
    const p = pageObj(pg.page);
    const real = p && (p.text || p.rendered) ? marksOf(p).length : null;
    const cnt = real ?? pg.count;
    total += cnt;
    if (i < f.pi) before += cnt;
  });
  c.textContent = `${Math.min(total, before + f.mi + 1)} / ${total}`;
}

// ---------------------------------------------------------------- Informationen & Bearbeiten
function renderInfo() {
  const d = V.doc;
  const box = V.el.info;
  const fp = d.folderPath || [];
  const dateVal = d.docDate ? new Date(d.docDate - new Date(d.docDate).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '';
  const ocrBox = d.status === 'error' ? `<div class="ocr-box err">${icon('alert')}<div><b>Verarbeitung fehlgeschlagen</b><div class="muted">${esc(d.error || '')}</div><button class="btn small" style="margin-top:8px" data-i="retry">${icon('refresh')} Erneut versuchen</button></div></div>`
    : d.status !== 'done' ? `<div class="ocr-box">${icon('scan')}<div><b>${esc(d.stage || 'Wird verarbeitet')}</b><div class="muted">Texterkennung läuft im Hintergrund.</div></div></div>`
      : d.error ? `<div class="ocr-box warn">${icon('alert')}<div><b>Hinweis</b><div class="muted">${esc(d.error)}</div></div></div>`
        : d.chars ? `<div class="ocr-box">${icon('check')}<div><b>Volltext durchsuchbar</b><div class="muted">${d.ocr ? 'Texterkennung durchgeführt, als durchsuchbares PDF gespeichert' : 'Text direkt aus der Datei gelesen'} · ${d.chars.toLocaleString('de-DE')} Zeichen</div></div></div>`
          : `<div class="ocr-box warn">${icon('info')}<div><b>Kein Text gefunden</b><div class="muted">Die Datei enthält keinen lesbaren Text.</div></div></div>`;
  box.innerHTML = `
    <h3>Dokument</h3>
    <label class="field">Titel<input class="input" data-i="title" value="${esc(d.title)}"></label>
    <div class="field">Ordner<button class="btn" data-i="folder" style="justify-content:flex-start">${icon('folder')} <span style="overflow:hidden;text-overflow:ellipsis">${esc(fp.length ? fp.map((f) => f.name).join(' › ') : 'Ohne Ordner')}</span></button></div>
    <label class="field">Dokumentdatum<input class="input" type="date" data-i="date" value="${dateVal}"></label>
    <div class="field">Schlagworte<div class="tag-edit" data-i="tags">${(d.tags || []).map((t) => `<span class="tagpill sm" data-c="${esc(t.color)}">${esc(t.name)}<i class="x" data-icon="x" data-rm="${esc(t.name)}"></i></span>`).join('')}<input list="tag-suggest" placeholder="${d.tags?.length ? '' : 'Schlagwort + Enter'}" data-i="tagin"></div>
      <datalist id="tag-suggest">${store.tags.map((t) => `<option value="${esc(t.name)}">`).join('')}</datalist></div>
    <label class="field">Notiz<textarea class="input" data-i="note" placeholder="Eigene Notiz – wird bei der Suche mit durchsucht">${esc(d.note)}</textarea></label>
    <div class="row"><button class="btn small ${d.favorite ? 'primary' : ''}" data-i="fav">${icon(d.favorite ? 'star-fill' : 'star')} ${d.favorite ? 'Favorit' : 'Zu Favoriten'}</button></div>
    <h3>Texterkennung</h3>
    ${ocrBox}
    <h3>Eigenschaften</h3>
    <dl class="props">
      <dt>Datei</dt><dd>${esc(d.filename || '–')}</dd>
      <dt>Typ</dt><dd>${esc(badge(d))}${d.viewAs === 'pdf' && d.kind !== 'pdf' ? ' → PDF' : ''}</dd>
      <dt>Größe</dt><dd>${fmtSize(d.size)}${d.origSize && d.origSize !== d.size ? ` (Original ${fmtSize(d.origSize)})` : ''}</dd>
      ${d.pages ? `<dt>Seiten</dt><dd>${d.pages}</dd>` : ''}
      <dt>Hinzugefügt</dt><dd>${fmtDate(d.added, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</dd>
      <dt>Geändert</dt><dd>${fmtDate(d.modified, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</dd>
      ${d.source && d.source !== 'Hochgeladen' ? `<dt>Herkunft</dt><dd style="font-size:12px">${esc(d.source)}</dd>` : ''}
    </dl>`;
  hydrateIcons(box);
  const g = (k) => box.querySelector(`[data-i="${k}"]`);
  const save = async (patch, msg) => {
    try { const nd = await api('/api/documents/' + d.id, { method: 'PUT', body: patch }); Object.assign(V.doc, nd); if (msg) toast(msg); window.dispatchEvent(new Event('docina:reload')); return true; } catch (e) { toast(e.message, 'error'); return false; }
  };
  const t = g('title');
  t.addEventListener('keydown', (e) => { if (e.key === 'Enter') t.blur(); });
  t.addEventListener('change', async () => { if (t.value.trim() && t.value !== d.title && await save({ title: t.value.trim() }, 'Titel gespeichert')) V.el.box.querySelector('.v-title h2').textContent = t.value.trim(); });
  g('date').addEventListener('change', (e) => save({ docDate: e.target.value ? new Date(e.target.value + 'T12:00:00').getTime() : null }, 'Datum gespeichert'));
  g('note').addEventListener('change', (e) => save({ note: e.target.value }, 'Notiz gespeichert'));
  g('folder').addEventListener('click', moveThis);
  g('fav').addEventListener('click', async () => { if (await save({ favorite: !d.favorite }, d.favorite ? 'Aus Favoriten entfernt' : 'Zu Favoriten hinzugefügt')) { refreshFolders(); renderInfo(); } });
  g('retry')?.addEventListener('click', () => bulk([d.id], 'reocr', {}, 'Wird erneut verarbeitet'));
  const tagIn = g('tagin');
  const setTags = async (names) => { if (await save({ tags: names })) { refreshFolders(); renderInfo(); box.querySelector('[data-i="tagin"]')?.focus(); } };
  tagIn.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ',') && tagIn.value.trim()) { e.preventDefault(); const names = [...(d.tags || []).map((x) => x.name), tagIn.value.trim().replace(/,$/, '')]; setTags([...new Set(names)]); }
    else if (e.key === 'Backspace' && !tagIn.value && d.tags?.length) setTags(d.tags.slice(0, -1).map((x) => x.name));
  });
  g('tags').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) setTags((d.tags || []).map((x) => x.name).filter((n) => n !== rm.dataset.rm));
    else tagIn.focus();
  });
}

export { pathOf };
