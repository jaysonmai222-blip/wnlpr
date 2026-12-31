// Puts the scene together: measures the screen, has the artwork painted, sets it moving.
// The name and button are plain HTML and CSS, so they stand even if anything here fails.

import { computeLayout } from './layout.js';
import { paintTree } from './art/tree.js';
import { createLeafSprites } from './art/leaf.js';
import { createGrass } from './art/grass.js';
import { createMotion } from './motion.js';

// Phone browser bars change the height by less than this as they come and go.
const BAR_HEIGHT = 130;
const RESIZE_PAUSE = 180;

const scene = document.querySelector('.scene');
const back = document.getElementById('back');
const front = document.getElementById('front');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const touch = matchMedia('(pointer: coarse)');

let sprites = null;
let art = null; // { layout, tree, grass }
let motion = null;
let resizeTimer = 0;

function measure() {
  return computeLayout(scene.clientWidth, scene.clientHeight);
}

// Hands the clear area to the stylesheet, as percentages of the screen.
function placeText({ w, h, clear }) {
  const middle = w / 2;
  const halfWidth = Math.min(middle - clear.x, clear.x + clear.w - middle);
  const { style } = document.documentElement;
  style.setProperty('--clear-y', (clear.y / h) * 100);
  style.setProperty('--clear-h', (clear.h / h) * 100);
  style.setProperty('--clear-w', (halfWidth * 2 / w) * 100);
}

function stopMotion() {
  const old = motion;
  motion = null;
  old?.stop();
}

function setMoving() {
  stopMotion();
  motion = createMotion({ back, front, ...art, sprites, reduced: reducedMotion.matches });
  if (!document.hidden) motion.start();
}

function paint() {
  const layout = measure();
  if (!layout.w || !layout.h) return;
  placeText(layout);
  sprites ??= createLeafSprites();
  art = { layout, tree: paintTree(layout), grass: createGrass(layout) };
  setMoving();
  scene.classList.add('is-painted');
}

// Artwork is decoration: if it breaks, note it and leave the page on bare paper.
function safely(step) {
  try {
    step();
  } catch (error) {
    console.error('AEVUM: the artwork could not be drawn.', error);
    scene.classList.remove('is-painted');
    art = null;
    try { stopMotion(); } catch { /* already broken */ }
  }
}

function needsRepaint() {
  if (!art) return true;
  const { layout } = art;
  const next = measure();
  if (next.w !== layout.w || next.dpr !== layout.dpr) return true;
  // The canvases stretch with the scene, so a browser bar sliding away needs no repaint.
  const change = Math.abs(next.h - layout.h);
  return change > (touch.matches ? BAR_HEIGHT : 0);
}

addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (needsRepaint()) safely(paint);
  }, RESIZE_PAUSE);
});

reducedMotion.addEventListener('change', () => {
  if (art) safely(setMoving);
});

document.addEventListener('visibilitychange', () => {
  if (!motion) return;
  safely(() => (document.hidden ? motion.stop() : motion.start()));
});

// Let the name appear first; painting the tree takes a moment.
requestAnimationFrame(() => setTimeout(() => safely(paint)));
