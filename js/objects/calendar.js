// A desk calendar: a dark board standing in a plank, and a block of paper months on wire rings.
// The leaves turn over the top up to the present month, then a brush rings today.

import { THREE, PALETTE, clamp, drawn, mix, release, smooth } from './studio.js';

const DURATION = 3000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const INK = '#080604'; // darker than the ink of the page, as the window light lifts it
const FACE = '"Kaisei Tokumin", Georgia, serif';

// Everything below is measured from the axis of the rings, down the face of the board.
const WIDTH = 1.1; // of the plank, the widest part
const LEAN = 0.14; // how far the board leans back
const AXIS = 0.4595; // height of the ring axis above the middle of the object
const AXIS_Z = -0.055;
const RING = 0.038;
const RING_Z = 0.006;
const WIRE = 0.0024;
const BOARD = { width: 1.03, thick: 0.018 };
const PLANK = { height: 0.046, depth: 0.32 };
const BLOCK = 0.012; // the months still to come
const PITCH = 0.001; // from one leaf to the next
const LEAF = { width: 0.97, height: 0.84, top: 0.012 };
const HOLE = 0.03; // where the rings pass through, below the axis
const HOLES = 18;

// The printed month, in units from the top left corner of a leaf.
const SIDE = 0.078;
const COLUMN = (LEAF.width - SIDE * 2) / 7;
const FIRST_ROW = 0.318;
const ROW = 0.084;
const FIGURE = 0.041;
const DECAL = 0.13; // today's number and ring get their own sharp picture, this wide
const FOCUS = 0.1;

const ROWS = 36; // segments down a leaf
const COLUMNS = 4;
const LAG = 0.4; // how far the free edge trails the bound one, as a share of a turn

// When each leaf starts and how long it takes: a quick riffle that runs out of haste.
const STARTS = [];
const LENGTHS = [];
[90, 110, 85, 72, 66, 66, 70, 80, 95, 120, 165, 235, 330].reduce((at, gap, i) => {
  STARTS.push(at + gap);
  LENGTHS.push(560 + 330 * Math.max(0, (i - 6) / 6) ** 2);
  return at + gap;
}, 0);
const TURNS = STARTS.length;

