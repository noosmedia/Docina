// Docina – Volltextsuche
import { db } from './db.js';

// Zeichenweise vereinfachen (klein, ohne Akzente), Länge bleibt gleich → Positionen passen zum Original
export function fold(s) {
  let out = '';
  for (const ch of String(s)) {
    const f = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    out += f.length === 1 ? f : (ch.toLowerCase().length === 1 ? ch.toLowerCase() : ch);
  }
  return out;
}

// Suchanfrage zerlegen: Wörter und "genaue Wortgruppen"
export function parseQuery(q) {
  const terms = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(String(q || '')))) {
    const raw = (m[1] || m[2]).trim();
    const words = raw.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!words.length) continue;
    terms.push({ raw: m[1] ? raw : raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), words, phrase: !!m[1] });
  }
  return terms.slice(0, 12);
}
const ftsExpr = (t) => `"${t.words.join(' ').replace(/"/g, '')}"${t.phrase ? '' : '*'}`;

// Treffer pro Seite zählen (Teilwort am Wortanfang, wie die Suche)
export function countHits(text, terms) {
  const f = fold(text);
  let n = 0;
  for (const t of terms) {
    const needle = fold(t.raw);
    if (!needle) continue;
    let i = f.indexOf(needle);
    while (i !== -1) {
      if (i === 0 || !/[\p{L}\p{N}]/u.test(f[i - 1])) n++;
      i = f.indexOf(needle, i + needle.length);
    }
  }
  return n;
}

export function findInDoc(docId, q) {
  const terms = parseQuery(q);
  if (!terms.length) return { terms: [], pages: [], total: 0 };
  const pages = [];
  let total = 0;
  for (const p of db.prepare('SELECT page, body FROM pages WHERE doc_id = ? ORDER BY page').all(docId)) {
    const c = countHits(p.body, terms);
    if (c) { pages.push({ page: p.page, count: c }); total += c; }
  }
  return { terms: terms.map((t) => t.raw), pages, total };
}

// Suche über alle Dokumente: ein Dokument passt, wenn jedes Suchwort irgendwo darin vorkommt (Text, Titel, Schlagworte, Notiz …)
export function search(q, { filter = () => true, limit = 60, offset = 0 } = {}) {
  const terms = parseQuery(q);
  if (!terms.length) return { terms: [], results: [], total: 0 };
  const pageStmt = db.prepare('SELECT DISTINCT p.doc_id AS id FROM pages_fts JOIN pages p ON p.id = pages_fts.rowid WHERE pages_fts MATCH ?');
  const metaStmt = db.prepare('SELECT doc_id AS id FROM docs_fts WHERE docs_fts MATCH ?');
  let cand = null;
  for (const t of terms) {
    const e = ftsExpr(t);
    const ids = new Set();
    try { for (const r of pageStmt.all(e)) ids.add(r.id); } catch { /* ungültiger Ausdruck */ }
    try { for (const r of metaStmt.all(e)) ids.add(r.id); } catch { /* ungültiger Ausdruck */ }
    cand = cand ? new Set([...cand].filter((x) => ids.has(x))) : ids;
    if (!cand.size) break;
  }
  if (!cand || !cand.size) return { terms: terms.map((t) => t.raw), results: [], total: 0 };

  const docs = new Map();
  const getDoc = db.prepare('SELECT * FROM documents WHERE id = ?');
  for (const id of cand) { const d = getDoc.get(id); if (d && filter(d)) docs.set(id, { doc: d, score: 0, pages: [], snippet: '', titleHit: false }); }

  const orExpr = terms.map(ftsExpr).join(' OR ');
  // beste Seiten mit Textausschnitt
  try {
    const rows = db.prepare(`SELECT p.doc_id AS id, p.page AS page, bm25(pages_fts) AS r,
        snippet(pages_fts, 0, char(1), char(2), '…', 22) AS snip
        FROM pages_fts JOIN pages p ON p.id = pages_fts.rowid WHERE pages_fts MATCH ? ORDER BY r`).all(orExpr);
    for (const r of rows) {
      const e = docs.get(r.id);
      if (!e) continue;
      if (!e.snippet) { e.snippet = r.snip; e.score += r.r; e.bestPage = r.page; }
    }
  } catch { /* nichts */ }
  try {
    for (const r of db.prepare('SELECT doc_id AS id, bm25(docs_fts, 0, 4, 1) AS r FROM docs_fts WHERE docs_fts MATCH ?').all(orExpr)) {
      const e = docs.get(r.id);
      if (e) { e.score += r.r * 3 - 5; e.titleHit = true; }
    }
  } catch { /* nichts */ }

  const list = [...docs.values()].sort((a, b) => a.score - b.score || b.doc.added - a.doc.added);
  const slice = list.slice(offset, offset + limit);
  const pageRows = db.prepare('SELECT page, body FROM pages WHERE doc_id = ? ORDER BY page');
  for (const e of slice) {
    let total = 0;
    for (const p of pageRows.all(e.doc.id)) {
      const c = countHits(p.body, terms);
      if (c) { e.pages.push({ page: p.page, count: c }); total += c; }
    }
    e.hits = total;
  }
  return { terms: terms.map((t) => t.raw), results: slice, total: list.length };
}
