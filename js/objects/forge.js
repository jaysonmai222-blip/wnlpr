// The forge: an iron anvil, a blade laid across it, and three strokes of a hammer that
// turn dull scale into satin steel. The camera ends on the flat of the blade.
//
// Everything is built standing on the floor (y up, blade along x) inside `scene`, which is
// then turned a little and tipped toward the viewer, and scaled so that it stands one unit high.

import { THREE, PALETTE, drawn, release, clamp, mix, smooth } from './studio.js';

const DURATION = 3400;
const STRIKES = [1350, 2000, 2650]; // when the hammer lands
const PLACES = [-0.02, -0.15, 0.1]; // and where along the blade
const REACH = [0.3, 0.52, 1.3]; // how far the finish has run from each once it settles
const SWORD = { from: 180, down: 860 };

const TIP = 0.45; // radians the whole scene leans toward the viewer
const TURN = 0.17; // and turns, for a three-quarter view
const LEAN = 0.45; // the swage's slope, which turns the flat of the blade to the viewer

const BLOCK = 0.15; // heights, floor up
const ANVIL = 0.55;

// The blade in its own space: x along it, y across it, z out of its face.
const BLADE = { from: -0.6, tip: 0.9, point: 0.745, edge: -0.049, ridge: 0.049, spine: 0.071, half: 0.0115 };
const CURVE = 0.075; // rise at one unit from the middle, squared with distance
const BED = 0.034; // how high the middle of the slope stands off the anvil
const FACE = Math.atan2(BLADE.half - 0.0006, BLADE.ridge - BLADE.edge); // the slope of the flat below the ridge

const SPARKS = 14; // to a strike
const SPARK_LIFE = 350;

export function createForge() {
  const group = new THREE.Group();
  const scene = new THREE.Group();
  scene.rotation.set(TIP, TURN, 0);
  group.add(scene);

  const materials = surfaces();
  const anvil = buildAnvil(materials);
  scene.add(anvil);

  // Where the blade lies: the middle of the swage's slope, z square to it.
  const bed = new THREE.Group();
  bed.position.set(0, BLOCK + ANVIL + BED, 0);
  bed.rotation.x = LEAN - Math.PI / 2;
  scene.add(bed);
  const { sword, finish } = buildSword(materials);
  bed.add(sword);

  // The hammer swings in the plane of its handle, square to the flat it strikes.
  const strike = new THREE.Group();
  strike.rotation.x = FACE;
  strike.position.y = 0.008;
  strike.position.z = BLADE.half + 0.0065;
  bed.add(strike);
  const aim = new THREE.Group();
  aim.rotation.set(Math.PI / 2, 0, 0.6, 'ZXY');
  strike.add(aim);
  const { swing, grip } = buildHammer(materials);
  aim.add(swing);
  aim.scale.setScalar(1.2);

  const sparks = buildSparks();
  strike.add(sparks.mesh);

  // One unit high and centred, measured with the sword in place and the hammer away.
  swing.visible = false;
  sparks.mesh.visible = false;
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3();
  for (const part of [anvil, sword]) bounds.expandByObject(part, true);
  const size = bounds.getSize(new THREE.Vector3());
  const unit = 1 / size.y;
  scene.scale.setScalar(unit);
  bounds.getCenter(scene.position).multiplyScalar(-unit);

  // What fades in takes its shadow with it.
  const swordShade = fadingShadow(sword);
  const hammerShade = fadingShadow(swing);

  function seek(ms) {
    const t = clamp(ms, 0, DURATION);

    // What a blow leaves behind in blade and anvil: a short dip that rings out.
    let ring = 0;
    for (const at of STRIKES) ring += recoil(t - at);

    const shown = smooth(SWORD.from, SWORD.from + 380, t);
    const fall = 1 - smooth(SWORD.from, SWORD.down, t);
    const touch = t > SWORD.down - 40 ? Math.sin(clamp((t - SWORD.down + 40) / 170) * Math.PI) : 0;
    sword.visible = shown > 0;
    materials.fadeSword(shown);
    swordShade.density.value = shown;
    // Down in bed space is mostly -z; a little y keeps the fall upright on screen.
    sword.position.set(0, fall * 0.12, BLADE.half + 0.001 + fall * 0.22 + touch * 0.0035 - ring * 0.0035);
    sword.rotation.y = fall * 0.03 + touch * 0.0022 + ring * 0.005;
    anvil.position.y = -ring * 0.0025;

    for (let i = 0; i < 3; i += 1) {
      const p = clamp((t - STRIKES[i]) / 480);
      finish.reach.value.setComponent(i, t < STRIKES[i] ? -1 : REACH[i] * (1 - (1 - p) ** 2.4));
    }

    // The hammer: in from the upper right, three blows, and away the same way.
    const here = smooth(760, 1130, t) * (1 - smooth(2880, 3230, t));
    swing.visible = here > 0;
    const solidity = smooth(0, 0.6, here);
    materials.fadeHammer(solidity);
    hammerShade.density.value = solidity;
    const away = 1 - here;
    const lift = heft(t);
    const between = smooth(1560, 1800, t);
    aim.position.x = mix(mix(PLACES[0], PLACES[1], between), PLACES[2], smooth(2210, 2450, t));
    swing.position.set(grip.x + away * 0.42, grip.y + lift * 0.03 + away * 0.12, 0);
    swing.rotation.z = -lift * 0.41 - away * 0.08;

    sparks.seek(t);
  }

  function focus() {
    group.updateWorldMatrix(true, false);
    sword.updateWorldMatrix(true, false);
    const position = sword.localToWorld(new THREE.Vector3(0, 0, BLADE.half / 2 + 0.0003));
    const turn = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    sword.matrixWorld.decompose(new THREE.Vector3(), turn, scale);
    const normal = new THREE.Vector3(0, -Math.sin(FACE), Math.cos(FACE)).applyQuaternion(turn);
    const up = new THREE.Vector3(0, Math.cos(FACE), Math.sin(FACE)).applyQuaternion(turn);
    return { position, normal, up, width: 0.34 * scale.x, height: 0.094 * scale.x };
  }

  seek(0);
  return {
    group,
    width: size.x * unit,
    duration: DURATION,
    seek,
    focus,
    approach(p) { finish.near.value = clamp(p); },
    dispose() {
      swordShade.material.dispose();
      hammerShade.material.dispose();
      sparks.mesh.dispose();
      release(group);
    },
  };
}

