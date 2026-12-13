import { CONFIG } from './config.js';
import { createHandTracker, assignPlayers, drawSkeleton } from './hands.js';
import { createStringWeb, drawStrings } from './strings.js';
import { createStrumDetector } from './strum.js';
import { createAudio } from './audio.js';
import { createDrums } from './drums.js';
import { createFx } from './fx.js';
import { createNetJam } from './net.js';
import { createPinch } from './pinch.js';
import { createFreeStrings, drawFreeStrings } from './freeStrings.js';
import { pitchForLength, noteName, ALL_FREE_FREQS } from './pitch.js';
import { CHORDS, PENTATONIC_WINDOWS, ALL_PRELOAD_FREQS, createChordSelector } from './chords.js';

const stage = document.querySelector('.stage');
const video = document.getElementById('cam');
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
const jamPanel = document.getElementById('jamPanel');
const offerBtn = document.getElementById('offerBtn');
const acceptOfferBtn = document.getElementById('acceptOfferBtn');
const acceptAnswerBtn = document.getElementById('acceptAnswerBtn');
const closeJamBtn = document.getElementById('closeJamBtn');
const sdpText = document.getElementById('sdpText');
const jamStatus = document.getElementById('jamStatus');
const msg = document.getElementById('msg');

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
  NotFoundError: 'No camera found.',
  NotReadableError: 'Another app is using the camera. Close Zoom, Teams or other tabs and try again.',
};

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
const freeTipSmooth = new Map();
const pluckLatencies = [];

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
let lastVideoTime = -1;
let detectedHands = [];
let assignedPairs = [null, null];
let pinchStates = [];
let twoPlayerMode = false;
let debugOverlay = false;
let pluckCount = 0;
let freePluckCount = 0;
let freePinching = false;
let freePrevWrist = null;
let freePrevWristMs = 0;
let freeSmoothSpeed = 0;
let freeVibratoCents = 0;
let remoteHitCount = 0;
let netRttMs = null;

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
  } else {
    twoPlayerBtn.title = 'Toggle 2-player duet mode (4 hands)';
    twoPlayerBtn.textContent = twoPlayerMode ? '2P: On' : '2P: Off';
  }
}

function switchMode() {
  CONFIG.mode = CONFIG.mode === 'free' ? 'hands' : 'free';
  freeStrum.reset();
  for (const player of players) {
    player.strum.reset();
    player.pinching = false;
  }
  freeStrings.cancelActive();
  freePinching = false;
  freePrevWrist = null;
  freeSmoothSpeed = 0;
  freeVibratoCents = 0;
  if (audio) {
    audio.fadeOutAll(0.05);
    audio.setAllVibrato(0);
  }
  if (CONFIG.mode === 'free') {
    twoPlayerMode = false;
  }
  syncTwoPlayerButton();
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT')) return;
  if (e.key === 'd' || e.key === 'D') {
    debugOverlay = !debugOverlay;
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
    if (CONFIG.mode === 'free') freeStrings.removeLast();
  } else if (e.key === 'c' || e.key === 'C') {
    if (CONFIG.mode === 'free') freeStrings.clear();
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
  } else {
    drums.start();
    drumBtn.textContent = 'Stop drums';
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
    recBtn.classList.remove('recording');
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
  recBtn.classList.add('recording');
});

jamBtn.addEventListener('click', () => {
  jamPanel.hidden = !jamPanel.hidden;
});

closeJamBtn.addEventListener('click', () => {
  jamPanel.hidden = true;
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

function logLatencyBatch() {
  const sorted = [...pluckLatencies].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  pluckLatencies.length = 0;

  const summary = { medianPluckMs: Number(medianMs.toFixed(3)) };
  if (audioCtx && typeof audioCtx.baseLatency === 'number') {
    summary.baseLatencyMs = Number((audioCtx.baseLatency * 1000).toFixed(2));
  }
  if (audioCtx && typeof audioCtx.outputLatency === 'number') {
    summary.outputLatencyMs = Number((audioCtx.outputLatency * 1000).toFixed(2));
  }
  console.log('Latency (ms):', summary);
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
      if (net) {
        net.sendPluck(freq, velocity);
      }
      if (player.voice) {
        const t0 = performance.now();
        player.voice.pluck(ev.string, velocity);
        pluckLatencies.push(performance.now() - t0);
        if (pluckLatencies.length >= 20) {
          logLatencyBatch();
        }
      }
    }
  }

  player.fx.update(dtSeconds);
}

