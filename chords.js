import { CONFIG } from './config.js';

// Ordered from top of the screen (band 0) to bottom (band 3), in Hz (A4 = 440 equal temperament).
export const CHORDS = [
  { name: 'Em', freqs: [164.81, 196.0, 246.94, 329.63, 392.0] },
  { name: 'G', freqs: [98.0, 246.94, 293.66, 392.0, 493.88] },
  { name: 'C', freqs: [130.81, 164.81, 196.0, 261.63, 329.63] },
  { name: 'D', freqs: [146.83, 185.0, 220.0, 293.66, 369.99] },
];

// E minor pentatonic across two octaves (E3 G3 A3 B3 D4 E4 G4 A4 B4 D5) as MIDI notes -> rounded Hz.
const PENTATONIC_MIDI = [52, 55, 57, 59, 62, 64, 67, 69, 71, 74];
export const SCALE = PENTATONIC_MIDI.map(
  (midi) => Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100
);

export const PENTATONIC_WINDOWS = [0, 1, 2, 3].map((start, i) => ({
  name: `Pentatonic ${i + 1}`,
  freqs: SCALE.slice(start, start + 5),
}));

const arraysEqual = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
console.assert(
  arraysEqual(PENTATONIC_WINDOWS[0].freqs, [164.81, 196.0, 220.0, 246.94, 293.66]),
  'Pentatonic window 0 mismatch',
  PENTATONIC_WINDOWS[0].freqs
);
console.assert(
  arraysEqual(PENTATONIC_WINDOWS[3].freqs, [246.94, 293.66, 329.63, 392.0, 440.0]),
  'Pentatonic window 3 mismatch',
  PENTATONIC_WINDOWS[3].freqs
);

export const ALL_CHORD_FREQS = [...new Set(CHORDS.flatMap((c) => c.freqs))];
export const ALL_PRELOAD_FREQS = [...new Set([...ALL_CHORD_FREQS, ...SCALE])];

/**
 * Maps chord-hand wrist height into four horizontal bands with EMA smoothing and hysteresis
 * so holding a hand near a band border never chatters between chords or scale windows.
 */
export function createChordSelector() {
  let smoothY = null;
  let chordIndex = 0;

  return {
    update(chordWristY, frameHeight) {
      if (chordWristY == null || !frameHeight || frameHeight <= 0) {
        return chordIndex;
      }

      const bandHeight = frameHeight / CHORDS.length;
      const hyst = CONFIG.chordHysteresis * frameHeight;

      if (smoothY === null) {
        smoothY = chordWristY;
        chordIndex = Math.min(CHORDS.length - 1, Math.max(0, Math.floor(smoothY / bandHeight)));
        return chordIndex;
      }

      smoothY += CONFIG.chordSmoothing * (chordWristY - smoothY);

      while (chordIndex > 0 && smoothY < chordIndex * bandHeight - hyst) {
        chordIndex -= 1;
      }
      while (chordIndex < CHORDS.length - 1 && smoothY > (chordIndex + 1) * bandHeight + hyst) {
        chordIndex += 1;
      }

      return chordIndex;
    },
  };
}
