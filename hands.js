import {
  HandLandmarker,
  FilesetResolver,
} from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs';
import { CONFIG } from './config.js';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

console.log('[Hands 1-2] tasks-vision@0.10.21 imported', {
  hasHandLandmarker: Boolean(HandLandmarker),
  hasFilesetResolver: Boolean(FilesetResolver),
});

/**
 * Loads MediaPipe's WebAssembly runtime and HandLandmarker model.
 * Tries GPU acceleration first and falls back to CPU if WebGL/GPU init fails.
 */
export async function createHandTracker() {
  const msg = document.getElementById('msg');
  if (msg) msg.textContent = 'Loading hand model...';

  console.log('[Hands 3] Loading WASM:', WASM_URL);
  const vision = await FilesetResolver.forVisionTasks(WASM_URL);
  console.log('[Hands 3] WASM fileset ready');

  for (const delegate of ['GPU', 'CPU']) {
    try {
      console.log('[Hands 4-5] Loading model:', MODEL_URL, 'delegate:', delegate);
      const landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate,
        },
        // VIDEO mode tracks across consecutive frames using timestamps instead of treating each frame independently.
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: CONFIG.handConfidence,
        minHandPresenceConfidence: CONFIG.handConfidence,
        minTrackingConfidence: CONFIG.handConfidence,
      });
      console.log(`[Hands 5] HandLandmarker ready, active delegate: ${delegate}`);
      if (msg && msg.textContent === 'Loading hand model...') msg.textContent = '';
      return landmarker;
    } catch (err) {
      console.warn(`[Hands 5] Delegate ${delegate} failed:`, err);
      if (delegate === 'CPU') {
        console.error('[Hands 6] Model/CDN load failed (check Network tab or try a hotspot):', err);
        throw err;
      }
    }
  }
}

/**
 * Landmark x and y are normalized 0 to 1 over the camera frame, z is relative depth,
 * and x is flipped once here so points match the CSS-mirrored video in screen space.
 */
export function toScreen(landmark, width, height) {
  return {
    x: (1 - landmark.x) * width,
    y: landmark.y * height,
  };
}

/**
 * Maps detected hands into screen space and assigns chord (left) vs strum (right) by wrist x.
 * The 21 MediaPipe hand landmarks are: 0 = wrist; 1-4 = thumb (tip 4); 5-8 = index (tip 8);
 * 9-12 = middle (tip 12); 13-16 = ring (tip 16); 17-20 = pinky (tip 20).
 */
export function assignHands(result, width, height) {
  const { playerA } = assignPlayers(result, width, height);
  return playerA;
}

/**
 * Converts all detected hands into screen space, sorts left-to-right by wrist x,
 * and splits them into Player A (left pair) and Player B (right pair).
 * With 2 or 3 hands, only Player A is active using the leftmost two hands.
 */
export function assignPlayers(result, width, height) {
  const rawHands = result?.landmarks ?? [];
  const hands = rawHands.map((lms) => lms.map((lm) => toScreen(lm, width, height)));
  hands.sort((a, b) => a[0].x - b[0].x);

  const playerA = hands.length >= 2 ? { chord: hands[0], strum: hands[1] } : null;
  const playerB = hands.length >= 4 ? { chord: hands[2], strum: hands[3] } : null;
  return { hands, playerA, playerB };
}

/**
 * Draws the 21 hand joints and bone connections onto a 2D canvas context.
 */
export function drawSkeleton(ctx, points) {
  if (!points || points.length === 0 || CONFIG.skeleton === 'off') return;

  const mono = CONFIG.skeleton === 'mono';
  ctx.save();
  ctx.strokeStyle = mono ? 'rgba(255, 255, 255, 0.6)' : '#27e06a';
  ctx.lineWidth = mono ? 1 : 2.5;
  ctx.beginPath();
  for (const { start, end } of HandLandmarker.HAND_CONNECTIONS) {
    const a = points[start];
    const b = points[end];
    if (!a || !b) continue;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();

  ctx.fillStyle = mono ? '#d6f04a' : '#ff3b3b';
  const jointRadius = mono ? 2.5 : 4;
  for (const pt of points) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, jointRadius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
