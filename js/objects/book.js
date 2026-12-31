// The journal: an old leather book that turns towards you, opens and riffles to a clean page.
//
// Everything inside it is worked out on a cross-section, x across and z towards the viewer,
// and drawn out along y, the length of the spine. The back board lies still along +x. The
// spine swings about the near edge of that board, and the front board about the far edge of
// the spine. A page is known by u, 0 for the first and 1 for the last. It is bound at its own
// place along the spine and leaves it at an angle that eases out until it lies flat on the
// pages below, so the stacks and the sheets in the air all follow one rule and always meet.

import { THREE, PALETTE, clamp, drawn, mix, release, smooth } from './studio.js';

const DURATION = 3100;
const PI = Math.PI;

const PAGE = 0.64; // width of a sheet
const TALL = 0.964; // height of a sheet
const THICK = 0.13; // the whole block of pages, and so also the spine between the boards
const BOARD = 0.021;
const OVERHANG = 0.018; // how far the boards stand out past the pages
const JOINT = -0.002; // where a board begins, just inside the leather of the spine
const REACH = PAGE + OVERHANG;
const ROUND = 0.02; // how far the back of the page block is rounded when closed
const BEND = 2.7; // length of the curve at the gutter, in heights of the page above its board
const WIDTH = 2 * REACH + THICK;

const COLS = 24; // along the width of a sheet
const ROWS = 9; // vertices along its height
const LEVELS = 10; // vertices through a stack
const FLIPS = 22;
const POOL = 12;
const OPEN_AT = 0.46; // the place in the book where it falls open
const LAG = 0.55; // how much later the free edge of a page follows than its root
const SKEW = 0.1; // the lower corner is lifted first

// When each page lifts and how long it is in the air. The gaps grow, so the riffle runs down,
// and later pages take longer, so none can overtake the one before it.
const LIFT = [];
const FLIGHT = [];
for (let i = 0, t = 820; i < FLIPS; i++) {
  const k = i / (FLIPS - 1);
  LIFT.push(t);
  FLIGHT.push(mix(460, 760, k ** 3));
  t += mix(38, 150, k ** 2.6);
}

// Rows of sheet corners: closer together at the gutter, where the paper curves most.
const ALONG = Array.from({ length: COLS + 1 }, (_, i) => PAGE * (i / COLS) ** 1.5);
// The uneven free edge of hand-cut paper, the same for every sheet so that a page can land exactly.
const DECKLE = Array.from({ length: ROWS }, (_, j) => 0.0016 * (Math.sin(j * 2.4 + 0.7) + Math.sin(j * 4.1)));

// How steeply a page must leave the spine to climb a given share of its curve's length.
const CLIMB = Array.from({ length: 65 }, (_, i) => {
  let sum = 0;
  for (let k = 0; k < 64; k++) sum += Math.sin((i / 64) * 1.7 * (1 - (k + 0.5) / 64) ** 2);
  return sum / 64;
});
function steepness(share) {
  if (share <= 0) return 0;
  let i = 1;
  while (i < 64 && CLIMB[i] < share) i++;
  return ((i - 1 + clamp((share - CLIMB[i - 1]) / (CLIMB[i] - CLIMB[i - 1]))) / 64) * 1.7;
}

