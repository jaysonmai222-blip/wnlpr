// An iron vault: the wheel turns, the bolts draw back, the heavy door swings out, and a plain
// warm chamber lies behind it.
// Measures are in units (the body is one unit square). Everything on the front is placed from
// FACE, the plane of the front plate, and everything that swings hangs from one pivot.

import { THREE, PALETTE, drawn, release, clamp, mix, smooth } from './studio.js';

const TAU = Math.PI * 2;
const DURATION = 3200;
const HALF = 0.5;
const FACE = 0.1;
const DEPTH = 0.55;
const WALL = FACE - 0.35; // the back wall of the chamber
const THROAT = 0.35; // the narrowest radius of the opening
const FOCUS = { width: 0.54, height: 0.44 }; // the largest calm rectangle inside THROAT

// The pivot stands proud of the collar and out at the edge, so that the thick plug swings
// entirely clear of the opening.
const PIVOT = { x: 0.515, z: FACE + 0.045 };
const OPEN = (116 * Math.PI) / 180;
const HINGES = [0.16, -0.16];

const BOLTS = 12;
const BOLT_Z = FACE + 0.012;
const BOLT_LENGTH = 0.15;
const BOLT_OUT = 0.467; // the bolt's tip, inside the collar
const BOLT_IN = 0.411; // and clear of it

/** The vault keeps no date, so it takes nothing from the options every object is given. */
export function createVault() {
  const group = new THREE.Group();
  const inner = new THREE.Group(); // turned and shifted here; the stage has `group` to itself
  group.add(inner);
  const surfaces = makeSurfaces();
  const add = (parent, geometry, material, shadows = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    return mesh;
  };

  buildBody(inner, add, surfaces);
  const chamber = buildChamber(inner, add);
  const door = buildDoor(inner, add, surfaces);

  const place = new THREE.Object3D();

  function setBolts(ms) {
    for (let i = 0; i < BOLTS; i++) {
      // Driven by one wheel, but each with its own play in the linkage.
      const late = ((i * 5) % BOLTS) * 9;
      const drawnBack = smooth(1010 + late, 1370 + late, ms);
      const angle = ((i + 0.5) / BOLTS) * TAU;
      poseRadial(place, angle, mix(BOLT_OUT, BOLT_IN, drawnBack) - BOLT_LENGTH / 2, BOLT_Z);
      door.bolts.setMatrixAt(i, place.matrix);
      poseRadial(place, angle, mix(0.262, 0.228, drawnBack), FACE - 0.207);
      door.rods.setMatrixAt(i, place.matrix);
    }
    door.bolts.instanceMatrix.needsUpdate = true;
    door.rods.instanceMatrix.needsUpdate = true;
  }

  function seek(ms) {
    const turn = smooth(0, 1500, ms) * 0.55 + smooth(1500, 3000, ms) * 0.45;
    const swing = smooth(1560, 3180, ms);

    inner.rotation.set(0.05 * turn, 0.11 * turn, 0);
    // The open door hangs out to the right; the body gives way to the left to balance it.
    inner.position.x = -0.022 - 0.31 * swing;

    // The wheel is reluctant to start, runs on by its own weight, passes its stop a little
    // and falls back on it.
    const run = clamp((ms - 130) / 1050);
    const past = clamp((ms - 1000) / 420);
    const wheel = smooth(0, 1, Math.pow(run, 1.25)) + 0.022 * Math.sin(past * Math.PI) ** 2 * (1 - past * 0.4);
    door.wheel.rotation.z = -4.4 * wheel;
    door.dial.rotation.z = 1.5 * wheel;

    setBolts(ms);
    door.group.rotation.y = OPEN * swing;

    const warm = smooth(1600, 3100, ms);
    chamber.light.intensity = 0.13 * warm;
    surfaces.throat.emissiveIntensity = 0.05 * warm;
    chamber.lining.emissiveIntensity = 0.42 * warm;
    chamber.wall.emissiveIntensity = 0.64 * warm;
  }

  function focus() {
    chamber.veil.updateWorldMatrix(true, false);
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const normal = new THREE.Vector3();
    chamber.veil.matrixWorld.extractBasis(right, up, normal);
    const position = new THREE.Vector3().setFromMatrixPosition(chamber.veil.matrixWorld);
    const width = FOCUS.width * right.length();
    const height = FOCUS.height * up.length();
    return { position, normal: normal.normalize(), up: up.normalize(), width, height };
  }

  function approach(p) {
    chamber.veil.material.opacity = smooth(0.1, 0.95, p);
    chamber.veil.visible = p > 0.1;
  }

  function dispose() {
    release(group);
    inner.traverse((node) => node.isInstancedMesh && node.dispose());
    Object.values(surfaces).forEach((material) => material.dispose());
  }

  approach(0);
  seek(0);
  return { group, width: 1.05, duration: DURATION, seek, focus, approach, dispose };
}

