import { icon, toast } from './ui.js';
import { store, saveSettings } from './store.js';
import { applyZoom, nextZoom, presets } from './zoom.js';

const worlds = {
  aurora: 'Aurora', mitternacht: 'Mitternacht', iris: 'Iris',
  fjord: 'Fjord', ozean: 'Ozean', lagune: 'Lagune',
  wald: 'Wald', smaragd: 'Smaragd', schlicht: 'Klassisch',
  sunset: 'Sonnenuntergang', kupfer: 'Kupfer', sakura: 'Kirschblüte',
};

export function appearanceOptions() {
  const { theme, mode, panorama, zoom } = store.settings;
  return `<div class="theme-grid">${Object.entries(worlds).map(([id, name]) =>
    `<button class="theme-opt" data-world="${id}" aria-pressed="${theme === id}">
      <span class="swatch">${icon('check')}</span>${name}
    </button>`).join('')}</div>
    <div class="setting-row"><span class="t">Helligkeit</span>
      <div class="look-options">${[['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'System']].map(([id, name]) =>
        `<button data-light="${id}" aria-pressed="${mode === id}">${name}</button>`).join('')}</div></div>
    <label class="setting-row"><span class="t">Panorama auf der Übersicht</span>
      <span class="switch"><input type="checkbox" data-panorama ${panorama !== false ? 'checked' : ''}><span class="sw"></span></span></label>
    <div class="zoom-row"><div class="t">Ansichtsgröße <output data-size>${zoom ?? 100} %</output></div>
      <div class="look-options">${presets.map(n =>
        `<button data-zoom="${n}" aria-pressed="${n === (zoom ?? 100)}">${n} %</button>`).join('')}</div>
      <div class="d">Strg + Plus oder Minus · Strg + 0 für 100 %</div></div>`;
}

export function syncAppearance() {
  const { theme, mode, zoom = 100, panorama } = store.settings;
  applyZoom(zoom);
  document.documentElement.classList.toggle('no-panorama', panorama === false);
  for (const [key, active] of Object.entries({ world: theme, light: mode, zoom })) {
    document.querySelectorAll(`[data-${key}]`).forEach(b =>
      b.setAttribute('aria-pressed', String(b.dataset[key] === String(active))));
  }
  document.querySelectorAll('[data-size]').forEach(o => { o.textContent = zoom + ' %'; });
  document.querySelectorAll('[data-panorama]').forEach(c => { c.checked = panorama !== false; });
}

async function change(patch) {
  try {
    await saveSettings(patch);
  } catch (error) {
    syncAppearance();
    toast(error.message, 'error');
  }
}

export function initAppearance() {
  const panel = document.getElementById('look');
  panel.innerHTML = `<h3>Farbwelt</h3>${appearanceOptions()}
    <a class="link" href="#/settings">Alle Einstellungen ${icon('arrow-right', 'icon-sm')}</a>`;
  panel.querySelector('a').onclick = () => panel.hidePopover();
  document.addEventListener('click', e => {
    const b = e.target.closest('button[data-world], button[data-light], button[data-zoom]');
    if (!b) return;
    if (b.dataset.world) change({ theme: b.dataset.world });
    if (b.dataset.light) change({ mode: b.dataset.light });
    if (b.dataset.zoom) change({ zoom: Number(b.dataset.zoom) });
  });
  document.addEventListener('change', e => {
    if (e.target.matches('[data-panorama]')) change({ panorama: e.target.checked });
  });
  let pendingZoom, notice, timer;
  document.addEventListener('keydown', e => {
    if (!e.ctrlKey || e.altKey || !['+', '=', '-', '0'].includes(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const current = pendingZoom?.zoom ?? store.settings.zoom ?? 100;
    const zoom = nextZoom(current, e.key);
    if (zoom === current) return;
    const patch = { zoom };
    pendingZoom = patch;
    change(patch).finally(() => { if (pendingZoom === patch) pendingZoom = undefined; });
    if (panel.matches(':popover-open')) return;
    if (!notice) {
      notice = document.createElement('output');
      notice.className = 'zoom-notice';
      document.body.append(notice);
    }
    notice.textContent = `Ansichtsgröße ${zoom} %`;
    notice.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { notice.hidden = true; }, 1350);
  }, true);
}
