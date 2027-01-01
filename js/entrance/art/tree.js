// The ink tree. Trunk and limbs are planned by hand; only side branches and twigs are left to chance.

import { createLeafSprites, seeded } from './leaf.js';

const INK = '22, 19, 15';

// Each limb is a run of [x, y, width]: x and y as fractions of the page, width as a
// fraction of layout.unit. wash < 1 paints it paler, as a limb further back.
// shoots: how many side branches it carries.
// root: where the limb begins inside its parent, running with the parent's grain before it turns out.
const WIDE = [
  {
    wash: 0.3, shoots: 5,
    points: [[0.8, 0.515, 0.034], [0.872, 0.41, 0.024], [0.868, 0.31, 0.019], [0.912, 0.225, 0.014], [0.905, 0.15, 0.009], [0.95, 0.07, 0.004]],
  },
  {
    wash: 0.26, shoots: 6,
    points: [[0.77, 0.25, 0.022], [0.69, 0.205, 0.018], [0.635, 0.18, 0.014], [0.56, 0.195, 0.011], [0.5, 0.165, 0.008], [0.42, 0.185, 0.005], [0.36, 0.165, 0.002]],
  },
  {
    shoots: 6,
    root: [[0.826, 0.78, 0.02], [0.838, 0.72, 0.044]],
    points: [[0.835, 0.67, 0.042], [0.868, 0.6, 0.03], [0.912, 0.565, 0.025], [0.93, 0.48, 0.021], [0.968, 0.44, 0.016], [0.978, 0.36, 0.011], [1.03, 0.31, 0.006]],
  },
  {
    shoots: 6,
    root: [[0.795, 0.44, 0.02], [0.796, 0.38, 0.042]],
    points: [[0.797, 0.33, 0.04], [0.838, 0.235, 0.027], [0.825, 0.15, 0.022], [0.868, 0.085, 0.016], [0.88, -0.03, 0.01]],
  },
  {
    shoots: 5,
    root: [[0.69, 0.13, 0.012], [0.64, 0.12, 0.024]],
    points: [[0.6, 0.128, 0.026], [0.553, 0.066, 0.017], [0.51, 0.05, 0.013], [0.475, -0.03, 0.008]],
  },
  {
    shoots: 5,
    root: [[0.37, 0.073, 0.006], [0.325, 0.082, 0.013]],
    points: [[0.29, 0.09, 0.016], [0.238, 0.14, 0.012], [0.212, 0.215, 0.0095], [0.178, 0.25, 0.007], [0.168, 0.335, 0.0045], [0.138, 0.385, 0.0015]],
  },
  {
    trunk: true, shoots: 15, from: 0.54,
    points: [
      [0.838, 1.1, 0.19], [0.832, 0.99, 0.142], [0.828, 0.92, 0.12], [0.812, 0.81, 0.094], [0.838, 0.7, 0.088], [0.842, 0.62, 0.074], [0.808, 0.52, 0.071],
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
    root: [[0.87, 0.7, 0.014], [0.915, 0.645, 0.028]],
    points: [[0.94, 0.6, 0.03], [0.965, 0.535, 0.022], [1.04, 0.5, 0.015]],
  },
  {
    shoots: 4,
    root: [[0.972, 0.36, 0.012], [0.956, 0.3, 0.032]],
    points: [[0.93, 0.25, 0.036], [0.985, 0.17, 0.026], [0.95, 0.09, 0.02], [0.99, 0.03, 0.014], [0.96, -0.03, 0.01]],
  },
  {
    shoots: 5,
    root: [[0.75, 0.1, 0.01], [0.68, 0.11, 0.02]],
    points: [[0.62, 0.118, 0.022], [0.53, 0.06, 0.016], [0.45, 0.05, 0.012], [0.37, -0.02, 0.008]],
  },
  {
    shoots: 3,
    root: [[0.36, 0.072, 0.006], [0.3, 0.088, 0.013]],
    points: [[0.245, 0.083, 0.014], [0.135, 0.135, 0.01], [0.1, 0.19, 0.007], [0.045, 0.22, 0.0045], [0.035, 0.29, 0.0015]],
  },
  {
    trunk: true, shoots: 9, from: 0.56,
    points: [
      [0.89, 1.09, 0.17], [0.876, 0.99, 0.13], [0.86, 0.925, 0.106], [0.815, 0.835, 0.086], [0.832, 0.75, 0.08], [0.9, 0.665, 0.068], [0.958, 0.585, 0.062],
      [0.942, 0.49, 0.052], [0.968, 0.4, 0.054], [0.935, 0.31, 0.046], [0.945, 0.235, 0.044], [0.86, 0.165, 0.037], [0.76, 0.095, 0.032],
      [0.63, 0.12, 0.028], [0.51, 0.1, 0.022], [0.41, 0.055, 0.02], [0.285, 0.092, 0.015], [0.18, 0.07, 0.011], [0.08, 0.115, 0.008], [-0.04, 0.1, 0.004],
    ],
  },
];

export function paintTree(layout) {
  const canvas = sheet(layout);
  const distant = sheet(layout);
  const rand = seeded(23);
  const noise = makeNoise(seeded(59));
  const brush = { ctx: canvas.getContext('2d'), noise, layout, blots: makeBlots(noise) };
  const far = { ...brush, ctx: distant.getContext('2d') };

  // Plan the whole tree first: what grows depends on what is already there.
  const twigs = [];
  const limbs = (layout.narrow ? NARROW : WIDE).map((limb, i) => {
    const path = traceLimb(limb, layout, noise, i * 31.7);
    const shoots = growShoots(path, limb, layout, i, twigs);
    const moss = limb.wash ? [] : planMoss(path, limb, { noise, rand, layout });
    const painted = limb.root ? traceLimb(limb, layout, noise, i * 31.7, limb.root) : path;
    return { limb, path, painted, shoots, moss, seed: i * 17.3 };
  });
  const main = limbs.filter((l) => !l.limb.wash);
  pruneBridges(main);
  fillBareWood(main, twigs, layout);

  // Each distant limb is painted whole on its own sheet, then laid down once as pale wash,
  // so its strokes do not darken where they cross.
  for (const l of limbs) {
    if (!l.limb.wash) continue;
    const own = sheet(layout);
    paintBranch({ ...brush, ctx: own.getContext('2d') }, l);
    stampSheet(far.ctx, own, l.limb.wash);
    own.width = 0; // gives its memory back at once; on a sharp screen that is tens of MB
  }
  // The dark tree is dry-brushed; keep the pale limbs from showing through its streaks.
  for (const l of main) clearBehind(far, l.painted, 0.6);

  for (const l of main) {
    paintBranch(brush, l);
    paintMoss(brush, l.moss);
  }
  for (const l of main) if (l.limb.root) paintJoint(brush, l.painted, l.seed);

  const live = limbs.flatMap((l) => l.shoots);
  const heavy = main.flatMap((l) => l.path.filter((p, k) => k % 3 === 0 && p.width > layout.unit * 0.014));
  const { anchors, hanging } = hangLeaves(far, rand, live, heavy);
  paintMist(far);
  return { canvas, distant, anchors, hanging };
}

// ---- For the descent: ink that is never on the landing page itself -----------------

// The trunk goes on down past its planned foot. x follows the trunk; y and width as above.
const FOOT = [[0.03, 1.72, 0.33], [0.006, 1.5, 0.27], [0.018, 1.3, 0.215]];

// These paint in short steps, so that the page can breathe in between. A step that leaves
// much ink to be laid down yields its canvas: browsers put drawing off until it is looked at.

/** Runs steps through to the end at once. */
export function finish(steps) {
  let step;
  do step = steps.next(); while (!step.done);
  return step.value;
}

/**
 * The trunk below the screen. Its first strip is the very ink the landing sheet is cut
 * off in, so the two join without a seam; further down it runs dry and is lost.
 */
export function* paintFoot(layout) {
  const { w, h, dpr, narrow, unit } = layout;
  const plan = narrow ? NARROW : WIDE;
  const i = plan.length - 1;
  const limb = plan[i];
  const noise = makeNoise(seeded(59));
  const blots = makeBlots(noise);
  const [footX, , footWidth] = limb.points[0];
  const left = Math.max(0, Math.floor(footX * w - unit * 0.24));
  const depth = Math.round(h * 0.62);

  function* draw(page, root, veil) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((w - left) * dpr);
    canvas.height = Math.round(depth * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, -left * dpr, -Math.round(h * dpr));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const painted = traceLimb(limb, page, noise, i * 31.7, root);
    // The trunk is traced from the bottom up; past the top of the strip nothing would show.
    // Only stamps are left out for it: a line cut short is smoothed a shade differently.
    const above = painted.findIndex((p) => p.y < h - unit * 0.2);
    if (above > 0) painted.seen = above;
    yield;
    yield* branchSteps({ ctx, noise, layout: page, blots }, { limb, painted, shoots: [], seed: i * 17.3 });
    ctx.globalCompositeOperation = 'destination-out';
    for (const [from, to] of veil) {
      const fade = ctx.createLinearGradient(0, h * from, 0, h * to);
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        fade.addColorStop(t, `rgba(0, 0, 0, ${t * t * (3 - 2 * t)})`);
      }
      ctx.fillStyle = fade;
      ctx.fillRect(left, h - 1, w - left, depth + 1);
      yield canvas;
    }
    return canvas;
  }

  // The planned trunk stops short, so a longer one is laid under its last stretch first.
  const canvas = yield* draw(layout, [], [[1.05, 1.09]]);
  const root = FOOT.map(([x, y, width]) => [footX + x, y, (width / 0.19) * footWidth]);
  yield;
  const longer = yield* draw({ ...layout, ground: h * 1.62 }, root, [[1.05, 1.012], [1.14, 1.6]]);
  yield;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(longer, 0, 0);
  longer.width = 0;
  return { canvas, x: left, h: depth };
}