function buildBody(parent, add, { iron, dark, throat }) {
  const plate = (size, corner, hole, back, front, bevel) => {
    const shape = roundedSquare(size - bevel * 2, corner);
    const cut = new THREE.Path();
    cut.absarc(0, 0, hole, 0, TAU, true);
    shape.holes.push(cut);
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: front - back - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 24,
    });
    geometry.translate(0, 0, back + bevel);
    return geometry;
  };
  // Three thick courses with fine shadowed seams between them, and a plate set on the front.
  const rear = FACE - DEPTH;
  add(parent, finish(
    plate(HALF * 2, 0.035, 0.45, FACE - 0.15, FACE - 0.014, 0.012),
    plate(HALF * 2 - 0.012, 0.03, 0.45, FACE - 0.34, FACE - 0.156, 0.006),
    plate(HALF * 2 - 0.012, 0.03, 0.45, rear, FACE - 0.346, 0.006),
    plate(0.93, 0.03, 0.45, FACE - 0.03, FACE, 0.006),
  ), iron);
  add(parent, finish(plate(HALF * 2 - 0.03, 0.03, 0.44, rear + 0.01, FACE - 0.02, 0.002)), dark);

  // The collar the bolts run into, stepping down into the throat to meet the steps of the door.
  // The two inner steps are a piece of their own, to take the warmth of the chamber.
  add(parent, finish(turned([[0.45, FACE - 0.225], [THROAT, FACE - 0.225], [0.361, FACE - 0.116], [0.39, FACE - 0.116], [0.392, FACE - 0.066]])), throat);
  add(parent, finish(turned([
    [0.392, FACE - 0.066], [0.42, FACE - 0.066], [0.42, FACE + 0.034], [0.468, FACE + 0.034], [0.482, FACE + 0.02], [0.482, FACE - 0.02],
  ])), iron);

  // Sockets for the bolts, seen in the collar once the door is away.
  const sockets = new THREE.InstancedMesh(finish(new THREE.CylinderGeometry(0.0195, 0.0195, 0.003, 24)), dark, BOLTS);
  const place = new THREE.Object3D();
  for (let i = 0; i < BOLTS; i++) {
    poseRadial(place, ((i + 0.5) / BOLTS) * TAU, 0.4195, BOLT_Z);
    sockets.setMatrixAt(i, place.matrix);
  }
  sockets.receiveShadow = true;
  parent.add(sockets);

  // Low rivets in the corners, where the collar leaves room for them.
  const spots = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const [a, b] of [[0.425, 0.425], [0.425, 0.335], [0.335, 0.425]]) spots.push([x * a, y * b]);
  const rivets = new THREE.InstancedMesh(finish(turned([[0, 0.007], [0.01, 0.0055], [0.0165, -0.002]], 14)), iron, spots.length);
  spots.forEach(([x, y], i) => {
    place.rotation.set(0, 0, 0);
    place.position.set(x, y, FACE);
    place.updateMatrix();
    rivets.setMatrixAt(i, place.matrix);
  });
  rivets.castShadow = rivets.receiveShadow = true;
  parent.add(rivets);

  // The fixed halves of the hinges.
  add(parent, finish(...HINGES.flatMap((y) => [0.058, -0.058].flatMap((off) => [
    barrel(PIVOT.x, y + off, PIVOT.z, 0.028, 0.036),
    block(0.05, 0.034, 0.056, 0.005, PIVOT.x - 0.008, y + off, FACE - 0.008),
  ]))), iron);
}

function buildChamber(parent, add) {
  const warm = '#efdfc3';
  const lining = new THREE.MeshStandardMaterial({
    color: '#8d816b', roughness: 1, emissive: warm, emissiveIntensity: 0, envMapIntensity: 0.5,
  });
  const wall = new THREE.MeshStandardMaterial({ color: '#8f8470', roughness: 1, emissive: warm, emissiveIntensity: 0, envMapIntensity: 0.6 });
  const tube = turned([[0.418, WALL], [0.43, WALL + 0.012], [0.43, FACE - 0.226], [0.352, FACE - 0.226]]);
  add(parent, tube, lining);
  add(parent, new THREE.CircleGeometry(0.432, 96).translate(0, 0, WALL), wall);

  // Paper laid over the wall as the camera closes in: unlit, so that it ends as the page itself.
  const paper = new THREE.MeshBasicMaterial({ color: PALETTE.paper, transparent: true, opacity: 0, toneMapped: false, fog: false });
  const veil = add(parent, new THREE.CircleGeometry(0.428, 96), paper, false);
  veil.position.z = WALL + 0.003;

  // A quiet lamp in the throat, for the spill on the rim and on the back of the door.
  const light = new THREE.PointLight('#ffdfb4', 0, 1.1, 2);
  light.position.set(0, 0.04, FACE - 0.06);
  parent.add(light);
  return { lining, wall, veil, light };
}

