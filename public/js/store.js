// Gemeinsamer Zustand der Oberfläche
import { api } from './ui.js';

export const store = {
  settings: null,
  state: null,
  folders: [],
  tags: [],
};

// Schnelle Eingaben in Reihenfolge speichern, damit eine späte Antwort
// keine neuere Farb- oder Zoomwahl rückgängig macht.
let writing = Promise.resolve();
export function saveSettings(patch) {
  const next = writing.then(async () => {
    store.settings = await api('/api/settings', { method: 'PUT', body: patch });
    window.dispatchEvent(new Event('docina:apply-settings'));
    return store.settings;
  });
  writing = next.catch(() => {});
  return next;
}

export function local(key, fallback) {
  try {
    const v = localStorage.getItem('docina.' + key);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
export function setLocal(key, value) {
  try { localStorage.setItem('docina.' + key, JSON.stringify(value)); } catch { /* Speicher nicht verfügbar */ }
}
