// Docina – Datenbank (SQLite mit Volltextindex FTS5)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { LIB } from './paths.js';

fs.mkdirSync(LIB, { recursive: true });
export const db = new DatabaseSync(path.join(LIB, 'docina.db'));
db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;`);

db.exec(`
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY, parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL, color TEXT, icon TEXT, created INTEGER, sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  title TEXT NOT NULL, filename TEXT, ext TEXT, kind TEXT, mime TEXT,
  size INTEGER DEFAULT 0, orig_size INTEGER DEFAULT 0, pages INTEGER DEFAULT 0,
  added INTEGER, modified INTEGER, doc_date INTEGER, file_mtime INTEGER,
  status TEXT DEFAULT 'queued', stage TEXT, error TEXT, ocr INTEGER DEFAULT 0,
  favorite INTEGER DEFAULT 0, trashed INTEGER, note TEXT DEFAULT '',
  file TEXT, original TEXT, thumb INTEGER DEFAULT 0, hash TEXT, chars INTEGER DEFAULT 0,
  source TEXT, opened INTEGER, trash_path TEXT
);
CREATE INDEX IF NOT EXISTS documents_folder ON documents(folder_id);
CREATE INDEX IF NOT EXISTS documents_hash ON documents(hash);
CREATE INDEX IF NOT EXISTS documents_added ON documents(added);
CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, color TEXT);
CREATE TABLE IF NOT EXISTS doc_tags (
  doc_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
  tag_id TEXT REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (doc_id, tag_id)
);
CREATE TABLE IF NOT EXISTS pages (id INTEGER PRIMARY KEY, doc_id TEXT, page INTEGER, body TEXT);
CREATE INDEX IF NOT EXISTS pages_doc ON pages(doc_id);
CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(body, content='pages', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS pages_ai AFTER INSERT ON pages BEGIN
  INSERT INTO pages_fts(rowid, body) VALUES (new.id, new.body);
END;
CREATE TRIGGER IF NOT EXISTS pages_ad AFTER DELETE ON pages BEGIN
  INSERT INTO pages_fts(pages_fts, rowid, body) VALUES ('delete', old.id, old.body);
END;
CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(doc_id UNINDEXED, title, meta, tokenize='unicode61 remove_diacritics 2');
`);

export const newId = () => crypto.randomBytes(8).toString('base64url').replace(/[-_]/g, 'x').slice(0, 11);

export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ---------------------------------------------------------------- Einstellungen
export const DEFAULTS = {
  theme: 'aurora', mode: 'dark', animations: true, zoom: 100, panorama: true,
  ocr: true, ocrLangs: ['deu', 'eng'], ocrMode: 'skip', ocrPsm: '6', pdfa: true, rotate: true, deskew: true,
  skipDuplicates: true, keepOriginals: true,
  inbox: { enabled: false, path: '', folderId: null },
  userName: '',
};
export function getSettings() {
  const row = db.prepare('SELECT v FROM kv WHERE k = ?').get('settings');
  let s = {};
  try { s = row ? JSON.parse(row.v) : {}; } catch { /* beschädigt → Standard */ }
  return { ...DEFAULTS, ...s, inbox: { ...DEFAULTS.inbox, ...(s.inbox || {}) } };
}
export function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  if (patch.inbox) s.inbox = { ...getSettings().inbox, ...patch.inbox };
  db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run('settings', JSON.stringify(s));
  return s;
}

// ---------------------------------------------------------------- Ordner
export function allFolders() {
  return db.prepare('SELECT * FROM folders ORDER BY sort, name COLLATE NOCASE').all();
}
export function folderChildren(id) {
  const all = allFolders();
  const out = [id];
  const walk = (pid) => all.filter((f) => f.parent_id === pid).forEach((f) => { out.push(f.id); walk(f.id); });
  walk(id);
  return out;
}
export function folderPath(id) {
  const all = new Map(allFolders().map((f) => [f.id, f]));
  const out = [];
  let cur = all.get(id);
  let guard = 0;
  while (cur && guard++ < 100) { out.unshift({ id: cur.id, name: cur.name, color: cur.color }); cur = all.get(cur.parent_id); }
  return out;
}
// Ordner per Name unterhalb eines Elternordners holen oder anlegen (für Import mit Ordnerstruktur)
export function ensureFolder(parentId, name) {
  const clean = String(name).trim().slice(0, 200) || 'Ordner';
  const row = parentId
    ? db.prepare('SELECT id FROM folders WHERE parent_id = ? AND name = ? COLLATE NOCASE').get(parentId, clean)
    : db.prepare('SELECT id FROM folders WHERE parent_id IS NULL AND name = ? COLLATE NOCASE').get(clean);
  if (row) return row.id;
  const id = newId();
  db.prepare('INSERT INTO folders (id, parent_id, name, color, created, sort) VALUES (?, ?, ?, ?, ?, 0)')
    .run(id, parentId || null, clean, pickColor(clean), Date.now());
  return id;
}
const FOLDER_COLORS = ['violet', 'cyan', 'pink', 'amber', 'emerald', 'blue', 'rose', 'lime', 'orange', 'indigo'];
export function pickColor(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FOLDER_COLORS[h % FOLDER_COLORS.length];
}

// ---------------------------------------------------------------- Schlagworte
export function tagsFor(docId) {
  return db.prepare('SELECT t.* FROM tags t JOIN doc_tags d ON d.tag_id = t.id WHERE d.doc_id = ? ORDER BY t.name COLLATE NOCASE').all(docId);
}
export function ensureTag(name) {
  const clean = String(name).trim().slice(0, 60);
  if (!clean) return null;
  const row = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(clean);
  if (row) return row.id;
  const id = newId();
  db.prepare('INSERT INTO tags (id, name, color) VALUES (?, ?, ?)').run(id, clean, pickColor(clean));
  return id;
}
export function setDocTags(docId, names) {
  db.prepare('DELETE FROM doc_tags WHERE doc_id = ?').run(docId);
  for (const n of names) {
    const tid = ensureTag(n);
    if (tid) db.prepare('INSERT OR IGNORE INTO doc_tags (doc_id, tag_id) VALUES (?, ?)').run(docId, tid);
  }
}

// ---------------------------------------------------------------- Index für Titel, Dateiname, Notiz, Schlagworte, Ordner
export function reindexMeta(docId) {
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId);
  db.prepare('DELETE FROM docs_fts WHERE doc_id = ?').run(docId);
  if (!d) return;
  const tags = tagsFor(docId).map((t) => t.name).join(' ');
  const folders = d.folder_id ? folderPath(d.folder_id).map((f) => f.name).join(' ') : '';
  db.prepare('INSERT INTO docs_fts (doc_id, title, meta) VALUES (?, ?, ?)')
    .run(docId, d.title || '', [d.filename, d.note, tags, folders].filter(Boolean).join(' '));
}

export function setPages(docId, texts) {
  db.prepare('DELETE FROM pages WHERE doc_id = ?').run(docId);
  const ins = db.prepare('INSERT INTO pages (doc_id, page, body) VALUES (?, ?, ?)');
  texts.forEach((t, i) => { if (t && t.trim()) ins.run(docId, i + 1, t); });
}

export function getDoc(id) {
  return db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
}