function buildDoor(parent, add, { iron, dark, steel, brass, face }) {
  const group = new THREE.Group();
  group.position.set(PIVOT.x, 0, PIVOT.z);
  parent.add(group);
  const leaf = new THREE.Group(); // back to the vault's own measures
  leaf.position.set(-PIVOT.x, 0, -PIVOT.z);
  group.add(leaf);

  // One turned piece: raised middle, sunk track for the bolts, lip, then three steps to the back.
  add(leaf, finish(turned([
    [0, FACE + 0.006], [0.222, FACE + 0.006], [0.23, FACE - 0.002], [0.23, FACE - 0.014], [0.394, FACE - 0.014],
    [0.405, FACE - 0.022], [0.405, FACE - 0.06], [0.376, FACE - 0.06], [0.374, FACE - 0.11], [0.344, FACE - 0.11],
    [0.335, FACE - 0.21], [0.302, FACE - 0.21], [0.298, FACE - 0.195], [0.142, FACE - 0.195], [0.138, FACE - 0.216], [0, FACE - 0.216],
  ])), iron);

  // Hinge straps, reaching over the collar and down on to the door.
  add(leaf, finish(...HINGES.flatMap((y) => [
    strap(y),
    block(0.095, 0.05, 0.056, 0.005, 0.322, y, FACE - 0.018),
    barrel(PIVOT.x, y, PIVOT.z, 0.028, 0.076),
  ])), iron);
  add(leaf, finish(...HINGES.flatMap((y) => [0.3, 0.352].map((x) => {
    const head = turned([[0, 0.007], [0.0085, 0.006], [0.0115, 0]], 16);
    return head.translate(x, y, FACE + 0.074);
  }))), steel);

  const guides = new THREE.InstancedMesh(finish(block(0.056, 0.046, 0.046, 0.005, 0, 0, 0)), iron, BOLTS);
  const place = new THREE.Object3D();
  for (let i = 0; i < BOLTS; i++) {
    const angle = ((i + 0.5) / BOLTS) * TAU;
    place.position.set(Math.cos(angle) * 0.333, Math.sin(angle) * 0.333, FACE - 0.016);
    place.rotation.set(0, 0, angle);
    place.updateMatrix();
    guides.setMatrixAt(i, place.matrix);
  }
  const bolts = new THREE.InstancedMesh(finish(turnedBar(0.0165, BOLT_LENGTH)), steel, BOLTS);
  const rods = new THREE.InstancedMesh(finish(turnedBar(0.0125, 0.13)), steel, BOLTS);
  for (const mesh of [guides, bolts, rods]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false; // its instances move, and its bounds would be those of the first pose
    leaf.add(mesh);
  }

  // The wheel on its boss.
  const wheel = new THREE.Group();
  wheel.position.z = FACE + 0.066;
  leaf.add(wheel);
  const parts = [new THREE.TorusGeometry(0.158, 0.0135, 14, 96), turned([[0, 0.022], [0.066, 0.022], [0.074, 0.016], [0.074, -0.014], [0.036, -0.018], [0.036, -0.036], [0.066, -0.05], [0.066, -0.058]], 64)];
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.LatheGeometry([
      [0.0125, 0.03], [0.0095, 0.09], [0.0095, 0.15], [0.0095, 0.17], [0.0115, 0.18], [0.0125, 0.195], [0.0105, 0.206], [0.006, 0.211], [0, 0.212],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 12);
    parts.push(spoke.rotateZ((i / 5) * TAU));
  }
  add(wheel, finish(...parts), steel);

  const dial = add(leaf, new THREE.CircleGeometry(0.06, 72).translate(0, 0, FACE + 0.0888), face);
  add(leaf, finish(turned([[0.0595, FACE + 0.086], [0.0605, FACE + 0.0905], [0.0635, FACE + 0.0905], [0.0645, FACE + 0.086]], 64)), brass);
  return { group, wheel, dial, bolts, rods };
}

