// Análisis de audio: qué notas suenan en un instante de una grabación (cromagrama).

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

const HANNS = {};
const hann = N => (HANNS[N] ||= Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1))));

// Devuelve { chroma: [12] que suman 1, cents: [12] desviación media, rms } alrededor del segundo t.
export function chromaAt(buf, t, ref = 440) {
  const sr = buf.sampleRate;
  const N = sr >= 32000 ? 8192 : 4096, HANN = hann(N);   // ventana de ~0.19 s en ambos casos
  const c0 = buf.getChannelData(0), c1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const start = Math.floor(t * sr) - N / 2;
  const re = new Float32Array(N), im = new Float32Array(N);
  let rms = 0;
  for (let i = 0; i < N; i++) {
    const k = start + i;
    const v = k >= 0 && k < c0.length ? (c1 ? (c0[k] + c1[k]) * 0.5 : c0[k]) : 0;
    rms += v * v;
    re[i] = v * HANN[i];
  }
  rms = Math.sqrt(rms / N);
  fft(re, im);
  const half = N / 2, mag = new Float32Array(half);
  let max = 0;
  for (let k = 1; k < half; k++) { mag[k] = Math.hypot(re[k], im[k]); if (mag[k] > max) max = mag[k]; }
  const chroma = new Array(12).fill(0), cents = new Array(12).fill(0);
  const kMin = Math.ceil((60 * N) / sr), kMax = Math.min(half - 2, Math.floor((2500 * N) / sr));
  for (let k = Math.max(2, kMin); k <= kMax; k++) {
    const b = mag[k];
    if (b < max * 0.04 || b < mag[k - 1] || b < mag[k + 1]) continue;
    // Pico con interpolación parabólica sobre magnitudes logarítmicas.
    const la = Math.log(mag[k - 1] + 1e-9), lb = Math.log(b + 1e-9), lc = Math.log(mag[k + 1] + 1e-9);
    const den = la - 2 * lb + lc;
    const kk = den ? k + (0.5 * (la - lc)) / den : k;
    const f = (kk * sr) / N;
    const midi = 69 + 12 * Math.log2(f / ref);
    const r = Math.round(midi), pc = ((r % 12) + 12) % 12;
    const w = b * (f > 1200 ? 0.5 : 1);
    chroma[pc] += w;
    cents[pc] += (midi - r) * 100 * w;
  }
  const sum = chroma.reduce((a, b) => a + b, 0);
  for (let i = 0; i < 12; i++) {
    cents[i] = chroma[i] ? cents[i] / chroma[i] : 0;
    chroma[i] = sum ? chroma[i] / sum : 0;
  }
  const sv = salience(mag, sr, N, ref);
  return { chroma, cents, rms, sal: sv.pcs, raw: sv.raw, rawMax: sv.max };
}

// Prominencia de cada nota (0 a 1, la más fuerte = 1). Para cada nota y cada octava suma la
// energía de su fundamental y sus armónicos; así un armónico (por ejemplo la quinta que suena
// dentro de un Mi) no se confunde con otra nota, y la misma nota cuenta en cualquier octava.
const W = [1, 0.8, 0.64, 0.51, 0.41, 0.33];
export const SAL_LO = 28, SAL_HI = 92;   // notas MIDI analizadas: de Mi1 a La♭6
function salience(mag, sr, N, ref) {
  const half = mag.length, out = new Array(12).fill(0), tol = 2 ** (35 / 1200) - 1;
  const raw = new Float32Array(SAL_HI - SAL_LO + 1);
  for (let m = SAL_LO; m <= SAL_HI; m++) {                       // de Mi1 (41 Hz) a La♭6 (1661 Hz)
    const f0 = ref * 2 ** ((m - 69) / 12);
    let s = 0;
    for (let h = 1; h <= 6; h++) {
      const f = f0 * h, c = (f * N) / sr;
      if (c >= half - 1) break;
      const r = Math.max(1, Math.round(c * tol));
      let pk = 0;
      for (let k = Math.max(1, Math.round(c) - r); k <= Math.min(half - 1, Math.round(c) + r); k++) if (mag[k] > pk) pk = mag[k];
      s += W[h - 1] * Math.sqrt(pk);
    }
    raw[m - SAL_LO] = s;
    const pc = m % 12;
    if (s > out[pc]) out[pc] = s;
  }
  const mx = Math.max(...out) || 1;
  return { pcs: out.map(v => v / mx), raw, max: mx };
}

// Busca cerca de t el instante donde más domina la nota pc.
export function findNear(buf, t, pc, ref = 440, span = 1.5, lo = 0, hi = buf.duration) {
  let best = { t, score: -1 };
  for (let dt = -span; dt <= span + 1e-9; dt += 0.04) {
    const x = t + dt;
    if (x < lo || x > hi) continue;
    const a = chromaAt(buf, x, ref);
    if (a.rms < 0.005) continue;
    const score = a.sal[pc] - Math.abs(dt) * 0.02;
    if (score > best.score) best = { t: x, score };
  }
  return best.t;
}

// Envolvente de amplitud para dibujar la onda: máximo absoluto por columna entre t0 y t1.
export function peaks(buf, t0, t1, cols) {
  const sr = buf.sampleRate, d = buf.getChannelData(0);
  const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(d.length, Math.floor(t1 * sr));
  const per = Math.max(1, (b - a) / cols);
  const stride = Math.max(1, Math.floor(per / 64));
  const out = new Float32Array(cols);
  for (let c = 0; c < cols; c++) {
    let m = 0;
    const s = Math.floor(a + c * per), e = Math.min(b, Math.floor(a + (c + 1) * per));
    for (let i = s; i < e; i += stride) { const v = Math.abs(d[i]); if (v > m) m = v; }
    out[c] = m;
  }
  return out;
}
