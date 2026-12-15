// Docina – Server der Dokumentenzentrale
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { PORT, ROOT, HOME, FILES, ORIGINALS, THUMBS, TMP, LIB } from './paths.js';
import {
  db, newId, tx, getSettings, saveSettings, allFolders, folderChildren, folderPath, ensureFolder, pickColor,
  tagsFor, ensureTag, setDocTags, reindexMeta, getDoc,
} from './db.js';
import { bus, addFile, tools, resumeQueue, queueState, reprocess, kindOf, extOf, ignoredName, hashFile } from './processor.js';
import { search, findInDoc } from './search.js';
import { writeZip } from './zip.js';

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
// Datei oder Ordner mit dem Standardprogramm des Systems öffnen (Windows, macOS, Linux)
function openPath(p) {
  const [cmd, args] = IS_WIN ? ['explorer.exe', [p]] : IS_MAC ? ['open', [p]] : ['xdg-open', [p]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

const HOST = '127.0.0.1';
const PUBLIC = path.join(ROOT, 'public');
const NM = path.join(ROOT, 'node_modules');

// ---------------------------------------------------------------- Hilfen
const routes = [];
function route(method, pattern, fn) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, fn });
}
function sendJson(res, data, code = 200) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
const fail = (res, code, error) => sendJson(res, { error }, code);
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 5e6) throw new Error('Anfrage zu groß'); chunks.push(c); }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const expandHome = (p) => String(p || '').replace(/^~(?=$|\/)/, HOME);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.zip': 'application/zip',
};