export function createCalendar({ now }) {
  const group = new THREE.Group();
  const body = new THREE.Group(); // turns on its own, so the stage is free to move the group
  const easel = new THREE.Group(); // the leaning board and all that hangs on it
  easel.position.set(0, AXIS, AXIS_Z);
  easel.rotation.x = -LEAN;
  group.add(body);
  body.add(easel);

  const solid = (geometry, material, parent) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // Board and plank, of one dark wood.
  const wood = new THREE.MeshStandardMaterial({ map: grain(), roughness: 0.82, envMapIntensity: 0.55 });
  const reach = (AXIS + 0.5 - PLANK.height * 0.5) / Math.cos(LEAN); // the board stands in a slot in the plank
  solid(slab(BOARD.width, reach, BOARD.thick, 0.012), wood, easel).position.y = -reach / 2;
  const plank = solid(slab(WIDTH, PLANK.depth, PLANK.height, 0.014), wood, body);
  plank.rotation.x = -Math.PI / 2;
  plank.position.set(0, -0.5 + PLANK.height / 2, 0.055);

  const wire = new THREE.InstancedMesh(
    new THREE.TorusGeometry(RING, WIRE, 8, 40),
    new THREE.MeshStandardMaterial({ color: '#1b1815', roughness: 0.55, metalness: 0.4 }),
    HOLES * 2,
  );
  const place = new THREE.Matrix4().makeRotationY(Math.PI / 2);
  for (let i = 0; i < HOLES * 2; i += 1) wire.setMatrixAt(i, place.setPosition(ringAt(i), 0, RING_Z));
  wire.castShadow = wire.receiveShadow = true;
  easel.add(wire);

  const rest = BOARD.thick / 2 + BLOCK + PITCH; // where the last leaf lies
  const block = solid(
    new THREE.BoxGeometry(LEAF.width, LEAF.height, BLOCK),
    new THREE.MeshStandardMaterial({ color: '#d8d8da', roughness: 0.95, envMapIntensity: 0.5 }),
    easel,
  );
  block.position.set(0, -LEAF.top - LEAF.height / 2, (BOARD.thick + BLOCK) / 2);

  // The leaves. Each has its own small sheet; the last one never turns.
  const fibre = fibres();
  const index = sheetIndex();
  const leaves = [];
  for (let i = 0; i <= TURNS; i += 1) {
    const month = new Date(now.getFullYear(), now.getMonth() - TURNS + i, 1);
    const last = i === TURNS;
    // Only the leaves that are looked at for any time need a large picture.
    const size = last ? 2048 : i === 0 || i >= TURNS - 2 ? 1024 : 512;
    const z = rest + (TURNS - i) * PITCH;
    const map = page(month, size, fibre, last ? now.getDate() : 0, z);
    const material = new THREE.MeshStandardMaterial({ map, roughness: 0.95, envMapIntensity: 0.5, side: THREE.DoubleSide });
    material.onBeforeCompile = blankBack;
    const geometry = sheet(index);
    const mesh = solid(geometry, material, easel);
    leaves.push({
      mesh,
      points: geometry.attributes.position,
      normals: geometry.attributes.normal,
      from: polar(z),
      to: polar(-BOARD.thick / 2 - (i + 1) * PITCH),
      at: -1,
    });
    bend(leaves[i], 0);
  }

  // Today: its number and the ring round it, printed into the last leaf by the shader, so there is
  // no second surface to fight with the paper; and the plain page that everything fades into.
  const cell = today(now);
  const mark = drawn(1024, 1024, (c, size) => paintToday(c, size, now.getDate()), { colour: false });
  const uniforms = {
    markMap: { value: mark },
    markAt: { value: new THREE.Vector2(cell.x / LEAF.width, 1 - cell.y / LEAF.height) },
    markScale: { value: new THREE.Vector2(LEAF.width / DECAL, LEAF.height / DECAL) },
    ringDrawn: { value: 0 },
    markInk: { value: new THREE.Color(INK) },
    markRing: { value: new THREE.Color(PALETTE.crimson) },
    plainPage: { value: new THREE.Color(PALETTE.paper) },
    plain: { value: 0 },
  };
  const final = leaves[TURNS].mesh;
  final.material.onBeforeCompile = (shader) => markToday(shader, uniforms);
  final.material.customProgramCacheKey = () => 'calendar-today';

  function seek(ms) {
    for (let i = 0; i < TURNS; i += 1) bend(leaves[i], clamp((ms - STARTS[i]) / LENGTHS[i]));
    // The brush sets down firmly and leaves slowly.
    uniforms.ringDrawn.value = mix(smooth(2180, 2860, ms), clamp((ms - 2180) / 680), 0.35);
    const turned = smooth(0, 1150, ms) * (1 - smooth(1450, DURATION, ms));
    body.rotation.y = -0.3 * turned - 0.035 * smooth(1450, DURATION, ms);
    body.rotation.x = 0.13 * turned + 0.075 * smooth(1450, DURATION, ms);
  }

  function focus() {
    final.updateWorldMatrix(true, false);
    const world = final.matrixWorld;
    const position = new THREE.Vector3(cell.x - LEAF.width / 2, -LEAF.top - cell.y, rest).applyMatrix4(world);
    const up = new THREE.Vector3().setFromMatrixColumn(world, 1);
    const size = FOCUS * up.length();
    const normal = new THREE.Vector3().setFromMatrixColumn(world, 2).normalize();
    return { position, normal, up: up.normalize(), width: size, height: size };
  }

  function approach(p) {
    uniforms.plain.value = smooth(0.55, 1, p);
  }

  function dispose() {
    release(group);
    wire.dispose();
    mark.dispose();
  }

  seek(0);
  return { group, width: WIDTH, duration: DURATION, seek, focus, approach, dispose };
}

/** Middle of a cell on a leaf, from its top left corner. */
function today(now) {
  const lead = new Date(now.getFullYear(), now.getMonth(), 1).getDay();
  return cellOf(lead + now.getDate() - 1);
}
function cellOf(slot) {
  return { x: SIDE + COLUMN * ((slot % 7) + 0.5), y: FIRST_ROW + ROW * Math.floor(slot / 7) };
}

/** Rings come in close pairs, as twin wire does. */
function ringAt(i) {
  const step = (LEAF.width - 0.07) / (HOLES - 1);
  return (Math.floor(i / 2) - (HOLES - 1) / 2) * step + (i % 2 ? 0.0055 : -0.0055);
}

/** A hole at rest at depth z, as seen from the ring axis: how far off, and which way round. */
function polar(z) {
  const angle = Math.atan2(z - RING_Z, HOLE);
  return { far: Math.hypot(z - RING_Z, HOLE), angle: angle < 0 ? angle + Math.PI * 2 : angle };
}

// ---- Paper in motion

