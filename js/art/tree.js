// The ink tree. Trunk and limbs are planned by hand; only side branches and twigs are left to chance.

import { createLeafSprites, seeded } from './leaf.js';

const INK = '22, 19, 15';

// Each limb is a run of [x, y, width]: x and y as fractions of the page, width as a
// fraction of layout.unit. wash < 1 paints it paler, as a limb further back.
// shoots: how many side branches it carries. knots: [distance along 0..1, across -1..1, size].
const WIDE = [
  {
    wash: 0.3, shoots: 5,
    points: [[0.815, 0.5, 0.03], [0.872, 0.41, 0.024], [0.868, 0.31, 0.019], [0.912, 0.225, 0.014], [0.905, 0.15, 0.009], [0.95, 0.07, 0.004]],
  },
  {
    wash: 0.26, shoots: 6,
    points: [[0.77, 0.25, 0.022], [0.69, 0.205, 0.018], [0.635, 0.18, 0.014], [0.56, 0.195, 0.011], [0.5, 0.165, 0.008], [0.42, 0.185, 0.005], [0.36, 0.165, 0.002]],
  },
  {
    shoots: 6,
    points: [[0.835, 0.67, 0.042], [0.868, 0.6, 0.03], [0.912, 0.565, 0.025], [0.93, 0.48, 0.021], [0.968, 0.44, 0.016], [0.978, 0.36, 0.011], [1.03, 0.31, 0.006]],
  },
  {
    shoots: 6,
    points: [[0.797, 0.33, 0.04], [0.838, 0.235, 0.027], [0.825, 0.15, 0.022], [0.868, 0.085, 0.016], [0.88, -0.03, 0.01]],
  },
  {
    shoots: 5,
    points: [[0.6, 0.128, 0.026], [0.553, 0.066, 0.017], [0.51, 0.05, 0.013], [0.475, -0.03, 0.008]],
  },
  {
    shoots: 5,
    points: [[0.29, 0.09, 0.016], [0.238, 0.14, 0.012], [0.212, 0.215, 0.0095], [0.178, 0.25, 0.007], [0.168, 0.335, 0.0045], [0.138, 0.385, 0.0015]],
  },
  {
    trunk: true, shoots: 15, from: 0.5,
    knots: [[0.19, 0.25, 1], [0.335, -0.35, 0.75], [0.47, 0.2, 0.55]],
    points: [
      [0.834, 0.99, 0.15], [0.828, 0.92, 0.122], [0.812, 0.81, 0.094], [0.838, 0.7, 0.088], [0.842, 0.62, 0.074], [0.808, 0.52, 0.071],
      [0.792, 0.43, 0.058], [0.803, 0.345, 0.062], [0.778, 0.255, 0.048], [0.727, 0.19, 0.043], [0.672, 0.105, 0.036],
      [0.608, 0.132, 0.034], [0.548, 0.112, 0.026], [0.492, 0.06, 0.024], [0.415, 0.098, 0.021], [0.36, 0.068, 0.017],
      [0.285, 0.092, 0.015], [0.222, 0.062, 0.011], [0.15, 0.112, 0.009], [0.1, 0.095, 0.006], [0.045, 0.165, 0.002],
    ],
  },
];

const NARROW = [
  {
    wash: 0.27, shoots: 5,
    points: [[0.92, 0.23, 0.024], [0.78, 0.185, 0.019], [0.66, 0.2, 0.014], [0.52, 0.165, 0.01], [0.38, 0.19, 0.006], [0.24, 0.17, 0.002]],
  },
  {
    shoots: 0,
    points: [[0.94, 0.6, 0.03], [0.965, 0.535, 0.022], [1.04, 0.5, 0.015]],
  },
  {
    shoots: 4,
    points: [[0.93, 0.25, 0.036], [0.985, 0.17, 0.026], [0.95, 0.09, 0.02], [0.99, 0.03, 0.014], [0.96, -0.03, 0.01]],
  },
  {
    shoots: 5,
    points: [[0.62, 0.118, 0.022], [0.53, 0.06, 0.016], [0.45, 0.05, 0.012], [0.37, -0.02, 0.008]],
  },
  {
    shoots: 3,
    points: [[0.245, 0.083, 0.014], [0.135, 0.135, 0.01], [0.1, 0.19, 0.007], [0.045, 0.22, 0.0045], [0.035, 0.29, 0.0015]],
  },
  {
    trunk: true, shoots: 9, from: 0.52,
    knots: [[0.21, 0.25, 0.9], [0.36, -0.3, 0.65]],
    points: [
      [0.885, 0.99, 0.15], [0.865, 0.925, 0.115], [0.815, 0.835, 0.086], [0.832, 0.75, 0.08], [0.9, 0.665, 0.068], [0.958, 0.585, 0.062],
      [0.942, 0.49, 0.052], [0.968, 0.4, 0.054], [0.935, 0.31, 0.046], [0.945, 0.235, 0.044], [0.86, 0.165, 0.037], [0.76, 0.095, 0.032],
      [0.63, 0.12, 0.028], [0.51, 0.1, 0.022], [0.41, 0.055, 0.02], [0.285, 0.092, 0.015], [0.18, 0.07, 0.011], [0.08, 0.115, 0.008], [-0.04, 0.1, 0.004],
    ],
  },
];

