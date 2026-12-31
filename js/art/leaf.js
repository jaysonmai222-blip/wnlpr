// Crimson leaves, brushed one lobe at a time. Drawn once to small sprites, then reused.

const SIZE = 128;
const STALK = 61;

/** Small seeded random, so the painting is the same on every visit. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Lobe angles are measured from the leaf's own axis; lengths are fractions of the longest lobe.
const MAPLE7 = [[-2.15, 0.42], [-1.4, 0.72], [-0.68, 0.94], [0, 1], [0.7, 0.9], [1.45, 0.7], [2.2, 0.38]];
const MAPLE5 = [[-1.65, 0.55], [-0.8, 0.88], [0.04, 1], [0.86, 0.82], [1.7, 0.5]];
const MAPLE3 = [[-1.0, 0.72], [0.05, 1], [0.95, 0.66]];
const TORN = [[-1.5, 0.7], [-0.7, 0.98], [0.1, 0.86], [1.05, 0.5]];

// squash foreshortens the leaf, as if it were seen turning in the air; skew tips it sideways.
// full sets how broad the lobes are.
const VARIANTS = [
  { lobes: MAPLE7, squash: 1, tone: ['#8e1b1f', '#6f1216'] },
  { lobes: MAPLE5, squash: 0.9, tone: ['#a02624', '#7a1519'] },
  { lobes: MAPLE7, squash: 0.62, tone: ['#841a1d', '#661014'] },
  { lobes: MAPLE5, squash: 1, tone: ['#8e1b1f', '#741317'] },
  { lobes: TORN, squash: 0.85, tone: ['#a82a28', '#821a1d'] },
  { lobes: MAPLE7, squash: 0.82, tone: ['#9a2223', '#701216'] },
  { lobes: MAPLE5, squash: 0.45, tone: ['#7a1519', '#5f0f13'] },
  { lobes: null, squash: 1, tone: ['#8e1b1f', '#6a1115'] },
  { lobes: MAPLE5, squash: 0.8, skew: 0.28, full: 1.25, tone: ['#a42725', '#7d171a'] },
  { lobes: MAPLE7, squash: 0.9, skew: -0.22, full: 0.8, tone: ['#871a1d', '#6f1216'] },
  { lobes: MAPLE3, squash: 0.9, full: 1.2, tone: ['#a82a28', '#8e1b1f'] },
  { lobes: null, squash: 0.62, skew: 0.2, tone: ['#9a2223', '#741317'] },
];

export function createLeafSprites() {
  return VARIANTS.map((variant, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    paintLeaf(canvas.getContext('2d'), variant, seeded(411 + i * 97));
    // Where the stalk ends, as a fraction of the sprite: the point a hanging leaf swings from.
    return { canvas, w: SIZE, h: SIZE, stalk: { x: 0.5, y: 0.5 + STALK / SIZE } };
  });
}

/** One leaf at a larger size, for those that pass close to the eye. */
export function createLargeLeaf(index, size) {
  const i = index % VARIANTS.length;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.scale(size / SIZE, size / SIZE);
  paintLeaf(ctx, VARIANTS[i], seeded(411 + i * 97));
  return canvas;
}

function paintLeaf(ctx, { lobes, squash, skew = 0, full = 1, tone }, rand) {
  ctx.translate(SIZE / 2, SIZE / 2);
  ctx.transform(squash, 0, 0, 1, 0, 0);
  // Tipped about the stalk's end, which stays put.
  ctx.transform(1, 0, skew, 1, -skew * STALK, 0);
  ctx.lineCap = 'round';

  if (!lobes) {
    paintLobe(ctx, 0, 54, -0.12, 104, 21, tone, rand);
    stalk(ctx, -4, 46, 0, STALK, tone[1]);
    return;
  }
  // The palm of the leaf sits low, so the lobes fill the sprite.
  const oy = 16;
  const reach = 70;
  // Outer lobes first; the middle one is laid over them.
  const order = [...lobes].sort((a, b) => a[1] - b[1]);
  for (const [angle, length] of order) {
    const a = angle + (rand() - 0.5) * 0.16;
    paintLobe(ctx, 0, oy, a, reach * length * (0.93 + rand() * 0.12), (8 + length * 6.5) * full, tone, rand);
  }
  ctx.fillStyle = tone[1];
  ctx.beginPath();
  ctx.ellipse(0, oy - 1, 8, 7, 0.3, 0, Math.PI * 2);
  ctx.fill();
  stalk(ctx, 0, oy, 0, STALK, tone[1], (rand() - 0.5) * 22);
}

function stalk(ctx, x0, y0, x1, y1, color, bow = 0) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(x0 + (x1 - x0) * 0.1 + bow, (y0 + y1) / 2, x1, y1);
  ctx.stroke();
}

/** One press of a loaded brush: narrow, swelling, drawn off to a point. */
function paintLobe(ctx, x, y, angle, length, half, [light, dark], rand) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const curl = (rand() - 0.5) * length * 0.16;
  const steps = 16;
  const left = [];
  const right = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Fullest a little below the middle, long fine tip.
    const body = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.85) * (1 - t * 0.35);
    const cx = curl * t * t;
    const nick = () => 1 + (rand() - 0.5) * 0.26;
    left.push([cx - half * body * nick(), -length * t]);
    right.push([cx + half * body * nick(), -length * t]);
  }
  const wash = ctx.createLinearGradient(0, 0, 0, -length);
  wash.addColorStop(0, dark);
  wash.addColorStop(0.55, light);
  wash.addColorStop(1, dark);
  ctx.fillStyle = wash;
  ctx.beginPath();
  ctx.moveTo(0, 2);
  for (const p of left) ctx.lineTo(p[0], p[1]);
  for (const p of right.reverse()) ctx.lineTo(p[0], p[1]);
  ctx.closePath();
  ctx.fill();

  // Pigment settles along one side; a dry hair or two lets the paper through on the other.
  ctx.clip();
  ctx.globalAlpha = 0.4;
  ctx.strokeStyle = dark;
  ctx.lineWidth = half * 0.55;
  ctx.beginPath();
  ctx.moveTo(half * 0.8, 0);
  ctx.quadraticCurveTo(half * 1.05, -length * 0.5, curl + 1, -length);
  ctx.stroke();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = 0.34;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-half * 0.35, -length * (0.3 + rand() * 0.1));
  ctx.quadraticCurveTo(-half * 0.45, -length * 0.55, curl * 0.6 - 1, -length * (0.72 + rand() * 0.15));
  ctx.stroke();
  ctx.restore();
}
