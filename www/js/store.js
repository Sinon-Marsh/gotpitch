// Estado persistente: ajustes, estado de cada nota, historial.
const KEY = 'oidoAbsoluto.v1';
export const WINDOW = 20;   // respuestas recientes que cuentan para desbloquear
export const NEEDED = 18;   // aciertos necesarios dentro de esa ventana

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ANCHORS = [2, 4, 5, 7, 9, 10]; // Re, Mi, Fa, Sol, La, Si♭

function fresh() {
  return {
    v: 1,
    settings: { names: 'sol', ref: 440, timbre: 'piano', oMin: 3, oMax: 5, eraser: 'tones', jump: true, confirm: true, block: false, showAll: false, autoNext: true, ap: 'system', goal: 20 },
    notes: Array.from({ length: 12 }, (_, pc) => ({
      status: ANCHORS.includes(pc) ? 'ancla' : 'pendiente',
      n: 0, ok: 0, hist: [], time: 0,
      sing: { n: 0, ok: 0, abs: 0 },
    })),
    learning: null,
    conf: {},
    days: {},
    log: [],      // eventos: notas desbloqueadas, etc.
    best: 0,      // mejor racha de aciertos seguidos
    combo: 0,     // racha de aciertos seguidos actual
    tour: false,  // ya vio el tutorial
    oct: {},      // respuestas y errores por octava: { 3: { n, err } }
    bestDays: 0,
  };
}

export let state = fresh();

export function load() {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (j && j.v === 1) state = merge(fresh(), j);
  } catch (e) { /* sin almacenamiento: seguimos con el estado nuevo */ }
  return state;
}

function merge(base, j) {
  const js = j.settings || {};
  if (js.noise === true && !js.eraser) js.eraser = 'noise';   // ajuste de la versión anterior
  delete js.noise;
  Object.assign(base.settings, js);
  if (Array.isArray(j.notes)) j.notes.forEach((n, i) => base.notes[i] && Object.assign(base.notes[i], n));
  for (const k of ['learning', 'conf', 'days', 'log', 'best', 'combo', 'bestDays', 'tour', 'oct']) if (k in j) base[k] = j[k];
  return base;
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignorar */ }
}

export function reset() { state = fresh(); save(); return state; }

export function importJSON(text) {
  const j = JSON.parse(text);
  if (!j || j.v !== 1) throw new Error('Archivo no válido');
  state = merge(fresh(), j);
  save();
  return state;
}

function day() {
  const k = today();
  return (state.days[k] ||= { n: 0, ok: 0, sn: 0, sok: 0, ms: 0 });
}

// Registra una respuesta de identificación. Devuelve true si la nota en aprendizaje quedó dominada.
export function recordAnswer(target, answer, ms, oct) {
  const ok = target === answer;
  if (oct != null) { const o = state.oct[oct] || (state.oct[oct] = { n: 0, err: 0 }); o.n++; if (!ok) o.err++; }
  const n = state.notes[target];
  n.n++; if (ok) n.ok++;
  n.hist.push(ok ? 1 : 0);
  if (n.hist.length > WINDOW) n.hist.shift();
  if (ok && ms < 30000) n.time = n.time ? n.time * 0.8 + ms * 0.2 : ms;
  if (!ok) { const k = `${target}>${answer}`; state.conf[k] = (state.conf[k] || 0) + 1; }
  const d = day(); d.n++; if (ok) { d.ok++; d.ms += ms; }
  save();
  return state.learning === target && mastered(target);
}

export function recordSing(target, ok, centsAbs) {
  const s = state.notes[target].sing;
  s.n++; if (ok) { s.ok++; s.abs += centsAbs; }
  const d = day(); d.sn++; if (ok) d.sok++;
  save();
}

export const mastered = pc => {
  const h = state.notes[pc].hist;
  return h.length >= WINDOW && h.reduce((a, b) => a + b, 0) >= NEEDED;
};

export function setLearning(pc) {
  if (state.learning != null && state.notes[state.learning].status === 'aprendiendo') state.notes[state.learning].status = 'pendiente';
  state.learning = pc;
  if (pc != null) { state.notes[pc].status = 'aprendiendo'; state.notes[pc].hist = []; }
  save();
}

export function promote(pc) {
  state.notes[pc].status = 'ancla';
  if (state.learning === pc) state.learning = null;
  state.log.push({ d: today(), pc, e: 'ancla' });
  save();
}

export function setStatus(pc, status) {
  if (status === 'aprendiendo') return setLearning(pc);
  if (state.learning === pc) state.learning = null;
  state.notes[pc].status = status;
  save();
}

// Elige la siguiente nota del ejercicio: la de aprendizaje sale ~40 % de las veces,
// y las ancla con más errores recientes salen más seguido (repaso espaciado sencillo).
export function pickTarget(last) {
  const pool = state.notes.map((n, pc) => ({ n, pc })).filter(x => x.n.status === 'ancla');
  const L = state.learning;
  if (L != null && (Math.random() < 0.4 || !pool.length)) return L;
  if (!pool.length) return null;
  const w = pool.map(({ n, pc }) => {
    const h = n.hist.slice(-10);
    const err = h.length ? 1 - h.reduce((a, b) => a + b, 0) / h.length : 0.5;
    return (1 + 4 * err) * (pc === last ? 0.4 : 1);
  });
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) return pool[i].pc; }
  return pool[pool.length - 1].pc;
}

export const poolPcs = () => state.notes.map((n, pc) => (n.status !== 'pendiente' ? pc : -1)).filter(pc => pc >= 0);

/* ---- Racha diaria ---- */
const keyOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayCount = k => { const d = state.days[k]; return d ? d.n + d.sn : 0; };
export const dayDone = k => dayCount(k) >= state.settings.goal;

// Días seguidos cumpliendo la meta. Si hoy aún no la cumples, la racha sigue viva desde ayer.
export function dayStreak() {
  const d = new Date();
  if (!dayDone(keyOf(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (dayDone(keyOf(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export function todayProgress() {
  const count = dayCount(today()), goal = state.settings.goal;
  return { count, goal, done: count >= goal, streak: dayStreak() };
}

// Llamar después de registrar una respuesta: true si con ella se acaba de cumplir la meta de hoy.
export function checkGoal(before) {
  const now = dayDone(today());
  if (now && !before) {
    const s = dayStreak();
    if (s > (state.bestDays || 0)) state.bestDays = s;
    save();
    return true;
  }
  return false;
}
