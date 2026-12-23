// Figuras de arena (Chladni): cada nota tiene su figura. La arena suelta vibra
// mientras suena la nota y se acomoda en la figura cuando aciertas.

const PAIRS = [[1, 2], [1, 3], [2, 3], [1, 4], [2, 5], [3, 4], [1, 5], [3, 5], [2, 7], [4, 5], [3, 7], [1, 6]];
const cache = new Map();
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function rng(seed) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// Puntos sobre las líneas quietas de la placa para la nota pc (0..1), siempre los mismos.
export function figure(pc, n = 900) {
  const key = pc + ':' + n;
  if (cache.has(key)) return cache.get(key);
  const [a, b] = PAIRS[((pc % 12) + 12) % 12];
  const r = rng((pc + 1) * 9301 + 49297), P = Math.PI, pts = [];
  for (let t = 0; pts.length < n && t < 90000; t++) {
    const x = r(), y = r();
    const f = Math.cos(a * P * x) * Math.cos(b * P * y) - Math.cos(b * P * x) * Math.cos(a * P * y);
    if (Math.abs(f) < 0.05) pts.push([x, y]);
  }
  // Orden al azar: así cualquier prefijo cubre toda la figura (sirve para "a medias").
  for (let i = pts.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pts[i], pts[j]] = [pts[j], pts[i]]; }
  cache.set(key, pts);
  return pts;
}

// Lee los colores ya resueltos (light-dark() incluido) a través de propiedades reales.
function colors(el) {
  el.style.color = 'var(--sandOn)';
  el.style.borderTopColor = 'var(--sandOff)';
  el.style.outlineColor = 'var(--sandOk)';
  el.style.caretColor = 'var(--bad)';
  const cs = getComputedStyle(el);
  return { on: cs.color, off: cs.borderTopColor, ok: cs.outlineColor, bad: cs.caretColor };
}
const pick = (c, color) => (color === 'ok' ? c.ok : color === 'bad' ? c.bad : color || c.on);

function fit(canvas) {
  const dpr = Math.min(3, devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const side = Math.min(w, h) * dpr, pad = side * 0.06;
  return { ctx: canvas.getContext('2d'), dpr, ox: (canvas.width - side) / 2 + pad, oy: (canvas.height - side) / 2 + pad, s: side - pad * 2 };
}

// Dibujo fijo, para las tarjetas de Progreso. state: 'formed' | 'learning' | 'scattered'.
export function drawStatic(canvas, pc, state, color) {
  const { ctx, dpr, ox, oy, s } = fit(canvas);
  const c = colors(canvas);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const fig = figure(pc, 420);
  const keep = state === 'formed' ? 1 : state === 'learning' ? 0.5 : 0;
  const r = rng(pc * 77 + 5), g = 1.3 * dpr;
  ctx.fillStyle = c.off;
  const loose = state === 'formed' ? 30 : state === 'learning' ? 160 : 330;
  for (let i = 0; i < loose; i++) ctx.fillRect(ox + r() * s, oy + r() * s, g, g);
  ctx.fillStyle = pick(c, color);
  const k = Math.round(fig.length * keep);
  for (let i = 0; i < k; i++) ctx.fillRect(ox + fig[i][0] * s, oy + fig[i][1] * s, g, g);
}

// Placa animada.
export class Plate {
  constructor(canvas, n = 760) {
    this.c = canvas; this.n = n;
    const r = rng(Date.now());
    this.rand = r;
    this.g = Array.from({ length: n }, () => ({ x: r(), y: r(), fx: 0, fy: 0, tx: 0, ty: 0, d: 0, on: false }));
    this.t0 = 0; this.dur = 0; this.shakeUntil = 0; this.color = null; this.raf = 0;
    new ResizeObserver(() => this.draw()).observe(canvas);
  }
  // Mueve cada grano a su destino en "ms" milisegundos.
  _go(targets, ms, color) {
    const now = performance.now();
    this.prev = this.color;
    this.g.forEach((p, i) => {
      p.fx = p.x; p.fy = p.y; p.was = p.on;
      p.tx = targets[i][0]; p.ty = targets[i][1]; p.on = !!targets[i][2];
      p.d = targets[i][2] ? this.rand() * 0.25 : 0;
    });
    this.color = color || null;
    this.t0 = now; this.dur = reduce() ? 0 : ms;
    this.loop();
  }
  scatter(ms = 420) {
    const r = this.rand;
    this._go(this.g.map(() => [r(), r(), 0]), ms);
  }
  // Forma la figura de pc. part = fracción de granos que llegan (1 = figura completa).
  form(pc, color, part = 1, ms = 950) {
    const fig = figure(pc, 900), r = this.rand, k = Math.round(this.n * 0.86 * part);
    this._go(this.g.map((_, i) => (i < k ? [fig[i % fig.length][0], fig[i % fig.length][1], 1] : [r(), r(), 0])), ms, color);
  }
  // Vibra mientras suena una nota.
  shake(ms) {
    if (reduce()) return;
    this.shakeUntil = performance.now() + ms;
    this.loop();
  }
  loop() {
    if (this.raf) return;
    const tick = () => {
      this.raf = 0;
      const now = performance.now();
      const moving = this.dur && now - this.t0 < this.dur * 1.3;
      const shaking = now < this.shakeUntil;
      this.draw(now);
      if (moving || shaking) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  draw(now = performance.now()) {
    const { ctx, dpr, ox, oy, s } = fit(this.c);
    const c = colors(this.c);
    ctx.clearRect(0, 0, this.c.width, this.c.height);
    const shaking = now < this.shakeUntil, amp = shaking ? 0.006 : 0, gs = 1.6 * dpr;
    const on = pick(c, this.color), was = pick(c, this.prev);
    for (const p of this.g) {
      let k = this.dur ? Math.min(1, Math.max(0, (now - this.t0) / this.dur - p.d) / (1 - p.d)) : 1;
      k = 1 - Math.pow(1 - k, 3);                     // ease-out
      p.x = p.fx + (p.tx - p.fx) * k; p.y = p.fy + (p.ty - p.fy) * k;
      const jx = amp ? (this.rand() - 0.5) * amp : 0, jy = amp ? (this.rand() - 0.5) * amp : 0;
      ctx.fillStyle = p.on && p.was ? (k < 0.5 ? was : on)
        : p.on ? (k > 0.6 ? on : c.off)
        : p.was && k < 0.4 ? was : c.off;
      ctx.fillRect(ox + (p.x + jx) * s, oy + (p.y + jy) * s, gs, gs);
    }
  }
}