/** The same scattered numbers every time. */
function scatter(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A sheet of vertices, i across and j along, whose corners are written in place. */
function createGrid(across, along, material, { flip = false, uv, shadow = true } = {}) {
  const count = across * along;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const index = [];
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < across; i++) {
      const a = j * across + i;
      const [u, v] = uv(i, j);
      uvs[a * 2] = u;
      uvs[a * 2 + 1] = v;
      if (i === across - 1 || j === along - 1) continue;
      const b = a + 1;
      const c = a + across;
      if (flip) index.push(a, c, b, b, c, c + 1);
      else index.push(a, b, c, b, c + 1, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
  const normals = new THREE.BufferAttribute(normal, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('normal', normals);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; // its bounds change all the time
  mesh.castShadow = mesh.receiveShadow = shadow;

  const side = flip ? -1 : 1;
  return {
    mesh,
    put(i, j, x, y, z) {
      const a = (j * across + i) * 3;
      position[a] = x;
      position[a + 1] = y;
      position[a + 2] = z;
    },
    /** Normals from the neighbours on either side, once every corner is in place. */
    finish() {
      for (let j = 0; j < along; j++) {
        const down = (j > 0 ? j - 1 : j) * across;
        const up = (j < along - 1 ? j + 1 : j) * across;
        for (let i = 0; i < across; i++) {
          const l = (j * across + (i > 0 ? i - 1 : i)) * 3;
          const r = (j * across + (i < across - 1 ? i + 1 : i)) * 3;
          const d = (down + i) * 3;
          const u = (up + i) * 3;
          const ax = position[r] - position[l];
          const ay = position[r + 1] - position[l + 1];
          const az = position[r + 2] - position[l + 2];
          const bx = position[u] - position[d];
          const by = position[u + 1] - position[d + 1];
          const bz = position[u + 2] - position[d + 2];
          const x = ay * bz - az * by;
          const y = az * bx - ax * bz;
          const z = ax * by - ay * bx;
          const size = side / (Math.sqrt(x * x + y * y + z * z) || 1);
          const a = (j * across + i) * 3;
          normal[a] = x * size;
          normal[a + 1] = y * size;
          normal[a + 2] = z * size;
        }
      }
      positions.needsUpdate = true;
      normals.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------- surfaces

const TILE = 512;

/** The grain of the leather as heights from 0 to 1: small pebbles with creases between, tiling. */
function pebbles() {
  const random = scatter(7);
  const cells = 56;
  const size = TILE / cells;
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let i = 0; i < px.length; i++) {
    px[i] = random();
    py[i] = random();
  }
  const heights = new Float32Array(TILE * TILE);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const cx = Math.floor(x / size);
      const cy = Math.floor(y / size);
      let first = 9;
      let second = 9;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const cell = ((cy + oy + cells) % cells) * cells + ((cx + ox + cells) % cells);
          const dx = cx + ox + px[cell] - x / size;
          const dy = cy + oy + py[cell] - y / size;
          const d = dx * dx + dy * dy;
          if (d < first) {
            second = first;
            first = d;
          } else if (d < second) second = d;
        }
      }
      heights[y * TILE + x] = clamp((Math.sqrt(second) - Math.sqrt(first)) * 2.2);
    }
  }
  return heights;
}

function heightTile(heights) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TILE;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(TILE, TILE);
  for (let i = 0; i < heights.length; i++) {
    const v = 110 + 60 * heights[i];
    image.data.set([v, v, v, 255], i * 4);
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Turns a drawn relief, light for high, into a normal map in place. */
function toNormals(ctx, w, h, strength) {
  const { data } = ctx.getImageData(0, 0, w, h);
  const out = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const above = ((y + h - 1) % h) * w;
    const below = ((y + 1) % h) * w;
    for (let x = 0; x < w; x++) {
      const dx = (data[(y * w + ((x + w - 1) % w)) * 4] - data[(y * w + ((x + 1) % w)) * 4]) * strength;
      const dy = (data[(below + x) * 4] - data[(above + x) * 4]) * strength;
      const size = 127 / Math.sqrt(dx * dx + dy * dy + 1);
      const a = (y * w + x) * 4;
      out.data[a] = 128 + dx * size;
      out.data[a + 1] = 128 + dy * size;
      out.data[a + 2] = 128 + size;
      out.data[a + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
}

function fillWith(ctx, tile, w, h, alpha = 1) {
  ctx.globalAlpha = alpha;
  for (let y = 0; y < h; y += TILE) for (let x = 0; x < w; x += TILE) ctx.drawImage(tile, x, y);
  ctx.globalAlpha = 1;
}

/** Soft stains of one colour. */
function stains(ctx, w, h, random, { count, rgb, alpha, size }) {
  for (let i = 0; i < count; i++) {
    const x = random() * w;
    const y = random() * h;
    const r = size * (0.35 + random());
    const spot = ctx.createRadialGradient(x, y, 0, x, y, r);
    spot.addColorStop(0, `rgba(${rgb},${alpha * random()})`);
    spot.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = spot;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
}

// The tooled frame: a broad line and a fine one, pressed into the cover by hand.
function frame(ctx, w, h, stroke) {
  for (const [inset, line] of [[62, 4.5], [76, 1.8]]) {
    ctx.lineWidth = line;
    ctx.strokeStyle = stroke;
    ctx.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset);
  }
}

function leathers() {
  const grain = heightTile(pebbles());
  const random = scatter(21);
  const CW = Math.round(1024 * (REACH - JOINT));

  const rub = (ctx, w, h) => {
    // Rubbed edges: many passes of a soft pale stroke round the outside, uneven along the way.
    ctx.save();
    ctx.filter = 'blur(5px)';
    for (let i = 0; i < 150; i++) {
      const across = random() < 0.4;
      const far = random() < 0.5;
      const length = 20 + random() * 130;
      const from = random() * ((across ? w : h) - length);
      const depth = random() ** 2 * 7;
      ctx.strokeStyle = `rgba(150,112,80,${0.1 + 0.22 * random()})`;
      ctx.lineWidth = 2 + random() * 7;
      ctx.beginPath();
      if (across) {
        const y = far ? h - depth : depth;
        ctx.moveTo(from, y);
        ctx.lineTo(from + length, y);
      } else {
        const x = far ? w - depth : depth;
        ctx.moveTo(x, from);
        ctx.lineTo(x, from + length);
      }
      ctx.stroke();
    }
    ctx.restore();
    // The outer corners have taken the knocks.
    for (const [x, y, r] of [[w, 0, 58], [w, h, 66], [0, 0, 30], [0, h, 34]]) {
      const spot = ctx.createRadialGradient(x, y, 0, x, y, r);
      spot.addColorStop(0, 'rgba(158,120,88,0.62)');
      spot.addColorStop(0.45, 'rgba(140,102,72,0.28)');
      spot.addColorStop(1, 'rgba(140,102,72,0)');
      ctx.fillStyle = spot;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  };

  const hide = (ctx, w, h) => {
    ctx.fillStyle = '#3a2a22';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'overlay';
    fillWith(ctx, grain, w, h, 0.5);
    ctx.globalCompositeOperation = 'source-over';
  };

  const cover = drawn(CW, 1024, (ctx, w, h) => {
    hide(ctx, w, h);
    stains(ctx, w, h, random, { count: 60, rgb: '18,11,8', alpha: 0.2, size: 210 });
    stains(ctx, w, h, random, { count: 40, rgb: '128,96,72', alpha: 0.09, size: 170 });
    rub(ctx, w, h);
    ctx.lineCap = 'round';
    for (let i = 0; i < 34; i++) { // a few old scuffs
      const x = random() * w;
      const y = random() * h;
      ctx.strokeStyle = `rgba(160,124,94,${0.05 + 0.12 * random()})`;
      ctx.lineWidth = 0.6 + random();
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 12 * random(), y + 12 * random(), x + 50 * (random() - 0.3), y + 34 * (random() - 0.5));
      ctx.stroke();
    }
    frame(ctx, w, h, 'rgba(12,7,5,0.6)');
  });
  const coverNormal = drawn(CW, 1024, (ctx, w, h) => {
    fillWith(ctx, grain, w, h);
    ctx.filter = 'blur(1.2px)';
    frame(ctx, w, h, 'rgba(30,30,30,0.85)');
    ctx.filter = 'none';
    toNormals(ctx, w, h, 0.011);
  }, { colour: false });

  const plain = drawn(TILE, TILE, (ctx, w, h) => {
    hide(ctx, w, h);
  });
  const plainNormal = drawn(TILE, TILE, (ctx, w, h) => {
    fillWith(ctx, grain, w, h);
    toNormals(ctx, w, h, 0.011);
  }, { colour: false });
  for (const texture of [plain, plainNormal]) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;

  const surface = { roughness: 0.74, metalness: 0, envMapIntensity: 0.8 };
  return {
    cover: new THREE.MeshStandardMaterial({ ...surface, map: cover, normalMap: coverNormal }),
    spine: new THREE.MeshStandardMaterial({ ...surface, map: plain, normalMap: plainNormal, vertexColors: true }),
  };
}

function papers() {
  const random = scatter(3);
  const sheet = drawn(680, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#e4e0d7';
    ctx.fillRect(0, 0, w, h);
    stains(ctx, w, h, random, { count: 40, rgb: '150,130,100', alpha: 0.05, size: 190 });
    // Tea-coloured towards the edges, where air and thumbs have been.
    for (const [x0, y0, x1, y1, a] of [[w, 0, w - 90, 0, 0.26], [0, 0, 0, 80, 0.2], [0, h, 0, h - 90, 0.22]]) {
      const edge = ctx.createLinearGradient(x0, y0, x1, y1);
      edge.addColorStop(0, `rgba(142,114,78,${a})`);
      edge.addColorStop(0.3, `rgba(150,124,88,${a * 0.35})`);
      edge.addColorStop(1, 'rgba(150,124,88,0)');
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, w, h);
    }
    // Little light reaches down into the gutter.
    const gutter = ctx.createLinearGradient(0, 0, w * 0.24, 0);
    gutter.addColorStop(0, 'rgba(66,42,22,0.62)');
    gutter.addColorStop(0.16, 'rgba(88,60,34,0.3)');
    gutter.addColorStop(0.5, 'rgba(110,80,48,0.09)');
    gutter.addColorStop(1, 'rgba(110,80,48,0)');
    ctx.fillStyle = gutter;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(52,40,30,0.085)';
    for (let y = 128; y < h - 90; y += 34) ctx.fillRect(w * 0.17, y, w * 0.74, 1.4);
    for (let i = 0; i < 1100; i++) { // fibres
      ctx.fillStyle = `rgba(120,92,58,${0.05 * random()})`;
      ctx.fillRect(random() * w, random() * h, 1 + 5 * random(), 1);
    }
  });

  const edges = drawn(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#c6baa2';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2 + random() * 3) { // one sheet after another
      const dark = random();
      ctx.strokeStyle = dark < 0.6 ? `rgba(84,64,42,${0.14 + 0.42 * random()})` : `rgba(232,222,202,${0.2 + 0.4 * random()})`;
      ctx.lineWidth = 0.8 + 1.5 * random();
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 32; x <= w; x += 32) ctx.lineTo(x, y + 1.6 * (random() - 0.5));
      ctx.stroke();
    }
    stains(ctx, w, h, random, { count: 22, rgb: '100,76,48', alpha: 0.16, size: 90 });
  });

  const lining = drawn(512, 768, (ctx, w, h) => {
    ctx.fillStyle = '#cfc4ae';
    ctx.fillRect(0, 0, w, h);
    stains(ctx, w, h, random, { count: 60, rgb: '120,96,64', alpha: 0.08, size: 130 });
    ctx.filter = 'blur(9px)';
    ctx.strokeStyle = 'rgba(92,60,32,0.4)'; // the turned-in leather has stained it round the edge
    ctx.lineWidth = 16;
    ctx.strokeRect(0, 0, w, h);
    ctx.filter = 'none';
  });

  const matte = { roughness: 0.96, metalness: 0, envMapIntensity: 0.7 };
  const thin = new THREE.MeshStandardMaterial({ ...matte, map: sheet, side: THREE.DoubleSide });
  // Shadows are looked up a little way out along the normal. On the back of a sheet that would be
  // inside the paper, and the sheet would shade itself, so turn the normal to the viewer first.
  thin.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>',
      'if (dot(transformedNormal, mvPosition.xyz) > 0.0) transformedNormal = -transformedNormal;\n#include <shadowmap_vertex>');
  };
  return {
    page: new THREE.MeshStandardMaterial({ ...matte, map: sheet }),
    sheet: thin,
    edge: new THREE.MeshStandardMaterial({ ...matte, map: edges }),
    lining: new THREE.MeshStandardMaterial({ ...matte, map: lining }),
  };
}

