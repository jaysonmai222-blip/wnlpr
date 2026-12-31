// White ornamental grass in fine ink outline: arching blades in clumps, with a few susuki plumes.

import { seeded } from './leaf.js';

const FILL = '#fbf8f1';
const INK = '#16130f';

// Clumps placed by hand: x (fraction of width), height (0..1 of the tallest), spread, blades, plumes.
const WIDE = [
  [-0.01, 0.86, 0.05, 15, 1], [0.055, 1, 0.045, 17, 3], [0.125, 0.62, 0.04, 12, 0],
  [0.19, 0.74, 0.035, 12, 1], [0.262, 0.42, 0.04, 10, 0], [0.335, 0.3, 0.04, 8, 0],
  [0.405, 0.46, 0.035, 10, 0], [0.47, 0.34, 0.04, 8, 0], [0.545, 0.27, 0.045, 8, 0],
  [0.615, 0.5, 0.035, 11, 1], [0.675, 0.38, 0.035, 9, 0], [0.74, 0.7, 0.035, 13, 1],
  [0.795, 0.84, 0.035, 15, 0], [0.85, 0.76, 0.035, 14, 1], [0.91, 1, 0.04, 16, 3], [0.985, 0.8, 0.045, 14, 1],
];
const NARROW = [
  [0, 0.84, 0.09, 13, 1], [0.13, 1, 0.08, 13, 2], [0.29, 0.52, 0.08, 9, 0], [0.43, 0.36, 0.08, 7, 0],
  [0.57, 0.48, 0.08, 9, 0], [0.7, 0.72, 0.07, 11, 1], [0.84, 0.86, 0.07, 14, 0], [0.98, 1, 0.08, 14, 2],
];

export function createGrass(layout) {
  const { w, h, narrow, unit, grassTop } = layout;
  const rand = seeded(2207);
  const between = (a, b) => a + rand() * (b - a);
  const tallest = h - grassTop;
  const blades = [];

  for (const [cx, rise, spread, count, plumes] of narrow ? NARROW : WIDE) {
    for (let i = 0; i < count; i++) {
      // Blades fan out from the heart of the clump: outer ones shorter and lower.
      const off = (rand() + rand() - 1) * 1.15;
      const layer = i < count * 0.35 ? 0 : i < count * 0.72 ? 1 : 2;
      const height = tallest * rise * [1, 0.86, 0.62][layer] * (1 - Math.abs(off) * 0.3) * between(0.68, 1);
      const lean = (off * between(0.5, 1.25) + between(-0.3, 0.1)) * (1.55 - rise * 0.6);
      blades.push({
        x: (cx + (off * 0.75 + between(-0.35, 0.35)) * spread) * w,
        y: h + unit * between(0.004, 0.02),
        height: height + unit * 0.012,
        stiffness: between(0.25, 0.7) + (1 - rise) * 0.25,
        phase: cx * 9 + rand() * 1.4,
        layer,
        lean,
        // How far the tip falls back down after the top of the arch.
        droop: Math.min(0.6, Math.abs(lean) * between(0.3, 0.75)),
        half: unit * between(0.0018, 0.0038) * (0.75 + rise * 0.35) * (layer === 2 ? 1.12 : 1),
        line: Math.max(0.6, unit * 0.0009) * between(0.8, 1.25),
        heavy: rand() < 0.5 ? -1 : 1,
        strands: null,
      });
    }
    for (let i = 0; i < plumes; i++) {
      const side = rand() < 0.7 ? -1 : 1;
      blades.push({
        x: (cx + between(-0.5, 0.5) * spread) * w,
        y: h + unit * 0.01,
        height: tallest * rise * between(0.74, 0.9),
        stiffness: between(0.1, 0.3),
        phase: cx * 9 + rand(),
        layer: i % 2,
        lean: side * between(0.16, 0.42),
        droop: between(0, 0.05),
        half: unit * 0.0011,
        line: Math.max(0.55, unit * 0.0008),
        heavy: side,
        strands: makeStrands(rand, side),
      });
    }
  }
  blades.sort((a, b) => a.layer - b.layer || b.height - a.height);
  return { blades, drawBlade };
}

