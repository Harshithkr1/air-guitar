// tablaHands.js: turns fast downward index-fingertip motion over a drum into hit events. Pure logic, no DOM or audio.
const TIP = 8; // index fingertip
const PALM = 9; // middle-finger knuckle, used as the palm point for meend

const DEFAULTS = {
  hitSpeed: 0.55, // downward speed (fractions of frame width per second) that counts as a strike
  fullSpeed: 1.0, // speed that gives full loudness (a strike fires early in the motion, so this is lower than a full flick)
  rearmSpeed: 0.2, // the finger must slow below this before it can strike again
  rearmMs: 120, // and at least this long after the last strike
  padDebounceMs: 90, // minimum time between two hits on the same drum
  smoothing: 0.6, // fingertip position smoothing (weight of the new sample)
  velSmoothing: 0.5, // vertical speed smoothing (weight of the new sample)
  maxDtMs: 200, // a longer gap between frames means tracking was lost: start fresh
  minFrames: 3, // frames a hand must be seen before it may strike (blocks a hand entering fast)
  minPalmFrac: 0.04, // hands smaller than this fraction of frame width are phantom detections
};

export function createTablaHands(options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const states = new Map();
  const lastPadHitMs = new Map();

  // Same id rule as pinch.js: sort by wrist x; one hand is L or R by which half of the frame it is in.
  function assignIds(hands, W) {
    const sorted = [...hands].sort((a, b) => a[0].x - b[0].x);
    if (sorted.length === 1) {
      return [{ id: sorted[0][0].x < W / 2 ? 'L' : 'R', hand: sorted[0] }];
    }
    return sorted.map((hand, i) => ({ id: i === 0 ? 'L' : i === 1 ? 'R' : `H${i}`, hand }));
  }

  function padAt(x, y, pads) {
    const rDayan = Math.hypot(x - pads.dayan.x, y - pads.dayan.y) / pads.dayan.r;
    if (rDayan <= 1) return 'dayan';
    const rBayan = Math.hypot(x - pads.bayan.x, y - pads.bayan.y) / pads.bayan.r;
    if (rBayan <= 1) return 'bayan';
    return null;
  }

  function update(hands, nowMs, pads, W, blockedIds = null) {
    const hits = [];
    const seenHands = [];
    const seenIds = new Set();

    for (const { id, hand } of assignIds(hands ?? [], W)) {
      const palm = Math.hypot(hand[PALM].x - hand[0].x, hand[PALM].y - hand[0].y);
      if (palm < cfg.minPalmFrac * W) continue;
      seenIds.add(id);
      seenHands.push({ id, points: hand });

      const raw = hand[TIP];
      let st = states.get(id);
      if (!st || nowMs - st.t > cfg.maxDtMs) {
        states.set(id, { x: raw.x, y: raw.y, vy: 0, t: nowMs, frames: 1, armed: true, lastHitMs: -Infinity });
        continue;
      }
      const dt = (nowMs - st.t) / 1000;
      if (dt <= 0) continue;

      const prevY = st.y;
      st.x += cfg.smoothing * (raw.x - st.x);
      st.y += cfg.smoothing * (raw.y - st.y);
      const rawVy = (st.y - prevY) / dt;
      st.vy += cfg.velSmoothing * (rawVy - st.vy);
      st.t = nowMs;
      st.frames += 1;
      const speed = st.vy / W; // positive = moving down the screen

      // A hand that is pinching (moving a drum) or just let go never strikes, and must slow down before it can again.
      if (blockedIds && blockedIds.has(id)) {
        st.armed = false;
        st.lastHitMs = nowMs;
        continue;
      }

      if (!st.armed) {
        if (speed < cfg.rearmSpeed && nowMs - st.lastHitMs >= cfg.rearmMs) st.armed = true;
        continue;
      }
      if (speed < cfg.hitSpeed || st.frames < cfg.minFrames) continue;

      const drum = padAt(st.x, st.y, pads);
      if (!drum) continue; // fast but not over a drum: stay armed, it can still land on one
      if (nowMs - (lastPadHitMs.get(drum) ?? -Infinity) < cfg.padDebounceMs) continue;

      const span = Math.max(1e-6, cfg.fullSpeed - cfg.hitSpeed);
      const loud = Math.max(0, Math.min(1, (speed - cfg.hitSpeed) / span));
      hits.push({
        handId: id,
        drum,
        x: st.x,
        y: st.y,
        speed,
        velocity: 0.45 + 0.55 * loud,
        palm: { x: hand[PALM].x, y: hand[PALM].y },
      });
      st.armed = false;
      st.lastHitMs = nowMs;
      lastPadHitMs.set(drum, nowMs);
    }

    for (const id of [...states.keys()]) {
      if (!seenIds.has(id)) states.delete(id);
    }
    return { hits, hands: seenHands };
  }

  function reset() {
    states.clear();
    lastPadHitMs.clear();
  }

  return { update, reset };
}

// Meend (pitch glide on the bayan): semitones to bend up as the palm moves from its start distance toward the syahi dot.
export function meendSemitones(palm, syahi, startDist, bayanR, maxSemitones = 7) {
  const d = Math.hypot(palm.x - syahi.x, palm.y - syahi.y);
  const s = ((startDist - d) / (0.8 * bayanR)) * maxSemitones;
  return Math.max(0, Math.min(maxSemitones, s));
}
