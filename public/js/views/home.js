// Übersicht: Begrüßung, animierte Kennzahlen, Diagramme, Bereiche, zuletzt hinzugefügt, Favoriten
import { api, esc, icon, countUp, fmtSize } from '../ui.js';
import { mountPanorama } from '../panorama.js';
import { store, local, setLocal } from '../store.js';
import { folderById, childrenOf, deepCount, newFolder, folderMenu } from '../folders.js';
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
  const tops = childrenOf(null);
  page.classList.add('overview');
  page.innerHTML = `
    <section class="hero">
      <canvas aria-hidden="true"></canvas>
      <div class="welcome">
        <div class="today">${icon('calendar', 'icon-sm')}${new Date().toLocaleDateString('de-DE', { dateStyle: 'full' })}</div>
        <h1>${empty ? 'Willkommen bei Docina' : greeting() + name}<span>.</span></h1>
        <div class="hero-actions">
          ${empty ? `<button class="btn" data-a="import">${icon('upload')} Dokumente importieren</button>` :
            `<a class="btn" href="#/docs">Alle Dokumente ${icon('arrow-right')}</a>`}
          <button class="btn" data-a="newfolder">${icon('folder-plus')} Neuer Ordner</button>
        </div>
      </div>
    </section>
    ${empty ? `
      <button class="dropzone" data-a="import">
        <span class="dz-icon">${icon('upload')}</span>
        <strong>Dateien oder ganze Ordner hierher ziehen</strong>
        <span>Oder klicken und auswählen. Docina erkennt Text in PDFs, Scans und Fotos.</span>
      </button>` : `
      <div class="stats">
        ${stat('files', 'Dokumente', s.docs, 'var(--accent-1)')}
        ${stat('book-open', 'Seiten', s.pages, '#539ef5')}
        ${stat('folder', 'Ordner', s.folders, '#f4ab48')}
        ${stat('tag', 'Schlagworte', s.tags, '#ed78aa')}
        ${stat('database', 'Speicherplatz', fmtSize(s.bytes), '#31beaa')}
      </div>
      <div class="dash-grid">
        <section class="card history"></section>
        <section class="card recognition">${recognition(s)}</section>
        <section class="card formats">
          <h3>${icon('layers')} Dokumentarten</h3>
          ${KINDS.filter(([k]) => s.kinds[k]).map(([k, label]) => `<a class="kind" data-k="${k}" href="#/docs?kind=${k}">
            <span class="type-mark">${icon(k === 'image' ? 'image' : 'file')}</span>
            <span>${label}</span><b>${num(s.kinds[k])}</b>${icon('chevron-right','icon-sm')}
          </a>`).join('')}
        </section>
      </div>`}

    <section class="section areas">
      <div class="section-head">
        <h2>Deine Bereiche <small>${tops.length}</small></h2>
        ${tops.length > 8 ? `<label class="area-search">${icon('search','icon-sm')}<input type="search" placeholder="Bereich suchen" aria-label="Bereich suchen"></label>
          <button class="link" data-expand aria-controls="areas"></button>` : ''}
      </div>
      <div class="ftiles" id="areas" data-ftiles></div>
    </section>

    ${opened.items.length ? `<section class="section"><div class="section-head"><h2>${icon('eye')} Zuletzt angesehen</h2></div>
      <div class="dgrid" data-grid="opened" style="--tile:150px">${opened.items.map((d) => docCard(d)).join('')}</div></section>` : ''}
    ${recent.items.length ? `<section class="section"><div class="section-head"><h2>${icon('clock')} Zuletzt hinzugefügt</h2><a class="link" href="#/recent">Alle ${icon('chevron-right')}</a></div>
      <div class="dgrid" data-grid="recent" style="--tile:170px">${recent.items.map((d) => docCard(d)).join('')}</div></section>` : ''}
    ${favs.items.length ? `<section class="section"><div class="section-head"><h2>${icon('star')} Favoriten</h2><a class="link" href="#/favorites">Alle ${icon('chevron-right')}</a></div>
      <div class="dgrid" data-grid="favs" style="--tile:170px">${favs.items.map((d) => docCard(d)).join('')}</div></section>` : ''}
  `;
  const unmount = mountPanorama(page.querySelector('canvas'));
  if (!empty) historyChart(s, page.querySelector('.history'));
  areaList(tops, page);
  if (!page.style.animation && !document.documentElement.classList.contains('no-anim')) {
    page.querySelectorAll('[data-count]').forEach(n => countUp(n, +n.dataset.count, 600));
  }

  const lists = { opened: opened.items, recent: recent.items, favs: favs.items };
  page.querySelectorAll('[data-grid]').forEach((g) => {
    const items = lists[g.dataset.grid];
    items.forEach((d) => store.docCache.set(d.id, d));
    bindGrid(g, { getDocs: () => items, open: (d) => openViewer(d.id, { list: items }) });
  });
  fillTextPreviews(page);
  setBarContext({ trash: false });

  page.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'import') return openImportDialog();
    if (a === 'newfolder') return newFolder(null);
    const more = e.target.closest('[data-more]');
    if (more) {
      e.stopPropagation();
      const bounds = more.getBoundingClientRect();
      folderMenu(folderById(more.closest('[data-fid]').dataset.fid), bounds.left, bounds.bottom + 4);
    }
  });
  page.addEventListener('contextmenu', (e) => {
    const ft = e.target.closest('.ftile[data-fid]');
    if (!ft) return;
    e.preventDefault();
    folderMenu(folderById(ft.dataset.fid), e.clientX, e.clientY);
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
    unmount();
    window.removeEventListener('docina:doc', onDoc);
    window.removeEventListener('docina:reload', reloadSoon);
    window.removeEventListener('docina:folders-drawn', reloadSoon);
    clearTimeout(t);
  };
}

