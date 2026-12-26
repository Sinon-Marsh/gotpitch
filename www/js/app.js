import { noteName, fullName, midiOf, distToPc } from './notes.js';
import { play, audio, TIMBRES, cancelPending } from './audio.js';
import { startMic } from './pitch.js';
import * as store from './store.js';
import { Plate, drawStatic } from './sand.js';
import * as backup from './backup.js';
import * as refs from './refs.js';
import * as analysis from './analysis.js';

const $ = id => document.getElementById(id);
const S = () => store.state.settings;
const nm = pc => noteName(pc, S().names);
const fn = midi => fullName(midi, S().names);
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => { const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
const fmt0 = s => { const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s - m * 60)).padStart(2, '0')}`; };

const WH = [0, 2, 4, 5, 7, 9, 11];
const BL = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };
const SVG = (d, cls = 'i22') => `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true">${d}</svg>`;
const ICON_SPEAKER = '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>';

// Color resuelto de una variable CSS (para dibujar en canvas con el tema actual).
function cssColor(v) { const p = $('probe'); p.style.color = `var(${v})`; return getComputedStyle(p).color; }

function toast(text, ms = 3200) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.id);
  toast.id = setTimeout(() => (t.hidden = true), ms);
}

const timbre = () => (S().timbre === 'random' ? TIMBRES[rnd(0, 3)] : S().timbre);
const stableTimbre = () => (S().timbre === 'random' ? 'piano' : S().timbre);
const octRange = () => [Math.min(S().oMin, S().oMax), Math.max(S().oMin, S().oMax)];
const midiIn = (pc, oct) => 12 * (oct + 1) + pc;

function applyAppearance() {
  const ap = S().ap;
  if (ap === 'dark' || ap === 'light') document.documentElement.dataset.ap = ap;
  else delete document.documentElement.dataset.ap;
}

/* ================= HÁPTICA Y BOTÓN ATRÁS (app Android) ================= */
const Cap = window.Capacitor && window.Capacitor.Plugins;
// Una vibración corta confirma el acierto; una doble, más marcada, el error.
function haptic(kind) {
  try {
    if (Cap && Cap.Haptics) {
      if (kind === 'goal') Cap.Haptics.notification({ type: 'SUCCESS' });
      else Cap.Haptics.impact({ style: kind === 'ok' ? 'LIGHT' : 'MEDIUM' });
      if (kind === 'bad') setTimeout(() => Cap.Haptics.impact({ style: 'MEDIUM' }), 90);
    } else if (navigator.vibrate) {
      navigator.vibrate(kind === 'ok' ? 12 : kind === 'goal' ? [15, 60, 15] : [25, 50, 25]);
    }
  } catch (e) { /* sin vibración disponible */ }
}

/* ================= APRENDER ================= */
// Placa de arena de Aprender y de la pantalla de acierto.
const plate = new Plate($('sandC'));
const hitPlate = new Plate($('hitSand'), 620);
const MINT = 'ok';   // el menta del acierto, ajustado al modo claro u oscuro
function plateCap(l, r = '') { $('plateL').textContent = l; $('plateR').textContent = r; }
plateCap('toca Empezar');
let cur = null, answered = false, t0 = 0, last = null, lastMidi = null, picked = null, streak = store.state.combo || 0;
const BLOCK = 10;
let blockRes = [], blockDone = [];

function renderLearnCard() {
  const st = store.state, L = st.learning;
  const card = $('learnCard');
  renderDayChip();
  renderCombo(false);
  card.hidden = L == null;
  if (L == null) { card.dataset.l = ''; return; }
  const h = st.notes[L].hist, ok = h.reduce((a, b) => a + b, 0);
  if (card.dataset.l === String(L) + S().names) { fillStrip(card, L, h, ok); return; }
  card.dataset.l = String(L) + S().names;
  card.innerHTML = `
    <div class="stripTop">
      <span class="lbl">Aprendiendo</span>
      <b>${esc(nm(L))}</b>
      <span class="mono cntN"></span>
      <button class="listen" id="listen" aria-label="Escuchar ${esc(nm(L))}">${SVG(ICON_SPEAKER, 'i20 white')}</button>
    </div>
    <div class="grains" role="img"></div>
    <div class="mono cnt"></div>`;
  $('listen').onclick = familiarize;
  fillStrip(card, L, h, ok);
}
// Tira con las últimas 20 respuestas: un punto lleno por acierto.
function fillStrip(card, L, h, ok) {
  const pad = Array(Math.max(0, store.WINDOW - h.length)).fill(-1).concat(h);
  const g = card.querySelector('.grains');
  g.innerHTML = pad.map(v => `<i class="${v === 1 ? 'y' : v === 0 ? 'n' : ''}"></i>`).join('');
  g.setAttribute('aria-label', `${ok} aciertos en las últimas ${h.length} respuestas`);
  card.querySelector('.cntN').textContent = `${ok}/${store.WINDOW}`;
  const left = Math.max(0, store.NEEDED - ok);
  card.querySelector('.cnt').textContent = left ? `faltan ${left} aciertos para que ${nm(L)} sea ancla` : `${nm(L)} está lista para ser ancla`;
}

function bumpStreak() { replay($('dayChip'), 'bump'); }

/* ---- Aciertos seguidos ---- */
const segTxt = n => `${n} seguido${n === 1 ? '' : 's'}`;
function renderCombo(bump) {
  const c = $('combo');
  if (streak < 2) {
    if (!c.hidden && !c.classList.contains('out')) {
      c.classList.add('out');
      setTimeout(() => { if (streak < 2) { c.hidden = true; c.classList.remove('out'); } }, 200);
    }
    return;
  }
  c.classList.remove('out');
  const wasHidden = c.hidden;
  c.hidden = false;
  $('comboN').textContent = streak;
  c.setAttribute('aria-label', `${segTxt(streak)} aciertos`);
  c.classList.toggle('hot', streak >= 10);
  if (bump && !wasHidden) replay(c, 'bump');
}
// Actualiza la racha de aciertos seguidos y avisa de récords o cortes.
function setCombo(next) {
  const prev = streak, best = store.state.best || 0;
  streak = next;
  store.state.combo = streak;
  if (streak > best) store.state.best = streak;
  store.save();
  if (streak > best && best >= 5 && prev <= best) setTimeout(() => toast(`¡Nuevo récord: ${segTxt(streak)}!`), 350);
  else if (streak === 0 && prev >= 5) toast(`Se cortó tu racha de ${prev} aciertos`);
  renderCombo(streak > prev);
}

/* ---- Racha diaria ---- */
const daysTxt = n => `${n} ${n === 1 ? 'día' : 'días'}`;
function renderDayChip() {
  const p = store.todayProgress(), C = 2 * Math.PI * 7.5;
  $('dayArc').style.strokeDasharray = `${(Math.min(1, p.count / p.goal) * C).toFixed(1)} ${C.toFixed(1)}`;
  $('streak').textContent = daysTxt(p.streak);
  $('dayChip').classList.toggle('done', p.done);
}
// Registrar con esto: celebra si la respuesta completa la meta de hoy.
function withGoal(fn) {
  const before = store.dayDone(store.today());
  const r = fn();
  if (store.checkGoal(before)) {
    const n = store.dayStreak();
    haptic('goal');
    setTimeout(() => { openDone(n); replay($('dayChip'), 'bump'); }, 900);
  }
  renderDayChip();
  return r;
}
// Lo que pasó en esta sesión, para la tarjeta de cierre.
const sess = { best: 0, conf: {} };
function openDone(n) {
  const d = store.state.days[store.today()] || { n: 0, ok: 0 };
  const top = Object.entries(sess.conf).sort((a, b) => b[1] - a[1])[0];
  $('doneSub').textContent = `Llevas ${daysTxt(n)} seguido${n === 1 ? '' : 's'}. Mañana vuelve para no perder la racha.`;
  $('doneStats').innerHTML = [
    [`${d.n}`, 'respuestas hoy'],
    [d.n ? `${Math.round((d.ok / d.n) * 100)} %` : '–', 'precisión de hoy'],
    [`${sess.best}`, 'mejor racha de la sesión'],
    [top ? top[0] : '—', top ? `te confundiste ${top[1]} ${top[1] === 1 ? 'vez' : 'veces'}` : 'sin confusiones'],
  ].map(([b, t]) => `<div><b class="mono">${esc(b)}</b><span>${esc(t)}</span></div>`).join('');
  $('doneScrim').hidden = $('doneCard').hidden = false;
  const L = store.state.learning;
  requestAnimationFrame(() => drawStatic($('doneFig'), L != null ? L : (cur ? cur.pc : 2), 'formed', 'ok'));
}
function closeDone() { $('doneScrim').hidden = $('doneCard').hidden = true; }
$('doneGo').addEventListener('click', () => { closeDone(); if (route.v === 'learn' && answered) newRound(); });
$('doneStatsBtn').addEventListener('click', closeDone);
$('doneScrim').addEventListener('click', closeDone);

