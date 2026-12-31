// Everything that moves: one wind, and the leaves it carries.
//
// back  canvas: the painted tree (static), the leaves hanging from it, the far and middle falls.
// front canvas: the near leaves.
// Neither is wiped whole. Each leaf's old patch is restored from the painting,
// so the tree is never repainted after the first frame.

const TAU = Math.PI * 2;
const PAPER = '#f2ece0';
const MAX_STEP = 1 / 20; // seconds; longer gaps are treated as this long

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a, b, v) => {
  const k = clamp01((v - a) / (b - a));
  return k * k * (3 - 2 * k);
};

// --- Noise -----------------------------------------------------------------------------------
// Hashed lattice rather than a table, so it never repeats within a visit.

function lattice(i, j) {
  let n = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}

/** Smooth 2D value noise, -1..1. */
function noise(x, y) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = lattice(i, j);
  const b = lattice(i + 1, j);
  const c = lattice(i, j + 1);
  const d = lattice(i + 1, j + 1);
  const top = a + (b - a) * u;
  return top + (c + (d - c) * u - top) * v;
}

function seededRandom(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let n = Math.imul(s ^ (s >>> 15), 1 | s);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Wind ------------------------------------------------------------------------------------
// Positions are in units of layout.unit, time in seconds. Negative blows left, away from the
// trunk. A calm breeze sits near -0.2; a strong gust reaches about -1.

/** Strength 0..1 of the gusts, which roll across the screen from right to left. */
function gustAt(x, y, t) {
  const spell = smoothstep(-0.35, 0.45, noise(t * 0.085, 7.5)); // windy spells, then lulls
  if (spell === 0) return 0;
  return spell * smoothstep(0.05, 0.75, noise(x * 1.05 + y * 0.25 + t * 0.52, t * 0.06 + 31.5));
}

function windAt(x, y, t, gust) {
  const breeze = -0.2 + 0.2 * noise(x * 0.7 + t * 0.13, t * 0.11 + 3.3);
  const eddy = 0.13 * noise(x * 2.3 + t * 0.6, y * 1.6 + t * 0.27 + 57.1);
  const ripple = 0.35 * gust * noise(x * 4.5 + t * 2.4, t * 0.5 + 83.7);
  return breeze + eddy - 0.75 * gust + ripple;
}

// --- Leaf images -----------------------------------------------------------------------------

/** Copies a sprite at about its drawn size (so small leaves do not shimmer), veiled with paper. */
function bakeSprite(source, px, veil) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, px, px);
  if (veil > 0) {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.globalAlpha = veil;
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, px, px);
  }
  return canvas;
}

function bakeSet(sprites, size, dpr, veil) {
  const px = Math.max(8, Math.ceil(size * dpr));
  return sprites.map((s) => ({
    face: bakeSprite(s.canvas, px, veil),
    under: bakeSprite(s.canvas, px, veil + 0.14), // the paler underside, seen as it turns over
  }));
}

/**
 * Reads a sprite's shape, in sprite widths: x, y is where the stalk ends (its lowest inked
 * point, from the centre) and width is how much of the sprite the leaf spans.
 */
function measureSprite({ canvas }) {
  const n = 64;
  const probe = document.createElement('canvas');
  probe.width = probe.height = n;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, n, n);
  const { data } = ctx.getImageData(0, 0, n, n);
  const shape = { x: 0, y: 0.47, width: 1 };
  let found = false;
  let left = n;
  let right = 0;
  for (let y = n - 1; y >= 0; y--) {
    let sum = 0;
    let count = 0;
    for (let x = 0; x < n; x++) {
      if (data[(y * n + x) * 4 + 3] <= 90) continue;
      sum += x + 0.5;
      count++;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
    }
    if (count && !found) {
      found = true;
      shape.x = sum / count / n - 0.5;
      shape.y = (y + 0.5) / n - 0.5;
    }
  }
  if (found) shape.width = (right - left) / n;
  return shape;
}