/** A board with softened edges. It runs from the joint along +x, and from z = 0 up to its thickness. */
function boardGeometry() {
  const size = [REACH - JOINT, 1, BOARD];
  const soft = BOARD * 0.42;
  const steps = 10;
  const geometry = new THREE.BoxGeometry(1, 1, 1, steps, steps, steps);
  const { position, normal, uv } = geometry.attributes;
  const place = (v, full) => { // most of the steps go to the rounding at either end
    const i = Math.round((v + 0.5) * steps);
    const near = Math.min(i, steps - i);
    const from = near >= 4 ? soft + ((near - 4) / (steps - 8)) * (full - 2 * soft) : (soft * near) / 4;
    return i <= steps / 2 ? from - full / 2 : full / 2 - from;
  };
  const p = new THREE.Vector3();
  const inner = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.set(place(position.getX(i), size[0]), place(position.getY(i), size[1]), place(position.getZ(i), size[2]));
    inner.set(...['x', 'y', 'z'].map((axis, k) => clamp(p[axis], soft - size[k] / 2, size[k] / 2 - soft)));
    p.sub(inner).normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
    p.multiplyScalar(soft).add(inner);
    // The sides take the colour of the rim of the cover, which is the most worn.
    uv.setXY(i, clamp(p.x / size[0] + 0.5, 0.004, 0.996), clamp(p.y + 0.5, 0.004, 0.996));
    position.setXYZ(i, p.x + size[0] / 2 + JOINT, p.y, p.z + size[2] / 2);
  }
  return geometry;
}

