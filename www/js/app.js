import { noteName, fullName, midiOf, distToPc } from './notes.js';
import { play, audio, TIMBRES } from './audio.js';
import { startMic } from './pitch.js';
import * as store from './store.js';
import * as refs from './refs.js';
import * as analysis from './analysis.js';

const $ = id => document.getElementById(id);
const S = () => store.state.settings;
const nm = pc => noteName(pc, S().names);
const fn = midi => fullName(midi, S().names);
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const WH = [0, 2, 4, 5, 7, 9, 11];
const BL = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };
const STATUS_TXT = { ancla: 'ancla', aprendiendo: 'aprendiendo', pendiente: 'pendiente' };

function toast(text, ms = 3200) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.id);
  toast.id = setTimeout(() => (t.hidden = true), ms);
}

const timbre = () => (S().timbre === 'random' ? TIMBRES[rnd(0, 3)] : S().timbre);
const octRange = () => [Math.min(S().oMin, S().oMax), Math.max(S().oMin, S().oMax)];
const midiIn = (pc, oct) => 12 * (oct + 1) + pc;

/* ================= APRENDER ================= */
let cur = null;      // { pc, midi, timbre }
let answered = false, t0 = 0, last = null, picked = null, streak = 0;

function renderLearnHead() {
  const st = store.state, L = st.learning;
  const anchors = st.notes.map((n, pc) => (n.status === 'ancla' ? pc : -1)).filter(x => x >= 0);
  const pending = st.notes.filter(n => n.status === 'pendiente').length;
  let left;
  if (L != null) {
    const h = st.notes[L].hist, ok = h.reduce((a, b) => a + b, 0);
    const pips = Array.from({ length: store.WINDOW }, (_, i) => `<i class="${i < h.length ? (h[i] ? 'y' : 'n') : ''}"></i>`).join('');
    left = `<div><div class="lbl">Aprendiendo</div><div class="name">${esc(nm(L))}</div></div>
      <div class="prog"><div class="lbl">${ok} de ${store.NEEDED} aciertos en las últimas ${store.WINDOW}</div><div class="pips">${pips}</div>
      <button class="listen" id="listen">Escuchar ${esc(nm(L))}</button></div>`;
  } else if (!pending) {
    left = `<div><div class="lbl">Todas las notas</div><div class="name">12 de 12</div></div>`;
  } else {
    left = `<div><div class="lbl">Practicando tus notas ancla</div><div class="name">${anchors.length} de 12</div></div>`;
  }
  $('learnHead').innerHTML = left + `<div class="anchors">${anchors.map(pc => `<span>${esc(nm(pc))}</span>`).join('')}</div>`;
  const b = $('listen');
  if (b) b.onclick = familiarize;
  const showChooser = L == null && pending > 0;
  $('chooser').hidden = !showChooser;
  if (showChooser) {
    $('choices').innerHTML = st.notes.map((n, pc) => (n.status === 'pendiente' ? `<button data-pc="${pc}">${esc(nm(pc))}</button>` : '')).join('');
  }
}

$('choices').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  store.setLearning(+b.dataset.pc);
  renderLearnHead(); drawKb();
  familiarize();
});

// Toca la nota en aprendizaje en tres octavas para memorizarla.
function familiarize() {
  const L = store.state.learning;
  if (L == null) return;
  const [lo, hi] = octRange();
  const octs = [];
  for (let o = Math.max(lo, 3); o <= Math.min(hi, 5); o++) octs.push(o);
  if (!octs.length) octs.push(4);
  octs.forEach((o, i) => play([midiIn(L, o)], { ref: S().ref, timbre: S().timbre === 'random' ? 'piano' : S().timbre, delay: i * 1.1 }));
  $('msg').textContent = `Así suena ${nm(L)}`;
  $('sub').textContent = `En ${octs.length} octavas. Cuando quieras, toca «${cur ? 'Siguiente' : 'Empezar'}».`;
}

function pool() {
  return S().showAll ? [...Array(12).keys()] : store.poolPcs();
}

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
  const lab = pc => `<span>${esc(nm(pc))}</span><i class="dot"></i>`;
  let h = '';
  WH.forEach((pc, i) => (h += `<button class="wk ${cls(pc)}" data-pc="${pc}" style="left:calc(${i * w}% + 2px)" aria-label="${esc(nm(pc))}">${lab(pc)}</button>`));
  Object.entries(BL).forEach(([pc, i]) => (h += `<button class="bk ${cls(+pc)}" data-pc="${pc}" style="left:calc(${i * w}% - ${w * 0.31}%)" aria-label="${esc(nm(+pc))}">${lab(+pc)}</button>`));
  $('kb').innerHTML = h;
}

