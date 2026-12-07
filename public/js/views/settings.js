// Einstellungen: Darstellung, Texterkennung, Import & Eingangsordner, Schlagworte, Daten
import { api, esc, icon, toast, confirmDialog, promptDialog, pickFolder, hydrateIcons, fmtSize, menu } from '../ui.js';
import { store, saveSettings } from '../store.js';
import { pickFolderDialog, pathOf, refreshFolders, COLORS } from '../folders.js';
import { exportDialog } from '../docs.js';

const THEMES = [
  ['aurora', 'Aurora', 'linear-gradient(120deg,#8b5cf6,#22d3ee)'], ['sunset', 'Sonnenuntergang', 'linear-gradient(120deg,#fb7185,#fbbf24)'],
  ['ozean', 'Ozean', 'linear-gradient(120deg,#06b6d4,#34d399)'], ['smaragd', 'Smaragd', 'linear-gradient(120deg,#10b981,#a3e635)'],
  ['mitternacht', 'Mitternacht', 'linear-gradient(120deg,#312e81,#60a5fa)'],
];
const LANGS = { deu: 'Deutsch', eng: 'Englisch', fra: 'Französisch', ita: 'Italienisch', spa: 'Spanisch', nld: 'Niederländisch', pol: 'Polnisch', tur: 'Türkisch' };

