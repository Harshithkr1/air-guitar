// Default E minor open-ish tuning in Hz (A4 = 440 equal temperament): E3, G3, B3, E4, G4.
import { CONFIG } from './config.js';

export const E_MINOR_TUNING = [164.81, 196.0, 246.94, 329.63, 392.0];

const DURATION_SECONDS = 1.5;
const FADE_OUT_SECONDS = 0.06;
const DECAY_FACTOR = 0.996;
const VOICE_STOP_DELAY_S = 0.1;
const VOICE_FADE_TAU_S = 0.02;

/**
 * Synthesizes plucked-string audio in memory using the Karplus-Strong algorithm.
 * Supports independent per-player voice banks keyed by playerId and stringIndex.
 */
export function createAudio(ctx) {
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.8;

  // DynamicsCompressor tames peaks when multiple strings ring together so chords never clip.
  const compressor = ctx.createDynamicsCompressor();
  masterGain.connect(compressor);
  compressor.connect(ctx.destination);

  // Cache one rendered { audioBuffer, rate } per frequency so plucks never allocate or compute DSP.
  const cache = new Map();
  // Active voices keyed by `${playerId}:${stringIndex}` or `free:${voiceKey}` so players never choke each other's notes.
  const activeVoices = new Map();
  const vibratoNodes = new Set();

  function makeVibratoDepth() {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = CONFIG.vibratoHz;
    const depth = ctx.createGain();
    depth.gain.value = 0;
    osc.connect(depth);
    osc.start();
    vibratoNodes.add(depth);
    return depth;
  }

  const freeVibratoDepth = makeVibratoDepth();
  let lastFreeRate = 1;

  function renderPluck(freq) {
    const sr = ctx.sampleRate;
    const N = Math.max(2, Math.round(sr / freq));

    // Step 1: Fill the N-sample delay line with white noise (-1..1).
    const line = new Float32Array(N);
    for (let i = 0; i < N; i += 1) {
      line[i] = Math.random() * 2 - 1;
    }

    const outLen = Math.floor(sr * DURATION_SECONDS);
    const audioBuffer = ctx.createBuffer(1, outLen, sr);
    const out = audioBuffer.getChannelData(0);

    // Step 2: Loop through the delay line with a 2-tap averaging filter scaled by 0.996.
    for (let n = 0; n < outLen; n += 1) {
      const i = n % N;
      out[n] = line[i];
      line[i] = DECAY_FACTOR * 0.5 * (line[i] + line[(i + 1) % N]);
    }

    // Step 3: Fade the last 60 ms linearly to zero so the buffer never ends with a click.
    const fadeSamples = Math.min(outLen, Math.floor(sr * FADE_OUT_SECONDS));
    for (let k = 0; k < fadeSamples; k += 1) {
      out[outLen - 1 - k] *= k / fadeSamples;
    }

    // Step 4: Pitch correction for the N - 0.5 sample loop period.
    const actualFreq = sr / (N - 0.5);
    const rate = freq / actualFreq;

    return { audioBuffer, rate };
  }

  function getCached(freq) {
    let entry = cache.get(freq);
    if (!entry) {
      entry = renderPluck(freq);
      cache.set(freq, entry);
    }
    return entry;
  }

  function preload(freqs) {
    for (const freq of freqs) {
      getCached(freq);
    }
  }

  function triggerVoice(voiceKey, freq, velocity = 1, vibratoDepth = null) {
    if (!freq) return;

    const now = ctx.currentTime;
    const prev = activeVoices.get(voiceKey);
    if (prev) {
      prev.gain.gain.setTargetAtTime(0, now, VOICE_FADE_TAU_S);
      prev.source.stop(now + VOICE_STOP_DELAY_S);
    }

    const { audioBuffer, rate } = getCached(freq);
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = rate;
    if (vibratoDepth) {
      vibratoDepth.connect(source.playbackRate);
    }

    const v = Math.max(0, Math.min(1, velocity));
    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(0.35 + 0.65 * v, now);

    source.connect(voiceGain);
    voiceGain.connect(masterGain);

    const voice = { source, gain: voiceGain, muted: false };
    activeVoices.set(voiceKey, voice);
    source.onended = () => {
      if (vibratoDepth) {
        try {
          vibratoDepth.disconnect(source.playbackRate);
        } catch {
          // Ignore if already disconnected.
        }
      }
      if (activeVoices.get(voiceKey) === voice) {
        activeVoices.delete(voiceKey);
      }
    };

    source.start(now);
    return rate;
  }

  function silenceVoices(prefix, tauSeconds, stopDelaySeconds) {
    const now = ctx.currentTime;
    for (const [key, voice] of activeVoices) {
      if (prefix && !key.startsWith(prefix)) continue;
      if (voice.muted) continue;
      voice.muted = true;
      voice.gain.gain.setTargetAtTime(0, now, tauSeconds);
      voice.source.stop(now + stopDelaySeconds);
    }
  }

  function createPlayer(playerId) {
    let tuning = [...E_MINOR_TUNING];
    let lastRate = 1;

    // Dedicated 5.5 Hz LFO per player so one player's vibrato never bends the other player's strings.
    const vibratoDepth = makeVibratoDepth();

    function setTuning(freqs) {
      tuning = [...freqs];
      preload(tuning);
    }

    function pluck(stringIndex, velocity = 1) {
      const rate = triggerVoice(`${playerId}:${stringIndex}`, tuning[stringIndex], velocity, vibratoDepth);
      if (rate) lastRate = rate;
    }

    function muteAll() {
      silenceVoices(`${playerId}:`, CONFIG.muteTauSeconds, 0.2);
    }

    function setVibrato(cents) {
      const clamped = Math.max(0, Math.min(CONFIG.vibratoMaxCents, cents));
      const depth = lastRate * (Math.pow(2, clamped / 1200) - 1);
      vibratoDepth.gain.setTargetAtTime(depth, ctx.currentTime, 0.05);
    }

    return { setTuning, pluck, muteAll, setVibrato };
  }

  // Default single-player voice bank for backwards compatibility.
  const defaultPlayer = createPlayer('A');
  preload(E_MINOR_TUNING);

  function pluckFreq(freq, velocity = 1, voiceKey = freq) {
    const rate = triggerVoice(`free:${voiceKey}`, freq, velocity, freeVibratoDepth);
    if (rate) lastFreeRate = rate;
  }

  function muteAllVoices() {
    silenceVoices(null, CONFIG.muteTauSeconds, 0.2);
  }

  function fadeOutAll(durationSec = 0.05) {
    silenceVoices(null, durationSec / 3, durationSec * 2);
  }

  function setAllVibrato(cents) {
    const clamped = Math.max(0, Math.min(CONFIG.vibratoMaxCents, cents));
    const depth = lastFreeRate * (Math.pow(2, clamped / 1200) - 1);
    const now = ctx.currentTime;
    for (const node of vibratoNodes) {
      node.gain.setTargetAtTime(depth, now, 0.05);
    }
  }

  function playFrequency(freq, velocity = 1) {
    const { audioBuffer, rate } = getCached(freq);
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = rate;

    const v = Math.max(0, Math.min(1, velocity));
    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(0.35 + 0.65 * v, now);
    source.connect(voiceGain);
    voiceGain.connect(masterGain);
    source.start(now);
  }

  return {
    preload,
    createPlayer,
    pluckFreq,
    playFrequency,
    muteAllVoices,
    fadeOutAll,
    setAllVibrato,
    setTuning: defaultPlayer.setTuning,
    pluck: defaultPlayer.pluck,
    muteAll: defaultPlayer.muteAll,
    setVibrato: defaultPlayer.setVibrato,
    compressor,
  };
}
