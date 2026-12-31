// What the eye passes on the way down: branches, a paler tree further off, mist and leaves.
// Everything is painted once, onto sheets that are then only moved.

import { paintSpray } from './tree.js';
import { createLargeLeaf, seeded } from './leaf.js';

// Limbs enter from the left edge of their sheet; those on the right are turned round.
const REACHING = [
  { shoots: 9, points: [[0, 0.56, 0.062], [0.2, 0.46, 0.05], [0.34, 0.54, 0.042], [0.5, 0.4, 0.032], [0.62, 0.44, 0.023], [0.76, 0.31, 0.014], [0.86, 0.35, 0.008], [0.97, 0.27, 0.002]] },
  { shoots: 5, points: [[0.33, 0.53, 0.024], [0.44, 0.66, 0.018], [0.54, 0.68, 0.012], [0.63, 0.82, 0.006], [0.72, 0.84, 0.002]] },
];
const DROOPING = [
  { shoots: 9, points: [[0, 0.16, 0.05], [0.2, 0.24, 0.042], [0.36, 0.17, 0.033], [0.5, 0.32, 0.025], [0.62, 0.34, 0.017], [0.72, 0.52, 0.01], [0.82, 0.57, 0.006], [0.88, 0.78, 0.002]] },
];
const HEAVY = [
  { shoots: 6, points: [[0, 0.66, 0.15], [0.22, 0.52, 0.12], [0.38, 0.58, 0.094], [0.56, 0.4, 0.066], [0.7, 0.43, 0.036], [0.84, 0.26, 0.014], [0.97, 0.22, 0.002]] },
];
// The same kind of limb with few twigs, for when it is seen out of focus. It sinks steadily
// toward its own side, so that no elbow is left hanging from the top edge as it goes.
const BLURRED = [
  { shoots: 2, points: [[0, 0.8, 0.15], [0.22, 0.64, 0.12], [0.38, 0.55, 0.094], [0.56, 0.4, 0.066], [0.7, 0.36, 0.036], [0.84, 0.26, 0.014], [0.97, 0.22, 0.002]] },
];
const STANDING = [
  { shoots: 7, points: [[0.4, 0.62, 0.034], [0.52, 0.56, 0.026], [0.6, 0.575, 0.02], [0.74, 0.5, 0.012], [0.92, 0.49, 0.002]] },
  { shoots: 6, points: [[0.44, 0.36, 0.03], [0.32, 0.29, 0.022], [0.24, 0.3, 0.015], [0.1, 0.22, 0.003]] },
  { trunk: true, shoots: 6, from: 0.5, points: [[0.36, 1, 0.12], [0.34, 0.86, 0.1], [0.42, 0.74, 0.088], [0.38, 0.6, 0.08], [0.47, 0.47, 0.068], [0.43, 0.34, 0.058], [0.52, 0.22, 0.044], [0.47, 0.12, 0.03], [0.55, 0, 0.012]] },
];

// The far tree thins away before the eye comes to rest, so its foot is never left standing.
const thin = (camera) => 1 - smooth((camera.u - 0.5) / 0.16);

// at: when it goes by, as a part of the whole move. d: how far off it is just then, where 1
// is the distance the tree is seen from on landing. x: where its outer edge is then, as a
// fraction of the screen beyond the side it grows from. size is in brush lengths.
// soft: so near that the eye, set on what lies further off, sees only a blurred dark shape.
const WIDE = [
  { limbs: BLURRED, seed: 171, at: 0.335, d: 0.42, side: 1, x: 0.1, size: [1.3, 0.95], y: 0.5, soft: true },
  { limbs: BLURRED, seed: 186, at: 0.45, d: 0.34, side: -1, x: 0.3, size: [1.5, 1.05], y: 0.5, soft: true },
  { limbs: STANDING, seed: 210, at: 0.4, d: 2.1, side: -1, x: -0.02, y: 0.5, size: [0.85, 2.3], wash: 0.2, ends: true, fade: thin },
  { limbs: REACHING, seed: 120, at: 0.36, d: 1.2, side: -1, x: 0.14, size: [0.98, 0.66], y: 0.5 },
  { limbs: DROOPING, seed: 131, at: 0.42, d: 1.5, side: 1, x: 0.12, size: [0.92, 0.7], y: 0.5, wash: 0.6 },
  { limbs: HEAVY, seed: 142, at: 0.51, d: 0.72, side: -1, x: 0.2, size: [1.05, 0.8], y: 0.5 },
  { limbs: REACHING, seed: 153, at: 0.56, d: 0.95, side: 1, x: 0.16, size: [0.9, 0.62], y: 0.5 },
];
const NARROW = [
  { limbs: BLURRED, seed: 171, at: 0.335, d: 0.42, side: 1, x: 0.35, size: [0.95, 0.75], y: 0.5, soft: true },
  { limbs: BLURRED, seed: 186, at: 0.45, d: 0.34, side: -1, x: 0.6, size: [1.1, 0.85], y: 0.5, soft: true },
  { limbs: STANDING, seed: 210, at: 0.4, d: 2.1, side: -1, x: 0.2, y: 0.5, size: [0.62, 1.9], wash: 0.2, ends: true, fade: thin },
  { limbs: REACHING, seed: 120, at: 0.36, d: 1.2, side: -1, x: 0.34, size: [0.72, 0.5], y: 0.5 },
  { limbs: DROOPING, seed: 131, at: 0.42, d: 1.5, side: 1, x: 0.3, size: [0.66, 0.52], y: 0.5, wash: 0.6 },
  { limbs: HEAVY, seed: 142, at: 0.52, d: 0.72, side: -1, x: 0.45, size: [0.78, 0.62], y: 0.5 },
  { limbs: REACHING, seed: 153, at: 0.57, d: 0.95, side: 1, x: 0.36, size: [0.66, 0.46], y: 0.5 },
];