// ---- motion ----

// 0 on the steel, 1 at the top of the stroke. The fall gathers speed all the way down, rests
// on the blade, starts back a little by itself, and only then is lifted.
function heft(t) {
  const [first, , last] = STRIKES;
  if (t <= first - 130) return 0.8 + 0.25 * smooth(960, first - 130, t);
  for (const at of STRIKES) {
    const s = t - at;
    if (s < -130 || s > 520) continue;
    if (s < 0) return 1.05 * (1 - ((s + 130) / 130) ** 2.3);
    if (s < 50) return 0;
    const bounce = 0.11 * Math.sin(clamp((s - 50) / 190) * Math.PI);
    return bounce + 1.05 * smooth(130, at === last ? 560 : 510, s);
  }
  return t < last ? 1.05 : 1.05 * smooth(130, 560, t - last);
}

function recoil(s) {
  return s < 0 || s > 420 ? 0 : Math.exp(-s / 70) * Math.cos(s / 26);
}

// ---- building ----

/** Gives everything under a node a shadow that thins to nothing: a sieve, which the soft edge of the shadow blurs. */
function fadingShadow(node) {
  const density = { value: 1 };
  const material = new THREE.MeshBasicMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDensity = density;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uDensity;')
      .replace('#include <clipping_planes_fragment>', `
        if (fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) >= uDensity) discard;`);
  };
  node.traverse((part) => { if (part.isMesh) part.customDepthMaterial = material; });
  return { density, material };
}

function solid(geometry, material) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Points round a rounded rectangle, starting at the back so that the seam is out of sight. */
function outline(left, right, half, radius, side = 12, corner = 6) {
  const r = Math.min(radius, half * 0.999, (left + right) * 0.499);
  const points = [];
  const corners = [[right - r, -half + r, -90], [right - r, half - r, 0], [-left + r, half - r, 90], [-left + r, -half + r, 180]];
  corners.forEach(([x, z, from], i) => {
    for (let k = 0; k <= corner; k += 1) {
      const a = ((from + (90 * k) / corner) * Math.PI) / 180;
      points.push([x + r * Math.cos(a), z + r * Math.sin(a)]);
    }
    const [nx, nz, next] = corners[(i + 1) % 4];
    const a = (next * Math.PI) / 180;
    const [x0, z0] = points[points.length - 1];
    for (let k = 1; k < side; k += 1) points.push([mix(x0, nx + r * Math.cos(a), k / side), mix(z0, nz + r * Math.sin(a), k / side)]);
  });
  return points;
}

/**
 * A skin over rings of [x, y, z] points, each ring closed, both ends capped flat.
 * Texture runs at `grain` repeats a unit, round the rings or, `lengthwise`, from ring to ring. shade(x, y, z, row) gives the wear, 0 to 1 and over.
 */