// ---------------------------------------------------------------- the book

// Raised cords under the leather of the spine, and its slightly drawn-in ends.
const RIBS = [];
for (const [d, lift] of [[0, -0.007], [0.005, -0.002], [0.014, 0]]) RIBS.push([-0.5 + d, lift], [0.5 - d, lift]);
for (const y of [-0.34, -0.17, 0, 0.17, 0.34]) {
  for (const [d, lift] of [[0.017, 0], [0.012, 0.0025], [0.0075, 0.0075], [0.003, 0.0095]]) {
    RIBS.push([y - d, lift], [y + d, lift]);
  }
}
RIBS.sort((a, b) => a[0] - b[0]);
const ARC = 24;

export function createBook() {
  const group = new THREE.Group();
  const pose = new THREE.Group();
  group.add(pose);
  const leather = leathers();
  const paper = papers();

  // Boards, each with a sheet of lining paper pasted inside.
  const boards = boardGeometry();
  const front = new THREE.Group();
  const back = new THREE.Group();
  back.scale.z = -1; // the same board facing the other way
  const pasted = new THREE.PlaneGeometry(PAGE + 0.004, TALL);
  pasted.translate((PAGE + 0.004) / 2, 0, 0);
  for (const side of [front, back]) {
    const board = new THREE.Mesh(boards, leather.cover);
    const lining = new THREE.Mesh(pasted, paper.lining);
    lining.rotation.x = PI; // it looks away from the cover
    lining.position.z = -0.0012;
    board.castShadow = board.receiveShadow = lining.receiveShadow = true;
    side.add(board, lining);
    pose.add(side);
  }

  // Spine: leather outside, paper inside, and leather turned over at head and tail.
  const spine = createGrid(ARC + 1, RIBS.length, leather.spine, { uv: (i, j) => [(i / ARC) * 0.4, RIBS[j][0] * 2] });
  const tint = new Float32Array((ARC + 1) * RIBS.length * 3);
  RIBS.forEach(([y, lift], j) => {
    const worn = lift > 0.007 || Math.abs(y) > 0.493;
    for (let i = 0; i <= ARC; i++) tint.set(worn ? [1.55, 1.45, 1.35] : [0.95, 0.95, 0.95], (j * (ARC + 1) + i) * 3);
  });
  spine.mesh.geometry.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  const hollow = createGrid(ARC + 1, 2, paper.edge, { flip: true, uv: (i, j) => [j, i / ARC] });
  const caps = [1, -1].map((end) => {
    const cap = createGrid(ARC + 1, 2, leather.spine, { flip: end < 0, uv: (i, j) => [(i / ARC) * 0.4, j * 0.05] });
    cap.mesh.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array((ARC + 1) * 6).fill(1), 3));
    return cap;
  });
  pose.add(spine.mesh, hollow.mesh, ...caps.map((cap) => cap.mesh));

  // The two stacks, each a top page, a fore edge, a head and a tail.
  const pageUv = (i, j) => [ALONG[i] / PAGE, j / (ROWS - 1)];
  const stacks = [1, -1].map((side) => {
    const right = side > 0;
    const stack = {
      top: createGrid(COLS + 1, ROWS, paper.page, { flip: !right, uv: pageUv }),
      fore: createGrid(LEVELS + 1, ROWS, paper.edge, { flip: right, uv: (i, j) => [j / (ROWS - 1), 0] }),
      head: createGrid(COLS + 1, LEVELS + 1, paper.edge, { flip: right, uv: (i) => [ALONG[i], 0] }),
      tail: createGrid(COLS + 1, LEVELS + 1, paper.edge, { flip: !right, uv: (i) => [ALONG[i], 0] }),
      group: new THREE.Group(),
    };
    stack.group.add(stack.top.mesh, stack.fore.mesh, stack.head.mesh, stack.tail.mesh);
    pose.add(stack.group);
    return stack;
  });
  const sheets = Array.from({ length: POOL }, () => createGrid(COLS + 1, ROWS, paper.sheet, { uv: pageUv }));
  for (const sheet of sheets) pose.add(sheet.mesh);

  // The marker lies deep in the gutter of the page the book falls open at, clear of the writing.
  const cloth = new THREE.MeshStandardMaterial({ color: PALETTE.crimson, roughness: 0.85, side: THREE.DoubleSide, envMapIntensity: 0.6 });
  const RIBBON = 12;
  const ribbon = createGrid(3, RIBBON + 1, cloth, { uv: (i, j) => [i / 2, j / RIBBON] });
  pose.add(ribbon.mesh);

  // The colour of the real page, laid over the right-hand one as the camera closes in.
  const veil = new THREE.Mesh(stacks[0].top.mesh.geometry, new THREE.MeshBasicMaterial({
    color: PALETTE.paper, transparent: true, opacity: 0, toneMapped: false, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
  }));
  veil.renderOrder = 5;
  veil.frustumCulled = false;
  veil.visible = false;
  pose.add(veil);

  // The state of the cross-section, set at the start of every seek.
  let hinge = 0; // angle of the front board: 0 closed, PI flat open
  let ax = 0; // along the spine, from the back board to the front one
  let az = 0;
  let round = 0;
  const cx = new Float32Array(COLS + 1);
  const cz = new Float32Array(COLS + 1);
  let rootX = 0;
  let rootZ = 0;
  let endX = 1; // which way the page points at its free edge
  let endZ = 0;

  function bind(u) {
    const bulge = round * 4 * u * (1 - u);
    rootX = THICK * (1 - u) * ax - az * bulge;
    rootZ = THICK * (1 - u) * az + ax * bulge;
  }
  /** How steeply page u leaves the spine when it lies `depth` above its board. */
  const rise = (u, depth) => depth < 1e-5 ? 0
    : steepness((depth * (1 - az) - ax * round * 4 * u * (1 - u)) / (depth * BEND));

  /** The curve of page u at rest on one side, into cx and cz. */
  function rest(u, right) {
    bind(u);
    const depth = THICK * (right ? 1 - u : u);
    const steep = rise(u, depth);
    const curve = Math.max(1e-5, depth * BEND);
    let x = rootX;
    let z = rootZ;
    cx[0] = x;
    cz[0] = z;
    for (let i = 1; i <= COLS; i++) {
      const s = (ALONG[i] + ALONG[i - 1]) / 2;
      const left = Math.max(0, 1 - s / curve);
      const angle = right ? steep * left * left : hinge - steep * left * left;
      endX = Math.cos(angle);
      endZ = Math.sin(angle);
      x += endX * (ALONG[i] - ALONG[i - 1]);
      z += endZ * (ALONG[i] - ALONG[i - 1]);
      cx[i] = x;
      cz[i] = z;
    }
  }

  const rowY = (j) => TALL * (j / (ROWS - 1) - 0.5);

  function layStack(stack, right, from, to) { // from the board up to the open page
    stack.group.visible = Math.abs(to - from) > 1e-4;
    if (!stack.group.visible) return;
    const foreUv = stack.fore.mesh.geometry.attributes.uv;
    const headUv = stack.head.mesh.geometry.attributes.uv;
    const tailUv = stack.tail.mesh.geometry.attributes.uv;
    for (let k = 0; k <= LEVELS; k++) {
      const u = mix(from, to, k / LEVELS);
      rest(u, right);
      for (let j = 0; j < ROWS; j++) {
        stack.fore.put(k, j, cx[COLS] + endX * DECKLE[j], rowY(j), cz[COLS] + endZ * DECKLE[j]);
        foreUv.setY(j * (LEVELS + 1) + k, u); // the lines belong to the pages, not to the stack
      }
      for (let i = 0; i <= COLS; i++) {
        stack.head.put(i, k, cx[i], TALL / 2, cz[i]);
        stack.tail.put(i, k, cx[i], -TALL / 2, cz[i]);
        headUv.setY(k * (COLS + 1) + i, u);
        tailUv.setY(k * (COLS + 1) + i, u);
      }
    }
    foreUv.needsUpdate = headUv.needsUpdate = tailUv.needsUpdate = true;
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i <= COLS; i++) {
        const deckle = i === COLS ? DECKLE[j] : 0;
        stack.top.put(i, j, cx[i] + endX * deckle, rowY(j), cz[i] + endZ * deckle);
      }
    }
    stack.top.finish();
    stack.fore.finish();
    stack.head.finish();
    stack.tail.finish();
  }

  /** A page in the air: each point of it is somewhere between lying right and lying left. */
  function laySheet(sheet, u, progress) {
    bind(u);
    const rightDepth = THICK * (1 - u);
    const leftDepth = THICK * u;
    const rightSteep = rise(u, rightDepth);
    const leftSteep = rise(u, leftDepth);
    const rightCurve = Math.max(1e-5, rightDepth * BEND);
    const leftCurve = Math.max(1e-5, leftDepth * BEND);
    for (let j = 0; j < ROWS; j++) {
      const y = rowY(j);
      let x = rootX;
      let z = rootZ;
      sheet.put(0, j, x, y, z);
      for (let i = 1; i <= COLS; i++) {
        const s = (ALONG[i] + ALONG[i - 1]) / 2;
        const a = Math.max(0, 1 - s / rightCurve);
        const b = Math.max(0, 1 - s / leftCurve);
        const late = LAG * (s / PAGE) ** 1.4 + SKEW * (j / (ROWS - 1)) * (s / PAGE);
        const angle = mix(rightSteep * a * a, hinge - leftSteep * b * b, smooth(0, 1, progress * (1 + LAG + SKEW) - late));
        const step = ALONG[i] - ALONG[i - 1] + (i === COLS ? DECKLE[j] : 0);
        x += Math.cos(angle) * step;
        z += Math.sin(angle) * step;
        sheet.put(i, j, x, y, z);
      }
    }
    sheet.finish();
  }

  function laySpine() {
    // From just inside the outer edge of one board to the other, bulging away from the pages.
    const inset = 0.021;
    const deep = BOARD - 0.004;
    const x0 = inset;
    const z0 = -deep;
    const x1 = THICK * ax + Math.cos(hinge) * inset - Math.sin(hinge) * deep;
    const z1 = THICK * az + Math.sin(hinge) * inset + Math.cos(hinge) * deep;
    const bulge = mix(0.034, 0.062, az);
    for (let i = 0; i <= ARC; i++) {
      const t = i / ARC;
      const arch = (1 - Math.abs(2 * t - 1) ** 2.7) ** 0.62;
      const x = mix(x0, x1, t);
      const z = mix(z0, z1, t);
      bind(1 - t);
      for (let j = 0; j < RIBS.length; j++) {
        const out = arch * (bulge + RIBS[j][1]);
        spine.put(i, j, x - az * out, RIBS[j][0], z + ax * out);
      }
      const out = arch * (bulge + RIBS[0][1]);
      // The lining sits a hair behind the roots of the pages.
      const ix = rootX - az * 0.002;
      const iz = rootZ + ax * 0.002;
      hollow.put(i, 0, ix, -TALL / 2, iz);
      hollow.put(i, 1, ix, TALL / 2, iz);
      caps[0].put(i, 0, x - az * out, 0.5, z + ax * out);
      caps[0].put(i, 1, ix, TALL / 2, iz);
      caps[1].put(i, 0, x - az * out, -0.5, z + ax * out);
      caps[1].put(i, 1, ix, -TALL / 2, iz);
    }
    spine.finish();
    hollow.finish();
    caps[0].finish();
    caps[1].finish();
  }

  function layRibbon() {
    rest(OPEN_AT, true);
    for (let j = 0; j <= RIBBON; j++) {
      const y = mix(-0.535, TALL / 2 - 0.004, j / RIBBON);
      const drift = 0.004 * Math.sin(y * 5); // never quite straight
      for (let i = 0; i < 3; i++) {
        const s = 0.02 + drift + i * 0.0055;
        let k = 1;
        while (ALONG[k] < s) k++;
        const t = (s - ALONG[k - 1]) / (ALONG[k] - ALONG[k - 1]);
        const dx = cx[k] - cx[k - 1];
        const dz = cz[k] - cz[k - 1];
        const lift = 0.0016 / Math.sqrt(dx * dx + dz * dz);
        const notch = j === 0 && i === 1 ? 0.008 : 0; // cut to a swallowtail
        ribbon.put(i, j, cx[k - 1] + dx * t - dz * lift, y + notch, cz[k - 1] + dz * t + dx * lift);
      }
    }
    ribbon.finish();
  }

  let flatFrom = 0; // the level part of the right-hand page, for focus()
  let flatTo = 1;
  let flatZ = 0;

  function seek(ms) {
    const t = clamp(ms, 0, DURATION);

    hinge = PI * mix(smooth(330, 1420, t), Math.sin((PI / 2) * smooth(330, 1420, t)), 0.25);
    const lean = PI / 2 + hinge / 2; // the spine shares the opening equally between its two joints
    ax = Math.cos(lean);
    az = Math.sin(lean);
    round = ROUND * az;
    front.position.set(THICK * ax, 0, THICK * az);
    front.rotation.y = -hinge;

    let lifted = 0;
    let landed = 0;
    for (const sheet of sheets) sheet.mesh.visible = false;
    for (let i = 0; i < FLIPS; i++) {
      const progress = (t - LIFT[i]) / FLIGHT[i];
      if (progress <= 0) break;
      lifted = i + 1;
      if (progress >= 1) {
        landed = i + 1;
        continue;
      }
      const sheet = sheets[i % POOL];
      sheet.mesh.visible = true;
      laySheet(sheet, (OPEN_AT * (i + progress)) / FLIPS, progress);
    }
    layStack(stacks[1], false, 0, (OPEN_AT * landed) / FLIPS);
    layRibbon();
    laySpine();
    layStack(stacks[0], true, 1, (OPEN_AT * lifted) / FLIPS);
    // The last curve laid was the open right-hand page.
    let i = 0;
    while (i < COLS - 1 && Math.abs(cz[i] - cz[COLS]) > 5e-4) i++;
    flatFrom = cx[i];
    flatTo = cx[COLS];
    flatZ = cz[COLS];

    // Turn to show the spine, then come round square as it opens, always about its own middle.
    const turned = smooth(0, 720, t);
    const squared = smooth(560, 2000, t);
    const open = (1 - Math.cos(hinge)) / 2;
    pose.rotation.set(mix(-0.14 * turned, -0.17, squared), 0.36 * turned * (1 - squared), -0.025 * turned * (1 - squared));
    const shiftX = mix(-(REACH - 0.03) / 2, THICK / 2, open);
    const shiftZ = mix(-THICK / 2, -0.04, open) - 0.15 * Math.sin(hinge);
    pose.position.set(shiftX, 0, shiftZ).applyEuler(pose.rotation);
  }

  function focus() {
    pose.updateWorldMatrix(true, false);
    const margin = 0.012;
    const at = (x, y) => new THREE.Vector3(x, y, flatZ).applyMatrix4(pose.matrixWorld);
    const left = flatFrom;
    const right = flatTo - margin;
    const tall = TALL / 2 - margin;
    const middle = (left + right) / 2;
    const across = at(right, 0).sub(at(left, 0));
    const up = at(middle, tall).sub(at(middle, -tall));
    const width = across.length();
    const height = up.length();
    return { position: at(middle, 0), normal: across.cross(up).normalize(), up: up.normalize(), width, height };
  }

  function approach(p) {
    veil.material.opacity = clamp(p);
    veil.visible = p > 0;
  }

  seek(0);
  return { group, width: WIDTH, duration: DURATION, seek, focus, approach, dispose: () => release(group) };
}