const turned = (limb) => ({ ...limb, points: limb.points.map(([x, y, t]) => [1 - x, y, t]) });

// Each of these paints in short steps; see finish() in tree.js.

/** Branches, furthest first. Positions are in screen px at the moment each goes by. */
export function* paintBranches({ w, h, unit, narrow, dpr }, sprites) {
  const parts = [];
  for (const { limbs, seed, at, d, side, x, y, size, wash = 1, ends, soft, fade } of narrow ? NARROW : WIDE) {
    const sw = Math.round(size[0] * unit);
    const sh = Math.round(size[1] * unit);
    // Pale wood is soft by nature and needs less.
    const fine = soft ? 0.3 : Math.min(dpr, wash < 0.5 ? 1 : 1.5);
    let canvas = yield* paintSpray({ w: sw, h: sh, unit, dpr: fine }, side < 0 ? limbs : limbs.map(turned), { seed, wash, sprites });
    yield canvas;
    if (ends) loseEnds(canvas);
    if (soft) {
      canvas = soften(canvas);
    }
    parts.push({ canvas, close: soft, alpha: soft ? 0.6 : 1, fade, at, d, x: side < 0 ? -x * w : w * (1 + x) - sw, y: h * y - sh / 2, w: sw, h: sh });
    yield canvas;
  }
  return parts;
}

/** Out of focus, and drawn out along the fall. Done by hand: Safari has no canvas filter. */
function soften(sharp) {
  const w = Math.ceil(sharp.width / 2);
  const h = Math.ceil(sharp.height / 2);
  const across = smear(sharp, w, h, 4, 1, 0);
  const canvas = smear(across, w, h, 9, 0, 1);
  sharp.width = across.width = 0;
  return canvas;
}

/** One way at a time: fewer, stronger layers, so faint ink is not rounded into stripes. */
function smear(source, w, h, reach, dx, dy) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.globalCompositeOperation = 'lighter';
  const weights = Array.from({ length: reach * 2 + 1 }, (_, i) => 1 - ((i - reach) / (reach + 1)) ** 2);
  const sum = weights.reduce((s, v) => s + v, 0);
  weights.forEach((weight, i) => {
    ctx.globalAlpha = weight / sum;
    ctx.drawImage(source, (i - reach) * dx, (i - reach) * dy, w, h);
  });
  return canvas;
}

/** Lets the top and bottom of a tall sheet go off into mist. */
function loseEnds(canvas) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  const fade = ctx.createLinearGradient(0, 0, 0, canvas.height);
  for (const [t, a] of [[0, 0], [0.08, 0.1], [0.24, 0.9], [0.3, 1], [0.68, 1], [0.76, 0.85], [0.92, 0.12], [1, 0]]) fade.addColorStop(t, `rgba(0, 0, 0, ${a})`);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };

function wander(rand) {
  const waves = Array.from({ length: 5 }, (_, i) => [(1.3 + i * 1.9) * (0.8 + rand() * 0.4), rand() * 7, 1 / (1 + i * 1.1)]);
  const sum = waves.reduce((s, v) => s + v[2], 0);
  return (x) => waves.reduce((s, [f, o, a]) => s + Math.sin(x * f + o) * a, 0) / sum;
}

