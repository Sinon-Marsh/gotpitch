// Respaldo completo: progreso, ajustes y canciones de referencia en un solo archivo.
// Cada canción se guarda recortada (el fragmento con 5 s de margen a cada lado) como WAV,
// para que el archivo pese poco y se pueda volver a ajustar el recorte al importarlo.
import * as store from './store.js';
import { allRefs, getBuffer, putRef } from './refs.js';

const MARGIN = 5;

function wavBlob(buf, from, to) {
  const sr = buf.sampleRate, a = Math.floor(from * sr), b = Math.min(buf.length, Math.ceil(to * sr)), n = Math.max(0, b - a);
  const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const out = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  w(36, 'data'); out.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    let v = 0; for (const c of chs) v += c[a + i];
    v = Math.max(-1, Math.min(1, v / chs.length));
    out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([out.buffer], { type: 'audio/wav' });
}

const toB64 = blob => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(',')[1]);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});
const fromB64 = (b64, type) => {
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type });
};

// Arma el texto del respaldo. Devuelve { text, songs }.
export async function build() {
  const refs = [];
  for (const meta of await allRefs()) {
    if (!meta || !meta.blob) continue;
    const { ref, buf } = await getBuffer(meta.pc);
    if (!buf) continue;
    const start = +ref.start || 0, dur = +ref.dur || 6, mark = ref.mark != null ? +ref.mark : null;
    const lo = Math.max(0, Math.min(start, mark ?? start) - MARGIN);
    const hi = Math.min(buf.duration, Math.max(start + dur, mark ?? 0) + MARGIN);
    refs.push({
      pc: ref.pc, label: ref.label || '', fileName: ref.fileName || '',
      start: start - lo, dur, mark: mark != null ? mark - lo : null,
      wav: await toB64(wavBlob(buf, lo, hi)),
    });
  }
  return { text: JSON.stringify({ ...store.state, refs }), songs: refs.length };
}

// Restaura progreso, ajustes y canciones. Devuelve cuántas canciones trajo.
export async function restore(text) {
  const j = JSON.parse(text);
  const refs = Array.isArray(j.refs) ? j.refs : [];
  delete j.refs;
  store.importJSON(JSON.stringify(j));
  for (const r of refs) {
    if (r == null || !(r.pc >= 0 && r.pc < 12) || !r.wav) continue;
    await putRef(r.pc, { label: r.label || '', fileName: r.fileName || 'respaldo.wav', blob: fromB64(r.wav, 'audio/wav'), start: +r.start || 0, dur: +r.dur || 6, mark: r.mark != null ? +r.mark : null });
  }
  return refs.length;
}

// Guarda el archivo: en la app instalada lo comparte (Drive, Archivos, WhatsApp…);
// en el navegador lo comparte o lo descarga. Devuelve cómo se guardó.
export async function save(text, name) {
  const P = window.Capacitor && window.Capacitor.Plugins;
  if (P && P.Filesystem && P.Share) {
    const w = await P.Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
    await P.Share.share({ title: 'Respaldo de GotPitch', files: [w.uri], dialogTitle: 'Guardar respaldo' });
    return 'shared';
  }
  const file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Respaldo de GotPitch' }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancel'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'downloaded';
}