function newRound() {
  const pc = store.pickTarget(last);
  if (pc == null) { toast('Marca al menos una nota como ancla o aprendiendo en Ajustes'); return; }
  cur = { pc, midi: pickMidi(pc), timbre: timbre() };
  last = pc; lastMidi = cur.midi; answered = false; picked = null;
  if (S().block && blockRes.length >= BLOCK) blockRes = [];
  $('replay').disabled = false;
  $('next').textContent = 'Siguiente';
  $('msg').textContent = S().block ? `¿Qué nota es? (${blockRes.length + 1} de ${BLOCK})` : '¿Qué nota es?';
  $('sub').textContent = { tones: 'Primero una ráfaga de tonos, luego la nota', noise: 'Primero suena ruido, luego la nota' }[S().eraser] || 'Toca la tecla';
  drawKb();
  const wait = play([cur.midi], { ref: S().ref, timbre: cur.timbre, eraser: S().eraser });
  t0 = performance.now() + wait;
}

// Octava para la nota. Con saltos grandes, queda al menos a 7 semitonos de la anterior.
let lastMidi = null;
function pickMidi(pc) {
  const [lo, hi] = octRange();
  const all = [];
  for (let o = lo; o <= hi; o++) all.push(midiIn(pc, o));
  let opts = all;
  if (S().jump && lastMidi != null) {
    const far = all.filter(m => Math.abs(m - lastMidi) >= 7);
    if (far.length) opts = far;
    else opts = [all.reduce((a, b) => (Math.abs(b - lastMidi) > Math.abs(a - lastMidi) ? b : a))];
  }
  return opts[rnd(0, opts.length - 1)];
}

/* Resultados por ronda */
const BLOCK = 10;
let blockRes = [], blockDone = [];

function answerBlock(pc, ms) {
  const ok = pc === cur.pc;
  const done = store.recordAnswer(cur.pc, pc, ms);
  if (done) { store.promote(cur.pc); blockDone.push(cur.pc); }
  blockRes.push({ midi: cur.midi, pc, ok });
  $('msg').textContent = `Respuesta guardada (${blockRes.length} de ${BLOCK})`;
  $('sub').textContent = '';
  if (blockRes.length < BLOCK) {
    setTimeout(() => { if (answered && location.hash !== '#sing') newRound(); }, 450);
    return;
  }
  // Fin de la ronda: ahora sí, los resultados.
  const hits = blockRes.filter(r => r.ok).length;
  const run = blockRes.reduce((a, r) => (r.ok ? a + 1 : 0), 0);
  streak = run;
  if (streak > store.state.best) { store.state.best = streak; store.save(); }
  $('msg').textContent = `Ronda: ${hits} de ${BLOCK}`;
  $('sub').innerHTML = `<span class="sum">${blockRes.map(r => r.ok
    ? `<span class="y">${esc(fn(r.midi))}</span>`
    : `<span class="n">${esc(fn(r.midi))} <small>marcaste ${esc(nm(r.pc))}</small></span>`).join('')}</span>`;
  $('next').textContent = 'Nueva ronda';
  $('replay').disabled = true;
  cur = null;
  drawKb();
  renderLearnHead();
  if (blockDone.length) toast(`¡Dominaste ${blockDone.map(nm).join(' y ')}! Ahora es nota ancla. Elige la siguiente.`, 5000);
  blockDone = [];
}

function answer(pc) {
  answered = true; picked = pc;
  const ms = Math.max(0, performance.now() - t0);
  if (S().block) return answerBlock(pc, ms);
  const ok = pc === cur.pc;
  const done = store.recordAnswer(cur.pc, pc, ms);
  streak = ok ? streak + 1 : 0;
  if (streak > store.state.best) { store.state.best = streak; store.save(); }
  drawKb(true);
  $('msg').textContent = ok ? '¡Correcto!' : `Era ${nm(cur.pc)}`;
  $('sub').textContent = ok
    ? `${fn(cur.midi)} · ${(ms / 1000).toFixed(1)} s · racha ${streak}`
    : `Marcaste ${nm(pc)}. Escucha otra vez ${nm(cur.pc)}…`;
  if (!ok) setTimeout(() => play([cur.midi], { ref: S().ref, timbre: cur.timbre }), 700);
  if (done) {
    const L = cur.pc;
    store.promote(L);
    toast(`¡Dominaste ${nm(L)}! Ahora es una nota ancla. Elige la siguiente.`, 5000);
  }
  renderLearnHead();
  const c = cur;
  const go = ms => { if (ok && S().autoNext && !done) setTimeout(() => { if (answered && cur === c && location.hash !== '#sing') newRound(); }, ms); };
  if (ok && S().confirm) confirmHit(c).then(ms => go(ms + 400));
  else go(1100);
}

