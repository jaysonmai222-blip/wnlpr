// The room every object is shown in: renderer, light, reflections, camera and shared surfaces.
// One world unit is the height of an object at rest, whatever size it has on screen, so
// light and shadow behave the same for all of them.

import * as THREE from '../vendor/three.js';

export { THREE };

// The camera looks straight down the z axis at the plane of the card, z = 0.
export const FOV = 28;
const SHADOW_REACH = 1.9; // world units each way from the middle

export const PALETTE = {
  paper: '#f2ece0', // the page itself; an object's focus must be exactly this
  page: '#ebe2cf', // old paper, seen at an angle
  ink: '#16130f',
  crimson: '#6f1216',
  leather: '#2a1d17',
  brass: '#8d713f',
  iron: '#2b2926',
};

export function createStudio({ alpha = true, shadow = 2048 } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping; // so that paper stays the colour of the page
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.02, 60);

  // Window light from the upper left, warm, with a soft fill from below as off a floor of paper.
  const key = new THREE.DirectionalLight('#fff3df', 2.3);
  key.position.set(-2.4, 3.6, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(shadow, shadow);
  Object.assign(key.shadow.camera, {
    left: -SHADOW_REACH, right: SHADOW_REACH, top: SHADOW_REACH, bottom: -SHADOW_REACH, near: 0.5, far: 14,
  });
  key.shadow.radius = 5;
  key.shadow.normalBias = 0.012;
  const fill = new THREE.HemisphereLight('#fffaf0', '#c9b99c', 0.9);
  scene.add(key, key.target, fill);

  scene.environment = reflections(renderer);
  scene.environmentIntensity = 0.5;

  /** How far off the camera stands for one world unit to cover `unit` CSS px at z = 0. */
  const distanceFor = (height, unit) => height / unit / (2 * Math.tan((FOV * Math.PI) / 360));

  function resize(width, height, dpr = Math.min(2, devicePixelRatio || 1)) {
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function dispose() {
    scene.environment?.dispose();
    key.shadow.map?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return { THREE, renderer, scene, camera, key, distanceFor, resize, dispose };
}

// A dim warm room with paper windows: just enough for metal and leather to have some form.
// The windows are little brighter than the walls and much blurred, so nothing glints.
function reflections(renderer) {
  const room = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const wall = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: '#8f8069', side: THREE.BackSide }));
  wall.scale.setScalar(10);
  room.add(wall);
  const pane = (x, y, z, w, h, d, light) => {
    const mesh = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1da').multiplyScalar(light) }));
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    room.add(mesh);
  };
  pane(-4.6, 1.5, 1, 0.2, 4, 5, 2.6);
  pane(1.5, 4.7, 2, 5, 0.2, 2.5, 2.2);
  pane(4.7, 0, 3, 0.2, 5, 1, 1.4);
  pane(0, -4.8, 0, 9, 0.2, 9, 0.9);
  const maker = new THREE.PMREMGenerator(renderer);
  const { texture } = maker.fromScene(room, 0.08);
  maker.dispose();
  room.traverse((node) => node.material?.dispose());
  box.dispose();
  return texture;
}

/** A canvas to draw on, handed back as a texture. draw(context, width, height). */
export function drawn(width, height, draw, { colour = true, anisotropy = 8 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/** Frees every geometry, material and texture under a node. */
export function release(node) {
  node.traverse(({ geometry, material }) => {
    geometry?.dispose();
    for (const one of [material].flat()) {
      if (!one) continue;
      for (const value of Object.values(one)) if (value?.isTexture) value.dispose();
      one.dispose();
    }
  });
}

export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mix = (a, b, t) => a + (b - a) * t;
/** 0 before a, 1 after b, with no jolt at either end. */
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
