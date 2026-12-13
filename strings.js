import { CONFIG } from './config.js';

// Fingertip landmark indices (thumb to pinky) that anchor each of the five strings.
const TIP_IDS = [4, 8, 12, 16, 20];

function ema(prev, raw, alpha) {
  return prev + alpha * (raw - prev);
}

function buildResult(chordAnchors, strumAnchors) {
  const strings = chordAnchors.map((a, i) => ({
    a: { x: a.x, y: a.y },
    b: { x: strumAnchors[i].x, y: strumAnchors[i].y },
  }));
  const strumTips = strumAnchors.map((p) => ({ x: p.x, y: p.y }));
  return { visible: true, strings, strumTips };
}

/**
 * Maintains smoothed screen-space endpoints for the 5 strings stretched between matching fingertips.
 */
export function createStringWeb() {
  let smoothChord = null;
  let smoothStrum = null;
  let lastSeenMs = -Infinity;

  return {
    update(hands, nowMs) {
      if (hands?.chord && hands?.strum) {
        lastSeenMs = nowMs;

        if (!smoothChord) {
          // Seed at the first raw sample so strings appear right on the hands instead of flying in from (0, 0).
          smoothChord = TIP_IDS.map((id) => ({ x: hands.chord[id].x, y: hands.chord[id].y }));
          smoothStrum = TIP_IDS.map((id) => ({ x: hands.strum[id].x, y: hands.strum[id].y }));
        } else {
          // Exponential moving average: smooth += alpha * (raw - smooth).
          // Lower alpha smooths out more landmark jitter but adds tracking lag (e.g. 0.25 lags ~100 ms at 30 fps);
          // higher alpha cuts lag for fast flicks at the cost of passing through more raw hand jitter.
          const a = CONFIG.smoothing;
          for (let i = 0; i < TIP_IDS.length; i += 1) {
            const rc = hands.chord[TIP_IDS[i]];
            const rs = hands.strum[TIP_IDS[i]];
            smoothChord[i].x = ema(smoothChord[i].x, rc.x, a);
            smoothChord[i].y = ema(smoothChord[i].y, rc.y, a);
            smoothStrum[i].x = ema(smoothStrum[i].x, rs.x, a);
            smoothStrum[i].y = ema(smoothStrum[i].y, rs.y, a);
          }
        }

        return buildResult(smoothChord, smoothStrum);
      }

      if (smoothChord && nowMs - lastSeenMs <= CONFIG.holdMs) {
        return buildResult(smoothChord, smoothStrum);
      }

      smoothChord = null;
      smoothStrum = null;
      return { visible: false, strings: [], strumTips: [] };
    },
  };
}

/**
 * Draws the five virtual guitar strings as dashed white lines between the two hands.
 */
export function drawStrings(ctx, web, strokeStyle = 'rgba(255, 255, 255, 0.85)') {
  if (!web?.visible) return;

  ctx.save();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  for (const { a, b } of web.strings) {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.restore();
}