// Confirmación de acierto: tu fragmento de referencia y luego la misma nota.
async function confirmHit(c) {
  let r = { ms: 0, ref: null };
  try { r = await refs.playRef(c.pc); } catch (e) { /* audio ilegible: solo la nota */ }
  const gap = r.ms ? r.ms / 1000 + 0.35 : 0.15;
  play([c.midi], { ref: S().ref, timbre: c.timbre, delay: gap });
  if (r.ref && r.ref.label && cur === c) $('sub').textContent += ` · ♪ ${r.ref.label}`;
  return gap * 1000 + 1600;
}

$('kb').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const pc = +b.dataset.pc;
  if (!cur || answered) {
    // Sin pregunta activa: la tecla solo suena.
    play([midiIn(pc, 4)], { ref: S().ref, timbre: S().timbre === 'random' ? 'piano' : S().timbre });
    return;
  }
  if (!pool().includes(pc)) return;
  answer(pc);
});
$('next').addEventListener('click', newRound);
$('replay').addEventListener('click', () => cur && play([cur.midi], { ref: S().ref, timbre: cur.timbre }));
document.addEventListener('keydown', e => {
  if (e.target.matches('input,select') || location.hash.slice(1) && location.hash !== '#learn') return;
  if (e.code === 'Space') { e.preventDefault(); cur && !answered ? play([cur.midi], { ref: S().ref, timbre: cur.timbre }) : newRound(); }
});

/* ================= CANTAR ================= */
let sTarget = null, stopMic = null, buf = [], heardRef = false;

function newSingTarget() {
  const P = store.poolPcs();
  const choices = P.length > 1 ? P.filter(pc => pc !== sTarget) : P;
  sTarget = choices.length ? choices[rnd(0, choices.length - 1)] : rnd(0, 11);
  heardRef = false;
  $('singTarget').textContent = nm(sTarget);
  $('singRes').textContent = '';
  $('heard').textContent = 'Toca «Cantar» y sostén la nota';
  $('needle').classList.remove('on');
  $('singGo').textContent = 'Cantar';
}

async function toggleMic() {
  if (stopMic) return endMic();
  audio();
  buf = [];
  $('singRes').textContent = '';
  try {
    stopMic = await startMic(onPitch);
  } catch (e) {
    stopMic = null;
    $('heard').textContent = 'No se pudo abrir el micrófono. Permite el acceso en tu navegador (en la vista dentro de la app de Claude está bloqueado).';
    return;
  }
  $('singGo').textContent = 'Detener';
  $('heard').textContent = heardRef ? 'Modo guía: ajusta hasta quedar en verde' : 'Escuchando…';
}

function endMic() {
  if (stopMic) stopMic();
  stopMic = null;
  $('singGo').textContent = heardRef ? 'Practicar con guía' : 'Cantar';
}

function onPitch(f) {
  if (f == null) { buf = []; if (!heardRef) $('needle').classList.remove('on'); return; }
  const mf = midiOf(f, S().ref);
  const d = distToPc(mf, sTarget);
  if (heardRef) {
    // Modo guía: aguja en vivo.
    const n = $('needle');
    n.classList.add('on');
    n.style.left = 50 + Math.max(-1, Math.min(1, d)) * 50 + '%';
    $('heard').textContent = `${fn(mf)} · ${d >= 0 ? '+' : ''}${Math.round(d * 100)} cents`;
    return;
  }
  buf.push(mf);
  if (buf.length > 10) buf.shift();
  $('heard').textContent = 'Escuchando… sostén la nota';
  if (buf.length === 10 && Math.max(...buf) - Math.min(...buf) < 0.4) lock(buf.slice().sort((a, b) => a - b)[5]);
}