// Datei senden, mit Teilabruf (Range) – pdf.js lädt große PDFs stückweise
function sendFile(req, res, file, { type, cache = 'no-cache', download } = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return fail(res, 404, 'Datei nicht gefunden');
    const headers = {
      'Content-Type': type || TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': cache, 'Accept-Ranges': 'bytes', 'Last-Modified': st.mtime.toUTCString(),
    };
    if (download) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(download)}`;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      let start = range[1] === '' ? st.size - Number(range[2]) : Number(range[1]);
      let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start); end = Math.min(end, st.size - 1);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// ---------------------------------------------------------------- Dokument für die Oberfläche aufbereiten
function tagMap(ids) {
  const m = new Map();
  if (!ids.length) return m;
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const rows = db.prepare(`SELECT d.doc_id, t.id, t.name, t.color FROM doc_tags d JOIN tags t ON t.id = d.tag_id WHERE d.doc_id IN (${part.map(() => '?').join(',')})`).all(...part);
    for (const r of rows) { if (!m.has(r.doc_id)) m.set(r.doc_id, []); m.get(r.doc_id).push({ id: r.id, name: r.name, color: r.color }); }
  }
  return m;
}
function pub(d, tags) {
  return {
    id: d.id, title: d.title, filename: d.filename, ext: d.ext, kind: d.kind, mime: d.mime,
    size: d.size, origSize: d.orig_size, pages: d.pages, added: d.added, modified: d.modified, docDate: d.doc_date,
    status: d.status, stage: d.stage, error: d.error, ocr: !!d.ocr, favorite: !!d.favorite, trashed: d.trashed,
    note: d.note || '', folderId: d.folder_id, thumb: !!d.thumb, chars: d.chars, hasOriginal: !!d.original,
    viewAs: viewAs(d), opened: d.opened, source: d.source || '',
    tags: tags || tagsFor(d.id).map((t) => ({ id: t.id, name: t.name, color: t.color })),
  };
}
// Wie die Oberfläche das Dokument anzeigt
function viewAs(d) {
  if (!d.file) return d.kind === 'image' ? 'image' : 'none';
  if (d.file.endsWith('.pdf')) return 'pdf';
  if (d.kind === 'image') return 'image';
  if (d.kind === 'text') return 'text';
  return 'none';
}
const pubList = (rows) => { const tm = tagMap(rows.map((r) => r.id)); return rows.map((r) => pub(r, tm.get(r.id) || [])); };

function emitFolders() { bus.emit('folders', {}); }

// ---------------------------------------------------------------- Zustand & Einstellungen
route('GET', '/api/state', (req, res) => {
  sendJson(res, {
    settings: getSettings(), version: '1.0.1',
    tools: { ocrmypdf: !!tools.ocrmypdf, tesseract: !!tools.tesseract, soffice: !!tools.soffice, pdftotext: !!tools.pdftotext, langs: tools.langs },
    user: os.userInfo().username, queue: queueState(), lib: LIB,
  });
});
route('PUT', '/api/settings', async (req, res) => {
  const b = await readJson(req);
  const allowed = ['theme', 'mode', 'zoom', 'panorama', 'animations', 'ocr', 'ocrLangs', 'ocrMode', 'ocrPsm', 'pdfa', 'rotate', 'deskew', 'skipDuplicates', 'keepOriginals', 'inbox', 'userName'];
  const patch = {};
  for (const k of allowed) if (b[k] !== undefined) patch[k] = b[k];
  if ('zoom' in patch && (!Number.isInteger(patch.zoom) || patch.zoom < 70 || patch.zoom > 150))
    return fail(res, 400, 'Ansichtsgröße muss zwischen 70 und 150 Prozent liegen.');
  if ('panorama' in patch && typeof patch.panorama !== 'boolean')
    return fail(res, 400, 'Ungültige Panorama-Einstellung.');
  if (patch.inbox?.path) patch.inbox.path = path.resolve(expandHome(patch.inbox.path));
  const s = saveSettings(patch);
  if (patch.inbox) startInbox();
  sendJson(res, s);
});

// ---------------------------------------------------------------- Übersicht / Statistik
route('GET', '/api/stats', (req, res) => {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const live = 'trashed IS NULL';
  const kinds = {};
  for (const r of db.prepare(`SELECT kind, COUNT(*) n FROM documents WHERE ${live} GROUP BY kind`).all()) kinds[r.kind] = r.n;
  const now = new Date();
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const a = new Date(now.getFullYear(), now.getMonth() - i, 1).getTime();
    const b = new Date(now.getFullYear(), now.getMonth() - i + 1, 1).getTime();
    months.push({ t: a, n: one(`SELECT COUNT(*) n FROM documents WHERE ${live} AND added >= ? AND added < ?`, a, b).n });
  }
  const years = db.prepare(`SELECT strftime('%Y', doc_date / 1000, 'unixepoch') y, COUNT(*) n FROM documents WHERE ${live} AND doc_date IS NOT NULL GROUP BY y ORDER BY y DESC LIMIT 8`).all();
  sendJson(res, {
    docs: one(`SELECT COUNT(*) n FROM documents WHERE ${live}`).n,
    pages: one(`SELECT COALESCE(SUM(pages),0) n FROM documents WHERE ${live}`).n,
    folders: one('SELECT COUNT(*) n FROM folders').n,
    tags: one('SELECT COUNT(*) n FROM tags').n,
    bytes: one(`SELECT COALESCE(SUM(size),0) + COALESCE(SUM(CASE WHEN original IS NOT NULL AND file IS NOT original THEN orig_size ELSE 0 END),0) n FROM documents`).n,
    ocrDocs: one(`SELECT COUNT(*) n FROM documents WHERE ${live} AND ocr = 1`).n,
    searchable: one(`SELECT COUNT(*) n FROM documents WHERE ${live} AND chars > 0`).n,
    chars: one(`SELECT COALESCE(SUM(chars),0) n FROM documents WHERE ${live}`).n,
    favorites: one(`SELECT COUNT(*) n FROM documents WHERE ${live} AND favorite = 1`).n,
    trash: one('SELECT COUNT(*) n FROM documents WHERE trashed IS NOT NULL').n,
    errors: one(`SELECT COUNT(*) n FROM documents WHERE ${live} AND status = 'error'`).n,
    unfiled: one(`SELECT COUNT(*) n FROM documents WHERE ${live} AND folder_id IS NULL`).n,
    kinds, months, years: years.reverse(), queue: queueState(),
  });
});

// ---------------------------------------------------------------- Ordner
route('GET', '/api/folders', (req, res) => {
  const counts = new Map(db.prepare('SELECT folder_id, COUNT(*) n FROM documents WHERE trashed IS NULL GROUP BY folder_id').all().map((r) => [r.folder_id, r.n]));
  sendJson(res, allFolders().map((f) => ({ id: f.id, parentId: f.parent_id, name: f.name, color: f.color, icon: f.icon, created: f.created, count: counts.get(f.id) || 0 })));
});
route('POST', '/api/folders', async (req, res) => {
  const b = await readJson(req);
  const name = String(b.name || '').trim();
  if (!name) return fail(res, 400, 'Bitte einen Namen eingeben');
  if (b.parentId && !db.prepare('SELECT 1 FROM folders WHERE id = ?').get(b.parentId)) return fail(res, 404, 'Übergeordneter Ordner nicht gefunden');
  const id = newId();
  db.prepare('INSERT INTO folders (id, parent_id, name, color, icon, created) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, b.parentId || null, name.slice(0, 200), b.color || pickColor(name), b.icon || null, Date.now());
  emitFolders();
  sendJson(res, { id });
});
route('PUT', '/api/folders/:id', async (req, res, q, p) => {
  const f = db.prepare('SELECT * FROM folders WHERE id = ?').get(p.id);
  if (!f) return fail(res, 404, 'Ordner nicht gefunden');
  const b = await readJson(req);
  if (b.name !== undefined) {
    const n = String(b.name).trim();
    if (!n) return fail(res, 400, 'Bitte einen Namen eingeben');
    db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(n.slice(0, 200), p.id);
  }
  if (b.color !== undefined) db.prepare('UPDATE folders SET color = ? WHERE id = ?').run(b.color, p.id);
  if (b.icon !== undefined) db.prepare('UPDATE folders SET icon = ? WHERE id = ?').run(b.icon, p.id);
  if (b.parentId !== undefined) {
    const np = b.parentId || null;
    if (np && folderChildren(p.id).includes(np)) return fail(res, 400, 'Ein Ordner kann nicht in sich selbst oder einen Unterordner verschoben werden');
    db.prepare('UPDATE folders SET parent_id = ? WHERE id = ?').run(np, p.id);
  }
  if (b.name !== undefined || b.parentId !== undefined) {
    for (const r of db.prepare(`SELECT id FROM documents WHERE folder_id IN (${folderChildren(p.id).map(() => '?').join(',')})`).all(...folderChildren(p.id))) reindexMeta(r.id);
  }
  emitFolders();
  sendJson(res, { ok: true });
});
route('DELETE', '/api/folders/:id', (req, res, q, p) => {
  const f = db.prepare('SELECT * FROM folders WHERE id = ?').get(p.id);
  if (!f) return fail(res, 404, 'Ordner nicht gefunden');
  const ids = folderChildren(p.id);
  const now = Date.now();
  let n = 0;
  tx(() => {
    for (const fid of ids) {
      const trail = JSON.stringify(folderPath(fid).map((x) => x.name));
      n += Number(db.prepare('UPDATE documents SET trashed = COALESCE(trashed, ?), trash_path = ? WHERE folder_id = ?').run(now, trail, fid).changes);
    }
    db.prepare('DELETE FROM folders WHERE id = ?').run(p.id);
  });
  emitFolders();
  bus.emit('doc', { type: 'bulk' });
  sendJson(res, { ok: true, trashed: n });
});

// ---------------------------------------------------------------- Schlagworte
route('GET', '/api/tags', (req, res) => {
  sendJson(res, db.prepare(`SELECT t.id, t.name, t.color, COUNT(d.id) count FROM tags t
    LEFT JOIN doc_tags dt ON dt.tag_id = t.id LEFT JOIN documents d ON d.id = dt.doc_id AND d.trashed IS NULL
    GROUP BY t.id ORDER BY t.name COLLATE NOCASE`).all());
});
route('POST', '/api/tags', async (req, res) => {
  const b = await readJson(req);
  const id = ensureTag(b.name || '');
  if (!id) return fail(res, 400, 'Bitte einen Namen eingeben');
  emitFolders();
  sendJson(res, { id });
});
route('PUT', '/api/tags/:id', async (req, res, q, p) => {
  const b = await readJson(req);
  try {
    if (b.name !== undefined && String(b.name).trim()) db.prepare('UPDATE tags SET name = ? WHERE id = ?').run(String(b.name).trim().slice(0, 60), p.id);
  } catch { return fail(res, 400, 'Dieses Schlagwort gibt es schon'); }
  if (b.color !== undefined) db.prepare('UPDATE tags SET color = ? WHERE id = ?').run(b.color, p.id);
  for (const r of db.prepare('SELECT doc_id FROM doc_tags WHERE tag_id = ?').all(p.id)) reindexMeta(r.doc_id);
  emitFolders();
  sendJson(res, { ok: true });
});
route('DELETE', '/api/tags/:id', (req, res, q, p) => {
  const docs = db.prepare('SELECT doc_id FROM doc_tags WHERE tag_id = ?').all(p.id);
  db.prepare('DELETE FROM tags WHERE id = ?').run(p.id);
  for (const r of docs) reindexMeta(r.doc_id);
  emitFolders();
  sendJson(res, { ok: true });
});

// ---------------------------------------------------------------- Dokumente
const SORTS = { title: 'title COLLATE NOCASE', date: 'doc_date', added: 'added', size: 'size', kind: 'kind', pages: 'pages', opened: 'opened' };
route('GET', '/api/documents', (req, res, q) => {
  const where = [], args = [];
  if (q.get('trash')) where.push('trashed IS NOT NULL'); else where.push('trashed IS NULL');
  const folder = q.get('folder');
  if (folder === 'none') where.push('folder_id IS NULL');
  else if (folder) {
    const ids = q.get('deep') ? folderChildren(folder) : [folder];
    where.push(`folder_id IN (${ids.map(() => '?').join(',')})`); args.push(...ids);
  }
  if (q.get('fav')) where.push('favorite = 1');
  if (q.get('errors')) where.push("status = 'error'");
  if (q.get('recent')) { where.push('added >= ?'); args.push(Date.now() - 30 * 86400e3); }
  if (q.get('opened')) where.push('opened IS NOT NULL');
  if (q.get('tag')) { where.push('id IN (SELECT doc_id FROM doc_tags WHERE tag_id = ?)'); args.push(q.get('tag')); }
  const kind = q.get('kind');
  if (kind) { where.push('kind = ?'); args.push(kind); }
  const filter = q.get('filter');
  if (filter) { where.push('(title LIKE ? OR filename LIKE ?)'); args.push(`%${filter}%`, `%${filter}%`); }
  const sort = SORTS[q.get('sort')] || 'added';
  const order = q.get('order') === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(1000, Number(q.get('limit')) || 200);
  const offset = Number(q.get('offset')) || 0;
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) n FROM documents WHERE ${w}`).get(...args).n;
  const rows = db.prepare(`SELECT * FROM documents WHERE ${w} ORDER BY ${sort} ${order}, title COLLATE NOCASE LIMIT ? OFFSET ?`).all(...args, limit, offset);
  const kinds = {};
  for (const r of db.prepare(`SELECT kind, COUNT(*) n FROM documents WHERE ${w} GROUP BY kind`).all(...args)) kinds[r.kind] = r.n;
  sendJson(res, { items: pubList(rows), total, kinds });
});
route('GET', '/api/documents/:id', (req, res, q, p) => {
  const d = getDoc(p.id);
  if (!d) return fail(res, 404, 'Dokument nicht gefunden');
  sendJson(res, { ...pub(d), folderPath: d.folder_id ? folderPath(d.folder_id) : [] });
});
route('PUT', '/api/documents/:id', async (req, res, q, p) => {
  const d = getDoc(p.id);
  if (!d) return fail(res, 404, 'Dokument nicht gefunden');
  const b = await readJson(req);
  if (b.title !== undefined) {
    const t = String(b.title).trim();
    if (!t) return fail(res, 400, 'Bitte einen Titel eingeben');
    db.prepare('UPDATE documents SET title = ? WHERE id = ?').run(t.slice(0, 300), p.id);
  }
  if (b.folderId !== undefined) db.prepare('UPDATE documents SET folder_id = ? WHERE id = ?').run(b.folderId || null, p.id);
  if (b.docDate !== undefined) db.prepare('UPDATE documents SET doc_date = ? WHERE id = ?').run(b.docDate || null, p.id);
  if (b.note !== undefined) db.prepare('UPDATE documents SET note = ? WHERE id = ?').run(String(b.note).slice(0, 20000), p.id);
  if (b.favorite !== undefined) db.prepare('UPDATE documents SET favorite = ? WHERE id = ?').run(b.favorite ? 1 : 0, p.id);
  if (Array.isArray(b.tags)) setDocTags(p.id, b.tags);
  db.prepare('UPDATE documents SET modified = ? WHERE id = ?').run(Date.now(), p.id);
  reindexMeta(p.id);
  bus.emit('doc', { id: p.id, type: 'update' });
  if (b.tags || b.folderId !== undefined) emitFolders();
  sendJson(res, pub(getDoc(p.id)));
});
route('POST', '/api/documents/:id/opened', (req, res, q, p) => {
  db.prepare('UPDATE documents SET opened = ? WHERE id = ?').run(Date.now(), p.id);
  sendJson(res, { ok: true });
});
route('POST', '/api/documents/:id/reocr', async (req, res, q, p) => {
  const d = getDoc(p.id);
  if (!d) return fail(res, 404, 'Dokument nicht gefunden');
  const b = await readJson(req);
  reprocess(p.id, { force: !!b.force });
  sendJson(res, { ok: true });
});
route('GET', '/api/documents/:id/text', (req, res, q, p) => {
  sendJson(res, { pages: db.prepare('SELECT page, body FROM pages WHERE doc_id = ? ORDER BY page').all(p.id) });
});
route('GET', '/api/documents/:id/find', (req, res, q, p) => sendJson(res, findInDoc(p.id, q.get('q') || '')));
route('GET', '/api/documents/:id/thumb', (req, res, q, p) => sendFile(req, res, path.join(THUMBS, `${p.id}.jpg`), { cache: 'max-age=31536000, immutable' }));
route('GET', '/api/documents/:id/file', (req, res, q, p) => {
  const d = getDoc(p.id);
  if (!d) return fail(res, 404, 'Dokument nicht gefunden');
  const useOrig = q.get('original') || !d.file;
  const f = useOrig ? (d.original && path.join(ORIGINALS, d.original)) : path.join(d.file === d.original ? ORIGINALS : FILES, d.file);
  if (!f) return fail(res, 404, 'Datei nicht vorhanden');
  const ext = path.extname(f).toLowerCase();
  const name = safeName(d.title) + (useOrig ? (d.ext ? '.' + d.ext : '') : ext);
  sendFile(req, res, f, { type: d.kind === 'text' && ext !== '.pdf' ? 'text/plain; charset=utf-8' : undefined, download: q.get('download') ? name : null });
});
// Im Standardprogramm öffnen (z. B. zum Drucken)
route('POST', '/api/documents/:id/open', async (req, res, q, p) => {
  const d = getDoc(p.id);
  if (!d) return fail(res, 404, 'Dokument nicht gefunden');
  const b = await readJson(req);
  const src = docFile(d, !!b.original);
  if (!src) return fail(res, 404, 'Datei nicht vorhanden');
  const dir = path.join(TMP, 'geoeffnet', d.id);
  await fsp.mkdir(dir, { recursive: true });
  const dest = path.join(dir, safeName(d.title) + path.extname(src));
  await fsp.copyFile(src, dest);
  openPath(dest);
  sendJson(res, { ok: true });
});
route('DELETE', '/api/documents/:id', (req, res, q, p) => {
  const d = getDoc(p.id);
  if (!d) return fail(res, 404, 'Dokument nicht gefunden');
  if (q.get('permanent')) purgeDoc(d); else db.prepare('UPDATE documents SET trashed = ? WHERE id = ?').run(Date.now(), p.id);
  bus.emit('doc', { id: p.id, type: 'removed' });
  emitFolders();
  sendJson(res, { ok: true });
});
route('POST', '/api/documents/bulk', async (req, res) => {
  const b = await readJson(req);
  const ids = Array.isArray(b.ids) ? b.ids : [];
  let n = 0;
  tx(() => {
    for (const id of ids) {
      const d = getDoc(id);
      if (!d) continue;
      n++;
      switch (b.action) {
        case 'move': db.prepare('UPDATE documents SET folder_id = ?, modified = ? WHERE id = ?').run(b.folderId || null, Date.now(), id); reindexMeta(id); break;
        case 'trash': db.prepare('UPDATE documents SET trashed = ? WHERE id = ?').run(Date.now(), id); break;
        case 'restore': restoreDoc(d); break;
        case 'delete': purgeDoc(d); break;
        case 'favorite': db.prepare('UPDATE documents SET favorite = ? WHERE id = ?').run(b.value ? 1 : 0, id); break;
        case 'addTag': { const t = ensureTag(b.tag); if (t) db.prepare('INSERT OR IGNORE INTO doc_tags (doc_id, tag_id) VALUES (?, ?)').run(id, t); reindexMeta(id); break; }
        case 'removeTag': db.prepare('DELETE FROM doc_tags WHERE doc_id = ? AND tag_id = ?').run(id, b.tagId); reindexMeta(id); break;
        default: n--;
      }
    }
  });
  if (b.action === 'reocr') for (const id of ids) { if (getDoc(id)) { reprocess(id, { force: !!b.force }); n++; } }
  bus.emit('doc', { type: 'bulk' });
  emitFolders();
  sendJson(res, { ok: true, count: n });
});
route('POST', '/api/trash/empty', (req, res) => {
  const rows = db.prepare('SELECT * FROM documents WHERE trashed IS NOT NULL').all();
  tx(() => rows.forEach(purgeDoc));
  bus.emit('doc', { type: 'bulk' });
  emitFolders();
  sendJson(res, { ok: true, count: rows.length });
});