function loft(rings, { grain = 2, shade = null, lengthwise = false } = {}) {
  const position = [];
  const uv = [];
  const colour = [];
  const index = [];
  const n = rings[0].length;
  const wide = n + 1;
  const put = (p, u, v, row) => {
    position.push(...p);
    uv.push((lengthwise ? v : u) * grain, (lengthwise ? u : v) * grain);
    const s = shade ? shade(...p, row) : 1;
    colour.push(s, s, s);
  };
  let along = 0;
  const middle = rings[rings.length >> 1];
  const round = [0];
  for (let i = 0; i < n; i += 1) round.push(round[i] + Math.hypot(...middle[i].map((v, k) => v - middle[(i + 1) % n][k])));
  rings.forEach((ring, row) => {
    if (row) along += Math.hypot(...ring[0].map((v, k) => v - rings[row - 1][0][k]));
    for (let i = 0; i <= n; i += 1) put(ring[i % n], round[i], along, row);
  });
  // The signed volume says which way the rings run, so callers need not care.
  const volume = turning(rings);
  const face = (a, b, c) => (volume > 0 ? index.push(a, b, c) : index.push(a, c, b));
  for (let row = 0; row < rings.length - 1; row += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = row * wide + i;
      face(a, a + 1, a + wide);
      face(a + 1, a + wide + 1, a + wide);
    }
  }
  const skin = position.length / 3;
  [0, rings.length - 1].forEach((row) => {
    const ring = rings[row];
    const start = position.length / 3;
    const mid = [0, 1, 2].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / n);
    const flat = [0, 1, 2].map((k) => Math.max(...ring.map((p) => p[k])) - Math.min(...ring.map((p) => p[k])));
    const thin = flat.indexOf(Math.min(...flat));
    const [a, b] = [0, 1, 2].filter((k) => k !== thin);
    for (const p of [mid, ...ring]) put(p, p[a], p[b], row);
    for (let i = 0; i < n; i += 1) {
      const [p, q] = [start + 1 + i, start + 1 + ((i + 1) % n)];
      if (row) face(start, p, q); else face(start, q, p);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // One normal on both sides of the seam, or it shows as a crease.
  const normal = geometry.attributes.normal;
  const sum = new THREE.Vector3();
  const other = new THREE.Vector3();
  for (let i = 0; i < skin; i += wide) {
    sum.fromBufferAttribute(normal, i).add(other.fromBufferAttribute(normal, i + n)).normalize();
    normal.setXYZ(i, sum.x, sum.y, sum.z);
    normal.setXYZ(i + n, sum.x, sum.y, sum.z);
  }
  return geometry;
}

function turning(rings) {
  const n = rings[0].length;
  let volume = 0;
  const tet = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const o = rings[rings.length >> 1][0];
  const at = (p) => p.map((v, k) => v - o[k]);
  for (let row = 0; row < rings.length - 1; row += 1) {
    for (let i = 0; i < n; i += 1) {
      const [a, b] = [at(rings[row][i]), at(rings[row][(i + 1) % n])];
      const [c, d] = [at(rings[row + 1][i]), at(rings[row + 1][(i + 1) % n])];
      volume += tet(a, b, c) + tet(b, d, c);
    }
  }
  return volume;
}

/** A smooth run through rows of numbers, the first of each row being where it falls. */
function through(keys, steps) {
  const rows = [];
  for (let i = 0; i < keys.length - 1; i += 1) {
    const [a, b, c, d] = [keys[Math.max(0, i - 1)], keys[i], keys[i + 1], keys[Math.min(keys.length - 1, i + 2)]];
    const count = Math.max(1, Math.round(steps * (c[0] - b[0])));
    for (let k = 0; k < count; k += 1) {
      const t = k / count;
      rows.push(b.map((v, j) => {
        // Tangents by true spacing, held back so that a flat run stays flat.
        const slope = (p, q) => (q[0] === p[0] ? 0 : (q[j] - p[j]) / (q[0] - p[0]));
        const [s0, s1, s2] = [slope(a, b), slope(b, c), slope(c, d)];
        const ease = (p, q) => (p * q <= 0 ? 0 : (2 * p * q) / (p + q));
        const [m, w] = [i ? ease(s0, s1) : s1, i < keys.length - 2 ? ease(s1, s2) : s1];
        const h = c[0] - b[0];
        return (2 * t ** 3 - 3 * t ** 2 + 1) * v + (t ** 3 - 2 * t ** 2 + t) * h * m + (3 * t ** 2 - 2 * t ** 3) * c[j] + (t ** 3 - t ** 2) * h * w;
      }));
    }
  }
  rows.push(keys[keys.length - 1]);
  return rows;
}

/** Rounds the last corner of a standing shape: rows that draw in by r as they reach the top. */
const eased = (r, count = 4) => Array.from({ length: count + 1 }, (_, i) => {
  const a = (i / count) * (Math.PI / 2);
  return [r * (1 - Math.cos(a)), r * (1 - Math.sin(a))]; // how far in, how far below
});

function buildAnvil({ iron, face, timber, dark, swage }) {
  const root = new THREE.Group();

  // Timber, its corners softened by use.
  const plank = [];
  const w = 0.47;
  const d = 0.235;
  for (const [inward, below] of eased(0.012).reverse()) plank.push(outline(w - inward, w - inward, d - inward, 0.022).map(([x, z]) => [x, below, z]));
  for (const [inward, below] of eased(0.014)) plank.push(outline(w - inward, w - inward, d - inward, 0.022).map(([x, z]) => [x, BLOCK - below, z]));
  root.add(solid(loft(plank, { grain: 1.6 }), timber));

  // Foot, waist, body: height, reach to the left (the heel), to the right, half depth, corner.
  const rows = through([
    [0, 0.335, 0.335, 0.168, 0.03],
    [0.045, 0.335, 0.335, 0.168, 0.03],
    [0.062, 0.322, 0.322, 0.158, 0.03],
    [0.12, 0.235, 0.235, 0.118, 0.034],
    [0.2, 0.19, 0.19, 0.096, 0.036],
    [0.28, 0.2, 0.196, 0.098, 0.034],
    [0.36, 0.285, 0.235, 0.112, 0.026],
    [0.42, 0.405, 0.268, 0.122, 0.018],
    [0.44, 0.43, 0.275, 0.125, 0.014],
    [ANVIL - 0.034, 0.435, 0.278, 0.126, 0.012],
  ], 90);
  const body = rows.map(([y, left, right, half, r]) => outline(left, right, half, r).map(([x, z]) => {
    // The foot is hollowed between its toes, front and back.
    const hollow = 0.17 * Math.exp(-((x / 0.13) ** 2)) * (1 - smooth(0.05, 0.16, y));
    return [x, BLOCK + y, z * (1 - hollow)];
  }));
  root.add(solid(loft(body, { shade: (x, y) => 0.86 + 0.3 * smooth(0.4, 0.5, y - BLOCK) }), iron));

  // The hard face, welded on: a shade brighter, its edges worn bright.
  const plate = [];
  const top = BLOCK + ANVIL;
  const rim = (inward, y) => plate.push(outline(0.438 - inward, 0.281 - inward, 0.129 - inward, 0.012).map(([x, z]) => [x, y, z]));
  for (const [inward, below] of eased(0.004, 2).reverse()) rim(inward, top - 0.036 + below);
  for (const [inward, below] of eased(0.007)) rim(inward, top - below);
  root.add(solid(loft(plate, { shade: (x, y, z, row) => (row > 3 && row < 7 ? 1.5 : 1) }), face));

  // Horn: along x, its top a step below the face, drawn to a blunt point that lifts a little.
  const horn = through([
    // x, top, bottom, half depth
    [0.2, 0.512, 0.33, 0.1],
    [0.34, 0.512, 0.372, 0.103],
    [0.44, 0.512, 0.412, 0.084],
    [0.54, 0.515, 0.452, 0.056],
    [0.62, 0.52, 0.487, 0.028],
    [0.645, 0.518, 0.497, 0.017],
    [0.656, 0.513, 0.504, 0.006],
  ], 70).map(([x, up, down, half]) => Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2 - Math.PI / 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const flat = (v, e) => Math.sign(v) * Math.abs(v) ** e;
    // Flat on top, round beneath.
    const y = (up + down) / 2 + ((up - down) / 2) * flat(c, c > 0 ? 0.55 : 0.95);
    return [x, BLOCK + y, half * flat(s, 0.85)];
  }));
  root.add(solid(loft(horn, { shade: (x, y) => 0.95 + 0.5 * smooth(0.488, 0.512, y - BLOCK) }), iron));

  // Hardy hole and pritchel hole, near the heel.
  const hole = (geometry, x, z) => {
    const mesh = new THREE.Mesh(geometry, dark);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, top + 0.0008, z);
    root.add(mesh);
  };
  hole(new THREE.PlaneGeometry(0.042, 0.042), -0.35, 0.05);
  hole(new THREE.CircleGeometry(0.011, 24), -0.29, 0.085);

  // The swage: a low footed block of the same iron, its top sloped to turn the blade's flat
  // toward the smith. Drawn from its end, the back of it to the right.
  const slope = (x) => BED + 0.0005 + x * Math.tan(LEAN);
  const profile = new THREE.Shape();
  [[-0.062, 0], [0.066, 0], [0.066, 0.013], [0.054, 0.017], [0.0525, slope(0.047)], [0.047, slope(0.047)], [-0.044, slope(-0.044)], [-0.05, 0.009], [-0.062, 0.007]]
    .forEach(([x, y], i) => (i ? profile.lineTo(x, y) : profile.moveTo(x, y)));
  const long = 0.23;
  const block = new THREE.ExtrudeGeometry(profile, { depth: long, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.004, bevelOffset: -0.003, bevelSegments: 3 });
  block.rotateY(Math.PI / 2);
  block.translate(-long / 2, top - 0.001, 0);
  const { uv, position } = block.attributes;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, position.getX(i) * 2, (position.getZ(i) - position.getY(i)) * 2);
  root.add(solid(block, swage));
  return root;
}