function makeStrands(rand, side) {
  const n = 9;
  return Array.from({ length: n }, (_, i) => ({
    at: 0.62 + 0.38 * (i / (n - 1)),
    // Most strands fall to the lee side, a few to the other.
    side: rand() < 0.74 ? side : -side,
    length: 0.2 + rand() * 0.12,
    splay: 0.22 + rand() * 0.42,
  }));
}

/** Draws one blade or plume. bend is sideways tip travel as a fraction of height. */
export function drawBlade(ctx, b, bend) {
  const H = b.height;
  const travel = b.lean + bend;
  // Bending spends height, so a blade keeps its length instead of stretching.
  const sink = Math.min(0.5, travel * travel * 0.3);
  const top = H * (1 - sink * 0.6);
  const x1 = b.x + b.lean * H * 0.06;
  const y1 = b.y - top * 0.5;
  const x2 = b.x + travel * H * 0.5;
  const y2 = b.y - top * 1.12;
  const x3 = b.x + travel * H;
  const y3 = b.y - top * (1 - b.droop);

  ctx.fillStyle = INK;
  if (b.strands) return drawPlume(ctx, b, x1, y1, x2, y2, x3, y3, bend);

  // An ink blade with a paper-white one laid inside it, a little off centre: the
  // outline that shows between them swells and thins the way a brushed line does.
  const { half, line } = b;
  // Offset across the blade's upper direction.
  const len = Math.hypot(x3 - x2, y3 - y2) || 1;
  const nx = -(y3 - y2) / len;
  const ny = (x3 - x2) / len;
  const o = half + line;
  ctx.beginPath();
  ctx.moveTo(b.x - o * 0.45, b.y);
  ctx.bezierCurveTo(x1 - o * 1.25, y1, x2 + nx * o, y2 + ny * o, x3, y3);
  ctx.bezierCurveTo(x2 - nx * o, y2 - ny * o, x1 + o * 1.25, y1, b.x + o * 0.45, b.y);
  ctx.fill();

  const shift = b.heavy * line * 0.28;
  const tx = x3 - (x3 - x2) * 0.05;
  const ty = y3 - (y3 - y2) * 0.05;
  const i = half;
  ctx.fillStyle = FILL;
  ctx.beginPath();
  ctx.moveTo(b.x - i * 0.45 + shift, b.y);
  ctx.bezierCurveTo(x1 - i * 1.25 + shift, y1, x2 + nx * i + shift, y2 + ny * i, tx, ty);
  ctx.bezierCurveTo(x2 - nx * i + shift, y2 - ny * i, x1 + i * 1.25 + shift, y1, b.x + i * 0.45 + shift, b.y);
  ctx.fill();
}

function drawPlume(ctx, b, x1, y1, x2, y2, x3, y3, bend) {
  ctx.strokeStyle = INK;
  ctx.lineWidth = b.line * 1.25;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3);
  ctx.stroke();

  ctx.fillStyle = FILL;
  ctx.lineWidth = b.line * 0.72;
  ctx.beginPath();
  for (const s of b.strands) {
    const t = s.at;
    const u = 1 - t;
    const px = u * u * u * b.x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
    const py = u * u * u * b.y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
    const L = b.height * s.length;
    // Strands leave upward along the stem, then arch over and hang.
    const ex = px + L * (s.side * s.splay + bend * 0.9);
    const ey = py - L * (0.95 - s.splay * 1.35);
    const mx = px + L * (s.side * s.splay * 0.3 + bend * 0.3);
    const my = py - L * 0.78;
    const f = L * 0.09;
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(mx - f, my - f, ex, ey);
    ctx.quadraticCurveTo(mx + f, my + f, px, py);
  }
  ctx.fill();
  ctx.stroke();
}