function restoreDoc(d) {
  let folder = d.folder_id;
  if (folder && !db.prepare('SELECT 1 FROM folders WHERE id = ?').get(folder)) folder = null;
  if (!folder && d.trash_path) {
    try { for (const name of JSON.parse(d.trash_path)) folder = ensureFolder(folder, name); } catch { /* ohne Ordner */ }
  }
  db.prepare('UPDATE documents SET trashed = NULL, trash_path = NULL, folder_id = ? WHERE id = ?').run(folder || null, d.id);
  reindexMeta(d.id);
}
function purgeDoc(d) {
  for (const f of [d.file && d.file !== d.original && path.join(FILES, d.file), d.original && path.join(ORIGINALS, d.original), path.join(THUMBS, `${d.id}.jpg`)]) {
    if (f) fs.rm(f, { force: true }, () => {});
  }
  db.prepare('DELETE FROM pages WHERE doc_id = ?').run(d.id);
  db.prepare('DELETE FROM docs_fts WHERE doc_id = ?').run(d.id);
  db.prepare('DELETE FROM documents WHERE id = ?').run(d.id);
}
function docFile(d, original) {
  if (original || !d.file) return d.original ? path.join(ORIGINALS, d.original) : null;
  return path.join(d.file === d.original ? ORIGINALS : FILES, d.file);
}
function safeName(s) {
  return String(s || 'Dokument').replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 150) || 'Dokument';
}

