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

// Guarda o actualiza la referencia de una nota. fields: { label, blob, fileName, start, dur }
export async function putRef(pc, fields) {
  const old = (await getRef(pc)) || { pc, label: '', start: 0, dur: 6 };
  const ref = { ...old, ...fields, pc };
  if (fields.blob) buffers.delete(pc);
  await tx('readwrite', s => s.put(ref));
  return ref;
}

async function decode(ref) {
  const c = buffers.get(ref.pc);
  if (c && c.file === ref.fileName) return c.buf;
  const ab = await ref.blob.arrayBuffer();
  const buf = await new Promise((res, rej) => audio().decodeAudioData(ab, res, rej));
  buffers.set(ref.pc, { file: ref.fileName, buf });
  return buf;
}

// Toca el fragmento. Devuelve su duración en ms, o 0 si no hay audio.
export async function playRef(pc) {
  let ref;
  try { ref = await getRef(pc); } catch (e) { return { ms: 0, ref: null }; }
  if (!ref || !ref.blob) return { ms: 0, ref };
  const buf = await decode(ref);
  const ctx = audio();
  const start = Math.max(0, Math.min(+ref.start || 0, buf.duration - 0.1));
  const dur = Math.max(0.3, Math.min(+ref.dur || 6, 20, buf.duration - start));
  const src = ctx.createBufferSource(), g = ctx.createGain();
  const t = ctx.currentTime + 0.05;
  src.buffer = buf;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.9, t + 0.05);
  g.gain.setValueAtTime(0.9, t + dur - 0.4);
  g.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(g); g.connect(ctx.destination);
  src.start(t, start, dur);
  return { ms: dur * 1000, ref };
}