/** How wide a leaf looks at this tilt, signed: negative shows the underside. Never paper-thin. */
function foreshorten(tilt) {
  const c = Math.cos(tilt);
  return (c < 0 ? -1 : 1) * Math.sqrt(c * c * 0.97 + 0.03);
}

// --- Depth and character ---------------------------------------------------------------------
// Sizes and speeds are fractions of layout.unit; speeds per second.

const FAR = 0;
const MIDDLE = 1;
const NEAR = 2;

const PLANES = [
  { size: [0.0125, 0.0175], speed: [0.033, 0.046], windage: [0.05, 0.08], veil: 0.4, wide: 9, narrow: 5 },
  { size: [0.02, 0.028], speed: [0.052, 0.076], windage: [0.085, 0.135], veil: 0.05, wide: 14, narrow: 8 },
  { size: [0.043, 0.057], speed: [0.1, 0.132], windage: [0.1, 0.15], veil: 0, wide: 4, narrow: 2 },
];

const ROCK = 0; // glides from side to side, stalling at each end
const SPIRAL = 1; // winds down round a slow helix
const TUMBLE = 2; // turns over and over, carried off to one side
const SLIP = 3; // slides down nearly edge-on

// Where leaves rest in the still frame: x and y as fractions of the screen, then the plane.
const STILL_WIDE = [
  [0.795, 0.4, MIDDLE], [0.205, 0.44, FAR], [0.925, 0.52, FAR], [0.085, 0.53, MIDDLE],
  [0.765, 0.565, NEAR], [0.7, 0.7, FAR], [0.625, 0.69, MIDDLE], [0.215, 0.6, FAR],
  [0.15, 0.7, NEAR], [0.545, 0.765, FAR], [0.44, 0.735, MIDDLE], [0.345, 0.8, FAR],
  [0.29, 0.71, MIDDLE], [0.93, 0.68, MIDDLE], [0.385, 0.875, NEAR], [0.04, 0.4, FAR],
];
const STILL_NARROW = [
  [0.07, 0.42, FAR], [0.74, 0.61, MIDDLE], [0.52, 0.605, FAR], [0.6, 0.7, NEAR],
  [0.3, 0.63, MIDDLE], [0.12, 0.66, FAR], [0.4, 0.755, FAR], [0.22, 0.77, MIDDLE],
  [0.09, 0.82, MIDDLE], [0.47, 0.85, MIDDLE],
];

const ON_NONE = 0;
const ON_BACK = 1;
const ON_FRONT = 2;

// --- Motion ----------------------------------------------------------------------------------