// ---------------------------------------------------------------- Suche
function docFilter(q) {
  const folder = q.get('folder');
  const set = folder ? new Set(folderChildren(folder)) : null;
  const kind = q.get('kind');
  const tag = q.get('tag');
  const tagged = tag ? new Set(db.prepare('SELECT doc_id FROM doc_tags WHERE tag_id = ?').all(tag).map((r) => r.doc_id)) : null;
  return (d) => !d.trashed && (!set || set.has(d.folder_id)) && (!kind || d.kind === kind) && (!tagged || tagged.has(d.id));
}
route('GET', '/api/search', (req, res, q) => {
  const t0 = performance.now();
  const r = search(q.get('q') || '', { filter: docFilter(q), limit: Math.min(200, Number(q.get('limit')) || 60), offset: Number(q.get('offset')) || 0 });
  const tm = tagMap(r.results.map((e) => e.doc.id));
  const fp = new Map();
  const pathOf = (id) => { if (!id) return []; if (!fp.has(id)) fp.set(id, folderPath(id)); return fp.get(id); };
  sendJson(res, {
    terms: r.terms, total: r.total, ms: Math.round(performance.now() - t0),
    results: r.results.map((e) => ({ doc: pub(e.doc, tm.get(e.doc.id) || []), folderPath: pathOf(e.doc.folder_id), snippet: e.snippet, pages: e.pages, hits: e.hits, titleHit: e.titleHit, bestPage: e.bestPage })),
  });
});