// Primera nota estable que cantaste: se compara con la nota pedida.
function lock(mf) {
  endMic();
  const d = distToPc(mf, sTarget), cents = Math.round(d * 100), ok = Math.abs(d) <= 0.5;
  store.recordSing(sTarget, ok, Math.abs(cents));
  const n = $('needle');
  n.classList.add('on');
  n.style.left = 50 + Math.max(-1, Math.min(1, d)) * 50 + '%';
  $('heard').textContent = `Cantaste ${fn(mf)}`;
  const semis = Math.round(d);
  $('singRes').textContent = ok
    ? `¡Bien! ${nm(sTarget)} con ${cents >= 0 ? '+' : ''}${cents} cents. Ahora suena la referencia.`
    : `Te fuiste ${Math.abs(semis) || 1} semitono${Math.abs(semis) > 1 ? 's' : ''} ${d > 0 ? 'arriba' : 'abajo'} (${cents >= 0 ? '+' : ''}${cents} cents). Escucha la referencia.`;
  heardRef = true;
  $('singGo').textContent = 'Practicar con guía';
  setTimeout(() => play([Math.round(mf - d)], { ref: S().ref, timbre: 'piano' }), 500);
}

$('singGo').addEventListener('click', toggleMic);
$('singNew').addEventListener('click', () => { endMic(); newSingTarget(); });

/* ================= PROGRESO ================= */
function renderStats() {
  const st = store.state;
  const tot = st.notes.reduce((a, n) => a + n.n, 0), ok = st.notes.reduce((a, n) => a + n.ok, 0);
  const sn = st.notes.reduce((a, n) => a + n.sing.n, 0), sok = st.notes.reduce((a, n) => a + n.sing.ok, 0);
  const anchors = st.notes.filter(n => n.status === 'ancla').length;
  const big = [
    [anchors + ' / 12', 'notas ancla'],
    [tot, 'respuestas'],
    [tot ? Math.round((ok / tot) * 100) + '%' : '–', 'precisión'],
    [sn ? Math.round((sok / sn) * 100) + '%' : '–', 'canto correcto'],
    [st.best, 'mejor racha'],
  ];
  $('bigStats').innerHTML = big.map(([b, s]) => `<div><b>${esc(b)}</b><span>${s}</span></div>`).join('');

  $('noteRows').innerHTML = st.notes.map((n, pc) => {
    const p = n.n ? n.ok / n.n : 0;
    const sing = n.sing.ok ? `±${Math.round(n.sing.abs / n.sing.ok)}¢` : '';
    const extra = [n.n ? `${Math.round(p * 100)}% · ${n.n}` : 'sin datos', sing].filter(Boolean).join('<br>');
    return `<div class="row"><span>${esc(nm(pc))}</span><span class="st ${n.status}">${STATUS_TXT[n.status]}</span><div class="bar"><i style="width:${Math.round(p * 100)}%"></i></div><em>${extra}</em></div>`;
  }).join('');

  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const v = st.days[k];
    const lbl = d.toLocaleDateString('es', { weekday: 'short', day: 'numeric' });
    days.push(`<div class="day"><span>${esc(lbl)}</span><div class="bar"><i style="width:${v && v.n ? Math.round((v.ok / v.n) * 100) : 0}%"></i></div><em>${v ? `${v.n ? Math.round((v.ok / v.n) * 100) + '% · ' + v.n : ''}${v.sn ? ' ♪' + v.sn : ''}` : '—'}</em></div>`);
  }
  $('days').innerHTML = days.join('');

  const top = Object.entries(st.conf).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $('conf').textContent = top.length
    ? top.map(([k, c]) => { const [a, b] = k.split('>'); return `${nm(+a)} → ${nm(+b)} (${c})`; }).join(' · ')
    : 'Aún no hay confusiones registradas.';
  $('unlocks').textContent = st.log.length
    ? st.log.map(e => `${nm(e.pc)} (${e.d})`).join(' · ')
    : 'Cuando domines una nota nueva aparecerá aquí.';
}

/* ================= AJUSTES ================= */
const FIELDS = ['timbre', 'oMin', 'oMax', 'ref', 'names', 'eraser', 'jump', 'confirm', 'block', 'showAll', 'autoNext'];
for (let o = 1; o <= 7; o++) { $('oMin').add(new Option('Octava ' + o, o)); $('oMax').add(new Option('Octava ' + o, o)); }

