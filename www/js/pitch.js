// Detección de tono desde el micrófono (algoritmo YIN).
import { audio } from './audio.js';

export function yin(buf, sr, fMin = 70, fMax = 1100, threshold = 0.15) {
  const tauMin = Math.floor(sr / fMax);
  const tauMax = Math.min(Math.floor(sr / fMin), buf.length >> 1);
  const n = buf.length - tauMax;
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const x = buf[i] - buf[i + tau];
      s += x * x;
    }
    d[tau] = s;
  }
  // Diferencia normalizada acumulada.
  d[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    run += d[tau];
    d[tau] = run ? (d[tau] * tau) / run : 1;
  }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) return null;
  // Interpolación parabólica.
  let better = tau;
  if (tau > 1 && tau < tauMax) {
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const den = a + c - 2 * b;
    if (den) better = tau + (a - c) / (2 * den);
  }
  return { freq: sr / better, clarity: 1 - d[tau] };
}

// Abre el micrófono y llama a onPitch(freq|null, nivel) unas 20 veces por segundo.
export async function startMic(onPitch) {
  const ctx = audio();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 4096;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const id = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let rms = 0;
    for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / buf.length);
    if (rms < 0.01) return onPitch(null, rms);
    const r = yin(buf, ctx.sampleRate);
    onPitch(r && r.clarity > 0.8 ? r.freq : null, rms);
  }, 50);
  return () => {
    clearInterval(id);
    src.disconnect();
    stream.getTracks().forEach(t => t.stop());
  };
}