// ---------------------------------------------------------------- Import
// Hochladen einer einzelnen Datei (Ziehen & Ablegen oder Dateiauswahl); Ordnerstruktur über „path“
route('POST', '/api/upload', async (req, res, q) => {
  const rel = String(q.get('path') || q.get('name') || 'Dokument').replace(/\\/g, '/').split('/').filter((s) => s && s !== '.' && s !== '..');
  const name = rel.pop() || 'Dokument';
  if (ignoredName(name)) { req.resume(); return sendJson(res, { skipped: 'ignored' }); }
  let folderId = q.get('folder') || null;
  if (folderId && !db.prepare('SELECT 1 FROM folders WHERE id = ?').get(folderId)) folderId = null;
  const tmp = path.join(TMP, 'upload-' + crypto.randomBytes(6).toString('hex'));
  try {
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(tmp);
      req.pipe(ws);
      ws.on('finish', resolve); ws.on('error', reject); req.on('error', reject);
    });
    // Duplikat? Dann gar nicht erst Ordner anlegen
    if (getSettings().skipDuplicates) {
      const dup = db.prepare('SELECT id, title FROM documents WHERE hash = ? AND trashed IS NULL').get(await hashFile(tmp));
      if (dup) { fs.rm(tmp, { force: true }, () => {}); return sendJson(res, { skipped: 'duplicate', existing: dup }); }
    }
    if (q.get('structure') === '1' && rel.length) { for (const part of rel) folderId = ensureFolder(folderId, part); emitFoldersSoon(); }
    const r = await addFile(tmp, { folderId, name, mtime: Number(q.get('mtime')) || undefined, source: 'Hochgeladen', move: true });
    sendJson(res, r);
  } catch (e) {
    fs.rm(tmp, { force: true }, () => {});
    fail(res, 500, 'Import fehlgeschlagen: ' + e.message);
  }
});