function drawPlayerChordBox(player, boxX, boxY, boxW, boxH) {
  const active = player.web.visible;
  const chordName = active ? getActivePreset(player.chordIndex).name : '--';

  hudCtx.fillStyle = 'rgba(11, 13, 20, 0.72)';
  hudCtx.fillRect(boxX, boxY, boxW, boxH);

  hudCtx.textAlign = 'center';
  hudCtx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  hudCtx.fillStyle = player.accentHex;
  hudCtx.fillText(`PLAYER ${player.label}`, boxX + boxW / 2, boxY + 6);

  const isLongLabel = chordName.length > 4;
  hudCtx.font = isLongLabel
    ? '700 22px system-ui, -apple-system, sans-serif'
    : '700 32px system-ui, -apple-system, sans-serif';
  hudCtx.fillStyle = active ? '#f3f5f8' : 'rgba(243, 245, 248, 0.4)';
  hudCtx.fillText(chordName, boxX + boxW / 2, boxY + (isLongLabel ? 29 : 24));

  const badgeY = boxY + boxH + 6;
  const badgeW = 62;
  const badgeH = 22;
  const midX = boxX + boxW / 2;
  hudCtx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';

  hudCtx.fillStyle = player.pinching ? 'rgba(239, 68, 68, 0.9)' : 'rgba(11, 13, 20, 0.65)';
  hudCtx.fillRect(midX - badgeW - 3, badgeY, badgeW, badgeH);
  hudCtx.fillStyle = player.pinching ? '#ffffff' : 'rgba(243, 245, 248, 0.45)';
  hudCtx.fillText('MUTE', midX - badgeW / 2 - 3, badgeY + 5);

  const vibOn = player.vibratoCents >= 3;
  hudCtx.fillStyle = vibOn ? 'rgba(6, 182, 212, 0.9)' : 'rgba(11, 13, 20, 0.65)';
  hudCtx.fillRect(midX + 3, badgeY, badgeW, badgeH);
  hudCtx.fillStyle = vibOn ? '#0b0d14' : 'rgba(243, 245, 248, 0.45)';
  hudCtx.fillText('VIBRATO', midX + badgeW / 2 + 3, badgeY + 5);
}