function strap(y) {
  const shape = new THREE.Shape();
  shape.moveTo(PIVOT.x, -0.033);
  shape.lineTo(PIVOT.x, 0.033);
  shape.lineTo(0.295, 0.023);
  shape.absarc(0.295, 0, 0.023, Math.PI / 2, Math.PI * 1.5, false);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.024, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.005, bevelSegments: 3, curveSegments: 20 });
  return geometry.translate(0, y, FACE + 0.043);
}

// ---- Shapes -------------------------------------------------------------------------------

function roundedSquare(size, corner) {
  const h = size / 2;
  const shape = new THREE.Shape();
  shape.absarc(h - corner, h - corner, corner, 0, Math.PI / 2, false);
  shape.absarc(corner - h, h - corner, corner, Math.PI / 2, Math.PI, false);
  shape.absarc(corner - h, corner - h, corner, Math.PI, Math.PI * 1.5, false);
  shape.absarc(h - corner, corner - h, corner, Math.PI * 1.5, TAU, false);
  return shape;
}

/** A bevelled block standing on z, centred on x and y. */
function block(width, height, depth, bevel, x, y, z) {
  const shape = new THREE.Shape();
  const w = width / 2 - bevel;
  const h = height / 2 - bevel;
  shape.moveTo(-w, -h);
  shape.lineTo(w, -h);
  shape.lineTo(w, h);
  shape.lineTo(-w, h);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: depth - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 });
  return geometry.translate(x, y, z + bevel);
}

/** A bar along y with softened ends. */
function turnedBar(radius, length) {
  const e = 0.003;
  const h = length / 2;
  return lathe([[0, h], [radius - e, h], [radius, h - e], [radius, e - h], [radius - e, -h], [0, -h]], 16);
}

const barrel = (x, y, z, radius, length) => turnedBar(radius, length).translate(x, y, z);

/** A piece turned about z from [radius, z] points, front to back. */
const turned = (points, segments = 112) => lathe(points, segments).rotateX(Math.PI / 2);

// Lathes share normals along the profile, which would smear the light across flat faces. Each
// corner is therefore rounded over a very short way, with a point just outside it on either side.
function lathe(points, segments) {
  const at = points.map(([r, z]) => new THREE.Vector2(r, z));
  const line = [at[0]];
  for (let i = 1; i < at.length - 1; i++) {
    const before = at[i - 1].clone().sub(at[i]);
    const after = at[i + 1].clone().sub(at[i]);
    const soft = Math.min(0.004, before.length() * 0.3, after.length() * 0.3);
    before.setLength(soft);
    after.setLength(soft);
    const a = at[i].clone().add(before);
    const b = at[i].clone().add(after);
    line.push(at[i].clone().addScaledVector(before, 1.25), a);
    for (const t of [0.5]) {
      const [p, q, s] = [(1 - t) * (1 - t), 2 * t * (1 - t), t * t];
      line.push(new THREE.Vector2(a.x * p + at[i].x * q + b.x * s, a.y * p + at[i].y * q + b.y * s));
    }
    line.push(b, at[i].clone().addScaledVector(after, 1.25));
  }
  line.push(at.at(-1));
  // Three expects the profile to run upwards for its faces to look outwards.
  return new THREE.LatheGeometry(line.reverse(), segments);
}

/** Lays a bar along a radius of the door. */
function poseRadial(place, angle, radius, z) {
  place.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, z);
  place.rotation.set(0, 0, angle - Math.PI / 2);
  place.updateMatrix();
}

// Joins pieces into one mesh, lays the iron's grain on them at one scale whatever their shape,
// and rubs the paint thin on the bevels, as hands and years do.
function finish(...pieces) {
  const flat = pieces.map((piece) => {
    const geometry = piece.index ? piece.toNonIndexed() : piece;
    if (geometry !== piece) piece.dispose();
    return geometry;
  });
  const total = flat.reduce((sum, { attributes }) => sum + attributes.position.count, 0);
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const colour = new Float32Array(total * 3);
  let start = 0;
  for (const geometry of flat) {
    position.set(geometry.attributes.position.array, start * 3);
    normal.set(geometry.attributes.normal.array, start * 3);
    start += geometry.attributes.position.count;
    geometry.dispose();
  }
  for (let i = 0; i < total; i += 3) {
    // The whole triangle is mapped from the side it faces most, so no triangle is torn.
    let [x, y, z] = [0, 0, 0];
    for (let k = i; k < i + 3; k++) {
      x += Math.abs(normal[k * 3]);
      y += Math.abs(normal[k * 3 + 1]);
      z += Math.abs(normal[k * 3 + 2]);
    }
    const [a, b] = z >= x && z >= y ? [0, 1] : x >= y ? [2, 1] : [0, 2];
    for (let k = i; k < i + 3; k++) {
      uv[k * 2] = position[k * 3 + a];
      uv[k * 2 + 1] = position[k * 3 + b];
      const lean = Math.abs(normal[k * 3 + 2]);
      const worn = 1 + 0.9 * smooth(0.12, 0.6, lean) * (1 - smooth(0.75, 0.99, lean));
      colour.fill(worn, k * 3, k * 3 + 3);
    }
  }
  const joined = new THREE.BufferGeometry();
  joined.setAttribute('position', new THREE.BufferAttribute(position, 3));
  joined.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  joined.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  joined.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  return joined;
}

