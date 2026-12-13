// Docina als Electron-Programm (Windows-Setup, macOS-.dmg und Linux-AppImage).
// Startet den Docina-Server mit dem in Electron eingebauten Node und öffnet das Programmfenster.
// Gegenstück zu bin/docina-app.py (GTK/WebKit), gleiches Verhalten: Größe/Position merken,
// Ansichtsgröße über window.webkit.messageHandlers.docinaZoom, fremde Links im normalen Browser.
// Die Werkzeuge für die Texterkennung (Python mit OCRmyPDF, Tesseract, Poppler) liegen unter resources/tools.
const { app, BrowserWindow, ipcMain, shell, screen } = require('electron');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const PORT = Number(process.env.DOCINA_PORT || 7790);
const URL = `http://127.0.0.1:${PORT}/`;
const HOME = os.homedir();
const STATE_FILE = path.join(HOME, '.config', 'docina', 'window.json');
const LOG = path.join(process.env.DOCINA_CACHE || path.join(HOME, '.cache', 'docina'), 'server.log');
const MIN_W = 900, MIN_H = 620;
const IS_WIN = process.platform === 'win32';

// Programmdateien: im fertigen Paket unter resources/, beim Entwickeln direkt aus dem Projekt
const SRC = app.isPackaged ? path.join(process.resourcesPath, 'app-src') : path.resolve(__dirname, '..', '..');
const TOOLS = app.isPackaged ? path.join(process.resourcesPath, 'tools') : path.join(__dirname, 'tools');
const ICON = path.join(SRC, 'assets', 'docina-icon.png');

app.setName('Docina');
if (IS_WIN) app.setAppUserModelId('de.noosmedia.docina');

let win = null;
let serverProc = null;

function get(url, timeout = 2000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve(res.statusCode === 200 ? body : null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
const serverOk = async () => (await get(URL + 'api/state')) !== null;

// Umgebung für den Server: mitgelieferte Werkzeuge vorne in den Suchpfad
function toolEnv(env) {
  if (!fs.existsSync(TOOLS)) return env;
  // Windows: python.exe im Hauptordner, Programme und DLLs unter Library\bin; Linux/macOS: bin/
  const dirs = IS_WIN
    ? [TOOLS, path.join(TOOLS, 'Library', 'bin'), path.join(TOOLS, 'Scripts')]
    : [path.join(TOOLS, 'bin')];
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  env[key] = [...dirs.filter((d) => fs.existsSync(d)), env[key] || ''].join(path.delimiter);
  const py = IS_WIN ? path.join(TOOLS, 'python.exe') : path.join(TOOLS, 'bin', 'python3');
  if (fs.existsSync(py)) env.DOCINA_PYTHON = py;
  const tessdata = [path.join(TOOLS, 'share', 'tessdata'), path.join(TOOLS, 'Library', 'share', 'tessdata'),
    path.join(TOOLS, 'Library', 'bin', 'tessdata'), path.join(TOOLS, 'Library', 'tessdata')].find((d) => fs.existsSync(d));
  if (tessdata) env.TESSDATA_PREFIX = tessdata;
  env.PYTHONNOUSERSITE = '1'; // keine fremden Python-Pakete des Benutzers einmischen
  return env;
}

async function ensureServer() {
  if (await serverOk()) return true; // läuft schon (z. B. zweites Fenster oder Linux-Dienst)
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const out = fs.openSync(LOG, 'a');
  const env = toolEnv({ ...process.env, ELECTRON_RUN_AS_NODE: '1', DOCINA_PORT: String(PORT) });
  serverProc = spawn(process.execPath, ['--no-warnings', path.join(SRC, 'server', 'index.js')], {
    cwd: SRC, env, stdio: ['ignore', out, out], windowsHide: true,
  });
  serverProc.on('exit', () => { serverProc = null; });
  for (let i = 0; i < 100; i++) {
    if (await serverOk()) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function saveState(st) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(st));
    fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
  } catch { /* ignorieren */ }
}
function onScreen(x, y, w) {
  const cx = x + Math.round(w / 2), cy = y + 40;
  return screen.getAllDisplays().some(({ bounds: b }) => cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height);
}
// Ansichtsgröße in Prozent (70–150), wie im GTK-Fenster
const validZoom = (p) => Number.isFinite(p) && p >= 70 && p <= 150;
async function savedZoom() {
  try {
    const p = Number(JSON.parse(await get(URL + 'api/state')).settings?.zoom ?? 100);
    return validZoom(p) ? p : 100;
  } catch { return 100; }
}
const isOwn = (u) => u.startsWith(`http://127.0.0.1:${PORT}`);

let currentZoom = 100;
async function createWindow() {
  const st = loadState();
  const w = Math.max(MIN_W, st.width || 1440), h = Math.max(MIN_H, st.height || 920);
  const pos = Number.isFinite(st.x) && Number.isFinite(st.y) && onScreen(st.x, st.y, w) ? { x: st.x, y: st.y } : {};
  win = new BrowserWindow({
    width: w, height: h, ...pos, minWidth: MIN_W, minHeight: MIN_H,
    title: 'Docina', backgroundColor: '#08051a', show: false, autoHideMenuBar: true,
    icon: fs.existsSync(ICON) ? ICON : undefined,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.removeMenu();
  win.on('page-title-updated', (e) => e.preventDefault());
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  // Größe/Position merken (nur im normalen Zustand)
  let geo = { width: w, height: h, x: st.x, y: st.y, maximized: !!st.maximized };
  const track = () => {
    if (!win || win.isMaximized() || win.isFullScreen() || win.isMinimized()) return;
    const b = win.getBounds();
    geo = { ...geo, width: b.width, height: b.height, x: b.x, y: b.y };
  };
  win.on('resize', track);
  win.on('move', track);
  win.on('maximize', () => { geo.maximized = true; });
  win.on('unmaximize', () => { geo.maximized = false; track(); });
  win.on('close', () => saveState(geo));
  win.on('closed', () => { win = null; });

  // fremde Seiten und window.open() im normalen Browser öffnen
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url && !url.startsWith('about:') && !isOwn(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!isOwn(url)) { e.preventDefault(); shell.openExternal(url); }
  });
  // F12 öffnet die Entwicklerwerkzeuge (nur mit --dev); F5 und Strg+R erledigt die Oberfläche selbst
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && process.argv.includes('--dev')) win.webContents.toggleDevTools();
  });

  if (await ensureServer()) {
    currentZoom = await savedZoom();
    win.webContents.on('did-finish-load', () => win && win.webContents.setZoomFactor(currentZoom / 100));
    win.loadURL(URL);
  } else {
    const html = `<body style="background:#08051a;color:#f4f2ff;font-family:sans-serif;display:grid;place-items:center;height:100vh;margin:0">
      <div style="text-align:center"><h2>Der Docina-Server konnte nicht gestartet werden.</h2><p>Protokoll: ${LOG}</p></div></body>`;
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  }
}

