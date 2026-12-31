// The way from the landing page to the dashboard: the eye sinks through the painting and
// comes to rest on bare paper. One camera moves; every sheet has a distance from it, and
// all growth, rise and parallax follow from that. Sheets are painted once, then only moved.

import { finish as runOut, paintFoot } from './art/tree.js';
import { paintBranches, paintBands, scatterLeaves } from './art/passing.js';

const DURATION = 3600;
const REVEAL = 0.7; // from here on the painting gives way to the dashboard
const TURN = 16; // ms of painting ahead of time before the page gets its turn

// The whole journey: down in screen heights, forward in units of the tree's distance.
const DOWN = 4.6;
const FORWARD = 0.95;
const ASIDE = -0.035; // of the screen width
const ROLL = 0.017; // radians, at its most

// How far off the landing sheets lie. The tree is at 1.
const FAR = 1.3;
const TREE = 1;
const TITLE = 0.86;
const FRONT = 0.72;

const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Each is the sum of a single swell of speed, so nothing starts, stops or changes gear abruptly.
// The push forward comes first and is felt alone; then the fall overtakes it.
const sink = (u) => 280 * u ** 4 * (1 / 4 - (4 / 5) * u + u ** 2 - (4 / 7) * u ** 3 + u ** 4 / 8);
const push = (u) => 1 - (1 - u) ** 6 * (1 + 6 * u);
const speed = (u) => 119.15 * u ** 3 * (1 - u) ** 4; // of the fall, 0 to 1

function cameraAt(u) {
  return {
    u,
    y: DOWN * sink(u),
    z: FORWARD * push(u),
    x: ASIDE * push(u),
    roll: ROLL * Math.sin(Math.PI * 2 * sink(u)) * (1 - u),
    speed: speed(u),
  };
}

