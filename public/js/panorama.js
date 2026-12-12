// Kleine Landschaft aus Ebenen in den Farben der aktiven Farbwelt.
// Nur bei Größen- und Farbwechsel zeichnen. Kein laufender Animations-Timer.
export function mountPanorama(canvas) {
  let frame;
  function refresh() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(2, devicePixelRatio * canvas.getBoundingClientRect().width / w);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      const style = getComputedStyle(canvas);
      const colors = ['ink', 'sky', 'ridge', 'dusk', 'glow'].map(k => style.getPropertyValue('--' + k).trim());
      draw(ctx, w, h, ...colors);
    });
  }
  const observer = new ResizeObserver(refresh);
  observer.observe(canvas);
  window.addEventListener('mode:change', refresh);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    window.removeEventListener('mode:change', refresh);
  };
}

function draw(ctx, w, h, ink, sky, ridge, dusk, glow) {
  let seed = 115;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const x = w * .735, horizon = h * .72, y = h * .416;
  const gradient = (top, bottom, ...colors) => {
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
    return g;
  };
  function disc(cx, cy, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.fill();
  }
  function halo(cx, cy, radius, color) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + '00');
    disc(cx, cy, radius, g);
  }
  ctx.fillStyle = gradient(0, horizon, sky, ridge, dusk, glow);
  ctx.fillRect(0, 0, w, h);
  halo(x, horizon, h * 1.4, glow);
  halo(x, y, h * .38, glow);
  for (let i = 0; i < w / 6; i++) {
    ctx.globalAlpha = rand() * .75;
    disc(w * rand(), h * rand() * .4, .25 + rand() * .7, '#fff');
  }
  ctx.globalAlpha = 1;
  disc(x, y, Math.min(h * .14, w * .054), gradient(y - 30, y + 32, '#fffffa', '#fff0d6'));
  // Schmale, vom Sonnenlicht getroffene Wolkenbänder
  for (let i = 0; i < 32; i++) {
    ctx.fillStyle = '#fff4e2';
    ctx.globalAlpha = rand() * .12;
    ctx.beginPath();
    ctx.ellipse(w * rand(), h * (.22 + rand() * .37), 9 + rand() * 92, .4 + rand() * 1.5, -.015, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  function pine(px, py, size) {
    const extent = .13 + .09 * rand();
    ctx.beginPath();
    ctx.moveTo(px, py - size);
    for (let side of [-1, 1]) {
      for (let i = 1; i < 22; i++) {
        const a = i / 22;
        ctx.lineTo(px + side * size * extent * a * (i % 2 ? .75 + rand() * .5 : .35),
          py - size * (1 - a + (i % 2 ? 0 : .15)));
      }
      ctx.lineTo(px, py + 1);
      ctx.lineTo(px, py - size);
    }
    ctx.fill();
  }
  // Unterteilte Grate mit feinen Fels- und Waldkonturen.
  function hills(points, fill, rough, forest = 0) {
    const line = [];
    function split(a, b, d) {
      if (Math.abs(b[0] - a[0]) < 2) { line.push(a); return; }
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + (rand() - .5) * d];
      split(a, m, d * .61);
      split(m, b, d * .61);
    }
    const coords = points.map(([u, v]) => [w * u, h * v]);
    coords.slice(1).forEach((b, i) => split(coords[i], b, rough));
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (const [px, py] of line) ctx.lineTo(px, py);
    ctx.lineTo(coords.at(-1)[0], coords.at(-1)[1]);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.fill();
    if (forest) for (const [px, py] of line) {
      if (py > h * .84 || (py > h * .79 && px < x)) continue;
      const size = forest * (.12 + rand() ** 3) * Math.min(1, Math.abs(px - x) / w * 4);
      if (size > 1 && py < h) pine(px, py + 1, size);
    }
  }
  hills([[0,.5],[.4,.46],[.51,.56],[.62,.35],[.66,.47],[.69,.44],[.74,.61],[.83,.41],[.86,.47],[.93,.26],[1,.44]],
    gradient(h * .34, horizon, ridge, dusk), 13);
  hills([[0,.45],[.42,.51],[.51,.29],[.57,.48],[.6,.45],[.69,.6],[.74,.67],[.8,.59],[.84,.51],[.88,.55],[1,.32]],
    gradient(h * .37, horizon, sky, ridge), 10, 4);
  hills([[0,.54],[.47,.36],[.57,.56],[.61,.58],[.72,.72],[.79,.67],[.9,.45],[1,.33]],
    gradient(h * .35, horizon, ink, sky), 8, 12);
  // Spiegelung des Himmels im See
  ctx.fillStyle = gradient(horizon, h, dusk, ridge, sky);
  ctx.fillRect(0, horizon, w, h - horizon);
  halo(x, horizon, h * .34, glow + 'ad');
  for (let i = 0; i < w * .65; i++) {
    const t = rand(), lit = i % 4 === 0;
    const px = lit ? x + (rand() - .5) * (20 + 90 * t) : rand() * w;
    ctx.fillStyle = lit ? '#fff7de' : rand() < .5 ? ink : glow;
    ctx.globalAlpha = rand() * (lit ? .69 : .27);
    ctx.fillRect(px - 7, horizon + (h - horizon) * t, 3 + rand() * 20, .35 + rand() * t);
  }
  ctx.globalAlpha = 1;
  hills([[0,.5],[.43,.43],[.56,.69],[.69,.79],[.43,.81],[.22,1.1],[1,1.1]], ink, 3, 24);
  hills([[0,1.2],[.92,1.2],[.85,.98],[.79,.93],[.74,.91],[.83,.87],[.88,.8],[.9,.71],[1,.66]], ink, 3, 24);
  for (let i = 0; i < 32; i++) {
    const u = rand();
    pine(w * (1 - .115 * u), h * .8, h * (.13 + (.68 - u * .58) * rand()));
  }
  // Ein kleiner Schwarm über den Gipfeln
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.45;
  for (const [u, v, r] of [[.633,.22,6],[.654,.265,4],[.667,.17,5],[.688,.21,3],[.621,.29,3]]) {
    ctx.beginPath();
    ctx.moveTo(w * u - r, h * v - r * .48);
    ctx.quadraticCurveTo(w * u, h * v - 1, w * u, h * v + 1);
    ctx.quadraticCurveTo(w * u, h * v - 1, w * u + r, h * v - r * .7);
    ctx.stroke();
  }
}