const bend = (x) => CURVE * x * x;

function buildSword({ steel, finish, brass, cloth, skin, fitting }) {
  const sword = new THREE.Group();
  const { from, tip, point, edge, ridge, spine, half } = BLADE;

  // Cross-sections of the blade. Each face is its own strip, so that the ridge stays crisp.
  const section = (x) => {
    const f = clamp((x - point) / (tip - point));
    const slim = 1 - 0.24 * clamp((x - 0.15) / (point - 0.15)) ** 1.3;
    const top = spine * slim;
    const cut = mix(edge * slim, top, f ** 1.9);
    const line = mix(ridge * slim, top, f ** 2.2);
    const deep = half * mix(1, 0.75, smooth(0, point, x)) * (1 - f) ** 0.6;
    const up = bend(x);
    return { cut: [cut + up, 0.0006 * (1 - f)], line: [line + up, deep], top: [top + up, deep * 0.72], crown: [top + up + 0.003 * (1 - f), 0] };
  };
  const stations = [];
  for (let i = 0; i <= 90; i += 1) stations.push(mix(from, point, i / 90));
  for (let i = 1; i <= 40; i += 1) stations.push(mix(point, tip, 1 - (1 - i / 40) ** 1.7));
  const position = [];
  const uv = [];
  const index = [];
  const strip = (a, b, va, vb, side) => {
    const start = position.length / 3;
    stations.forEach((x) => {
      const s = section(x);
      position.push(x, s[a][0], s[a][1] * side, x, s[b][0], s[b][1] * side);
      uv.push(x, va, x, vb);
    });
    for (let i = 0; i < stations.length - 1; i += 1) {
      const p = start + i * 2;
      if (side > 0) index.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
      else index.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
    }
  };
  for (const side of [1, -1]) {
    strip('cut', 'line', 0, 1, side);
    strip('line', 'top', 1, 2, side);
    strip('top', 'crown', 2, 3, side);
  }
  const blade = new THREE.BufferGeometry();
  blade.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  blade.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  blade.setIndex(index);
  blade.computeVertexNormals();
  sword.add(solid(blade, steel));

  // Rounds along the sword: x, half height, half thickness; carried on the same curve.
  const oval = (rows, { square = 1, count = 40, mid = 0.012, ...rest } = {}) => loft(rows.map(([x, tall, thick]) => Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2 - Math.PI / 2;
    const flat = (v) => Math.sign(v) * Math.abs(v) ** square;
    return [x, mid + bend(x) + tall * flat(Math.cos(a)), thick * flat(Math.sin(a))];
  })), rest);

  sword.add(solid(oval([[-0.606, 0.066, 0.0155], [-0.56, 0.0655, 0.015], [-0.556, 0.064, 0.013]], { square: 0.6 }), brass));
  sword.add(solid(oval([[-0.62, 0.088, 0.066], [-0.6185, 0.091, 0.069], [-0.6095, 0.091, 0.069], [-0.608, 0.088, 0.066]], { square: 0.9, count: 64 }), fitting));
  sword.add(solid(oval([[-0.644, 0.043, 0.0275], [-0.62, 0.044, 0.0285]]), fitting));
  const [near, far] = [-0.642, -0.948];
  const tall = (x) => 0.0385 - 0.004 * Math.sin(((x - far) / (near - far)) * Math.PI);
  const thick = (x) => 0.0245 - 0.003 * Math.sin(((x - far) / (near - far)) * Math.PI);
  sword.add(solid(oval(Array.from({ length: 20 }, (_, i) => mix(far, near, i / 19)).map((x) => [x, tall(x), thick(x)]), { grain: 6 }), skin));
  sword.add(solid(oval([[-0.968, 0.02, 0.012], [-0.966, 0.031, 0.019], [-0.96, 0.039, 0.025], [-0.952, 0.0425, 0.028], [-0.936, 0.0425, 0.028]]), fitting));

  // The wrap: two flat cords wound against each other, leaving diamonds where they cross.
  for (const way of [1, -1]) {
    const turns = 5;
    const steps = 400;
    const across = [-1, -0.72, 0, 0.72, 1];
    const points = [];
    const faces = [];
    for (let i = 0; i <= steps; i += 1) {
      // Half a turn apart, so that they cross on the flats and not on the edges.
      const a = way * (i / steps) * turns * Math.PI * 2 + (way > 0 ? 0 : Math.PI);
      const x0 = mix(near - 0.012, far + 0.022, i / steps);
      across.forEach((q, k) => {
        const x = x0 + q * 0.0105;
        const lie = (k === 0 || k === 4 ? 0.0004 : 0.0034) + (way > 0 ? 0.0012 * (1 - Math.cos(2 * a)) : 0);
        points.push(x, 0.012 + bend(x) + (tall(x) + lie) * Math.cos(a), (thick(x) + lie) * Math.sin(a));
        if (i < steps && k < 4) {
          const p = i * 5 + k;
          if (way > 0) faces.push(p, p + 1, p + 5, p + 1, p + 6, p + 5);
          else faces.push(p, p + 5, p + 1, p + 1, p + 5, p + 6);
        }
      });
    }
    const cord = new THREE.BufferGeometry();
    cord.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    cord.setIndex(faces);
    cord.computeVertexNormals();
    sword.add(solid(cord, cloth));
  }
  return { sword, finish };
}

