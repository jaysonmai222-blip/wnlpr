// Moves between the screens. From the entrance to the dashboard: entrance -> descending ->
// dashboard, one way, once. From there to the sections and back, as often as wanted: a card
// that is pressed goes through `leaving`, js/voyage.js; everything else is a short fade.
// The current screen is kept on <html data-screen>. Whatever breaks on the way, the visitor
// still arrives; only without a dashboard to arrive at do they stay.

import { TITLES, createRouter, same } from './router.js';

const ARRIVAL = 2600; // the entrance has settled by now, so heavy work cannot make it stutter
const FADE = 350; // the plain cross-fade, when the descent is unwanted or unavailable
const GRACE = 1500; // how far past its own length the descent may run before it is cut short
const BOARD_LIMIT = 8000; // how long a press waits for a dashboard still loading
const SECTION_LIMIT = 600; // how long a fade waits for its section, so that it does not show it empty
const REVEAL_LIMIT = 4000; // nor may a stalled reveal keep the dashboard out of reach

const root = document.documentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const note = (what, error) => console.error(`AEVUM: ${what}`, error);

/**
 * landing: {
 *   painted: Promise, settled once the first painting has been tried,
 *   art(): { layout, sprites } or null,
 *   hold(): Promise, brings the sheets to rest and ignores the window and pointer from then on,
 *   close(): stops and frees the artwork for good,
 * }
 */