/**
 * Free limbs with their twigs and leaves on a sheet of their own. Points are fractions of
 * the sheet. wash < 1 paints everything paler, as wood further back.
 */
export function* paintSpray({ w, h, unit, dpr }, limbs, { seed, wash = 1, sprites }) {
  const nowhere = { x: -1e5, y: -1e5, w: 0, h: 0 };
  const layout = { w, h, unit, dpr, narrow: false, ground: 1e6, clear: nowhere };
  const canvas = sheet(layout);
  const noise = makeNoise(seeded(59 + seed));
  const brush = { ctx: canvas.getContext('2d'), noise, layout, blots: makeBlots(noise) };
  const twigs = [];
  const grown = [];
  for (const [i, limb] of limbs.entries()) {
    const path = traceLimb(limb, layout, noise, seed + i * 31.7);
    grown.push({ limb, path, painted: path, seed: seed + i * 17.3, shoots: growShoots(path, limb, layout, seed + i, twigs) });
    yield;
  }
  for (const l of grown) yield* branchSteps(brush, l);
  const { ctx } = brush;
  if (wash < 1) {
    // Thinned all at once, so strokes do not darken where they cross.
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = `rgba(0, 0, 0, ${wash})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  yield canvas;
  const heavy = grown.flatMap((l) => l.path.filter((p, k) => k % 3 === 0 && p.width > unit * 0.014));
  const { hanging } = hangLeaves(brush, seeded(seed + 3), twigs, heavy, sprites);
  for (const leaf of hanging) paintPaleLeaf(ctx, leaf, sprites[leaf.sprite], leaf.alpha * Math.min(1, wash * 1.4));
  return canvas;
}

function sheet({ w, h, dpr }) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  return canvas;
}

function stampSheet(ctx, source, alpha) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.drawImage(source, 0, 0);
  ctx.restore();
}

/** A limb with its twigs. Twigs go under, so every joint is covered by the heavier stroke. */
function paintBranch(brush, branch) {
  finish(branchSteps(brush, branch));
}

function* branchSteps(brush, { limb, painted, shoots, seed }) {
  for (const twig of shoots) {
    paintTwig(brush, twig);
    yield;
  }
  yield brush.ctx.canvas;
  if (!limb.wash) paintBleed(brush, painted, seed);
  clearBehind(brush, painted, 0.8);
  yield brush.ctx.canvas;
  yield* limbSteps(brush, painted, limb, seed);
  if (!limb.wash) yield* barkSteps(brush, painted, limb, seed);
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
function traceLimb(limb, { w, h, unit }, noise, seed, root = []) {
  const pts = [...root, ...limb.points].map(([x, y, t]) => [x * w, y * h, t * unit]);
  const out = [];
  let joint = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    if (i === root.length) joint = out.length;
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
  // Distance is counted from the joint, so a root does not shift the limb's own markings.
  let s = 0;
  for (let i = 1; i <= joint; i++) s -= Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y);
  const lead = -s;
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
    // The tooth comes and goes, so no edge reads as a row of beads.
    const tooth = (o) => {
      const rough = noise(f * 8 + seed, o + 20);
      return (noise(f * 43 + seed, o + 9) - 0.5) * 0.26 * rough * rough + (noise(f * 130 + seed, o + 5) - 0.5) * 0.07 * rough;
    };
    const side = (o) => p.width * (0.5 * (0.66 + 0.72 * noise(f * (limb.trunk ? 11 : 16) + seed, o)) + tooth(o));
    // Side limbs swell where they leave the wood they grow from.
    let base = 1;
    if (root.length && !limb.trunk) base = s < 0 ? 0.35 + 1.05 * (1 + s / lead) : 1 + 0.4 * Math.exp(-s / (unit * 0.03));
    else if (!limb.trunk) base = clamp(0.3 + s / (limb.points[0][2] * unit * 1.3), 0, 1);
    p.left = side(3.5) * base;
    p.right = side(40.5) * base;
  }
  // Limbs run out to a point, never a blunt end.
  for (const p of out) {
    const point = clamp(0.4 + (s - p.s) / (unit * 0.05), 0, 1);
    p.left *= point;
    p.right *= point;
  }
  out.total = s;
  out.joint = joint;
  out.seen = out.length; // samples past this lie off the canvas; see paintFoot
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
function clearBehind({ ctx, layout }, path, inset) {
  const thick = path.filter((p) => p.left + p.right > layout.unit * 0.008);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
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
function* limbSteps({ ctx, noise, layout }, path, limb, seed) {
  // Own random run: the bristle count depends on screen density, the tree must not.
  const rand = seeded(Math.round(seed * 10) + 7);
  const { unit, dpr, ground } = layout;
  const widest = Math.max(...path.map((p) => p.left + p.right));
  const gap = 0.55 + 0.5 / dpr;
  const hair = gap * 1.5;
  const count = Math.max(4, Math.ceil(widest / gap));
  const paths = TONES.map(() => new Path2D());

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
      // Bristles wander a little across the grain, so streaks are never parallel rails.
      let v = v0 + (noise(f * 6 + seed, v0 * 2.2 + 400) - 0.5) * 0.3 * (1 - v0 * v0);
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
      if (limb.trunk) ink -= clamp((y - ground + unit * 0.05) / (unit * 0.09), 0, 1) * 1.5;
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
    yield;
  }
  for (const [i, alpha] of TONES.entries()) {
    ctx.lineWidth = hair;
    ctx.strokeStyle = `rgba(${INK}, ${limb.wash ? 0.3 + alpha * 0.7 : alpha})`;
    ctx.stroke(paths[i]);
    yield ctx.canvas;
  }
}

// ---- Bark --------------------------------------------------------------------

/** Three soft-edged blots of wet ink, stamped wherever ink pools. */
function makeBlots(noise) {
  const size = 72;
  return [0, 1, 2].map((n) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    const [r, g, b] = INK.split(',').map(Number);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x / size) * 2 - 1;
        const dy = (y / size) * 2 - 1;
        const d = Math.hypot(dx, dy) / (0.55 + 0.42 * noise(dx * 2.4 + n * 9 + 20, dy * 2.4 + 20));
        const t = clamp((1 - d) / 0.55, 0, 1);
        img.data.set([r, g, b, 255 * t * t * (3 - 2 * t) * (0.7 + 0.3 * noise(x * 0.16, y * 0.16 + n * 7))], (y * size + x) * 4);
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  });
}

/** Wet ink creeping into the paper beyond the shaded edge, in a few uneven tide lines. */
function paintBleed({ ctx, noise, layout }, limb, seed) {
  const { unit, ground } = layout;
  const path = limb.filter((p) => p.y < ground - unit * 0.09); // not where the foot fades out
  ctx.fillStyle = `rgba(${INK}, 0.06)`;
  for (let ring = 0; ring < 3; ring++) {
    ctx.beginPath();
    for (const sign of [-1, 1]) {
      for (let k = 0; k < path.length; k++) {
        const p = path[sign < 0 ? k : path.length - 1 - k];
        const f = p.s / unit;
        const shaded = clamp(0.35 + sign * (p.nx * 0.75 + p.ny * 0.65), 0, 1);
        const wet = clamp(noise(f * 10 + seed, 500 + sign * 9) * 3 - 1.65, 0, 1) * shaded;
        const fringe = 0.6 + 0.8 * noise(f * 90 + seed, 520 + ring * 3 + sign);
        const dry = clamp((ground - p.y) / (unit * 0.12), 0, 1);
        const off = sign * ((sign < 0 ? p.left : p.right) * 0.96 + Math.min(p.width * 0.22, unit * 0.011) * wet * fringe * dry * (0.4 + ring * 0.42));
        ctx.lineTo(p.x + p.nx * off, p.y + p.ny * off);
      }
    }
    ctx.fill();
  }
}

/** Position on a limb: k indexes the path, v runs -1..1 across it. */
function onBark(path, k, v) {
  const p = path[clamp(Math.round(k), 0, path.length - 1)];
  const off = v * (v < 0 ? p.left : p.right);
  return [p.x + p.nx * off, p.y + p.ny * off, p];
}

/** The fine work over the broad stroke: pooled ink, flying white, hairs, cracks and a broken contour. */
function* barkSteps({ ctx, noise, layout, blots }, path, limb, seed) {
  const rand = seeded(Math.round(seed * 13) + 71);
  const { unit, ground } = layout;
  const lowest = ground - unit * 0.03;
  // Only wood broad enough to show bark.
  let end = path.length;
  while (end > 1 && path[end - 1].width < unit * 0.012) end--;
  if (end < 20) return;
  const pick = () => {
    // Broad wood gets more of the work.
    for (let n = 0; n < 6; n++) {
      const k = Math.floor(rand() * end);
      if (path[k].width > rand() * unit * 0.09 && path[k].y < lowest) return k;
    }
    return -1;
  };
  const load = path.slice(0, end).reduce((sum, p) => sum + (p.width / unit) * 3, 0) / unit; // area, in square units

  // Pools, kept inside the outline: pale ones on the lit wood, black ones along the shade.
  ctx.save();
  ctx.beginPath();
  for (let k = 0; k < end; k++) ctx.lineTo(...onBark(path, k, -0.97).slice(0, 2));
  for (let k = end - 1; k >= 0; k--) ctx.lineTo(...onBark(path, k, 0.97).slice(0, 2));
  ctx.clip();
  for (let n = 0; n < load * 260; n++) {
    const k = pick();
    if (k < 0) continue;
    const pale = rand() < 0.55;
    const p = path[k];
    const lit = p.nx * 0.75 + p.ny * 0.65 > 0 ? -1 : 1;
    const v = pale ? lit * (0.15 + rand() * 0.7) : -lit * (rand() * 0.9 - 0.25);
    const [x, y] = onBark(path, k, v);
    const across = p.width * (0.18 + rand() * 0.3);
    const along = across * (2 + rand() * 4);
    const turn = (rand() - 0.5) * 0.25;
    const alpha = pale ? 0.08 + rand() * 0.2 : 0.5 + rand() * 0.45;
    if (k > path.seen) continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(-p.nx, p.ny) + turn);
    // The foot of the trunk thins away into the mist.
    const foot = clamp((ground - unit * 0.04 - p.y) / (unit * 0.1), 0, 1);
    ctx.globalAlpha = alpha * foot;
    ctx.drawImage(blots[n % 3], -along, -across, along * 2, across * 2);
    ctx.restore();
    if (n % 32 === 31) yield ctx.canvas;
  }
  ctx.restore();
  yield ctx.canvas;

  function* hairs(count, width, spread, style, erase) {
    // Three weights, so no two neighbouring lines need look alike.
    const sets = [new Path2D(), new Path2D(), new Path2D()];
    for (let n = 0; n < count; n++) {
      if (n % 256 === 255) yield;
      const k0 = pick();
      if (k0 < 0) continue;
      let v = (rand() * 2 - 1) * 0.94;
      // Worked in patches; the rest of the bark is left as the big brush made it.
      if (noise(k0 * 0.017 + seed, v * 1.3 + (erase ? 90 : 130)) < 0.5) continue;
      const drift = (rand() - 0.5) * spread;
      const run = 4 + rand() * rand() * unit * 0.055;
      const set = sets[n % 3];
      for (let k = 0; k <= run; k += 2) {
        const wander = (noise((k0 + k) * 0.07, n * 0.37) - 0.5) * 0.12;
        const [x, y] = onBark(path, k0 + k, clamp(v + drift * (k / run) + wander, -0.96, 0.96));
        if (y > lowest) break;
        if (k) set.lineTo(x, y);
        else set.moveTo(x, y);
      }
    }
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    for (const [n, set] of sets.entries()) {
      ctx.lineWidth = width * [0.6, 1, 1.7][n];
      ctx.strokeStyle = `rgba(${INK}, ${style * [1, 0.85, 0.7][n]})`;
      ctx.stroke(set);
      yield ctx.canvas;
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  const fine = Math.max(0.42, unit * 0.00068);
  yield* hairs(load * 4200, fine, 0.12, 0.62, true); // flying white
  yield* hairs(load * 2600, fine, 0.2, 0.85, false); // dark hairs

  // Cracks: short hooked strokes that cut a little across the grain, some paper, some ink.
  for (const erase of [true, false]) {
    const cracks = new Path2D();
    for (let n = 0; n < load * 700; n++) {
      const k = pick();
      if (k < 0 || path[k].width < unit * 0.026) continue;
      const v = (rand() * 2 - 1) * 0.85;
      // In drifts, with calm wood between.
      if (noise(k * 0.045 + seed, v * 1.5 + 60) < 0.5) continue;
      const reach = (0.1 + rand() * 0.24) * (rand() < 0.5 ? -1 : 1);
      const step = (0.004 + rand() * 0.011) * unit;
      const [x0, y0] = onBark(path, k, v);
      const [x1, y1] = onBark(path, k + step * 0.2, clamp(v + reach * 0.75, -0.97, 0.97));
      const [x2, y2] = onBark(path, k + step, clamp(v + reach, -0.97, 0.97));
      cracks.moveTo(x0, y0);
      cracks.quadraticCurveTo(x1, y1, x2, y2);
    }
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = `rgba(${INK}, ${erase ? 0.55 : 0.85})`;
    ctx.lineWidth = fine * (erase ? 1.2 : 1.5);
    ctx.stroke(cracks);
    yield ctx.canvas;
  }
  ctx.globalCompositeOperation = 'source-over';

  // A contour that breaks off and comes back, so the dry side still holds its form.
  const contour = [new Path2D(), new Path2D(), new Path2D()];
  for (const sign of [-1, 1]) {
    for (let k = 2; k < end; k++) {
      const f = path[k].s / unit;
      const press = noise(f * 13 + seed, 700 + sign * 11);
      if (press < 0.47 || path[k].y > lowest) continue;
      const set = contour[press < 0.58 ? 0 : press < 0.72 ? 1 : 2];
      const v = sign * (0.94 + 0.07 * noise(f * 50, 720 + sign));
      set.moveTo(...onBark(path, k - 1, v).slice(0, 2));
      set.lineTo(...onBark(path, k + 0.6, v).slice(0, 2));
    }
  }
  ctx.strokeStyle = `rgba(${INK}, 0.9)`;
  contour.forEach((set, n) => {
    ctx.lineWidth = fine * [1, 1.7, 2.6][n];
    ctx.stroke(set);
  });
}

/** Grain that runs out of the parent and into the limb, tying the two together. */
function paintJoint({ ctx, layout }, path, seed) {
  const rand = seeded(Math.round(seed * 7) + 19);
  const { unit } = layout;
  const reach = Math.min(path.length - 1, path.joint + Math.round((unit * 0.07) / 3));
  const count = 12;
  for (const erase of [false, true]) {
    const sets = [new Path2D(), new Path2D()];
    for (let n = 0; n < (erase ? count * 0.3 : count); n++) {
      const v = (rand() * 2 - 1) * 0.9;
      const from = Math.floor(path.joint * (0.7 + rand() * 0.28));
      const to = path.joint + (reach - path.joint) * (0.2 + rand() * 0.8);
      const open = rand() * 0.25;
      const set = sets[n % 2];
      for (let k = from; k <= to; k += 2) {
        const [x, y] = onBark(path, k, v * (1 + open * clamp(1 - k / path.joint, 0, 1)));
        if (k === from) set.moveTo(x, y);
        else set.lineTo(x, y);
      }
    }
    ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = `rgba(${INK}, ${erase ? 0.5 : 0.7})`;
    sets.forEach((set, n) => {
      ctx.lineWidth = Math.max(0.5, unit * (erase ? 0.0007 : 0.0012)) * (n ? 1.7 : 0.8);
      ctx.stroke(set);
    });
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** Chooses where moss sits along the bark, in uneven groups. */
function planMoss(path, limb, { noise, rand, layout }) {
  const { unit, ground } = layout;
  const dabs = [];
  for (let i = 0; i < path.length; i += 3) {
    const p = path[i];
    if (p.y > ground - unit * 0.08 || noise(p.s / unit * 6, limb.points[0][0] * 90) < 0.66 || rand() < 0.6) continue;
    const side = rand() < 0.7 ? -1 : 1;
    const up = p.ny * side > 0 ? -side : side;
    dabs.push({ p, up, sit: rand(), size: rand(), long: rand(), turn: rand() });
  }
  return dabs;
}

/** Moss: a few wet flicks of very different size, leaning off the bark; never a row of dots. */
function paintMoss({ ctx, layout }, dabs) {
  const { unit } = layout;
  for (const { p, up, sit, size, long, turn } of dabs) {
    if (sit < 0.5) continue;
    const off = up * (up < 0 ? p.left : p.right) * (0.35 + sit * 0.62);
    const r = unit * (0.0007 + size * size * 0.0026);
    ctx.fillStyle = `rgba(${INK}, ${0.55 + long * 0.4})`;
    ctx.save();
    ctx.translate(p.x + p.nx * off, p.y + p.ny * off);
    ctx.rotate(Math.atan2(-p.nx, p.ny) + (turn - 0.5) * 1.5);
    ctx.beginPath();
    ctx.moveTo(-r * (1.5 + long * 2), 0);
    ctx.quadraticCurveTo(0, -r * 1.3, r * 1.2, -r * 0.2);
    ctx.quadraticCurveTo(r * 0.7, r * 1.1, -r * (1.5 + long * 2), 0);
    ctx.fill();
    ctx.restore();
  }
}

// ---- Side branches and twigs -------------------------------------------------

function growShoots(path, limb, layout, index, all) {
  const { unit, narrow } = layout;
  const { total } = path;
  const from = limb.from ?? 0.18;
  const mine = [];
  // Every shoot has its own run of chance, so the tree keeps its character as the page changes
  // width: one twig finding no room does not reshuffle all the rest.
  const base = (narrow ? 5 : 13) * 1000 + index * 50; // chosen by eye
  const plan = seeded(base);
  let side = plan() < 0.5 ? -1 : 1;
  let at = from;
  const mean = (1 - from) / limb.shoots;
  for (let i = 0; i < limb.shoots; i++) {
    // Pairs and gaps, never an even rhythm.
    at += mean * (plan() < 0.4 ? 0.2 + plan() * 0.3 : 0.9 + plan() * 1.1);
    if (at > 0.97) break;
    const p = path.find((q) => q.s >= at * total);
    side = plan() < 0.72 ? -side : side;
    const along = Math.atan2(-p.nx, p.ny);
    const angle = along + side * (0.55 + plan() * 0.75);
    const length = unit * (0.09 + plan() * plan() * 0.2) * (limb.wash ? 0.75 : 1);
    const width = clamp(p.width * 0.32, unit * 0.003, unit * (narrow ? 0.0072 : 0.0092));
    grow({ x: p.x, y: p.y, angle, length, width, depth: 0 }, i);
  }
  const tip = path[path.length - 1];
  grow({ x: tip.x, y: tip.y, angle: Math.atan2(-tip.nx, tip.ny), length: unit * 0.09, width: Math.max(tip.width, unit * 0.002), depth: 1, flare: 0 }, limb.shoots);
  return mine;

  function grow(start, i) {
    sprout(start, { wash: limb.wash ?? 1, layout, rand: seeded(base + 1 + i), all, mine });
  }
}

/** Grows one twig and its forks from a point, wherever there is room. */
function sprout(start, { wash, layout, rand, all, mine }) {
  const { unit } = layout;
  return grow(start);

  function grow({ x, y, angle, length, width, depth, parent = null, flare = 0.3 }) {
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
    const twig = { nodes, width: Math.max(width, unit * 0.0014), wash, depth, parent, flare };
    mine.push(twig);
    all.push(twig);
    const last = nodes.length - 1;
    for (const child of children) {
      // No fork at the very tip, and never thicker than the wood it leaves.
      if (child.node < last) grow({ ...child, parent: twig, width: width * (1 - child.node / last) * 0.8 });
    }
  }

  function allowed({ x, y }) {
    const { clear, w, h } = layout;
    const graze = unit * 0.018;
    if (y > h * 0.95 - unit * 0.16 || x < -w * 0.03 || x > w * 1.03 || y < -h * 0.04) return false;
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

/** Drops branches that run into another limb: they read as struts, not growth. */
function pruneBridges(main) {
  for (const l of main) {
    const others = main.filter((o) => o !== l).flatMap((o) => o.path.filter((p, k) => k % 3 === 0));
    const cut = new Set();
    l.shoots = l.shoots.filter((twig) => {
      const strut = twig.depth === 0 && twig.nodes.some((e, i) => i && others.some((p) => Math.hypot(p.x - e.x, p.y - e.y) < p.width * 0.75));
      if (strut || cut.has(twig.parent)) cut.add(twig);
      return !cut.has(twig);
    });
  }
}

/** A few hair-thin twigs where the wood would otherwise run bare. */
function fillBareWood(main, all, layout) {
  const { unit, narrow, w, h } = layout;
  const rand = seeded(narrow ? 88 : 87);
  let left = narrow ? 9 : 20;
  for (let tries = 0; tries < 400 && left; tries++) {
    const l = main[Math.floor(rand() * main.length)];
    const p = l.path[Math.floor((0.12 + rand() * 0.86) * l.path.length)];
    if (p.width > unit * 0.04 || p.x < 0 || p.x > w || p.y < 0 || p.y > h * 0.45) continue;
    if (all.some((t) => t.nodes.some((n) => Math.hypot(n.x - p.x, n.y - p.y) < unit * 0.042))) continue;
    const side = rand() < 0.5 ? -1 : 1;
    sprout({
      x: p.x, y: p.y, depth: 1,
      angle: Math.atan2(-p.nx, p.ny) + side * (0.5 + rand() * 0.8),
      length: unit * (0.05 + rand() * 0.09),
      width: unit * (0.0022 + rand() * 0.0016),
    }, { wash: 1, layout, rand, all, mine: l.shoots });
    left--;
  }
}

/** A tapering twig with small swellings where it turns. */
function paintTwig({ ctx, noise, layout }, { nodes, width, wash, depth, flare }) {
  const left = [];
  const right = [];
  const n = nodes.length - 1;
  const angles = nodes.slice(1).map((b, i) => Math.atan2(b.y - nodes[i].y, b.x - nodes[i].x));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const seed = nodes[0].x * 0.13 + nodes[0].y * 0.31;
  // Some twigs are nearly straight, some sweep.
  const sweep = 0.07 + 0.4 * noise(seed, 60) ** 2;
  for (let i = 0; i < n; i++) {
    const a = nodes[i];
    const b = nodes[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const turn = angles[i];
    const before = i ? wrap(angles[i - 1] - turn) / 2 : 0;
    const after = i < n - 1 ? wrap(angles[i + 1] - turn) / 2 : 0;
    const parts = Math.max(3, Math.ceil(len / 5));
    // Segments bow very slightly, never ruler-straight.
    const bow = (noise(seed, i * 3.1) - 0.5) * len * sweep;
    for (let k = i ? 1 : 0; k <= parts; k++) {
      const t = k / parts;
      // Mitre the outline through each joint.
      const dir = turn + before * Math.max(0, 1 - t * 3) + after * Math.max(0, t * 3 - 2);
      const nx = -Math.sin(dir);
      const ny = Math.cos(dir);
      const along = (i + t) / n;
      const taper = Math.pow(1 - along, 0.6 + 0.7 * noise(seed, 33)) * 0.93 + 0.07 + flare * Math.exp(-along * n * len / (width * 2.2));
      const swell = 1 + (0.05 + 0.45 * noise(seed, i * 5 + 15)) * Math.exp(-Math.pow(Math.min(t, 1 - t) * len / (width * 1.6), 2));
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

/**
 * Finds where leaves hang, in uneven clusters, and every point a leaf could let go from.
 * Leaves on the dark tree are returned for the animation to draw; pale ones are painted here.
 */
function hangLeaves({ ctx, noise, layout }, rand, twigs, heavy, sprites = createLeafSprites()) {
  const { w, h, unit, narrow } = layout;
  ctx.imageSmoothingQuality = 'high';
  const anchors = [];
  const hanging = [];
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
        const leaf = {
          x: p.x,
          y: p.y,
          size: unit * (0.011 + rand() * 0.017),
          // Leaves hang: tips point down, give or take. Those sharing a twig end fan apart.
          rot: Math.PI + (rand() - 0.5) * 1.5 + (c - (count - 1) / 2) * 0.8,
          sprite: Math.floor(rand() * sprites.length),
          alpha: 0.82 + rand() * 0.18,
        };
        if (twig.wash === 1) hanging.push(leaf);
        else paintPaleLeaf(ctx, leaf, sprites[leaf.sprite]);
      }
    }
  }
  return { anchors: thin(anchors, 400), hanging: thin(hanging, narrow ? 90 : 160) };
}

function paintPaleLeaf(ctx, { x, y, size, rot }, { canvas, stalk }, alpha = 0.42) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.drawImage(canvas, -size * stalk.x, -size * stalk.y, size, size);
  ctx.restore();
}

/** At most max items, dropped evenly so no part of the tree goes without. */
function thin(list, max) {
  const every = Math.max(1, list.length / max);
  return Array.from({ length: Math.floor(list.length / every) }, (_, i) => list[Math.floor(i * every)]);
}

// ---- Far land and mist -----------------------------------------------------------

/** Two far ridges, each dissolving downward into bare paper, and torn mist about the foot of the tree. */
function paintMist({ ctx, noise, layout }) {
  const { w, h, unit, clear, mistTop } = layout;
  // Small and soft by nature: worked out coarsely, then spread over the page.
  const step = 4;
  const canvas = document.createElement('canvas');
  const cols = (canvas.width = Math.ceil(w / step));
  const rows = (canvas.height = Math.ceil(h / step));
  const small = canvas.getContext('2d');
  const img = small.createImageData(cols, rows);
  const grit = seeded(5);
  // Ink this thin turns cold against the paper, so the wash is mixed a little warmer.
  const [r, g, b] = [62, 48, 36];
  const top = clear.y + clear.h;
  const depth = mistTop - top;
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  for (let i = 0; i < cols; i++) {
    const f = (i * step) / unit;
    const ridge = (o, scale) => noise(f * scale + o, o) * 0.68 + noise(f * scale * 2.7 + o, o + 3) * 0.23 + noise(f * scale * 8 + o, o + 6) * 0.09;
    const far = top + depth * (1.12 - 0.85 * ridge(11, 1.5));
    const near = top + depth * (1.42 - 0.75 * ridge(31, 2.3));
    // Whole stretches of land are simply lost in the mist.
    const farInk = smooth(noise(f * 1.7 + 3, 41) * 3 - 1.15);
    const nearInk = smooth(noise(f * 1.9 + 8, 51) * 3 - 1.55);
    for (let j = Math.floor(top / step); j < rows; j++) {
      const y = j * step;
      const u = y / unit;
      const torn = noise(f * 3 + u * 2, u * 11 + 70) * 0.65 + noise(f * 9, u * 24 + 80) * 0.35;
      const land = (line, soft, fall) => smooth((y - line) / (unit * soft)) * Math.exp(-Math.max(0, y - line) / (unit * fall));
      let ink = land(far, 0.018, 0.05) * farInk * 0.062 + land(near, 0.014, 0.06) * nearInk * 0.072;
      ink *= 0.35 + torn * 1.2;
      const band = (y - (mistTop + unit * 0.05)) / (unit * 0.1);
      ink += Math.exp(-band * band) * smooth(torn * 2.6 - 1) * 0.04;
      ink *= smooth((y - top) / (unit * 0.03));
      const k = (j * cols + i) * 4;
      img.data[k] = r;
      img.data[k + 1] = g;
      img.data[k + 2] = b;
      // Rounding up or down at random keeps such thin ink from settling into steps.
      img.data[k + 3] = ink * 1.2 * 255 + grit();
    }
  }
  small.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, cols * step, rows * step);
  ctx.restore();
}