export function paintTree(layout) {
  const { w, h, dpr } = layout;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const rand = seeded(layout.narrow ? 3 : 1); // chosen by eye
  const noise = makeNoise(seeded(59));
  const brush = { ctx, noise, rand, layout };
  const twigs = [];
  const heavy = [];
  const distant = document.createElement('canvas');

  for (const [i, limb] of (layout.narrow ? NARROW : WIDE).entries()) {
    const path = traceLimb(limb, layout, noise, i * 31.7);
    if (!limb.wash) heavy.push(...path.filter((p, k) => k % 3 === 0 && p.width > layout.unit * 0.014));
    const grown = growShoots(path, limb, layout, rand, twigs);
    // A distant limb is painted whole on its own sheet, then laid down once as pale wash,
    // so its strokes do not darken where they cross.
    let target = brush;
    if (limb.wash) {
      distant.width = canvas.width;
      distant.height = canvas.height;
      const sheet = distant.getContext('2d');
      sheet.scale(dpr, dpr);
      sheet.lineCap = sheet.lineJoin = 'round';
      target = { ...brush, ctx: sheet };
    }
    // Twigs go under their limb so every joint is covered by the heavier stroke.
    for (const twig of grown) paintTwig(target, twig);
    clearBehind(target, path);
    paintLimb(target, path, limb, i * 17.3);
    if (limb.wash) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = limb.wash;
      ctx.drawImage(distant, 0, 0);
      ctx.restore();
    } else {
      paintMoss(brush, path, limb);
    }
  }
  const anchors = hangLeaves(brush, twigs, heavy);
  return { canvas, anchors };
}

// ---- Noise -----------------------------------------------------------------

function makeNoise(rand) {
  const table = Float32Array.from({ length: 4096 }, rand);
  const at = (x, y) => table[(x * 73 + y * 1259) & 4095];
  /** Smooth 2D value noise, 0..1. */
  return (x, y = 0) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let u = x - xi;
    let v = y - yi;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    const a = at(xi, yi) * (1 - u) + at(xi + 1, yi) * u;
    const b = at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u;
    return a * (1 - v) + b * v;
  };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---- Limbs -----------------------------------------------------------------

/** Turns planned points into closely spaced samples with a normal and two uneven half-widths. */
function traceLimb(limb, { w, h, unit }, noise, seed) {
  const pts = limb.points.map(([x, y, t]) => [x * w, y * h, t * unit]);
  const out = [];
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const span = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.ceil(span / 3);
    for (let k = 0; k < n; k++) {
      const t = k / n;
      // Low tension keeps the elbows: limbs turn at the joint and run nearly straight between.
      const x = hermite(p0[0], p1[0], p2[0], p3[0], t);
      const y = hermite(p0[1], p1[1], p2[1], p3[1], t);
      out.push({ x, y, width: p1[2] + (p2[2] - p1[2]) * t * t * (3 - 2 * t) });
    }
  }
  for (let i = 0; i < out.length; i++) {
    const a = out[Math.max(0, i - 2)];
    const b = out[Math.min(out.length - 1, i + 2)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const p = out[i];
    p.nx = -(b.y - a.y) / len;
    p.ny = (b.x - a.x) / len;
    if (i) s += Math.hypot(p.x - out[i - 1].x, p.y - out[i - 1].y);
    p.s = s;
    // Each side swells on its own, with slow lumps and a fine tooth.
    const f = s / unit;
    const side = (o) =>
      p.width * 0.5 * (0.66 + 0.72 * noise(f * (limb.trunk ? 11 : 16) + seed, o)) +
      p.width * 0.13 * (noise(f * 60 + seed, o + 9) - 0.5);
    // Side limbs open out from a narrow root tucked inside the wood they grow from.
    const root = limb.trunk ? 1 : clamp(0.3 + s / (limb.points[0][2] * unit * 1.3), 0, 1);
    p.left = side(3.5) * root;
    p.right = side(40.5) * root;
  }
  out.total = s;
  return out;
}