function fillSettings() {
  FIELDS.forEach(f => { const el = $(f); if (el.type === 'checkbox') el.checked = !!S()[f]; else el.value = S()[f]; });
  renderNoteGrid();
  renderRefGrid();
}

/* Referencias de acierto: editor con línea de tiempo, recuadro de fragmento y aguja */
let refSel = null, tr = null, ph = null, zCache = null;
const fmt = s => { const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };

async function renderRefGrid() {
  let list;
  try { list = await refs.allRefs(); }
  catch (e) { $('refGrid').innerHTML = '<p class="dim">Este navegador no permite guardar audios.</p>'; return; }
  const by = Object.fromEntries(list.map(r => [r.pc, r]));
  $('refGrid').innerHTML = [...Array(12).keys()].map(pc => {
    const r = by[pc], has = r && r.blob;
    const txt = r && r.label ? r.label : has ? 'con audio' : 'sin referencia';
    return `<button data-pc="${pc}" class="${has ? 'has' : ''} ${pc === refSel ? 'sel' : ''}"><b>${esc(nm(pc))}</b><span>${esc(txt)}</span></button>`;
  }).join('');
}

async function openRef(pc) {
  refs.stopSegment();
  refSel = pc; tr = null; ph = null;
  let r = null;
  try { r = await refs.getRef(pc); } catch (e) { /* sin IndexedDB */ }
  r = r || {};
  $('refEd').hidden = false;
  $('refTitle').textContent = 'Referencia de ' + nm(pc);
  $('refLabel').value = r.label || '';
  $('refFileName').textContent = r.fileName || 'Sin audio';
  $('refMsg').textContent = '';
  $('trim').hidden = true;
  renderRefGrid();
  $('refEd').scrollIntoView({ block: 'nearest' });
  await loadTrim();
}

async function loadTrim() {
  const pc = refSel;
  let r;
  try { r = await refs.getBuffer(pc); }
  catch (e) { $('refMsg').textContent = `No se pudo leer el audio guardado${e.format ? ' (' + e.format + ')' : ''}. Vuelve a elegirlo.`; return; }
  if (pc !== refSel || !r.buf) return;
  const D = r.buf.duration;
  const dur = Math.min(Math.max(1, +r.ref.dur || 6), D);
  const start = Math.min(Math.max(0, +r.ref.start || 0), Math.max(0, D - dur));
  tr = { buf: r.buf, start, dur, mark: start + dur / 2, ov: null };
  if (r.ref.mark != null) tr.mark = Math.min(start + dur, Math.max(start, +r.ref.mark));
  zCache = null;
  $('trim').hidden = false;
  $('refDur').max = Math.max(1, Math.min(20, Math.floor(D * 2) / 2));
  $('refDur').value = dur;
  $('tTotal').textContent = fmt(D);
  drawTrim();
  analyze();
}

function sizeCanvas(cv) {
  const dpr = devicePixelRatio || 1, w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return [w, h, dpr];
}
function drawWave(g, pk, h, color) {
  g.fillStyle = color;
  const mid = h / 2;
  for (let x = 0; x < pk.length; x++) { const a = Math.max(1, pk[x] * h * 0.46); g.fillRect(x, mid - a, 1, a * 2); }
}

