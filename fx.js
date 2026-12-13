import { CONFIG } from './config.js';

const GRAVITY_PX_S2 = 120;
const MIN_SPARKLES = 12;
const MAX_SPARKLES_SPAWN = 18;

/**
 * Manages additive neon string trails and gravity-driven sparkles on fxCanvas.
 */
export function createFx(hues = CONFIG.fxHues) {
  const trails = [];
  const sparkles = [];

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
      const dir = Math.random() < 0.5 ? 1 : -1;
      const speed = 40 + Math.random() * 100;
      sparkles.push({
        x: a.x + dx * t,
        y: a.y + dy * t,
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

  function spawn(stringIndex, web, velocity = 1, hueOverride = null) {
    const str = web?.visible ? web.strings?.[stringIndex] : null;
    if (!str) return;
    const hue = hueOverride ?? hues[stringIndex] ?? 180;
    spawnPoints(str.a, str.b, velocity, hue, stringIndex);
  }

  function update(dtSeconds) {
    if (dtSeconds <= 0) return;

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

  return { spawn, spawnPoints, update, draw };
}
