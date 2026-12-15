/**
 * Tracks thumb-index pinch state per hand with palm-normalized hysteresis and EMA-smoothed pinch point.
 */
export function createPinch(config) {
  const states = new Map();

  function assignIds(hands, frameWidth) {
    const sorted = [...hands].sort((a, b) => a[0].x - b[0].x);
    if (sorted.length === 1) {
      const id = sorted[0][0].x < frameWidth / 2 ? 'L' : 'R';
      return [{ id, hand: sorted[0] }];
    }
    return sorted.map((hand, i) => {
      if (i === 0) return { id: 'L', hand };
      if (i === 1) return { id: 'R', hand };
      return { id: i % 2 === 0 ? `L${Math.floor(i / 2) + 1}` : `R${Math.floor(i / 2) + 1}`, hand };
    });
  }

  function update(hands, nowMs, frameWidth = 1280) {
    const list = hands ?? [];
    const seenIds = new Set();
    const out = [];

    for (const { id, hand } of assignIds(list, frameWidth)) {
      seenIds.add(id);

      const d09 = Math.hypot(hand[9].x - hand[0].x, hand[9].y - hand[0].y);
      const d517 = Math.hypot(hand[17].x - hand[5].x, hand[17].y - hand[5].y);
      const d05 = Math.hypot(hand[5].x - hand[0].x, hand[5].y - hand[0].y);
      // A tilted hand makes one of these shorter; the largest stays closest to the real hand size.
      const palm = Math.max(d09, d517, d05);
      const gap = Math.hypot(hand[8].x - hand[4].x, hand[8].y - hand[4].y);
      const ratio = palm > 1e-6 ? gap / palm : Infinity;

      const rawPoint = {
        x: (hand[4].x + hand[8].x) * 0.5,
        y: (hand[4].y + hand[8].y) * 0.5,
      };
      const indexTip = { x: hand[8].x, y: hand[8].y };
      const pose = hand.map((pt) => ({ x: pt.x, y: pt.y }));

      let prev = states.get(id);
      if (!prev) {
        prev = {
          pinching: false,
          onCount: 0,
          lastEndMs: -Infinity,
          point: { ...rawPoint },
          indexTip: { ...indexTip },
          pose,
          ratio,
          lastSeenMs: nowMs,
        };
        states.set(id, prev);
      } else {
        const a = config.smoothing;
        prev.point.x += a * (rawPoint.x - prev.point.x);
        prev.point.y += a * (rawPoint.y - prev.point.y);
        prev.indexTip = { ...indexTip };
        prev.pose = pose;
        prev.ratio = ratio;
        prev.lastSeenMs = nowMs;
      }

      const wasPinching = prev.pinching;
      let nextPinching = wasPinching;
      const minPalmPx = (config.minPalmFrac ?? 0) * frameWidth;
      const confirmFrames = config.pinchConfirmFrames ?? 1;
      if (palm > 1e-6 && palm >= minPalmPx) {
        if (!wasPinching) {
          // A pinch only starts after the gap stays small for several detection frames in a row (kills one-frame noise).
          prev.onCount = gap < config.pinchOn * palm ? prev.onCount + 1 : 0;
          if (prev.onCount >= confirmFrames) {
            nextPinching = true;
            prev.onCount = 0;
          }
        } else if (gap > config.pinchOff * palm) {
          nextPinching = false;
        }
      } else {
        prev.onCount = 0;
      }
      if (wasPinching && !nextPinching) prev.lastEndMs = nowMs;
      prev.pinching = nextPinching;

      out.push({
        id,
        pinching: nextPinching,
        justStarted: !wasPinching && nextPinching,
        justEnded: wasPinching && !nextPinching,
        point: { x: prev.point.x, y: prev.point.y },
        indexTip: { x: prev.indexTip.x, y: prev.indexTip.y },
        pose: prev.pose,
        ratio,
        lastSeenMs: prev.lastSeenMs,
        sinceEndMs: nowMs - prev.lastEndMs,
        held: false,
        visible: true,
      });
    }

    // Hold last pose, ring, and pinch state for holdMs; emit justEnded if a pinching hand expires.
    for (const [id, prev] of states) {
      if (seenIds.has(id)) continue;
      if (nowMs - prev.lastSeenMs <= config.holdMs) {
        out.push({
          id,
          pinching: prev.pinching,
          justStarted: false,
          justEnded: false,
          point: { x: prev.point.x, y: prev.point.y },
          indexTip: { x: prev.indexTip.x, y: prev.indexTip.y },
          pose: prev.pose,
          ratio: prev.ratio,
          lastSeenMs: prev.lastSeenMs,
          sinceEndMs: nowMs - prev.lastEndMs,
          held: true,
          visible: true,
        });
      } else {
        if (prev.pinching) {
          out.push({
            id,
            pinching: false,
            justStarted: false,
            justEnded: true,
            point: { x: prev.point.x, y: prev.point.y },
            indexTip: { x: prev.indexTip.x, y: prev.indexTip.y },
            pose: prev.pose,
            ratio: prev.ratio,
            lastSeenMs: prev.lastSeenMs,
            held: false,
            visible: false,
          });
        }
        states.delete(id);
      }
    }

    return out;
  }

  return { update };
}