const ease = (t) => {
  const v = clamp(t);
  return v * v * (3 - 2 * v);
};

/**
 * Poses a leaf at t, 0 hanging in front, 1 hanging behind. Down the sheet every strip makes the same
 * whole turn (down, towards the viewer, up, away, down), each a little after the one above. As all
 * leaves share this path and leave in order, they cannot pass through each other.
 */
function bend(leaf, t) {
  if (leaf.at === t) return;
  leaf.at = t;
  const { points, normals, from, to } = leaf;
  const p = points.array;
  const n = normals.array;
  const stub = HOLE - LEAF.top;
  const step = (LEAF.height - stub) / (ROWS - 1);
  for (let c = 0; c <= COLUMNS; c += 1) {
    const x = c / COLUMNS;
    const time = t * (1 + LAG * 1.12) - LAG * 0.12 * x; // the right side goes a touch later
    const root = ease(time);
    const angle = mix(from.angle, to.angle, root);
    const lift = Math.sin(root * Math.PI);
    const far = mix(mix(from.far, to.far, root), RING, lift);
    let y = -Math.cos(angle) * far;
    let z = RING_Z + Math.sin(angle) * far;
    let turn = root * Math.PI * 2;
    // Row 0 is the strip above the holes, stiff with the bound edge.
    put(p, n, c, x, y + Math.cos(turn) * stub, z - Math.sin(turn) * stub, turn);
    put(p, n, COLUMNS + 1 + c, x, y, z, turn);
    for (let r = 1; r < ROWS; r += 1) {
      const down = r / (ROWS - 1);
      const next = ease(time - LAG * down) * Math.PI * 2;
      const middle = (turn + next) / 2;
      y -= Math.cos(middle) * step;
      z += Math.sin(middle) * step;
      turn = next;
      put(p, n, (r + 1) * (COLUMNS + 1) + c, x, y, z, turn);
    }
  }
  points.needsUpdate = true;
  normals.needsUpdate = true;
}

function put(p, n, vertex, x, y, z, turn) {
  const i = vertex * 3;
  p[i] = (x - 0.5) * LEAF.width;
  p[i + 1] = y;
  p[i + 2] = z;
  n[i] = 0;
  n[i + 1] = Math.sin(turn);
  n[i + 2] = Math.cos(turn);
}