function drawTrim() {
  if (!tr || $('trim').hidden) return;
  const D = tr.buf.duration;
  const ov = $('ov'), [w, h, dpr] = sizeCanvas(ov);
  if (!w) return;
  const g = ov.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (!tr.ov || tr.ov.length !== w) tr.ov = analysis.peaks(tr.buf, 0, D, w);
  drawWave(g, tr.ov, h, '#5c5650');
  const x0 = (tr.start / D) * w, bw = Math.max(4, (tr.dur / D) * w);
  g.fillStyle = 'rgba(255,90,78,.28)';
  g.fillRect(x0, 0, bw, h);
  g.strokeStyle = '#ff5a4e'; g.lineWidth = 2 * dpr;
  g.strokeRect(x0 + dpr, dpr, bw - 2 * dpr, h - 2 * dpr);
  g.fillStyle = '#fff';
  g.fillRect((tr.mark / D) * w - dpr, 0, 2 * dpr, h);

  const zm = $('zm'), [zw, zh] = sizeCanvas(zm), zg = zm.getContext('2d');
  zg.clearRect(0, 0, zw, zh);
  const key = `${tr.start}|${tr.dur}|${zw}`;
  if (!zCache || zCache.key !== key) zCache = { key, pk: analysis.peaks(tr.buf, tr.start, tr.start + tr.dur, zw) };
  drawWave(zg, zCache.pk, zh, '#b8b0a6');
  zg.fillStyle = '#4a4540';
  for (let s = Math.ceil(tr.start); s < tr.start + tr.dur; s++) zg.fillRect(((s - tr.start) / tr.dur) * zw, zh - 10 * dpr, dpr, 10 * dpr);
  const mx = ((tr.mark - tr.start) / tr.dur) * zw;
  zg.fillStyle = '#ff5a4e';
  zg.fillRect(mx - 1.5 * dpr, 0, 3 * dpr, zh);
  zg.beginPath(); zg.arc(mx, 9 * dpr, 8 * dpr, 0, Math.PI * 2); zg.fill();

  if (ph) {
    const at = ph.offset + (audio().currentTime - ph.t);
    if (at >= ph.offset && at <= ph.offset + ph.dur) {
      zg.fillStyle = '#fff'; zg.fillRect(((at - tr.start) / tr.dur) * zw - dpr, 0, 2 * dpr, zh);
      g.fillStyle = '#fff'; g.fillRect((at / D) * w - dpr, 0, 2 * dpr, h);
    }
  }
  $('tRange').textContent = `${fmt(tr.start)} – ${fmt(tr.start + tr.dur)}`;
  $('tMark').textContent = fmt(tr.mark);
  $('tDur').textContent = tr.dur.toFixed(1) + ' s';
}
new ResizeObserver(() => drawTrim()).observe($('ov'));

function animate() {
  drawTrim();
  if (ph && audio().currentTime - ph.t <= ph.dur + 0.05) requestAnimationFrame(animate);
  else { ph = null; drawTrim(); }
}

// Mueve la aguja; si sale del fragmento, el fragmento la sigue.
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
  const max = Math.max(...a.chroma) || 1;
  const top = a.chroma.indexOf(Math.max(...a.chroma));
  $('chroma').innerHTML = a.chroma.map((v, i) =>
    `<div class="${i === top && a.rms >= 0.005 ? 'top' : ''} ${i === refSel ? 'tg' : ''}"><i style="height:calc(${Math.round((v / max) * 100)}% - 18px)"></i><span>${esc(nm(i))}</span></div>`).join('');
  const v = $('verdict');
  const rank = [...a.chroma.keys()].sort((x, y) => a.chroma[y] - a.chroma[x]).indexOf(refSel);
  const c = Math.round(a.cents[top]);
  if (a.rms < 0.005) { v.className = 'verdict'; v.textContent = 'Silencio en la aguja.'; }
  else if (top === refSel) { v.className = 'verdict y'; v.textContent = `Coincide: en la aguja domina ${nm(top)} (${c >= 0 ? '+' : ''}${c} cents con La = ${S().ref} Hz).`; }
  else if (rank === 1) { v.className = 'verdict n'; v.textContent = `Casi: ${nm(refSel)} suena, pero domina ${nm(top)}. Mueve la aguja o usa «Buscar la nota cerca».`; }
  else { v.className = 'verdict n'; v.textContent = `En la aguja domina ${nm(top)}, no ${nm(refSel)}.`; }
}
let aT = 0;
function analyzeSoon() { const now = performance.now(); if (now - aT > 120) { aT = now; analyze(); } }

// Recuadro de la canción completa: arrastrar para mover el fragmento.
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

// Vista ampliada: tocar o arrastrar para colocar la aguja.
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

const refTimbre = () => (S().timbre === 'random' ? 'piano' : S().timbre);
$('tMoment').addEventListener('click', () => {
  if (!tr) return;
  const off = Math.max(0, tr.mark - 0.15);
  const p = refs.playSegment(tr.buf, off, 0.9);
  ph = { t: p.t, offset: off, dur: 0.9 };
  animate();
  play([midiIn(refSel, 4)], { ref: S().ref, timbre: refTimbre(), delay: 1.15 });
});
$('refPlay').addEventListener('click', () => {
  if (refSel == null) return;
  audio();
  if (!tr) {
    $('refMsg').textContent = 'Esta nota aún no tiene audio. Solo suena la nota.';
    play([midiIn(refSel, 4)], { ref: S().ref, timbre: refTimbre() });
    return;
  }
  const p = refs.playSegment(tr.buf, tr.start, tr.dur);
  ph = { t: p.t, offset: tr.start, dur: tr.dur };
  animate();
  play([midiIn(refSel, 4)], { ref: S().ref, timbre: refTimbre(), delay: tr.dur + 0.35 });
});

