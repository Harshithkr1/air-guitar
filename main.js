import { CONFIG } from './config.js';
import { createHandTracker, assignPlayers, drawSkeleton } from './hands.js';
import { createStringWeb, drawStrings } from './strings.js';
import { createStrumDetector } from './strum.js';
import { createAudio, TABLA_TONICS, scheduleBeats } from './audio.js';
import { RECIPES, renderStroke, dayanStroke, bayanStroke, BOLS, THEKAS } from './tabla.js';
import { INSTRUMENTS, renderNote } from './instruments.js';
import { createDrums } from './drums.js';
import { createFx } from './fx.js';
import { createNetJam } from './net.js';
import { createPinch } from './pinch.js';
import { createFreeStrings, drawFreeStrings } from './freeStrings.js';
import { pitchForLength, noteName, ALL_FREE_FREQS } from './pitch.js';
import { CHORDS, PENTATONIC_WINDOWS, ALL_CHORD_FREQS, ALL_PRELOAD_FREQS, createChordSelector } from './chords.js';

const stage = document.querySelector('.stage');
const video = document.getElementById('cam');
const bloomB = document.getElementById('bloomB');
const bloomA = document.getElementById('bloomA');
const fxCanvas = document.getElementById('fxCanvas');
const hudCanvas = document.getElementById('hudCanvas');
const startBtn = document.getElementById('startBtn');
const drumBar = document.getElementById('drumBar');
const drumBtn = document.getElementById('drumBtn');
const bpmRange = document.getElementById('bpmRange');
const bpmVal = document.getElementById('bpmVal');
const recBtn = document.getElementById('recBtn');
const twoPlayerBtn = document.getElementById('twoPlayerBtn');
const jamBtn = document.getElementById('jamBtn');
const instBar = document.getElementById('instBar');
const splitBtn = document.getElementById('splitBtn');
const splitPanel = document.getElementById('splitPanel');
const tablaModeBar = document.getElementById('tablaModeBar');
const tablaModeTonic = document.getElementById('tablaModeTonic');
const tablaBtn = document.getElementById('tablaBtn');
const tablaPanel = document.getElementById('tablaPanel');
const tablaBols = document.getElementById('tablaBols');
const tablaTonicSelect = document.getElementById('tablaTonicSelect');
const thekaSelect = document.getElementById('thekaSelect');
const thekaBpmRange = document.getElementById('thekaBpmRange');
const thekaBpmVal = document.getElementById('thekaBpmVal');
const thekaBtn = document.getElementById('thekaBtn');
const thekaBeats = document.getElementById('thekaBeats');
const jamPanel = document.getElementById('jamPanel');
const offerBtn = document.getElementById('offerBtn');
const acceptOfferBtn = document.getElementById('acceptOfferBtn');
const acceptAnswerBtn = document.getElementById('acceptAnswerBtn');
const closeJamBtn = document.getElementById('closeJamBtn');
const sdpText = document.getElementById('sdpText');
const jamStatus = document.getElementById('jamStatus');
const guideCard = document.getElementById('guideCard');
const guideList = document.getElementById('guideList');
const msg = document.getElementById('msg');

const bloomBCtx = bloomB.getContext('2d');
const bloomACtx = bloomA.getContext('2d');
const fxCtx = fxCanvas.getContext('2d');
const hudCtx = hudCanvas.getContext('2d');

// Reusable 640x360 canvas used only when CONFIG.downscaleDetection is true.
const detectCanvas = document.createElement('canvas');
detectCanvas.width = 640;
detectCanvas.height = 360;
const detectCtx = detectCanvas.getContext('2d');

// Offscreen composite canvas combining mirrored video, fxCanvas, and hudCanvas for MediaRecorder.
const recCanvas = document.createElement('canvas');
const recCtx = recCanvas.getContext('2d');

const REC_MIME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

const ERROR_MESSAGES = {
  NotAllowedError: 'Camera blocked. Click the camera icon in the address bar, allow access, then press Start.',
  SecurityError: 'Camera blocked by browser security settings. Use http://localhost:8000 or HTTPS and allow access.',
  NotFoundError: 'No camera found.',
  NotReadableError: 'Another app is using the camera. Close Zoom, Teams or other tabs and try again.',
};

async function logCameraDiagnostics() {
  console.log('[Camera 1] Origin check:', {
    href: window.location.href,
    protocol: window.location.protocol,
    isSecureContext: window.isSecureContext,
    hasMediaDevices: Boolean(navigator.mediaDevices?.getUserMedia),
  });
  console.log('[Camera 3] Video element attributes:', {
    muted: video.muted,
    playsInline: video.playsInline,
    autoplay: video.autoplay,
  });
  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: 'camera' });
      console.log('[Camera 5] Browser camera permission state:', status.state);
    }
  } catch {
    console.log('[Camera 5] navigator.permissions camera query not supported in this browser.');
  }
}

logCameraDiagnostics();

if (window.location.protocol === 'file:' || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
  msg.textContent =
    'Camera requires http://localhost:8000 or HTTPS (not file://). Serve with: py -m http.server 8000';
}

const HANDS_INTRO_LINES = [
  'Show both hands (or 4 hands for 2 players)',
  'Flick a right-hand finger across the strings',
  'Raise or lower your left hand to change chord',
];
const FREE_INTRO_LINES = [
  'Pinch with both hands and pull apart to stretch a string',
  'Let go to leave it in the air',
  'Flick a finger across it to play',
  'Long string = low note',
  'Z undo, C clear, M switch mode',
];
const INTRO_DURATION_MS = 15000;
const INSTRUMENT_STORAGE_KEY = 'airguitar.instrument';
const VOICES_STORAGE_KEY = 'airguitar.voices';
const SKELETON_STORAGE_KEY = 'airguitar.skeleton';
const MODE_STORAGE_KEY = 'airguitar.mode';
const THEKA_STORAGE_KEY = 'airguitar.theka';
const SKELETON_STYLES = ['off', 'demo', 'mono'];
const VALID_MODES = ['free', 'hands', 'tabla'];
const SHORT_BY_ID = new Map(INSTRUMENTS.map((inst) => [inst.id, inst.short]));

function loadSavedMode() {
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (VALID_MODES.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors.
  }
  return CONFIG.mode;
}

CONFIG.mode = loadSavedMode();