function hermite(a, b, c, d, t) {
  const tension = 0.32;
  const m1 = (c - a) * tension;
  const m2 = (d - b) * tension;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * b + (t3 - 2 * t2 + t) * m1 + (3 * t2 - 2 * t3) * c + (t3 - t2) * m2;
}

/** Lifts whatever lies behind a limb, so its dry streaks show paper and not the limb beneath. */
function clearBehind({ ctx, layout }, path) {
  const inset = 0.8;
  const thick = path.filter((p) => p.left + p.right > layout.unit * 0.008);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  for (const p of thick) ctx.lineTo(p.x - p.nx * p.left * inset, p.y - p.ny * p.left * inset);
  for (const p of thick.reverse()) ctx.lineTo(p.x + p.nx * p.right * inset, p.y + p.ny * p.right * inset);
  ctx.fill();
  ctx.restore();
}

const TONES = [0.1, 0.22, 0.38, 0.56, 0.76, 1];
const STEPS = [-0.1, 0.02, 0.12, 0.22, 0.32, 0.43];

/**
 * Drags a bundle of bristles along the limb. Each bristle carries its own ink, which runs
 * dry in long streaks; the shaded side stays wet and dark.
 */
function paintLimb({ ctx, noise, layout }, path, limb, seed) {
  // Own random run: the bristle count depends on screen density, the tree must not.
  const rand = seeded(Math.round(seed * 10) + 7);
  const { unit, dpr, ground } = layout;
  const { total } = path;
  const widest = Math.max(...path.map((p) => p.left + p.right));
  const gap = 0.55 + 0.5 / dpr;
  const hair = gap * 1.5;
  const count = Math.max(4, Math.ceil(widest / gap));
  const paths = TONES.map(() => new Path2D());
  const knots = (limb.knots ?? []).map(([at, across, size]) => ({ s: at * total, across, r: size * unit * 0.021 }));

  for (let b = 0; b < count; b++) {
    const v0 = (b / (count - 1)) * 2 - 1;
    // Every bristle holds a little more or less ink than its neighbour.
    const load = (rand() - 0.5) * 0.34;
    const stray = (rand() - 0.5) * hair * 0.6;
    let open = -1;
    let px = 0;
    let py = 0;
    for (let i = 0; i < path.length; i++) {
      const p = path[i];
      const f = p.s / unit;
      let v = v0;
      for (const k of knots) {
        // Grain parts and flows round a knot.
        const ds = (p.s - k.s) / (k.r * 2.1);
        if (Math.abs(ds) > 2.2) continue;
        const half = (p.left + p.right) / 2;
        const dv = ((v0 - k.across) * half) / k.r;
        const push = Math.exp(-ds * ds) * Math.exp(-dv * dv * 0.5);
        v += (Math.sign(dv || 1) * push * k.r * 0.8) / half;
      }
      v = clamp(v, -1, 1);
      const off = v * Math.max(0, (v < 0 ? p.left : p.right) - hair / 2) + stray * Math.min(1, p.width / (unit * 0.03));
      const x = p.x + p.nx * off;
      const y = p.y + p.ny * off;

      // Which side is in shade: below a limb, right of the trunk.
      const shade = v * (p.nx * 0.75 + p.ny * 0.65);
      const across = (off / unit) * 330;
      const streak = noise(f * 7 + seed, across * 0.55 + seed);
      const grain = noise(f * 32 + seed, across * 1.7 + 77);
      const patch = noise(f * 9 + seed, 200 + v * 1.4);
      const rim = Math.abs(v) > 0.86 ? 0.16 : 0;
      let ink = 0.3 + shade * 0.5 + (streak - 0.5) * 0.95 + (grain - 0.5) * 0.62 + (patch - 0.5) * 0.7 + rim;
      // Thin limbs are one loaded stroke, mostly solid.
      ink += clamp(1 - (p.left + p.right) / (unit * 0.036), 0, 1) * 0.42;
      if (limb.trunk) ink -= clamp((y - ground + unit * 0.05) / (unit * 0.09), 0, 1) * 1.1;

      else ink += clamp(1 - i / 14, 0, 1) * 0.5;
      ink += load;
      // Diluted ink settles in pale and darker pools.
      if (limb.wash) ink += noise(f * 5 + seed, 300) * 0.7 - 0.62;

      let level = limb.wash ? 0 : -1;
      while (level < 5 && ink > STEPS[level + 1]) level++;
      if (level !== open) {
        // Change over part-way between samples, differently for each bristle, so no seam lines up.
        const t = i ? rand() : 1;
        const mx = i ? px + (x - px) * t : x;
        const my = i ? py + (y - py) * t : y;
        if (open >= 0) paths[open].lineTo(mx, my);
        if (level >= 0) paths[level].moveTo(mx, my);
        open = level;
      }
      if (level >= 0) paths[level].lineTo(x, y);
      px = x;
      py = y;
    }
  }
  ctx.lineWidth = hair;
  TONES.forEach((alpha, i) => {
    ctx.strokeStyle = `rgba(${INK}, ${limb.wash ? 0.3 + alpha * 0.7 : alpha})`;
    ctx.stroke(paths[i]);
  });
  for (const k of knots) paintKnot({ ctx, noise }, path, k, seed);
}

