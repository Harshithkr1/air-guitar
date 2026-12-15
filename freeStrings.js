import { CONFIG } from './config.js';
import { pitchForLength } from './pitch.js';

function dist(p, q) {
  return Math.hypot(q.x - p.x, q.y - p.y);
}

/**
 * Pure lookup for the closest string endpoint within maxDistPx.
 * Used both for grabbing an end and for snapping a released end onto another string.
 */
function findNearestEnd(point, strings, maxDistPx, { excludeId = null, isTaken = null } = {}) {
  let best = null;
  let bestDist = maxDistPx;
  for (const str of strings) {
    if (str.id === excludeId) continue;
    for (const endKey of ['a', 'b']) {
      if (isTaken && isTaken(str.id, endKey)) continue;
      const d = dist(point, str[endKey]);
      if (d <= bestDist) {
        bestDist = d;
        best = { str, endKey, pt: str[endKey] };
      }
    }
  }
  return best;
}

function snapPoint(point, strings, excludeId, snapDistPx) {
  const match = findNearestEnd(point, strings, snapDistPx, { excludeId });
  return match
    ? { pt: { x: match.pt.x, y: match.pt.y }, snapped: true }
    : { pt: { x: point.x, y: point.y }, snapped: false };
}

/**
 * Manages user-drawn free air strings created, grabbed, and snapped via two-hand pinches.
 */
