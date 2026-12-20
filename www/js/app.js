import { noteName, fullName, midiOf, distToPc } from './notes.js';
import { play, audio, TIMBRES } from './audio.js';
import { startMic } from './pitch.js';
import * as store from './store.js';
import * as refs from './refs.js';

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

/* Referencias de acierto */
let refSel = null;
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
  refSel = pc;
  let r = null;
  try { r = await refs.getRef(pc); } catch (e) { /* sin IndexedDB */ }
  r = r || {};
  $('refEd').hidden = false;
  $('refTitle').textContent = 'Referencia de ' + nm(pc);
  $('refLabel').value = r.label || '';
  $('refStart').value = r.start ?? 0;
  $('refDur').value = r.dur ?? 6;
  $('refFileName').textContent = r.fileName || 'Sin audio';
  $('refMsg').textContent = '';
  renderRefGrid();
  $('refEd').scrollIntoView({ block: 'nearest' });
}
async function saveRef(fields) {
  if (refSel == null) return;
  try { await refs.putRef(refSel, fields); renderRefGrid(); }
  catch (e) { $('refMsg').textContent = 'No se pudo guardar en este navegador.'; }
}
$('refGrid').addEventListener('click', e => { const b = e.target.closest('button'); if (b) openRef(+b.dataset.pc); });
$('refLabel').addEventListener('change', () => saveRef({ label: $('refLabel').value.trim() }));
$('refStart').addEventListener('change', () => { const v = Math.max(0, +$('refStart').value || 0); $('refStart').value = v; saveRef({ start: v }); });
$('refDur').addEventListener('change', () => { const v = Math.min(20, Math.max(1, +$('refDur').value || 6)); $('refDur').value = v; saveRef({ dur: v }); });
$('refFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (f.size > 40 * 1024 * 1024) { $('refMsg').textContent = 'El archivo es muy grande (máximo 40 MB).'; return; }
  await saveRef({ blob: f, fileName: f.name });
  $('refFileName').textContent = f.name;
  $('refMsg').textContent = 'Audio guardado. Ajusta el inicio y la duración, y toca «Escuchar».';
});
$('refPlay').addEventListener('click', async () => {
  if (refSel == null) return;
  audio();
  try {
    const r = await refs.playRef(refSel);
    if (!r.ms) $('refMsg').textContent = 'Esta nota aún no tiene audio. Solo suena la nota.';
    play([midiIn(refSel, 4)], { ref: S().ref, timbre: S().timbre === 'random' ? 'piano' : S().timbre, delay: r.ms ? r.ms / 1000 + 0.35 : 0 });
  } catch (e) { $('refMsg').textContent = 'No se pudo leer ese audio. Prueba con MP3, M4A o WAV.'; }
});
$('refDel').addEventListener('click', async () => {
  if (refSel == null) return;
  try { await refs.delRef(refSel); } catch (e) { /* ignorar */ }
  openRef(refSel);
});
$('refClose').addEventListener('click', () => { refSel = null; $('refEd').hidden = true; renderRefGrid(); });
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