// The hammer stands on its striking face at the origin, handle along +x. It hangs from the
// end of the handle, where a hand would be, and that is what the stroke turns about.
function buildHammer({ head, handle }) {
  const EYE = 0.125;
  const grip = new THREE.Vector3(0.56, EYE, 0);
  const swing = new THREE.Group();
  const hammer = new THREE.Group();
  hammer.position.copy(grip).negate();
  swing.add(hammer);
  const rows = [
    [0, 0.018, 0.018, 0.017], [0.0012, 0.034, 0.034, 0.02], [0.004, 0.041, 0.041, 0.021], [0.009, 0.0445, 0.0445, 0.021],
    [0.03, 0.0455, 0.0455, 0.02], [0.05, 0.044, 0.044, 0.018], [0.075, 0.0425, 0.041, 0.014],
    [0.16, 0.0425, 0.041, 0.013], [0.2, 0.039, 0.038, 0.014], [0.214, 0.037, 0.036, 0.014], [0.219, 0.033, 0.032, 0.014], [0.2205, 0.026, 0.025, 0.014],
  ];
  const iron = rows.map(([y, w, d, r]) => outline(w, w, d, r, 6, 6).map(([x, z]) => [x, y, z]));
  hammer.add(solid(loft(iron, { grain: 3, shade: (x, y) => 1 + 0.55 * (1 - smooth(0.006, 0.04, y)) }), head));

  const shaft = through([
    [-0.06, 0.017, 0.0115], [-0.056, 0.0195, 0.0135], [0.05, 0.0195, 0.0135], [0.2, 0.0165, 0.0125],
    [0.42, 0.019, 0.0145], [0.6, 0.0215, 0.0165], [0.63, 0.021, 0.016], [0.638, 0.017, 0.012],
  ], 60).map(([x, tall, thick]) => Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2;
    return [x, EYE + tall * Math.sin(a), thick * Math.cos(a)];
  }));
  hammer.add(solid(loft(shaft, { grain: 2.2, lengthwise: true }), handle));
  return { swing, grip };
}

