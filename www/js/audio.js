// Síntesis de sonido con Web Audio.
import { freqOf } from './notes.js';

let ctx = null;
const waves = {};
// Fuentes programadas: así podemos cancelar notas que aún no empiezan a sonar.
const pending = new Set();
function track(src, t) {
  const e = { src, t };
  pending.add(e);
  src.onended = () => pending.delete(e);
}
// Silencia todo lo que estaba programado y aún no suena (y corta lo que ya suena si all = true).
export function cancelPending(all = false) {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const e of pending) {
    if (all || e.t > now + 0.01) { try { e.src.stop(); } catch (_) { /* ya terminó */ } pending.delete(e); }
  }
}

export function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function wave(name, amps) {
  if (!waves[name]) {
    const real = new Float32Array([0, ...amps]);
    waves[name] = ctx.createPeriodicWave(real, new Float32Array(real.length));
  }
  return waves[name];
}

export const TIMBRES = ['piano', 'sine', 'organ', 'string'];

function voice(f, t, timbre, vol) {
  const g = ctx.createGain();
  const o = ctx.createOscillator();
  let dur;
  g.gain.setValueAtTime(0, t);
  if (timbre === 'sine') {
    o.type = 'sine';
    g.gain.linearRampToValueAtTime(0.35 * vol, t + 0.02);
    g.gain.setValueAtTime(0.35 * vol, t + 1.1);
    g.gain.linearRampToValueAtTime(0, t + 1.4);
    dur = 1.5;
    o.connect(g);
  } else if (timbre === 'organ') {
    o.setPeriodicWave(wave('organ', [1, 0.6, 0.45, 0.3, 0, 0.2, 0, 0.15]));
    g.gain.linearRampToValueAtTime(0.22 * vol, t + 0.03);
    g.gain.setValueAtTime(0.22 * vol, t + 1.2);
    g.gain.linearRampToValueAtTime(0, t + 1.35);
    dur = 1.4;
    o.connect(g);
  } else if (timbre === 'string') {
    o.type = 'sawtooth';
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(8000, f * 5);
    o.connect(lp);
    lp.connect(g);
    g.gain.linearRampToValueAtTime(0.2 * vol, t + 0.12);
    g.gain.setValueAtTime(0.2 * vol, t + 1.2);
    g.gain.linearRampToValueAtTime(0, t + 1.5);
    dur = 1.6;
  } else {
    o.setPeriodicWave(wave('piano', [1, 0.55, 0.32, 0.22, 0.14, 0.09, 0.06, 0.04, 0.03]));
    g.gain.linearRampToValueAtTime(0.4 * vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.12 * vol, t + 0.5);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 2.2);
    dur = 2.3;
    o.connect(g);
  }
  o.frequency.value = f;
  g.connect(ctx.destination);
  o.start(t);
  o.stop(t + dur);
  track(o, t);
}

function noise(t) {
  const len = ctx.sampleRate * 1.2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = ctx.createBufferSource();
  const g = ctx.createGain();
  g.gain.value = 0.12;
  s.buffer = buf;
  s.connect(g);
  g.connect(ctx.destination);
  s.start(t);
  track(s, t);
  return 1.5;
}

// "Borrador" de memoria: una ráfaga de tonos cortos al azar, en registros muy distintos,
// con timbres variados y desafinados al azar, para que no quede una referencia útil.
function tones(t) {
  const types = ['sine', 'triangle', 'square', 'sawtooth'];
  const n = 9, step = 0.085;
  for (let i = 0; i < n; i++) {
    const m = 36 + Math.random() * 60;            // de Do2 a Do7, sin redondear a semitonos
    const o = ctx.createOscillator(), g = ctx.createGain();
    const s = t + i * step;
    o.type = types[Math.floor(Math.random() * 4)];
    o.frequency.value = 440 * 2 ** ((m - 69) / 12);
    g.gain.setValueAtTime(0, s);
    g.gain.linearRampToValueAtTime(o.type === 'sine' ? 0.22 : 0.08, s + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0005, s + 0.16);
    o.connect(g); g.connect(ctx.destination);
    o.start(s); o.stop(s + 0.18); track(o, s);
  }
  return n * step + 0.9;                         // ráfaga + silencio antes de la nota
}

// Toca una o varias notas. Devuelve los ms que faltan para que empiecen a sonar.
// eraser: 'off' | 'noise' | 'tones'
export function play(midis, { ref = 440, timbre = 'piano', cents = 0, eraser = 'off', delay = 0 } = {}) {
  audio();
  let t = ctx.currentTime + 0.05 + delay;
  if (eraser === 'noise') t += noise(t);
  else if (eraser === 'tones') t += tones(t);
  const vol = midis.length > 1 ? 1.6 / midis.length : 1;
  midis.forEach(m => voice(freqOf(m, ref, cents), t, timbre, vol));
  return (t - ctx.currentTime) * 1000;
}