export async function render(page) {
  const [state, stats] = await Promise.all([api('/api/state'), api('/api/stats')]);
  store.settings = state.settings;
  const s = state.settings;
  const t = state.tools;
  const folderLabel = (id) => id ? pathOf(id).map((f) => f.name).join(' › ') : 'Ohne Ordner';
  const sw = (key, on) => `<label class="switch"><input type="checkbox" data-s="${key}" ${on ? 'checked' : ''}><span class="sw"></span></label>`;
  const tool = (ok, name) => ok ? `<span class="tool-ok">${icon('check')} ${name}</span>` : `<span class="tool-bad">${icon('x')} ${name} fehlt</span>`;

  page.innerHTML = `
    <div class="page-head" style="--c1:#a78bfa;--c2:#22d3ee"><div><h1><span class="hicon">${icon('settings')}</span><span>Einstellungen</span></h1><div class="sub">Docina an deine Wünsche anpassen</div></div></div>
    <div class="settings-grid stagger">
      <div class="card">
        <h3>${icon('palette')} Darstellung</h3>
        <div class="theme-grid">${THEMES.map(([k, l, g]) => `<button class="theme-opt ${s.theme === k ? 'on' : ''}" data-theme="${k}"><div class="sw3" style="background:${g}"></div>${l}</button>`).join('')}</div>
        <div class="setting-row"><div><div class="t">Helligkeit</div><div class="d">Dunkel, hell oder wie das System</div></div>
          <div class="tabs" data-mode>${[['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'System']].map(([k, l]) => `<button class="${s.mode === k ? 'active' : ''}" data-v="${k}">${l}</button>`).join('')}</div></div>
        <div class="setting-row"><div><div class="t">Animationen</div><div class="d">Bewegter Hintergrund, eingeblendete Kacheln und Diagramme</div></div>${sw('animations', s.animations !== false)}</div>
        <div class="setting-row"><div><div class="t">Dein Name</div><div class="d">Für die Begrüßung auf der Übersicht</div></div><input class="input" style="width:200px" data-name value="${esc(s.userName || '')}" placeholder="z. B. Alex"></div>
      </div>

      <div class="card">
        <h3>${icon('scan')} Texterkennung (OCR)</h3>
        <div class="row" style="flex-wrap:wrap;gap:6px;margin-bottom:6px">${tool(t.ocrmypdf, 'OCRmyPDF')}${tool(t.tesseract, 'Tesseract')}${tool(t.soffice, 'LibreOffice')}${tool(t.pdftotext, 'Poppler')}</div>
        <div class="setting-row"><div><div class="t">Texterkennung beim Import</div><div class="d">Gescannte Seiten und Bilder werden gelesen und durchsuchbar gemacht</div></div>${sw('ocr', s.ocr)}</div>
        <div class="setting-row"><div><div class="t">Sprachen</div><div class="d">Sprachen, in denen deine Dokumente geschrieben sind</div></div>
          <div class="row" style="flex-wrap:wrap;justify-content:flex-end">${t.langs.map((l) => `<label class="check"><input type="checkbox" data-lang="${l}" ${s.ocrLangs.includes(l) ? 'checked' : ''}> ${LANGS[l] || l}</label>`).join('')}</div></div>
        <div class="setting-row"><div><div class="t">Vorgehen bei PDFs</div><div class="d">Was mit PDFs passiert, die schon Text enthalten</div></div>
          <select data-ocrmode><option value="skip" ${s.ocrMode === 'skip' ? 'selected' : ''}>Nur Seiten ohne Text erkennen</option><option value="redo" ${s.ocrMode === 'redo' ? 'selected' : ''}>Vorhandene Erkennung erneuern</option><option value="force" ${s.ocrMode === 'force' ? 'selected' : ''}>Alles neu erkennen (langsam)</option></select></div>
        <div class="setting-row"><div><div class="t">Seitenaufteilung</div><div class="d">„Textblock“ findet auch Zahlen in Spalten und Tabellen zuverlässig</div></div>
          <select data-psm><option value="6" ${s.ocrPsm !== 'auto' ? 'selected' : ''}>Einheitlicher Textblock (empfohlen)</option><option value="auto" ${s.ocrPsm === 'auto' ? 'selected' : ''}>Automatisch (Tesseract-Standard)</option></select></div>
        <div class="setting-row"><div><div class="t">Als PDF/A speichern</div><div class="d">Archivtaugliches Format nach ISO-Norm – empfohlen</div></div>${sw('pdfa', s.pdfa)}</div>
        <div class="setting-row"><div><div class="t">Seiten automatisch drehen</div><div class="d">Auf dem Kopf stehende oder quer gescannte Seiten richtig ausrichten</div></div>${sw('rotate', s.rotate)}</div>
        <div class="setting-row"><div><div class="t">Schräge Scans begradigen</div><div class="d">Leicht verdrehte Seiten gerade rücken</div></div>${sw('deskew', s.deskew)}</div>
      </div>

      <div class="card">
        <h3>${icon('upload')} Import</h3>
        <div class="setting-row"><div><div class="t">Doppelte Dokumente überspringen</div><div class="d">Bereits vorhandene Dateien (gleicher Inhalt) nicht noch einmal aufnehmen</div></div>${sw('skipDuplicates', s.skipDuplicates)}</div>
        <div class="setting-row"><div><div class="t">Originale aufbewahren</div><div class="d">Neben dem durchsuchbaren PDF auch die unveränderte Originaldatei behalten</div></div>${sw('keepOriginals', s.keepOriginals)}</div>
        <h3 style="margin-top:18px">${icon('inbox')} Eingangsordner</h3>
        <p class="muted" style="margin:-6px 0 8px;font-size:13px">Alles, was in diesem Ordner landet (z. B. vom Scanner), übernimmt Docina automatisch. Übernommene Dateien werden in den Unterordner „importiert“ verschoben.</p>
        <div class="setting-row"><div><div class="t">Eingangsordner überwachen</div></div>${sw('inbox.enabled', s.inbox.enabled)}</div>
        <div class="setting-row"><div><div class="t">Ordner auf dem Rechner</div><div class="d" data-inpath>${esc(s.inbox.path || 'Noch nicht gewählt')}</div></div><button class="btn small" data-a="inpath">${icon('folder-open')} Wählen</button></div>
        <div class="setting-row"><div><div class="t">Ablegen in Docina</div><div class="d" data-infolder>${esc(folderLabel(s.inbox.folderId))}</div></div><button class="btn small" data-a="infolder">${icon('folder')} Wählen</button></div>
      </div>

      <div class="card">
        <h3>${icon('tag')} Schlagworte</h3>
        <div class="tag-admin" data-tags></div>
        <button class="btn small" data-a="newtag" style="margin-top:10px">${icon('plus')} Neues Schlagwort</button>
      </div>

      <div class="card">
        <h3>${icon('database')} Daten & Sicherung</h3>
        <dl class="props" style="display:grid;grid-template-columns:auto 1fr;gap:8px 14px;font-size:13.5px;margin:0">
          <dt class="muted">Speicherort</dt><dd style="margin:0;word-break:break-all">${esc(state.lib || '')}</dd>
          <dt class="muted">Belegt</dt><dd style="margin:0">${fmtSize(stats.bytes)}</dd>
          <dt class="muted">Dokumente</dt><dd style="margin:0">${stats.docs.toLocaleString('de-DE')} (${stats.pages.toLocaleString('de-DE')} Seiten)</dd>
          <dt class="muted">Im Papierkorb</dt><dd style="margin:0">${stats.trash}</dd>
        </dl>
        <div class="row" style="flex-wrap:wrap;margin-top:16px">
          <button class="btn" data-a="exportall">${icon('download')} Gesamte Ablage exportieren</button>
          <button class="btn" data-a="reveal">${icon('folder-open')} Speicherort öffnen</button>
          <button class="btn" data-a="reindex">${icon('refresh')} Suchindex neu aufbauen</button>
          ${stats.errors ? `<button class="btn" data-a="retry">${icon('scan')} ${stats.errors} fehlerhafte erneut verarbeiten</button>` : ''}
        </div>
      </div>

      <div class="card">
        <h3>${icon('keyboard')} Tastenkürzel</h3>
        <div class="setting-row"><span>Suchen</span><span><kbd>Strg K</kbd> oder <kbd>/</kbd></span></div>
        <div class="setting-row"><span>Importieren</span><kbd>Strg I</kbd></div>
        <div class="setting-row"><span>Alle auswählen / Mehrfachauswahl</span><span><kbd>Strg A</kbd> · <kbd>Strg</kbd>/<kbd>Umschalt</kbd> + Klick</span></div>
        <div class="setting-row"><span>Umbenennen · Löschen</span><span><kbd>F2</kbd> · <kbd>Entf</kbd></span></div>
        <div class="setting-row"><span>Im Dokument: nächster / vorheriger Treffer</span><span><kbd>Enter</kbd> / <kbd>Umschalt Enter</kbd> · <kbd>F3</kbd></span></div>
        <div class="setting-row"><span>Im Dokument: Zoom · Breite · Blättern</span><span><kbd>+</kbd> <kbd>−</kbd> · <kbd>0</kbd> · <kbd>Alt ←/→</kbd></span></div>
        <div class="setting-row"><span>Seitenleiste · Vollbild</span><span><kbd>Strg B</kbd> · <kbd>F11</kbd></span></div>
      </div>
    </div>`;
  hydrateIcons(page);

  const save = async (patch, msg = 'Gespeichert') => {
    try { store.settings = await saveSettings(patch); toast(msg); window.dispatchEvent(new Event('docina:apply-settings')); } catch (e) { toast(e.message, 'error'); }
  };
  page.querySelectorAll('[data-s]').forEach((i) => i.addEventListener('change', () => {
    const k = i.dataset.s;
    if (k.startsWith('inbox.')) {
      if (i.checked && !store.settings.inbox.path) { i.checked = false; return toast('Bitte zuerst einen Ordner auf dem Rechner wählen', 'error'); }
      save({ inbox: { enabled: i.checked } }, i.checked ? 'Eingangsordner wird überwacht' : 'Eingangsordner ausgeschaltet');
    } else save({ [k]: i.checked });
  }));
  page.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => {
    page.querySelectorAll('[data-theme]').forEach((x) => x.classList.toggle('on', x === b));
    save({ theme: b.dataset.theme }, 'Farbwelt geändert');
  }));
  page.querySelector('[data-mode]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    page.querySelectorAll('[data-mode] button').forEach((x) => x.classList.toggle('active', x === b));
    save({ mode: b.dataset.v }, 'Helligkeit geändert');
  });
  page.querySelector('[data-name]').addEventListener('change', (e) => save({ userName: e.target.value.trim() }));
  page.querySelectorAll('[data-lang]').forEach((c) => c.addEventListener('change', () => {
    const langs = [...page.querySelectorAll('[data-lang]:checked')].map((x) => x.dataset.lang);
    if (!langs.length) { c.checked = true; return toast('Mindestens eine Sprache wird gebraucht', 'error'); }
    save({ ocrLangs: langs }, 'Sprachen gespeichert');
  }));
  page.querySelector('[data-ocrmode]').addEventListener('change', (e) => save({ ocrMode: e.target.value }));
  page.querySelector('[data-psm]').addEventListener('change', (e) => save({ ocrPsm: e.target.value }));

  page.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    if (a === 'inpath') {
      const p = await pickFolder(store.settings.inbox.path || '', { title: 'Eingangsordner wählen', sub: 'Neue Dateien in diesem Ordner werden automatisch übernommen.' });
      if (p) { await save({ inbox: { path: p } }, 'Eingangsordner gespeichert'); page.querySelector('[data-inpath]').textContent = store.settings.inbox.path; }
    } else if (a === 'infolder') {
      const d = await pickFolderDialog({ title: 'Eingangsordner: ablegen in …', current: store.settings.inbox.folderId, ok: 'Als Ziel nehmen' });
      if (d !== undefined) { await save({ inbox: { folderId: d } }); page.querySelector('[data-infolder]').textContent = folderLabel(d); }
    } else if (a === 'exportall') exportDialog({ all: true, label: `Alle ${stats.docs} Dokumente` });
    else if (a === 'reveal') api('/api/reveal', { method: 'POST', body: { path: state.lib } });
    else if (a === 'reindex') { await api('/api/maintenance/reindex', { method: 'POST' }); toast('Suchindex neu aufgebaut'); }
    else if (a === 'retry') { const r = await api('/api/maintenance/retry-errors', { method: 'POST' }); toast(`${r.count} Dokumente werden erneut verarbeitet`); }
    else if (a === 'newtag') {
      const n = await promptDialog('Neues Schlagwort', { label: 'Name', ok: 'Anlegen' });
      if (n) await createTag(n);
    }
  });

  async function createTag(n) {
    try { await api('/api/tags', { method: 'POST', body: { name: n } }); await refreshFolders(); drawTags(); toast(`Schlagwort „${n}“ angelegt`); } catch (er) { toast(er.message, 'error'); }
  }
  function drawTags() {
    const box = page.querySelector('[data-tags]');
    box.innerHTML = store.tags.length ? store.tags.map((tg) => `<div class="ta-row" data-id="${tg.id}"><span class="tagpill" data-c="${esc(tg.color)}">${esc(tg.name)}<span class="n">${tg.count}</span></span><span class="spacer"></span>
      <button class="icon-btn sm" data-t="color" title="Farbe">${icon('palette')}</button><button class="icon-btn sm" data-t="rename" title="Umbenennen">${icon('edit')}</button><button class="icon-btn sm" data-t="del" title="Löschen">${icon('trash')}</button></div>`).join('')
      : '<div class="muted" style="font-size:13px">Noch keine Schlagworte. Du vergibst sie in der Dokumentansicht oder über die Auswahl.</div>';
    hydrateIcons(box);
  }
  page.querySelector('[data-tags]').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    const tg = store.tags.find((x) => x.id === b.closest('[data-id]').dataset.id);
    try {
      if (b.dataset.t === 'rename') {
        const n = await promptDialog('Schlagwort umbenennen', { label: 'Name', value: tg.name });
        if (n && n !== tg.name) await api('/api/tags/' + tg.id, { method: 'PUT', body: { name: n } });
      } else if (b.dataset.t === 'del') {
        if (await confirmDialog(`Schlagwort „${tg.name}“ löschen?`, 'Die Dokumente bleiben erhalten, nur das Schlagwort wird entfernt.', { ok: 'Löschen', danger: true })) await api('/api/tags/' + tg.id, { method: 'DELETE' });
      } else if (b.dataset.t === 'color') {
        const r = b.getBoundingClientRect();
        return menu(r.left - 120, r.bottom + 4, COLORS.map((c) => ({ label: c[0].toUpperCase() + c.slice(1), icon: 'palette', action: async () => { await api('/api/tags/' + tg.id, { method: 'PUT', body: { color: c } }); await refreshFolders(); drawTags(); } })));
      }
      await refreshFolders(); drawTags();
    } catch (er) { toast(er.message, 'error'); }
  });
  drawTags();
}