// ---- sparks ----

// Every spark is thrown once, from a fixed table, and its place is worked out from its age.
function buildSparks() {
  let seed = 7319;
  const chance = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const list = [];
  STRIKES.forEach((at, i) => {
    for (let k = 0; k < SPARKS; k += 1) {
      const a = ((k + chance() * 0.8) / SPARKS) * Math.PI * 2;
      const speed = 0.55 + 1.15 * chance() ** 1.6;
      list.push({
        at,
        life: SPARK_LIFE * (0.6 + 0.4 * chance()),
        x: PLACES[i] + Math.cos(a) * 0.045,
        y: Math.sin(a) * 0.03,
        go: new THREE.Vector3(Math.cos(a) * speed, Math.sin(a) * speed * 0.55 + 0.25, 0.25 + 0.55 * chance()),
        size: 0.0012 + 0.0009 * chance(),
      });
    }
  });
  const material = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), material, list.length);
  mesh.frustumCulled = false;
  const down = new THREE.Vector3(0, -Math.sin(LEAN), -Math.cos(LEAN)).multiplyScalar(2.6); // gravity, as the bed sees it
  const place = new THREE.Vector3();
  const speed = new THREE.Vector3();
  const size = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const along = new THREE.Vector3(1, 0, 0);
  const matrix = new THREE.Matrix4();
  const colour = new THREE.Color();
  const [ivory, amber, crimson] = ['#fff0cf', '#d98a45', PALETTE.crimson].map((c) => new THREE.Color(c));
  list.forEach((_, i) => mesh.setColorAt(i, ivory));

  function seek(t) {
    let any = false;
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      const age = (t - s.at) / s.life;
      const alive = age > 0 && age < 1;
      any ||= alive;
      if (!alive) {
        matrix.makeScale(0, 0, 0);
      } else {
        const sec = (t - s.at) / 1000;
        place.set(s.x, s.y, 0.004).addScaledVector(s.go, sec).addScaledVector(down, (sec * sec) / 2);
        speed.copy(s.go).addScaledVector(down, sec);
        const long = speed.length();
        turn.setFromUnitVectors(along, speed.divideScalar(long));
        const thin = s.size * (1 - age ** 3);
        size.set(Math.max(thin, long * 0.014 * (1 - age * 0.6)), thin, thin);
        matrix.compose(place, turn, size);
        if (age < 0.5) colour.lerpColors(ivory, amber, (age / 0.5) ** 2);
        else colour.lerpColors(amber, crimson, clamp((age - 0.5) / 0.3));
        mesh.setColorAt(i, colour);
      }
      mesh.setMatrixAt(i, matrix);
    }
    mesh.visible = any;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }
  return { mesh, seek };
}

// ---- surfaces ----

/**
 * A square of soft noise that repeats at the edges, as numbers from 0 to 1. Each layer is
 * [cells across, cells down, weight]. Columns are worked out once and rows blended in turn,
 * because this runs while someone waits.
 */