// ---- Surfaces -----------------------------------------------------------------------------

function makeSurfaces() {
  const grain = ironGrain();
  const metal = (options) => new THREE.MeshStandardMaterial({ vertexColors: true, roughnessMap: grain, bumpMap: grain, bumpScale: 0.0045, ...options });
  return {
    iron: metal({ color: '#32302d', metalness: 0.55, roughness: 0.7 }),
    throat: metal({ color: '#32302d', metalness: 0.55, roughness: 0.7, emissive: '#dfb584', emissiveIntensity: 0 }),
    dark: metal({ color: '#15120f', metalness: 0.1, roughness: 1, envMapIntensity: 0.4 }),
    steel: metal({ color: '#6f6b65', metalness: 0.75, roughness: 0.62, bumpScale: 0.001 }),
    brass: metal({ color: PALETTE.brass, metalness: 0.7, roughness: 0.75, bumpScale: 0.0006 }),
    face: new THREE.MeshStandardMaterial({ map: dialFace(), metalness: 0.1, roughness: 0.75 }),
  };
}

/** One tile of pitted iron, half a unit across: height in red, roughness in green. */
function ironGrain() {
  const size = 512;
  // Smooth noise that wraps round, from a fixed hash so that the iron is always the same iron.
  const hash = (x, y, seed) => {
    let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(seed + 1, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const noise = (u, v, across, down, seed) => {
    const [x, y] = [u * across, v * down];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [s, t] = [x - i, y - j].map((f) => f * f * (3 - 2 * f));
    const at = (a, b) => hash((i + a) % across, (j + b) % down, seed);
    return mix(mix(at(0, 0), at(1, 0), s), mix(at(0, 1), at(1, 1), s), t);
  };
  const texture = drawn(size, size, (context) => {
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [u, v] = [x / size, y / size];
        const cloud = noise(u, v, 5, 5, 1) * 0.6 + noise(u, v, 13, 13, 2) * 0.4;
        const cast = noise(u, v, 48, 48, 3) * 0.6 + noise(u, v, 110, 110, 4) * 0.4;
        const brush = noise(u, v, 16, 256, 5);
        const pit = smooth(0.8, 0.97, noise(u, v, 70, 70, 6)) * smooth(0.4, 0.7, cloud);
        const i = (y * size + x) * 4;
        image.data[i] = 255 * clamp(0.45 + cast * 0.3 + brush * 0.12 - pit * 0.45);
        image.data[i + 1] = 255 * clamp(0.7 + (cloud - 0.5) * 0.4 + (brush - 0.5) * 0.14 + pit * 0.2);
        image.data[i + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
  }, { colour: false });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  return texture;
}

function dialFace() {
  return drawn(512, 512, (context, size) => {
    const c = size / 2;
    context.fillStyle = '#1b1814';
    context.fillRect(0, 0, size, size);
    context.translate(c, c);
    context.strokeStyle = '#b9ad97';
    for (let i = 0; i < 60; i++) {
      const long = i % 5 === 0;
      context.lineWidth = long ? 7 : 3.5;
      context.beginPath();
      context.moveTo(0, -c * 0.9);
      context.lineTo(0, -c * (long ? 0.68 : 0.78));
      context.stroke();
      context.rotate(TAU / 60);
    }
    context.lineWidth = 3;
    context.beginPath();
    context.arc(0, 0, c * 0.5, 0, TAU);
    context.stroke();
    // The one touch of red: where the dial is read.
    context.fillStyle = PALETTE.crimson;
    context.beginPath();
    context.arc(0, -c * 0.3, c * 0.09, 0, TAU);
    context.fill();
  });
}
