// Default E minor open-ish tuning in Hz (A4 = 440 equal temperament): E3, G3, B3, E4, G4.
import { CONFIG } from './config.js';
import { INSTRUMENTS, renderNote } from './instruments.js';

export const E_MINOR_TUNING = [164.81, 196.0, 246.94, 329.63, 392.0];

const VOICE_STOP_DELAY_S = 0.1;
const VOICE_FADE_TAU_S = 0.02;
const MAX_CACHE_ENTRIES = 120;
const PRELOAD_SLICE_SIZE = 3;

const INST_BY_ID = new Map(INSTRUMENTS.map((inst) => [inst.id, inst]));
const VOICES_STORAGE_KEY = 'airguitar.voices';

function makeCrunchCurve() {
  const n = 2049;
  const curve = new Float32Array(n);
  const norm = Math.tanh(5);
  for (let i = 0; i < n; i += 1) {
    const x = (i * 2) / 2048 - 1;
    curve[i] = Math.tanh(5 * x) / norm;
  }
  return curve;
}

/**
 * Synthesizes plucked-string audio in memory using per-instrument Karplus-Strong parameters.
 * Supports independent per-player voice banks, free-string voices, and an optional crunch amp bus.
 */
export function createAudio(ctx) {
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.8;

  // DynamicsCompressor tames peaks when multiple strings ring together so chords never clip.
  const compressor = ctx.createDynamicsCompressor();
  masterGain.connect(compressor);
  compressor.connect(ctx.destination);

  // Crunch bus: crunchBus -> WaveShaper (4x tanh(5x)) -> 4.5 kHz lowpass -> 0.25 trim -> masterGain.
  const crunchBus = ctx.createGain();
  crunchBus.gain.value = 1;
  const shaper = ctx.createWaveShaper();
  shaper.oversample = '4x';
  shaper.curve = makeCrunchCurve();
  const crunchFilter = ctx.createBiquadFilter();
  crunchFilter.type = 'lowpass';
  crunchFilter.frequency.value = 4500;
  crunchFilter.Q.value = 0.7;
  const crunchTrim = ctx.createGain();
  crunchTrim.gain.value = 0.25;
  crunchBus.connect(shaper);
  shaper.connect(crunchFilter);
  crunchFilter.connect(crunchTrim);
  crunchTrim.connect(masterGain);

  // Cache rendered { buffer: AudioBuffer, rate } keyed by `${inst.id}|${freq.toFixed(2)}`, capped at 120 entries.
  const cache = new Map();
  // Active voices keyed by `${playerId}:${stringIndex}` or `free:${voiceKey}` so voices never collide.
  const activeVoices = new Map();
  const vibratoNodes = new Set();

  let currentInstrumentId = 'acoustic';
  let preloadQueue = [];
  let preloadTimer = null;
  let lastPreloadFreqs = [];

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

  function cacheKey(instId, freq) {
    return `${instId}|${freq.toFixed(2)}`;
  }

  function renderAndCache(inst, freq, warnOnMiss) {
    const key = cacheKey(inst.id, freq);
    const existing = cache.get(key);
    if (existing) return existing;

    const t0 = warnOnMiss ? performance.now() : 0;
    const { samples, rate } = renderNote(inst, freq, ctx.sampleRate);
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.copyToChannel(samples, 0);

    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      cache.delete(oldestKey);
    }
    const entry = { buffer, rate };
    cache.set(key, entry);

    if (warnOnMiss) {
      console.warn(`Rendered ${key} on demand in ${(performance.now() - t0).toFixed(1)} ms`);
    }
    return entry;
  }

  function getNote(instId, freq) {
    const inst = INST_BY_ID.get(instId) ?? INST_BY_ID.get(currentInstrumentId);
    return renderAndCache(inst, freq, true);
  }

  function drainPreloadQueue() {
    preloadTimer = null;
    let count = 0;
    while (preloadQueue.length > 0 && count < PRELOAD_SLICE_SIZE) {
      const { inst, freq } = preloadQueue.shift();
      renderAndCache(inst, freq, false);
      count += 1;
    }
    if (preloadQueue.length > 0) {
      preloadTimer = window.setTimeout(drainPreloadQueue, 0);
    }
  }

  function preload(freqs, instIds = [currentInstrumentId]) {
    if (!freqs || freqs.length === 0) return;
    lastPreloadFreqs = [...freqs];
    for (const id of instIds) {
      const inst = INST_BY_ID.get(id);
      if (!inst) continue;
      for (const freq of freqs) {
        const key = cacheKey(inst.id, freq);
        if (!cache.has(key) && !preloadQueue.some((item) => cacheKey(item.inst.id, item.freq) === key)) {
          preloadQueue.push({ inst, freq });
        }
      }
    }
    if (preloadQueue.length > 0 && preloadTimer === null) {
      preloadTimer = window.setTimeout(drainPreloadQueue, 0);
    }
  }

  function resolveInstrumentId(slot = null) {
    if (CONFIG.split && slot !== null && slot !== undefined) {
      const candidate = CONFIG.stringVoices?.[slot];
      if (candidate && INST_BY_ID.has(candidate)) {
        return candidate;
      }
    }
    return currentInstrumentId;
  }

  function setStringVoice(slot, id) {
    if (slot < 0 || slot >= CONFIG.maxStrings || !INST_BY_ID.has(id)) return;
    CONFIG.stringVoices[slot] = id;
    try {
      window.localStorage.setItem(
        VOICES_STORAGE_KEY,
        JSON.stringify({ split: CONFIG.split, stringVoices: CONFIG.stringVoices })
      );
    } catch {
      // Ignore storage errors.
    }
    if (lastPreloadFreqs.length > 0) {
      preload(lastPreloadFreqs, [id]);
    }
  }

  function preloadSplitVoices(freqs = lastPreloadFreqs) {
    const used = [...new Set(CONFIG.stringVoices.filter((id) => INST_BY_ID.has(id)))];
    if (used.length > 0 && freqs.length > 0) {
      preload(freqs, used);
    }
  }

  function setInstrument(id) {
    if (!INST_BY_ID.has(id)) return currentInstrumentId;
    currentInstrumentId = id;
    return currentInstrumentId;
  }

  function getInstrument() {
    return currentInstrumentId;
  }

  function triggerVoice(voiceKey, freq, velocity = 1, vibratoDepth = null, instId = currentInstrumentId) {
    if (!freq) return;

    const inst = INST_BY_ID.get(instId) ?? INST_BY_ID.get(currentInstrumentId);
    const now = ctx.currentTime;
    const prev = activeVoices.get(voiceKey);
    if (prev) {
      prev.gain.gain.setTargetAtTime(0, now, VOICE_FADE_TAU_S);
      prev.source.stop(now + VOICE_STOP_DELAY_S);
    }

    const { buffer, rate } = getNote(inst.id, freq);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    if (vibratoDepth) {
      vibratoDepth.connect(source.playbackRate);
    }

    const v = Math.max(0, Math.min(1, velocity));
    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(0.35 + 0.65 * v, now);

    source.connect(voiceGain);
    voiceGain.connect(inst.bus === 'crunch' ? crunchBus : masterGain);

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

    function pluck(stringIndex, velocity = 1, slot = stringIndex) {
      const instId = resolveInstrumentId(slot);
      const rate = triggerVoice(`${playerId}:${stringIndex}`, tuning[stringIndex], velocity, vibratoDepth, instId);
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

  function pluckFreq(freq, velocity = 1, voiceKey = freq, slot = null) {
    const instId = resolveInstrumentId(slot);
    const rate = triggerVoice(`free:${voiceKey}`, freq, velocity, freeVibratoDepth, instId);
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

  function playFrequency(freq, velocity = 1, instId = currentInstrumentId) {
    const inst = INST_BY_ID.get(instId) ?? INST_BY_ID.get(currentInstrumentId);
    const { buffer, rate } = getNote(inst.id, freq);
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;

    const v = Math.max(0, Math.min(1, velocity));
    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(0.35 + 0.65 * v, now);
    source.connect(voiceGain);
    voiceGain.connect(inst.bus === 'crunch' ? crunchBus : masterGain);
    source.start(now);
  }

  return {
    preload,
    preloadSplitVoices,
    getNote,
    setInstrument,
    getInstrument,
    setStringVoice,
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