export function createDescent({ scene, layout, sprites }) {
  const near = (id) => scene.querySelector(id);
  let sheets = null;
  let work = null; // the painting under way
  let ready = null; // the promise of it
  let holders = [];
  let whole = null; // the tree with its foot
  let size = null;
  let shown = false;
  let halt = null; // ends a run in progress

  function hold(before) {
    const holder = document.createElement('div');
    holder.className = 'descent';
    holder.hidden = true;
    holder.setAttribute('aria-hidden', 'true');
    scene.insertBefore(holder, before);
    holders.push(holder);
    return holder;
  }

  /**
   * Paints the sheets a little at a time. Resolves once they are done, painted at once by
   * play(), or no longer wanted; rejects if the painting fails.
   */
  function prepare() {
    ready ??= new Promise((resolve, reject) => {
      if (sheets) return resolve();
      const mine = work ??= paint();
      const pixel = document.createElement('canvas');
      pixel.width = pixel.height = 1;
      const glance = pixel.getContext('2d');
      const turn = () => {
        if (work !== mine) return resolve();
        try {
          const until = performance.now() + TURN;
          do {
            const { done, value } = mine.next();
            if (done) {
              work = null;
              return resolve();
            }
            if (value) glance.drawImage(value, 0, 0, 1, 1, 0, 0, 1, 1); // has its ink laid down now
          } while (performance.now() < until);
        } catch (error) {
          work = ready = null;
          return reject(error);
        }
        setTimeout(turn);
      };
      turn();
    });
    return ready;
  }

  /** Does whatever painting is still to be done, now. */
  function complete() {
    if (sheets) return;
    const rest = work ?? paint();
    work = null;
    runOut(rest);
  }

  function* paint() {
    const w = scene.clientWidth;
    const h = scene.clientHeight;
    size = { w, h };
    const slack = (layout.w - w) / 2;
    // A browser bar may have changed the height since the tree was painted; it stretches.
    const stretch = h / layout.h;
    const view = { ...layout, w, h };

    const foot = yield* paintFoot(layout);
    const joined = joinTree(foot);
    yield joined;
    const bands = yield* paintBands(view);
    const branches = yield* paintBranches(view, sprites);
    const leaves = yield* scatterLeaves(view);

    const behind = hold(near('#back'));
    const above = hold(null);
    const add = (holder, part) => {
      part.canvas.style.width = `${part.w}px`;
      part.canvas.style.height = `${part.h}px`;
      holder.append(part.canvas);
      return { ...part, el: part.canvas };
    };
    const byDistance = (a, b) => cameraAt(b.at).z + b.d - (cameraAt(a.at).z + a.d);

    const page = { at: 0, x: 0, y: 0, w: layout.w, h };
    const wood = [...bands.slice(0, 2), ...branches.filter((part) => !part.close), bands[3]].sort(byDistance).map((part) => add(behind, part));
    const tree = add(behind, {
      canvas: joined, at: 0, d: TREE, x: -slack, y: 0, w: layout.w, h: h + foot.h * stretch,
    });
    const veil = add(above, bands[2]);
    const flying = [...leaves, ...branches.filter((part) => part.close)].sort(byDistance).map((leaf) => add(above, leaf));

    const entrance = near('.entrance');
    sheets = [
      { ...page, el: near('#far'), d: FAR, x: -slack, still: true, fade: (c) => 1 - smooth(0.03, 0.13, c.u) },
      { ...page, el: near('#front'), d: FRONT, x: -slack, still: true },
      { at: 0, el: entrance, d: TITLE, x: entrance.offsetLeft, y: entrance.offsetTop, w, h: entrance.offsetHeight, still: true },
      tree,
      ...wood,
      veil,
      ...flying,
    ];
    for (const sheet of sheets) sheet.from = cameraAt(sheet.at);
  }

  // The landing tree and its foot on one sheet: two sheets would show a hairline where they
  // meet as soon as they are scaled. The landing part is copied in when the move begins.
  function joinTree(foot) {
    const canvas = document.createElement('canvas');
    canvas.width = near('#back').width;
    canvas.height = near('#back').height + foot.canvas.height;
    canvas.getContext('2d').drawImage(foot.canvas, Math.round(foot.x * layout.dpr), near('#back').height);
    foot.canvas.width = 0;
    whole = canvas;
    return canvas;
  }

  function show() {
    if (shown) return;
    shown = true;
    whole.getContext('2d').drawImage(near('#back'), 0, 0);
    near('#back').style.visibility = 'hidden';
    scene.classList.add('is-descending');
    for (const holder of holders) holder.hidden = false;
  }

  function place(sheet, camera) {
    const { el, from, d, x, y } = sheet;
    const { style } = el;
    const { w, h } = size;
    const gap = from.z + d - camera.z; // what is left between the eye and the sheet
    // What waits below comes up out of the mist, never all at once.
    const risen = sheet.at ? smooth(0.03, 0.22, camera.u) : 1;
    const fade = risen * smooth(0.07, 0.2, gap) * (sheet.alpha ?? 1) * (sheet.fade?.(camera) ?? 1);
    const scale = d / gap;
    let sx = (x - w / 2) * scale - ((camera.x - from.x) * w) / gap;
    let sy = (y - h / 2) * scale;
    let fallen = camera.y - from.y;
    let turn = '';
    if (sheet.along) {
      const seconds = ((camera.u - from.u) * DURATION) / 1000;
      fallen *= 1 - sheet.along;
      sy += (sheet.fall * seconds) / gap;
      sx += Math.sin(seconds * 2.1 + sheet.turn[0]) * sheet.sway;
      const { turn: [angle, spin], tip: [lean, roll] } = sheet;
      // Turned about its own middle, and drawn out a little along the fall.
      turn = ` translate(${sheet.w / 2}px, ${sheet.h / 2}px)`
        + ` scaleY(${(1 + camera.speed * sheet.streak).toFixed(3)})`
        + ` rotate(${(angle + spin * seconds).toFixed(3)}rad)`
        + ` rotateY(${(Math.sin(lean + roll * seconds) * 0.95).toFixed(3)}rad)`
        + ` translate(${-sheet.w / 2}px, ${-sheet.h / 2}px)`;
    }
    sy -= (fallen * h) / gap;

    // Out of sight: spare the graphics memory. The margin covers roll and turning leaves.
    const tall = sheet.h * scale;
    const margin = h * 0.06 + (sheet.along ? tall * 0.4 : 0);
    const seen = gap > 0.07 && fade > 0.004 && sy + h / 2 < h + margin && sy + h / 2 + tall > -margin;
    style.visibility = seen ? '' : 'hidden';
    if (!seen) return;

    const cos = Math.cos(camera.roll);
    const sin = Math.sin(camera.roll);
    // The landing sheets keep their own place on the page; transforms start from there.
    const ox = sheet.still ? x : 0;
    const oy = sheet.still ? y : 0;
    const tx = w / 2 + sx * cos - sy * sin - ox;
    const ty = h / 2 + sx * sin + sy * cos - oy;
    style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${camera.roll.toFixed(5)}rad) scale(${scale.toFixed(5)})${turn}`;
    style.opacity = fade.toFixed(3);
  }

  function seek(ms) {
    complete();
    show();
    const u = clamp(ms / DURATION);
    const camera = cameraAt(u);
    for (const sheet of sheets) place(sheet, camera);
    // The dashboard lies behind on the same paper, so only the ink is seen to go.
    scene.style.opacity = (1 - smooth(REVEAL, 0.97, u)).toFixed(3);
  }

  function play({ onReveal } = {}) {
    return new Promise((resolve, reject) => {
      let frame = 0;
      let start = 0;
      let revealed = false;
      const timers = [];
      const stop = () => {
        cancelAnimationFrame(frame);
        timers.forEach(clearTimeout);
        halt = null;
      };
      const attempt = (step) => {
        try {
          step();
        } catch (error) {
          stop();
          reject(error);
        }
      };
      const reveal = () => {
        if (revealed) return;
        revealed = true;
        onReveal?.();
      };
      const finish = () => {
        stop();
        seek(DURATION);
        reveal();
        resolve();
      };
      const step = (now) => {
        const ms = now - start;
        if (ms >= DURATION) return finish();
        frame = requestAnimationFrame((next) => attempt(() => step(next)));
        seek(Math.max(0, ms));
        if (ms >= DURATION * REVEAL) reveal();
      };
      attempt(() => {
        halt = () => { stop(); resolve(); };
        seek(0);
        start = performance.now();
        frame = requestAnimationFrame((now) => attempt(() => {
          // Counted from the first frame shown, so a slow start is not skipped over.
          start = now;
          step(now);
        }));
        // Frames stop while the tab is hidden; these do not.
        timers.push(setTimeout(() => attempt(reveal), DURATION * REVEAL + 250));
        timers.push(setTimeout(() => attempt(finish), DURATION + 250));
      });
    });
  }

  function dispose() {
    halt?.();
    const bare = (el) => {
      for (const name of ['transform', 'opacity', 'visibility']) el.style.removeProperty(name);
      if (!el.getAttribute('style')) el.removeAttribute('style');
    };
    if (shown) bare(near('#back')); // before that the page's own styles are not ours to clear
    for (const { el, still } of sheets ?? []) {
      if (still) {
        if (shown) bare(el);
      } else {
        el.width = el.height = 0; // Safari holds on to canvas memory otherwise
      }
    }
    for (const holder of holders) holder.remove();
    if (shown) bare(scene);
    scene.classList.remove('is-descending');
    if (!sheets && whole) whole.width = 0;
    sheets = whole = work = ready = null; // without its work, a painting under way stops
    holders = [];
    shown = false;
  }

  return { prepare, play, stop: () => halt?.(), seek, dispose, duration: DURATION };
}