// Import direkt von der Festplatte (Dateien und ganze Ordner, auf Wunsch mit Ordnerstruktur)
let importJob = null;
route('POST', '/api/import/path', async (req, res) => {
  const b = await readJson(req);
  const paths = (Array.isArray(b.paths) ? b.paths : [b.path]).filter(Boolean).map((p) => path.resolve(expandHome(p)));
  if (!paths.length) return fail(res, 400, 'Kein Pfad angegeben');
  let target = b.folderId || null;
  if (target && !db.prepare('SELECT 1 FROM folders WHERE id = ?').get(target)) target = null;
  const structure = b.structure !== false, recursive = b.recursive !== false, onlyDocs = b.onlyDocs !== false;
  const list = []; // { file, dirs: [Ordnernamen relativ zum Ziel] }
  async function walk(dir, dirs) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b2) => a.name.localeCompare(b2.name, 'de'));
    for (const e of entries) {
      if (ignoredName(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (recursive) await walk(full, structure ? [...dirs, e.name] : dirs); }
      else if (e.isFile()) { if (!onlyDocs || kindOf(extOf(e.name)) !== 'other') list.push({ file: full, dirs }); }
      if (list.length > 200000) return;
    }
  }
  for (const p of paths) {
    let st;
    try { st = await fsp.stat(p); } catch { continue; }
    if (st.isDirectory()) await walk(p, structure ? [path.basename(p)] : []);
    else if (st.isFile()) list.push({ file: p, dirs: [] });
  }
  if (!list.length) return fail(res, 400, 'Keine passenden Dateien gefunden');
  if (importJob && importJob.running) { importJob.items.push(...list.map((x) => ({ ...x, target }))); importJob.total += list.length; }
  else { importJob = { items: list.map((x) => ({ ...x, target })), total: list.length, done: 0, added: 0, skipped: 0, failed: 0, running: true }; runImport(); }
  sendJson(res, { files: list.length });
});
route('GET', '/api/import/status', (req, res) => sendJson(res, importStatus()));
const importStatus = () => importJob ? { total: importJob.total, done: importJob.done, added: importJob.added, skipped: importJob.skipped, failed: importJob.failed, running: importJob.running } : { running: false };
async function runImport() {
  const job = importJob;
  let lastEmit = 0;
  while (job.items.length) {
    const it = job.items.shift();
    try {
      let fid = it.target;
      for (const part of it.dirs) fid = ensureFolder(fid, part);
      if (it.dirs.length) emitFoldersSoon();
      const r = await addFile(it.file, { folderId: fid, source: it.file });
      if (r.skipped) job.skipped++; else job.added++;
    } catch (e) { job.failed++; console.error('[docina] Import', it.file, e.message); }
    job.done++;
    if (Date.now() - lastEmit > 400) { lastEmit = Date.now(); bus.emit('import', importStatus()); }
  }
  job.running = false;
  bus.emit('import', importStatus());
  emitFolders();
}
let foldTimer = null;
function emitFoldersSoon() { if (!foldTimer) foldTimer = setTimeout(() => { foldTimer = null; emitFolders(); }, 800); }

