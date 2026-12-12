// Prozent der ursprünglichen Docina-Ansicht. Dokumentzoom bleibt unabhängig.
export const presets = [80, 90, 100, 110, 120];
const steps = [70, 80, 85, 90, 95, 100, 105, 110, 120, 130, 150];

export function nextZoom(current, key) {
  if (key === '0') return 100;
  if (key === '-') return steps.findLast(n => n < current) ?? current;
  if (key === '+' || key === '=') return steps.find(n => n > current) ?? current;
  return current;
}

let applied;
export function applyZoom(percent = 100) {
  if (applied === percent) return;
  applied = percent;
  const native = window.webkit?.messageHandlers?.docinaZoom;
  if (native) native.postMessage(percent);
  else document.documentElement.style.zoom = percent === 100 ? '' : String(percent / 100);
}
