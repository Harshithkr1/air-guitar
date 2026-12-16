// tablaLayout.js: where the two drums sit, and pinch-to-move. Pure logic, no DOM, so it can be tested alone.
// Positions are fractions of the stage (fx across the width, fy down the height) so they survive a window resize.
export const DEFAULT_LAYOUT = {
  dayan: { fx: 0.72, fy: 0.5 },
  bayan: { fx: 0.29, fy: 0.5 },
};
const RADIUS_FRAC = { dayan: 0.16, bayan: 0.2 }; // of the stage width, same as getTablaPads

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// Accepts whatever was stored and returns a safe layout (falls back to the default for anything odd).
export function sanitizeLayout(raw) {
  const out = {
    dayan: { ...DEFAULT_LAYOUT.dayan },
    bayan: { ...DEFAULT_LAYOUT.bayan },
  };
  for (const drum of ['dayan', 'bayan']) {
    const fx = raw?.[drum]?.fx;
    const fy = raw?.[drum]?.fy;
    if (Number.isFinite(fx) && Number.isFinite(fy) && fx > 0 && fx < 1 && fy > 0 && fy < 1) {
      out[drum] = { fx, fy };
    }
  }
  return out;
}

export function createTablaGrab() {
  const grabs = new Map(); // handId -> { drum, dx, dy } (offset from the pinch point to the drum centre, so it never jumps)

  function grabbedDrums() {
    return new Set([...grabs.values()].map((g) => g.drum));
  }

  // pinches: output of pinch.update(). layout is changed in place. Returns { changed, released }.
  function update(pinches, layout, W, H) {
    let changed = false;
    let released = false;
    const byId = new Map((pinches ?? []).map((p) => [p.id, p]));
    const R = { dayan: RADIUS_FRAC.dayan * W, bayan: RADIUS_FRAC.bayan * W };

    // 1. A hand that opened, vanished, or lost tracking lets go. The drum stays where it was dropped.
    for (const [id] of [...grabs]) {
      const p = byId.get(id);
      if (!p || !p.visible || !p.pinching || p.justEnded) {
        grabs.delete(id);
        released = true;
      }
    }

    // 2. A hand that just pinched over a drum head picks that drum up (one hand per drum).
    for (const p of pinches ?? []) {
      if (!p.visible || !p.pinching || !p.justStarted || grabs.has(p.id)) continue;
      let best = null;
      let bestK = 1.15; // a little outside the rim still counts
      for (const drum of ['dayan', 'bayan']) {
        if (grabbedDrums().has(drum)) continue;
        const cx = layout[drum].fx * W;
        const cy = layout[drum].fy * H;
        const k = Math.hypot(p.point.x - cx, p.point.y - cy) / R[drum];
        if (k < bestK) {
          bestK = k;
          best = { drum, cx, cy };
        }
      }
      if (best) grabs.set(p.id, { drum: best.drum, dx: best.cx - p.point.x, dy: best.cy - p.point.y });
    }

    // 3. Grabbed drums follow the pinch point, staying inside the stage and never overlapping the other drum.
    for (const [id, g] of grabs) {
      const p = byId.get(id);
      if (!p) continue;
      const r = R[g.drum];
      let x = clamp(p.point.x + g.dx, r, W - r);
      let y = clamp(p.point.y + g.dy, r, H - r);
      const other = g.drum === 'dayan' ? 'bayan' : 'dayan';
      const ox = layout[other].fx * W;
      const oy = layout[other].fy * H;
      const min = (r + R[other]) * 0.98;
      const d = Math.hypot(x - ox, y - oy);
      if (d < min) {
        // Push out along the line between the centres (straight sideways if they sit exactly on top of each other).
        const ux = d > 1e-6 ? (x - ox) / d : g.drum === 'dayan' ? 1 : -1;
        const uy = d > 1e-6 ? (y - oy) / d : 0;
        x = clamp(ox + ux * min, r, W - r);
        y = clamp(oy + uy * min, r, H - r);
      }
      const fx = x / W;
      const fy = y / H;
      if (Math.abs(fx - layout[g.drum].fx) > 1e-4 || Math.abs(fy - layout[g.drum].fy) > 1e-4) {
        layout[g.drum].fx = fx;
        layout[g.drum].fy = fy;
        changed = true;
      }
    }
    return { changed, released };
  }

  function reset() {
    grabs.clear();
  }

  return { update, reset, grabbedDrums };
}