function loadSavedSkeleton() {
  try {
    const saved = window.localStorage.getItem(SKELETON_STORAGE_KEY);
    if (SKELETON_STYLES.includes(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access errors.
  }
  return 'off';
}

CONFIG.skeleton = loadSavedSkeleton();

function loadSavedVoices() {
  try {
    const raw = window.localStorage.getItem(VOICES_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.split === 'boolean') {
      CONFIG.split = parsed.split;
    }
    if (Array.isArray(parsed?.stringVoices)) {
      for (let i = 0; i < CONFIG.stringVoices.length; i += 1) {
        const candidate = parsed.stringVoices[i];
        if (SHORT_BY_ID.has(candidate)) {
          CONFIG.stringVoices[i] = candidate;
        }
      }
    }
  } catch {
    // Ignore storage/parse errors.
  }
}

function saveVoiceSettings() {
  try {
    window.localStorage.setItem(
      VOICES_STORAGE_KEY,
      JSON.stringify({ split: CONFIG.split, stringVoices: CONFIG.stringVoices })
    );
  } catch {
    // Ignore storage errors.
  }
}

loadSavedVoices();

function loadSavedInstrument() {
  try {
    const saved = window.localStorage.getItem(INSTRUMENT_STORAGE_KEY);
    if (saved && INSTRUMENTS.some((inst) => inst.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore storage access failures in private/restricted contexts.
  }
  return 'acoustic';
}

let selectedInstrumentId = loadSavedInstrument();
const instButtons = new Map();

function syncInstrumentButtons() {
  for (const [id, btn] of instButtons) {
    btn.setAttribute('aria-pressed', String(id === selectedInstrumentId));
  }
}

function getPreloadFreqsForMode() {
  return CONFIG.mode === 'hands' ? ALL_CHORD_FREQS : ALL_FREE_FREQS;
}

function selectInstrument(id) {
  const inst = INSTRUMENTS.find((item) => item.id === id);
  if (!inst) return;
  selectedInstrumentId = inst.id;
  syncInstrumentButtons();
  try {
    window.localStorage.setItem(INSTRUMENT_STORAGE_KEY, inst.id);
  } catch {
    // Ignore storage errors.
  }
  if (audio) {
    audio.setInstrument(inst.id);
    audio.preload(getPreloadFreqsForMode(), [inst.id]);
  }
}

for (const inst of INSTRUMENTS) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = inst.name;
  btn.dataset.inst = inst.id;
  btn.addEventListener('click', () => selectInstrument(inst.id));
  instBar.appendChild(btn);
  instButtons.set(inst.id, btn);
}
syncInstrumentButtons();

let lastSplitKey = '';
function syncSplitUi(force = false) {
  // Guard against calls before module-level freeStrings initialization finishes.
  try {
    if (!freeStrings) return;
  } catch {
    return;
  }
  if (CONFIG.mode === 'tabla') {
    splitPanel.hidden = true;
    return;
  }
  splitBtn.setAttribute('aria-pressed', String(CONFIG.split));
  splitPanel.hidden = !CONFIG.split;
  if (!CONFIG.split) {
    lastSplitKey = '';
    return;
  }

  const slots =
    CONFIG.mode === 'hands'
      ? [0, 1, 2, 3, 4]
      : [...freeStrings.strings].map((s) => s.slot).sort((a, b) => a - b);
  const key = `${CONFIG.mode}:${slots.join(',')}`;
  if (!force && key === lastSplitKey) return;
  lastSplitKey = key;

  if (slots.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'split-empty';
    empty.textContent = 'Draw a string to assign its voice';
    splitPanel.replaceChildren(empty);
    return;
  }

  const items = slots.map((slot) => {
    const wrap = document.createElement('label');
    wrap.className = 'split-item';
    const selectId = `split-slot-${slot}`;
    wrap.htmlFor = selectId;

    const caption = document.createElement('span');
    caption.textContent = `String ${slot + 1}`;

    const select = document.createElement('select');
    select.id = selectId;
    for (const inst of INSTRUMENTS) {
      const opt = document.createElement('option');
      opt.value = inst.id;
      opt.textContent = inst.name;
      select.appendChild(opt);
    }
    select.value = SHORT_BY_ID.has(CONFIG.stringVoices[slot]) ? CONFIG.stringVoices[slot] : 'acoustic';
    select.addEventListener('change', () => {
      if (audio) {
        audio.setStringVoice(slot, select.value);
        if (CONFIG.mode === 'hands') {
          players[0].voice.pluck(slot, 0.6, slot);
        } else {
          const str = freeStrings.strings.find((s) => s.slot === slot);
          if (str) audio.pluckFreq(str.freq, 0.6, str.id, str.slot);
        }
      } else {
        CONFIG.stringVoices[slot] = select.value;
        saveVoiceSettings();
      }
    });

    wrap.append(caption, select);
    return wrap;
  });

  splitPanel.replaceChildren(...items);
}

function toggleSplitVoices() {
  CONFIG.split = !CONFIG.split;
  saveVoiceSettings();
  if (CONFIG.split && audio) {
    audio.preloadSplitVoices(getPreloadFreqsForMode());
  }
  syncModeUi();
syncSplitUi(true);
}

splitBtn.addEventListener('click', toggleSplitVoices);

const TABLA_TEST_BOLS = ['na', 'tin', 'tun', 'ti', 're', 'ge', 'ke', 'dha', 'dhin'];
for (const bol of TABLA_TEST_BOLS) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = bol;
  btn.addEventListener('click', async () => {
    if (!audio || !audioCtx) return;
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    audio.playBol(bol, 0.85);
  });
  tablaBols.appendChild(btn);
}

for (const item of TABLA_TONICS) {
  const label = `${item.name} · ${Math.round(item.freq)} Hz`;
  const opt1 = document.createElement('option');
  opt1.value = String(item.freq);
  opt1.textContent = label;
  tablaTonicSelect.appendChild(opt1);

  const opt2 = document.createElement('option');
  opt2.value = String(item.freq);
  opt2.textContent = label;
  tablaModeTonic.appendChild(opt2);
}

function syncTablaTonicSelects(freq) {
  const val = String(freq);
  tablaTonicSelect.value = val;
  tablaModeTonic.value = val;
}

function saveTablaTonicFallback(freq) {
  const match = TABLA_TONICS.find((t) => Math.abs(t.freq - freq) < 0.01);
  if (!match) return CONFIG.tabla?.tonic ?? 329.63;
  CONFIG.tabla = { ...(CONFIG.tabla || {}), tonic: match.freq };
  try {
    window.localStorage.setItem('airguitar.tabla.tonic', String(match.freq));
  } catch {
    // Ignore storage errors.
  }
  return match.freq;
}

syncTablaTonicSelects(CONFIG.tabla?.tonic ?? 329.63);

tablaTonicSelect.addEventListener('change', () => {
  if (!audio) {
    syncTablaTonicSelects(CONFIG.tabla?.tonic ?? 329.63);
    return;
  }
  const applied = audio.setTablaTonic(Number(tablaTonicSelect.value));
  syncTablaTonicSelects(applied);
});

tablaModeTonic.addEventListener('change', () => {
  const val = Number(tablaModeTonic.value);
  const applied = audio ? audio.setTablaTonic(val) : saveTablaTonicFallback(val);
  syncTablaTonicSelects(applied);
});

tablaBtn.addEventListener('click', () => {
  tablaPanel.hidden = !tablaPanel.hidden;
  tablaBtn.setAttribute('aria-pressed', String(!tablaPanel.hidden));
});

function loadSavedTheka() {
  try {
    const raw = window.localStorage.getItem(THEKA_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const name = THEKAS[parsed?.name] ? parsed.name : 'teental';
      const num = Math.round(Number(parsed?.bpm));
      const bpm = Number.isFinite(num) && num >= 50 && num <= 160 ? num : 80;
      return { name, bpm };
    }
  } catch {
    // Ignore storage/parse errors.
  }
  return { name: 'teental', bpm: 80 };
}

function saveThekaSettings(state) {
  try {
    window.localStorage.setItem(THEKA_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors.
  }
}

const thekaState = loadSavedTheka();
let thekaBeatBoxes = [];
let thekaActiveBeat = -1;
let theka = null;
let startPressed = false;

function highlightThekaBeat(index) {
  thekaActiveBeat = index;
  for (let i = 0; i < thekaBeatBoxes.length; i += 1) {
    thekaBeatBoxes[i].classList.toggle('active', i === index);
  }
}

function renderThekaBeats() {
  const def = THEKAS[thekaState.name] ?? THEKAS.teental;
  const boxes = def.bols.map((bol, idx) => {
    const box = document.createElement('div');
    box.className = idx === 0 ? 'theka-beat sam' : 'theka-beat';
    const bolSpan = document.createElement('span');
    bolSpan.className = 'theka-bol';
    bolSpan.textContent = bol.toUpperCase();
    const numSpan = document.createElement('span');
    numSpan.className = 'theka-num';
    numSpan.textContent = String(idx + 1);
    box.append(bolSpan, numSpan);
    return box;
  });
  thekaBeatBoxes = boxes;
  thekaBeats.replaceChildren(...boxes);
  highlightThekaBeat(-1);
}

function syncThekaControls() {
  thekaSelect.value = thekaState.name;
  thekaBpmRange.value = String(thekaState.bpm);
  thekaBpmVal.textContent = String(thekaState.bpm);
  thekaBtn.setAttribute('aria-pressed', String(Boolean(theka?.isPlaying())));
}

async function toggleThekaLoop() {
  if (!startPressed || !theka || !audioCtx) return;
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  if (theka.isPlaying()) {
    theka.stop();
    highlightThekaBeat(-1);
  } else {
    theka.start(thekaState.name, thekaState.bpm);
  }
  syncThekaControls();
}

thekaSelect.addEventListener('change', () => {
  if (!THEKAS[thekaSelect.value]) return;
  thekaState.name = thekaSelect.value;
  saveThekaSettings(thekaState);
  renderThekaBeats();
  if (theka?.isPlaying()) {
    theka.start(thekaState.name, thekaState.bpm);
    syncThekaControls();
  }
});

thekaBpmRange.addEventListener('input', () => {
  const num = Math.round(Number(thekaBpmRange.value));
  thekaState.bpm = Number.isFinite(num) ? Math.max(50, Math.min(160, num)) : 80;
  thekaBpmVal.textContent = String(thekaState.bpm);
  saveThekaSettings(thekaState);
  if (theka?.isPlaying()) {
    theka.setBpm(thekaState.bpm);
  }
});

thekaBtn.addEventListener('click', toggleThekaLoop);

renderThekaBeats();
syncThekaControls();

window.__instrumentTest = () => {
  let sr = audioCtx?.sampleRate;
  let tempCtx = null;
  if (!sr) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    tempCtx = new AudioCtx();
    sr = tempCtx.sampleRate;
  }

  const testFreqs = [98, 164.81, 329.63, 659.26];
  const i0 = Math.floor(0.15 * sr);
  const i1 = Math.floor(0.55 * sr);
  const rows = [];

  for (const inst of INSTRUMENTS) {
    for (const freq of testFreqs) {
      const { samples, rate } = renderNote(inst, freq, sr);
      let hasNonFinite = false;
      let peak = 0;
      for (let i = 0; i < samples.length; i += 1) {
        const val = samples[i];
        if (!Number.isFinite(val)) hasNonFinite = true;
        const absVal = Math.abs(val);
        if (absVal > peak) peak = absVal;
      }

      const N = Math.round(sr / freq);
      const autocorr = (lag) => {
        let sum = 0;
        for (let i = i0; i < i1; i += 1) {
          sum += samples[i] * samples[i + lag];
        }
        return sum;
      };

      let bestLag = N - 3;
      let bestSum = -Infinity;
      for (let lag = N - 3; lag <= N + 2; lag += 1) {
        const s = autocorr(lag);
        if (s > bestSum) {
          bestSum = s;
          bestLag = lag;
        }
      }

      const y1 = autocorr(bestLag - 1);
      const y2 = bestSum;
      const y3 = autocorr(bestLag + 1);
      const denom = 2 * (y1 - 2 * y2 + y3);
      const delta = denom !== 0 ? (y1 - y3) / denom : 0;
      const p = bestLag + delta;
      const cents = 1200 * Math.log2(sr / (p / rate) / freq);

      const ok =
        !hasNonFinite &&
        samples[samples.length - 1] === 0 &&
        peak <= 0.9 + 0.000001 &&
        Math.abs(cents) <= 5;

      rows.push({
        instrument: inst.id,
        freq,
        cents: Number(cents.toFixed(2)),
        peak: Number(peak.toFixed(4)),
        lastSample: samples[samples.length - 1],
        status: ok ? 'ok' : 'FAIL',
      });
    }
  }

  if (tempCtx) tempCtx.close();
  console.table(rows);
  return rows;
};

window.__thekaTest = () => {
  const rows = [];
  for (const [name, def] of Object.entries(THEKAS)) {
    const list = scheduleBeats(name, 10, 120, 2 * def.beats);
    const countOk = list.length === 2 * def.beats;
    let spacingOk = list.length > 0 && Math.abs(list[0].time - 10) <= 0.000001;
    for (let i = 1; i < list.length; i += 1) {
      if (Math.abs((list[i].time - list[i - 1].time) - 0.5) > 0.000001) {
        spacingOk = false;
      }
    }
    let repeatOk = list.length >= 2 * def.beats;
    for (let i = 0; i < def.beats && repeatOk; i += 1) {
      if (list[i].bol !== list[i + def.beats].bol) {
        repeatOk = false;
      }
    }
    const bolsValid = list.every((item) => Boolean(BOLS[item.bol]));

    rows.push({ check: `${name}:count`, detail: `${list.length}/${2 * def.beats}`, status: countOk ? 'ok' : 'FAIL' });
    rows.push({ check: `${name}:spacing`, detail: '0.5s step', status: spacingOk ? 'ok' : 'FAIL' });
    rows.push({ check: `${name}:repeat`, detail: `cycle ${def.beats}`, status: repeatOk ? 'ok' : 'FAIL' });
    rows.push({ check: `${name}:bolsInBOLS`, detail: `${list.length} bols`, status: bolsValid ? 'ok' : 'FAIL' });
  }

  const expectedTeental = 'dha dhin dhin dha dha dhin dhin dha dha tin tin ta ta dhin dhin dha'.split(' ');
  const teentalMatch =
    THEKAS.teental.bols.length === expectedTeental.length &&
    THEKAS.teental.bols.every((b, i) => b === expectedTeental[i]);
  rows.push({
    check: 'teental:exactBols',
    detail: `${THEKAS.teental.bols.length} bols`,
    status: teentalMatch ? 'ok' : 'FAIL',
  });

  console.table(rows);
  return rows;
};

window.__pinchTest = () => {
  const makeFakeHand = (cx, cy, gapPx) => {
    const hand = Array.from({ length: 21 }, (_, idx) => ({
      x: cx + (idx % 5) * 6 - 12,
      y: cy - Math.floor(idx / 5) * 28,
    }));
    // Hand scale = max(dist(0,9)=120, dist(5,17)=50, dist(0,5)=103) = 120 px
    hand[0] = { x: cx, y: cy };
    hand[5] = { x: cx - 25, y: cy - 100 };
    hand[9] = { x: cx, y: cy - 120 };
    hand[17] = { x: cx + 25, y: cy - 100 };
    hand[4] = { x: cx - gapPx / 2, y: cy - 150 };
    hand[8] = { x: cx + gapPx / 2, y: cy - 150 };
    return hand;
  };

  const testPinch = createPinch(CONFIG);
  const frameW = 1280;
  const r1 = testPinch.update([makeFakeHand(300, 400, 10), makeFakeHand(900, 400, 10)], 0, frameW);
  const r2 = testPinch.update([makeFakeHand(300, 400, 10), makeFakeHand(900, 400, 10)], 33, frameW);
  const r3 = testPinch.update([makeFakeHand(300, 400, 60), makeFakeHand(900, 400, 60)], 66, frameW);

  const byId = (arr, id) => arr.find((item) => item.id === id);
  const results = {};
  for (const id of ['L', 'R']) {
    const s1 = byId(r1, id);
    const s2 = byId(r2, id);
    const s3 = byId(r3, id);
    const ok = Boolean(s1?.pinching === true && s2?.pinching === true && s3?.pinching === false);
    results[id] = ok ? 'ok' : 'FAIL';
    console.log(`__pinchTest ${id}:`, results[id], {
      call1: s1?.pinching,
      call2: s2?.pinching,
      call3: s3?.pinching,
      ratio1: s1 ? Number(s1.ratio.toFixed(3)) : null,
      ratio3: s3 ? Number(s3.ratio.toFixed(3)) : null,
    });
  }
  return results;
};

window.__tablaTest = () => {
  let sr = audioCtx?.sampleRate;
  let tempCtx = null;
  if (!sr) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    tempCtx = new AudioCtx();
    sr = tempCtx.sampleRate;
  }

  const tonic = 329.63;
  const TWO_PI = Math.PI * 2;
  const goertzelStrength = (samples, f, startSec, endSec) => {
    const n0 = Math.floor(startSec * sr);
    const n1 = Math.min(samples.length, Math.floor(endSec * sr));
    const w = (TWO_PI * f) / sr;
    let re = 0;
    let im = 0;
    for (let n = n0; n < n1; n += 1) {
      const x = samples[n];
      re += x * Math.cos(w * n);
      im += x * Math.sin(w * n);
    }
    return Math.hypot(re, im);
  };
  const rmsRange = (samples, startSec, endSec) => {
    const n0 = Math.floor(startSec * sr);
    const n1 = Math.min(samples.length, Math.floor(endSec * sr));
    let sum = 0;
    for (let n = n0; n < n1; n += 1) {
      sum += samples[n] * samples[n];
    }
    return Math.sqrt(sum / Math.max(1, n1 - n0));
  };

  const rendered = {};
  const rows = [];
  for (const name of Object.keys(RECIPES)) {
    const samples = renderStroke(name, tonic, sr);
    rendered[name] = samples;
    let finite = true;
    let peak = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const v = samples[i];
      if (!Number.isFinite(v)) finite = false;
      const av = Math.abs(v);
      if (av > peak) peak = av;
    }
    const last = samples[samples.length - 1];
    const ok = finite && last === 0 && peak <= 0.9 + 0.000001;
    rows.push({
      check: `${name}:envelope`,
      detail: `peak=${peak.toFixed(4)} last=${last}`,
      status: ok ? 'ok' : 'FAIL',
    });
  }

  const dayanPartials = (samples) =>
    [1, 2, 3, 4, 5].map((k) => ({
      k,
      strength: goertzelStrength(samples, tonic * k, 0, 0.15),
    }));

  const naRanked = dayanPartials(rendered.na).sort((a, b) => b.strength - a.strength);
  rows.push({
    check: 'na:partial2',
    detail: `top=${naRanked[0].k}`,
    status: naRanked[0].k === 2 ? 'ok' : 'FAIL',
  });

  const tunRanked = dayanPartials(rendered.tun).sort((a, b) => b.strength - a.strength);
  rows.push({
    check: 'tun:partial1',
    detail: `top=${tunRanked[0].k}`,
    status: tunRanked[0].k === 1 ? 'ok' : 'FAIL',
  });

  const tinRanked = dayanPartials(rendered.tin).sort((a, b) => b.strength - a.strength);
  const tinTopTwo = [tinRanked[0].k, tinRanked[1].k];
  rows.push({
    check: 'tin:partials1&2',
    detail: `top2=${tinTopTwo.join(',')}`,
    status: tinTopTwo.includes(1) && tinTopTwo.includes(2) ? 'ok' : 'FAIL',
  });

  const tiEarly = rmsRange(rendered.ti, 0, 0.05);
  const tiLate = rmsRange(rendered.ti, 0.17, 0.22);
  rows.push({
    check: 'ti:dryStop',
    detail: `ratio=${(tiLate / (tiEarly || 1)).toFixed(4)}`,
    status: tiLate < 0.02 * tiEarly ? 'ok' : 'FAIL',
  });

  let bestGeF = 0;
  let bestGeMag = -Infinity;
  for (let i = 0; i <= 500; i += 1) {
    const f = 60 + i * 0.1;
    const mag = goertzelStrength(rendered.ge, f, 0.25, 0.8);
    if (mag > bestGeMag) {
      bestGeMag = mag;
      bestGeF = f;
    }
  }
  rows.push({
    check: 'ge:pitch',
    detail: `peak=${bestGeF.toFixed(1)}Hz (target ${(tonic / 4).toFixed(2)}Hz)`,
    status: Math.abs(bestGeF - tonic / 4) <= 1 ? 'ok' : 'FAIL',
  });

  if (tempCtx) tempCtx.close();
  console.table(rows);
  return rows;
};