// ---------------------------------------------------------------- Export
// Auswahl, ein Ordner (mit Unterordnern) oder alles → als einzelne Dateien in einen Ordner oder als ZIP-Archiv
route('POST', '/api/export', async (req, res) => {
  const b = await readJson(req);
  let rows = [];
  let base = null; // Ordner, ab dem die Struktur übernommen wird
  if (Array.isArray(b.ids) && b.ids.length) rows = b.ids.map(getDoc).filter(Boolean);
  else if (b.folderId) {
    base = b.folderId;
    const ids = folderChildren(b.folderId);
    rows = db.prepare(`SELECT * FROM documents WHERE trashed IS NULL AND folder_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  } else if (b.all) rows = db.prepare('SELECT * FROM documents WHERE trashed IS NULL').all();
  if (!rows.length) return fail(res, 400, 'Keine Dokumente zum Exportieren');
  const dest = path.resolve(expandHome(b.dir || path.join(HOME, 'Downloads')));
  try { await fsp.mkdir(dest, { recursive: true }); } catch (e) { return fail(res, 400, 'Zielordner nicht beschreibbar: ' + e.message); }
  const basePath = base ? folderPath(base) : [];
  const cut = basePath.length ? basePath.length - 1 : 0; // der exportierte Ordner selbst bleibt als oberste Ebene erhalten
  const used = new Set();
  const entries = [];
  for (const d of rows) {
    const src = docFile(d, !!b.original) || docFile(d, false);
    if (!src || !fs.existsSync(src)) continue;
    const dirs = b.structure !== false && d.folder_id ? folderPath(d.folder_id).slice(cut).map((f) => safeName(f.name)) : [];
    const ext = path.extname(src) || (d.ext ? '.' + d.ext : '');
    let name = [...dirs, safeName(d.title) + ext].join('/');
    for (let i = 2; used.has(name.toLowerCase()); i++) name = [...dirs, `${safeName(d.title)} (${i})${ext}`].join('/');
    used.add(name.toLowerCase());
    entries.push({ name, file: src, mtime: d.doc_date || d.added });
  }
  try {
    if (b.format === 'zip') {
      const zname = safeName(b.zipName || (base ? basePath[basePath.length - 1].name : 'Docina-Export')) + '.zip';
      let target = path.join(dest, zname);
      for (let i = 2; fs.existsSync(target); i++) target = path.join(dest, zname.replace(/\.zip$/, ` (${i}).zip`));
      await writeZip(target, entries);
      return sendJson(res, { ok: true, count: entries.length, path: target });
    }
    let count = 0;
    for (const e of entries) {
      let target = path.join(dest, e.name);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const ext = path.extname(target);
      for (let i = 2; fs.existsSync(target); i++) target = target.slice(0, -ext.length || undefined).replace(/( \(\d+\))?$/, ` (${i})`) + ext;
      await fsp.copyFile(e.file, target);
      try { await fsp.utimes(target, new Date(), new Date(e.mtime)); } catch { /* egal */ }
      count++;
    }
    sendJson(res, { ok: true, count, path: dest });
  } catch (e) { fail(res, 500, 'Export fehlgeschlagen: ' + e.message); }
});
// Zielordner im Dateimanager zeigen
route('POST', '/api/reveal', async (req, res) => {
  const b = await readJson(req);
  const p = path.resolve(expandHome(b.path || HOME));
  const dir = fs.existsSync(p) && fs.statSync(p).isDirectory() ? p : path.dirname(p);
  openPath(dir);
  sendJson(res, { ok: true });
});

// ---------------------------------------------------------------- Dateisystem (Ordner- und Dateiauswahl)
route('GET', '/api/fs', async (req, res, q) => {
  const dir = path.resolve(expandHome(q.get('path') || HOME));
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort((a, b) => a.localeCompare(b, 'de'));
    const files = q.get('files') ? entries.filter((e) => e.isFile() && !ignoredName(e.name)).map((e) => ({ name: e.name, kind: kindOf(extOf(e.name)) })).sort((a, b) => a.name.localeCompare(b.name, 'de')) : undefined;
    const uid = os.userInfo().uid;
    const cands = [HOME, path.join(HOME, 'Dokumente'), path.join(HOME, 'Documents'), path.join(HOME, 'Downloads'), path.join(HOME, 'Schreibtisch'), path.join(HOME, 'Desktop'), path.join(HOME, 'Bilder'),
      // Laufwerke je System: Windows C:\\, D:\\ …, macOS /Volumes, Linux /media und /mnt
      ...(IS_WIN ? 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => l + ':\\') : IS_MAC ? ['/Volumes'] : ['/media/' + os.userInfo().username, '/mnt'])];
    const places = cands.filter((p) => fs.existsSync(p));
    let network = [];
    if (!IS_WIN && !IS_MAC) try { network = fs.readdirSync(`/run/user/${uid}/gvfs`).map((n) => ({ name: n.replace(/^smb-share:server=/, '').replace(/,share=/, ' / '), path: `/run/user/${uid}/gvfs/${n}` })); } catch { /* keine */ }
    sendJson(res, { path: dir, parent: path.dirname(dir) !== dir ? path.dirname(dir) : null, dirs, files, places, network });
  } catch (e) { fail(res, 400, 'Ordner nicht lesbar: ' + e.message); }
});
route('POST', '/api/fs/mkdir', async (req, res) => {
  const b = await readJson(req);
  const p = path.join(path.resolve(expandHome(b.path)), String(b.name || '').replace(/[\/\\]/g, '_'));
  try { await fsp.mkdir(p, { recursive: true }); sendJson(res, { path: p }); } catch (e) { fail(res, 400, e.message); }
});

// ---------------------------------------------------------------- Warteschlange & Wartung
route('GET', '/api/queue', (req, res) => sendJson(res, { ...queueState(), import: importStatus() }));
route('POST', '/api/maintenance/reindex', (req, res) => {
  db.exec("INSERT INTO pages_fts(pages_fts) VALUES ('rebuild')");
  for (const r of db.prepare('SELECT id FROM documents').all()) reindexMeta(r.id);
  sendJson(res, { ok: true });
});
route('POST', '/api/maintenance/retry-errors', (req, res) => {
  const rows = db.prepare("SELECT id FROM documents WHERE status = 'error' AND trashed IS NULL").all();
  rows.forEach((r) => reprocess(r.id));
  sendJson(res, { ok: true, count: rows.length });
});

// ---------------------------------------------------------------- Live-Ereignisse (Server-Sent Events)
const clients = new Set();
route('GET', '/api/events', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  res.write('retry: 2000\n\n');
  clients.add(res);
  req.on('close', () => clients.delete(res));
});
const broadcast = (event, data) => { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); };
bus.on('doc', (d) => broadcast('doc', d));
bus.on('queue', (d) => broadcast('queue', d));
bus.on('import', (d) => broadcast('import', d));
bus.on('folders', (d) => broadcast('folders', d));
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 25000);

// ---------------------------------------------------------------- Eingangsordner (wird regelmäßig geprüft)
let inboxTimer = null;
const seen = new Map();
function startInbox() {
  clearInterval(inboxTimer);
  const s = getSettings();
  if (!s.inbox.enabled || !s.inbox.path) return;
  inboxTimer = setInterval(scanInbox, 15000);
  setTimeout(scanInbox, 2000);
}
let scanning = false;
async function scanInbox() {
  if (scanning) return;
  scanning = true;
  try {
    const s = getSettings();
    const dir = s.inbox.path;
    const done = path.join(dir, 'importiert');
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isFile() || ignoredName(e.name) || kindOf(extOf(e.name)) === 'other') continue;
      const full = path.join(dir, e.name);
      const st = await fsp.stat(full).catch(() => null);
      if (!st) continue;
      // erst übernehmen, wenn die Datei fertig geschrieben ist (Größe unverändert, älter als 10 s)
      const prev = seen.get(full);
      seen.set(full, st.size);
      if (prev !== st.size || Date.now() - st.mtimeMs < 10000) continue;
      let folder = s.inbox.folderId;
      if (folder && !db.prepare('SELECT 1 FROM folders WHERE id = ?').get(folder)) folder = null;
      await addFile(full, { folderId: folder, source: 'Eingangsordner: ' + full });
      await fsp.mkdir(done, { recursive: true });
      let target = path.join(done, e.name);
      for (let i = 2; fs.existsSync(target); i++) target = path.join(done, `${path.basename(e.name, path.extname(e.name))} (${i})${path.extname(e.name)}`);
      await fsp.rename(full, target).catch(() => {});
      seen.delete(full);
    }
  } catch (e) { console.error('[docina] Eingangsordner', e.message); }
  scanning = false;
}

// ---------------------------------------------------------------- Statische Dateien
const VENDOR = {
  '/vendor/pdf.mjs': path.join(NM, 'pdfjs-dist', 'build', 'pdf.min.mjs'),
  '/vendor/pdf.worker.mjs': path.join(NM, 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
};
const FONTS = { outfit: path.join(NM, '@fontsource-variable', 'outfit', 'files'), inter: path.join(NM, '@fontsource-variable', 'inter', 'files') };

function serveStatic(req, res, pathname) {
  if (VENDOR[pathname]) return sendFile(req, res, VENDOR[pathname], { cache: 'max-age=86400' });
  const pm = /^\/vendor\/(cmaps|standard_fonts|wasm)\/([\w.-]+)$/.exec(pathname);
  if (pm) return sendFile(req, res, path.join(NM, 'pdfjs-dist', pm[1], pm[2]), { cache: 'max-age=86400' });
  const fm = /^\/fonts\/(\w+)\/([\w.-]+\.woff2)$/.exec(pathname);
  if (fm && FONTS[fm[1]]) return sendFile(req, res, path.join(FONTS[fm[1]], fm[2]), { cache: 'max-age=31536000, immutable' });
  if (pathname === '/icon.svg') return sendFile(req, res, path.join(ROOT, 'assets', 'docina-icon.svg'), { cache: 'max-age=3600' });
  let p = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) return fail(res, 403, 'Verboten');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return sendFile(req, res, path.join(PUBLIC, 'index.html'));
    sendFile(req, res, file);
  });
}

// ---------------------------------------------------------------- Server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}`);
  const pathname = decodeURIComponent(url.pathname);
  if (pathname.startsWith('/api/')) {
    // nur Aufrufe vom eigenen Rechner und aus der eigenen Oberfläche annehmen
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return fail(res, 403, 'Verboten');
    for (const r of routes) {
      if (r.method !== req.method && !(r.method === 'GET' && req.method === 'HEAD')) continue;
      const m = r.re.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      try { await r.fn(req, res, url.searchParams, params); } catch (e) {
        console.error('[docina]', req.method, pathname, e);
        if (!res.headersSent) fail(res, 500, e.message || 'Serverfehler');
      }
      return;
    }
    return fail(res, 404, 'Unbekannte Anfrage');
  }
  serveStatic(req, res, pathname);
});
server.requestTimeout = 0;
server.listen(PORT, HOST, () => {
  console.log(`[docina] ${new Date().toISOString()} läuft auf http://${HOST}:${PORT}`);
  resumeQueue();
  startInbox();
});
