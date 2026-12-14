import { CONFIG } from './config.js';

const VIB_SPARKLES_SPEED_FALLBACK = 600;
const WAVE_POINTS = 56;
const DECAY_TAU_S = 0.55;
const DECAY_CUTOFF = 0.012;
const MAX_VIB_SECONDS = 2.6;
const LIME_HUE = 72;
const MAX_FLASHES = 12;
const FLASH_LIFE_S = 0.22;

// Shared 128x128 radial flash sprite created once at startup.
let flashSprite = null;
function getFlashSprite() {
  if (flashSprite) return flashSprite;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const gctx = c.getContext('2d');
  const grad = gctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.12, 'rgba(250, 255, 220, 0.95)');
  grad.addColorStop(0.4, 'rgba(214, 240, 74, 0.35)');
  grad.addColorStop(1, 'rgba(214, 240, 74, 0)');
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 128, 128);
  flashSprite = c;
  return flashSprite;
}

/**
 * Manages additive neon trails, standing-wave vibrations, radial flashes,
 * and a zero-allocation 800-slot Float32Array ring-buffer spark pool.
 */
export function createFx(hues = CONFIG.fxHues) {
  const trails = [];
  const flashes = [];
  const vibrations = [];
  const activeByString = new Map();
  const stringLookup = new Map();

  // Reusable point buffers for 56-sample vibrating string geometry (zero per-frame allocation).
  const waveX = new Float32Array(WAVE_POINTS);
  const waveY = new Float32Array(WAVE_POINTS);

  // Fixed-size ring-buffer spark pool in typed arrays so nothing is allocated per frame.
  const poolSize = CONFIG.sparks.poolSize;
  const sx = new Float32Array(poolSize);
  const sy = new Float32Array(poolSize);
  const svx = new Float32Array(poolSize);
  const svy = new Float32Array(poolSize);
  const slife = new Float32Array(poolSize);
  const sage = new Float32Array(poolSize);
  const ssize = new Float32Array(poolSize);
  const shue = new Float32Array(poolSize);
  let head = 0;
  let liveSparks = 0;

  function addFlash(x, y, nowMs, scale = 1) {
    flashes.push({ x, y, t0: nowMs, scale });
    if (flashes.length > MAX_FLASHES) {
      flashes.shift();
    }
  }

  function emitSparks(x, y, nx, ny, speed, hue) {
    const sp = CONFIG.sparks;
    const s = Math.min(Math.max(0, speed), sp.maxSpeedNorm) / sp.maxSpeedNorm;
    const count = Math.round(sp.baseCount + sp.speedCount * s);

    for (let i = 0; i < count; i += 1) {
      const side = Math.random() < 0.5 ? 1 : -1;
      const angle = (Math.random() * 2 - 1) * sp.angleSpread;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const dx = (nx * ca - ny * sa) * side;
      const dy = (nx * sa + ny * ca) * side;
      const v = sp.baseVel + Math.random() * Math.random() * sp.burstVel * (0.5 + s);

      if (sage[head] >= slife[head]) {
        liveSparks += 1;
      }
      sx[head] = x;
      sy[head] = y;
      svx[head] = dx * v;
      svy[head] = dy * v - sp.liftVy;
      slife[head] = sp.minLife + Math.random() * sp.lifeRange;
      sage[head] = 0;
      ssize[head] = sp.minSize + Math.random() * sp.sizeRange;
      shue[head] = hue + (Math.random() * 2 - 1) * sp.hueJitter;
      head = (head + 1) % poolSize;
    }
  }

  function updateSparks(dtSeconds) {
    const sp = CONFIG.sparks;
    const dt = Math.min(Math.max(0, dtSeconds), sp.maxDt);
    if (dt <= 0) return;

    const drag = Math.exp(-sp.drag * dt);
    let live = 0;

    for (let i = 0; i < poolSize; i += 1) {
      const life = slife[i];
      if (sage[i] >= life) continue;

      const nextAge = sage[i] + dt;
      sage[i] = nextAge;
      if (nextAge >= life) continue;

      svx[i] *= drag;
      svy[i] = svy[i] * drag + sp.gravity * dt;
      sx[i] += svx[i] * dt;
      sy[i] += svy[i] * dt;
      live += 1;
    }

    liveSparks = live;
  }

  function spawnPoints(a, b, velocity = 1, hue = 280, stringIndex = null, nowMs = performance.now()) {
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
    const nx = -dy / len;
    const ny = dx / len;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    emitSparks(mx, my, nx, ny, v * VIB_SPARKLES_SPEED_FALLBACK, hue);
    addFlash(mx, my, nowMs);
  }

  function spawn(stringIndex, web, velocity = 1, hueOverride = null) {
    const str = web?.visible ? web.strings?.[stringIndex] : null;
    if (!str) return;
    const hue = hueOverride ?? hues[stringIndex] ?? 180;
    spawnPoints(str.a, str.b, velocity, hue, stringIndex);
  }

  function spawnVibration(str, crossingPoint, speedPxPerSec, nowMs) {
    if (!str) return;

    const dx = str.b.x - str.a.x;
    const dy = str.b.y - str.a.y;
    const len = Math.hypot(dx, dy) || 1;
    const pt = crossingPoint ?? { x: (str.a.x + str.b.x) * 0.5, y: (str.a.y + str.b.y) * 0.5 };

    // Normalized crossing position along the string (clamped to avoid dead nodes at the ends).
    const rawU = ((pt.x - str.a.x) * dx + (pt.y - str.a.y) * dy) / (len * len);
    const p = Math.max(0.08, Math.min(0.92, rawU));

    const midi = str.midi ?? 64;
    const specHue = 20 + (midi - 40) * 7;
    const hue = CONFIG.glowMode === 'lime' ? LIME_HUE : specHue;

    vibrations.push({
      stringId: str.id,
      t0: nowMs,
      speed: speedPxPerSec,
      p,
      hue,
      specHue,
    });
    if (vibrations.length > CONFIG.maxTrails) {
      vibrations.splice(0, vibrations.length - CONFIG.maxTrails);
    }

    const nx = -dy / len;
    const ny = dx / len;
    emitSparks(pt.x, pt.y, nx, ny, speedPxPerSec, hue);
    addFlash(pt.x, pt.y, nowMs);
  }

  function update(dtSeconds, strings = null, nowMs = performance.now()) {
    if (dtSeconds > 0) {
      for (let i = trails.length - 1; i >= 0; i -= 1) {
        trails[i].life -= dtSeconds;
        if (trails[i].life <= 0) trails.splice(i, 1);
      }
      updateSparks(dtSeconds);
    }

    for (let i = flashes.length - 1; i >= 0; i -= 1) {
      if ((nowMs - flashes[i].t0) / 1000 >= FLASH_LIFE_S) {
        flashes.splice(i, 1);
      }
    }

    if (strings !== null) {
      stringLookup.clear();
      for (const str of strings) {
        stringLookup.set(str.id, str);
      }
      activeByString.clear();
      for (let i = vibrations.length - 1; i >= 0; i -= 1) {
        const vib = vibrations[i];
        const t = Math.max(0, (nowMs - vib.t0) / 1000);
        const decay = Math.exp(-t / DECAY_TAU_S);
        if (t >= MAX_VIB_SECONDS || decay <= DECAY_CUTOFF || !stringLookup.has(vib.stringId)) {
          vibrations.splice(i, 1);
        } else {
          const hue = CONFIG.glowMode === 'lime' ? LIME_HUE : vib.specHue;
          vib.hue = hue;
          activeByString.set(vib.stringId, { hue, decay });
        }
      }
    }
  }

  function drawFlashes(ctx, nowMs = performance.now()) {
    if (!CONFIG.bloom || flashes.length === 0) return;
    const sprite = getFlashSprite();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const f of flashes) {
      const t = (nowMs - f.t0) / 1000;
      if (t < 0 || t >= FLASH_LIFE_S) continue;
      const k = t / FLASH_LIFE_S;
      const radius = (26 + 70 * Math.sqrt(k)) * (f.scale ?? 1);
      ctx.globalAlpha = (1 - k) * (1 - k);
      ctx.drawImage(sprite, f.x - radius, f.y - radius, radius * 2, radius * 2);
    }
    ctx.restore();
  }

  function drawSparks(ctx) {
    if (liveSparks === 0) return;

    const sp = CONFIG.sparks;
    ctx.save();

    if (!CONFIG.bloom) {
      for (let i = 0; i < poolSize; i += 1) {
        const life = slife[i];
        if (sage[i] >= life) continue;
        const t = sage[i] / life;
        let light = t < 0.25 ? 92 - 120 * t : 62 - 30 * (t - 0.25);
        if (light < 52) light = 52;
        ctx.fillStyle = `hsl(${shue[i]} 100% ${light}%)`;
        ctx.globalAlpha = Math.pow(1 - t, 1.05);
        ctx.fillRect(sx[i] - 1, sy[i] - 1, 2, 2);
      }
      ctx.restore();
      return;
    }

    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < poolSize; i += 1) {
      const life = slife[i];
      if (sage[i] >= life) continue;

      const t = sage[i] / life;
      const vx = svx[i];
      const vy = svy[i];
      const speedNow = Math.hypot(vx, vy);
      const ux = speedNow > 1e-4 ? vx / speedNow : 0;
      const uy = speedNow > 1e-4 ? vy / speedNow : 0;
      const tailLen = Math.max(sp.minTailPx, speedNow * sp.tailSeconds);

      let light = t < 0.25 ? 92 - 120 * t : 62 - 30 * (t - 0.25);
      if (light < 52) light = 52;

      ctx.strokeStyle = `hsl(${shue[i]} 100% ${light}%)`;
      ctx.lineWidth = ssize[i];
      ctx.globalAlpha = Math.pow(1 - t, 1.05) * (0.72 + 0.28 * Math.random());
      ctx.beginPath();
      ctx.moveTo(sx[i], sy[i]);
      ctx.lineTo(sx[i] - ux * tailLen, sy[i] - uy * tailLen);
      ctx.stroke();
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
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (CONFIG.bloom) {
      ctx.globalCompositeOperation = 'lighter';
    }

    for (const vib of vibrations) {
      const str = stringLookup.get(vib.stringId);
      if (!str) continue;

      const t = Math.max(0, (nowMs - vib.t0) / 1000);
      const decay = Math.exp(-t / DECAY_TAU_S);
      if (t >= MAX_VIB_SECONDS || decay <= DECAY_CUTOFF) continue;

      const dx = str.b.x - str.a.x;
      const dy = str.b.y - str.a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;

      const nx = -dy / len;
      const ny = dx / len;
      const amp = Math.max(0.22, Math.min(1, vib.speed / 1100));
      const A = 26 * amp * 2.1;
      const fv = Math.max(4, Math.min(12, 5 * ((str.freq ?? 220) / 220)));
      const hue = CONFIG.glowMode === 'lime' ? LIME_HUE : vib.specHue;

      // Precompute time-dependent harmonic terms outside the 56-point spatial loop.
      const m1 = (Math.sin(Math.PI * vib.p) / 1) * Math.cos(2 * Math.PI * fv * t) * Math.exp(-t * 2.9);
      const m2 = (Math.sin(2 * Math.PI * vib.p) / 4) * Math.cos(4 * Math.PI * fv * t) * Math.exp(-t * 4.0);
      const m3 = (Math.sin(3 * Math.PI * vib.p) / 9) * Math.cos(6 * Math.PI * fv * t) * Math.exp(-t * 5.1);

      for (let i = 0; i < WAVE_POINTS; i += 1) {
        const u = i / (WAVE_POINTS - 1);
        const offset =
          A *
          (Math.sin(Math.PI * u) * m1 +
            Math.sin(2 * Math.PI * u) * m2 +
            Math.sin(3 * Math.PI * u) * m3);
        waveX[i] = str.a.x + dx * u + nx * offset;
        waveY[i] = str.a.y + dy * u + ny * offset;
      }

      ctx.beginPath();
      ctx.moveTo(waveX[0], waveY[0]);
      for (let i = 1; i < WAVE_POINTS; i += 1) {
        ctx.lineTo(waveX[i], waveY[i]);
      }

      if (!CONFIG.bloom) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = `hsl(${hue} 90% 60%)`;
        ctx.stroke();
        continue;
      }

      const k = Math.min(1, decay * 2);
      ctx.lineWidth = 20;
      ctx.strokeStyle = `hsl(${hue} 100% 55% / ${0.07 * k})`;
      ctx.stroke();

      ctx.lineWidth = 9;
      ctx.strokeStyle = `hsl(${hue} 100% 58% / ${0.2 * k})`;
      ctx.stroke();

      ctx.lineWidth = 3.2;
      ctx.strokeStyle = `hsl(${hue} 100% 66% / ${0.75 * k})`;
      ctx.stroke();

      ctx.lineWidth = 1.3;
      ctx.strokeStyle = `hsl(0 0% 100% / ${0.95 * Math.min(1, decay * 1.6)})`;
      ctx.stroke();
    }

    ctx.restore();
  }

  function draw(ctx, web, nowMs = performance.now()) {
    if (trails.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';

      for (const trail of trails) {
        const str = trail.a ? trail : web?.visible ? web.strings[trail.string] : null;
        if (!str) continue;

        const widthScale = 0.75 + 0.5 * trail.velocity;
        const alphaScale = 0.65 + 0.35 * trail.velocity;
        const { a, b } = str;

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineWidth = 14 * widthScale;
        ctx.strokeStyle = `hsla(${trail.hue}, 100%, 60%, ${0.22 * trail.life * alphaScale})`;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineWidth = 3 * widthScale;
        ctx.strokeStyle = `hsla(${trail.hue}, 100%, 85%, ${trail.life * alphaScale})`;
        ctx.stroke();
      }
      ctx.restore();
    }

    drawFlashes(ctx, nowMs);
    drawSparks(ctx);
  }

  return {
    spawn,
    spawnPoints,
    spawnVibration,
    emitSparks,
    addFlash,
    update,
    updateSparks,
    draw,
    drawVibrations,
    drawFlashes,
    drawSparks,
    get activeVibrations() {
      return activeByString;
    },
    get liveSparks() {
      return liveSparks;
    },
    get hasActive() {
      return trails.length > 0 || liveSparks > 0 || vibrations.length > 0 || flashes.length > 0;
    },
  };
}