function clouds(size, layers, seed) {
  const field = new Float32Array(size * size);
  let s = seed;
  for (const [across, down, weight] of layers) {
    const table = new Float32Array(across * down);
    for (let i = 0; i < table.length; i += 1) {
      s = (s * 16807) % 2147483647;
      table[i] = s / 2147483647;
    }
    const ease = (t) => t * t * (3 - 2 * t);
    // The table's rows drawn out to the full width, then blended downwards.
    const row = (j, into) => {
      for (let x = 0; x < size; x += 1) {
        const u = (x * across) / size;
        const i = Math.floor(u);
        const a = table[j * across + i];
        into[x] = a + (table[j * across + ((i + 1) % across)] - a) * ease(u - i);
      }
      return into;
    };
    let upper = row(0, new Float32Array(size));
    let lower = row(1 % down, new Float32Array(size));
    let at = 0;
    for (let y = 0; y < size; y += 1) {
      const v = (y * down) / size;
      const j = Math.floor(v);
      if (j !== at) {
        [upper, lower] = [lower, row((j + 1) % down, upper)];
        at = j;
      }
      const t = ease(v - j);
      const start = y * size;
      for (let x = 0; x < size; x += 1) field[start + x] += (upper[x] + (lower[x] - upper[x]) * t) * weight;
    }
  }
  return field;
}

/** A texture from numbers: tone(i) gives a pixel's colour as 0xBBGGRR. */
function painted(size, colour, tone) {
  const texture = drawn(size, size, (context) => {
    const image = context.createImageData(size, size);
    const pixels = new Uint32Array(image.data.buffer);
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = 0xff000000 | tone(i);
    context.putImageData(image, 0, 0);
  }, { colour });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

const pixel = (r, g, b) => ((b * 255) << 16) | ((g * 255) << 8) | (r * 255);

function surfaces() {
  // Forged iron: broad hammer marks, then fine tooth, then a few pits. The relief is read
  // from red and the roughness from green, so one texture does for both.
  const size = 512;
  const forged = clouds(size, [[9, 9, 0.45], [19, 19, 0.25], [64, 64, 0.16], [128, 128, 0.14]], 4177);
  const pits = clouds(size, [[40, 40, 1]], 911);
  const relief = painted(size, false, (i) => {
    const depth = clamp(forged[i] - clamp((pits[i] - 0.83) * 5) * 0.4);
    return pixel(depth, 0.72 + 0.28 * forged[(i + 71869) % forged.length], 0);
  });
  const patina = clouds(256, [[7, 7, 0.26], [31, 31, -0.12]], 5021);
  const tone = painted(256, true, (i) => {
    const g = 0.74 + patina[i];
    return pixel(g, g * 0.99, g * 0.985);
  });
  // Timber: long streaks, with a few darker lines of grain. Its own colour serves as its relief.
  const oak = clouds(size, [[3, 46, 0.55], [9, 138, 0.45]], 7741);
  const lines = clouds(size, [[4, 61, 0.6], [7, 110, 0.4]], 2609);
  const sway = Array.from({ length: size }, (_, x) => Math.round(4 * Math.sin((x / size) * Math.PI * 2) + 2 * Math.sin((x / size) * Math.PI * 6 + 1)));
  const grain = painted(size, true, (i) => {
    const at = (i + sway[i % size] * size + oak.length) % oak.length;
    const g = 0.5 + 0.5 * oak[at] - 0.35 * clamp((lines[at] - 0.7) * 6);
    return pixel(g, g * 0.96, g * 0.9);
  });

  const metal = (options) => new THREE.MeshStandardMaterial({ map: tone, roughnessMap: relief, bumpMap: relief, metalness: 0.75, ...options });
  const iron = metal({ color: '#5b5b5d', metalness: 0.5, roughness: 0.56, bumpScale: 3, vertexColors: true });
  const face = metal({ color: '#85858a', metalness: 0.65, roughness: 0.5, bumpScale: 0.7, vertexColors: true });
  const swage = metal({ color: '#4b4a4b', metalness: 0.5, roughness: 0.6, bumpScale: 2 });
  const timber = new THREE.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 2.5, color: '#3f3026', roughness: 0.86 });
  const dark = new THREE.MeshBasicMaterial({ color: '#0f0d0b' });

  const fades = { transparent: true };
  const head = metal({ color: '#5f5952', roughness: 0.56, bumpScale: 1.2, vertexColors: true, ...fades });
  const handle = new THREE.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 0.8, color: '#a07b55', roughness: 0.66, ...fades });
  const brass = new THREE.MeshStandardMaterial({ color: '#6e5a38', metalness: 0.7, roughness: 0.55, ...fades });
  const fitting = metal({ color: '#3d3833', roughness: 0.6, bumpScale: 0.8, ...fades });
  const cloth = new THREE.MeshStandardMaterial({ color: '#1f1b18', roughness: 0.88, side: THREE.DoubleSide, ...fades });
  const skin = new THREE.MeshStandardMaterial({ map: tone, bumpMap: relief, bumpScale: 3, color: '#6f6353', roughness: 0.8, ...fades });
  const { steel, finish } = bladeSteel();

  const swordSurfaces = [steel, brass, fitting, cloth, skin];
  return {
    iron, face, timber, dark, swage, head, handle, brass, fitting, cloth, skin, steel, finish,
    fadeSword(v) { for (const one of swordSurfaces) one.opacity = v; },
    fadeHammer(v) { head.opacity = v; handle.opacity = v; },
  };
}

