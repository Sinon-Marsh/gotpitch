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

// Audio decodificado de la referencia, o null si no hay.
export async function getBuffer(pc) {
  const ref = await getRef(pc);
  if (!ref || !ref.blob) return { ref, buf: null };
  const c = buffers.get(pc);
  if (c && c.file === ref.fileName) return { ref, buf: c.buf };
  const ab = await ref.blob.arrayBuffer();
  const buf = await new Promise((res, rej) => audio().decodeAudioData(ab, res, rej));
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