// Ansichtsgröße aus der Oberfläche (Einstellungen → Darstellung, Strg+Plus/Minus/0)
ipcMain.on('docina:zoom', (e, raw) => {
  const p = Number(raw);
  if (validZoom(p) && win) { currentZoom = p; win.webContents.setZoomFactor(p / 100); }
});

// Starttest für den Bau auf GitHub: Server mit den mitgelieferten Werkzeugen starten,
// Zustand in eine Datei schreiben und beenden (kein Fenster)
async function smoke() {
  const outFile = process.env.DOCINA_SMOKE_OUT;
  const result = { ok: false };
  try {
    result.server = await ensureServer();
    const st = result.server ? JSON.parse(await get(URL + 'api/state')) : null;
    result.tools = st && st.tools;
    const env = toolEnv({ ...process.env });
    if (env.DOCINA_PYTHON) result.ocrmypdf = execFileSync(env.DOCINA_PYTHON, ['-m', 'ocrmypdf', '--version'], { env, encoding: 'utf8' }).trim();
    result.ok = !!(result.server && st.tools.ocrmypdf && st.tools.tesseract && st.tools.pdftotext && st.tools.langs.includes('deu'));
  } catch (e) { result.error = String(e && e.message || e); }
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
  if (serverProc) serverProc.kill();
  app.exit(result.ok ? 0 : 1);
}

if (process.argv.includes('--smoke')) {
  app.whenReady().then(smoke);
} else if (!app.requestSingleInstanceLock()) {
  app.quit(); // Docina läuft schon → das vorhandene Fenster kommt nach vorne
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
  // Server beenden, den dieses Fenster selbst gestartet hat
  app.on('quit', () => { if (serverProc) serverProc.kill(); });
}