window.__thekaTest = () => {
  const rows = [];
  for (const [name, def] of Object.entries(THEKAS)) {
    const list = scheduleBeats(name, 10, 120, 2 * def.beats);
    const countOk = list.length === 2 * def.beats;
    let spacingOk = list.length > 0 && Math.abs(list[0].time - 10) <= 0.000001;
    for (let i = 1; i < list.length; i += 1) {
      if (Math.abs((list[i].time - list[i - 1].time) - 0.5) > 0.000001) {
        spacingOk = false;
      }
    }
    let repeatOk = list.length >= 2 * def.beats;
    for (let i = 0; i < def.beats && repeatOk; i += 1) {
      if (list[i].bol !== list[i + def.beats].bol) {
        repeatOk = false;
      }
    }
    const bolsValid = list.every((item) => Boolean(BOLS[item.bol]));

    rows.push({ check: `${name}:count`, detail: `${list.length}/${2 * def.beats}`, status: countOk ? 'ok' : 'FAIL' });
    rows.push({ check: `${name}:spacing`, detail: '0.5s step', status: spacingOk ? 'ok' : 'FAIL' });
    rows.push({ check: `${name}:repeat`, detail: `cycle ${def.beats}`, status: repeatOk ? 'ok' : 'FAIL' });
    rows.push({ check: `${name}:bolsInBOLS`, detail: `${list.length} bols`, status: bolsValid ? 'ok' : 'FAIL' });
  }

  const expectedTeental = 'dha dhin dhin dha dha dhin dhin dha dha tin tin ta ta dhin dhin dha'.split(' ');
  const teentalMatch =
    THEKAS.teental.bols.length === expectedTeental.length &&
    THEKAS.teental.bols.every((b, i) => b === expectedTeental[i]);
  rows.push({
    check: 'teental:exactBols',
    detail: `${THEKAS.teental.bols.length} bols`,
    status: teentalMatch ? 'ok' : 'FAIL',
  });

  console.table(rows);
  return rows;
};

function createPlayerState(id, label, accentHex, stringColor, fxHues) {
  return {
    id,
    label,
    accentHex,
    stringColor,
    stringWeb: createStringWeb(),
    strum: createStrumDetector(CONFIG),
    chordSelector: createChordSelector(),
    fx: createFx(fxHues),
    voice: null,
    web: { visible: false, strings: [], strumTips: [] },
    chordIndex: 0,
    pinching: false,
    muteCooldownUntil: 0,
    prevStrumWrist: null,
    prevStrumWristMs: 0,
    smoothWristSpeed: 0,
    vibratoCents: 0,
  };
}

const players = [
  createPlayerState('A', 'A', '#67e8f9', 'rgba(103, 232, 249, 0.88)', CONFIG.playerAHues),
  createPlayerState('B', 'B', '#f472b6', 'rgba(244, 114, 182, 0.88)', CONFIG.playerBHues),
];
const remoteFx = createFx([280, 280, 280, 280, 280]);
const FREE_TIP_IDS = [4, 8, 12, 16, 20];

const pinch = createPinch(CONFIG);
const freeStrings = createFreeStrings(CONFIG);
const freeStrum = createStrumDetector(CONFIG);
const freeFx = createFx();
const tablaFx = createFx();
const freeTipSmooth = new Map();
const tablaHands = new Map();
const tablaRings = [];
const pluckLatencies = [];
const detectToSoundLatencies = [];

let landmarker = null;
let audio = null;
let drums = null;
let net = null;
let audioCtx = null;
let recordDest = null;
let recorder = null;
let loopStarted = false;
let introStartMs = 0;
let lastFrameMs = 0;
let stageWidth = 1280;
let stageHeight = 720;
let stageDpr = 1;
let bloomCleared = false;
let frameTimesSum = 0;
let frameTimesCount = 0;
let slowBloomChecks = 0;
let debugLogLastMs = 0;
let debugFrameMsSum = 0;
let debugFrameCount = 0;
let lastVideoTime = -1;
let frameDetectStartMs = 0;
let loggedFirstDetect = false;
let loggedFirstHand = false;
let detectedHands = [];
let assignedPairs = [null, null];
let pinchStates = [];
let twoPlayerMode = false;
let debugOverlay = false;
let skeletonToastUntil = 0;
let pluckCount = 0;
let freePluckCount = 0;
let lastNoteName = '--';
let freePinching = false;
let freePrevWrist = null;
let freePrevWristMs = 0;
let freeSmoothSpeed = 0;
let freeVibratoCents = 0;
let remoteHitCount = 0;
let netRttMs = null;
let tablaTiReFlip = false;
let tablaLastCentreMs = 0;
let tablaLastDayan = { stroke: '', ms: -Infinity };
let tablaLastBayan = { stroke: '', ms: -Infinity };
let tablaHudLabel = '';
let tablaHudLabelUntil = 0;
let tablaActiveMeend = null;
let tablaPointer = null; // { id, x, y }

// 1-second rolling counters so HUD readouts stay readable instead of jittering every frame.
let fpsWindowStart = 0;
let renderFrames = 0;
let detectFrames = 0;
let renderFps = 0;
let detectFps = 0;

function syncTwoPlayerButton() {
  const isHands = CONFIG.mode === 'hands';
  twoPlayerBtn.disabled = !isHands;
  if (!isHands) {
    twoPlayerBtn.title = 'Two-player mode is only available in Hands mode (press M to switch)';
    twoPlayerBtn.textContent = '2P: Off';
    twoPlayerBtn.setAttribute('aria-pressed', 'false');
  } else {
    twoPlayerBtn.title = 'Toggle 2-player duet mode (4 hands)';
    twoPlayerBtn.textContent = twoPlayerMode ? '2P: On' : '2P: Off';
    twoPlayerBtn.setAttribute('aria-pressed', String(twoPlayerMode));
  }
}

function syncModeUi() {
  const isTabla = CONFIG.mode === 'tabla';
  instBar.hidden = isTabla;
  splitBtn.hidden = isTabla;
  if (isTabla) {
    splitPanel.hidden = true;
    syncGuideCard(false, false);
  }
  tablaModeBar.hidden = !isTabla;
  if (isTabla && !loopStarted) {
    loopStarted = true;
    requestAnimationFrame(drawFrame);
  }
}

function resetTablaSession() {
  if (tablaActiveMeend) {
    audio?.releaseStroke(tablaActiveMeend.source);
    tablaActiveMeend = null;
  }
  tablaHands.clear();
  tablaPointer = null;
}

