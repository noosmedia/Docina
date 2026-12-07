// Suchergebnisse: Volltextsuche über alle Dokumente, Treffer farbig, Sprung direkt auf die Seite
import { api, esc, icon, toast, debounce, hydrateIcons, fmtDate } from '../ui.js';
import { store } from '../store.js';
import { pathOf } from '../folders.js';
import { badge, Selection, setBarContext } from '../docs.js';
import { openViewer, highlightIn } from '../viewer.js';

const KINDS = [['', 'Alle'], ['pdf', 'PDF'], ['image', 'Bilder'], ['office', 'Office'], ['text', 'Text']];

export async function render(page, { args, query }) {
  const st = { q: args[0] || '', kind: query.get('kind') || '', folder: query.get('folder') || '', results: [], total: 0, terms: [], offset: 0 };
  document.getElementById('search').value = st.q;
  setBarContext({ trash: false });
  const folderOpts = store.folders.map((f) => ({ id: f.id, label: pathOf(f.id).map((x) => x.name).join(' › ') })).sort((a, b) => a.label.localeCompare(b.label, 'de'));

  page.innerHTML = `
    <div class="page-head" style="--c1:#8b5cf6;--c2:#22d3ee">
      <div><h1><span class="hicon">${icon('search')}</span><span>Suche</span></h1><div class="sub" data-sub></div></div>
    </div>
    <div class="toolbar" style="position:static">
      <div class="chips" data-kinds>${KINDS.map(([k, l]) => `<button class="chip ${st.kind === k ? 'active' : ''}" data-kind="${k}" ${k ? `data-k="${k}"` : ''}>${l}</button>`).join('')}</div>
      <span class="spacer"></span>
      <select data-folder><option value="">In allen Ordnern</option>${folderOpts.map((f) => `<option value="${f.id}" ${st.folder === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}</select>
    </div>
    <div class="term-legend" data-legend style="margin-bottom:16px"></div>
    <div class="results" data-results></div>
    <div class="load-more" data-more hidden><button class="btn">${icon('chevron-down')} Weitere Ergebnisse</button></div>`;
  hydrateIcons(page);
  const box = page.querySelector('[data-results]');

  async function run(reset = true) {
    if (!st.q.trim()) { box.innerHTML = `<div class="empty-state"><div class="es-icon">${icon('search')}</div><h3>Wonach suchst du?</h3><p>Gib oben einen Begriff ein – Docina durchsucht den kompletten Text aller Dokumente, auch eingescannte.</p></div>`; hydrateIcons(box); return; }
    const p = new URLSearchParams({ q: st.q, limit: '50', offset: String(reset ? 0 : st.results.length) });
    if (st.kind) p.set('kind', st.kind);
    if (st.folder) p.set('folder', st.folder);
    try {
      const r = await api('/api/search?' + p);
      st.results = reset ? r.results : st.results.concat(r.results);
      st.total = r.total; st.terms = r.terms;
      page.querySelector('[data-sub]').textContent = `${r.total.toLocaleString('de-DE')} ${r.total === 1 ? 'Dokument' : 'Dokumente'} gefunden für „${st.q}“ · ${r.ms} ms`;
      page.querySelector('[data-legend]').innerHTML = st.terms.length > 1 || st.terms.length === 1 ? `<span class="muted" style="font-size:13px">Hervorhebung:</span>` + st.terms.map((t, i) => `<mark class="hl" data-t="${i % 6}">${esc(t)}</mark>`).join('') : '';
      draw();
    } catch (e) { toast(e.message, 'error'); }
  }
  function draw() {
    if (!st.results.length) {
      box.innerHTML = `<div class="empty-state"><div class="es-icon">${icon('file-search')}</div><h3>Keine Treffer</h3><p>Kein Dokument enthält alle Begriffe. Tipp: Weniger oder kürzere Wörter versuchen – die Suche findet auch Wortanfänge (z. B. „Versich“ findet „Versicherung“).</p></div>`;
      hydrateIcons(box);
      page.querySelector('[data-more]').hidden = true;
      return;
    }
    box.innerHTML = st.results.map((e, i) => {
      const d = e.doc;
      return `<div class="rcard" data-i="${i}" data-k="${d.kind}">
        <div class="r-thumb">${d.thumb ? `<img src="/api/documents/${d.id}/thumb?v=${d.modified}" alt="" loading="lazy">` : `<div class="dc-fallback">${icon('file-text')}<b style="font-size:13px">${esc(badge(d))}</b></div>`}</div>
        <div class="r-body">
          <div class="tc-title">${esc(d.title)}</div>
          <div class="r-path">${icon('folder')} ${esc(e.folderPath.map((f) => f.name).join(' › ') || 'Ohne Ordner')}${d.docDate ? ` · ${fmtDate(d.docDate)}` : ''} · ${esc(badge(d))}${d.pages ? ` · ${d.pages} S.` : ''}
            ${d.tags.map((t) => `<span class="tagpill sm" data-c="${esc(t.color)}">${esc(t.name)}</span>`).join('')}</div>
          ${e.snippet ? `<div class="snip">${esc(e.snippet.replace(/[\u0001\u0002]/g, ''))}</div>` : ''}
          ${e.pages.length ? `<div class="r-pages">${e.pages.slice(0, 24).map((p) => `<button data-page="${p.page}" title="Seite ${p.page} öffnen – ${p.count} Treffer">S. ${p.page} · ${p.count}×</button>`).join('')}${e.pages.length > 24 ? `<span class="muted" style="font-size:12px">+${e.pages.length - 24} weitere Seiten</span>` : ''}</div>` : ''}
        </div>
        <div class="r-hits">${e.hits ? `<b>${e.hits}</b><span>Treffer</span>` : (e.titleHit ? '<span>Treffer im Titel</span>' : '')}</div>
      </div>`;
    }).join('');
    hydrateIcons(box);
    box.querySelectorAll('.tc-title, .snip').forEach((n) => highlightIn(n, st.terms));
    page.querySelector('[data-more]').hidden = st.results.length >= st.total;
  }

  box.addEventListener('click', (e) => {
    const card = e.target.closest('.rcard');
    if (!card) return;
    const r = st.results[+card.dataset.i];
    const pg = e.target.closest('[data-page]');
    openViewer(r.doc.id, { q: st.q, list: st.results.map((x) => x.doc), page: pg ? +pg.dataset.page : (r.pages[0]?.page || null) });
  });
  page.querySelector('[data-kinds]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    st.kind = b.dataset.kind;
    page.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('active', x === b));
    run();
  });
  page.querySelector('[data-folder]').addEventListener('change', (e) => { st.folder = e.target.value; run(); });
  page.querySelector('[data-more] button').addEventListener('click', () => run(false));
  Selection.clear();
  await run();
}
