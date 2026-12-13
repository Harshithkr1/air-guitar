const NUM_STRINGS = 5;

/**
 * Detects finger-across-string plucks using signed perpendicular distance to each moving string line.
 */
export function createStrumDetector(config) {
  let side = [];
  let prevD = [];
  let lastPluckMs = [];
  let deadband = new Array(NUM_STRINGS).fill(false);
  let prevNowMs = null;

  function reset() {
    side = Array.from({ length: NUM_STRINGS }, () => new Array(NUM_STRINGS).fill(0));
    prevD = Array.from({ length: NUM_STRINGS }, () => new Array(NUM_STRINGS).fill(null));
    lastPluckMs = new Array(NUM_STRINGS).fill(-Infinity);
    deadband.fill(false);
    prevNowMs = null;
  }

  reset();

  return {
    reset,
    isInDeadband(fingerIndex) {
      return Boolean(deadband[fingerIndex]);
    },
    update(web, nowMs) {
      if (!web?.visible) {
        reset();
        return [];
      }

      const { deadbandPx, endTolerancePx, debounceMs } = config;
      const dtSeconds = prevNowMs !== null ? (nowMs - prevNowMs) / 1000 : 0;
      const events = [];
      deadband.fill(false);

      for (let s = 0; s < NUM_STRINGS; s += 1) {
        const { a, b } = web.strings[s];
        const abx = b.x - a.x;
        const aby = b.y - a.y;
        const length = Math.hypot(abx, aby);
        if (length < 1e-6) continue;

        for (let j = 0; j < NUM_STRINGS; j += 1) {
          // A fingertip never plucks its own string.
          if (j === s) continue;

          const p = web.strumTips[j];
          const apx = p.x - a.x;
          const apy = p.y - a.y;

          // The 2D cross product (B - A) x (P - A) is positive on one side of line A->B and negative on the other;
          // dividing by string length turns it into signed perpendicular pixel distance d.
          const d = (abx * apy - aby * apx) / length;
          const along = (apx * abx + apy * aby) / length;

          const nearLength = along >= -endTolerancePx && along <= length + endTolerancePx;
          if (Math.abs(d) <= deadbandPx && nearLength) {
            deadband[j] = true;
          }

          const prevSide = side[j][s];
          const nextSide = d > deadbandPx ? 1 : d < -deadbandPx ? -1 : prevSide;

          // Only emit when crossing from an established side (+1 <-> -1); first state (0 -> +-1) never emits.
          if (
            prevSide !== 0 &&
            nextSide !== prevSide &&
            nearLength &&
            nowMs - lastPluckMs[s] >= debounceMs
          ) {
            const previousD = prevD[j][s];
            const speed = previousD !== null && dtSeconds > 0 ? Math.abs(d - previousD) / dtSeconds : 0;
            lastPluckMs[s] = nowMs;
            events.push({ string: s, finger: j, speed });
          }

          side[j][s] = nextSide;
          prevD[j][s] = d;
        }
      }

      prevNowMs = nowMs;
      return events;
    },
  };
}