export function createFreeStrings(config) {
  const strings = [];
  const grabs = new Map(); // handId -> { stringId, endKey }
  let draft = null; // { idA, idB, a, b }
  let nextId = 1;

  function isEndGrabbed(stringId, endKey) {
    for (const g of grabs.values()) {
      if (g.stringId === stringId && g.endKey === endKey) return true;
    }
    return false;
  }

  function isGrabbed(stringId) {
    for (const g of grabs.values()) {
      if (g.stringId === stringId) return true;
    }
    return false;
  }

  function commitString(a, b, minLenPx, snapDistPx, W, nowMs, snappedPoints) {
    const resA = snapPoint(a, strings, null, snapDistPx);
    const resB = snapPoint(b, strings, null, snapDistPx);
    const lengthPx = dist(resA.pt, resB.pt);
    if (lengthPx < minLenPx) return null;
    if (resA.snapped) snappedPoints.push(resA.pt);
    if (resB.snapped) snappedPoints.push(resB.pt);
    if (strings.length >= config.maxStrings) {
      strings.shift();
    }
    const usedSlots = new Set(strings.map((s) => s.slot));
    let slot = 0;
    while (usedSlots.has(slot) && slot < config.maxStrings) {
      slot += 1;
    }
    const { midi, freq } = pitchForLength(lengthPx, W);
    const created = { id: nextId, slot, a: resA.pt, b: resB.pt, born: nowMs, midi, freq };
    strings.push(created);
    nextId += 1;
    return created;
  }

  function update(pinches, W, nowMs) {
    const minLenPx = config.minLength * W;
    const grabRadiusPx = config.endGrabRadius * W;
    const snapDistPx = config.snapDistance * W;
    const byId = new Map((pinches ?? []).map((p) => [p.id, p]));
    const committed = [];
    const snappedPoints = [];

    // 1. Update or release active endpoint grabs.
    for (const [handId, grab] of [...grabs.entries()]) {
      const p = byId.get(handId);
      const idx = strings.findIndex((s) => s.id === grab.stringId);
      if (idx === -1) {
        grabs.delete(handId);
        continue;
      }
      const str = strings[idx];
      if (!p || !p.visible) {
        // Tracking dropout is not a release: put the end back where it was grabbed.
        str[grab.endKey] = { x: grab.origin.x, y: grab.origin.y };
        grabs.delete(handId);
      } else if (!p.pinching || p.justEnded) {
        const released = p ? p.point : str[grab.endKey];
        const snapRes = snapPoint(released, strings, str.id, snapDistPx);
        str[grab.endKey] = snapRes.pt;
        const lengthPx = dist(str.a, str.b);
        if (lengthPx < minLenPx) {
          strings.splice(idx, 1);
        } else {
          if (snapRes.snapped) snappedPoints.push(snapRes.pt);
          const { midi, freq } = pitchForLength(lengthPx, W);
          str.midi = midi;
          str.freq = freq;
        }
        grabs.delete(handId);
      } else {
        str[grab.endKey] = { x: p.point.x, y: p.point.y };
      }
    }

    // 2. Update or finish an active draft string.
    if (draft) {
      const pA = byId.get(draft.idA);
      const pB = byId.get(draft.idB);
      const lost = !pA || !pA.visible || !pB || !pB.visible;
      if (lost) {
        // A hand vanished (tracking dropout): cancel the draft, never create a string from it.
        draft = null;
      } else {
        draft.a = { x: pA.point.x, y: pA.point.y };
        draft.b = { x: pB.point.x, y: pB.point.y };
        if (!pA.pinching || pA.justEnded || !pB.pinching || pB.justEnded) {
          const heldLongEnough = nowMs - draft.startMs >= (config.minDraftMs ?? 0);
          if (heldLongEnough) {
            const created = commitString(draft.a, draft.b, minLenPx, snapDistPx, W, nowMs, snappedPoints);
            if (created) committed.push(created);
          }
          draft = null;
        }
      }
    }

    // 3. Newly pinching hands grab nearby string endpoints first.
    for (const p of pinches ?? []) {
      if (!p.visible || !p.pinching || !p.justStarted) continue;
      if (grabs.has(p.id) || (draft && (draft.idA === p.id || draft.idB === p.id))) continue;

      const hit = findNearestEnd(p.point, strings, grabRadiusPx, { isTaken: isEndGrabbed });
      if (hit) {
        grabs.set(p.id, {
          stringId: hit.str.id,
          endKey: hit.endKey,
          origin: { x: hit.str[hit.endKey].x, y: hit.str[hit.endKey].y },
        });
        hit.str[hit.endKey] = { x: p.point.x, y: p.point.y };
      }
    }

    // 4. If two free hands are pinching and at least one just started, start a draft string.
    if (!draft) {
      const freePinchers = (pinches ?? []).filter(
        (p) => p.visible && p.pinching && !grabs.has(p.id)
      );
      if (freePinchers.length >= 2) {
        const pA = freePinchers[0];
        const pB = freePinchers[1];
        const wristA = pA.pose?.[0];
        const wristB = pB.pose?.[0];
        const sameHand =
          wristA && wristB && dist(wristA, wristB) < (config.minWristSepFrac ?? 0) * W;
        if ((pA.justStarted || pB.justStarted) && !sameHand) {
          draft = {
            startMs: nowMs,
            idA: pA.id,
            idB: pB.id,
            a: { x: pA.point.x, y: pA.point.y },
            b: { x: pB.point.x, y: pB.point.y },
          };
        }
      }
    }

    return { strings, draft, committed, snappedPoints };
  }

  function removeLast() {
    const removed = strings.pop();
    if (!removed) return;
    for (const [handId, g] of grabs.entries()) {
      if (g.stringId === removed.id) grabs.delete(handId);
    }
  }

  function cancelActive() {
    grabs.clear();
    draft = null;
  }

  function clear() {
    strings.length = 0;
    grabs.clear();
    draft = null;
  }

  return {
    get strings() {
      return strings;
    },
    get draft() {
      return draft;
    },
    update,
    removeLast,
    cancelActive,
    clear,
    isGrabbed,
  };
}

