// Puts the scene together: measures the screen, has the artwork painted, sets it moving.
// The name and button are plain HTML and CSS, so they stand even if anything here fails.

import { computeLayout } from './entrance/layout.js';
import { paintTree } from './entrance/art/tree.js';
import { createLeafSprites } from './entrance/art/leaf.js';
import { createMotion } from './entrance/motion.js';
import { createScreens } from './app/screens.js';
import { parseAddress } from './app/router.js';
import { account, isVisitor, onAccount } from './data/whose.js';

// Phone browser bars change the height by less than this as they come and go.
const BAR_HEIGHT = 130;
const RESIZE_PAUSE = 180;

// With a mouse, the sheets lean away from the pointer: the nearer, the further and sooner.
// Reach in CSS px, lag in seconds.
const DRIFT = [
  { id: 'far', reach: 1.5, lag: 0.9 },
  { id: 'back', reach: 3, lag: 0.7 },
  { id: 'front', reach: 7, lag: 0.5 },
];
const SLACK = 8; // how far each sheet reaches past both sides; more than any reach

const scene = document.querySelector('.scene');
const far = document.getElementById('far');
const back = document.getElementById('back');
const front = document.getElementById('front');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const touch = matchMedia('(pointer: coarse)');
const mouse = matchMedia('(hover: hover) and (pointer: fine)');

let sprites = null;
let art = null; // { layout, tree }
let motion = null;
let resizeTimer = 0;
let leaving = false; // ENTER was pressed: nothing is repainted or moved by the pointer again

const slack = () => (mouse.matches ? SLACK : 0);

// The layout of the sheets, which are wider than the screen by the slack on each side.
function measure() {
  const { clientWidth, clientHeight } = scene;
  if (!clientWidth || !clientHeight) return { w: 0, h: 0 };
  return computeLayout(clientWidth + slack() * 2, clientHeight);
}

// Hands the clear area to the stylesheet, as percentages of the screen.
function placeText({ w, h, clear }) {
  const middle = w / 2;
  const halfWidth = Math.min(middle - clear.x, clear.x + clear.w - middle);
  const screen = w - slack() * 2;
  const { style } = document.documentElement;
  style.setProperty('--slack', `${slack()}px`);
  style.setProperty('--clear-y', (clear.y / h) * 100);
  style.setProperty('--clear-h', (clear.h / h) * 100);
  style.setProperty('--clear-w', (halfWidth * 2 / screen) * 100);
}

// The distance never moves on its own, so it is laid down once.
function layDistance({ distant }) {
  far.width = distant?.width ?? 0;
  far.height = distant?.height ?? 0;
  if (!distant) return;
  far.getContext('2d').drawImage(distant, 0, 0);
  distant.width = 0; // gives its memory back; it is not needed again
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
  art = { layout, tree: paintTree(layout) };
  layDistance(art.tree);
  setMoving();
  scene.classList.add('is-painted');
  screens.repainted();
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
  if (leaving) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (needsRepaint()) safely(paint);
    else screens.repainted(); // the descent is measured to the very height
  }, RESIZE_PAUSE);
});

reducedMotion.addEventListener('change', () => {
  if (leaving) return;
  aimDrift(0);
  if (art) safely(setMoving);
});

document.addEventListener('visibilitychange', () => {
  if (!motion) return;
  safely(() => (document.hidden ? motion.stop() : motion.start()));
});

// ---------- Drift ----------

const sheets = DRIFT.map((d) => ({ ...d, el: document.getElementById(d.id), x: 0, goal: 0 }));
let driftFrame = 0;
let driftTime = 0;

// lean runs from -1 (pointer at the left edge) to 1 (right edge).
function aimDrift(lean) {
  if (leaving) return;
  if (!mouse.matches || reducedMotion.matches) lean = 0;
  const dpr = globalThis.devicePixelRatio || 1;
  for (const sheet of sheets) {
    // Come to rest on a whole device pixel, where the ink lines are sharpest.
    sheet.goal = Math.round(-lean * sheet.reach * dpr) / dpr;
    if (reducedMotion.matches) settle(sheet);
  }
  if (!driftFrame && sheets.some((s) => s.x !== s.goal)) {
    driftTime = performance.now();
    driftFrame = requestAnimationFrame(stepDrift);
  }
}

function settle(sheet) {
  sheet.x = sheet.goal;
  sheet.el.style.transform = sheet.x ? `translate3d(${sheet.x}px, 0, 0)` : '';
}