function paintKnot({ ctx, noise }, path, knot, seed) {
  const p = path.find((q) => q.s >= knot.s);
  const off = knot.across * (knot.across < 0 ? p.left : p.right);
  ctx.save();
  ctx.translate(p.x + p.nx * off, p.y + p.ny * off);
  ctx.rotate(Math.atan2(-p.nx, p.ny) + 0.25);
  // The hollow: a small wet blot, open on the lit side.
  ctx.fillStyle = `rgba(${INK}, 0.96)`;
  ctx.beginPath();
  for (let a = 0; a < 30; a++) {
    const t = (a / 30) * Math.PI * 2;
    const rr = knot.r * 0.5 * (0.45 + 1.1 * noise(Math.cos(t) * 1.7 + seed, Math.sin(t) * 1.7 + 5));
    ctx.lineTo(Math.cos(t) * rr * 1.9, Math.sin(t) * rr);
  }
  ctx.fill();
  // The healed lip: broken arcs, never a closed ring.
  ctx.strokeStyle = `rgba(${INK}, 0.75)`;
  for (const [r, from, to, weight] of [[0.95, 0.5, 2.5, 0.12], [1.02, 3.5, 5.1, 0.07], [1.35, 0.9, 2, 0.06]]) {
    ctx.lineWidth = knot.r * weight;
    ctx.beginPath();
    ctx.ellipse(0, 0, knot.r * r * 1.7, knot.r * r * 0.9, 0.08, from, to);
    ctx.stroke();
  }
  ctx.restore();
}