function drawHud(handCount, nowMs) {
  const w = hudCanvas.width;
  const h = hudCanvas.height;
  hudCtx.clearRect(0, 0, w, h);
  hudCtx.save();

  // Small FPS & hand-count readout at top-left
  const isFree = CONFIG.mode === 'free';
  const visiblePinches = isFree ? pinchStates.filter((p) => p.visible) : [];
  const pinchSummary =
    visiblePinches.length > 0
      ? visiblePinches
          .map((p) => `${p.id}:${p.pinching ? 'yes' : 'no'}(${Number.isFinite(p.ratio) ? p.ratio.toFixed(2) : '--'})`)
          .join(' ')
      : 'none';
  const baseLines = isFree ? 5 : 4;
  const debugLines = debugOverlay ? (isFree ? 2 : 1) : 0;
  const hudLines = baseLines + debugLines + (netRttMs !== null ? 1 : 0);
  const hudW = debugOverlay ? Math.max(220, 96 + pinchSummary.length * 7.5) : 164;
  hudCtx.fillStyle = 'rgba(11, 13, 20, 0.72)';
  hudCtx.fillRect(16, 16, hudW, 14 + hudLines * 18);

  hudCtx.fillStyle = '#f3f5f8';
  hudCtx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
  hudCtx.textBaseline = 'top';
  let lineY = 24;
  hudCtx.fillText(`Mode:    ${isFree ? 'Free' : 'Hands'}`, 26, lineY);
  lineY += 18;
  hudCtx.fillText(`Hands:   ${handCount}`, 26, lineY);
  lineY += 18;
  hudCtx.fillText(`Detect:  ${detectFps} fps`, 26, lineY);
  lineY += 18;
  hudCtx.fillText(`Render:  ${renderFps} fps`, 26, lineY);
  if (isFree) {
    lineY += 18;
    hudCtx.fillText(`Strings: ${freeStrings.strings.length} / ${CONFIG.maxStrings}`, 26, lineY);
  }
  if (debugOverlay) {
    lineY += 18;
    hudCtx.fillText(`Plucks: ${pluckCount}`, 26, lineY);
    if (isFree) {
      lineY += 18;
      hudCtx.fillText(`Pinch:  ${pinchSummary}`, 26, lineY);
    }
  }
  if (netRttMs !== null) {
    lineY += 18;
    hudCtx.fillText(`RTT ${netRttMs} ms`, 26, lineY);
  }

  const cx = w / 2;
  if (isFree) {
    // Free-mode top-center mode pill + global MUTE / VIBRATO indicators (no chord name).
    hudCtx.fillStyle = 'rgba(11, 13, 20, 0.72)';
    hudCtx.fillRect(cx - 104, 16, 208, 34);
    hudCtx.fillStyle = '#f3f5f8';
    hudCtx.font = '700 16px system-ui, -apple-system, sans-serif';
    hudCtx.textAlign = 'center';
    hudCtx.fillText('FREE STRINGS', cx, 24);

    const badgeY = 56;
    const badgeW = 68;
    const badgeH = 22;
    hudCtx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    hudCtx.fillStyle = freePinching ? 'rgba(239, 68, 68, 0.9)' : 'rgba(11, 13, 20, 0.65)';
    hudCtx.fillRect(cx - badgeW - 4, badgeY, badgeW, badgeH);
    hudCtx.fillStyle = freePinching ? '#ffffff' : 'rgba(243, 245, 248, 0.45)';
    hudCtx.fillText('MUTE', cx - badgeW / 2 - 4, badgeY + 5);

    const vibOn = freeVibratoCents >= 3;
    hudCtx.fillStyle = vibOn ? 'rgba(6, 182, 212, 0.9)' : 'rgba(11, 13, 20, 0.65)';
    hudCtx.fillRect(cx + 4, badgeY, badgeW, badgeH);
    hudCtx.fillStyle = vibOn ? '#0b0d14' : 'rgba(243, 245, 248, 0.45)';
    hudCtx.fillText('VIBRATO', cx + badgeW / 2 + 4, badgeY + 5);

    // Show 5-line guide for the first 15 s and keep it up after that until the first free PLUCK.
    const showFreeGuide =
      freePluckCount === 0 || (introStartMs > 0 && nowMs - introStartMs < INTRO_DURATION_MS);
    if (showFreeGuide) {
      hudCtx.font = '500 15px system-ui, -apple-system, sans-serif';
      const maxLineW = Math.max(...FREE_INTRO_LINES.map((line) => hudCtx.measureText(line).width));
      const cardW = maxLineW + 40;
      const cardH = 136;
      const cardY = h - cardH - 24;
      hudCtx.fillStyle = 'rgba(11, 13, 20, 0.78)';
      hudCtx.fillRect(cx - cardW / 2, cardY, cardW, cardH);
      hudCtx.fillStyle = '#f3f5f8';
      for (let i = 0; i < FREE_INTRO_LINES.length; i += 1) {
        hudCtx.fillText(FREE_INTRO_LINES[i], cx, cardY + 14 + i * 23);
      }
    }
  } else {
    // Dual player chord boxes at top-center in 'hands' mode
    const boxW = 170;
    const boxH = 64;
    const boxGap = 14;
    if (twoPlayerMode) {
      drawPlayerChordBox(players[0], cx - boxW - boxGap / 2, 16, boxW, boxH);
      drawPlayerChordBox(players[1], cx + boxGap / 2, 16, boxW, boxH);
    } else {
      drawPlayerChordBox(players[0], cx - boxW / 2, 16, boxW, boxH);
    }

    const showIntro = pluckCount === 0 && introStartMs > 0 && nowMs - introStartMs < INTRO_DURATION_MS;
    const anyVisible = players.some((p) => p.web.visible);
    if (showIntro) {
      hudCtx.font = '500 16px system-ui, -apple-system, sans-serif';
      const maxLineW = Math.max(...HANDS_INTRO_LINES.map((line) => hudCtx.measureText(line).width));
      const cardW = maxLineW + 40;
      const cardH = 92;
      const cardY = h - cardH - 28;
      hudCtx.fillStyle = 'rgba(11, 13, 20, 0.78)';
      hudCtx.fillRect(cx - cardW / 2, cardY, cardW, cardH);
      hudCtx.fillStyle = '#f3f5f8';
      hudCtx.textAlign = 'center';
      for (let i = 0; i < HANDS_INTRO_LINES.length; i += 1) {
        hudCtx.fillText(HANDS_INTRO_LINES[i], cx, cardY + 14 + i * 24);
      }
    } else if (!anyVisible) {
      const label = 'Show both hands';
      hudCtx.font = '600 18px system-ui, -apple-system, sans-serif';
      const textW = hudCtx.measureText(label).width;
      hudCtx.fillStyle = 'rgba(11, 13, 20, 0.72)';
      hudCtx.fillRect(cx - textW / 2 - 16, 114, textW + 32, 34);
      hudCtx.fillStyle = '#f3f5f8';
      hudCtx.textAlign = 'center';
      hudCtx.fillText(label, cx, 122);
    }
  }

  // Pinch rings on hudCanvas in 'free' mode: white on open index fingertip, orange on pinch midpoint.
  for (const hand of visiblePinches) {
    hudCtx.beginPath();
    if (hand.pinching) {
      hudCtx.arc(hand.point.x, hand.point.y, 11, 0, Math.PI * 2);
      hudCtx.strokeStyle = '#ff9f1c';
      hudCtx.lineWidth = 3;
    } else {
      hudCtx.arc(hand.indexTip.x, hand.indexTip.y, 9, 0, Math.PI * 2);
      hudCtx.strokeStyle = '#ffffff';
      hudCtx.lineWidth = 2;
    }
    hudCtx.stroke();
  }

  // Live note-name tag near the midpoint of any draft or grabbed free string while resizing.
  if (isFree) {
    const sizingStrings = [];
    if (freeStrings.draft) sizingStrings.push(freeStrings.draft);
    for (const str of freeStrings.strings) {
      if (freeStrings.isGrabbed(str.id)) sizingStrings.push(str);
    }
    if (sizingStrings.length > 0) {
      hudCtx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, monospace';
      hudCtx.textAlign = 'center';
      hudCtx.textBaseline = 'middle';
      for (const str of sizingStrings) {
        const len = Math.hypot(str.b.x - str.a.x, str.b.y - str.a.y);
        const { midi } = pitchForLength(len, w);
        const label = noteName(midi);
        const mx = (str.a.x + str.b.x) * 0.5;
        const my = (str.a.y + str.b.y) * 0.5 - 20;
        hudCtx.fillStyle = 'rgba(11, 13, 20, 0.8)';
        hudCtx.fillRect(mx - 22, my - 13, 44, 26);
        hudCtx.fillStyle = '#ff9f1c';
        hudCtx.fillText(label, mx, my);
      }
    }
  }

  if (debugOverlay && !isFree) {
    for (const player of players) {
      if (!player.web.visible) continue;
      for (let j = 0; j < player.web.strumTips.length; j += 1) {
        const tip = player.web.strumTips[j];
        hudCtx.beginPath();
        hudCtx.arc(tip.x, tip.y, 8, 0, Math.PI * 2);
        hudCtx.fillStyle = player.strum.isInDeadband(j) ? '#ff9f1c' : '#ffffff';
        hudCtx.fill();
        hudCtx.lineWidth = 1.5;
        hudCtx.strokeStyle = '#0b0d14';
        hudCtx.stroke();
      }
    }
  }
  hudCtx.restore();
}

