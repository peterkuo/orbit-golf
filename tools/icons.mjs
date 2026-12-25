// Original Orbit Golf artwork generated procedurally with 4x supersampling.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

// Quadratic Bezier distance estimation for smooth orbital arc
function bezierDist(px, py, p0, p1, p2) {
  let minD = 1e9;
  let bestT = 0;
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const it = 1 - t;
    const bx = it * it * p0[0] + 2 * it * t * p1[0] + t * t * p2[0];
    const by = it * it * p0[1] + 2 * it * t * p1[1] + t * t * p2[1];
    const d = Math.hypot(px - bx, py - by);
    if (d < minD) {
      minD = d;
      bestT = t;
    }
  }
  return { d: minD, t: bestT };
}

function sample(u, v) {
  // Deep cosmic gradient backdrop
  const distCenter = Math.hypot(u - 0.56, v - 0.36);
  let r = mix(17, 10, distCenter * 1.15);
  let g = mix(25, 14, distCenter * 1.15);
  let b = mix(42, 24, distCenter * 1.15);

  // Subtle gravity contour ring around planet
  const px = 0.45, py = 0.55, pr = 0.165;
  const pd = Math.hypot(u - px, v - py);
  const ring1 = Math.abs(pd - 0.27);
  if (ring1 < 0.008) {
    const a = (1 - ring1 / 0.008) * 0.22;
    r = mix(r, 170, a); g = mix(g, 198, a); b = mix(b, 224, a);
  }
  const ring2 = Math.abs(pd - 0.36);
  if (ring2 < 0.006) {
    const a = (1 - ring2 / 0.006) * 0.11;
    r = mix(r, 170, a); g = mix(g, 198, a); b = mix(b, 224, a);
  }

  // Sweeping orbital slingshot arc from tee (0.20, 0.78) around planet to wormhole (0.76, 0.25)
  const arc = bezierDist(u, v, [0.22, 0.77], [0.06, 0.22], [0.74, 0.26]);
  if (arc.d < 0.022) {
    const alpha = Math.pow(1 - arc.d / 0.022, 1.8) * (0.25 + 0.55 * arc.t);
    r = mix(r, 232, alpha);
    g = mix(g, 226, alpha);
    b = mix(b, 210, alpha);
  }

  // Subtle stars (deterministic positions)
  const stars = [
    [0.16, 0.18, 0.012], [0.84, 0.60, 0.010], [0.70, 0.80, 0.011],
    [0.24, 0.42, 0.008], [0.86, 0.16, 0.009], [0.54, 0.14, 0.008]
  ];
  for (const [sx, sy, sr] of stars) {
    const sd = Math.hypot(u - sx, v - sy);
    if (sd < sr * 2.2) {
      const a = Math.exp(-(sd * sd) / (sr * sr * 0.8)) * 0.65;
      r = mix(r, 236, a); g = mix(g, 232, a); b = mix(b, 220, a);
    }
  }

  // Wormhole goal (upper right)
  const gx = 0.74, gy = 0.26;
  const gd = Math.hypot(u - gx, v - gy);
  if (gd < 0.15) {
    const glow = Math.exp(-(gd * gd) / (0.068 * 0.068)) * 0.45;
    r = mix(r, 231, glow); g = mix(g, 200, glow); b = mix(b, 126, glow);
  }
  const gRing = Math.abs(gd - 0.078);
  if (gRing < 0.015) {
    const a = 1 - gRing / 0.015;
    r = mix(r, 238, a * 0.92); g = mix(g, 206, a * 0.92); b = mix(b, 130, a * 0.92);
  }
  if (gd < 0.056) {
    const core = clamp((0.056 - gd) / 0.056, 0, 1);
    r = mix(10, 245, core * 0.9);
    g = mix(14, 218, core * 0.7);
    b = mix(24, 155, core * 0.55);
  }

  // Main planet with directional shading lit toward wormhole
  if (pd < pr) {
    const nx = (u - px) / pr;
    const ny = (v - py) / pr;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const lx = 0.58, ly = -0.58, lz = 0.57;
    const lambert = clamp(nx * lx + ny * ly + nz * lz, 0, 1);
    const rim = Math.pow(1 - nz, 2.6);
    r = mix(36, 178, lambert) + rim * 28;
    g = mix(54, 198, lambert) + rim * 36;
    b = mix(74, 218, lambert) + rim * 48;
  } else if (pd < pr + 0.04) {
    const atmo = Math.exp(-((pd - pr) / 0.022)) * 0.34;
    r = mix(r, 122, atmo); g = mix(g, 168, atmo); b = mix(b, 212, atmo);
  }

  // Crisp pearl golf probe ball on lower left
  const bx = 0.22, by = 0.77, br = 0.052;
  const bd = Math.hypot(u - bx, v - by);
  if (bd < br + 0.04) {
    const glow = Math.exp(-((bd - br) * (bd - br)) / 0.0007) * 0.3;
    r = mix(r, 244, glow); g = mix(g, 240, glow); b = mix(b, 232, glow);
  }
  if (bd < br) {
    const nx = (u - bx) / br;
    const ny = (v - by) / br;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const lit = clamp(nx * 0.4 + ny * -0.45 + nz * 0.8, 0, 1);
    r = mix(175, 250, lit);
    g = mix(172, 248, lit);
    b = mix(166, 242, lit);
  }

  return [clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(b), 0, 255)];
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const data = Buffer.alloc((n * 3 + 1) * n);
  const ss = n >= 512 ? 2 : 3;
  for (let y = 0; y < n; y++) {
    const rowOff = y * (n * 3 + 1);
    data[rowOff] = 0;
    for (let x = 0; x < n; x++) {
      let rr = 0, gg = 0, bb = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / n;
          const v = (y + (sy + 0.5) / ss) / n;
          const [cr, cg, cb] = sample(u, v);
          rr += cr; gg += cg; bb += cb;
        }
      }
      const inv = 1 / (ss * ss);
      const off = rowOff + 1 + x * 3;
      data[off] = Math.round(rr * inv);
      data[off + 1] = Math.round(gg * inv);
      data[off + 2] = Math.round(bb * inv);
    }
  }
  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(n), u32(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync('icons/app-' + n + '.png', png);
}
console.log('Generated Orbit Golf icons (180, 192, 512).');
