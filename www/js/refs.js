// Referencias de acierto: un fragmento de audio que el usuario carga para cada nota.
// Se guardan en IndexedDB (los audios no caben en localStorage).
import { audio } from './audio.js';

const DB = 'gotpitch', STORE = 'refs';
let dbp = null;
const buffers = new Map(); // pc -> { file, buf }

function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'pc' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

function tx(mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
  }));
}

export const getRef = pc => tx('readonly', s => s.get(pc));
export const allRefs = () => tx('readonly', s => s.getAll());
export const delRef = pc => { buffers.delete(pc); return tx('readwrite', s => s.delete(pc)); };

// Guarda o actualiza la referencia de una nota. fields: { label, blob, fileName, start, dur, mark }
export async function putRef(pc, fields) {
  const old = (await getRef(pc)) || { pc, label: '', start: 0, dur: 6 };
  const ref = { ...old, ...fields, pc };
  if (fields.blob) buffers.delete(pc);
  await tx('readwrite', s => s.put(ref));
  return ref;
}

// Qué formato es realmente el archivo, mirando sus primeros bytes.
function sniff(u8) {
  const str = (o, n) => String.fromCharCode(...u8.slice(o, o + n));
  if (str(0, 3) === 'ID3' || (u8[0] === 0xff && (u8[1] & 0xe0) === 0xe0)) return 'MP3';
  if (str(4, 4) === 'ftyp') return 'M4A/MP4';
  if (u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) return 'WebM';
  if (str(0, 4) === 'OggS') return 'Ogg';
  if (str(0, 4) === 'RIFF') return 'WAV';
  if (str(0, 4) === 'fLaC') return 'FLAC';
  return 'desconocido';
}

// Quita la etiqueta ID3v2 (título, portada…) del inicio de un MP3.
function stripID3(ab) {
  const u8 = new Uint8Array(ab);
  if (String.fromCharCode(u8[0], u8[1], u8[2]) !== 'ID3') return null;
  const size = ((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f);
  const end = 10 + size + (u8[5] & 0x10 ? 10 : 0);
  return end < ab.byteLength ? ab.slice(end) : null;
}

function decodeWith(ctx, ab) {
  return new Promise((res, rej) => {
    try {
      const p = ctx.decodeAudioData(ab, res, rej);
      if (p && p.catch) p.catch(rej);
    } catch (e) { rej(e); }
  });
}

// Decodifica con varios intentos. Primero a 22 050 Hz, que usa la mitad de memoria
// (importante con canciones completas en el teléfono).
export async function decodeRobust(ab) {
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const low = OC ? new OC(1, 1, 22050) : null;
  const tries = [];
  if (low) tries.push(() => decodeWith(low, ab.slice(0)));
  tries.push(() => decodeWith(audio(), ab.slice(0)));
  const stripped = stripID3(ab);
  if (stripped) {
    if (low) tries.push(() => decodeWith(low, stripped.slice(0)));
    tries.push(() => decodeWith(audio(), stripped.slice(0)));
  }
  let last;
  for (const t of tries) {
    try { return await t(); } catch (e) { last = e; }
  }
  const err = new Error('decode');
  err.format = sniff(new Uint8Array(ab, 0, Math.min(16, ab.byteLength)));
  err.detail = last && (last.name || last.message) || '';
  throw err;
}

// Lee el archivo elegido, lo decodifica y solo si funciona lo guarda.
export async function loadFile(pc, file) {
  const ab = await file.arrayBuffer();
  const buf = await decodeRobust(ab);
  const blob = new Blob([ab], { type: file.type || 'audio/mpeg' });
  await putRef(pc, { blob, fileName: file.name, start: 0, dur: 6, mark: null });
  buffers.set(pc, { file: file.name, buf });
  return buf;
}

// Audio decodificado de la referencia, o null si no hay.
export async function getBuffer(pc) {
  const ref = await getRef(pc);
  if (!ref || !ref.blob) return { ref, buf: null };
  const c = buffers.get(pc);
  if (c && c.file === ref.fileName) return { ref, buf: c.buf };
  const buf = await decodeRobust(await ref.blob.arrayBuffer());
  buffers.set(pc, { file: ref.fileName, buf });
  return { ref, buf };
}

let current = null;
export function stopSegment() { try { current && current.stop(); } catch (e) { /* ya terminó */ } current = null; }

// Toca un tramo del audio con entrada y salida suaves. Devuelve { t (hora de inicio en el AudioContext), ms }.
export function playSegment(buf, offset, dur) {
  const ctx = audio();
  stopSegment();
  offset = Math.max(0, Math.min(offset, buf.duration - 0.05));
  dur = Math.max(0.2, Math.min(dur, buf.duration - offset));
  const src = ctx.createBufferSource(), g = ctx.createGain();
  const t = ctx.currentTime + 0.05, fade = Math.min(0.4, dur / 4);
  src.buffer = buf;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.9, t + 0.03);
  g.gain.setValueAtTime(0.9, t + dur - fade);
  g.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(g); g.connect(ctx.destination);
  src.start(t, offset, dur);
  current = src;
  return { t, ms: dur * 1000 };
}

// Toca el fragmento elegido. Devuelve su duración en ms, o 0 si no hay audio.
export async function playRef(pc) {
  let r;
  try { r = await getBuffer(pc); } catch (e) { return { ms: 0, ref: null }; }
  if (!r.buf) return { ms: 0, ref: r.ref };
  const start = Math.max(0, +r.ref.start || 0), dur = Math.min(+r.ref.dur || 6, 20);
  const p = playSegment(r.buf, start, dur);
  return { ms: p.ms, ref: r.ref };
}