function stepDrift(now) {
  const dt = Math.min(0.05, Math.max(0, now - driftTime) / 1000);
  driftTime = now;
  driftFrame = 0;
  for (const sheet of sheets) {
    if (sheet.x === sheet.goal) continue;
    sheet.x += (sheet.goal - sheet.x) * (1 - Math.exp(-dt / sheet.lag));
    if (Math.abs(sheet.goal - sheet.x) < 0.03) settle(sheet);
    else sheet.el.style.transform = `translate3d(${sheet.x.toFixed(3)}px, 0, 0)`;
  }
  // No frame is asked for once every sheet has settled.
  if (sheets.some((s) => s.x !== s.goal)) driftFrame = requestAnimationFrame(stepDrift);
}

addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return;
  aimDrift(Math.max(-1, Math.min(1, (event.clientX / innerWidth) * 2 - 1)));
}, { passive: true });
document.documentElement.addEventListener('pointerleave', () => aimDrift(0));

// A mouse plugged in or taken away changes how wide the sheets are.
mouse.addEventListener('change', () => {
  if (leaving) return;
  aimDrift(0);
  safely(paint);
});

// iPhones show the pressed state only when something listens for touches.
for (const button of document.querySelectorAll('.enter, .signup')) {
  button.addEventListener('touchstart', () => {}, { passive: true });
}

// ---------- Leaving ----------

// Brings the sheets quickly to rest, and from here on ignores the window and the pointer.
async function hold() {
  clearTimeout(resizeTimer);
  if (art && needsRepaint()) safely(paint); // pressed right after a turn of the phone
  for (const sheet of sheets) sheet.lag = 0.04;
  aimDrift(0);
  leaving = true;
  if (driftFrame) await new Promise((resolve) => setTimeout(resolve, 240));
  cancelAnimationFrame(driftFrame);
  driftFrame = 0;
  sheets.forEach(settle);
}

// The entrance is over: stop the leaves and give the canvases' memory back.
function close() {
  leaving = true;
  clearTimeout(resizeTimer);
  art = null;
  sprites = null;
  try {
    stopMotion();
  } finally {
    for (const canvas of [far, back, front]) canvas.width = canvas.height = 0;
  }
}

// Let the name appear first; painting the tree takes a moment. Opened at a section's own
// address there is no entrance, and nothing to paint.
const direct = parseAddress(location.hash).section !== 'dashboard';
const painted = direct ? Promise.resolve() : new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(() => {
    if (!leaving) safely(paint);
    resolve();
  }));
});

const screens = createScreens({
  scene,
  landing: { painted, art: () => art && { layout: art.layout, sprites }, hold, close },
});

// ---------- Accounts ----------

// Everything about them is fetched when it is wanted, so that the entrance stays light.
const signup = document.querySelector('.signup');

/** Resolves once somebody is signed in, and has then gone in, or the popup was closed. */
async function openAccount(view) {
  try {
    const { openDoor } = await import('./account/door.js');
    if (!(await openDoor({ view }))) return false;
    screens.enter(); // what ENTER does, without a second press
    return true;
  } catch (error) {
    console.error('AEVUM: signing in could not be opened.', error);
    return false;
  }
}

async function signUp() {
  if (document.documentElement.dataset.screen !== 'entrance') return;
  if (!(await openAccount('create'))) signup.focus({ preventScroll: true });
}

function showSignup() {
  signup.hidden = !isVisitor();
  delete document.documentElement.dataset.known; // the guess made in index.html
}

showSignup();
onAccount(showSignup);
signup.addEventListener('click', signUp);
if ('pressed' in signup.dataset && !signup.hidden) signUp(); // before this file had loaded

// Opened from a link in a message. A glance at the address saves fetching the rest for everyone else.
if (/[?&](code|error)/.test(location.search) || /^#error/.test(location.hash)) {
  import('./account/session.js')
    .then(({ cameByLink }) => { if (cameByLink()) openAccount('link'); })
    .catch((error) => console.error('AEVUM: the link could not be followed.', error));
}

// Records are brought up to date once the page is quiet, whichever screen it was opened at.
// Whoever signs in later has this started for them.
async function syncWhenQuiet() {
  await painted;
  await new Promise((resolve) => {
    if (globalThis.requestIdleCallback) requestIdleCallback(resolve, { timeout: 2000 });
    else setTimeout(resolve, 200);
  });
  if (!account) return;
  const { startSync } = await import('./account/sync.js');
  startSync();
  // So that the headers say it when nothing is being saved. Without that, syncing goes on all the same.
  import('./account/standing.js').then(({ watchTrouble }) => watchTrouble())
    .catch((error) => console.warn('AEVUM: how the account stands cannot be shown.', error));
}

function startQuietly() {
  syncWhenQuiet().catch((error) => console.error('AEVUM: the account could not be reached.', error));
}
if (document.readyState === 'complete') startQuietly();
else addEventListener('load', startQuietly, { once: true });