// The blade carries two surfaces, scale and polish, and shows one or the other by how far each
// blow has carried. It is worked out in the shader so that it stays sharp as the camera closes in.
// Its uv is the place along the blade in units, and across: 0 edge, 1 ridge, 2 spine.
function bladeSteel() {
  const finish = {
    reach: { value: new THREE.Vector3(-1, -1, -1) },
    places: { value: new THREE.Vector3(...PLACES) },
    near: { value: 0 },
    paper: { value: new THREE.Color(PALETTE.paper) },
  };
  const steel = new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 1, roughness: 0.4, transparent: true });
  steel.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uReach: finish.reach, uPlaces: finish.places, uNear: finish.near, uPaper: finish.paper });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vAlong;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vAlong;
        uniform vec3 uReach;
        uniform vec3 uPlaces;
        uniform vec3 uPaper;
        uniform float uNear;
        float hash2(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
        float cloud(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float X = vAlong.x + 4.0;
        float V = vAlong.y;
        float scaleA = cloud(vec2(X * 26.0, V * 2.6));
        // Turned out of line with the blade, or the flakes read as squares.
        vec2 flake = mat2(0.8, 0.6, -0.6, 0.8) * vec2(X * 80.0, V * 7.6);
        float scaleB = cloud(flake) * 0.6 + cloud(flake.yx * 2.3 + 7.0) * 0.4;
        float scaleTone = scaleA * 0.6 + scaleB * 0.4;
        vec3 far = abs(vec3(vAlong.x) - uPlaces) - uReach + (scaleTone - 0.5) * 0.13;
        float polished = 1.0 - smoothstep(-0.09, 0.02, min(far.x, min(far.y, far.z)));
        // The temper line: a slow wave near the edge, crisp below and misty above.
        float wave = 0.33 + 0.10 * (cloud(vec2(X * 15.0, 3.0)) - 0.5) + 0.07 * (cloud(vec2(X * 41.0, 9.0)) - 0.5);
        float temper = 1.0 - smoothstep(wave - 0.025, wave + 0.02, V);
        float mist = 1.0 - smoothstep(wave, wave + 0.26, V + 0.1 * (cloud(vec2(X * 60.0, V * 9.0)) - 0.5));
        float hada = cloud(vec2(X * 22.0, V * 26.0)) * 0.6 + cloud(vec2(X * 70.0, V * 60.0)) * 0.4;
        vec3 satin = mix(vec3(0.165, 0.171, 0.180), vec3(0.37, 0.373, 0.375), max(temper * 0.95, mist * 0.45));
        satin *= 0.95 + 0.1 * hada;
        // A flat face mirrors one thing from end to end, so the window's slow falloff is drawn in.
        satin *= 0.74 + 0.55 * cloud(vec2(X * 2.3 + V * 0.12, 5.0));
        satin = mix(satin, vec3(0.11, 0.11, 0.112), step(1.0, V)); // burnished dark above the ridge
        float ridge = 1.0 - smoothstep(0.0, 0.03, abs(V - 1.0));
        satin = mix(satin, vec3(0.5, 0.495, 0.48), ridge * 0.7);
        vec3 crust = mix(vec3(0.026, 0.024, 0.023), vec3(0.090, 0.080, 0.073), scaleTone);
        crust *= 1.0 + ridge * 0.7;
        diffuseColor.rgb = mix(crust, satin, polished);`)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = mix(0.72 + 0.2 * (scaleB - 0.5), mix(0.36, 0.5, max(temper, mist * 0.6)), polished);`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mix(0.45, 0.95, polished);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (1.0 - polished) * 0.35 * vec3(scaleA - 0.5, scaleB - 0.5, 0.0));`)
      .replace('#include <opaque_fragment>', `
        // The window's glint is held below the brightness of paper, so the steel never glares.
        outgoingLight /= pow(1.0 + pow(max(outgoingLight, 0.0) / uPaper, vec3(4.0)), vec3(0.25));
        // Closing in: a calm light slides along to the middle, and then the steel is paper.
        float slide = exp(-pow((vAlong.x - mix(-0.34, 0.0, smoothstep(0.1, 0.8, uNear))) / 0.13, 2.0));
        float whole = smoothstep(0.5, 0.98, uNear);
        float light = max(whole, slide * 0.55 * smoothstep(0.15, 0.7, uNear));
        outgoingLight = mix(outgoingLight, uPaper, uNear >= 1.0 ? 1.0 : light);
        #include <opaque_fragment>`);
  };
  return { steel, finish };
}
