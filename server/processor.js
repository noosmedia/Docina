// Docina – Verarbeitung: Import, Texterkennung (OCRmyPDF/Tesseract), Textauszug, Vorschaubilder
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';
import { db, newId, getSettings, getDoc, setPages, reindexMeta } from './db.js';
import { FILES, ORIGINALS, THUMBS, TMP, CACHE } from './paths.js';

export const bus = new EventEmitter();
bus.setMaxListeners(100);

// ---------------------------------------------------------------- Dateiarten
const KIND = {
  pdf: 'pdf',
  jpg: 'image', jpeg: 'image', png: 'image', tif: 'image', tiff: 'image', bmp: 'image', gif: 'image', webp: 'image', jfif: 'image',
  doc: 'office', docx: 'office', odt: 'office', rtf: 'office', xls: 'office', xlsx: 'office', ods: 'office',
  ppt: 'office', pptx: 'office', odp: 'office', pages: 'office',
  txt: 'text', md: 'text', csv: 'text', log: 'text', json: 'text', xml: 'text', html: 'text', htm: 'text', ini: 'text', eml: 'text',
};
const MIME = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  xml: 'application/xml', html: 'text/html', htm: 'text/html', log: 'text/plain', ini: 'text/plain', eml: 'message/rfc822',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf', xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odp: 'application/vnd.oasis.opendocument.presentation',
};
export const extOf = (name) => (path.extname(name).slice(1) || '').toLowerCase();
export const kindOf = (ext) => KIND[ext] || 'other';
export const mimeOf = (ext) => MIME[ext] || 'application/octet-stream';
// Dateien, die beim Ordner-Import übergangen werden (Systemdateien)
export function ignoredName(name) {
  return name.startsWith('.') || /^(thumbs\.db|desktop\.ini|\.ds_store)$/i.test(name) || name.endsWith('~');
}

// ---------------------------------------------------------------- Werkzeuge
// Programm im Suchpfad finden (Windows, macOS, Linux; ohne Shell)
const IS_WIN = process.platform === 'win32';
function which(cmd) {
  const exts = IS_WIN ? ['', ...(process.env.PATHEXT || '.EXE;.CMD;.BAT').toLowerCase().split(';')] : [''];
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  for (const dir of (process.env[key] || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const f = path.join(dir, cmd + ext);
      try { if (fs.statSync(f).isFile()) { if (!IS_WIN) fs.accessSync(f, fs.constants.X_OK); return f; } } catch { /* weiter */ }
    }
  }
  return null;
}
const firstFile = (list) => list.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
// mitgelieferte Werkzeuge (Windows-, macOS- und AppImage-Fassung): eigenes Python mit OCRmyPDF
const PY = process.env.DOCINA_PYTHON && fs.existsSync(process.env.DOCINA_PYTHON) ? process.env.DOCINA_PYTHON : null;
const PF = process.env.ProgramFiles || 'C:\\Program Files', PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
export const tools = {
  ocrmypdf: PY || which('ocrmypdf'),
  ocrmypdfPre: PY ? ['-m', 'ocrmypdf'] : [], // Aufruf als „python -m ocrmypdf“
  tesseract: which('tesseract'),
  soffice: which('soffice') || which('libreoffice') || firstFile(IS_WIN
    ? [path.join(PF, 'LibreOffice', 'program', 'soffice.exe'), path.join(PF86, 'LibreOffice', 'program', 'soffice.exe')]
    : process.platform === 'darwin' ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice'] : []),
  pdftotext: which('pdftotext'), pdftoppm: which('pdftoppm'), pdfinfo: which('pdfinfo'),
  python3: PY || which('python3') || (IS_WIN ? which('python') : null),
  langs: [],
};
try {
  if (tools.tesseract) {
    tools.langs = execFileSync(tools.tesseract, ['--list-langs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      .split('\n').slice(1).map((s) => s.trim()).filter((s) => s && s !== 'osd');
  }
} catch { /* keine Sprachen */ }

function run(cmd, args, { timeout = 30 * 60 * 1000, cwd } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [], err = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err.push(d); if (err.length > 400) err.splice(0, 200); });
    const t = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out: '', err: e.message }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }); });
  });
}

