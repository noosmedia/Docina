// Docina – Speicherorte
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const HOME = os.homedir();
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PORT = Number(process.env.DOCINA_PORT || 7790);
// Bibliothek: Datenbank, durchsuchbare PDFs, Originale, Vorschaubilder
export const LIB = process.env.DOCINA_LIB || path.join(HOME, '.local', 'share', 'docina');
export const FILES = path.join(LIB, 'files');
export const ORIGINALS = path.join(LIB, 'originals');
export const THUMBS = path.join(LIB, 'thumbs');
export const CACHE = process.env.DOCINA_CACHE || path.join(HOME, '.cache', 'docina');
export const TMP = path.join(CACHE, 'tmp');
export const EXPORTS = path.join(CACHE, 'exports');
for (const d of [LIB, FILES, ORIGINALS, THUMBS, CACHE, TMP, EXPORTS]) fs.mkdirSync(d, { recursive: true });
