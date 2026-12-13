const NUM_STRINGS = 5;

/**
 * Detects finger-across-string plucks using signed perpendicular distance to each moving string line.
 * Supports both legacy 5-string mode (web, nowMs) and generic mode (strings, tips, nowMs).
 */
export function createStrumDetector(config) {
  let pairStates = new Map(); // `${tipKey}\0${stringId}` -> { side, prevD, tipKey, stringId }
  let lastPluckMs = new Map(); // stringId -> ms
  let deadbandTips = new Set();
  let prevNowMs = null;

  function reset() {
    pairStates.clear();
    lastPluckMs.clear();
    deadbandTips.clear();
    prevNowMs = null;
  }

  function isInDeadband(tipKeyOrIndex) {
    if (typeof tipKeyOrIndex === 'number') {
      return deadbandTips.has(`S${tipKeyOrIndex}`);
    }
    return deadbandTips.has(tipKeyOrIndex);
  }

  function detect(strings, tips, nowMs, { endTolerancePx, skipSameIndex }) {
    const activeStringIds = new Set(strings.map((s) => s.id));
    const activeTipKeys = new Set(tips.map((t) => t.key));

    // Forget any disappeared tip or deleted string so re-entry never fires a stale pluck.
    for (const [k, st] of pairStates) {
      if (!activeTipKeys.has(st.tipKey) || !activeStringIds.has(st.stringId)) {
        pairStates.delete(k);
      }
    }
    for (const sid of lastPluckMs.keys()) {
      if (!activeStringIds.has(sid)) {
        lastPluckMs.delete(sid);
      }
    }

    deadbandTips.clear();
    if (strings.length === 0 || tips.length === 0) {
      prevNowMs = null;
      return [];
    }

    const { deadbandPx, debounceMs } = config;
    const dtSeconds = prevNowMs !== null ? (nowMs - prevNowMs) / 1000 : 0;
    const events = [];

    for (const str of strings) {
      const { a, b } = str;
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const length = Math.hypot(abx, aby);
      if (length < 1e-6) continue;

      for (const tip of tips) {
        if (skipSameIndex && tip._idx === str._idx) continue;

        const p = tip.p;
        const apx = p.x - a.x;
        const apy = p.y - a.y;

        // The 2D cross product (B - A) x (P - A) is positive on one side of line A->B and negative on the other;
        // dividing by string length turns it into signed perpendicular pixel distance d.
        const d = (abx * apy - aby * apx) / length;
        const along = (apx * abx + apy * aby) / length;

        const nearLength = along >= -endTolerancePx && along <= length + endTolerancePx;
        if (Math.abs(d) <= deadbandPx && nearLength) {
          deadbandTips.add(tip.key);
        }

        const stateKey = `${tip.key}\0${str.id}`;
        let state = pairStates.get(stateKey);
        if (!state) {
          state = { side: 0, prevD: null, tipKey: tip.key, stringId: str.id };
          pairStates.set(stateKey, state);
        }

        const prevSide = state.side;
        const nextSide = d > deadbandPx ? 1 : d < -deadbandPx ? -1 : prevSide;
        const lastPluck = lastPluckMs.get(str.id) ?? -Infinity;

        // Only emit when crossing from an established side (+1 <-> -1); first state (0 -> +-1) never emits.
        if (
          prevSide !== 0 &&
          nextSide !== prevSide &&
          nearLength &&
          nowMs - lastPluck >= debounceMs
        ) {
          const speed = state.prevD !== null && dtSeconds > 0 ? Math.abs(d - state.prevD) / dtSeconds : 0;
          const t = along / length;
          const point = { x: a.x + abx * t, y: a.y + aby * t };
          lastPluckMs.set(str.id, nowMs);
          events.push({
            stringId: str.id,
            tipKey: tip.key,
            string: str._idx,
            finger: tip._idx,
            speed,
            point,
          });
        }

        state.side = nextSide;
        state.prevD = d;
      }
    }

    prevNowMs = nowMs;
    return events;
  }

  function update(stringsOrWeb, tipsOrNowMs, maybeNowMs) {
    // Generic mode: update(strings, tips, nowMs)
    if (Array.isArray(stringsOrWeb)) {
      return detect(stringsOrWeb, tipsOrNowMs ?? [], maybeNowMs, {
        endTolerancePx: 0,
        skipSameIndex: false,
      });
    }

    // Legacy 5-string mode: update(web, nowMs)
    const web = stringsOrWeb;
    const nowMs = tipsOrNowMs;
    if (!web?.visible) {
      reset();
      return [];
    }

    const strings = [];
    for (let s = 0; s < NUM_STRINGS; s += 1) {
      if (web.strings[s]) {
        strings.push({ id: s, a: web.strings[s].a, b: web.strings[s].b, _idx: s });
      }
    }
    const tips = [];
    for (let j = 0; j < NUM_STRINGS; j += 1) {
      if (web.strumTips[j]) {
        tips.push({ key: `S${j}`, p: web.strumTips[j], _idx: j });
      }
    }

    return detect(strings, tips, nowMs, {
      endTolerancePx: config.endTolerancePx,
      skipSameIndex: true,
    });
  }

  return {
    reset,
    isInDeadband,
    update,
  };
}