$('dayChip').addEventListener('click', () => {
  const p = store.todayProgress();
  toast(p.done ? `Meta de hoy cumplida · racha de ${daysTxt(p.streak)}` : `Hoy: ${p.count} de ${p.goal} · racha de ${daysTxt(p.streak)}`);
});

// Reinicia una animación de entrada sobre un elemento.
function replay(el, cls = 'anim') { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
function setMsg(text) { $('msg').textContent = text; replay($('msg')); }

// Ecualizador que se mueve mientras suena una nota.
let eqT = 0;
function sound(midis, opts, dur = 1600) {
  const ms = play(midis, opts);
  clearTimeout(eqT);
  const eq = $('eq');
  setTimeout(() => eq.classList.add('on'), ms);
  eqT = setTimeout(() => eq.classList.remove('on'), ms + dur);
  setTimeout(() => plate.shake(dur), ms);
  return ms;
}


// Toca la nota en aprendizaje en varias octavas para memorizarla.
function familiarize() {
  const L = store.state.learning;
  if (L == null) return;
  const [lo, hi] = octRange();
  const octs = [];
  for (let o = Math.max(lo, 3); o <= Math.min(hi, 5); o++) octs.push(o);
  if (!octs.length) octs.push(4);
  octs.forEach((o, i) => play([midiIn(L, o)], { ref: S().ref, timbre: stableTimbre(), delay: i * 1.1 }));
  sound([], {}, octs.length * 1100 + 600);
  if (!cur || answered) {
    setMsg(`Así suena ${nm(L)}`);
    $('sub').textContent = `En ${octs.length} octava${octs.length > 1 ? 's' : ''}`;
  }
}

const pool = () => (S().showAll ? [...Array(12).keys()] : store.poolPcs());

function drawKb(reveal) {
  const w = 100 / 7, P = new Set(pool()), L = store.state.learning;
  const cls = pc => {
    let c = pc === L ? 'learn ' : '';
    if (!P.has(pc)) c += 'off ';
    if (reveal && cur) {
      if (pc === picked) c += pc === cur.pc ? 'good' : 'wrong';
      else if (pc === cur.pc) c += 'miss';
    }
    return c;
  };
  const lab = pc => `<i class="dot"></i><span>${esc(nm(pc))}</span>`;
  let h = '';
  WH.forEach((pc, i) => (h += `<button class="w ${cls(pc)}" data-pc="${pc}" style="left:calc(${i * w}% + 2px)" aria-label="${esc(nm(pc))}">${lab(pc)}</button>`));
  Object.entries(BL).forEach(([pc, i]) => (h += `<button class="b ${cls(+pc)}" data-pc="${pc}" style="left:calc(${i * w}% - ${w * 0.3}%)" aria-label="${esc(nm(+pc))}">${lab(+pc)}</button>`));
  $('kb').innerHTML = h;
}

function setPills({ replay, next }) {
  $('replay').hidden = !replay;
  $('next').hidden = !next;
  if (next) $('next').textContent = next;
}

// Octava para la nota. Con saltos grandes, queda al menos a 7 semitonos de la anterior.
function pickMidi(pc) {
  const [lo, hi] = octRange();
  const all = [];
  for (let o = lo; o <= hi; o++) all.push(midiIn(pc, o));
  let opts = all;
  if (S().jump && lastMidi != null) {
    const far = all.filter(m => Math.abs(m - lastMidi) >= 7);
    opts = far.length ? far : [all.reduce((a, b) => (Math.abs(b - lastMidi) > Math.abs(a - lastMidi) ? b : a))];
  }
  return opts[rnd(0, opts.length - 1)];
}

function newRound() {
  hideHit();
  cancelPending(true);
  const pc = store.pickTarget(last);
  if (pc == null) { toast('Marca al menos una nota como ancla en Ajustes'); return; }
  cur = { pc, midi: pickMidi(pc), timbre: timbre() };
  last = pc; lastMidi = cur.midi; answered = false; picked = null;
  if (S().block && blockRes.length >= BLOCK) blockRes = [];
  setMsg('¿Qué nota es?');
  $('sub').textContent = S().block ? `Ronda: ${blockRes.length + 1} de ${BLOCK}` : 'La arena tomará su forma cuando respondas';
  plate.scatter(); plateCap('escucha', S().block ? `${blockRes.length + 1}/${BLOCK}` : '');
  setPills({ replay: true, next: null });
  drawKb();
  const wait = sound([cur.midi], { ref: S().ref, timbre: cur.timbre, eraser: S().eraser });
  t0 = performance.now() + wait;
}

function answer(pc) {
  answered = true; picked = pc;
  const ms = Math.max(0, performance.now() - t0);
  if (S().block) return answerBlock(pc, ms);
  const ok = pc === cur.pc;
  const done = withGoal(() => store.recordAnswer(cur.pc, pc, ms, Math.floor(cur.midi / 12) - 1));
  setCombo(ok ? streak + 1 : 0);
  sess.best = Math.max(sess.best, streak);
  if (!ok) { const k = `${nm(cur.pc)} con ${nm(pc)}`; sess.conf[k] = (sess.conf[k] || 0) + 1; }
  drawKb(true);
  haptic(ok ? 'ok' : 'bad');
  if (ok) bumpStreak();
  if (done) {
    store.promote(cur.pc);
    toast(`¡Dominaste ${nm(cur.pc)}! Ya es nota ancla. Elige la siguiente en Ajustes › Notas.`, 5000);
  }
  renderLearnCard();
  const c = cur;
  if (ok) {
    plate.form(c.pc, MINT); plateCap('correcto', `figura de ${nm(c.pc)}`);
    if (S().confirm) { showHit(c, ms, done); return; }
    setMsg('¡Correcto!');
    $('sub').textContent = `${fn(c.midi)} · ${(ms / 1000).toFixed(1)} s`;
    setPills({ replay: false, next: 'Siguiente' });
    if (S().autoNext && !done) setTimeout(() => { if (answered && cur === c && route.v === 'learn') newRound(); }, 1100);
    return;
  }
  // La arena toma en rojo la figura de la nota que marcaste; cuando suena la correcta,
  // se reacomoda en su figura y se vuelve menta.
  plate.form(pc, 'bad', 1, 550); plateCap(`marcaste ${nm(pc)}`, `figura de ${nm(pc)}`);
  setMsg(`Era ${nm(c.pc)}`);
  $('sub').textContent = `Marcaste ${nm(pc)} · escucha ${nm(c.pc)} otra vez`;
  setPills({ replay: true, next: 'Siguiente' });
  // La figura correcta termina de formarse justo cuando se oye la nota (latencia de salida incluida).
  const MORPH = 900, ctx = audio();
  const lat = ((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000;
  const at = sound([c.midi], { ref: S().ref, timbre: c.timbre, delay: 1.75 }) + lat;
  setTimeout(() => { if (cur === c && answered) { plate.form(c.pc, MINT, 1, MORPH); plateCap(`era ${nm(c.pc)}`, `figura de ${nm(c.pc)}`); } }, Math.max(0, at - MORPH));
}

function answerBlock(pc, ms) {
  const ok = pc === cur.pc;
  const done = withGoal(() => store.recordAnswer(cur.pc, pc, ms, Math.floor(cur.midi / 12) - 1));
  if (done) { store.promote(cur.pc); blockDone.push(cur.pc); }
  blockRes.push({ midi: cur.midi, pc, ok });
  // Sin revelar si fue correcto: solo se marca brevemente la tecla tocada.
  const k = $('kb').querySelector(`[data-pc="${pc}"]`);
  if (k) k.classList.add('sel');
  if (blockRes.length < BLOCK) {
    $('sub').textContent = `Respuesta guardada · ${blockRes.length} de ${BLOCK}`;
    setTimeout(() => { if (answered && route.v === 'learn') newRound(); }, 450);
    return;
  }
  const hits = blockRes.filter(r => r.ok).length;
  // Al cerrar el bloque se revelan los resultados: la racha avanza con ellos.
  setCombo(blockRes.reduce((a, r) => (r.ok ? a + 1 : 0), streak));
  setMsg(`${hits} de ${BLOCK}`);
  $('sub').innerHTML = `<span class="sum">${blockRes.map(r => (r.ok
    ? `<span class="y">${esc(fn(r.midi))}</span>`
    : `<span class="n">${esc(fn(r.midi))} · ${esc(nm(r.pc))}</span>`)).join('')}</span>`;
  setPills({ replay: false, next: 'Nueva ronda' });
  cur = null;
  drawKb();
  renderLearnCard();
  if (blockDone.length) toast(`¡Dominaste ${blockDone.map(nm).join(' y ')}! Elige la siguiente en Ajustes › Notas.`, 5000);
  blockDone = [];
}

/* ---- Pantalla de acierto con tu referencia ---- */
// Hora del AudioContext que realmente está saliendo por la bocina (descuenta la latencia del dispositivo).
function heardTime() {
  const c = audio();
  if (c.getOutputTimestamp) {
    const ts = c.getOutputTimestamp();
    if (ts.contextTime > 0 && ts.performanceTime > 0) return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
  }
  return c.currentTime - (c.outputLatency || 0) - (c.baseLatency || 0);
}
// Onda que corre de derecha a izquierda bajo una aguja fija al centro.
// Devuelve una función que dibuja el instante t (segundos del audio).
const MARK_RED = '#FF3B30';
function makeScrollWave(buf, start, dur, mark, label, pc) {
  const cv = $('hitWave'), WIN = 2.4, STEP = 0.025;         // 2.4 s visibles, una barra cada 25 ms
  const from = Math.max(0, start - WIN / 2), to = Math.min(buf.duration, start + dur + WIN / 2);
  const n = Math.max(1, Math.round((to - from) / STEP));
  const pk = analysis.peaks(buf, from, to, n), mx = Math.max(...pk) || 1;
  // Solo se resalta el momento que marcaste con la aguja en Ajustes.
  const inOcc = bt => mark != null && Math.abs(bt - mark) <= 0.15;
  const waveCol = cssColor('--wave'), ink = cssColor('--ink');
  return t => {
    const [w, h, dpr] = sizeCanvas(cv);
    if (!w) return;
    const g = cv.getContext('2d');
    g.clearRect(0, 0, w, h);
    const cx = w / 2, pxPerSec = w / WIN, bw = Math.max(2 * dpr, STEP * pxPerSec - 1.5 * dpr), mid = h / 2 + 8 * dpr;
    for (let i = 0; i < n; i++) {
      const bt = from + (i + 0.5) * STEP, x = cx + (bt - t) * pxPerSec;
      if (x < -bw || x > w + bw) continue;
      const inFrag = bt >= start && bt <= start + dur;
      const isOcc = inOcc(bt);
      // Las barras de la nota crecen un poco justo cuando pasan por la aguja.
      const lift = isOcc ? 1 + 0.22 * Math.max(0, 1 - Math.abs(x - cx) / (0.12 * pxPerSec)) : 1;
      const a = Math.max(2 * dpr, (pk[i] / mx) * (h - 26 * dpr) * 0.5 * lift);
      g.globalAlpha = inFrag ? 1 : 0.35;
      g.fillStyle = isOcc ? '#6FF7D8' : bt <= t ? '#9E44CF' : waveCol;
      g.beginPath(); g.roundRect(x - bw / 2, mid - a, bw, a * 2, bw / 2); g.fill();
    }
    // Tu marca de Ajustes: una línea roja continua en el instante exacto de la nota.
    let flash = 0;
    if (mark != null) {
      const mxp = cx + (mark - t) * pxPerSec;
      flash = Math.max(0, 1 - Math.abs(mark - t) / 0.25);   // la aguja se pinta de menta al cruzarla
      if (mxp > -20 * dpr && mxp < w + 20 * dpr) {
        g.globalAlpha = 1;
        g.fillStyle = MARK_RED;
        g.fillRect(mxp - 1 * dpr, 18 * dpr, 2 * dpr, h - 18 * dpr);
        g.font = `700 ${11 * dpr}px Sora, sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'top';
        g.fillText(label, mxp, 2 * dpr);
      }
    }
    g.globalAlpha = 1;
    // Aguja fija al centro.
    g.fillStyle = flash > 0.15 ? '#6FF7D8' : ink;
    g.fillRect(cx - 1 * dpr, 24 * dpr, 2 * dpr, h - 24 * dpr);
    g.beginPath(); g.arc(cx, 26 * dpr, 4 * dpr, 0, Math.PI * 2); g.fill();
  };
}

let hitRun = 0, hitAnim = 0;
function hideHit() { hitRun++; cancelPending(); cancelAnimationFrame(hitAnim); refs.stopSegment(); $('hit').hidden = true; }

async function showHit(c, ms, done) {
  const run = ++hitRun;
  $('hit').hidden = false;
  $('hitFig').textContent = `figura de ${nm(c.pc)}`;
  hitPlate.scatter(0); requestAnimationFrame(() => hitPlate.form(c.pc, MINT, 1, 1100));
  $('hitNote').textContent = nm(c.pc);
  $('hitSub').textContent = `${fn(c.midi)}${ms > 50 ? ` · ${(ms / 1000).toFixed(1)} s` : ''} · ${streak} seguida${streak === 1 ? '' : 's'}`;
  $('stepNote').textContent = `Nota ${fn(c.midi)}`;
  $('stepFrag').className = 'tag purple'; $('stepNote').className = 'tag';
  let r = { buf: null, ref: null };
  try { r = await refs.getBuffer(c.pc); } catch (e) { /* audio ilegible */ }
  if (run !== hitRun) return;
  const has = !!r.buf;
  $('hitWave').hidden = !has;
  $('stepFrag').hidden = !has;
  $('hitRef').querySelector('.steps svg').style.display = has ? '' : 'none';
  $('hitLabel').textContent = has ? 'Tu referencia' : 'Sin referencia';
  $('hitTime').textContent = '';
  let gap = 0.15;
  if (has) {
    const start = Math.max(0, +r.ref.start || 0), dur = Math.min(+r.ref.dur || 6, 20, r.buf.duration - start);
    const mark = r.ref.mark != null ? +r.ref.mark : null;
    const wave = makeScrollWave(r.buf, start, dur, mark, nm(c.pc), c.pc);
    const p = refs.playSegment(r.buf, start, dur);
    const tick = () => {
      if (run !== hitRun) return;
      const el = Math.max(0, heardTime() - p.t), f = Math.min(1, el / dur);
      wave(start + Math.min(el, dur));
      $('hitTime').textContent = `${fmt0(el)} / ${fmt0(dur)}`;
      if (f < 1) hitAnim = requestAnimationFrame(tick);
    };
    tick();
    gap = dur + 0.35;
  } else {
    $('hitTime').textContent = 'Agrégala en Ajustes';
  }
  play([c.midi], { ref: S().ref, timbre: c.timbre, delay: gap });
  setTimeout(() => { if (run === hitRun) { $('stepFrag').className = has ? 'tag dim' : 'tag'; $('stepNote').className = 'tag on'; } }, gap * 1000);
  if (S().autoNext && !done) setTimeout(() => { if (run === hitRun && route.v === 'learn') newRound(); }, gap * 1000 + 2000);
}
$('hitNext').addEventListener('click', newRound);
$('hitReplay').addEventListener('click', () => { if (cur) showHit(cur, 0, true); });

$('kb').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const pc = +b.dataset.pc;
  if (!cur || answered) { play([midiIn(pc, 4)], { ref: S().ref, timbre: stableTimbre() }); return; }
  if (!pool().includes(pc)) return;
  answer(pc);
});
$('next').addEventListener('click', newRound);
$('replay').addEventListener('click', () => cur && sound([cur.midi], { ref: S().ref, timbre: cur.timbre }));
document.addEventListener('keydown', e => {
  if (e.target.matches('input,select,textarea') || route.v !== 'learn' || !$('refEd').hidden) return;
  if (e.code === 'Space') { e.preventDefault(); cur && !answered ? play([cur.midi], { ref: S().ref, timbre: cur.timbre }) : newRound(); }
});

/* ================= CANTAR ================= */
let sTarget = null, stopMic = null, buf = [], locked = false, guide = false;
const ARC = 2 * Math.PI * 112;

function setArc(f, color) {
  const a = $('singArc');
  a.style.strokeDasharray = `${(Math.max(0, Math.min(1, f)) * ARC).toFixed(1)} ${ARC.toFixed(1)}`;
  a.style.stroke = color || '';
  a.style.opacity = f > 0 ? 1 : 0;
}

function newSingTarget() {
  endMic();
  const P = store.poolPcs();
  const choices = P.length > 1 ? P.filter(pc => pc !== sTarget) : P;
  sTarget = choices.length ? choices[rnd(0, choices.length - 1)] : rnd(0, 11);
  locked = false; guide = false;
  $('singTarget').textContent = nm(sTarget);
  replay($('singTarget'));
  $('singHint').textContent = 'Canta esta nota sin escucharla antes';
  $('heard').innerHTML = '&nbsp;';
  $('needle').className = '';
  $('singRef').disabled = true;
  $('singGuide').disabled = true;
  $('singGuide').setAttribute('aria-pressed', 'false');
  $('singGoTxt').textContent = 'Cantar';
  setArc(0);
}

async function toggleMic() {
  if (stopMic) return endMic();
  audio();
  buf = [];
  if (!guide) { locked = false; setArc(0); }
  try {
    stopMic = await startMic(onPitch);
  } catch (e) {
    stopMic = null;
    $('heard').textContent = 'No se pudo abrir el micrófono. Permite el acceso en tu navegador.';
    return;
  }
  $('singGoTxt').textContent = 'Escuchando…';
  $('singGo').classList.add('live'); $('v-sing').classList.add('listening');
  if (!guide) $('heard').innerHTML = '<span class="m">Sostén la nota medio segundo</span>';
}

function endMic() {
  if (stopMic) stopMic();
  stopMic = null;
  $('singGo').classList.remove('live'); $('v-sing').classList.remove('listening');
  $('singGoTxt').textContent = guide ? 'Con guía' : locked ? 'Otra vez' : 'Cantar';
}

function needleAt(d, bad) {
  const n = $('needle');
  n.className = 'on' + (bad ? ' bad' : '');
  // La aguja recorre ±60° del anillo para ±50 cents; arriba es afinada.
  const k = Math.max(-1, Math.min(1, d * 2));
  $('needleWrap').style.transform = `translateX(${(k * 50).toFixed(1)}%)`;
  const g = $('singNeedle');
  g.style.transform = `rotate(${(k * 60).toFixed(1)}deg)`;
  g.classList.toggle('bad', !!bad);
  g.classList.add('on');
}

function onPitch(f) {
  if (f == null) { buf = []; if (!guide) setArc(0); return; }
  const mf = midiOf(f, S().ref);
  const d = distToPc(mf, sTarget);
  if (guide) {
    needleAt(d, Math.abs(d) > 0.2);
    setArc(1 - Math.min(1, Math.abs(d) * 2), Math.abs(d) <= 0.2 ? '' : 'var(--purple)');
    $('heard').innerHTML = `<b>${esc(fn(mf))}</b> <span class="m">· ${d >= 0 ? '+' : ''}${Math.round(d * 100)} cents</span>`;
    return;
  }
  buf.push(mf);
  if (buf.length > 10) buf.shift();
  const stable = Math.max(...buf) - Math.min(...buf) < 0.4;
  if (!stable) buf = buf.slice(-1);
  setArc(buf.length / 10);
  if (buf.length === 10) lock(buf.slice().sort((a, b) => a - b)[5]);
}

// Primera nota estable que cantaste: se compara con la nota pedida.
function lock(mf) {
  endMic();
  locked = true;
  const d = distToPc(mf, sTarget), cents = Math.round(d * 100), ok = Math.abs(d) <= 0.5;
  withGoal(() => store.recordSing(sTarget, ok, Math.abs(cents)));
  needleAt(d, !ok);
  haptic(ok ? 'ok' : 'bad');
  setArc(1, ok ? '' : 'var(--bad)');
  replay($('v-sing').querySelector('.ringWrap'), ok ? 'win' : 'lose');
  const semis = Math.max(1, Math.abs(Math.round(d)));
  $('heard').innerHTML = ok
    ? `<b>${esc(fn(mf))}</b> <span class="m">· ${cents >= 0 ? '+' : ''}${cents} cents · correcto</span>`
    : `<b>${esc(fn(mf))}</b> <span class="m">· ${semis} semitono${semis > 1 ? 's' : ''} ${d > 0 ? 'arriba' : 'abajo'}</span>`;
  $('singRef').disabled = false;
  $('singGuide').disabled = false;
  $('singGoTxt').textContent = 'Otra vez';
  refNote = Math.round(mf - d);
  play([refNote], { ref: S().ref, timbre: 'piano', delay: 0.45 });
}
let refNote = null;

$('singGo').addEventListener('click', toggleMic);
$('singNew').addEventListener('click', newSingTarget);
$('singRef').addEventListener('click', () => refNote != null && play([refNote], { ref: S().ref, timbre: 'piano' }));
$('singGuide').addEventListener('click', () => {
  guide = !guide;
  $('singGuide').setAttribute('aria-pressed', String(guide));
  $('singHint').textContent = guide ? 'Modo guía: canta y centra la aguja' : 'Canta esta nota sin escucharla antes';
  endMic();
});

/* ================= TUTORIAL ================= */
const KEY_SVG = (hl) => `<svg viewBox="0 0 280 150" class="tkb">${[0, 1, 2, 3, 4, 5, 6].map(i => `<rect x="${8 + i * 38}" y="8" width="34" height="134" rx="8" class="${i === hl ? 'on' : 'w'}"/>`).join('')}${[0, 1, 3, 4, 5].map(i => `<rect x="${32 + i * 38}" y="8" width="24" height="80" rx="6" class="b"/>`).join('')}</svg>`;
const TOUR = [
  { t: 'Entrena tu oído absoluto', art: `<img src="icons/icon.svg" alt="" width="132" height="132" class="tIcon">`,
    p: '<p>GotPitch te enseña a reconocer cada nota de oído, sin comparar con otra. Aprendes <b>una nota a la vez</b>, partiendo de las que ya conoces.</p>' },
  { t: 'Escucha y toca la tecla', art: `<div class="tEq"><i></i><i></i><i></i><i></i></div>${KEY_SVG(4)}`,
    p: '<p>Suena una nota y la arena de la placa vibra. Toca en el piano la que crees que es: al acertar, la arena forma la figura de esa nota. Si fallas, te muestra la figura correcta y vuelve a tocar la nota.</p><p>Antes de cada nota suenan unos tonos al azar para borrar la anterior, así no puedes adivinar por intervalos.</p>' },
  { t: 'Tus notas', art: `<div class="tTiles"><div class="ancla"><b>Re</b><span>Ancla</span></div><div class="aprendiendo"><b>Mi♭</b><span>Aprendiendo</span></div><div class="pendiente"><b>Fa♯</b><span>Pendiente</span></div></div>`,
    p: '<p><b>Ancla</b>: las que ya reconoces. <b>Aprendiendo</b>: la nota nueva que estás practicando. <b>Pendiente</b>: las que vienen después.</p><p>Márcalas en <b>Ajustes › Notas</b>: toca una nota para cambiar su estado.</p>' },
  { t: 'Avanza a tu ritmo', art: `<div class="tCard"><div class="tRing"><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="25" class="bg"/><circle cx="30" cy="30" r="25" class="fg" transform="rotate(-90 30 30)"/></svg><b>Mi♭</b></div><div><b>Aprendiendo Mi♭</b><span>15 de 18 aciertos en las últimas 20</span></div></div>`,
    p: `<p>Cuando aciertas <b>${store.NEEDED} de las últimas ${store.WINDOW}</b>, la nota pasa a ser ancla y empiezas con la siguiente.</p><p>Arriba ves tus <b>aciertos seguidos</b> y tu <b>racha de días</b>: cumple tu meta diaria para no perderla.</p>` },
  { t: 'Canciones de referencia', art: `<div class="tWave">${Array.from({ length: 34 }, (_, i) => `<i style="height:${18 + Math.round(Math.abs(Math.sin(i * 1.7) * 52 + Math.sin(i * .6) * 20))}px" class="${i > 11 && i < 23 ? 'in' : ''}"></i>`).join('')}<u></u></div>`,
    p: '<p>Una canción donde la nota se escuche clara, como una nota larga o la primera de un coro. Tras cada acierto suena tu fragmento y luego la nota, para que se te quede grabada.</p>' },
  { t: 'Cómo agregar una', art: `<ol class="tSteps"><li><span><b>Ajustes › Referencias</b> y toca la nota.</span></li><li><span><b>Elegir</b> un audio de tu teléfono.</span></li><li><span><b>Desliza el recuadro</b> sobre el fragmento.</span></li><li><span><b>Toca donde cae la nota</b> para poner la aguja.</span></li></ol>`,
    p: '<p>GotPitch revisa si la nota de la aguja coincide. Si no, <b>Buscar cerca</b> la encuentra por ti. Los audios se quedan solo en tu teléfono.</p>' },
  { t: 'Canta y mide tu avance', art: `<div class="tSing"><div class="tRing2"><b>La</b></div><div class="tChips"><span class="chip"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10.6 2.5c.4 2.6-1 3.9-2.3 5.3C7 9.2 6 10.6 6 12.6A4 4 0 0 0 10 16.5a4 4 0 0 0 4-3.9c0-1.6-.7-2.6-1.4-3.5-.2 1-.8 1.7-1.6 2 .7-2.9.2-6.4-.4-8.6z"/></svg>6</span><span class="chip">3 días</span></div></div>`,
    p: '<p>En <b>Cantar</b> entonas una nota sin escucharla antes y la app te dice qué tan afinado estás.</p><p>En <b>Progreso</b> ves tu precisión por nota, tus días y con qué notas te confundes.</p>' },
];
let tourI = 0;
function openTour() {
  tourI = 0; $('tour').hidden = false; renderTour(0);
}
function closeTour() {
  $('tour').hidden = true;
  if (!store.state.tour) { store.state.tour = true; store.save(); }
}
function renderTour(dir) {
  const s = TOUR[tourI], last = tourI === TOUR.length - 1;
  $('tourArt').innerHTML = s.art;
  $('tourTtl').textContent = s.t;
  $('tourTxt').innerHTML = s.p;
  $('tourCount').textContent = `${tourI + 1} de ${TOUR.length}`;
  $('tourDots').innerHTML = TOUR.map((_, i) => `<i class="${i === tourI ? 'on' : ''}"></i>`).join('');
  $('tourBack').style.visibility = tourI ? 'visible' : 'hidden';
  $('tourNext').textContent = last ? 'Empezar' : 'Siguiente';
  $('tourSkip').style.visibility = last ? 'hidden' : 'visible';
  const b = $('tourBody');
  b.classList.remove('fwd', 'back'); void b.offsetWidth;
  if (dir) b.classList.add(dir > 0 ? 'fwd' : 'back');
}
function tourGo(d) {
  const n = tourI + d;
  if (n >= TOUR.length) return closeTour();
  if (n < 0) return;
  tourI = n; renderTour(d);
}
$('tourNext').addEventListener('click', () => tourGo(1));
$('tourBack').addEventListener('click', () => tourGo(-1));
$('tourSkip').addEventListener('click', closeTour);
$('tourOpen').addEventListener('click', openTour);
{
  let x0 = null;
  $('tour').addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  $('tour').addEventListener('touchend', e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 50) tourGo(dx < 0 ? 1 : -1);
  });
  addEventListener('keydown', e => {
    if ($('tour').hidden) return;
    if (e.key === 'Escape') closeTour();
    else if (e.key === 'ArrowRight') tourGo(1);
    else if (e.key === 'ArrowLeft') tourGo(-1);
  });
}

/* ================= PROGRESO ================= */
let statTab = 'notes';
function renderStats() {
  const st = store.state;
  const tot = st.notes.reduce((a, n) => a + n.n, 0), ok = st.notes.reduce((a, n) => a + n.ok, 0);
  const anchors = st.notes.filter(n => n.status === 'ancla').length;
  const tp = store.todayProgress();
  $('bigStats').innerHTML = [
    [String(tp.streak), `días · mejor ${st.bestDays || tp.streak}`],
    [`${Math.min(tp.count, 999)}/${tp.goal}`, tp.done ? 'meta cumplida' : 'meta de hoy'],
    [String(streak), `aciertos · mejor ${st.best || 0}`],
    [tot ? Math.round((ok / tot) * 100) + '%' : '–', 'precisión'],
  ].map(([b, s]) => `<div><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('');

  $('tiles').innerHTML = st.notes.map((n, pc) => {
    const p = n.n ? Math.round((n.ok / n.n) * 100) + '%' : '—';
    const sing = n.sing.ok ? `<small>canto ±${Math.round(n.sing.abs / n.sing.ok)}¢</small>` : '';
    return `<div class="${n.status}" style="--i:${pc}"><canvas class="fig" data-pc="${pc}" aria-hidden="true"></canvas><div class="tRow"><b>${esc(nm(pc))}</b><span class="mono">${p}${sing ? `<br><small>${sing}</small>` : ''}</span></div></div>`;
  }).join('');
  // Figura de arena de cada nota: completa si es ancla, a medias si la aprendes, suelta si está pendiente.
  requestAnimationFrame(() => $('tiles').querySelectorAll('canvas.fig').forEach(cv => {
    const pc = +cv.dataset.pc, s = st.notes[pc].status;
    drawStatic(cv, pc, s === 'ancla' ? 'formed' : s === 'aprendiendo' ? 'learning' : 'scattered', s === 'aprendiendo' ? '#B36BDB' : null);
  }));

  const cols = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cnt = store.dayCount(k), done = cnt >= S().goal, f = Math.min(1, cnt / S().goal);
    const wd = d.toLocaleDateString('es', { weekday: 'narrow' });
    cols.push(`<div title="${esc(d.toLocaleDateString('es'))}"><em>${cnt || ''}</em><i class="${!cnt ? 'none' : done ? 'done' : ''}" style="--i:${13 - i};height:${cnt ? Math.max(6, Math.round(f * 100)) : 3}%"></i><span>${esc(wd)}</span></div>`);
  }
  $('dayCols').innerHTML = cols.join('');
  $('daysCap').textContent = `Respuestas por día · meta ${S().goal} · menta = cumplida`;

  const top = Object.entries(st.conf).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const mx = top.length ? top[0][1] : 1;
  $('confList').innerHTML = top.length
    ? top.map(([k, c]) => { const [a, b] = k.split('>'); return `<div class="conf"><b>${esc(nm(+a))}</b><span class="lbl">confundida con</span><b>${esc(nm(+b))}</b><div class="bar2"><i style="width:${Math.round((c / mx) * 100)}%"></i></div><em>${c}</em></div>`; }).join('')
    : '<div class="empty">Aún no hay confusiones. ¡Vas muy bien!</div>';
  // Errores por registro (octava), para ver si fallas más en graves o agudos.
  const REG = o => (o <= 3 ? 'grave' : o === 4 ? 'media' : 'aguda');
  const octs = Object.entries(st.oct || {}).map(([o, v]) => [+o, v]).filter(([, v]) => v.n).sort((a, b) => a[0] - b[0]);
  if (octs.length) {
    const worst = octs.reduce((w, x) => (x[1].err / x[1].n > w[1].err / w[1].n ? x : w));
    $('octList').innerHTML = octs.map(([o, v]) => {
      const pct = Math.round((v.err / v.n) * 100);
      return `<div class="oct${o === worst[0] && v.err ? ' worst' : ''}"><b>Octava ${o}</b><span class="lbl">${REG(o)}</span><div class="bar2"><i style="width:${pct}%"></i></div><em class="mono">${pct} %</em></div>`;
    }).join('');
    const wp = Math.round((worst[1].err / worst[1].n) * 100);
    $('octCap').textContent = worst[1].err ? `Te equivocas más en la octava ${worst[0]} (${REG(worst[0])}): ${wp} % de error en ${worst[1].n} respuestas.` : 'Sin errores en ninguna octava. ¡Muy bien!';
  } else {
    $('octList').innerHTML = '';
    $('octCap').textContent = 'Se irá llenando con tus próximas respuestas.';
  }
  $('unlocks').textContent = st.log.length ? st.log.map(e => `${nm(e.pc)} (${e.d})`).join(' · ') : 'Cuando domines una nota nueva aparecerá aquí.';
}
$('statTabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  statTab = b.dataset.t;
  showTab('statTabs', 'p-', statTab);
});

function showTab(groupId, prefix, key) {
  $(groupId).querySelectorAll('button').forEach(x => x.setAttribute('aria-selected', String(x.dataset.t === key)));
  $(groupId).querySelectorAll('button').forEach(x => { const p = $(prefix + x.dataset.t); if (p) p.hidden = x.dataset.t !== key; });
}

/* ================= AJUSTES ================= */
let setTab = 'notas';
$('setTabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  setTab = b.dataset.t;
  showTab('setTabs', 's-', setTab);
  b.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  if (setTab === 'refs') renderRefGrid();
});

function segment(id, options, key, after) {
  const el = $(id);
  el.innerHTML = options.map(([v, l]) => `<button data-v="${v}" aria-pressed="${S()[key] === v}">${l}</button>`).join('');
  el.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    S()[key] = b.dataset.v;
    store.save();
    segment(id, options, key, after);
    after && after();
  };
}

function segmentNum(id, values, key, after) {
  const el = $(id);
  el.innerHTML = values.map(v => `<button data-v="${v}" aria-pressed="${S()[key] === v}">${v}</button>`).join('');
  el.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    S()[key] = +b.dataset.v; store.save();
    segmentNum(id, values, key, after);
    after && after();
  };
}

function renderSettings() {
  $('noteGrid').innerHTML = store.state.notes.map((n, pc) => `<button class="${n.status}" data-pc="${pc}"><b>${esc(nm(pc))}</b><span style="font-size:12px;font-weight:500">${n.status}</span></button>`).join('');
  $('timbreOpts').innerHTML = [['piano', 'Piano'], ['sine', 'Pura'], ['organ', 'Órgano'], ['string', 'Cuerda'], ['random', 'Aleatorio']]
    .map(([v, l]) => `<button data-v="${v}" aria-pressed="${S().timbre === v}">${l}</button>`).join('');
  const [lo, hi] = octRange();
  $('octTxt').textContent = lo === hi ? `Solo ${lo}` : `${lo} a ${hi}`;
  $('octs').innerHTML = [1, 2, 3, 4, 5, 6, 7].map(o => `<button data-o="${o}" class="${o === lo || o === hi ? 'end' : o > lo && o < hi ? 'in' : ''}" aria-label="Octava ${o}">${o}</button>`).join('');
  $('refTxt').textContent = `${S().ref} Hz`;
  segment('namesSeg', [['sol', 'Do Re Mi'], ['let', 'C D E']], 'names', () => { renderSettings(); renderLearnCard(); drawKb(); });
  segment('apSeg', [['system', 'Sistema'], ['dark', 'Oscuro'], ['light', 'Claro']], 'ap', applyAppearance);
  segmentNum('goalSeg', [10, 20, 40, 60], 'goal', () => renderDayChip());
  segment('eraserSeg', [['tones', 'Tonos'], ['noise', 'Ruido'], ['off', 'Nada']], 'eraser');
  for (const k of ['jump', 'block', 'autoNext', 'showAll', 'confirm']) $(k).checked = !!S()[k];
  showTab('setTabs', 's-', setTab);
  if (setTab === 'refs') renderRefGrid();
}

$('noteGrid').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  openStatus(+b.dataset.pc);
});
// Hoja para elegir el estado de una nota: evita cambiarla por un toque de más.
let stPc = null;
function openStatus(pc) {
  stPc = pc;
  const s = store.state.notes[pc].status;
  $('stTitle').textContent = nm(pc);
  $('stOpts').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.s === s)));
  $('stScrim').hidden = $('stSheet').hidden = false;
  requestAnimationFrame(() => drawStatic($('stFig'), pc, s === 'ancla' ? 'formed' : s === 'aprendiendo' ? 'learning' : 'scattered'));
}
function closeStatus() { $('stScrim').hidden = $('stSheet').hidden = true; stPc = null; }
$('stOpts').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || stPc == null) return;
  store.setStatus(stPc, b.dataset.s);
  closeStatus(); renderSettings(); renderLearnCard();
});
$('stCancel').addEventListener('click', closeStatus);
$('stScrim').addEventListener('click', closeStatus);
$('timbreOpts').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  S().timbre = b.dataset.v; store.save(); renderSettings();
  play([midiIn(9, 4)], { ref: S().ref, timbre: stableTimbre() });
});
$('octs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const o = +b.dataset.o;
  let [lo, hi] = octRange();
  if (o < lo) lo = o; else if (o > hi) hi = o;
  else if (o - lo <= hi - o) lo = o; else hi = o;
  S().oMin = lo; S().oMax = hi; store.save(); renderSettings();
});
const stepRef = d => { S().ref = Math.min(480, Math.max(400, S().ref + d)); store.save(); $('refTxt').textContent = `${S().ref} Hz`; };
$('refDown').addEventListener('click', () => stepRef(-1));
$('refUp').addEventListener('click', () => stepRef(1));
for (const k of ['jump', 'block', 'autoNext', 'showAll', 'confirm']) $(k).addEventListener('change', () => { S()[k] = $(k).checked; store.save(); });

$('export').addEventListener('click', async () => {
  const btn = $('export'); btn.disabled = true;
  $('dataMsg').textContent = 'Preparando respaldo…';
  try {
    const { text, songs } = await backup.build();
    const how = await backup.save(text, `gotpitch-${store.today()}.json`);
    const what = songs ? `con ${songs} canci${songs === 1 ? 'ón' : 'ones'}` : 'sin canciones';
    $('dataMsg').textContent = how === 'cancel' ? '' : how === 'shared' ? `Respaldo listo ${what}. Guárdalo en Drive o en Archivos.` : `Respaldo descargado ${what}.`;
  } catch (e) {
    // Último recurso: el progreso al portapapeles (sin audios).
    try { await navigator.clipboard.writeText(JSON.stringify(store.state)); $('dataMsg').textContent = 'No se pudo guardar el archivo; copié tu progreso (sin canciones) al portapapeles.'; }
    catch (_) { $('dataMsg').textContent = 'No se pudo exportar en este dispositivo.'; }
  } finally { btn.disabled = false; }
});
$('import').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  $('dataMsg').textContent = 'Importando…';
  try {
    const songs = await backup.restore(await file.text());
    applyAppearance(); renderSettings(); renderLearnCard();
    streak = store.state.combo || 0; renderCombo(false); renderDayChip();
    $('dataMsg').textContent = songs ? `Datos y ${songs} canci${songs === 1 ? 'ón' : 'ones'} importados.` : 'Datos importados.';
  } catch (err) { $('dataMsg').textContent = 'Ese archivo no es un respaldo válido.'; }
});
let armed = false;
$('reset').addEventListener('click', () => {
  if (!armed) {
    armed = true;
    $('reset').textContent = 'Toca otra vez para confirmar';
    setTimeout(() => { armed = false; $('reset').textContent = 'Borrar todo'; }, 3000);
    return;
  }
  armed = false;
  $('reset').textContent = 'Borrar todo';
  store.reset(); applyAppearance(); renderSettings();
  $('dataMsg').textContent = 'Datos borrados. Tus notas ancla volvieron a Re, Mi, Fa, Sol, La y Si♭.';
});

/* ================= REFERENCIAS ================= */
async function renderRefGrid() {
  let list;
  try { list = await refs.allRefs(); }
  catch (e) { $('refGrid').innerHTML = '<p class="lbl">Este navegador no permite guardar audios.</p>'; return; }
  const by = Object.fromEntries(list.map(r => [r.pc, r]));
  $('refGrid').innerHTML = [...Array(12).keys()].map(pc => {
    const r = by[pc], has = r && r.blob;
    return `<button data-pc="${pc}" class="${has ? 'has' : ''}"><b>${esc(nm(pc))}</b><span>${esc(r && r.label ? r.label : has ? 'con audio' : 'Agregar')}</span></button>`;
  }).join('');
}
$('refGrid').addEventListener('click', e => { const b = e.target.closest('button'); if (b) openRef(+b.dataset.pc); });

let refSel = null, tr = null, ph = null, zCache = null;

async function openRef(pc) {
  refs.stopSegment();
  refSel = pc; tr = null; ph = null;
  let r = null;
  try { r = await refs.getRef(pc); } catch (e) { /* sin IndexedDB */ }
  r = r || {};
  $('refEd').hidden = false;
  $('nav').hidden = true;
  $('refTitle').textContent = 'Referencia de ' + nm(pc);
  $('refLabel').value = r.label || '';
  $('refFileName').textContent = r.fileName || 'Sin audio';
  $('refMsg').textContent = '';
  $('trim').hidden = true;
  $('refEmpty').hidden = !!r.blob;
  $('tMoment').disabled = true;
  $('refDel').disabled = !r.blob && !r.label;
  if (r.blob) await loadTrim();
}

function closeRef() {
  refs.stopSegment();
  ph = null; refSel = null; tr = null;
  $('refEd').hidden = true;
  $('nav').hidden = false;
  renderRefGrid();
}

async function loadTrim() {
  const pc = refSel;
  let r;
  try { r = await refs.getBuffer(pc); }
  catch (e) { $('refMsg').textContent = `No se pudo leer el audio guardado${e.format ? ' (' + e.format + ')' : ''}. Vuelve a elegirlo.`; $('refEmpty').hidden = false; return; }
  if (pc !== refSel || !r.buf) return;
  const D = r.buf.duration;
  const dur = Math.min(Math.max(1, +r.ref.dur || 6), D);
  const start = Math.min(Math.max(0, +r.ref.start || 0), Math.max(0, D - dur));
  tr = { buf: r.buf, start, dur, mark: start + dur / 2, ov: null };
  if (r.ref.mark != null) tr.mark = Math.min(start + dur, Math.max(start, +r.ref.mark));
  zCache = null;
  $('trim').hidden = false;
  $('refEmpty').hidden = true;
  $('tMoment').disabled = false;
  $('refDel').disabled = false;
  $('refDur').max = Math.max(1, Math.min(20, Math.floor(D * 2) / 2));
  $('refDur').value = dur;
  requestAnimationFrame(() => { drawTrim(); analyze(); });
}

function sizeCanvas(cv) {
  const dpr = devicePixelRatio || 1, w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return [w, h, dpr];
}
function drawBars(g, pk, h, color, gapPx, barW) {
  g.fillStyle = color;
  const mid = h / 2;
  for (let i = 0; i < pk.length; i++) { const a = Math.max(2, pk[i] * h * 0.42); g.fillRect(i * (barW + gapPx), mid - a, barW, a * 2); }
}

function drawTrim() {
  if (!tr || $('trim').hidden) return;
  const D = tr.buf.duration, wave = cssColor('--wave'), mint = '#6FF7D8', purple = '#9E44CF', ink = cssColor('--ink');
  const ov = $('ov'), [w, h, dpr] = sizeCanvas(ov);
  if (!w) return;
  const g = ov.getContext('2d');
  g.clearRect(0, 0, w, h);
  const bw = 2 * dpr, gp = 2 * dpr, n = Math.floor(w / (bw + gp));
  if (!tr.ov || tr.ov.length !== n) { const p = analysis.peaks(tr.buf, 0, D, n), m = Math.max(...p) || 1; tr.ov = p.map(v => v / m); }
  drawBars(g, tr.ov, h, wave, gp, bw);
  const x0 = (tr.start / D) * w, ww = Math.max(8 * dpr, (tr.dur / D) * w);
  g.fillStyle = 'rgba(111,247,216,.22)';
  g.beginPath(); g.roundRect(x0, dpr, ww, h - 2 * dpr, 8 * dpr); g.fill();
  g.strokeStyle = mint; g.lineWidth = 2 * dpr; g.stroke();
  g.fillStyle = purple;
  g.fillRect((tr.mark / D) * w - dpr, 0, 2 * dpr, h);

  const zm = $('zm'), [zw, zh] = sizeCanvas(zm), zg = zm.getContext('2d');
  zg.clearRect(0, 0, zw, zh);
  const zb = 3 * dpr, zgp = 2 * dpr, zn = Math.floor(zw / (zb + zgp));
  const key = `${tr.start}|${tr.dur}|${zn}`;
  if (!zCache || zCache.key !== key) { const p = analysis.peaks(tr.buf, tr.start, tr.start + tr.dur, zn), m = Math.max(...p) || 1; zCache = { key, pk: p.map(v => v / m) }; }
  drawBars(zg, zCache.pk, zh, wave, zgp, zb);
  const mx = ((tr.mark - tr.start) / tr.dur) * zw;
  // Barras alrededor de la aguja, en morado.
  zg.fillStyle = purple;
  const mi = Math.round(mx / (zb + zgp));
  for (let i = mi - 1; i <= mi + 1; i++) if (zCache.pk[i] != null) { const a = Math.max(2, zCache.pk[i] * zh * 0.42); zg.fillRect(i * (zb + zgp), zh / 2 - a, zb, a * 2); }
  zg.fillRect(mx - 1.5 * dpr, 0, 3 * dpr, zh);
  zg.beginPath(); zg.arc(mx, 11 * dpr, 9 * dpr, 0, Math.PI * 2); zg.fill();
  if (ph) {
    const at = ph.offset + (audio().currentTime - ph.t);
    if (at >= ph.offset && at <= ph.offset + ph.dur) {
      zg.fillStyle = ink; zg.fillRect(((at - tr.start) / tr.dur) * zw - dpr, 0, 2 * dpr, zh);
      g.fillStyle = ink; g.fillRect((at / D) * w - dpr, 0, 2 * dpr, h);
    }
  }
  $('tRange').textContent = `${fmt(tr.start)} – ${fmt(tr.start + tr.dur)}`;
  $('tMark').textContent = fmt(tr.mark);
  $('tDur').textContent = tr.dur.toFixed(1) + ' s';
}
new ResizeObserver(() => drawTrim()).observe($('zm'));
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => drawTrim());

function animate() {
  drawTrim();
  if (ph && audio().currentTime - ph.t <= ph.dur + 0.05) requestAnimationFrame(animate);
  else { ph = null; drawTrim(); }
}
function setMark(m) {
  const D = tr.buf.duration;
  tr.mark = Math.min(D, Math.max(0, m));
  if (tr.mark < tr.start) tr.start = tr.mark;
  if (tr.mark > tr.start + tr.dur) tr.start = tr.mark - tr.dur;
  tr.start = Math.min(Math.max(0, tr.start), Math.max(0, D - tr.dur));
}
function commitTrim() { if (tr) saveRef({ start: tr.start, dur: tr.dur, mark: tr.mark }); }

function analyze() {
  if (!tr) return;
  const a = analysis.chromaAt(tr.buf, tr.mark, S().ref);
  const sal = a.sal, top = sal.indexOf(1), silent = a.rms < 0.005;
  $('chroma').innerHTML = sal.map((v, i) =>
    `<div class="${i === top && !silent ? 'top' : ''} ${i === refSel ? 'tg' : ''}"><i style="height:calc(${Math.round(v * v * 100)}% - 14px)"></i><span>${esc(nm(i))}</span></div>`).join('');
  const rank = sal.filter(x => x > sal[refSel]).length;
  const c = Math.round(a.cents[refSel]);
  const v = $('verdict'), t = $('verdictTxt');
  if (silent) { v.className = 'verdict'; v.textContent = 'Silencio'; t.textContent = 'No suena nada en la aguja.'; }
  else if (rank === 0) { v.className = 'verdict y'; v.innerHTML = `${SVG('<path d="m5 12 5 5L20 7"/>', 'i14')}Coincide`; t.textContent = `Domina ${nm(refSel)}${a.chroma[refSel] > 0.05 ? `, ${c >= 0 ? '+' : ''}${c} cents` : ''}`; }
  else if (rank === 1 && sal[refSel] >= 0.8) { v.className = 'verdict n'; v.textContent = 'Casi'; t.textContent = `Suena ${nm(refSel)}, pero domina ${nm(top)}`; }
  else { v.className = 'verdict n'; v.textContent = 'No coincide'; t.textContent = `Domina ${nm(top)}`; }
}
let aT = 0;
function analyzeSoon() { const now = performance.now(); if (now - aT > 120) { aT = now; analyze(); } }

let dragOv = null;
const ovTime = e => { const r = $('ov').getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * tr.buf.duration; };
function moveOv(e) {
  const D = tr.buf.duration, rel = tr.mark - tr.start;
  tr.start = Math.min(Math.max(0, ovTime(e) - dragOv), Math.max(0, D - tr.dur));
  tr.mark = tr.start + rel;
  drawTrim();
}
$('ov').addEventListener('pointerdown', e => {
  if (!tr) return;
  $('ov').setPointerCapture(e.pointerId);
  const t = ovTime(e);
  dragOv = t >= tr.start && t <= tr.start + tr.dur ? t - tr.start : tr.dur / 2;
  moveOv(e);
});
$('ov').addEventListener('pointermove', e => { if (dragOv != null) moveOv(e); });
$('ov').addEventListener('pointerup', () => { if (dragOv == null) return; dragOv = null; analyze(); commitTrim(); });

let dragZm = false;
const zmTime = e => { const r = $('zm').getBoundingClientRect(); return tr.start + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * tr.dur; };
$('zm').addEventListener('pointerdown', e => { if (!tr) return; $('zm').setPointerCapture(e.pointerId); dragZm = true; tr.mark = zmTime(e); drawTrim(); analyzeSoon(); });
$('zm').addEventListener('pointermove', e => { if (!dragZm) return; tr.mark = zmTime(e); drawTrim(); analyzeSoon(); });
$('zm').addEventListener('pointerup', () => { if (!dragZm) return; dragZm = false; analyze(); commitTrim(); });

[['nL2', -0.5], ['nL1', -0.05], ['nR1', 0.05], ['nR2', 0.5]].forEach(([id, d]) => $(id).addEventListener('click', () => {
  if (!tr) return; setMark(tr.mark + d); drawTrim(); analyze(); commitTrim();
}));
$('refDur').addEventListener('input', () => {
  if (!tr) return;
  tr.dur = Math.min(+$('refDur').value, tr.buf.duration);
  tr.start = Math.min(tr.start, Math.max(0, tr.buf.duration - tr.dur));
  tr.mark = Math.min(tr.start + tr.dur, Math.max(tr.start, tr.mark));
  drawTrim();
});
$('refDur').addEventListener('change', () => { analyze(); commitTrim(); });
$('tFind').addEventListener('click', () => {
  if (!tr) return;
  setMark(analysis.findNear(tr.buf, tr.mark, refSel, S().ref, 1.5));
  drawTrim(); analyze(); commitTrim();
});
$('tMoment').addEventListener('click', () => {
  if (!tr) return;
  const off = Math.max(0, tr.mark - 0.15);
  const p = refs.playSegment(tr.buf, off, 0.9);
  ph = { t: p.t, offset: off, dur: 0.9 };
  animate();
  play([midiIn(refSel, 4)], { ref: S().ref, timbre: stableTimbre(), delay: 1.15 });
});
$('refPlay').addEventListener('click', () => {
  if (refSel == null) return;
  audio();
  if (!tr) { play([midiIn(refSel, 4)], { ref: S().ref, timbre: stableTimbre() }); return; }
  const p = refs.playSegment(tr.buf, tr.start, tr.dur);
  ph = { t: p.t, offset: tr.start, dur: tr.dur };
  animate();
  play([midiIn(refSel, 4)], { ref: S().ref, timbre: stableTimbre(), delay: tr.dur + 0.35 });
});

async function saveRef(fields) {
  if (refSel == null) return;
  try { await refs.putRef(refSel, fields); $('refDel').disabled = false; }
  catch (e) { $('refMsg').textContent = 'No se pudo guardar en este navegador.'; }
}
$('refLabel').addEventListener('change', () => saveRef({ label: $('refLabel').value.trim() }));
$('refFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || refSel == null) return;
  if (f.size > 60 * 1024 * 1024) { $('refMsg').textContent = 'El archivo es muy grande (máximo 60 MB).'; return; }
  const pc = refSel;
  $('refMsg').textContent = 'Leyendo el audio…';
  try {
    await refs.loadFile(pc, f);
  } catch (err) {
    if (pc !== refSel) return;
    const fmtTxt = err.format && err.format !== 'desconocido' ? ` El archivo en realidad es ${err.format}.` : '';
    $('refMsg').textContent = `No se pudo leer «${f.name}».${fmtTxt} Prueba convertirlo a MP3 o M4A, o recórtalo a menos de 2 minutos.` + (err.detail ? ` (${err.detail})` : '');
    return;
  }
  if (pc !== refSel) return;
  $('refFileName').textContent = f.name;
  $('refMsg').textContent = 'Desliza el recuadro y coloca la aguja donde cae la nota.';
  await loadTrim();
});
$('refDel').addEventListener('click', async () => {
  if (refSel == null) return;
  try { await refs.delRef(refSel); } catch (e) { /* ignorar */ }
  openRef(refSel);
});
$('refClose').addEventListener('click', closeRef);

/* ================= NAVEGACIÓN ================= */
const VIEWS = { learn: 'v-learn', sing: 'v-sing', stats: 'v-stats', settings: 'v-settings' };
const route = { v: 'learn' };
const ORDER = Object.keys(VIEWS);
function go() {
  const v = location.hash.slice(1) in VIEWS ? location.hash.slice(1) : 'learn';
  const dir = ORDER.indexOf(v) - ORDER.indexOf(route.v);
  document.documentElement.style.setProperty('--from', dir > 0 ? '28px' : dir < 0 ? '-28px' : '0px');
  if (v !== route.v) cancelPending();
  route.v = v;
  if (!$('refEd').hidden) closeRef();
  if (!$('doneCard').hidden && v !== 'learn') closeDone();
  if (!$('stSheet').hidden) closeStatus();
  Object.entries(VIEWS).forEach(([k, id]) => {
    $(id).hidden = k !== v;
    const t = $('t-' + k);
    if (k === v) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (v !== 'sing') endMic();
  if (v !== 'learn') hideHit();
  if (v === 'learn') { renderLearnCard(); drawKb(answered); }
  if (v === 'sing') { if (sTarget == null) newSingTarget(); else $('singTarget').textContent = nm(sTarget); }
  if (v === 'stats') { renderStats(); showTab('statTabs', 'p-', statTab); }
  if (v === 'settings') renderSettings();
}
addEventListener('hashchange', go);

// Atrás del sistema (Android): cierra el editor, luego vuelve a Aprender, y desde ahí sale de la app.
if (Cap && Cap.App) {
  Cap.App.addListener('backButton', () => {
    if (!$('tour').hidden) return closeTour();
    if (!$('stSheet').hidden) return closeStatus();
    if (!$('doneCard').hidden) return closeDone();
    if (!$('refEd').hidden) return closeRef();
    if (route.v !== 'learn') { location.hash = '#learn'; return; }
    Cap.App.exitApp();
  });
}

store.load();
streak = store.state.combo || 0;
// Primera vez en este dispositivo: el tutorial.
if (!store.state.tour && !store.state.notes.some(n => n.n > 0)) setTimeout(() => openTour(), 250);
applyAppearance();
go();

// La app instalada carga la versión de GitHub Pages: el service worker la guarda para usarla sin conexión.
if ('serviceWorker' in navigator && location.protocol === 'https:' && location.hostname !== 'localhost') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
