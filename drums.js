import { CONFIG } from './config.js';

const LOOKAHEAD_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_S = 0.1;
const TOTAL_STEPS = 16;

/**
 * Lookahead Web Audio drum synthesizer (kick, snare, hi-hat) with zero-drift ctx.currentTime scheduling.
 */
export function createDrums(ctx, compressor) {
  const drumGain = ctx.createGain();
  drumGain.gain.value = 0;
  drumGain.connect(compressor);

  // Pre-generate one 0.25 s white-noise buffer reused by every snare and hi-hat hit.
  const noiseLen = Math.floor(ctx.sampleRate * 0.25);
  const noiseBuffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let i = 0; i < noiseLen; i += 1) {
    noiseData[i] = Math.random() * 2 - 1;
  }

  let bpm = CONFIG.drumDefaultBpm;
  let running = false;
  let intervalId = null;
  let nextStepTime = 0;
  let stepIndex = 0;
  const activeNodes = new Set();

  function trackNode(node, stopTime) {
    activeNodes.add(node);
    node.onended = () => activeNodes.delete(node);
    node.start(stopTime.start);
    node.stop(stopTime.end);
  }

  function triggerKick(time) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, time);
    osc.frequency.exponentialRampToValueAtTime(50, time + 0.1);

    gain.gain.setValueAtTime(0.9, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);

    osc.connect(gain);
    gain.connect(drumGain);
    trackNode(osc, { start: time, end: time + 0.26 });
  }

  function triggerSnare(time) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, time);
    filter.Q.setValueAtTime(1.0, time);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.7, time);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(drumGain);
    trackNode(noise, { start: time, end: time + 0.17 });

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(180, time);
    body.frequency.exponentialRampToValueAtTime(110, time + 0.08);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.5, time);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.12);

    body.connect(bodyGain);
    bodyGain.connect(drumGain);
    trackNode(body, { start: time, end: time + 0.13 });
  }

  function triggerHat(time) {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7000, time);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.35, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.05);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(drumGain);
    trackNode(noise, { start: time, end: time + 0.06 });
  }

  function scheduleStep(step, time) {
    if (step === 0 || step === 8) triggerKick(time);
    if (step === 4 || step === 12) triggerSnare(time);
    if (step % 2 === 0) triggerHat(time);
  }

  function tick() {
    if (!running) return;
    const horizon = ctx.currentTime + SCHEDULE_AHEAD_S;
    const stepSeconds = 60 / bpm / 4;
    while (nextStepTime < horizon) {
      scheduleStep(stepIndex, nextStepTime);
      nextStepTime += stepSeconds;
      stepIndex = (stepIndex + 1) % TOTAL_STEPS;
    }
  }

  function clearPendingAudio() {
    const now = ctx.currentTime;
    drumGain.gain.cancelScheduledValues(now);
    drumGain.gain.setValueAtTime(0, now);
    for (const node of activeNodes) {
      try {
        node.stop(now);
      } catch {
        // Ignore nodes that have already finished.
      }
    }
    activeNodes.clear();
  }

  function startScheduler() {
    if (intervalId !== null) return;
    const now = ctx.currentTime;
    drumGain.gain.cancelScheduledValues(now);
    drumGain.gain.setValueAtTime(CONFIG.drumGain, now);
    nextStepTime = now + 0.02;
    tick();
    intervalId = window.setInterval(tick, LOOKAHEAD_INTERVAL_MS);
  }

  function pauseScheduler() {
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
    clearPendingAudio();
  }

  function start() {
    if (running) return;
    running = true;
    stepIndex = 0;
    if (!document.hidden) {
      startScheduler();
    }
  }

  function stop() {
    running = false;
    pauseScheduler();
  }

  function setBpm(nextBpm) {
    bpm = Math.max(CONFIG.drumMinBpm, Math.min(CONFIG.drumMaxBpm, Number(nextBpm) || CONFIG.drumDefaultBpm));
  }

  // Pause lookahead timer when the tab goes to the background so throttled timers never burst catch-up notes.
  document.addEventListener('visibilitychange', () => {
    if (!running) return;
    if (document.hidden) {
      pauseScheduler();
    } else {
      startScheduler();
    }
  });

  return {
    start,
    stop,
    setBpm,
    isRunning: () => running,
  };
}
