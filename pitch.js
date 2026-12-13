const MIN_MIDI = 40; // E2
const MAX_MIDI = 76; // E5
// Pitch classes in E minor pentatonic: E(4), G(7), A(9), B(11), D(2).
const E_MINOR_PENTATONIC_CLASSES = new Set([4, 7, 9, 11, 2]);
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function midiToFreq(midi) {
  return Math.round(440 * Math.pow(2, (midi - 69) / 12) * 100) / 100;
}

const PENTATONIC_MIDIS = [];
for (let m = MIN_MIDI; m <= MAX_MIDI; m += 1) {
  if (E_MINOR_PENTATONIC_CLASSES.has(m % 12)) {
    PENTATONIC_MIDIS.push(m);
  }
}

export const ALL_FREE_FREQS = PENTATONIC_MIDIS.map(midiToFreq);

export function noteName(midi) {
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/**
 * Maps a string's pixel length to the nearest E minor pentatonic pitch (E2..E5).
 * Longer strings produce lower notes; a length of 0.35 * frameWidth maps to E4 (329.63 Hz).
 */
export function pitchForLength(lengthPx, frameWidthPx) {
  const lRef = 0.35 * frameWidthPx;
  const safeLen = Math.max(1, lengthPx);
  const raw = Math.max(MIN_MIDI, Math.min(MAX_MIDI, 64 - 12 * Math.log2(safeLen / lRef)));

  let bestMidi = PENTATONIC_MIDIS[0];
  let bestDiff = Infinity;
  for (const m of PENTATONIC_MIDIS) {
    const diff = Math.abs(raw - m);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestMidi = m;
    }
  }

  return { midi: bestMidi, freq: midiToFreq(bestMidi) };
}

// Self-check pitch anchors and monotonic non-increasing pitch across 40..1600 px at W = 1280.
(function runPitchTests() {
  const W = 1280;
  console.assert(pitchForLength(448, W).freq === 329.63, 'U4 pitch test 448 px failed');
  console.assert(pitchForLength(896, W).freq === 164.81, 'U4 pitch test 896 px failed');
  console.assert(pitchForLength(224, W).freq === 659.26, 'U4 pitch test 224 px failed');

  let prevFreq = Infinity;
  for (let len = 40; len <= 1600; len += 4) {
    const { freq } = pitchForLength(len, W);
    console.assert(freq <= prevFreq, `U4 monotonicity failed at len=${len}: ${freq} > ${prevFreq}`);
    prevFreq = freq;
  }
})();
