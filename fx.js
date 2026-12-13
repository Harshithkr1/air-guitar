import { CONFIG } from './config.js';

const GRAVITY_PX_S2 = 120;
const MIN_SPARKLES = 12;
const MAX_SPARKLES_SPAWN = 18;
const VIB_SPARKLES_MIN = 14;
const VIB_SPARKLES_MAX = 20;
const WAVE_POINTS = 48;
const DECAY_TAU_S = 0.55;
const DECAY_CUTOFF = 0.02;

/**
 * Manages additive neon string trails, standing-wave vibrations, and gravity-driven sparkles on fxCanvas.
 */
export function createFx(hues = CONFIG.fxHues) {
  const trails = [];
  const sparkles = [];
  const vibrations = [];
  const activeVibrationIds = new Set();
  const stringLookup = new Map();

  // Reusable point buffers for 48-sample vibrating string geometry (zero per-frame allocation).
  const waveX = new Float32Array(WAVE_POINTS);
  const waveY = new Float32Array(WAVE_POINTS);

  function pushSparkleBatch(x, y, nx, ny, count, hue) {
    for (let i = 0; i < count; i += 1) {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const speed = 40 + Math.random() * 100;
      sparkles.push({
        x,
        y,
        vx: nx * dir * speed,
        vy: ny * dir * speed,
        radius: 1 + Math.random() * 2,
        life: 1,
        hue,
      });
    }
    if (sparkles.length > CONFIG.maxSparkles) {
      sparkles.splice(0, sparkles.length - CONFIG.maxSparkles);
    }
  }

  function spawnPoints(a, b, velocity = 1, hue = 280, stringIndex = null) {
    const v = Math.max(0, Math.min(1, velocity));

    trails.push(
      stringIndex !== null
        ? { string: stringIndex, life: 1, hue, velocity: v }
        : { a, b, life: 1, hue, velocity: v }
    );
    if (trails.length > CONFIG.maxTrails) {
      trails.splice(0, trails.length - CONFIG.maxTrails);
    }

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Unit normal perpendicular to the string so sparkles burst outward off the wire.
    const nx = -dy / len;
    const ny = dx / len;

    const count = MIN_SPARKLES + Math.floor(Math.random() * (MAX_SPARKLES_SPAWN - MIN_SPARKLES + 1));
    for (let i = 0; i < count; i += 1) {
      const t = Math.random();
      pushSparkleBatch(a.x + dx * t, a.y + dy * t, nx, ny, 1, hue);
    }
  }

  function spawn(stringIndex, web, velocity = 1, hueOverride = null) {
    const str = web?.visible ? web.strings?.[stringIndex] : null;
    if (!str) return;
    const hue = hueOverride ?? hues[stringIndex] ?? 180;
    spawnPoints(str.a, str.b, velocity, hue, stringIndex);
  }

  function spawnVibration(str, crossingPoint, velocity, nowMs) {
    if (!str) return;
    const v = Math.max(0, Math.min(1, velocity));
    const midi = str.midi ?? 64;
    const hue = 20 + (midi - 40) * 7;

    vibrations.push({
      stringId: str.id,
      start: nowMs,
      amp: 8 + 28 * v,
      hue,
    });
    if (vibrations.length > CONFIG.maxTrails) {
      vibrations.splice(0, vibrations.length - CONFIG.maxTrails);
    }

    const dx = str.b.x - str.a.x;
    const dy = str.b.y - str.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const pt = crossingPoint ?? { x: (str.a.x + str.b.x) * 0.5, y: (str.a.y + str.b.y) * 0.5 };
    const count = VIB_SPARKLES_MIN + Math.floor(Math.random() * (VIB_SPARKLES_MAX - VIB_SPARKLES_MIN + 1));
    pushSparkleBatch(pt.x, pt.y, nx, ny, count, hue);
  }

  function update(dtSeconds, strings = null, nowMs = 0) {
    if (dtSeconds > 0) {
      // Fade by elapsed seconds (1.0 s lifetime) so decay speed is identical at 30 or 60+ FPS.
      for (let i = trails.length - 1; i >= 0; i -= 1) {
        trails[i].life -= dtSeconds;
        if (trails[i].life <= 0) trails.splice(i, 1);
      }

      for (let i = sparkles.length - 1; i >= 0; i -= 1) {
        const s = sparkles[i];
        s.life -= dtSeconds;
        if (s.life <= 0) {
          sparkles.splice(i, 1);
          continue;
        }
        s.vy += GRAVITY_PX_S2 * dtSeconds;
        s.x += s.vx * dtSeconds;
        s.y += s.vy * dtSeconds;
      }
    }

    if (strings !== null) {
      stringLookup.clear();
      for (const str of strings) {
        stringLookup.set(str.id, str);
      }
      activeVibrationIds.clear();
      for (let i = vibrations.length - 1; i >= 0; i -= 1) {
        const vib = vibrations[i];
        const t = Math.max(0, (nowMs - vib.start) / 1000);
        const decay = Math.exp(-t / DECAY_TAU_S);
        if (decay < DECAY_CUTOFF || !stringLookup.has(vib.stringId)) {
          vibrations.splice(i, 1);
        } else {
          activeVibrationIds.add(vib.stringId);
        }
      }
    }
  }

  function drawSparkles(ctx) {
    if (sparkles.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of sparkles) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${s.hue}, 100%, 75%, ${s.life})`;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawVibrations(ctx, strings, nowMs) {
    if (vibrations.length === 0 || !strings || strings.length === 0) return;

    stringLookup.clear();
    for (const str of strings) {
      stringLookup.set(str.id, str);
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const vib of vibrations) {
      const str = stringLookup.get(vib.stringId);
      if (!str) continue;

      const t = Math.max(0, (nowMs - vib.start) / 1000);
      const decay = Math.exp(-t / DECAY_TAU_S);
      if (decay < DECAY_CUTOFF) continue;

      const dx = str.b.x - str.a.x;
      const dy = str.b.y - str.a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

      const nx = -dy / len;
      const ny = dx / len;
      const freq = str.freq ?? 220;
      const fv = Math.max(4, Math.min(12, 5 * (freq / 220)));
      const phase1 = 2 * Math.PI * fv * t;
      const phase2 = 2 * Math.PI * fv * 2 * t;
      const sin1 = Math.sin(phase1);
      const sin2 = 0.35 * Math.sin(phase2);

      for (let i = 0; i < WAVE_POINTS; i += 1) {
        const s = i / (WAVE_POINTS - 1);
        const offset = vib.amp * decay * (Math.sin(Math.PI * s) * sin1 + Math.sin(2 * Math.PI * s * 2) * sin2);
        waveX[i] = str.a.x + dx * s + nx * offset;
        waveY[i] = str.a.y + dy * s + ny * offset;
      }

      ctx.beginPath();
      ctx.moveTo(waveX[0], waveY[0]);
      for (let i = 1; i < WAVE_POINTS; i += 1) {
        ctx.lineTo(waveX[i], waveY[i]);
      }
      ctx.lineWidth = 12;
      ctx.strokeStyle = `hsla(${vib.hue}, 100%, 60%, ${0.25 * decay})`;
      ctx.stroke();

      ctx.lineWidth = 3;
      ctx.strokeStyle = `hsla(${vib.hue}, 100%, 85%, ${decay})`;
      ctx.stroke();
    }

    ctx.restore();
  }

  function draw(ctx, web) {
    if (trails.length === 0 && sparkles.length === 0) return;

    ctx.save();
    // 'lighter' adds overlapping glow channels toward white without affecting earlier/later draw calls.
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (const trail of trails) {
      const str = trail.a ? trail : web?.visible ? web.strings[trail.string] : null;
      if (!str) continue;

      const widthScale = 0.75 + 0.5 * trail.velocity;
      const alphaScale = 0.65 + 0.35 * trail.velocity;
      const { a, b } = str;

      // Outer neon halo
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = 14 * widthScale;
      ctx.strokeStyle = `hsla(${trail.hue}, 100%, 60%, ${0.22 * trail.life * alphaScale})`;
      ctx.stroke();

      // Bright inner core
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineWidth = 3 * widthScale;
      ctx.strokeStyle = `hsla(${trail.hue}, 100%, 85%, ${trail.life * alphaScale})`;
      ctx.stroke();
    }

    for (const s of sparkles) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${s.hue}, 100%, 75%, ${s.life})`;
      ctx.fill();
    }

    ctx.restore();
  }

  return {
    spawn,
    spawnPoints,
    spawnVibration,
    update,
    draw,
    drawVibrations,
    drawSparkles,
    get vibratingIds() {
      return activeVibrationIds;
    },
  };
}