export function createScreens({ scene, landing }) {
  const button = scene.querySelector('.enter');
  const section = document.getElementById('dashboard');

  // Loaded apart from the entrance, so that a fault in either cannot take it down.
  const descentModule = import('./descent.js');
  descentModule.catch(() => {}); // noted when it is needed
  const dashboard = import('./dashboard.js')
    .then(({ createDashboard }) => createDashboard(section, { onpress: press, onnear: near }))
    .catch((error) => note('the dashboard could not be built.', error));

  const router = createRouter({ onchange: () => follow() });
  const HOME = { section: 'dashboard', detail: '' };

  let here = null; // the address on screen, once past the entrance
  let moving = false;
  let bound = null; // where the move under way leads
  let chosen = null; // the card just pressed: only then does the next move play the voyage
  let shell = null;
  let voyages = null;

  let descent = null;
  let plan = 0;
  let revealed = null;

  // ---------- Getting the descent ready ----------

  function dropDescent() {
    plan++; // calls off any preparation under way
    const old = descent;
    descent = null;
    try { old?.dispose(); } catch (error) { note('the descent could not be cleared.', error); }
  }

  function makeDescent({ createDescent }) {
    if (descent) return;
    descent = createDescent({ scene, ...landing.art() });
  }

  /** Paints the descent ahead of time, once the page is quiet. */
  async function planDescent() {
    dropDescent();
    const mine = plan;
    const called = () => mine === plan && root.dataset.screen === 'entrance'
      && !reducedMotion.matches && landing.art();
    await wait(ARRIVAL);
    if (!called()) return;
    await new Promise((resolve) => {
      if (globalThis.requestIdleCallback) requestIdleCallback(resolve, { timeout: 2000 });
      else setTimeout(resolve);
    });
    try {
      const module = await descentModule;
      if (!called()) return;
      makeDescent(module);
      const mine = descent;
      try {
        await mine.prepare(); // a little at a time; play() finishes it if need be
      } catch (error) {
        if (descent === mine) dropDescent();
        throw error;
      }
    } catch (error) {
      note('the descent could not be prepared.', error);
    }
  }

  // ---------- Leaving the entrance ----------

  /** Pressed early, the tree is still fading in: it finishes quickly rather than jumping. */
  async function hurryArrival() {
    const arriving = scene.getAnimations({ subtree: true })
      .filter(({ effect }) => effect.target.matches('.art, .name, .signup'));
    for (const animation of arriving) animation.updatePlaybackRate(4);
    await Promise.race([Promise.allSettled(arriving.map((a) => a.finished)), wait(600)]);
  }

  function reveal(instant) {
    if (revealed && !instant) return revealed;
    revealed = dashboard // asked again at once, it finishes a reveal under way
      .then((board) => board.reveal({ instant }))
      .catch((error) => note('the dashboard could not be revealed.', error));
    return revealed;
  }

  /** Resolves to true once the scene is gone, or false if it still has to be faded out. */
  async function descend() {
    const calmed = new Promise((resolve) => {
      reducedMotion.addEventListener('change', () => {
        resolve(false);
        descent?.stop?.(); // the picture stands still while it fades
      }, { once: true });
    });
    try {
      makeDescent(await Promise.race([
        descentModule,
        wait(GRACE).then(() => { throw new Error('It took too long to load.'); }),
      ]));
      return await Promise.race([
        descent.play({ onReveal: () => reveal(false) }).then(() => true),
        wait(descent.duration + GRACE).then(() => { throw new Error('It stalled.'); }),
        calmed,
      ]);
    } catch (error) {
      note('the descent could not be shown.', error);
      return false;
    }
  }

  async function fade() {
    // The dashboard stands ready underneath first, so that one picture gives way to the other.
    await Promise.race([reveal(true), wait(1000)]);
    scene.animate({ opacity: 0 }, { duration: FADE, easing: 'ease-in-out', fill: 'forwards' });
    await wait(FADE);
  }

  function arrive() {
    scene.hidden = true;
    dropDescent();
    try { landing.close(); } catch (error) { note('the artwork could not be put away.', error); }
    root.dataset.screen = 'dashboard';
  }

  async function enter() {
    if (root.dataset.screen !== 'entrance') return;
    root.dataset.screen = 'descending';
    if (!(await Promise.race([dashboard, wait(BOARD_LIMIT)]))) { // nowhere to go: better the entrance than bare paper
      root.dataset.screen = 'entrance';
      return;
    }
    button.style.animation = 'none'; // pressed during its arrival, it must not fade in again
    scene.inert = true;
    section.inert = true;
    section.hidden = false; // bare paper, behind the scene

    try {
      await landing.painted;
      await Promise.all([landing.hold(), hurryArrival()]);
      const gone = !reducedMotion.matches && landing.art() && await descend();
      if (!gone) await fade();
    } catch (error) {
      note('the way to the dashboard broke.', error);
    }
    arrive();

    await Promise.race([reveal(reducedMotion.matches), wait(REVEAL_LIMIT)]);
    section.inert = false;
    settleDashboard();
    // Focus lands on the whole screen, so the next Tab reaches its first control.
    section.focus({ preventScroll: true });
    here = HOME;
    getReady();
    follow(); // the address may have changed on the way down
  }

  function settleDashboard() {
    section.setAttribute('role', 'main'); // the page's main part, now that the entrance is gone
    section.tabIndex = -1;
    section.style.outline = 'none';
  }

  // ---------- The sections ----------

  /** Fetches what lies behind the cards once the dashboard is quiet. */
  async function getReady() {
    await new Promise((resolve) => {
      if (globalThis.requestIdleCallback) requestIdleCallback(resolve, { timeout: 2000 });
      else setTimeout(resolve, 200);
    });
    openShell().catch(() => {}); // noted when it is needed
    if (!reducedMotion.matches) (await openVoyages().catch(() => null))?.preload();
    for (const name of Object.keys(TITLES)) await import(`./sections/${name}.js`).catch(() => {});
  }

  async function openShell() {
    const { createShell } = await import('./shell.js');
    shell ??= createShell({ go: router.go });
    return shell;
  }

  async function openVoyages() {
    const { createVoyages } = await import('./voyage.js');
    voyages ??= createVoyages({ dashboard: section });
    return voyages;
  }

  function near(name) {
    if (here?.section === 'dashboard' && !moving && !reducedMotion.matches) voyages?.prepare(name);
  }

  function press(name, card) {
    if (here?.section !== 'dashboard' || moving) return;
    chosen = card;
    router.go(name);
  }

  /** Brings the screen to where the address points, one move at a time. */
  async function follow() {
    if (!here) {
      if (root.dataset.screen === 'entrance' && router.address().section !== 'dashboard') openDirectly();
      return;
    }
    if (moving) {
      // Another way was taken meanwhile: a voyage ends early, and the loop below goes on.
      if (!same(router.address(), bound)) voyages?.cut();
      return;
    }
    moving = true;
    while (!same(router.address(), here)) {
      const to = bound = router.address();
      const card = chosen;
      chosen = null;
      try {
        here = await move(to, card);
      } catch (error) {
        note('a page could not be reached.', error);
        here = to; // not tried for ever
      }
      document.title = here.section === 'dashboard' ? 'AEVUM' : `${TITLES[here.section]} · AEVUM`;
    }
    bound = null;
    moving = false;
  }

  /** Resolves to the address that is then on screen. */
  async function move(to, card) {
    if (to.section === 'dashboard') return returnHome();
    if (here.section !== 'dashboard') {
      await shell.change(to);
      return to;
    }

    root.dataset.screen = 'leaving';
    section.inert = true;
    card?.classList.add('is-chosen');
    try {
      try {
        await openShell();
      } catch (error) {
        note('the page could not be opened.', error);
        router.correct(HOME);
        reveal(true);
        return stayHome(card);
      }
      const ready = shell.prepare(to);
      if (card && !reducedMotion.matches) {
        const covered = await voyage(to, card);
        if (router.address().section === 'dashboard') { // turned back on the way
          await Promise.all([voyages?.lift(FADE), shell.leave()]);
          return stayHome(card);
        }
        if (covered) {
          await shell.show();
          await voyages.lift(FADE);
        } else {
          await Promise.race([ready, wait(SECTION_LIMIT)]);
          await Promise.all([shell.show(FADE), voyages?.lift(FADE)]);
        }
      } else {
        await Promise.race([ready, wait(SECTION_LIMIT)]);
        await shell.show(FADE);
      }
      root.dataset.screen = 'section';
      shell.focus();
      return to;
    } finally {
      card?.classList.remove('is-chosen');
    }
  }

  /** Resolves to true if the screen is covered with paper, false if a fade has to do. */
  async function voyage(to, card) {
    const calm = () => voyages?.cut();
    reducedMotion.addEventListener('change', calm);
    card.setAttribute('aria-busy', 'true');
    try {
      await openVoyages();
      if (!same(router.address(), to)) return false; // turned back while it was loading
      return await voyages.play(to.section, card, { onstart: () => card.removeAttribute('aria-busy') });
    } catch (error) {
      note('the way to the page could not be shown.', error);
      return false;
    } finally {
      card.removeAttribute('aria-busy');
      reducedMotion.removeEventListener('change', calm);
    }
  }

  function stayHome(card) {
    root.dataset.screen = 'dashboard';
    section.inert = false;
    card?.focus({ preventScroll: true });
    return HOME;
  }

  async function returnHome() {
    const board = await Promise.race([dashboard, wait(BOARD_LIMIT)]);
    if (!board) { // nowhere to go: better the section than bare paper
      router.correct(here);
      return here;
    }
    const card = board.card?.(here.section);
    reveal(true);
    await shell?.leave(FADE);
    return stayHome(card);
  }

  /** Opened, or sent before ENTER, to the address of a section: there is no entrance. */
  async function openDirectly() {
    here = HOME; // the dashboard lies underneath, not yet seen
    try { landing.close(); } catch (error) { note('the artwork could not be put away.', error); }
    scene.hidden = true;
    dropDescent();
    section.hidden = false;
    settleDashboard();
    await follow();
    getReady();
  }

  button.addEventListener('click', enter);
  reducedMotion.addEventListener('change', () => {
    if (root.dataset.screen === 'entrance' && landing.art()) planDescent();
    else if (here) getReady(); // the voyages may be wanted now
  });
  // Pressed before this file had loaded: see index.html.
  if (router.address().section !== 'dashboard') openDirectly();
  else if ('pressed' in button.dataset) enter();

  return { repainted: planDescent, enter };
}