function switchMode() {
  const nextIndex = (VALID_MODES.indexOf(CONFIG.mode) + 1) % VALID_MODES.length;
  CONFIG.mode = VALID_MODES[nextIndex];
  console.log('[mode]', CONFIG.mode);
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, CONFIG.mode);
  } catch {
    // Ignore storage errors.
  }
  freeStrum.reset();
  for (const player of players) {
    player.strum.reset();
    player.pinching = false;
  }
  freeStrings.cancelActive();
  resetTablaSession();
  freePinching = false;
  freePrevWrist = null;
  freeSmoothSpeed = 0;
  freeVibratoCents = 0;
  if (audio) {
    audio.fadeOutAll(0.05);
    audio.setAllVibrato(0);
  }
  if (CONFIG.mode !== 'hands') {
    twoPlayerMode = false;
  }
  if (audio && CONFIG.mode !== 'tabla') {
    audio.preload(getPreloadFreqsForMode(), [selectedInstrumentId]);
    if (CONFIG.split) audio.preloadSplitVoices(getPreloadFreqsForMode());
  }
  syncTwoPlayerButton();
  syncModeUi();
  syncSplitUi(true);
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) {
    return;
  }
  if (e.key === 'd' || e.key === 'D') {
    debugOverlay = !debugOverlay;
  } else if (e.key === 't' || e.key === 'T') {
    toggleThekaLoop();
  } else if (e.key === 'v' || e.key === 'V') {
    toggleSplitVoices();
  } else if (e.key === 'i' || e.key === 'I') {
    const idx = INSTRUMENTS.findIndex((inst) => inst.id === selectedInstrumentId);
    const step = e.shiftKey ? -1 : 1;
    const next = INSTRUMENTS[(idx + step + INSTRUMENTS.length) % INSTRUMENTS.length];
    selectInstrument(next.id);
  } else if (e.key === 'k' || e.key === 'K') {
    const idx = SKELETON_STYLES.indexOf(CONFIG.skeleton);
    CONFIG.skeleton = SKELETON_STYLES[(idx + 1) % SKELETON_STYLES.length];
    skeletonToastUntil = performance.now() + 1500;
    try {
      window.localStorage.setItem(SKELETON_STORAGE_KEY, CONFIG.skeleton);
    } catch {
      // Ignore storage errors.
    }
  } else if (e.key === 'g' || e.key === 'G') {
    CONFIG.glowMode = CONFIG.glowMode === 'lime' ? 'spectrum' : 'lime';
  } else if (e.key === 'b' || e.key === 'B') {
    CONFIG.bloom = !CONFIG.bloom;
    slowBloomChecks = 0;
    bloomA.hidden = !CONFIG.bloom;
    bloomB.hidden = !CONFIG.bloom;
    if (!CONFIG.bloom) {
      bloomACtx.clearRect(0, 0, bloomA.width, bloomA.height);
      bloomBCtx.clearRect(0, 0, bloomB.width, bloomB.height);
      bloomCleared = true;
    }
  } else if (e.key === 'm' || e.key === 'M') {
    switchMode();
  } else if (e.key === 'p' || e.key === 'P') {
    if (CONFIG.mode === 'hands') {
      CONFIG.tuningMode = CONFIG.tuningMode === 'chords' ? 'pentatonic' : 'chords';
      for (const player of players) {
        if (player.voice) {
          player.voice.setTuning(getActivePreset(player.chordIndex).freqs);
        }
      }
    }
  } else if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') {
    if (CONFIG.mode === 'free') {
      freeStrings.removeLast();
      syncSplitUi();
    }
  } else if (e.key === 'c' || e.key === 'C') {
    if (CONFIG.mode === 'free') {
      freeStrings.clear();
      syncSplitUi();
    }
  }
});

twoPlayerBtn.addEventListener('click', () => {
  if (CONFIG.mode !== 'hands') return;
  twoPlayerMode = !twoPlayerMode;
  syncTwoPlayerButton();
});

function getActivePreset(bandIndex) {
  const bank = CONFIG.tuningMode === 'pentatonic' ? PENTATONIC_WINDOWS : CHORDS;
  return bank[bandIndex] ?? bank[0];
}

drumBtn.addEventListener('click', async () => {
  if (!drums || !audioCtx) return;
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  if (drums.isRunning()) {
    drums.stop();
    drumBtn.textContent = 'Start drums';
    drumBtn.setAttribute('aria-pressed', 'false');
  } else {
    drums.start();
    drumBtn.textContent = 'Stop drums';
    drumBtn.setAttribute('aria-pressed', 'true');
  }
});

bpmRange.addEventListener('input', () => {
  bpmVal.textContent = bpmRange.value;
  if (drums) {
    drums.setBpm(Number(bpmRange.value));
  }
});

recBtn.addEventListener('click', () => {
  if (recorder && recorder.state === 'recording') {
    recorder.stop();
    recBtn.textContent = 'Record';
    recBtn.setAttribute('aria-pressed', 'false');
    return;
  }

  if (!recordDest) return;
  const mimeType =
    typeof MediaRecorder !== 'undefined'
      ? REC_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
      : null;

  if (!mimeType) {
    msg.textContent = 'Recording is not supported in this browser (no WebM MediaRecorder codec available).';
    return;
  }

  msg.textContent = '';
  const canvasStream = recCanvas.captureStream(30);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...recordDest.stream.getAudioTracks(),
  ]);

  const chunks = [];
  recorder = new MediaRecorder(combinedStream, { mimeType });
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  recorder.onstop = () => {
    for (const track of canvasStream.getTracks()) {
      track.stop();
    }
    const blob = new Blob(chunks, { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'air-guitar-jam.webm';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    recorder = null;
  };

  recorder.start();
  recBtn.textContent = 'Stop';
  recBtn.setAttribute('aria-pressed', 'true');
});

jamBtn.addEventListener('click', () => {
  jamPanel.hidden = !jamPanel.hidden;
  jamBtn.setAttribute('aria-pressed', String(!jamPanel.hidden));
});

closeJamBtn.addEventListener('click', () => {
  jamPanel.hidden = true;
  jamBtn.setAttribute('aria-pressed', 'false');
});

offerBtn.addEventListener('click', async () => {
  if (!net) return;
  try {
    sdpText.value = await net.createOffer();
    sdpText.select();
  } catch (err) {
    jamStatus.textContent = `Offer failed: ${err.message}`;
  }
});

acceptOfferBtn.addEventListener('click', async () => {
  if (!net) return;
  try {
    sdpText.value = await net.acceptOffer(sdpText.value);
    sdpText.select();
  } catch (err) {
    jamStatus.textContent = `Accept offer failed: ${err.message}`;
  }
});

acceptAnswerBtn.addEventListener('click', async () => {
  if (!net) return;
  try {
    await net.acceptAnswer(sdpText.value);
  } catch (err) {
    jamStatus.textContent = `Accept answer failed: ${err.message}`;
  }
});

function buildFreeTips(hands, pinches, frameWidth) {
  const pinchById = new Map(pinches.map((p) => [p.id, p]));
  const sorted = [...hands].sort((a, b) => a[0].x - b[0].x);
  const tips = [];
  const activeKeys = new Set();

  for (let i = 0; i < sorted.length; i += 1) {
    const hand = sorted[i];
    const id =
      sorted.length === 1
        ? hand[0].x < frameWidth / 2
          ? 'L'
          : 'R'
        : i === 0
          ? 'L'
          : i === 1
            ? 'R'
            : i % 2 === 0
              ? `L${Math.floor(i / 2) + 1}`
              : `R${Math.floor(i / 2) + 1}`;

    if (pinchById.get(id)?.pinching) continue;

    for (const lmId of FREE_TIP_IDS) {
      const key = `${id}${lmId}`;
      const raw = hand[lmId];
      let pt = freeTipSmooth.get(key);
      if (!pt) {
        pt = { x: raw.x, y: raw.y };
        freeTipSmooth.set(key, pt);
      } else {
        pt.x += CONFIG.smoothing * (raw.x - pt.x);
        pt.y += CONFIG.smoothing * (raw.y - pt.y);
      }
      activeKeys.add(key);
      tips.push({ key, p: { x: pt.x, y: pt.y } });
    }
  }

  for (const key of freeTipSmooth.keys()) {
    if (!activeKeys.has(key)) freeTipSmooth.delete(key);
  }
  return tips;
}