async function saveRef(fields) {
  if (refSel == null) return;
  try { await refs.putRef(refSel, fields); renderRefGrid(); }
  catch (e) { $('refMsg').textContent = 'No se pudo guardar en este navegador.'; }
}
$('refGrid').addEventListener('click', e => { const b = e.target.closest('button'); if (b) openRef(+b.dataset.pc); });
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
    $('refMsg').textContent = `No se pudo leer «${f.name}».${fmtTxt} Prueba convertirlo a MP3 o M4A con otra app, o recórtalo a menos de 2 minutos.` + (err.detail ? ` (${err.detail})` : '');
    return;
  }
  if (pc !== refSel) return;
  renderRefGrid();
  $('refFileName').textContent = f.name;
  $('refMsg').textContent = 'Arrastra el recuadro hasta la parte que quieres y coloca la aguja donde cae la nota.';
  await loadTrim();
});
$('refDel').addEventListener('click', async () => {
  if (refSel == null) return;
  try { await refs.delRef(refSel); } catch (e) { /* ignorar */ }
  openRef(refSel);
});
$('refClose').addEventListener('click', () => { refs.stopSegment(); ph = null; refSel = null; tr = null; $('refEd').hidden = true; renderRefGrid(); });
function renderNoteGrid() {
  $('noteGrid').innerHTML = store.state.notes.map((n, pc) => `<button class="${n.status}" data-pc="${pc}"><b>${esc(nm(pc))}</b><span>${STATUS_TXT[n.status]}</span></button>`).join('');
}
$('noteGrid').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const pc = +b.dataset.pc, s = store.state.notes[pc].status;
  store.setStatus(pc, s === 'pendiente' ? 'aprendiendo' : s === 'aprendiendo' ? 'ancla' : 'pendiente');
  renderNoteGrid();
});
FIELDS.forEach(f => $(f).addEventListener('change', () => {
  const el = $(f);
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (f === 'oMin' || f === 'oMax') v = +v;
  if (f === 'ref') { v = Math.min(480, Math.max(400, +v || 440)); el.value = v; }
  S()[f] = v;
  store.save();
  if (f === 'names') { renderNoteGrid(); renderRefGrid(); }
}));

$('export').addEventListener('click', async () => {
  const text = JSON.stringify(store.state, null, 1);
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch (e) { /* sin portapapeles */ }
  if (copied) { $('dataMsg').textContent = 'Respaldo copiado al portapapeles. Pégalo en una nota para guardarlo.'; return; }
  try {
    const blob = new Blob([text], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gotpitch-${store.today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    $('dataMsg').textContent = 'Respaldo descargado.';
  } catch (e) {
    try { await navigator.clipboard.writeText(text); $('dataMsg').textContent = 'Respaldo copiado al portapapeles.'; }
    catch (e2) { $('dataMsg').textContent = 'No se pudo exportar en este dispositivo.'; }
  }
});
$('import').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try { store.importJSON(await file.text()); fillSettings(); $('dataMsg').textContent = 'Datos importados.'; }
  catch (err) { $('dataMsg').textContent = 'Ese archivo no es un respaldo válido.'; }
  e.target.value = '';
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
  store.reset(); fillSettings();
  $('dataMsg').textContent = 'Datos borrados. Tus notas ancla volvieron a Re, Mi, Fa, Sol, La y Si♭.';
});

/* ================= NAVEGACIÓN ================= */
const VIEWS = ['learn', 'sing', 'stats', 'settings'];
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'learn';
  VIEWS.forEach(x => {
    $('v-' + x).hidden = x !== v;
    const t = $('t-' + x);
    if (x === v) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (v !== 'sing') endMic();
  if (v === 'learn') { renderLearnHead(); drawKb(answered); }
  if (v === 'sing' && sTarget == null) newSingTarget();
  if (v === 'sing' && sTarget != null) $('singTarget').textContent = nm(sTarget);
  if (v === 'stats') renderStats();
  if (v === 'settings') fillSettings();
  window.scrollTo(0, 0);
}
addEventListener('hashchange', route);

store.load();
route();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
