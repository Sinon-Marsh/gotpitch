// Nombres de notas y conversiones de frecuencia.
export const SOL = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
export const LET = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export const noteName = (pc, sys = 'sol') => (sys === 'let' ? LET : SOL)[((pc % 12) + 12) % 12];
export const pcOf = midi => ((Math.round(midi) % 12) + 12) % 12;
export const octaveOf = midi => Math.floor(Math.round(midi) / 12) - 1;
export const fullName = (midi, sys) => noteName(pcOf(midi), sys) + octaveOf(midi);

export const freqOf = (midi, ref = 440, cents = 0) => ref * 2 ** ((midi - 69) / 12) * 2 ** (cents / 1200);
export const midiOf = (f, ref = 440) => 69 + 12 * Math.log2(f / ref);

// Distancia en semitonos (con signo) de un midi decimal al pitch class objetivo, en la octava más cercana.
export function distToPc(midiFloat, pc) {
  let d = (midiFloat - pc) % 12;
  if (d < -6) d += 12;
  if (d >= 6) d -= 12;
  return d;
}