/** Moss dots: short wet dabs along the bark, in uneven groups. */
function paintMoss({ ctx, noise, rand, layout }, path, limb) {
  const { unit, ground } = layout;
  ctx.fillStyle = `rgba(${INK}, 0.95)`;
  for (let i = 0; i < path.length; i += 3) {
    const p = path[i];
    if (p.y > ground - unit * 0.08 || noise(p.s / unit * 6, limb.points[0][0] * 90) < 0.66 || rand() < 0.6) continue;
    const side = rand() < 0.7 ? -1 : 1;
    const up = p.ny * side > 0 ? -side : side;
    const off = up * (up < 0 ? p.left : p.right) * (0.82 + rand() * 0.2);
    const r = unit * (0.0012 + rand() * 0.0021);
    ctx.beginPath();
    ctx.ellipse(p.x + p.nx * off, p.y + p.ny * off, r * (1.2 + rand() * 0.7), r * 0.8, rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---- Side branches and twigs -------------------------------------------------

function growShoots(path, limb, layout, rand, all) {
  const { unit, narrow } = layout;
  const { total } = path;
  const from = limb.from ?? 0.18;
  const mine = [];
  let side = rand() < 0.5 ? -1 : 1;
  let at = from;
  const mean = (1 - from) / limb.shoots;
  for (let i = 0; i < limb.shoots; i++) {
    // Pairs and gaps, never an even rhythm.
    at += mean * (rand() < 0.4 ? 0.2 + rand() * 0.3 : 0.9 + rand() * 1.1);
    if (at > 0.97) break;
    const p = path.find((q) => q.s >= at * total);
    side = rand() < 0.72 ? -side : side;
    const along = Math.atan2(-p.nx, p.ny);
    const angle = along + side * (0.55 + rand() * 0.75);
    const length = unit * (0.09 + rand() * rand() * 0.2) * (limb.wash ? 0.75 : 1);
    const width = clamp(p.width * 0.32, unit * 0.003, unit * (narrow ? 0.0072 : 0.0092));
    grow({ x: p.x, y: p.y, angle, length, width, depth: 0 });
  }
  const tip = path[path.length - 1];
  grow({ x: tip.x, y: tip.y, angle: Math.atan2(-tip.nx, tip.ny), length: unit * 0.09, width: Math.max(tip.width, unit * 0.002), depth: 1 });
  return mine;

  function grow({ x, y, angle, length, width, depth }) {
    const nodes = [{ x, y }];
    const children = [];
    const joints = depth > 1 ? 2 + Math.floor(rand() * 2) : 3 + Math.floor(rand() * 3);
    let zig = rand() < 0.5 ? -1 : 1;
    let a = angle;
    for (let j = 0; j < joints; j++) {
      const step = (length / joints) * (0.45 + rand() * 1.15);
      let next = null;
      for (let tries = 0; tries < 3 && !next; tries++) {
        const c = { x: x + Math.cos(a) * step, y: y + Math.sin(a) * step };
        if (allowed(c)) next = c;
        else a += zig * 0.55;
      }
      if (!next) break;
      ({ x, y } = next);
      nodes.push(next);
      if (depth < 3 && j < joints - 1 && rand() < [0.85, 0.6, 0.35][depth]) {
        children.push({
          x, y, depth: depth + 1, node: nodes.length - 1,
          angle: a - zig * (0.5 + rand() * 0.65),
          length: length * (0.28 + rand() * 0.42),
        });
      }
      a += zig * (rand() < 0.22 ? 0.65 + rand() * 0.5 : 0.12 + rand() * 0.35);
      zig = rand() < 0.75 ? -zig : zig;
      // A slow pull back to the direction it set out in.
      a += (angle - a) * 0.25;
    }
    if (nodes.length < 2) return;
    const twig = { nodes, width: Math.max(width, unit * 0.0014), wash: limb.wash ?? 1, depth };
    mine.push(twig);
    all.push(twig);
    const last = nodes.length - 1;
    for (const child of children) {
      // No fork at the very tip, and never thicker than the wood it leaves.
      if (child.node < last) grow({ ...child, width: width * (1 - child.node / last) * 0.8 });
    }
  }

  function allowed({ x, y }) {
    const { clear, w, h, ground } = layout;
    const graze = unit * 0.018;
    if (y > ground - unit * 0.16 || x < -w * 0.03 || x > w * 1.03 || y < -h * 0.04) return false;
    if (x > clear.x - graze && x < clear.x + clear.w + graze && y > clear.y + graze && y < clear.y + clear.h) return false;
    // Leave air between twigs of different branches.
    let near = 0;
    for (const t of all) {
      const e = t.nodes[t.nodes.length - 1];
      if (Math.abs(e.x - x) < unit * 0.028 && Math.abs(e.y - y) < unit * 0.028) near++;
    }
    return near < 2;
  }
}

/** A tapering twig with small swellings where it turns. */
function paintTwig({ ctx, noise, layout }, { nodes, width, wash, depth }) {
  const left = [];
  const right = [];
  const n = nodes.length - 1;
  const angles = nodes.slice(1).map((b, i) => Math.atan2(b.y - nodes[i].y, b.x - nodes[i].x));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const seed = nodes[0].x * 0.13 + nodes[0].y * 0.31;
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const turn = angles[i];
    const before = i ? wrap(angles[i - 1] - turn) / 2 : 0;
    const after = i < n - 1 ? wrap(angles[i + 1] - turn) / 2 : 0;
    const parts = Math.max(3, Math.ceil(len / 5));
    // Segments bow very slightly, never ruler-straight.
    const bow = (noise(seed, i * 3.1) - 0.5) * len * 0.16;
    for (let k = i ? 1 : 0; k <= parts; k++) {
      const t = k / parts;
      // Mitre the outline through each joint.
      const dir = turn + before * Math.max(0, 1 - t * 3) + after * Math.max(0, t * 3 - 2);
      const nx = -Math.sin(dir);
      const ny = Math.cos(dir);
      const along = (i + t) / n;
      const taper = Math.pow(1 - along, 0.9) * 0.88 + 0.12;
      const swell = 1 + 0.4 * Math.exp(-Math.pow(Math.min(t, 1 - t) * len / (width * 1.6), 2));
      const half = (width / 2) * taper * swell * (0.72 + 0.56 * noise(seed + along * 14, 4));
      const curve = bow * 4 * t * (1 - t);
      const x = a.x + (b.x - a.x) * t + nx * curve;
      const y = a.y + (b.y - a.y) * t + ny * curve;
      left.push([x + nx * half, y + ny * half]);
      right.push([x - nx * half, y - ny * half]);
    }
  }
  // Opaque, thinned ink: mixed toward the paper rather than see-through, so crossings stay clean.
  const thin = wash < 1 ? 0 : noise(seed, 90) * 0.2 + depth * 0.05;
  ctx.fillStyle = `rgb(${22 + 200 * thin}, ${19 + 196 * thin}, ${15 + 188 * thin})`;
  ctx.beginPath();
  for (const p of left) ctx.lineTo(p[0], p[1]);
  for (const p of right.reverse()) ctx.lineTo(p[0], p[1]);
  ctx.closePath();
  ctx.fill();
}

// ---- Leaves still on the tree --------------------------------------------------

/** Hangs leaves in uneven clusters and returns every point a leaf could let go from. */
function hangLeaves({ ctx, noise, rand, layout }, twigs, heavy) {
  const { w, h, unit } = layout;
  const sprites = createLeafSprites();
  ctx.imageSmoothingQuality = 'high';
  const anchors = [];
  for (const twig of twigs) {
    if (twig.depth === 0) continue;
    // Slow noise over the page decides which stretches kept their leaves.
    const end = twig.nodes[twig.nodes.length - 1];
    const kept = noise((end.x / unit) * 4.2 + 3, (end.y / unit) * 4.2 + 8);
    for (let i = 1; i < twig.nodes.length; i++) {
      const p = twig.nodes[i];
      if (p.x < 4 || p.x > w - 4 || p.y < 4 || p.y > h) continue;
      anchors.push({ x: p.x, y: p.y });
      // Leaves stay off the heavy wood, so the structure of the tree is never hidden.
      if (heavy.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < q.width * 0.5 + unit * 0.009)) continue;
      const last = i === twig.nodes.length - 1;
      if (kept < 0.47 || rand() > (last ? 0.9 : 0.42)) continue;
      const count = last && kept > 0.62 ? 1 + Math.floor(rand() * 3) : 1;
      for (let c = 0; c < count; c++) {
        const size = unit * (0.012 + rand() * 0.015);
        const spread = c * unit * 0.009;
        ctx.save();
        ctx.globalAlpha = twig.wash < 1 ? 0.5 : 0.82 + rand() * 0.18;
        ctx.translate(p.x + (rand() - 0.5) * 2 * spread, p.y + size * 0.4 + (rand() - 0.3) * spread);
        // Leaves hang: tips point down, give or take.
        ctx.rotate(Math.PI + (rand() - 0.5) * 1.9);
        const sprite = sprites[Math.floor(rand() * sprites.length)];
        ctx.drawImage(sprite.canvas, -size / 2, -size / 2, size, size);
        ctx.restore();
      }
    }
  }
  // At most 400, thinned evenly so no part of the tree goes without.
  const every = Math.max(1, anchors.length / 400);
  return Array.from({ length: Math.floor(anchors.length / every) }, (_, i) => anchors[Math.floor(i * every)]);
}
