// Übersicht: Begrüßung, animierte Kennzahlen, Diagramme, Bereiche, zuletzt hinzugefügt, Favoriten
import { api, esc, icon, countUp, fmtSize, attachGlow, hydrateIcons } from '../ui.js';
import { store } from '../store.js';
import { childrenOf, deepCount, newFolder, folderMenu } from '../folders.js';
import { docCard, bindGrid, fillTextPreviews, setBarContext } from '../docs.js';
import { openViewer } from '../viewer.js';
import { openImportDialog } from '../importer.js';

const KINDS = [['pdf', 'PDF'], ['image', 'Bilder & Scans'], ['office', 'Office'], ['text', 'Text'], ['other', 'Sonstige']];
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 17 ? 'Hallo' : h < 22 ? 'Guten Abend' : 'Gute Nacht';
}

export async function render(page) {
  const [s, recent, favs, opened] = await Promise.all([
    api('/api/stats'),
    api('/api/documents?sort=added&order=desc&limit=12'),
    api('/api/documents?fav=1&sort=title&order=asc&limit=12'),
    api('/api/documents?opened=1&sort=opened&order=desc&limit=6'),
  ]);
  const name = store.settings.userName ? `, ${esc(store.settings.userName)}` : '';
  const empty = !s.docs;
  const pct = s.docs ? Math.round((s.searchable / s.docs) * 100) : 0;
  const tops = childrenOf(null);

  page.innerHTML = `
    <section class="hero">
      <div class="kicker">${new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
      <h1>${greeting()}${name}.<br><span>${empty ? 'Willkommen bei Docina.' : 'Deine Dokumente auf einen Blick.'}</span></h1>
      <p>${empty ? 'Zieh deine Dokumente einfach hier hinein – Docina liest sie per Texterkennung, macht sie durchsuchbar und legt sie sauber in deinen Ordnern ab.'
        : `${s.docs.toLocaleString('de-DE')} Dokumente, ${s.pages.toLocaleString('de-DE')} Seiten – alles im Volltext durchsuchbar. Drück <kbd>Strg K</kbd> und such los.`}</p>
      <div class="hero-actions">
        <button class="btn primary" data-a="import">${icon('upload')} Dokumente importieren</button>
        <button class="btn" data-a="newfolder">${icon('folder-plus')} Neuer Ordner</button>
        ${empty ? '' : `<a class="btn" href="#/docs">${icon('files')} Alle Dokumente</a>`}
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="pg p1"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="pg p2"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="pg p3"><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="scanline"></div><div class="lens"></div>
      </div>
    </section>

    ${empty ? `
      <div class="dropzone" data-a="import" style="margin-top:22px">
        <div class="dz-icon">${icon('upload')}</div>
        <h3>Dateien oder ganze Ordner hierher ziehen</h3>
        <p>Oder klicken zum Auswählen. PDF, Scans und Fotos (JPG, PNG, TIFF), Word, Excel, OpenOffice und Textdateien.</p>
      </div>` : `
    <div class="stats">
      ${stat('files', 'Dokumente', s.docs, '#8b5cf6', '#22d3ee')}
      ${stat('book-open', 'Seiten', s.pages, '#ec4899', '#f97316')}
      ${stat('folder', 'Ordner', s.folders, '#10b981', '#a3e635')}
      ${stat('tag', 'Schlagworte', s.tags, '#f59e0b', '#fb7185')}
      <div class="stat" style="--c1:#3b82f6;--c2:#a78bfa"><div class="si">${icon('database')}</div><div class="sv">${fmtSize(s.bytes)}</div><div class="sl">Speicherplatz</div></div>
    </div>

    <div class="dash-grid">
      <div class="card"><h3>${icon('layers')} Dokumentarten</h3>${donut(s)}</div>
      <div class="card"><h3>${icon('calendar')} Neu hinzugefügt – letzte 12 Monate</h3>
        <div class="bars" data-bars>${s.months.map((m) => { const d = new Date(m.t); return `<div class="bar" title="${MONTHS[d.getMonth()]} ${d.getFullYear()}: ${m.n}"><div class="bv" data-h="${m.n}"><b>${m.n || ''}</b></div><span class="bl">${MONTHS[d.getMonth()]}</span></div>`; }).join('')}</div></div>
      <div class="card"><h3>${icon('scan')} Texterkennung</h3>
        <div class="ocr-meter">
          <div class="big-pct"><span data-pct>0</span><small> % durchsuchbar</small></div>
          <div class="meter"><div data-meter style="--w:${pct}%"></div></div>
          <div class="kv"><span>Per OCR erkannt</span><b>${s.ocrDocs.toLocaleString('de-DE')}</b></div>
          <div class="kv"><span>Erkannte Zeichen</span><b>${s.chars.toLocaleString('de-DE')}</b></div>
          ${s.queue.total ? `<div class="kv"><span>In Arbeit</span><b>${s.queue.total}</b></div>` : ''}
          ${s.errors ? `<a class="kv" href="#/errors" style="color:#f87171"><span>${icon('alert', 'icon-sm')} Mit Fehlern</span><b>${s.errors}</b></a>` : ''}
          ${s.unfiled ? `<a class="kv" href="#/unfiled"><span>Noch ohne Ordner</span><b>${s.unfiled}</b></a>` : ''}
        </div></div>
    </div>`}

    <section class="section">
      <div class="section-head"><h2>${icon('folder-tree')} Deine Bereiche</h2>${tops.length ? '<a class="link" href="#/docs">Alle Dokumente ' + icon('chevron-right') + '</a>' : ''}</div>
      <div class="ftiles stagger" data-ftiles>
        ${tops.map((f) => `<div class="ftile" data-c="${esc(f.color)}" data-fid="${f.id}" data-drop-folder="${f.id}">
          <span class="ft-more" data-more>${icon('more')}</span>
          <span class="ft-ic">${icon('folder')}</span>
          <div><div class="ft-name">${esc(f.name)}</div><div class="ft-meta">${deepCount(f.id)} ${deepCount(f.id) === 1 ? 'Dokument' : 'Dokumente'}${childrenOf(f.id).length ? ` · ${childrenOf(f.id).length} Unterordner` : ''}</div></div>
        </div>`).join('')}
        <button class="ftile new" data-a="newfolder"><span class="ft-ic">${icon('folder-plus')}</span><b>Neuer Bereich</b></button>
      </div>
    </section>

    ${opened.items.length ? `<section class="section"><div class="section-head"><h2>${icon('eye')} Zuletzt angesehen</h2></div>
      <div class="dgrid" data-grid="opened" style="--tile:150px">${opened.items.map((d) => docCard(d)).join('')}</div></section>` : ''}
    ${recent.items.length ? `<section class="section"><div class="section-head"><h2>${icon('clock')} Zuletzt hinzugefügt</h2><a class="link" href="#/recent">Alle ${icon('chevron-right')}</a></div>
      <div class="dgrid" data-grid="recent" style="--tile:170px">${recent.items.map((d) => docCard(d)).join('')}</div></section>` : ''}
    ${favs.items.length ? `<section class="section"><div class="section-head"><h2>${icon('star')} Favoriten</h2><a class="link" href="#/favorites">Alle ${icon('chevron-right')}</a></div>
      <div class="dgrid" data-grid="favs" style="--tile:170px">${favs.items.map((d) => docCard(d)).join('')}</div></section>` : ''}
  `;
  hydrateIcons(page);

  // Zahlen hochzählen, Diagramme einblenden
  page.querySelectorAll('[data-count]').forEach((n) => countUp(n, +n.dataset.count));
  requestAnimationFrame(() => setTimeout(() => {
    const max = Math.max(1, ...s.months.map((m) => m.n));
    page.querySelectorAll('.bv').forEach((b) => { b.style.height = `${(+b.dataset.h / max) * 100}%`; });
    page.querySelector('[data-bars]')?.classList.add('go');
    const mt = page.querySelector('[data-meter]');
    if (mt) mt.style.width = `${pct}%`;
    const pc = page.querySelector('[data-pct]');
    if (pc) countUp(pc, pct, 1400);
    page.querySelectorAll('.donut circle[data-dash]').forEach((c) => { c.style.strokeDasharray = c.dataset.dash; });
  }, 120));

  const lists = { opened: opened.items, recent: recent.items, favs: favs.items };
  page.querySelectorAll('[data-grid]').forEach((g) => {
    const items = lists[g.dataset.grid];
    items.forEach((d) => store.docCache.set(d.id, d));
    bindGrid(g, { getDocs: () => items, open: (d) => openViewer(d.id, { list: items }) });
  });
  fillTextPreviews(page);
  setBarContext({ trash: false });
  attachGlow(page);

  page.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'import') return openImportDialog();
    if (a === 'newfolder') return newFolder(null);
    if (e.target.closest('[data-more]')) { e.stopPropagation(); const t = e.target.closest('[data-fid]'); const r = e.target.closest('[data-more]').getBoundingClientRect(); return folderMenu(store.folders.find((f) => f.id === t.dataset.fid), r.left, r.bottom + 4); }
    const ft = e.target.closest('.ftile[data-fid]');
    if (ft) location.hash = '#/folder/' + ft.dataset.fid;
    const lg = e.target.closest('[data-kind]');
    if (lg) location.hash = '#/docs?kind=' + lg.dataset.kind;
  });
  page.addEventListener('contextmenu', (e) => {
    const ft = e.target.closest('.ftile[data-fid]');
    if (!ft) return;
    e.preventDefault();
    folderMenu(store.folders.find((f) => f.id === ft.dataset.fid), e.clientX, e.clientY);
  });

  // Live: Kacheln aktualisieren, wenn die Texterkennung fertig ist
  const onDoc = async (e) => {
    const ev = e.detail;
    if (ev.type === 'added' || ev.type === 'bulk') return reloadSoon();
    const card = page.querySelector(`.dcard[data-id="${ev.id}"]`);
    if (!card) return;
    try {
      const d = await api('/api/documents/' + ev.id);
      for (const k of Object.keys(lists)) { const i = lists[k].findIndex((x) => x.id === d.id); if (i >= 0) lists[k][i] = d; }
      page.querySelectorAll(`.dcard[data-id="${ev.id}"]`).forEach((c) => { c.outerHTML = docCard(d); });
      fillTextPreviews(page);
    } catch { /* egal */ }
  };
  let t = null;
  const reloadSoon = () => { clearTimeout(t); t = setTimeout(() => { if (page.isConnected) window.dispatchEvent(new Event('docina:rerender')); }, 1200); };
  window.addEventListener('docina:doc', onDoc);
  window.addEventListener('docina:reload', reloadSoon);
  window.addEventListener('docina:folders-drawn', reloadSoon);
  return () => {
    window.removeEventListener('docina:doc', onDoc);
    window.removeEventListener('docina:reload', reloadSoon);
    window.removeEventListener('docina:folders-drawn', reloadSoon);
    clearTimeout(t);
  };
}

