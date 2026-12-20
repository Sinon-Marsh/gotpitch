// Síntesis de sonido con Web Audio.
import { freqOf } from './notes.js';

let ctx = null;
const waves = {};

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
  return 1.5;
}

// Toca una o varias notas. Devuelve los ms que faltan para que empiecen a sonar.
export function play(midis, { ref = 440, timbre = 'piano', cents = 0, withNoise = false, delay = 0 } = {}) {
  audio();
  let t = ctx.currentTime + 0.05 + delay;
  if (withNoise) t += noise(t);
  const vol = midis.length > 1 ? 1.6 / midis.length : 1;
  midis.forEach(m => voice(freqOf(m, ref, cents), t, timbre, vol));
  return (t - ctx.currentTime) * 1000;
}