// Bands of land and mist. tone 'ink' is thinned wash; 'paper' is mist that hides what is behind.
const BANDS = [
  { tone: 'ink', at: 0.36, d: 3.2, y: 0.72, tall: 0.5, ink: 0.15, seed: 6 },
  { tone: 'ink', at: 0.54, d: 2.6, y: 0.62, tall: 0.55, ink: 0.13, seed: 17 },
  { tone: 'paper', at: 0.34, d: 1.05, y: 0.62, tall: 0.62, ink: 0.35, seed: 29 },
  { tone: 'ink', at: 0.7, d: 2.4, y: 0.66, tall: 0.5, ink: 0.09, seed: 41 },
];

/** Ridges with a torn upper edge, each dissolving downward, worked out coarsely as on the landing page. */
export function* paintBands({ w, h }) {
  const parts = [];
  for (const { tone, at, d, y, tall, ink, seed } of BANDS) {
    const cols = 240;
    const rows = 120;
    const canvas = document.createElement('canvas');
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(cols, rows);
    const rand = seeded(seed);
    const line = wander(rand);
    const thick = wander(rand);
    const torn = wander(rand);
    const paper = tone === 'paper';
    const [r, g, b] = paper ? [242, 236, 224] : [62, 48, 36];
    for (let i = 0; i < cols; i++) {
      const f = (i / cols) * 2.4;
      const top = 0.3 + line(f) * 0.2;
      const body = 0.35 + 0.65 * smooth(0.55 + thick(f) * 1.1);
      for (let j = 0; j < rows; j++) {
        const v = j / rows;
        let a = paper
          ? smooth((v - 0.04) / 0.4) * smooth((0.96 - v) / 0.42)
          : smooth((v - top) / 0.07) * Math.exp(-Math.max(0, v - top) / 0.2) * smooth((0.98 - v) / 0.25);
        a *= body * (0.78 + 0.22 * torn(f * 1.6 + v * 5));
        const k = (j * cols + i) * 4;
        img.data[k] = r;
        img.data[k + 1] = g;
        img.data[k + 2] = b;
        // Rounding up or down at random keeps thin ink from settling into steps.
        img.data[k + 3] = a > 0.002 ? a * ink * 255 + rand() : 0;
      }
    }
    ctx.putImageData(img, 0, 0);
    // Wider than the screen, so neither side ever shows.
    parts.push({ canvas, at, d, x: -w * 0.3, y: h * (y - tall / 2), w: w * 1.6, h: h * tall });
    yield;
  }
  return parts;
}

/** Leaves at every distance, spread over the move so that a few are always in sight. */
export function* scatterLeaves({ w, h, unit, narrow, dpr }) {
  const rand = seeded(907);
  const count = narrow ? 18 : 28;
  const leaves = [];
  for (let i = 0; i < count; i++) {
    // Every fourth comes close, and every other one of those passes right by the eye.
    const close = i % 4 === 1;
    const brushing = i % 8 === 5;
    // All go by while the fall is quick, and are out of sight before the eye comes to rest.
    const at = 0.13 + 0.5 * ((i + rand() * 0.7) / count);
    // The later ones hang back more, or the slowing eye would never leave them behind.
    const own = 1 - 0.45 * smooth((at - 0.45) / 0.15);
    const d = brushing ? 0.27 + rand() * 0.05 : close ? 0.36 + rand() * 0.12 : 0.6 + rand() * rand() * 1.5;
    // Either side in turn; the close ones keep off the very middle.
    const side = (close ? i >> 2 : i) % 2 ? 1 : -1;
    const off = close ? 0.2 + rand() * 0.2 : 0.05 + rand() * 0.42;
    const size = (unit * (close ? 0.052 + rand() * 0.014 : 0.034 + rand() * 0.016)) / d;
    // The close ones are gone too quickly to need every detail.
    const px = Math.min(224, Math.ceil((size * Math.min(dpr, 1.5) * (close ? 0.75 : 1)) / 16) * 16);
    const kind = Math.floor(rand() * 12);
    leaves.push({
      canvas: createLargeLeaf(kind, px),
      at, d,
      x: w * (0.5 + side * off) - size / 2,
      y: h * (0.3 + rand() * 0.4) - size / 2,
      w: size,
      h: size,
      // A falling leaf goes part of the way with the eye, so it can be followed.
      along: (close ? 0.6 : 0.2 + rand() * 0.2) * own,
      fall: h * (0.1 + rand() * 0.1) * own, // px a second, at its own distance
      sway: size * (0.3 + rand() * 0.5),
      turn: [rand() * 6.3, (rand() - 0.5) * 3.4],
      tip: [rand() * 6.3, 1.6 + rand() * 2],
      streak: close ? 0.35 : 0.6, // how far speed draws it out
      alpha: d > 1.3 ? 0.62 : 0.95,
    });
    yield;
  }
  return leaves;
}