function stat(ic, label, n, c1, c2) {
  return `<div class="stat" style="--c1:${c1};--c2:${c2}"><div class="si">${icon(ic)}</div><div class="sv" data-count="${n}">0</div><div class="sl">${label}</div></div>`;
}
function donut(s) {
  const total = Object.values(s.kinds).reduce((a, b) => a + b, 0) || 1;
  const R = 60, C = 2 * Math.PI * R;
  let off = 0;
  const segs = KINDS.filter(([k]) => s.kinds[k]).map(([k, label]) => {
    const len = (s.kinds[k] / total) * C;
    const seg = { k, label, n: s.kinds[k], len, off };
    off += len;
    return seg;
  });
  return `<div class="donut-wrap">
    <div class="donut-box"><svg class="donut" viewBox="0 0 150 150">
      <defs>${segs.map((g) => `<linearGradient id="dg-${g.k}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--k-${g.k}-1)"/><stop offset="1" stop-color="var(--k-${g.k}-2)"/></linearGradient>`).join('')}</defs>
      <circle cx="75" cy="75" r="${R}" stroke="var(--glass-2)"/>
      ${segs.map((g) => `<circle cx="75" cy="75" r="${R}" stroke="url(#dg-${g.k})" stroke-dasharray="0 ${C}" data-dash="${Math.max(0, g.len - 3)} ${C}" stroke-dashoffset="${-g.off}" stroke-linecap="round"/>`).join('')}
    </svg><div class="dc"><b>${total === 1 && !Object.keys(s.kinds).length ? 0 : total}</b><span>Dokumente</span></div></div>
    <div class="legend">${segs.map((g) => `<button data-kind="${g.k}" data-k="${g.k}"><span class="ld"></span><span class="ln">${g.label}</span><b>${g.n}</b></button>`).join('')}</div>
  </div>`;
}