export async function hashFile(file) {
  const h = crypto.createHash('sha256');
  await new Promise((res, rej) => fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', res).on('error', rej));
  return h.digest('hex');
}

const cleanTitle = (name) => path.basename(name, path.extname(name)).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || name;

// ---------------------------------------------------------------- Aufnahme einer Datei
// src: Pfad der Quelldatei; move: Quelle verschieben statt kopieren (z. B. hochgeladene Zwischendatei)
export async function addFile(src, { folderId = null, name, mtime, source = '', move = false } = {}) {
  const st = await fsp.stat(src);
  const filename = name || path.basename(src);
  const ext = extOf(filename);
  const kind = kindOf(ext);
  const hash = await hashFile(src);
  const s = getSettings();
  if (s.skipDuplicates) {
    const dup = db.prepare('SELECT id, title, trashed FROM documents WHERE hash = ? AND trashed IS NULL').get(hash);
    if (dup) {
      if (move) await fsp.rm(src, { force: true });
      return { skipped: 'duplicate', existing: dup };
    }
  }
  const id = newId();
  const orig = `${id}-original${ext ? '.' + ext : ''}`;
  const dest = path.join(ORIGINALS, orig);
  if (move) {
    try { await fsp.rename(src, dest); } catch { await fsp.copyFile(src, dest); await fsp.rm(src, { force: true }); }
  } else await fsp.copyFile(src, dest);
  const now = Date.now();
  const fm = mtime || st.mtimeMs;
  db.prepare(`INSERT INTO documents (id, folder_id, title, filename, ext, kind, mime, size, orig_size, added, modified, file_mtime, doc_date,
      status, stage, original, hash, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'Wartet auf Verarbeitung', ?, ?, ?)`)
    .run(id, folderId || null, cleanTitle(filename), filename, ext, kind, mimeOf(ext), st.size, st.size, now, now, Math.round(fm), Math.round(fm), orig, hash, source);
  reindexMeta(id);
  enqueue(id);
  bus.emit('doc', { id, type: 'added' });
  return { id };
}

// ---------------------------------------------------------------- Warteschlange
const queue = [];
const running = new Map(); // id → Stufe
const WORKERS = Math.max(1, Math.min(2, Math.floor(os.cpus().length / 2)));
let stats = { done: 0, failed: 0 };

const forceOcr = new Set(); // Dokumente, die vollständig neu erkannt werden sollen
export function reprocess(id, { force = false } = {}) {
  if (force) forceOcr.add(id);
  db.prepare("UPDATE documents SET status = 'queued', stage = 'Wartet auf Verarbeitung', error = NULL WHERE id = ?").run(id);
  bus.emit('doc', { id, type: 'update' });
  enqueue(id);
}
export function enqueue(id) {
  if (!queue.includes(id) && !running.has(id)) queue.push(id);
  emitQueue();
  pump();
}
export function queueState() {
  const items = [...running.keys()].map((id) => { const d = getDoc(id); return d && { id, title: d.title, stage: d.stage }; }).filter(Boolean);
  return { running: items, waiting: queue.length, total: queue.length + running.size, done: stats.done, failed: stats.failed };
}
let qTimer = null;
function emitQueue() {
  if (qTimer) return;
  qTimer = setTimeout(() => { qTimer = null; bus.emit('queue', queueState()); }, 150);
}
function pump() {
  while (running.size < WORKERS && queue.length) {
    const id = queue.shift();
    running.set(id, true);
    processDoc(id).catch((e) => console.error('[docina] Verarbeitung', id, e)).finally(() => {
      running.delete(id);
      if (!queue.length && !running.size) stats = { done: 0, failed: 0 };
      emitQueue();
      pump();
    });
  }
}

function setStage(id, stage, extra = {}) {
  const sets = ['stage = ?', 'modified = ?'];
  const vals = [stage, Date.now()];
  for (const [k, v] of Object.entries(extra)) { sets.push(`${k} = ?`); vals.push(v); }
  db.prepare(`UPDATE documents SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  bus.emit('doc', { id, type: 'update' });
  emitQueue();
}

// ---------------------------------------------------------------- Verarbeitung eines Dokuments
async function processDoc(id) {
  const d = getDoc(id);
  if (!d || d.trashed) return;
  const s = getSettings();
  const src = path.join(ORIGINALS, d.original);
  if (!fs.existsSync(src)) { setStage(id, 'Datei fehlt', { status: 'error', error: 'Die Originaldatei wurde nicht gefunden.' }); stats.failed++; return; }
  setStage(id, 'Wird vorbereitet', { status: 'processing', error: null });
  const work = path.join(TMP, id);
  await fsp.mkdir(work, { recursive: true });
  let warning = null;
  try {
    let pdfIn = null; // Eingabe für die Texterkennung
    if (d.kind === 'pdf') pdfIn = src;
    else if (d.kind === 'office') {
      setStage(id, 'Wird in PDF umgewandelt');
      pdfIn = await officeToPdf(src, work);
      if (!pdfIn) throw new Error('Das Office-Dokument konnte nicht in PDF umgewandelt werden (LibreOffice).');
    } else if (d.kind === 'image') {
      if (s.ocr && tools.ocrmypdf) {
        pdfIn = ['jpg', 'jpeg', 'jfif', 'png', 'tif', 'tiff'].includes(d.ext) ? src : await imageToPng(src, work);
      }
    }

    if (d.kind === 'text') {
      setStage(id, 'Text wird gelesen');
      const text = await readText(src, d.ext);
      setPages(id, [text]);
      finish(id, { file: d.original, pages: 1, chars: text.length, ocr: 0, docDate: detectDate(text), size: d.orig_size });
      stats.done++;
      return;
    }

    if (pdfIn) {
      const out = path.join(FILES, `${id}.pdf`);
      let usedOcr = 0;
      if (s.ocr && tools.ocrmypdf) {
        setStage(id, d.kind === 'image' ? 'Texterkennung läuft' : 'Texterkennung läuft (Seiten ohne Text)');
        const force = forceOcr.delete(id);
        const r = await ocr(pdfIn, out, force ? { ...s, ocrMode: 'force' } : s, d.kind === 'image');
        if (r.ok) usedOcr = 1;
        else {
          warning = r.message;
          if (d.kind === 'image') throw new Error(r.message);
          await fsp.copyFile(pdfIn, out);
        }
      } else {
        if (!tools.ocrmypdf && s.ocr) warning = 'OCRmyPDF ist nicht installiert – Texterkennung übersprungen.';
        await fsp.copyFile(pdfIn, out);
      }
      setStage(id, 'Text wird für die Suche gelesen');
      const texts = await pdfTexts(out);
      setPages(id, texts);
      const all = texts.join('\n');
      setStage(id, 'Vorschau wird erstellt');
      const thumb = await pdfThumb(out, id);
      const pages = (await pdfPages(out)) || texts.length;
      const size = (await fsp.stat(out)).size;
      // Originale nicht aufbewahren → bei PDFs reicht die durchsuchbare Fassung
      if (!s.keepOriginals && d.kind === 'pdf' && usedOcr) { await fsp.rm(src, { force: true }); db.prepare('UPDATE documents SET original = NULL WHERE id = ?').run(id); }
      finish(id, { file: `${id}.pdf`, pages, chars: all.replace(/\s/g, '').length, ocr: usedOcr, docDate: detectDate(all), thumb, size, warning });
      stats.done++;
      return;
    }

    if (d.kind === 'image') {
      // ohne Texterkennung: Bild selbst anzeigen
      setStage(id, 'Vorschau wird erstellt');
      const thumb = await imageThumb(src, id);
      finish(id, { file: d.original, pages: 1, chars: 0, ocr: 0, thumb, size: d.orig_size, warning: s.ocr ? 'OCRmyPDF ist nicht installiert.' : null });
      stats.done++;
      return;
    }

    // sonstige Dateien: nur ablegen
    finish(id, { file: d.original, pages: 0, chars: 0, ocr: 0, size: d.orig_size });
    stats.done++;
  } catch (e) {
    setStage(id, 'Fehler', { status: 'error', error: String(e.message || e).slice(0, 800) });
    stats.failed++;
  } finally {
    fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

function finish(id, { file, pages, chars, ocr, docDate, thumb = 0, size = 0, warning = null }) {
  const d = getDoc(id);
  // erkanntes Dokumentdatum nur übernehmen, wenn der Nutzer es nicht selbst gesetzt hat
  const keepDate = d.doc_date && d.doc_date !== d.file_mtime;
  db.prepare(`UPDATE documents SET status = 'done', stage = NULL, error = ?, file = ?, pages = ?, chars = ?, ocr = ?, thumb = ?, size = ?,
      doc_date = ?, modified = ? WHERE id = ?`)
    .run(warning, file, pages, chars, ocr, thumb ? 1 : 0, size, keepDate ? d.doc_date : (docDate || d.doc_date), Date.now(), id);
  reindexMeta(id);
  bus.emit('doc', { id, type: 'done' });
}

// ---------------------------------------------------------------- Texterkennung
async function ocr(input, output, s, isImage) {
  const langs = (s.ocrLangs || []).filter((l) => tools.langs.includes(l));
  const args = ['-l', (langs.length ? langs : tools.langs.slice(0, 1)).join('+') || 'eng',
    '--output-type', s.pdfa ? 'pdfa' : 'pdf', '--jobs', String(Math.max(1, Math.ceil(os.cpus().length / WORKERS))), '--optimize', '1'];
  const mode = isImage ? 'force' : s.ocrMode;
  if (mode === 'skip') args.push('--skip-text');
  else if (mode === 'redo') args.push('--redo-ocr');
  else args.push('--force-ocr');
  if (s.rotate) args.push('--rotate-pages', '--rotate-pages-threshold', '5');
  if (s.deskew && mode !== 'redo') args.push('--deskew');
  if (s.ocrPsm && s.ocrPsm !== 'auto') args.push('--tesseract-pagesegmode', String(s.ocrPsm));
  if (isImage) args.push('--image-dpi', '300');
  args.push(input, output);
  let r = await run(tools.ocrmypdf, [...tools.ocrmypdfPre, ...args]);
  // PDF/A gescheitert → normales PDF versuchen
  if (r.code !== 0 && !(r.code === 10 && fs.existsSync(output)) && s.pdfa) {
    const i = args.indexOf('pdfa'); args[i] = 'pdf';
    r = await run(tools.ocrmypdf, [...tools.ocrmypdfPre, ...args]);
  }
  if (r.code === 0 || (r.code === 10 && fs.existsSync(output))) return { ok: true };
  const msg = r.code === 8 ? 'Das PDF ist verschlüsselt oder passwortgeschützt – Texterkennung nicht möglich.'
    : r.code === 2 ? 'Die Datei ist kein gültiges PDF/Bild.'
      : 'Texterkennung fehlgeschlagen: ' + (r.err.split('\n').filter((l) => l.trim()).slice(-2).join(' ') || `Fehlercode ${r.code}`);
  return { ok: false, message: msg.slice(0, 600) };
}

async function officeToPdf(src, work) {
  if (!tools.soffice) return null;
  const profile = pathToFileURL(path.join(CACHE, 'lo-profile')).href;
  const r = await run(tools.soffice, [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', work, src], { timeout: 5 * 60 * 1000 });
  const out = path.join(work, path.basename(src, path.extname(src)) + '.pdf');
  return r.code === 0 && fs.existsSync(out) ? out : null;
}

async function imageToPng(src, work) {
  const out = path.join(work, 'bild.png');
  const code = 'import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]); im.seek(0)\nim=im.convert("RGB") if im.mode not in ("RGB","L") else im\nim.save(sys.argv[2], dpi=(300,300))';
  const r = await run(tools.python3 || 'python3', ['-c', code, src, out]);
  if (r.code !== 0) throw new Error('Das Bild konnte nicht gelesen werden.');
  return out;
}

async function imageThumb(src, id) {
  const out = path.join(THUMBS, `${id}.jpg`);
  const code = 'import sys\nfrom PIL import Image, ImageOps\nim=Image.open(sys.argv[1]); im.seek(0)\nim=ImageOps.exif_transpose(im).convert("RGB")\nim.thumbnail((480,680))\nim.save(sys.argv[2], quality=82)';
  const r = await run(tools.python3 || 'python3', ['-c', code, src, out]);
  return r.code === 0;
}

// ---------------------------------------------------------------- PDF-Hilfen
export async function pdfTexts(file) {
  if (!tools.pdftotext) return [];
  const r = await run(tools.pdftotext, ['-enc', 'UTF-8', '-layout', file, '-']);
  if (r.code !== 0) return [];
  const parts = r.out.split('\f');
  if (parts.length > 1 && !parts[parts.length - 1].trim()) parts.pop();
  return parts.map((p) => p.replace(/[ \t]{3,}/g, '   ').replace(/\n{3,}/g, '\n\n'));
}
async function pdfPages(file) {
  if (!tools.pdfinfo) return 0;
  const r = await run(tools.pdfinfo, [file]);
  const m = /Pages:\s+(\d+)/.exec(r.out);
  return m ? +m[1] : 0;
}
async function pdfThumb(file, id) {
  if (!tools.pdftoppm) return false;
  const base = path.join(THUMBS, id);
  const r = await run(tools.pdftoppm, ['-jpeg', '-jpegopt', 'quality=82', '-f', '1', '-l', '1', '-scale-to', '520', '-singlefile', file, base], { timeout: 120000 });
  return r.code === 0 && fs.existsSync(base + '.jpg');
}

async function readText(file, ext) {
  const buf = await fsp.readFile(file);
  let t = buf.toString('utf8');
  if (t.includes('�')) t = buf.toString('latin1');
  if (ext === 'html' || ext === 'htm') {
    t = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ');
  }
  return t.slice(0, 5_000_000);
}

// ---------------------------------------------------------------- Dokumentdatum erkennen
const MONTHS = { januar: 1, jan: 1, februar: 2, feb: 2, märz: 3, maerz: 3, mär: 3, mrz: 3, april: 4, apr: 4, mai: 5, juni: 6, jun: 6, juli: 7, jul: 7,
  august: 8, aug: 8, september: 9, sep: 9, sept: 9, oktober: 10, okt: 10, november: 11, nov: 11, dezember: 12, dez: 12 };
export function detectDate(text) {
  if (!text) return null;
  const head = text.slice(0, 6000);
  const maxYear = new Date().getFullYear() + 1;
  const ok = (y, m, d) => y >= 1950 && y <= maxYear && m >= 1 && m <= 12 && d >= 1 && d <= 31;
  let m = /\b(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})\b/.exec(head);
  const cands = [];
  const re1 = /\b(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})\b/g;
  while ((m = re1.exec(head))) { const [d, mo, y] = [+m[1], +m[2], +m[3]]; if (ok(y, mo, d)) cands.push({ i: m.index, t: new Date(y, mo - 1, d, 12).getTime() }); }
  const re2 = /\b(\d{1,2})\.\s*([A-Za-zäÄ]{3,9})\.?\s+(\d{4})\b/g;
  while ((m = re2.exec(head))) { const mo = MONTHS[m[2].toLowerCase()]; const [d, y] = [+m[1], +m[3]]; if (mo && ok(y, mo, d)) cands.push({ i: m.index, t: new Date(y, mo - 1, d, 12).getTime() }); }
  const re3 = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  while ((m = re3.exec(head))) { const [y, mo, d] = [+m[1], +m[2], +m[3]]; if (ok(y, mo, d)) cands.push({ i: m.index, t: new Date(y, mo - 1, d, 12).getTime() }); }
  if (!cands.length) return null;
  cands.sort((a, b) => a.i - b.i);
  return cands[0].t;
}

// ---------------------------------------------------------------- Start: unterbrochene Arbeiten fortsetzen
export function resumeQueue() {
  db.prepare("UPDATE documents SET status = 'queued', stage = 'Wartet auf Verarbeitung' WHERE status = 'processing'").run();
  for (const r of db.prepare("SELECT id FROM documents WHERE status = 'queued' AND trashed IS NULL ORDER BY added").all()) enqueue(r.id);
}