function strokeStringWithEnds(ctx, a, b, color, lineWidth, drawTicks = false, tickAlpha = 0.6, endColor = null) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();

  if (drawTicks) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 24) {
      const ux = dx / len;
      const uy = dy / len;
      const nx = -uy * 4;
      const ny = ux * 4;
      ctx.strokeStyle = `rgba(255, 255, 255, ${tickAlpha})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let d = 24; d < len - 6; d += 24) {
        const cx = a.x + ux * d;
        const cy = a.y + uy * d;
        ctx.moveTo(cx - nx, cy - ny);
        ctx.lineTo(cx + nx, cy + ny);
      }
      ctx.stroke();
    }
  }

  ctx.strokeStyle = endColor ?? color;
  ctx.lineWidth = 1.5;
  for (const pt of [a, b]) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/**
 * Draws committed resting strings as ruled white lines (dimmed while vibrating) and grabbed/draft strings in lime.
 */
export function drawFreeStrings(ctx, freeStrings, activeVibrations = null) {
  if (!freeStrings) return;
  const { strings, draft } = freeStrings;
  if (strings.length === 0 && !draft) return;

  ctx.save();
  for (const str of strings) {
    const grabbed = freeStrings.isGrabbed ? freeStrings.isGrabbed(str.id) : false;
    if (grabbed) {
      strokeStringWithEnds(ctx, str.a, str.b, '#d6f04a', 2, false);
    } else {
      const active = activeVibrations ? activeVibrations.get(str.id) : null;
      const lineAlpha = active ? 0.35 : 0.9;
      const tickAlpha = active ? 0.2 : 0.6;
      const endColor = active ? `hsl(${active.hue} 95% ${70 + 18 * active.decay}%)` : 'rgba(255, 255, 255, 0.9)';
      strokeStringWithEnds(
        ctx,
        str.a,
        str.b,
        `rgba(255, 255, 255, ${lineAlpha})`,
        1.5,
        true,
        tickAlpha,
        endColor
      );
    }
  }
  if (draft) {
    strokeStringWithEnds(ctx, draft.a, draft.b, '#d6f04a', 2, false);
  }
  ctx.restore();
}

// Self-check pure free-string creation, minimum-length discard, and maxStrings eviction.
(function runFreeStringTests() {
  const mkPinch = (id, x, y, pinching, justStarted, justEnded = false) => ({
    id,
    pinching,
    justStarted,
    justEnded,
    visible: true,
    point: { x, y },
    indexTip: { x, y },
  });
  const W = 1000;

  // Test 1: 40 px pinch (< 0.08 * 1000 = 80 px) creates nothing.
  const fs1 = createFreeStrings(CONFIG);
  fs1.update([mkPinch('L', 100, 200, true, true), mkPinch('R', 140, 200, true, true)], W, 0);
  fs1.update([mkPinch('L', 100, 200, false, false, true), mkPinch('R', 140, 200, true, false)], W, 300);
  console.assert(fs1.strings.length === 0, 'U2 test 1 failed: 40 px pinch should create nothing');

  // Test 2: 400 px pinch commits one string.
  const fs2 = createFreeStrings(CONFIG);
  fs2.update([mkPinch('L', 100, 200, true, true), mkPinch('R', 500, 200, true, true)], W, 0);
  fs2.update([mkPinch('L', 100, 200, false, false, true), mkPinch('R', 500, 200, true, false)], W, 300);
  console.assert(fs2.strings.length === 1, 'U2 test 2 failed: 400 px pinch should commit one string');

  // Test 3: a ninth string removes the oldest (id 1 evicted, length stays 8).
  const fs3 = createFreeStrings(CONFIG);
  for (let i = 0; i < 9; i += 1) {
    const y = 100 + i * 60;
    fs3.update([mkPinch('L', 100, y, true, true), mkPinch('R', 500, y, true, true)], W, i * 400);
    fs3.update([mkPinch('L', 100, y, false, false, true), mkPinch('R', 500, y, true, false)], W, i * 400 + 300);
  }
  console.assert(
    fs3.strings.length === CONFIG.maxStrings && fs3.strings[0].id === 2,
    'U2 test 3 failed: ninth string should evict oldest'
  );
})();