function sheet(index) {
  const count = (ROWS + 1) * (COLUMNS + 1);
  const geometry = new THREE.BufferGeometry();
  const moving = () => new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', moving());
  geometry.setAttribute('normal', moving());
  const uv = new Float32Array(count * 2);
  const stub = HOLE - LEAF.top;
  for (let r = 0; r <= ROWS; r += 1) {
    const down = r === 0 ? 0 : (stub + ((LEAF.height - stub) * (r - 1)) / (ROWS - 1)) / LEAF.height;
    for (let c = 0; c <= COLUMNS; c += 1) uv.set([c / COLUMNS, 1 - down], (r * (COLUMNS + 1) + c) * 2);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  // Wide enough for the whole swing, so that it need not be worked out again.
  geometry.computeBoundingSphere();
  geometry.boundingSphere.center.set(0, 0, 0);
  geometry.boundingSphere.radius = 1.1;
  return geometry;
}

function sheetIndex() {
  const list = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLUMNS; c += 1) {
      const a = r * (COLUMNS + 1) + c;
      const b = a + COLUMNS + 1;
      list.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return new THREE.BufferAttribute(new Uint16Array(list), 1);
}

// ---- Shaders

// The back of a leaf is blank, with only a ghost of the print showing through.
const BACK = `#include <map_fragment>
  if (!gl_FrontFacing) diffuseColor.rgb = mix(vec3(0.78, 0.76, 0.72), diffuseColor.rgb, 0.07);`;
// Paper lets some of the window through, most of all when seen against it.
const GLOW = `#include <emissivemap_fragment>
  totalEmissiveRadiance += diffuseColor.rgb * (gl_FrontFacing ? 0.05 : 0.25);`;
// Where a leaf faces the window squarely it eases off below white and keeps its ivory.
const CALM = `#include <opaque_fragment>
  float bright = gl_FragColor.r;
  if (bright > 0.82) gl_FragColor.rgb *= (0.82 + 0.12 * (1.0 - exp((0.82 - bright) / 0.12))) / bright;`;

function blankBack(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <map_fragment>', BACK)
    .replace('#include <emissivemap_fragment>', GLOW)
    .replace('#include <opaque_fragment>', CALM);
}

function markToday(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform sampler2D markMap;
      uniform vec2 markAt, markScale;
      uniform vec3 markInk, markRing, plainPage;
      uniform float ringDrawn, plain;`)
    .replace('#include <map_fragment>', `#include <map_fragment>
      vec2 fromToday = (vMapUv - markAt) * markScale;
      vec4 mark = texture2D(markMap, fromToday + 0.5);
      // How late in the stroke this point is; the brush starts in the middle of the gap.
      float late = fract((atan(-fromToday.y, fromToday.x) - ${START.toFixed(4)} + ${(GAP / 2).toFixed(4)}) / 6.2831853);
      float wet = mark.g * smoothstep(late, late + 0.035, ringDrawn * 1.035);
      diffuseColor.rgb = mix(diffuseColor.rgb, markRing, pow(wet, 0.75) * 0.96);
      diffuseColor.rgb = mix(diffuseColor.rgb, markInk, pow(mark.r, 0.65));`)
    .replace('#include <opaque_fragment>', `${CALM}
      gl_FragColor.rgb = mix(gl_FragColor.rgb, plainPage, plain);`);
}

// ---- Pictures

/** Repeatable scatter, so that every visit draws the same paper and wood. */
function scatter(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function fibres() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const c = canvas.getContext('2d');
  const next = scatter(71);
  c.fillStyle = '#e6e8ec'; // a cool white, which the warm window turns to ivory
  c.fillRect(0, 0, 512, 512);
  c.lineWidth = 0.8;
  for (let i = 0; i < 420; i += 1) {
    const x = next() * 512;
    const y = next() * 512;
    const angle = next() * Math.PI * 2;
    const long = 5 + next() * 22;
    c.strokeStyle = i % 3 ? 'rgba(255,255,255,0.35)' : 'rgba(110,92,66,0.1)';
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(
      x + Math.cos(angle) * long * 0.5 + next() * 6, y + Math.sin(angle) * long * 0.5 + next() * 6,
      x + Math.cos(angle) * long, y + Math.sin(angle) * long,
    );
    c.stroke();
  }
  return canvas;
}

/** One month. `marked` is a date to leave out, because it is drawn apart. */
function page(month, size, fibre, marked, z) {
  const height = Math.round((size * LEAF.height) / LEAF.width);
  return drawn(size, height, (c) => {
    // The fibres keep one real length, however small the picture.
    c.save();
    c.scale(size / 2048, size / 2048);
    c.fillStyle = c.createPattern(fibre, 'repeat');
    c.fillRect(0, 0, 2048, (height * 2048) / size);
    c.restore();
    c.scale(size / LEAF.width, size / LEAF.width);
    const write = (text, x, y, tall, align = 'center') => {
      // Set at 100 px and scaled down, as browsers will not set type a fraction of a pixel high.
      c.save();
      c.translate(x, y);
      c.scale(tall / 100, tall / 100);
      c.font = `400 100px ${FACE}`;
      c.textAlign = align;
      c.fillText(text, 0, 0);
      c.restore();
    };

    c.fillStyle = INK;
    const left = SIDE + COLUMN * 0.5 - FIGURE * 0.5;
    const right = LEAF.width - left;
    write(MONTHS[month.getMonth()], left, 0.165, 0.078, 'left');
    c.fillStyle = 'rgba(8,6,4,0.75)';
    write(String(month.getFullYear()), right, 0.165, 0.038, 'right');
    c.fillStyle = 'rgba(8,6,4,0.66)';
    for (let d = 0; d < 7; d += 1) write('SMTWTFS'[d], SIDE + COLUMN * (d + 0.5), 0.243, 0.025);
    c.fillStyle = 'rgba(8,6,4,0.22)';
    c.fillRect(left, 0.264, right - left, 0.0011);

    c.fillStyle = 'rgba(8,6,4,0.96)';
    const lead = month.getDay();
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= days; day += 1) {
      if (day === marked) continue;
      const { x, y } = cellOf(lead + day - 1);
      write(String(day), x, y + FIGURE * 0.36, FIGURE);
    }

    // Slots for the wire, where the rings really meet this leaf.
    const slot = Math.sqrt(RING ** 2 - (z - RING_Z) ** 2) - LEAF.top;
    c.fillStyle = '#2b241d';
    for (let i = 0; i < HOLES * 2; i += 2) {
      c.fillRect((ringAt(i) + ringAt(i + 1)) / 2 + LEAF.width / 2 - 0.0095, slot - 0.005, 0.019, 0.01);
    }
  });
}

// The ring is one stroke, clockwise from the lower left, that stops short of closing.
const START = 2.2;
const GAP = 0.3;

/** Red holds the ink of the number, green the paint of the ring. */
function paintToday(c, size, day) {
  const unit = size / DECAL;
  const next = scatter(29);
  c.fillStyle = '#000';
  c.fillRect(0, 0, size, size);
  c.translate(size / 2, size / 2);

  const along = (t) => START + t * (Math.PI * 2 - GAP);
  const middle = (t) => unit * (0.042 + 0.0016 * Math.sin(t * 5.2 + 0.6) - 0.0014 * t);
  const half = (t) => {
    const press = 0.62 + 0.38 * Math.cos((t - 0.12) * 5.4) * (1 - t * 0.4);
    return unit * 0.0036 * press * Math.min(1, 0.3 + 2.6 * Math.sqrt(t)) * (1 - 0.86 * smooth(0.6, 1, t));
  };
  const point = (t, off) => {
    const far = middle(t) + off;
    c.lineTo(Math.cos(along(t)) * far * 1.03, Math.sin(along(t)) * far * 0.98);
  };
  // The bristles wander a little; slow waves, as a torn edge would look like a stamp.
  const wander = (t, side) => 1 + 0.045 * Math.sin(t * 23 + side) + 0.03 * Math.sin(t * 61 + side * 2.3);
  const steps = 260;
  c.fillStyle = '#0f0';
  c.beginPath();
  for (let i = 0; i <= steps; i += 1) point(i / steps, half(i / steps) * wander(i / steps, 1));
  for (let i = steps; i >= 0; i -= 1) point(i / steps, -half(i / steps) * wander(i / steps, 4));
  c.closePath();
  c.fill();
  c.lineJoin = 'round';
  c.strokeStyle = '#0f0';
  c.lineWidth = unit * 0.0009;
  c.stroke();
  // Hairs of paper where the brush runs dry.
  for (let k = 0; k < 9; k += 1) {
    const begin = 0.5 + 0.3 * next();
    const end = Math.min(0.99, begin + 0.12 + 0.3 * next());
    const lane = next() * 1.5 - 0.75;
    c.strokeStyle = `rgba(0,0,0,${0.25 + 0.4 * next()})`;
    c.lineWidth = unit * (0.00012 + 0.0002 * next());
    c.beginPath();
    for (let i = 0; i <= 40; i += 1) {
      const t = mix(begin, end, i / 40);
      point(t, half(t) * lane);
    }
    c.stroke();
  }

  c.globalCompositeOperation = 'lighter';
  c.fillStyle = 'rgb(240,0,0)';
  c.font = `400 ${FIGURE * unit}px ${FACE}`;
  c.textAlign = 'center';
  c.fillText(String(day), 0, FIGURE * 0.36 * unit);
}

/** Dark stained wood, almost ink, with the grain running across. */
function grain() {
  const texture = drawn(512, 512, (c) => {
    const next = scatter(13);
    c.fillStyle = '#211a15';
    c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 260; i += 1) {
      const y = next() * 512;
      const sway = next() * 5 - 2.5;
      c.strokeStyle = i % 2 ? `rgba(8,6,4,${0.08 + next() * 0.16})` : `rgba(92,72,54,${0.03 + next() * 0.09})`;
      c.lineWidth = 0.5 + next() * 1.6;
      c.beginPath();
      // The ends meet, so the picture repeats without a seam.
      c.moveTo(0, y);
      c.bezierCurveTo(170, y + sway, 340, y - sway, 512, y);
      c.stroke();
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1.3, 2.2); // solids carry their uv in units
  return texture;
}

/** A flat piece with softened corners and edges, centred, its face towards z. */
function slab(width, height, thick, corner) {
  const soft = 0.003;
  const x = width / 2 - soft;
  const y = height / 2 - soft;
  const shape = new THREE.Shape();
  shape.moveTo(-x + corner, -y);
  shape.lineTo(x - corner, -y);
  shape.quadraticCurveTo(x, -y, x, -y + corner);
  shape.lineTo(x, y - corner);
  shape.quadraticCurveTo(x, y, x - corner, y);
  shape.lineTo(-x + corner, y);
  shape.quadraticCurveTo(-x, y, -x, y - corner);
  shape.lineTo(-x, -y + corner);
  shape.quadraticCurveTo(-x, -y, -x + corner, -y);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thick - soft * 2, bevelEnabled: true, bevelSize: soft, bevelThickness: soft, bevelSegments: 3, curveSegments: 6,
  });
  geometry.translate(0, 0, soft - thick / 2);
  return geometry;
}