function medianOf(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function logLatencyBatch() {
  const medianPluckMs = medianOf(pluckLatencies);
  pluckLatencies.length = 0;

  const summary = { medianPluckMs: Number(medianPluckMs.toFixed(3)) };
  if (detectToSoundLatencies.length > 0) {
    summary.medianDetectToSoundMs = Number(medianOf(detectToSoundLatencies).toFixed(2));
    detectToSoundLatencies.length = 0;
  }
  if (audioCtx && typeof audioCtx.baseLatency === 'number') {
    summary.baseLatencyMs = Number((audioCtx.baseLatency * 1000).toFixed(2));
  }
  if (audioCtx && typeof audioCtx.outputLatency === 'number') {
    summary.outputLatencyMs = Number((audioCtx.outputLatency * 1000).toFixed(2));
  }
  console.log('Latency (ms):', summary);
}

function recordPluckTiming(pluckStartMs) {
  const after = performance.now();
  pluckLatencies.push(after - pluckStartMs);
  if (frameDetectStartMs > 0) {
    detectToSoundLatencies.push(after - frameDetectStartMs);
  }
  if (pluckLatencies.length >= 20) {
    logLatencyBatch();
  }
}

function getTablaPads(w, h) {
  const dayan = {
    drum: 'dayan',
    x: 0.72 * w,
    y: 0.5 * h,
    r: 0.16 * w,
  };
  const bayanR = 0.2 * w;
  const bayanX = 0.29 * w;
  const bayanY = 0.5 * h;
  const bayan = {
    drum: 'bayan',
    x: bayanX,
    y: bayanY,
    r: bayanR,
    syahiX: bayanX + 0.28 * bayanR,
    syahiY: bayanY + 0.2 * bayanR,
    syahiR: 0.3 * bayanR,
  };
  return { dayan, bayan };
}

function assignTablaHandIds(hands, w) {
  const sorted = [...hands].sort((a, b) => a[0].x - b[0].x);
  if (sorted.length === 1) {
    return [{ id: sorted[0][0].x < w / 2 ? 'L' : 'R', hand: sorted[0] }];
  }
  return sorted.map((hand, i) => {
    if (i === 0) return { id: 'L', hand };
    if (i === 1) return { id: 'R', hand };
    return { id: i % 2 === 0 ? `L${Math.floor(i / 2) + 1}` : `R${Math.floor(i / 2) + 1}`, hand };
  });
}

function triggerTablaHitAt(x, y, velocity, controllerId, nowMs, maxR = 1) {
  const { dayan, bayan } = getTablaPads(stageWidth, stageHeight);
  const dDayan = Math.hypot(x - dayan.x, y - dayan.y);
  const rDayan = dDayan / dayan.r;
  const dBayan = Math.hypot(x - bayan.x, y - bayan.y);
  const rBayan = dBayan / bayan.r;

  let pad = null;
  let rNorm = Infinity;
  if (rDayan <= maxR) {
    pad = dayan;
    rNorm = Math.min(rDayan, 1);
  } else if (rBayan <= maxR) {
    pad = bayan;
    rNorm = Math.min(rBayan, 1);
  }
  if (!pad) return null;

  let stroke;
  if (pad.drum === 'dayan') {
    if (rNorm < 0.22) {
      if (tablaLastCentreMs === 0 || nowMs - tablaLastCentreMs > 600) {
        tablaTiReFlip = false;
      }
      stroke = dayanStroke(rNorm, tablaTiReFlip);
      tablaTiReFlip = !tablaTiReFlip;
      tablaLastCentreMs = nowMs;
    } else {
      stroke = dayanStroke(rNorm, false);
    }
  } else {
    stroke = bayanStroke(rNorm);
  }

  const source = audio ? audio.playStroke(stroke, velocity) : null;
  if (stroke === 'ge') {
    if (tablaActiveMeend) {
      audio?.releaseStroke(tablaActiveMeend.source);
      tablaActiveMeend = null;
    }
    if (source) {
      tablaActiveMeend = {
        source,
        controllerId,
        startMs: nowMs,
        d0: Math.hypot(x - bayan.syahiX, y - bayan.syahiY),
        semitones: 0,
      };
    }
  }

  tablaRings.push({ x: pad.x, y: pad.y, baseR: pad.r, t0: nowMs });
  if (tablaRings.length > 16) tablaRings.shift();
  tablaFx.emitSparks(x, y, 0, -1, velocity * 1000, 72);
  tablaFx.addFlash(x, y, nowMs, 0.75);

  if (pad.drum === 'dayan') {
    tablaLastDayan = { stroke, ms: nowMs };
  } else {
    tablaLastBayan = { stroke, ms: nowMs };
  }

  let display = stroke.toUpperCase();
  if (
    tablaLastDayan.stroke &&
    tablaLastBayan.stroke &&
    Math.abs(tablaLastDayan.ms - tablaLastBayan.ms) <= 60
  ) {
    if (tablaLastDayan.stroke === 'na' && tablaLastBayan.stroke === 'ge') {
      display = 'DHA';
    } else if (tablaLastDayan.stroke === 'tin' && tablaLastBayan.stroke === 'ge') {
      display = 'DHIN';
    } else {
      display = `${tablaLastDayan.stroke.toUpperCase()}+${tablaLastBayan.stroke.toUpperCase()}`;
    }
  }
  tablaHudLabel = display;
  tablaHudLabelUntil = nowMs + 800;
  lastNoteName = display;
  return stroke;
}

function updateTablaHands(hands, detected, w, h, nowMs) {
  if (!detected && !(hands.length === 0 && tablaHands.size > 0)) return;

  const { dayan, bayan } = getTablaPads(w, h);
  const seenIds = new Set();

  for (const { id, hand } of assignTablaHandIds(hands, w)) {
    seenIds.add(id);
    const raw = hand[8];
    let st = tablaHands.get(id);
    if (!st) {
      st = {
        id,
        smooth: { x: raw.x, y: raw.y },
        prevY: raw.y,
        prevMs: nowMs,
        vy: 0,
        armed: true,
        rearmAtMs: 0,
      };
      tablaHands.set(id, st);
      continue;
    }

    st.smooth.x += CONFIG.smoothing * (raw.x - st.smooth.x);
    st.smooth.y += CONFIG.smoothing * (raw.y - st.smooth.y);
    if (nowMs > st.prevMs) {
      const dt = (nowMs - st.prevMs) / 1000;
      const instVy = (st.smooth.y - st.prevY) / dt / w;
      st.vy += 0.5 * (instVy - st.vy);
      st.prevY = st.smooth.y;
      st.prevMs = nowMs;
    }

    if (!st.armed && (nowMs >= st.rearmAtMs || st.vy < -0.3)) {
      st.armed = true;
    }

    if (st.armed && st.vy > CONFIG.tabla.hitSpeed) {
      const inDayan = Math.hypot(st.smooth.x - dayan.x, st.smooth.y - dayan.y) <= 1.05 * dayan.r;
      const inBayan = Math.hypot(st.smooth.x - bayan.x, st.smooth.y - bayan.y) <= 1.05 * bayan.r;
      if (inDayan || inBayan) {
        const span = Math.max(1e-6, CONFIG.tabla.fullSpeed - CONFIG.tabla.hitSpeed);
        const norm = Math.max(0, Math.min(1, (st.vy - CONFIG.tabla.hitSpeed) / span));
        const velocity = 0.25 + 0.75 * norm;
        st.armed = false;
        st.rearmAtMs = nowMs + CONFIG.tabla.rearmMs;
        triggerTablaHitAt(st.smooth.x, st.smooth.y, velocity, id, nowMs, 1.05);
      }
    }
  }

  for (const id of tablaHands.keys()) {
    if (!seenIds.has(id)) {
      tablaHands.delete(id);
    }
  }
}

function updateTablaMeend(w, h, nowMs) {
  if (!tablaActiveMeend) return;
  const { bayan } = getTablaPads(w, h);
  const tip =
    tablaActiveMeend.controllerId === 'pointer'
      ? tablaPointer
      : tablaHands.get(tablaActiveMeend.controllerId)?.smooth;
  const elapsedMs = nowMs - tablaActiveMeend.startMs;
  const inside = tip && Math.hypot(tip.x - bayan.x, tip.y - bayan.y) <= 1.05 * bayan.r;

  if (inside && elapsedMs < 1200) {
    const d = Math.hypot(tip.x - bayan.syahiX, tip.y - bayan.syahiY);
    const semitones = Math.max(0, Math.min(7, ((tablaActiveMeend.d0 - d) / (0.8 * bayan.r)) * 7));
    tablaActiveMeend.semitones = semitones;
    audio?.bendStroke(tablaActiveMeend.source, semitones);
  } else {
    audio?.releaseStroke(tablaActiveMeend.source);
    tablaActiveMeend = null;
  }
}

function drawTablaPads(ctx, w, h, nowMs) {
  const { dayan, bayan } = getTablaPads(w, h);
  ctx.save();

  // Dayan syahi fill (5% inside 0.45 * radius)
  ctx.beginPath();
  ctx.arc(dayan.x, dayan.y, 0.45 * dayan.r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.fill();

  // Dayan outer + inner rings
  for (const [scale, alpha, width] of [
    [1, 0.55, 1.4],
    [0.72, 0.32, 1],
    [0.45, 0.32, 1],
    [0.22, 0.32, 1],
  ]) {
    ctx.beginPath();
    ctx.arc(dayan.x, dayan.y, dayan.r * scale, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  // Bayan syahi fill
  ctx.beginPath();
  ctx.arc(bayan.syahiX, bayan.syahiY, bayan.syahiR, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Bayan outer + inner ring
  for (const [scale, alpha, width] of [
    [1, 0.55, 1.4],
    [0.6, 0.32, 1],
  ]) {
    ctx.beginPath();
    ctx.arc(bayan.x, bayan.y, bayan.r * scale, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  // Tiny mono labels (10 px, grey)
  ctx.font = '500 10px "JetBrains Mono", ui-monospace, Consolas, monospace';
  ctx.fillStyle = '#8b8d84';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NA', dayan.x, dayan.y - 0.86 * dayan.r);
  ctx.fillText('TIN', dayan.x, dayan.y - 0.585 * dayan.r);
  ctx.fillText('TUN', dayan.x, dayan.y - 0.335 * dayan.r);
  ctx.fillText('TI · RE', dayan.x, dayan.y);
  ctx.fillText('DAYAN', dayan.x, dayan.y + dayan.r + 16);

  ctx.fillText('KE', bayan.x, bayan.y - 0.8 * bayan.r);
  ctx.fillText('GE', bayan.x - 0.1 * bayan.r, bayan.y - 0.22 * bayan.r);
  ctx.fillText('BAYAN', bayan.x, bayan.y + bayan.r + 16);

  // Growing & fading lime hit rings (450 ms)
  for (let i = tablaRings.length - 1; i >= 0; i -= 1) {
    const ring = tablaRings[i];
    const t = (nowMs - ring.t0) / 450;
    if (t >= 1) {
      tablaRings.splice(i, 1);
      continue;
    }
    const radius = ring.baseR * (0.95 + 0.28 * t);
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(214, 240, 74, ${(1 - t).toFixed(3)})`;
    ctx.lineWidth = 2.5 * (1 - 0.45 * t);
    ctx.stroke();
  }

  ctx.restore();
}

function updatePlayer(player, pair, detected, w, h, now, dtSeconds) {
  if (detected && pair) {
    const nextChord = player.chordSelector.update(pair.chord[0].y, h);
    if (nextChord !== player.chordIndex) {
      player.chordIndex = nextChord;
      if (player.voice) {
        player.voice.setTuning(getActivePreset(player.chordIndex).freqs);
      }
    }

    const chord = pair.chord;
    const palmSize = Math.hypot(chord[9].x - chord[0].x, chord[9].y - chord[0].y);
    const pinchDist = Math.hypot(chord[8].x - chord[4].x, chord[8].y - chord[4].y);
    if (palmSize > 1e-6) {
      if (!player.pinching && pinchDist < CONFIG.pinchEngageRatio * palmSize) {
        player.pinching = true;
      } else if (player.pinching && pinchDist > CONFIG.pinchReleaseRatio * palmSize) {
        player.pinching = false;
        player.muteCooldownUntil = now + CONFIG.muteCooldownMs;
      }
    }

    const wrist = pair.strum[0];
    if (player.prevStrumWrist && now > player.prevStrumWristMs) {
      const dt = (now - player.prevStrumWristMs) / 1000;
      const rawSpeed = Math.hypot(wrist.x - player.prevStrumWrist.x, wrist.y - player.prevStrumWrist.y) / dt;
      player.smoothWristSpeed += CONFIG.vibratoSmoothing * (rawSpeed - player.smoothWristSpeed);
    } else {
      player.smoothWristSpeed = 0;
    }
    player.prevStrumWrist = { x: wrist.x, y: wrist.y };
    player.prevStrumWristMs = now;
    player.vibratoCents = Math.min(player.smoothWristSpeed / CONFIG.vibratoFullSpeedPx, 1) * CONFIG.vibratoMaxCents;
    if (player.voice) {
      player.voice.setVibrato(player.vibratoCents);
    }
  } else if (detected && !pair) {
    player.pinching = false;
    player.prevStrumWrist = null;
    player.smoothWristSpeed = 0;
    player.vibratoCents = 0;
    if (player.voice) {
      player.voice.setVibrato(0);
    }
  }

  if (detected || !pair) {
    player.web = player.stringWeb.update(pair, now);
  }

  const muteGuarded = player.pinching || now < player.muteCooldownUntil;
  if (player.pinching && player.voice) {
    player.voice.muteAll();
  }

  if (!player.web.visible || muteGuarded) {
    player.strum.reset();
  } else if (detected) {
    const events = player.strum.update(player.web, now);
    for (const ev of events) {
      pluckCount += 1;
      const velocity = Math.min(ev.speed / CONFIG.fullVelocitySpeed, 1);
      console.log('PLUCK', player.id, ev.string, Math.round(ev.speed));
      player.fx.spawn(ev.string, player.web, velocity);
      const freq = getActivePreset(player.chordIndex).freqs[ev.string];
      const midiGuess = Math.round(69 + 12 * Math.log2(freq / 440));
      lastNoteName = noteName(midiGuess);
      if (net) {
        net.sendPluck(freq, velocity);
      }
      if (player.voice) {
        const t0 = performance.now();
        player.voice.pluck(ev.string, velocity, ev.string);
        recordPluckTiming(t0);
      }
    }
  }

  player.fx.update(dtSeconds);
}

function drawCornerPair(label, value, x, y, align) {
  hudCtx.textAlign = align;
  if (align === 'right') {
    hudCtx.fillStyle = '#f1f1ec';
    const valW = hudCtx.measureText(value).width;
    hudCtx.fillText(value, x, y);
    hudCtx.fillStyle = '#8b8d84';
    hudCtx.fillText(label ? `${label} ` : '', x - valW, y);
  } else {
    hudCtx.fillStyle = '#8b8d84';
    const labelText = label ? `${label} ` : '';
    const labelW = labelText ? hudCtx.measureText(labelText).width : 0;
    if (labelText) hudCtx.fillText(labelText, x, y);
    hudCtx.fillStyle = '#f1f1ec';
    hudCtx.fillText(value, x + labelW, y);
  }
}

let renderedGuideKey = '';
function syncGuideCard(isFree, showGuide) {
  guideCard.hidden = !showGuide;
  if (!showGuide) return;
  const lines = isFree ? FREE_INTRO_LINES : HANDS_INTRO_LINES;
  const key = isFree ? 'free' : 'hands';
  if (renderedGuideKey === key) return;
  renderedGuideKey = key;
  guideList.replaceChildren(
    ...lines.map((line) => {
      const li = document.createElement('li');
      li.textContent = line;
      return li;
    })
  );
}

function drawHud(handCount, nowMs) {
  const w = stageWidth;
  const h = stageHeight;
  hudCtx.setTransform(stageDpr, 0, 0, stageDpr, 0, 0);
  hudCtx.clearRect(0, 0, w, h);
  hudCtx.save();

  const isFree = CONFIG.mode === 'free';
  const isHands = CONFIG.mode === 'hands';
  const isTabla = CONFIG.mode === 'tabla';
  const compact = window.innerWidth <= 600;
  const fontSize = compact ? 9 : 10.5;
  hudCtx.font = `500 ${fontSize}px "JetBrains Mono", ui-monospace, Consolas, monospace`;
  if ('letterSpacing' in hudCtx) {
    hudCtx.letterSpacing = compact ? '1.4px' : '2px';
  }
  hudCtx.textBaseline = 'top';

  const pad = 18;
  const lineH = fontSize + 7;
  const currentTonic =
    TABLA_TONICS.find((t) => Math.abs(t.freq - (CONFIG.tabla?.tonic ?? 329.63)) < 0.01) ??
    TABLA_TONICS[5];

  // Top-left corner: Strings n / 8 (free), tonic (tabla), or chord name(s) (hands)
  if (isFree) {
    drawCornerPair('STRINGS', `${freeStrings.strings.length} / ${CONFIG.maxStrings}`, pad, pad, 'left');
  } else if (isTabla) {
    drawCornerPair('TONIC', `${currentTonic.name} · ${Math.round(currentTonic.freq)} HZ`, pad, pad, 'left');
  } else {
    const chordValue = twoPlayerMode
      ? `A ${players[0].web.visible ? getActivePreset(players[0].chordIndex).name : '--'} · B ${players[1].web.visible ? getActivePreset(players[1].chordIndex).name : '--'}`
      : players[0].web.visible
        ? getActivePreset(players[0].chordIndex).name
        : '--';
    drawCornerPair('CHORD', chordValue.toUpperCase(), pad, pad, 'left');
  }

  let tlNextY = pad + lineH;
  const anyMute = isFree ? freePinching : isHands ? players.some((p) => p.pinching) : false;
  const anyVib = isFree ? freeVibratoCents >= 3 : isHands ? players.some((p) => p.vibratoCents >= 3) : false;
  if (anyMute || anyVib) {
    const stateText = [anyMute ? 'MUTE' : '', anyVib ? 'VIBRATO' : ''].filter(Boolean).join(' · ');
    hudCtx.textAlign = 'left';
    hudCtx.fillStyle = '#d6f04a';
    hudCtx.fillText(stateText, pad, tlNextY);
    tlNextY += lineH;
  }

  const visiblePinches = isFree ? pinchStates.filter((p) => p.visible) : [];
  if (debugOverlay) {
    const pinchSummary =
      visiblePinches.length > 0
        ? visiblePinches
            .map((p) => {
              const ratioText = Number.isFinite(p.ratio) ? p.ratio.toFixed(2) : '--';
              const agoMs = Number.isFinite(p.lastSeenMs) ? Math.max(0, Math.round(nowMs - p.lastSeenMs)) : 0;
              return `${p.id}:${p.pinching ? 'YES' : 'NO'}(${ratioText},${agoMs}MS)`;
            })
            .join(' ')
        : 'NONE';
    drawCornerPair('HANDS', `${handCount} · PLUCKS ${pluckCount}`, pad, tlNextY, 'left');
    tlNextY += lineH;
    if (isFree) {
      drawCornerPair('PINCH', pinchSummary, pad, tlNextY, 'left');
    }
  }

  // Top-right corner: instrument/tonic + mode + RTT (hidden at <= 600 px)
  const currentInst = INSTRUMENTS.find((inst) => inst.id === selectedInstrumentId) ?? INSTRUMENTS[0];
  if (!compact) {
    const modeLabel = isFree
      ? `FREE · ${currentInst.short}`
      : isTabla
        ? `TABLA · ${currentTonic.name}`
        : `HANDS · ${CONFIG.tuningMode.toUpperCase()}${twoPlayerMode ? ' · 2P' : ''} · ${currentInst.short}`;
    drawCornerPair('MODE', modeLabel, w - pad, pad, 'right');
    if (netRttMs !== null) {
      drawCornerPair('RTT', `${netRttMs} MS`, w - pad, pad + lineH, 'right');
    }
  } else if (!isTabla) {
    drawCornerPair('INST', currentInst.short, pad, tlNextY, 'left');
  }

  // Bottom-left corner: persistent HANDS count + L/R indicators (and last note above it at > 600 px)
  hudCtx.textBaseline = 'bottom';
  if (!compact) {
    drawCornerPair('LAST NOTE', lastNoteName.toUpperCase(), pad, h - pad - lineH, 'left');
  }

  const hasL =
    detectedHands.length >= 2 ||
    (detectedHands.length === 1 && detectedHands[0][0].x < w / 2);
  const hasR =
    detectedHands.length >= 2 ||
    (detectedHands.length === 1 && detectedHands[0][0].x >= w / 2);
  let hx = pad;
  const hy = h - pad;
  hudCtx.textAlign = 'left';
  hudCtx.fillStyle = '#8b8d84';
  const handsLabel = 'HANDS ';
  hudCtx.fillText(handsLabel, hx, hy);
  hx += hudCtx.measureText(handsLabel).width;
  hudCtx.fillStyle = '#f1f1ec';
  const countText = `${detectedHands.length} `;
  hudCtx.fillText(countText, hx, hy);
  hx += hudCtx.measureText(countText).width + 4;
  hudCtx.fillStyle = hasL ? '#d6f04a' : '#8b8d84';
  const lText = 'L ';
  hudCtx.fillText(lText, hx, hy);
  hx += hudCtx.measureText(lText).width + 2;
  hudCtx.fillStyle = hasR ? '#d6f04a' : '#8b8d84';
  hudCtx.fillText('R', hx, hy);

  // Bottom-right corner: LOOP label when playing, and FPS (plus LOW when bloom is disabled)
  if (theka?.isPlaying()) {
    drawCornerPair('LOOP', `${thekaState.name.toUpperCase()} ${thekaState.bpm}`, w - pad, h - pad - lineH, 'right');
  }
  const fpsText = `${detectFps} / ${renderFps}${CONFIG.bloom ? '' : ' · LOW'}`;
  drawCornerPair('FPS', fpsText, w - pad, h - pad, 'right');

  // Show frosted HTML guide card or 'SHOW BOTH HANDS' prompt in hands mode
  const showGuide = isFree
    ? freePluckCount === 0 || (introStartMs > 0 && nowMs - introStartMs < INTRO_DURATION_MS)
    : isHands
      ? pluckCount === 0 && introStartMs > 0 && nowMs - introStartMs < INTRO_DURATION_MS
      : false;
  syncGuideCard(isFree, showGuide);

  if (isHands && !showGuide && !players.some((p) => p.web.visible)) {
    hudCtx.textAlign = 'center';
    hudCtx.textBaseline = 'top';
    hudCtx.fillStyle = '#8b8d84';
    hudCtx.fillText('SHOW BOTH HANDS', w / 2, pad);
  }

  if (isTabla && nowMs < tablaHudLabelUntil && tablaHudLabel) {
    hudCtx.save();
    hudCtx.font = `500 ${compact ? 16 : 22}px "JetBrains Mono", ui-monospace, Consolas, monospace`;
    hudCtx.textAlign = 'center';
    hudCtx.textBaseline = 'top';
    hudCtx.fillStyle = '#d6f04a';
    hudCtx.fillText(tablaHudLabel, w / 2, pad);
    hudCtx.restore();
  }

  if (isTabla && tablaActiveMeend) {
    const { bayan } = getTablaPads(w, h);
    hudCtx.save();
    hudCtx.fillStyle = '#d6f04a';
    const stText = `+${Math.round(tablaActiveMeend.semitones)} st`;
    if (compact) {
      hudCtx.textAlign = 'center';
      hudCtx.textBaseline = 'bottom';
      hudCtx.fillText(stText, bayan.x, bayan.y - bayan.r - 10);
    } else {
      hudCtx.textAlign = 'left';
      hudCtx.textBaseline = 'middle';
      hudCtx.fillText(stText, bayan.x + bayan.r + 10, bayan.y);
    }
    hudCtx.restore();
  }

  if (nowMs < skeletonToastUntil) {
    hudCtx.textAlign = 'center';
    hudCtx.textBaseline = 'top';
    hudCtx.fillStyle = '#d6f04a';
    hudCtx.fillText(`SKELETON ${CONFIG.skeleton.toUpperCase()}`, w / 2, pad + lineH);
  }

  // Pinch rings on hudCanvas in 'free' mode: white on open index tip, lime ring + center dot on pinch point.
  for (const hand of visiblePinches) {
    if (hand.pinching) {
      hudCtx.beginPath();
      hudCtx.arc(hand.point.x, hand.point.y, 11, 0, Math.PI * 2);
      hudCtx.strokeStyle = '#d6f04a';
      hudCtx.lineWidth = 2;
      hudCtx.stroke();

      hudCtx.beginPath();
      hudCtx.arc(hand.point.x, hand.point.y, 3, 0, Math.PI * 2);
      hudCtx.fillStyle = '#d6f04a';
      hudCtx.fill();
    } else {
      hudCtx.beginPath();
      hudCtx.arc(hand.indexTip.x, hand.indexTip.y, 7, 0, Math.PI * 2);
      hudCtx.strokeStyle = '#f1f1ec';
      hudCtx.lineWidth = 1.5;
      hudCtx.stroke();
    }
  }

  // Live note-name tag near the midpoint of any draft or grabbed free string while resizing.
  if (isFree) {
    const sizingStrings = [];
    if (freeStrings.draft) sizingStrings.push(freeStrings.draft);
    for (const str of freeStrings.strings) {
      if (freeStrings.isGrabbed(str.id)) sizingStrings.push(str);
    }
    if (sizingStrings.length > 0) {
      hudCtx.font = '500 12px "JetBrains Mono", ui-monospace, Consolas, monospace';
      hudCtx.textAlign = 'center';
      hudCtx.textBaseline = 'middle';
      for (const str of sizingStrings) {
        const len = Math.hypot(str.b.x - str.a.x, str.b.y - str.a.y);
        const { midi } = pitchForLength(len, w);
        const label = noteName(midi);
        const mx = (str.a.x + str.b.x) * 0.5;
        const my = (str.a.y + str.b.y) * 0.5 - 20;
        hudCtx.fillStyle = 'rgba(8, 8, 8, 0.78)';
        hudCtx.fillRect(mx - 24, my - 13, 48, 26);
        hudCtx.fillStyle = '#d6f04a';
        hudCtx.fillText(label, mx, my);
      }
    }
  }

  if (debugOverlay && isHands) {
    for (const player of players) {
      if (!player.web.visible) continue;
      for (let j = 0; j < player.web.strumTips.length; j += 1) {
        const tip = player.web.strumTips[j];
        hudCtx.beginPath();
        hudCtx.arc(tip.x, tip.y, 8, 0, Math.PI * 2);
        hudCtx.fillStyle = player.strum.isInDeadband(j) ? '#d6f04a' : '#f1f1ec';
        hudCtx.fill();
        hudCtx.lineWidth = 1.5;
        hudCtx.strokeStyle = '#050505';
        hudCtx.stroke();
      }
    }
  }
  hudCtx.restore();
}

function drawSplitLabel(ctx, a, b, slot) {
  const voiceId = CONFIG.stringVoices?.[slot];
  const short = SHORT_BY_ID.get(voiceId);
  if (!short) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  ctx.fillText(short, a.x + nx * 14, a.y + ny * 14);
}

function drawFrame() {
  const now = performance.now();
  const rawDtMs = lastFrameMs ? now - lastFrameMs : 0;
  const dtSeconds = lastFrameMs ? Math.min(rawDtMs / 1000, 0.1) : 0;
  if (lastFrameMs && rawDtMs < 500) {
    frameTimesSum += rawDtMs;
    frameTimesCount += 1;
    if (debugOverlay) {
      debugFrameMsSum += rawDtMs;
      debugFrameCount += 1;
    }
    if (frameTimesCount >= 60) {
      const avgMs = frameTimesSum / frameTimesCount;
      frameTimesSum = 0;
      frameTimesCount = 0;
      if (avgMs > 24) {
        slowBloomChecks += 1;
        if (slowBloomChecks >= 2 && CONFIG.bloom) {
          CONFIG.bloom = false;
          bloomA.hidden = true;
          bloomB.hidden = true;
          bloomACtx.clearRect(0, 0, bloomA.width, bloomA.height);
          bloomBCtx.clearRect(0, 0, bloomB.width, bloomB.height);
          bloomCleared = true;
          console.log(`Avg frame time ${avgMs.toFixed(1)} ms > 24 ms; disabled bloom.`);
        }
      } else {
        slowBloomChecks = 0;
      }
    }
  }
  if (debugOverlay) {
    if (!debugLogLastMs) debugLogLastMs = now;
    if (now - debugLogLastMs >= 5000 && debugFrameCount > 0) {
      const liveSparks =
        CONFIG.mode === 'free'
          ? freeFx.liveSparks + remoteFx.liveSparks
          : players.reduce((sum, p) => sum + p.fx.liveSparks, remoteFx.liveSparks);
      const avgMs = debugFrameMsSum / debugFrameCount;
      console.log('DEBUG', { liveSparks, avgFrameMs: Number(avgMs.toFixed(2)) });
      debugFrameMsSum = 0;
      debugFrameCount = 0;
      debugLogLastMs = now;
    }
  } else {
    debugLogLastMs = 0;
    debugFrameMsSum = 0;
    debugFrameCount = 0;
  }
  lastFrameMs = now;

  if (!fpsWindowStart) fpsWindowStart = now;
  renderFrames += 1;

  const w = stageWidth;
  const h = stageHeight;

  // Run MediaPipe and EMA smoothing only when the camera delivers a fresh frame so display refresh rate doesn't alter smoothing weight.
  let detected = false;
  if (landmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    let detectSource = video;
    if (CONFIG.downscaleDetection) {
      detectCtx.drawImage(video, 0, 0, detectCanvas.width, detectCanvas.height);
      detectSource = detectCanvas;
    }
    frameDetectStartMs = performance.now();
    const result = landmarker.detectForVideo(detectSource, now);
    if (!loggedFirstDetect) {
      loggedFirstDetect = true;
      console.log('[Hands 6] First detectForVideo frame:', { w, h, readyState: video.readyState });
    }
    const split = assignPlayers(result, w, h);
    detectedHands = split.hands;
    if (!loggedFirstHand && detectedHands.length > 0) {
      loggedFirstHand = true;
      console.log('[Hands 6] First skeleton detected:', {
        hands: detectedHands.length,
        landmarks: detectedHands[0].length,
      });
    }
    assignedPairs =
      CONFIG.mode === 'hands'
        ? [split.playerA, twoPlayerMode ? split.playerB : null]
        : [null, null];
    detectFrames += 1;
    detected = true;
  }

  if (CONFIG.mode === 'hands') {
    for (let i = 0; i < players.length; i += 1) {
      updatePlayer(players[i], assignedPairs[i], detected, w, h, now, dtSeconds);
    }
  } else if (CONFIG.mode === 'tabla') {
    pinchStates = [];
    freePinching = false;
    updateTablaHands(detectedHands, detected, w, h, now);
    updateTablaMeend(w, h, now);
    tablaFx.update(dtSeconds);
  } else {
    if (detected || (detectedHands.length === 0 && pinchStates.length > 0)) {
      pinchStates = pinch.update(detectedHands, now, w);
      const { committed, snappedPoints } = freeStrings.update(pinchStates, w, now);
      for (const str of committed) {
        lastNoteName = noteName(str.midi);
        const dx = str.b.x - str.a.x;
        const dy = str.b.y - str.a.y;
        const len = Math.hypot(dx, dy) || 1;
        freeFx.emitSparks((str.a.x + str.b.x) * 0.5, (str.a.y + str.b.y) * 0.5, -dy / len, dx / len, 500, 72);
        freeFx.addFlash((str.a.x + str.b.x) * 0.5, (str.a.y + str.b.y) * 0.5, now, 0.6);
        if (audio) {
          audio.pluckFreq(str.freq, 0.4, str.id, str.slot);
        }
      }
      for (const pt of snappedPoints) {
        freeFx.emitSparks(pt.x, pt.y, 0, -1, 500, 72);
        freeFx.addFlash(pt.x, pt.y, now, 0.6);
      }
      syncSplitUi();

      // Free-mode mute (left hand pinch) and vibrato (right hand wrist speed) act on all voices.
      const sortedHands = [...detectedHands].sort((a, b) => a[0].x - b[0].x);
      const leftPinch = pinchStates.find((p) => p.visible && p.id === 'L');
      freePinching = Boolean(leftPinch?.pinching);
      if (freePinching && audio) {
        audio.muteAllVoices();
      }

      const rightHand = sortedHands.length >= 2 ? sortedHands[1] : sortedHands[0];
      if (detected && rightHand) {
        const wrist = rightHand[0];
        if (freePrevWrist && now > freePrevWristMs) {
          const dt = (now - freePrevWristMs) / 1000;
          const rawSpeed = Math.hypot(wrist.x - freePrevWrist.x, wrist.y - freePrevWrist.y) / dt;
          freeSmoothSpeed += CONFIG.vibratoSmoothing * (rawSpeed - freeSmoothSpeed);
        } else {
          freeSmoothSpeed = 0;
        }
        freePrevWrist = { x: wrist.x, y: wrist.y };
        freePrevWristMs = now;
        freeVibratoCents =
          Math.min(freeSmoothSpeed / CONFIG.vibratoFullSpeedPx, 1) * CONFIG.vibratoMaxCents;
        if (audio) audio.setAllVibrato(freeVibratoCents);
      } else if (detected && !rightHand) {
        freePrevWrist = null;
        freeSmoothSpeed = 0;
        freeVibratoCents = 0;
        if (audio) audio.setAllVibrato(0);
      }

      const strumable = freeStrings.strings.filter((s) => !freeStrings.isGrabbed(s.id));
      const freeById = new Map(strumable.map((s) => [s.id, s]));
      const freeTips = buildFreeTips(detectedHands, pinchStates, w);
      const freeEvents = freeStrum.update(strumable, freeTips, now);
      for (const ev of freeEvents) {
        pluckCount += 1;
        freePluckCount += 1;
        const velocity = Math.min(ev.speed / CONFIG.fullVelocitySpeed, 1);
        console.log('PLUCK', ev.stringId, Math.round(ev.speed));
        const str = freeById.get(ev.stringId);
        if (str) {
          lastNoteName = noteName(str.midi);
          freeFx.spawnVibration(str, ev.point, ev.speed, now);
          if (net) {
            net.sendPluck(str.freq, velocity);
          }
          if (audio) {
            const t0 = performance.now();
            audio.pluckFreq(str.freq, velocity, str.id, str.slot);
            recordPluckTiming(t0);
          }
        }
      }
    }
    freeFx.update(dtSeconds, freeStrings.strings, now);
  }
  remoteFx.update(dtSeconds);

  const elapsed = now - fpsWindowStart;
  if (elapsed >= 1000) {
    const seconds = elapsed / 1000;
    renderFps = Math.round(renderFrames / seconds);
    detectFps = Math.round(detectFrames / seconds);
    renderFrames = 0;
    detectFrames = 0;
    fpsWindowStart = now;

    // Automatically fall back to 640x360 detection if full-res tracking drops below 25 FPS.
    if (landmarker && detectFps < 25 && !CONFIG.downscaleDetection) {
      CONFIG.downscaleDetection = true;
      console.log(`Detect FPS (${detectFps}) < 25; enabled downscaleDetection (640x360).`);
    }
  }

  fxCtx.setTransform(stageDpr, 0, 0, stageDpr, 0, 0);
  fxCtx.clearRect(0, 0, w, h);

  // Render order: skeletons -> strings -> vibrations -> flashes -> sparks.
  for (const points of detectedHands) {
    drawSkeleton(fxCtx, points);
  }
  if (CONFIG.mode === 'hands') {
    for (const player of players) {
      drawStrings(fxCtx, player.web, player.stringColor);
      if (CONFIG.split && player.web.visible) {
        fxCtx.save();
        fxCtx.font = '500 10px "JetBrains Mono", ui-monospace, Consolas, monospace';
        fxCtx.fillStyle = 'rgba(255, 255, 255, 0.6)';
        fxCtx.textAlign = 'center';
        fxCtx.textBaseline = 'middle';
        for (let s = 0; s < player.web.strings.length; s += 1) {
          const str = player.web.strings[s];
          drawSplitLabel(fxCtx, str.a, str.b, s);
        }
        fxCtx.restore();
      }
    }
    for (const player of players) {
      player.fx.draw(fxCtx, player.web, now);
    }
  } else if (CONFIG.mode === 'tabla') {
    drawTablaPads(fxCtx, w, h, now);
    tablaFx.drawFlashes(fxCtx, now);
    tablaFx.drawSparks(fxCtx);
  } else {
    drawFreeStrings(fxCtx, freeStrings, freeFx.activeVibrations);
    if (CONFIG.split && freeStrings.strings.length > 0) {
      fxCtx.save();
      fxCtx.font = '500 10px "JetBrains Mono", ui-monospace, Consolas, monospace';
      fxCtx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      fxCtx.textAlign = 'center';
      fxCtx.textBaseline = 'middle';
      for (const str of freeStrings.strings) {
        drawSplitLabel(fxCtx, str.a, str.b, str.slot);
      }
      fxCtx.restore();
    }
    freeFx.drawVibrations(fxCtx, freeStrings.strings, now);
    freeFx.drawFlashes(fxCtx, now);
    freeFx.drawSparks(fxCtx);
  }
  remoteFx.draw(fxCtx, players[0].web, now);

  const hasActiveBloomSource =
    remoteFx.hasActive ||
    (CONFIG.mode === 'hands'
      ? players.some((p) => p.fx.hasActive)
      : CONFIG.mode === 'tabla'
        ? tablaFx.hasActive || tablaRings.length > 0
        : freeFx.hasActive);

  bloomA.hidden = !CONFIG.bloom;
  bloomB.hidden = !CONFIG.bloom;
  if (CONFIG.bloom) {
    if (hasActiveBloomSource) {
      bloomACtx.clearRect(0, 0, bloomA.width, bloomA.height);
      bloomACtx.drawImage(fxCanvas, 0, 0, bloomA.width, bloomA.height);
      bloomBCtx.clearRect(0, 0, bloomB.width, bloomB.height);
      bloomBCtx.drawImage(fxCanvas, 0, 0, bloomB.width, bloomB.height);
      bloomCleared = false;
    } else if (!bloomCleared) {
      bloomACtx.clearRect(0, 0, bloomA.width, bloomA.height);
      bloomBCtx.clearRect(0, 0, bloomB.width, bloomB.height);
      bloomCleared = true;
    }
  }

  drawHud(detectedHands.length, now);

  // Video is only mirrored by CSS on screen, so flip it explicitly when compositing for recording.
  if (video.readyState >= 2 && recCanvas.width > 0 && recCanvas.height > 0) {
    const rw = recCanvas.width;
    const rh = recCanvas.height;
    recCtx.save();
    recCtx.translate(rw, 0);
    recCtx.scale(-1, 1);
    recCtx.drawImage(video, 0, 0, rw, rh);
    recCtx.restore();

    if (CONFIG.bloom && !bloomCleared && 'filter' in recCtx) {
      const blurScale = stageWidth > 0 ? rw / stageWidth : 1;
      recCtx.save();
      recCtx.globalCompositeOperation = 'screen';
      recCtx.globalAlpha = 0.95;
      recCtx.filter = `blur(${(26 * blurScale).toFixed(1)}px)`;
      recCtx.drawImage(bloomB, 0, 0, rw, rh);
      recCtx.filter = `blur(${(9 * blurScale).toFixed(1)}px)`;
      recCtx.drawImage(bloomA, 0, 0, rw, rh);
      recCtx.restore();
    }

    recCtx.drawImage(fxCanvas, 0, 0, rw, rh);
    recCtx.drawImage(hudCanvas, 0, 0, rw, rh);
  }

  requestAnimationFrame(drawFrame);
}

function resizeStageCanvases() {
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  stageDpr = Math.min(window.devicePixelRatio || 1, 2);
  stageWidth = Math.max(1, Math.round(rect.width));
  stageHeight = Math.max(1, Math.round(rect.height));

  const fullW = Math.max(1, Math.round(stageWidth * stageDpr));
  const fullH = Math.max(1, Math.round(stageHeight * stageDpr));
  fxCanvas.width = fullW;
  fxCanvas.height = fullH;
  hudCanvas.width = fullW;
  hudCanvas.height = fullH;

  bloomA.width = Math.max(1, Math.round(fullW / 4));
  bloomA.height = Math.max(1, Math.round(fullH / 4));
  bloomB.width = Math.max(1, Math.round(fullW / 8));
  bloomB.height = Math.max(1, Math.round(fullH / 8));
  bloomCleared = false;
}

const stageObserver = new ResizeObserver(resizeStageCanvases);
stageObserver.observe(stage);
resizeStageCanvases();

// Attach before assigning srcObject so fast streams cannot fire loadedmetadata before we listen
video.addEventListener('loadedmetadata', () => {
  const { videoWidth, videoHeight } = video;
  if (!videoWidth || !videoHeight) return;

  stage.style.aspectRatio = `${videoWidth} / ${videoHeight}`;
  recCanvas.width = videoWidth;
  recCanvas.height = videoHeight;
  resizeStageCanvases();

  if (!loopStarted) {
    loopStarted = true;
    requestAnimationFrame(drawFrame);
  }
});

const START_BTN_LABEL = startBtn.textContent;
let starting = false;
let audioCtxInitError = null;

function attachAudioResumeFallback() {
  if (!audioCtx || audioCtx.state !== 'suspended') return;
  const resumeOnGesture = () => {
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    document.removeEventListener('pointerdown', resumeOnGesture);
    document.removeEventListener('keydown', resumeOnGesture);
  };
  document.addEventListener('pointerdown', resumeOnGesture, { once: true });
  document.addEventListener('keydown', resumeOnGesture, { once: true });
}

function createAudioCtxSync() {
  if (!audioCtx) {
    try {
      audioCtx = new AudioContext({ latencyHint: 'interactive' });
      audioCtxInitError = null;
    } catch (err) {
      audioCtxInitError = err;
    }
  }
}

async function initAudioEngine() {
  if (audio) return;
  if (audioCtxInitError) throw audioCtxInitError;
  await audioCtx.resume();
  audio = createAudio(audioCtx);
  audio.setInstrument(selectedInstrumentId);
  audio.preload(getPreloadFreqsForMode(), [selectedInstrumentId]);
  if (CONFIG.split) {
    audio.preloadSplitVoices(getPreloadFreqsForMode());
  }
  for (const player of players) {
    player.voice = audio.createPlayer(player.id);
    player.voice.setTuning(getActivePreset(player.chordIndex).freqs);
  }
  recordDest = audioCtx.createMediaStreamDestination();
  audio.compressor.connect(recordDest);
  drums = createDrums(audioCtx, audio.compressor);
  drums.setBpm(Number(bpmRange.value));
  theka = audio.createTheka();
  theka.onBeat((beatIdx) => {
    highlightThekaBeat(beatIdx);
  });
  net = createNetJam({
    allowedFreqs: [...new Set([...ALL_PRELOAD_FREQS, ...ALL_FREE_FREQS])],
    onRemotePluck(freq, velocity) {
      audio.playFrequency(freq, velocity);
      const idx = remoteHitCount % 5;
      remoteHitCount += 1;
      if (players[0].web.visible) {
        remoteFx.spawn(idx, players[0].web, velocity, 280);
      } else {
        const w = fxCanvas.width || 1280;
        const h = fxCanvas.height || 720;
        const y = h * (0.35 + idx * 0.08);
        remoteFx.spawnPoints({ x: w * 0.25, y }, { x: w * 0.75, y }, velocity, 280);
      }
    },
    onStatus(text) {
      jamStatus.textContent = text;
    },
    onRtt(rtt) {
      netRttMs = rtt;
    },
  });
  drumBar.hidden = false;
  syncTwoPlayerButton();
}

function stagePointFromEvent(e) {
  const rect = stage.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
  };
}

stage.addEventListener('pointerdown', (e) => {
  if (CONFIG.mode !== 'tabla') return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.target.closest('button, select, input, textarea, #jamPanel')) return;

  const { x, y } = stagePointFromEvent(e);
  tablaPointer = { id: e.pointerId, x, y };
  try {
    stage.setPointerCapture(e.pointerId);
  } catch {
    // Ignore capture errors on synthetic events.
  }

  const now = performance.now();
  if (audio) {
    if (audioCtx?.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    triggerTablaHitAt(x, y, 0.85, 'pointer', now, 1);
  } else {
    createAudioCtxSync();
    const hadHit = triggerTablaHitAt(x, y, 0.85, 'pointer', now, 1);
    if (hadHit) {
      initAudioEngine()
        .then(() => {
          if (!audio) return;
          const src = audio.playStroke(hadHit, 0.85);
          if (hadHit === 'ge' && src && tablaPointer) {
            const { bayan } = getTablaPads(stageWidth, stageHeight);
            tablaActiveMeend = {
              source: src,
              controllerId: 'pointer',
              startMs: performance.now(),
              d0: Math.hypot(tablaPointer.x - bayan.syahiX, tablaPointer.y - bayan.syahiY),
              semitones: 0,
            };
          }
        })
        .catch(() => {});
    }
  }
});

stage.addEventListener('pointermove', (e) => {
  if (!tablaPointer || e.pointerId !== tablaPointer.id) return;
  const pt = stagePointFromEvent(e);
  tablaPointer.x = pt.x;
  tablaPointer.y = pt.y;
});

function endTablaPointer(e) {
  if (!tablaPointer || e.pointerId !== tablaPointer.id) return;
  tablaPointer = null;
}

stage.addEventListener('pointerup', endTablaPointer);
stage.addEventListener('pointercancel', endTablaPointer);

startBtn.addEventListener('click', async () => {
  if (starting) return;
  starting = true;

  // Synchronously create AudioContext at the top of the click handler before any await.
  createAudioCtxSync();

  msg.textContent = '';
  startBtn.disabled = true;
  startBtn.textContent = 'Starting...';

  try {
    // Step 1: Camera
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const secErr = Object.assign(
        new Error('Open over http://localhost:8000 or HTTPS (not file://).'),
        { name: 'SecurityError' }
      );
      console.error('[start] camera failed', secErr);
      msg.textContent = ERROR_MESSAGES[secErr.name] || `${secErr.name}: ${secErr.message}`;
      startBtn.disabled = false;
      startBtn.textContent = START_BTN_LABEL;
      return;
    }

    if (!video.srcObject) {
      let createdStream = null;
      try {
        createdStream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: CONFIG.cameraWidth },
            height: { ideal: CONFIG.cameraHeight },
            facingMode: 'user',
          },
          audio: false,
        });
        video.srcObject = createdStream;
        await video.play();
        console.log('[start] camera ok');
      } catch (err) {
        if (createdStream && video.paused) {
          for (const t of createdStream.getTracks()) t.stop();
          video.srcObject = null;
        }
        console.error('[start] camera failed', err);
        msg.textContent = ERROR_MESSAGES[err.name] || `${err.name}: ${err.message}`;
        startBtn.disabled = false;
        startBtn.textContent = START_BTN_LABEL;
        return;
      }
    } else {
      console.log('[start] camera ok');
    }

    startBtn.hidden = true;
    startPressed = true;

    // Step 2: Sound (keep going if sound fails so camera and hand tracking still start)
    if (!audio) {
      try {
        await initAudioEngine();
        console.log('[start] sound ok');
      } catch (err) {
        console.error('[start] sound failed', err);
        msg.textContent = `Sound could not start: ${err.name}: ${err.message}`;
      }
    } else {
      console.log('[start] sound ok');
    }

    attachAudioResumeFallback();

    // Step 3: Hands (keep camera picture visible if hand model fails)
    if (!landmarker) {
      try {
        const prevMsg = msg.textContent;
        msg.textContent = 'Loading hand model...';
        landmarker = await createHandTracker();
        // Reset FPS counters after model loading so initial startup time doesn't trigger downscaleDetection.
        fpsWindowStart = performance.now();
        renderFrames = 0;
        detectFrames = 0;
        if (msg.textContent === 'Loading hand model...') {
          msg.textContent = prevMsg;
        }
        console.log('[start] hands ok');
      } catch (err) {
        console.error('[start] hands failed', err);
        msg.textContent = `Hand model failed to load: ${err.message}. Check your internet connection or try a phone hotspot`;
      }
    } else {
      console.log('[start] hands ok');
    }

    if (!introStartMs) {
      introStartMs = performance.now();
    }
  } catch (err) {
    console.error('[start] unexpected failure', err);
    msg.textContent = `Something went wrong: ${err.message}`;
    startBtn.hidden = false;
    startBtn.disabled = false;
    startBtn.textContent = START_BTN_LABEL;
  } finally {
    starting = false;
  }
});

syncModeUi();
syncSplitUi(true);
