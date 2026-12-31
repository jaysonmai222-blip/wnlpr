// Everything that moves: one wind, the leaves it carries and the grass it bends.
//
// back  canvas: the painted tree (static) and the far leaves.
// front canvas: the near leaves and the grass.
// Neither is wiped whole. Each leaf's old patch is restored from the painting, and only the
// grass strip is redrawn, so the tree is never repainted after the first frame.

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
    under: bakeSprite(s.canvas, px, veil + 0.16), // the paler underside, seen as it turns over
  }));
}

// --- Motion ----------------------------------------------------------------------------------

const ON_NONE = 0;
const ON_BACK = 1;
const ON_FRONT = 2;

export function createMotion({ back, front, layout, tree, sprites, grass, reduced }) {
  const { w, h, dpr, unit, narrow, clear, ground } = layout;
  const pxW = Math.round(w * dpr);
  const pxH = Math.round(h * dpr);
  const backCtx = back.getContext('2d');
  const frontCtx = front.getContext('2d');

  // The still frame is composed, so it is the same every time; the live one never is.
  const random = seededRandom(reduced ? 11 : (Math.random() * 2 ** 31) | 0);
  const between = (a, b) => a + (b - a) * random();

  let time = reduced ? 40 : random() * 4000;

  // ---- Leaves

  const farMax = unit * 0.027;
  const nearMax = unit * 0.05;
  const farImages = bakeSet(sprites, farMax, dpr, 0.1);
  const nearImages = bakeSet(sprites, nearMax, dpr, 0);

  const target = narrow ? 17 : Math.max(29, Math.min(39, (35 * w) / 1440));
  const capacity = narrow ? 18 : 42;
  const nearTarget = narrow ? 2 : 5;

  // Near leaves let go beside the title, not above it.
  const anchors = tree.anchors;
  const gap = unit * 0.05;
  const beside = anchors.filter((a) => a.x > clear.x + clear.w + gap || a.x < clear.x - gap);
  const nearAnchors = beside.length ? beside : anchors;

  const leaves = Array.from({ length: capacity }, () => ({
    alive: false,
    near: false,
    behind: false, // passes behind the ink of the tree
    image: null,
    x: 0, y: 0, vx: 0,
    size: 0, speed: 0, windage: 0,
    hang: 0, age: 0,
    swing: 0, swingRate: 0, swingReach: 0,
    axis: 0, axisRate: 0, turn: 0, turnRate: 0, tilt: 0, tiltRate: 0,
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

  function release() {
    let leaf = null;
    let nearCount = 0;
    for (let i = 0; i < capacity; i++) {
      const l = leaves[i];
      if (l.alive) nearCount += l.near ? 1 : 0;
      // A free slot whose last patch still needs restoring is fine: `on` is kept.
      else if (!leaf) leaf = l;
    }
    if (!leaf || !anchors.length) return;

    const near = nearCount < nearTarget && random() < 0.25;
    const anchor = pickAnchor(near ? nearAnchors : anchors);
    const depth = random(); // 0 farther, 1 closer, within its own group

    leaf.alive = true;
    leaf.near = near;
    leaf.behind = !near && depth < 0.45;
    leaf.image = (near ? nearImages : farImages)[(random() * sprites.length) | 0];
    leaf.x = anchor.x;
    leaf.y = anchor.y;
    leaf.vx = 0;
    leaf.size = near ? nearMax * (0.68 + 0.32 * depth) : farMax * (0.52 + 0.48 * depth);
    leaf.speed = unit * (near ? 0.085 + 0.03 * depth : 0.05 + 0.022 * depth) * between(0.85, 1.2);
    leaf.windage = unit * (near ? between(0.06, 0.1) : between(0.08, 0.135));
    leaf.hang = between(0.7, 1.6);
    leaf.age = 0;
    leaf.swing = random() * TAU;
    leaf.swingRate = TAU / between(2.1, 3.8);
    leaf.swingReach = between(0.45, 1.25);
    leaf.axis = random() * TAU;
    leaf.axisRate = between(-0.5, 0.5);
    leaf.turn = random() * TAU;
    leaf.turnRate = between(-0.45, 0.45);
    leaf.tilt = between(-0.5, 0.5);
    leaf.tiltRate = between(0.25, 1.1) * (random() < 0.5 ? -1 : 1);
    leaf.seed = random() * 1000;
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
    const mood = noise(l.seed, time * 0.35); // drifts between gliding wide and sinking
    const wide = 0.55 + 0.45 * mood;
    const shelter = 1 - 0.75 * smoothstep(layout.grassTop, ground, l.y); // still air in the grass

    l.swing += l.swingRate * (0.9 + 0.4 * mood + 0.5 * gust) * dt * loose;
    const glide = Math.cos(l.swing);

    let push = wind * l.windage;
    if (l.near) push += steer(l);
    l.vx += (push * shelter - l.vx) * Math.min(1, dt * 1.7);

    // Fastest in mid-glide; at each end of a swing it stalls and almost hangs.
    const sink = 0.88 + (0.32 + 0.95 * glide * glide - 0.88) * wide;
    const lift = Math.min(0.55, 0.6 * gust);
    l.x += (l.vx + glide * wide * l.swingReach * l.speed * shelter) * dt * loose;
    l.y += l.speed * sink * (1 - lift) * dt * loose;

    const stir = (0.5 + 0.5 * wide + 1.6 * gust) * loose * shelter;
    l.axis += l.axisRate * stir * dt;
    l.turn += (l.turnRate + 0.5 * glide * l.swingReach) * stir * dt;
    l.tilt += l.tiltRate * stir * dt;

    const r = l.size;
    if (l.y > h + r || l.x < -2 * r || l.x > w + unit * 0.3) l.alive = false;
  }

  /** A light sideways draught that parts near leaves around the title. */
  function steer(l) {
    const reach = unit * 0.12;
    const cx = clear.x + clear.w / 2;
    const inX = clear.w / 2 + reach - Math.abs(l.x - cx);
    if (inX <= 0 || l.y > clear.y + clear.h + reach) return 0;
    return (l.x < cx ? -1 : 1) * unit * 0.055 * Math.min(1, inX / reach);
  }

  function stepLeaves(dt) {
    let count = 0;
    for (let i = 0; i < capacity; i++) {
      const l = leaves[i];
      if (!l.alive) continue;
      stepLeaf(l, dt);
      if (l.alive && l.y < ground) count++;
    }
    untilNext -= dt;
    if (untilNext <= 0) {
      release();
      // Aim for a steady number in the air, with uneven gaps, a little quicker in a gust.
      const gust = gustAt((w * 0.6) / unit, 0.2, time);
      const need = Math.max(0.25, 1 + (2 * (target - count)) / target) * (0.85 + 0.7 * gust);
      untilNext = ((14 / target) * between(0.35, 1.65)) / need;
    }
  }

  // ---- Grass

  const { blades } = grass;
  const bend = new Float32Array(blades.length);
  const bendSpeed = new Float32Array(blades.length);
  // Near leaves sink between the back row and the rows in front of it.
  let frontRows = blades.findIndex((b) => b.layer > 0);
  if (frontRows < 0) frontRows = blades.length;
  const tallest = blades.reduce((top, b) => Math.min(top, b.y - b.height * 1.12), layout.grassTop);
  const stripTop = Math.max(0, Math.floor((tallest - 6) * dpr));

  function stepGrass(dt) {
    for (let i = 0; i < blades.length; i++) {
      const b = blades[i];
      const x = b.x / unit;
      const gust = gustAt(x, 0.9, time);
      const flutter = 0.09 * (0.4 + gust) * noise(b.phase * 13.7 + i, time * 1.3);
      const pull = (windAt(x, 0.9, time, gust) + flutter) * (0.4 - 0.2 * b.stiffness);
      const aim = pull / (1 + 0.7 * Math.abs(pull)); // gives less the further it leans
      // A damped spring: stiff blades answer quickly, soft ones lag and swing past.
      const rate = 3 + 4 * b.stiffness;
      bendSpeed[i] += ((aim - bend[i]) * rate * rate - bendSpeed[i] * rate * 0.8) * dt;
      bend[i] += bendSpeed[i] * dt;
    }
  }

  // ---- Painting

  function eraseLeaves() {
    for (let i = 0; i < capacity; i++) {
      const l = leaves[i];
      if (l.on === ON_NONE) continue;
      if (l.on === ON_FRONT) {
        frontCtx.clearRect(l.rx, l.ry, l.rs, l.rs);
      } else {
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
  }

  function overText(l) {
    const r = l.size * 0.75;
    return l.x + r > clear.x && l.x - r < clear.x + clear.w
      && l.y + r > clear.y && l.y - r < clear.y + clear.h;
  }

  function drawLeaf(l) {
    const born = smoothstep(0, l.hang, l.age);
    if (born <= 0.004) return;

    // A near leaf that strays towards the title changes canvas and passes behind the words.
    const on = l.near && !overText(l) ? ON_FRONT : ON_BACK;
    const ctx = on === ON_FRONT ? frontCtx : backCtx;

    // A flat leaf tilted in space: squash across an axis that itself wanders.
    const tilt = l.tilt + 0.75 * Math.sin(l.swing) * l.swingReach * smoothstep(0, 1.5, l.age - l.hang);
    let squash = Math.cos(tilt);
    const image = squash < 0 ? l.image.under : l.image.face;
    squash = (squash < 0 ? -1 : 1) * Math.sqrt(squash * squash * 0.97 + 0.03); // never paper-thin

    const scale = l.size * dpr * (0.55 + 0.45 * born);
    const ca = Math.cos(l.axis) * scale;
    const sa = Math.sin(l.axis) * scale;
    const cb = Math.cos(l.turn);
    const sb = Math.sin(l.turn);
    const cx = l.x * dpr;
    const cy = l.y * dpr;

    ctx.globalAlpha = born;
    if (l.behind) ctx.globalCompositeOperation = 'destination-over';
    ctx.setTransform(
      ca * cb - sa * squash * sb, sa * cb + ca * squash * sb,
      -ca * sb - sa * squash * cb, -sa * sb + ca * squash * cb,
      cx, cy,
    );
    ctx.drawImage(image, -0.5, -0.5, 1, 1);
    if (l.behind) ctx.globalCompositeOperation = 'source-over';

    const reach = scale * 0.7072 + 2;
    l.on = on;
    l.rx = Math.floor(cx - reach);
    l.ry = Math.floor(cy - reach);
    l.rs = Math.ceil(reach * 2) + 1;
  }

  function resetContext(ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  function drawBlades(from, to) {
    frontCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    frontCtx.globalAlpha = 1;
    for (let i = from; i < to; i++) grass.drawBlade(frontCtx, blades[i], bend[i]);
  }

  function paint() {
    resetContext(backCtx);
    resetContext(frontCtx);
    eraseLeaves();
    frontCtx.clearRect(0, stripTop, pxW, pxH - stripTop);

    for (let i = 0; i < capacity; i++) if (leaves[i].alive && !leaves[i].near) drawLeaf(leaves[i]);
    drawBlades(0, frontRows);
    for (let i = 0; i < capacity; i++) if (leaves[i].alive && leaves[i].near) drawLeaf(leaves[i]);
    drawBlades(frontRows, blades.length);
  }

  /** Sizes both canvases and lays the painted tree down once. */
  function prepare() {
    back.width = front.width = pxW; // also clears them
    back.height = front.height = pxH;
    backCtx.drawImage(tree.canvas, 0, 0);
    for (let i = 0; i < capacity; i++) leaves[i].on = ON_NONE;
  }

  function step(dt) {
    time += dt;
    stepLeaves(dt);
    stepGrass(dt);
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

  // Let the air fill and the grass settle before anyone looks.
  for (let i = 0; i < 26 * 20; i++) step(1 / 20);

  // Nothing moves on in the still frame, so keep the space around the title empty.
  if (reduced) for (const l of leaves) if (overText(l)) l.alive = false;

  return {
    start() {
      if (running) return;
      running = true;
      prepare();
      paint();
      if (reduced) return;
      document.addEventListener('visibilitychange', onVisibility);
      resume();
    },
    stop() {
      running = false;
      document.removeEventListener('visibilitychange', onVisibility);
      pause();
    },
  };
}