const num = n => n.toLocaleString('de-DE');

function stat(ic, label, value, color) {
  const numeric = typeof value === 'number';
  return `<div class="stat" style="--tone:${color}">
    <span>${icon(ic)}</span>
    <div><b ${numeric ? `data-count="${value}"` : ''}>${numeric ? num(value) : value}</b><div>${label}</div></div>
  </div>`;
}

function recognition(s) {
  const pct = Math.floor(s.searchable * 100 / s.docs);
  return `<h3>${icon('scan')} Texterkennung</h3>
    <div class="ocr-main">
      <div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="44"/>
        <circle cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="${s.searchable * 100 / s.docs} 100"/>
      </svg><b>${pct} %</b></div>
      <div><b>${num(s.searchable)} von ${num(s.docs)}</b>durchsuchbar</div>
    </div>
    <div class="kv"><span>Per OCR erkannt</span><b>${num(s.ocrDocs)}</b></div>
    <div class="kv"><span>Erkannte Zeichen</span><b>${num(s.chars)}</b></div>
    ${s.queue.total ? `<div class="kv"><span>In Arbeit</span><b>${s.queue.total}</b></div>` : ''}
    ${s.errors ? `<a class="kv" href="#/errors"><span>Mit Fehlern</span><b>${s.errors}</b></a>` : ''}
    ${s.unfiled ? `<a class="kv" href="#/unfiled"><span>Ohne Ordner</span><b>${s.unfiled}</b></a>` : ''}`;
}

function historyChart(s, card) {
  const years = s.years.filter(row => row.y);
  let byYear = years.length > 0 && local('history', 'years') === 'years';
  const draw = () => {
    const rows = byYear ? years : s.months.map(({ t, n }) => {
      const date = new Date(t);
      return { y: MONTHS[date.getMonth()], year: date.getFullYear(), n };
    });
    const max = Math.max(1, ...rows.map(m => m.n));
    card.innerHTML = `<div class="chart-head">
      <h3>${icon('chart')}${byYear ? 'Dokumentjahre' : 'Importe'}</h3>
      ${years.length ? `<div class="look-options">
        <button data-period="years" aria-pressed="${byYear}">Jahre</button>
        <button data-period="months" aria-pressed="${!byYear}">Monate</button>
      </div>` : ''}
      </div>
      <div class="bars" aria-label="${byYear ? 'Dokumente nach Datum, bis zu acht Jahre mit Dokumenten' : 'Importe der letzten zwölf Monate'}">
        ${rows.map(m => `<div class="bar" title="${m.y} ${m.year || ''} · ${num(m.n)} ${m.n === 1 ? 'Dokument' : 'Dokumente'}">
          <div class="column" style="height:${m.n / max * 100}%"><b>${num(m.n)}</b></div>
          <span>${m.y}</span>
        </div>`).join('')}
      </div>`;
  };
  card.addEventListener('click', e => {
    const period = e.target.closest('[data-period]')?.dataset.period;
    if (!period) return;
    byYear = period === 'years';
    setLocal('history', period);
    draw();
    card.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  });
  draw();
}

function areaList(folders, page) {
  const grid = page.querySelector('[data-ftiles]');
  const expand = page.querySelector('[data-expand]');
  const search = page.querySelector('.area-search input');
  let all = local('areas.expanded', false);
  function draw() {
    const q = search?.value.trim().toLowerCase();
    const matches = q ? folders.filter(f => f.name.toLowerCase().includes(q)) : folders;
    const visible = q || all ? matches : matches.slice(0, 8);
    if (expand) {
      expand.hidden = !!q;
      expand.setAttribute('aria-expanded', String(all));
      expand.innerHTML = all ? 'Weniger ' + icon('chevron-up') : 'Alle anzeigen ' + icon('chevron-down');
    }
    grid.innerHTML = visible.map(f => {
      const count = deepCount(f.id), subs = childrenOf(f.id).length;
      return `<div class="ftile" data-c="${esc(f.color)}" data-fid="${f.id}" data-drop-folder="${f.id}">
        <a href="#/folder/${f.id}" title="${esc(f.name)}">
          <span class="ft-ic">${icon('folder')}</span>
          <span class="ft-copy"><span class="ft-name">${esc(f.name)}</span>
          <span class="ft-meta">${num(count)} ${count === 1 ? 'Dokument' : 'Dokumente'}${subs ? ` · ${subs} Ordner` : ''}</span></span>
        </a>
        <button class="ft-more" data-more aria-label="Optionen für ${esc(f.name)}">${icon('more')}</button>
      </div>`;
    }).join('') || (q ? '<span class="muted">Kein passender Bereich</span>' :
      `<button class="ftile new" data-a="newfolder">${icon('folder-plus')} Ersten Bereich anlegen</button>`);
  }
  expand?.addEventListener('click', () => { all = !all; setLocal('areas.expanded', all); draw(); });
  search?.addEventListener('input', draw);
  draw();
}
