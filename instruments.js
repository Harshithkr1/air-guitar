export const INSTRUMENTS = [
  {
    id: 'acoustic',
    name: 'Acoustic steel',
    short: 'ACO',
    decay: 0.996,
    seconds: 1.5,
    exciteA: 1.0,
    pick: 0,
    outB: 1.0,
    level: 0.95,
    bus: 'main',
  },
  {
    id: 'classical',
    name: 'Classical nylon',
    short: 'NYL',
    decay: 0.994,
    seconds: 1.5,
    exciteA: 0.35,
    pick: 0.16,
    outB: 0.55,
    level: 0.8,
    bus: 'main',
  },
  {
    id: 'electric',
    name: 'Electric clean',
    short: 'ELE',
    decay: 0.9985,
    seconds: 2.0,
    exciteA: 1.0,
    pick: 0.22,
    outB: 0.8,
    level: 1.0,
    bus: 'main',
  },
  {
    id: 'crunch',
    name: 'Electric crunch',
    short: 'CRN',
    decay: 0.9985,
    seconds: 2.0,
    exciteA: 1.0,
    pick: 0.22,
    outB: 0.8,
    level: 1.0,
    bus: 'crunch',
  },
  {
    id: 'harp',
    name: 'Harp',
    short: 'HRP',
    decay: 0.999,
    seconds: 2.0,
    exciteA: 0.6,
    pick: 0.5,
    outB: 1.0,
    level: 0.8,
    bus: 'main',
  },
];

/**
 * Pure Karplus-Strong synthesis for one note of a given instrument (no Web Audio dependencies).
 */
export function renderNote(inst, freq, sr) {
  const N = Math.max(2, Math.round(sr / freq));
  const line = new Float32Array(N);

  // a. Filtered noise excitation: exciteA < 1 smooths the burst for a rounder pluck.
  let s = 0;
  for (let i = 0; i < N; i += 1) {
    const w = Math.random() * 2 - 1;
    s += inst.exciteA * (w - s);
    line[i] = s;
  }

  // b. Comb filter for pick/pickup position: cancels harmonics with a node at d samples.
  if (inst.pick > 0) {
    const d = Math.max(1, Math.min(N - 1, Math.round(inst.pick * N)));
    const c = new Float32Array(line);
    for (let i = 0; i < N; i += 1) {
      line[i] = c[i] - c[(i - d + N) % N];
    }
  }

  // c. Remove DC offset so a constant bias cannot thump or linger without decaying.
  let sum = 0;
  for (let i = 0; i < N; i += 1) {
    sum += line[i];
  }
  const mean = sum / N;
  for (let i = 0; i < N; i += 1) {
    line[i] -= mean;
  }

  // d. Karplus-Strong delay loop with 0.5 / 0.5 two-tap averaging filter.
  const M = Math.floor(sr * inst.seconds);
  const out = new Float32Array(M);
  for (let n = 0; n < M; n += 1) {
    const i = n % N;
    out[n] = line[i];
    line[i] = inst.decay * 0.5 * (line[i] + line[(i + 1) % N]);
  }

  // e. Optional post-loop one-pole low-pass tone filter.
  if (inst.outB < 1) {
    let y = 0;
    for (let n = 0; n < M; n += 1) {
      y += inst.outB * (out[n] - y);
      out[n] = y;
    }
  }

  // f. Fade the last 60 ms linearly to zero so the note never ends with a click.
  const F = Math.min(M, Math.floor(sr * 0.06));
  for (let k = 0; k < F; k += 1) {
    out[M - 1 - k] *= k / F;
  }
  if (M > 0) out[M - 1] = 0;

  // g. Normalize peak to 0.9 * inst.level so all instruments stay balanced without clipping.
  let peak = 0;
  for (let n = 0; n < M; n += 1) {
    const a = Math.abs(out[n]);
    if (a > peak) peak = a;
  }
  if (peak > 0) {
    const scale = (0.9 * inst.level) / peak;
    for (let n = 0; n < M; n += 1) {
      out[n] *= scale;
    }
  }

  // h. The 0.5 / 0.5 averaging loop has a real period of N - 0.5 samples, so raw pitch plays sharp.
  const rate = freq / (sr / (N - 0.5));
  return { samples: out, rate };
}