export function createMotion({ back, front, layout, tree, sprites, reduced }) {
  const { w, h, dpr, unit, narrow, clear } = layout;
  const pxW = Math.round(w * dpr);
  const pxH = Math.round(h * dpr);
  const backCtx = back.getContext('2d');
  const frontCtx = front.getContext('2d');

  // The still frame is composed, so it is the same every time; the live one never is.
  const random = seededRandom(reduced ? 11 : (Math.random() * 2 ** 31) | 0);
  const between = (a, b) => a + (b - a) * random();
  const either = () => (random() < 0.5 ? -1 : 1);

  let time = reduced ? 40 : random() * 4000;

  // ---- Pointer: a hand passing through the air. Only its movement is felt, never its place.

  const hand = { x: 0, y: 0, vx: 0, vy: 0, at: 0, felt: false };
  const handReach = unit * 0.16;

  function onPointer(e) {
    if (e.pointerType === 'touch') return;
    const gap = (e.timeStamp - hand.at) / 1000;
    if (gap > 0 && gap < 0.12) {
      // In units per second, held to a gentle wave however fast the mouse is thrown.
      const vx = (e.clientX - hand.x) / unit / Math.max(gap, 0.008);
      const vy = (e.clientY - hand.y) / unit / Math.max(gap, 0.008);
      const hold = 1 / (1 + Math.hypot(vx, vy));
      hand.vx += (vx * hold - hand.vx) * 0.3;
      hand.vy += (vy * hold - hand.vy) * 0.3;
      hand.felt = true;
    }
    hand.x = e.clientX;
    hand.y = e.clientY;
    hand.at = e.timeStamp;
  }

  function stepHand(dt) {
    if (!hand.felt) return;
    const fade = Math.exp(-dt * 2.6);
    hand.vx *= fade;
    hand.vy *= fade;
    hand.felt = Math.abs(hand.vx) + Math.abs(hand.vy) > 0.004;
  }

  /** 0..1, how closely the hand passes a point. */
  function handNear(x, y) {
    if (!hand.felt) return 0;
    const dx = x - hand.x;
    const dy = y - hand.y;
    const k = 1 - (dx * dx + dy * dy) / (handReach * handReach);
    return k > 0 ? k * k : 0;
  }

  // ---- Leaves on the tree

  const shapes = sprites.map(measureSprite);
  const hung = (tree.hanging || []).filter((p) => p.size > 0);
  const hungMax = hung.reduce((m, p) => Math.max(m, p.size), 0);
  const hungImages = hung.length ? bakeSet(sprites, hungMax, dpr, 0) : null;

  const hanging = hung.map((p) => {
    const kind = Math.abs(Math.round(p.sprite || 0)) % sprites.length;
    return {
      x: p.x, y: p.y, size: p.size, rot: p.rot, kind,
      alpha: p.alpha ?? 1,
      image: hungImages[kind],
      stalk: shapes[kind],
      hold: -Math.cos(p.rot), // how squarely a side wind takes it: 1 hanging, -1 upright
      phase: random() * TAU,
      rate: between(5.2, 9.5), // tremble
      sail: between(0.35, 0.85), // how far the wind leans it
      spring: between(3.2, 6.5),
      sway: 0, swaySpeed: 0,
      twist: 0,
      grown: 1, regrowAt: 0,
      on: ON_NONE, rx: 0, ry: 0, rs: 0,
    };
  });
  let bare = 0; // twigs waiting for a new leaf
  const mostBare = Math.min(12, Math.floor(hanging.length * 0.1));

  function stepHanging(dt) {
    for (let i = 0; i < hanging.length; i++) {
      const l = hanging[i];
      if (l.grown < 1) {
        if (time < l.regrowAt) continue;
        l.grown = Math.min(1, l.grown + dt / 9);
        if (l.grown === 1) bare--;
      }
      const x = l.x / unit;
      const y = l.y / unit;
      const gust = gustAt(x, y, time);
      let pull = windAt(x, y, time, gust);
      const near = handNear(l.x, l.y);
      if (near) pull += hand.vx * near * 1.1;

      const beat = Math.sin(time * l.rate + l.phase) + 0.6 * Math.sin(time * l.rate * 1.63 + l.phase * 2.7);
      const lean = l.hold * -pull * l.sail;
      const aim = lean / (1 + 0.8 * Math.abs(lean)) + beat * (0.035 + 0.13 * gust);
      l.swaySpeed += ((aim - l.sway) * l.spring * l.spring - l.swaySpeed * l.spring * 0.75) * dt;
      l.sway += l.swaySpeed * dt;
      l.twist = (0.3 + 0.55 * gust) * Math.sin(time * l.rate * 0.37 + l.phase * 1.9) + 0.35 * l.sway;
    }
  }

  // ---- Falling leaves

  const images = PLANES.map((p) => bakeSet(sprites, unit * p.size[1], dpr, p.veil));
  // Slim leaves read well small, but up close they lose their likeness.
  const broad = images[NEAR].filter((_, i) => shapes[i].width > 0.45);
  if (broad.length) images[NEAR] = broad;
  // A wide, short window shows more leaves; a small one fewer.
  const room = narrow ? 1 : Math.max(0.8, Math.min(1.15, w / 1440));
  const wanted = PLANES.map((p) => (narrow ? p.narrow : Math.round(p.wide * room)));
  const target = wanted[FAR] + wanted[MIDDLE] + wanted[NEAR];
  const capacity = target + 8;
  const aloft = [0, 0, 0];

  // Near leaves let go beside the title, not above it.
  const anchors = tree.anchors || [];
  const gap = unit * 0.05;
  const beside = anchors.filter((a) => a.x > clear.x + clear.w + gap || a.x < clear.x - gap);
  const nearAnchors = beside.length ? beside : anchors;

  const leaves = Array.from({ length: capacity }, () => ({
    alive: false,
    plane: FAR,
    kind: ROCK,
    behind: false, // passes behind the ink of the tree
    image: null,
    x: 0, y: 0, vx: 0, vy: 0,
    size: 0, speed: 0, windage: 0, drift: 0,
    side: 1, // which way it winds, tumbles or slips
    hang: 0, age: 0, alpha: 1, whole: false,
    swing: 0, swingRate: 0, reach: 0,
    axis: 0, axisRate: 0, turn: 0, turnRate: 0, tilt: 0, tiltRate: 0, rock: 0,
    buoyant: false, loft: 0, loftFor: 1, rest: 0,
    seed: 0,
    // where it was last painted, in device pixels
    on: ON_NONE, rx: 0, ry: 0, rs: 0,
  }));

  let untilNext = 0;

  /** Twigs crowd in places; this spreads the falls across the screen, leaning upwind. */
  function pickAnchor(from) {
    const wish = w * (0.08 + 1.05 * Math.pow(random(), 0.85));
    let best = from[(random() * from.length) | 0];
    for (let i = 0; i < 5; i++) {
      const other = from[(random() * from.length) | 0];
      if (Math.abs(other.x - wish) < Math.abs(best.x - wish)) best = other;
    }
    return best;
  }

  /** The plane shortest of leaves is the likeliest to get the next one. */
  function pickPlane() {
    let sum = 0;
    const short = [0, 0, 0];
    for (let p = FAR; p <= NEAR; p++) {
      short[p] = Math.max(0, wanted[p] - aloft[p]) / wanted[p] * Math.sqrt(wanted[p]);
      sum += short[p];
    }
    if (!sum) return random() < 0.5 ? FAR : MIDDLE;
    let pick = random() * sum;
    for (let p = FAR; p < NEAR; p++) if ((pick -= short[p]) < 0) return p;
    return NEAR;
  }

  function pickKind(plane) {
    const r = random();
    if (plane === NEAR) return r < 0.45 ? ROCK : r < 0.8 ? SPIRAL : TUMBLE;
    // Far leaves are too small to be seen edge-on.
    if (plane === FAR) return r < 0.42 ? ROCK : r < 0.75 ? SPIRAL : TUMBLE;
    return r < 0.34 ? ROCK : r < 0.58 ? SPIRAL : r < 0.8 ? TUMBLE : SLIP;
  }

  function release() {
    let leaf = null;
    for (let i = 0; i < capacity && !leaf; i++) {
      // A free slot whose last patch still needs restoring is fine: `on` is kept.
      if (!leaves[i].alive) leaf = leaves[i];
    }
    if (!leaf) return;

    const plane = pickPlane();
    let twig = null;
    if (plane === MIDDLE && bare < mostBare && random() < 0.4) {
      const l = pickAnchor(hanging);
      if (l.grown === 1) twig = l;
    }
    if (!twig && !anchors.length) return;

    const p = PLANES[plane];
    const depth = random(); // 0 farther, 1 closer, within its own plane
    const kind = pickKind(plane);
    const within = ([a, b]) => unit * (a + (b - a) * depth);

    leaf.alive = true;
    leaf.plane = plane;
    leaf.kind = kind;
    leaf.behind = plane === FAR;
    leaf.vx = leaf.vy = 0;
    leaf.size = within(p.size);
    leaf.speed = within(p.speed) * between(0.86, 1.16) * (kind === SPIRAL ? 0.9 : kind === ROCK ? 1 : 1.18);
    leaf.windage = unit * between(p.windage[0], p.windage[1]);
    // Some hold their own course a little against the breeze.
    leaf.drift = leaf.speed * between(-0.45, 0.4);
    leaf.side = either();
    leaf.age = 0;
    leaf.swing = random() * TAU;
    leaf.swingRate = TAU / (kind === SPIRAL ? between(2.4, 4.2) : between(2.2, 4));
    leaf.reach = kind === SPIRAL ? between(0.55, 1.05) : kind === ROCK ? between(0.8, 1.45) : between(0.12, 0.35);
    leaf.axisRate = kind === TUMBLE ? between(-0.35, 0.35) : between(-0.5, 0.5);
    leaf.turnRate = kind === SPIRAL ? leaf.side * leaf.swingRate * between(0.35, 0.8) : between(-0.45, 0.45);
    leaf.tiltRate = kind === TUMBLE ? leaf.side * between(2.6, 5.2) : between(0.15, 0.5) * either();
    leaf.rock = 0;
    leaf.buoyant = random() < 0.4;
    leaf.loft = 0;
    leaf.rest = between(1, 6);
    leaf.seed = random() * 1000;

    if (twig) {
      // It leaves exactly as it hung: same image, size, angle and place.
      const rot = twig.rot + twig.sway;
      leaf.whole = true;
      leaf.image = twig.image;
      leaf.size = twig.size;
      leaf.alpha = twig.alpha;
      leaf.hang = 0;
      leaf.axis = rot - TAU / 4;
      leaf.turn = TAU / 4;
      leaf.tilt = twig.twist;
      const sx = -twig.stalk.x * foreshorten(twig.twist) * twig.size;
      const sy = -twig.stalk.y * twig.size;
      leaf.x = twig.x + sx * Math.cos(rot) - sy * Math.sin(rot);
      leaf.y = twig.y + sx * Math.sin(rot) + sy * Math.cos(rot);
      twig.grown = 0;
      twig.regrowAt = time + between(18, 50);
      bare++;
    } else {
      const anchor = pickAnchor(plane === NEAR ? nearAnchors : anchors);
      leaf.whole = false;
      leaf.image = images[plane][(random() * images[plane].length) | 0];
      leaf.alpha = 1;
      leaf.hang = between(0.7, 1.6);
      leaf.axis = random() * TAU;
      leaf.turn = random() * TAU;
      leaf.tilt = between(-0.5, 0.5);
      leaf.x = anchor.x;
      leaf.y = anchor.y;
    }
  }

  function stepLeaf(l, dt) {
    l.age += dt;
    const x = l.x / unit;
    const y = l.y / unit;
    const gust = gustAt(x, y, time);
    const wind = windAt(x, y, time, gust);

    // Still on the twig: it trembles, more in a gust.
    if (l.age < l.hang) {
      l.turn += Math.sin(time * 9 + l.seed) * (0.15 + 0.7 * gust) * dt;
      return;
    }

    const loose = smoothstep(0, 1.5, l.age - l.hang); // eases away as it lets go
    if (l.alpha < 1) l.alpha = Math.min(1, l.alpha + dt * 0.4);
    const mood = noise(l.seed, time * 0.35); // -1..1, so no leaf keeps one manner all the way
    const near = handNear(l.x, l.y);

    l.swing += l.swingRate * (0.95 + 0.3 * mood + 0.45 * gust) * dt * loose;
    const wave = Math.cos(l.swing);

    // What the leaf does by itself: sideways and downward, as multiples of its own speed.
    let across;
    let sink;
    let rockAim = 0; // extra tilt that follows the movement
    const wide = 0.75 + 0.35 * mood;
    if (l.kind === ROCK) {
      // Fastest in mid-glide; at each end of a swing it stalls and almost hangs.
      across = wave * wide * l.reach * 1.25;
      sink = 1 + (0.3 + 1.15 * wave * wave - 1) * wide;
      rockAim = 0.8 * Math.sin(l.swing) * Math.min(1.1, l.reach);
    } else if (l.kind === SPIRAL) {
      across = wave * l.reach * wide * 1.15;
      sink = 0.95 + 0.3 * Math.sin(l.swing) * l.reach; // the far side of each ring
      rockAim = 0.65 + 0.2 * Math.sin(l.swing * 0.5 + l.seed);
    } else if (l.kind === TUMBLE) {
      across = l.side * (0.35 + 0.25 * mood) + wave * l.reach;
      sink = 0.85 + 0.35 * Math.abs(Math.cos(l.tilt)); // each turn checks it, then drops it
    } else {
      // Slides one way, eases, and now and then slides back.
      across = l.side * 1.05 * Math.sin(l.swing * 0.42 + 2.2 * mood) + wave * l.reach * 0.4;
      sink = 1.1 + 0.2 * mood;
      rockAim = 0.14 * wave;
    }

    let push = wind * l.windage + l.drift;
    if (l.plane === NEAR) push += steer(l);
    if (near) push += hand.vx * near * unit * 0.14;
    l.vx += (push - l.vx) * Math.min(1, dt * 1.7);

    // A strong gust can pick a light leaf up for a moment before letting it go on.
    l.rest -= dt;
    if (l.buoyant && l.loft <= 0 && l.rest <= 0 && gust > 0.34 && loose === 1) {
      l.loft = l.loftFor = between(1.3, 2.4);
      l.rest = l.loft + between(5, 12);
    }
    let rise = Math.min(0.45, 0.5 * gust) * sink * l.speed;
    if (l.loft > 0) {
      l.loft -= dt;
      const swell = Math.sin(Math.PI * clamp01(1 - l.loft / l.loftFor));
      rise += swell * swell * (sink * l.speed * 0.6 + unit * 0.05);
    }
    if (near) rise -= hand.vy * near * unit * 0.09;
    l.vy += (rise - l.vy) * Math.min(1, dt * 3);

    const goX = l.vx + across * l.speed;
    const goY = l.speed * sink - l.vy;
    l.x += goX * dt * loose;
    l.y += goY * dt * loose;

    const stir = (0.7 + 0.3 * mood + 1.2 * gust + 2 * near * (Math.abs(hand.vx) + Math.abs(hand.vy)))
      * loose;
    if (l.kind === SLIP) {
      // Lies along its path, like a knife through water, with its face all but hidden.
      const heading = Math.atan2(goY, goX);
      const off = ((((heading - l.axis) % Math.PI) + Math.PI * 1.5) % Math.PI) - Math.PI / 2;
      l.axis += off * Math.min(1, dt * 2.2) * loose;
      const flat = 1.27 + 0.17 * Math.sin(time * 0.9 + l.seed);
      l.tilt += (flat - l.tilt) * Math.min(1, dt * 1.6) * loose;
    } else {
      l.axis += l.axisRate * stir * dt;
      l.tilt += l.tiltRate * (l.kind === TUMBLE ? 0.7 * loose + 0.3 * stir : stir) * dt;
    }
    l.turn += (l.turnRate + (l.kind === ROCK ? 0.5 * wave * l.reach : 0)) * stir * dt;
    l.rock += (rockAim * loose - l.rock) * Math.min(1, dt * 5);

    const r = l.size;
    if (l.y > h + r || l.x < -2 * r || l.x > w + unit * 0.3) l.alive = false;
  }

  /** A light sideways draught that parts near leaves around the title. */
  function steer(l) {
    const reach = unit * 0.14;
    const cx = clear.x + clear.w / 2;
    const inX = clear.w / 2 + reach - Math.abs(l.x - cx);
    if (inX <= 0 || l.y > clear.y + clear.h + reach) return 0;
    return (l.x < cx ? -1 : 1) * unit * 0.075 * Math.min(1, inX / reach);
  }

  function stepLeaves(dt) {
    aloft[FAR] = aloft[MIDDLE] = aloft[NEAR] = 0;
    for (let i = 0; i < capacity; i++) {
      const l = leaves[i];
      if (!l.alive) continue;
      stepLeaf(l, dt);
      if (l.alive && l.y < h) aloft[l.plane]++;
    }
    untilNext -= dt;
    if (untilNext <= 0) {
      release();
      // Aim for a steady number in the air, with uneven gaps, a little quicker in a gust.
      const count = aloft[FAR] + aloft[MIDDLE] + aloft[NEAR];
      const gust = gustAt((w * 0.6) / unit, 0.2, time);
      const need = Math.max(0.25, 1 + (2.5 * (target - count)) / target) * (0.85 + 0.6 * gust);
      untilNext = ((14 / target) * between(0.35, 1.65)) / need;
    }
  }

  // ---- Painting

  function erase(l) {
    if (l.on === ON_FRONT) {
      frontCtx.clearRect(l.rx, l.ry, l.rs, l.rs);
    } else if (l.on === ON_BACK) {
      // Clip to the painting: some browsers rescale when the source overruns.
      const x0 = Math.max(0, l.rx);
      const y0 = Math.max(0, l.ry);
      const rw = Math.min(pxW, l.rx + l.rs) - x0;
      const rh = Math.min(pxH, l.ry + l.rs) - y0;
      if (rw > 0 && rh > 0) {
        backCtx.clearRect(x0, y0, rw, rh);
        backCtx.drawImage(tree.canvas, x0, y0, rw, rh, x0, y0, rw, rh);
      }
    }
    l.on = ON_NONE;
  }

  function overText(l) {
    const r = l.size * 0.75 + 4;
    return l.x + r > clear.x && l.x - r < clear.x + clear.w
      && l.y + r > clear.y && l.y - r < clear.y + clear.h;
  }

  /**
   * Lays a flat leaf tilted in space: squashed across `axis`, turned in its own plane.
   * x and y are its centre and scale its width, in device pixels. Remembers the patch on l.
   */
  function stamp(l, on, x, y, scale, axis, tilt, turn) {
    const ctx = on === ON_FRONT ? frontCtx : backCtx;
    const squash = foreshorten(tilt);
    const ca = Math.cos(axis) * scale;
    const sa = Math.sin(axis) * scale;
    const cb = Math.cos(turn);
    const sb = Math.sin(turn);
    ctx.setTransform(
      ca * cb - sa * squash * sb, sa * cb + ca * squash * sb,
      -ca * sb - sa * squash * cb, -sa * sb + ca * squash * cb,
      x, y,
    );
    ctx.drawImage(squash < 0 ? l.image.under : l.image.face, -0.5, -0.5, 1, 1);

    const reach = scale * 0.7072 + 2;
    l.on = on;
    l.rx = Math.floor(x - reach);
    l.ry = Math.floor(y - reach);
    l.rs = Math.ceil(reach * 2) + 1;
  }

  function drawHanging(l) {
    if (l.grown <= 0.004) return;
    const grown = l.grown * l.grown * (3 - 2 * l.grown);
    const scale = l.size * dpr * (0.25 + 0.75 * grown);
    const rot = l.rot + l.sway;
    // The stalk stays on the twig; the leaf swings round it.
    const sx = -l.stalk.x * foreshorten(l.twist) * scale;
    const sy = -l.stalk.y * scale;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    backCtx.globalAlpha = l.alpha * Math.min(1, grown * 2);
    stamp(l, ON_BACK, l.x * dpr + sx * c - sy * s, l.y * dpr + sx * s + sy * c, scale, rot - TAU / 4, l.twist, TAU / 4);
  }

  function drawLeaf(l) {
    const born = l.whole ? 1 : smoothstep(0, l.hang, l.age);
    if (born <= 0.004) return;
    // A near leaf that strays towards the title changes canvas and passes behind the words.
    const on = l.plane === NEAR && !overText(l) ? ON_FRONT : ON_BACK;
    const ctx = on === ON_FRONT ? frontCtx : backCtx;
    ctx.globalAlpha = born * l.alpha;
    if (l.behind) ctx.globalCompositeOperation = 'destination-over';
    stamp(l, on, l.x * dpr, l.y * dpr, l.size * dpr * (0.55 + 0.45 * born), l.axis, l.tilt + l.rock, l.turn);
    if (l.behind) ctx.globalCompositeOperation = 'source-over';
  }

  function resetContext(ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  function drawPlane(plane) {
    for (let i = 0; i < capacity; i++) if (leaves[i].alive && leaves[i].plane === plane) drawLeaf(leaves[i]);
  }

  function paint() {
    resetContext(backCtx);
    resetContext(frontCtx);
    // Every old patch goes before anything new is laid down, so overlapping leaves stay whole.
    for (let i = 0; i < hanging.length; i++) erase(hanging[i]);
    for (let i = 0; i < capacity; i++) erase(leaves[i]);

    for (let i = 0; i < hanging.length; i++) drawHanging(hanging[i]);
    drawPlane(FAR);
    drawPlane(MIDDLE);
    drawPlane(NEAR);
  }

  /** Sizes both canvases and lays the painted tree down once. */
  function prepare() {
    back.width = front.width = pxW; // also clears them
    back.height = front.height = pxH;
    backCtx.drawImage(tree.canvas, 0, 0);
    for (const l of leaves) l.on = ON_NONE;
    for (const l of hanging) l.on = ON_NONE;
  }

  function step(dt) {
    time += dt;
    stepHand(dt);
    stepHanging(dt);
    stepLeaves(dt);
  }

  // ---- Loop

  let running = false;
  let request = 0;
  let last = 0;

  function frame(now) {
    request = requestAnimationFrame(frame);
    // The first frame after a start or a pause only sets the clock.
    const dt = last ? Math.min(MAX_STEP, Math.max(0, (now - last) / 1000)) : 0;
    last = now;
    if (dt > 0) {
      step(dt);
      paint();
    }
  }

  function resume() {
    if (request || document.hidden) return;
    last = 0;
    request = requestAnimationFrame(frame);
  }

  function pause() {
    cancelAnimationFrame(request);
    request = 0;
  }

  const onVisibility = () => (document.hidden ? pause() : resume());

  // Let the air fill before anyone looks; the hanging leaves need only the last few seconds.
  for (let i = 0; i < 30 * 20; i++) {
    time += 1 / 20;
    stepLeaves(1 / 20);
    if (i >= 26 * 20) {
      stepHanging(1 / 20);
    }
  }

  // The still frame is composed: a few leaves on one long falling diagonal, clear of the title.
  if (reduced) {
    const places = narrow ? STILL_NARROW : STILL_WIDE;
    leaves.forEach((l, i) => {
      l.alive = l.alive && i < places.length;
      if (!l.alive) return;
      const [x, y, plane] = places[i];
      const depth = random();
      const { size } = PLANES[plane];
      l.x = x * w;
      l.y = y * h;
      l.plane = plane;
      l.behind = plane === FAR;
      l.size = unit * (size[0] + (size[1] - size[0]) * depth);
      l.image = images[plane][(random() * images[plane].length) | 0];
      l.tilt = between(-0.95, 0.95);
      l.rock = 0;
      l.alpha = 1;
      l.whole = true;
    });
  }

  return {
    start() {
      if (running) return;
      running = true;
      prepare();
      paint();
      if (reduced) return;
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pointermove', onPointer, { passive: true });
      resume();
    },
    stop() {
      running = false;
      hand.vx = hand.vy = 0;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onPointer);
      pause();
    },
  };
}