function drawFrame() {
  const now = performance.now();
  const dtSeconds = lastFrameMs ? Math.min((now - lastFrameMs) / 1000, 0.1) : 0;
  lastFrameMs = now;

  if (!fpsWindowStart) fpsWindowStart = now;
  renderFrames += 1;

  const w = fxCanvas.width;
  const h = fxCanvas.height;

  // Run MediaPipe and EMA smoothing only when the camera delivers a fresh frame so display refresh rate doesn't alter smoothing weight.
  let detected = false;
  if (landmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    let detectSource = video;
    if (CONFIG.downscaleDetection) {
      detectCtx.drawImage(video, 0, 0, detectCanvas.width, detectCanvas.height);
      detectSource = detectCanvas;
    }
    const result = landmarker.detectForVideo(detectSource, now);
    const split = assignPlayers(result, w, h);
    detectedHands = split.hands;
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
  } else {
    if (detected || (detectedHands.length === 0 && pinchStates.length > 0)) {
      pinchStates = pinch.update(detectedHands, now, w);
      const { committed } = freeStrings.update(pinchStates, w, now);
      if (audio) {
        for (const str of committed) {
          audio.pluckFreq(str.freq, 0.4, str.id);
        }
      }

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
          freeFx.spawnVibration(str, ev.point, velocity, now);
          if (net) {
            net.sendPluck(str.freq, velocity);
          }
          if (audio) {
            audio.pluckFreq(str.freq, velocity, str.id);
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

  fxCtx.clearRect(0, 0, w, h);

  // Render order: skeletons -> strings -> vibrations/trails -> sparkles.
  for (const points of detectedHands) {
    drawSkeleton(fxCtx, points);
  }
  if (CONFIG.mode === 'hands') {
    for (const player of players) {
      drawStrings(fxCtx, player.web, player.stringColor);
    }
    for (const player of players) {
      player.fx.draw(fxCtx, player.web);
    }
  } else {
    drawFreeStrings(fxCtx, freeStrings, freeFx.vibratingIds);
    freeFx.drawVibrations(fxCtx, freeStrings.strings, now);
    freeFx.drawSparkles(fxCtx);
  }
  remoteFx.draw(fxCtx, players[0].web);

  drawHud(detectedHands.length, now);

  // Video is only mirrored by CSS on screen, so flip it explicitly when compositing for recording.
  if (video.readyState >= 2 && w > 0 && h > 0) {
    recCtx.save();
    recCtx.translate(w, 0);
    recCtx.scale(-1, 1);
    recCtx.drawImage(video, 0, 0, w, h);
    recCtx.restore();
    recCtx.drawImage(fxCanvas, 0, 0);
    recCtx.drawImage(hudCanvas, 0, 0);
  }

  requestAnimationFrame(drawFrame);
}

// Attach before assigning srcObject so fast streams cannot fire loadedmetadata before we listen
video.addEventListener('loadedmetadata', () => {
  const { videoWidth, videoHeight } = video;
  if (!videoWidth || !videoHeight) return;

  stage.style.aspectRatio = `${videoWidth} / ${videoHeight}`;

  // Canvas width/height attributes set the internal drawing buffer resolution (sharpness & coordinate space),
  // whereas CSS width/height (100%) only stretch that buffer visually to fit the .stage box.
  fxCanvas.width = videoWidth;
  fxCanvas.height = videoHeight;
  hudCanvas.width = videoWidth;
  hudCanvas.height = videoHeight;
  recCanvas.width = videoWidth;
  recCanvas.height = videoHeight;

  if (!loopStarted) {
    loopStarted = true;
    requestAnimationFrame(drawFrame);
  }
});

startBtn.addEventListener('click', async () => {
  msg.textContent = '';
  startBtn.hidden = true;

  try {
    // Create and resume AudioContext directly inside the Start click gesture before async camera/model awaits.
    if (!audio) {
      audioCtx = new AudioContext({ latencyHint: 'interactive' });
      await audioCtx.resume();
      audio = createAudio(audioCtx);
      audio.preload([...new Set([...ALL_PRELOAD_FREQS, ...ALL_FREE_FREQS])]);
      for (const player of players) {
        player.voice = audio.createPlayer(player.id);
        player.voice.setTuning(getActivePreset(player.chordIndex).freqs);
      }
      recordDest = audioCtx.createMediaStreamDestination();
      audio.compressor.connect(recordDest);
      drums = createDrums(audioCtx, audio.compressor);
      drums.setBpm(Number(bpmRange.value));
      net = createNetJam({
        allowedFreqs: ALL_PRELOAD_FREQS,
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

    if (!video.srcObject) {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
    }

    if (!landmarker) {
      landmarker = await createHandTracker();
      // Reset FPS counters after model loading so initial startup time doesn't trigger downscaleDetection.
      fpsWindowStart = performance.now();
      renderFrames = 0;
      detectFrames = 0;
    }

    if (!introStartMs) {
      introStartMs = performance.now();
    }
  } catch (err) {
    msg.textContent = ERROR_MESSAGES[err.name] || `${err.name}: ${err.message}`;
    startBtn.hidden = false;
  }
});
