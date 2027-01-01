// Moves between the screens. From the entrance to the dashboard: entrance -> descending ->
// dashboard, one way, once. From there to the sections and back, as often as wanted: a card
// that is pressed is zoomed into, js/app/zoom.js; everything else is a short fade.
// The current screen is kept on <html data-screen>. Whatever breaks on the way, the visitor
// still arrives; only without a dashboard to arrive at do they stay.

import { TITLES, WITHIN, calledNow, createRouter, onCalled, parseAddress, same } from './router.js';
import { zoomInto } from './zoom.js';

const ARRIVAL = 2600; // the entrance has settled by now, so heavy work cannot make it stutter
const FADE = 350; // the plain cross-fade, when the descent is unwanted or unavailable
const GRACE = 1500; // how far past its own length the descent may run before it is cut short
const BOARD_LIMIT = 8000; // how long a press waits for a dashboard still loading
const SECTION_LIMIT = 600; // how long a fade waits for its section, so that it does not show it empty
const HEAD_START = 160; // the same before a zoom, on which it still has time to come
const REVEAL_LIMIT = 4000; // nor may a stalled reveal keep the dashboard out of reach

const root = document.documentElement;

// ---------- Opened at a section's own address ----------

// Every file it takes, asked for at once: found one inside another, they would come one after another.
// The entrance asks for none of them. tests/ui.test.cjs says when a list is out of date.
const DATA = ['data/store', 'data/arrival', 'data/pictures', 'data/results', 'data/merge', 'data/earlier'];
const BOOK = [...DATA, 'data/drafts', ...['books', 'section', 'day', 'autosave', 'lines', 'clipboard', 'listfield', 'page', 'history', 'tags',
  'trades', 'gallery', 'wording', 'library', 'search', 'create'].map((name) => `sections/journal/${name}`)];
const BOOK_STYLES = ['journal', 'page', 'trades'];
const BEHIND = {
  journal: [BOOK, BOOK_STYLES],
  backtest: [BOOK, BOOK_STYLES],
  calendar: [[...DATA, 'sections/journal/wording'], ['calendar']],
  expenses: [[...DATA, 'data/drafts', 'sections/expenses/performance', 'sections/expenses/curve', 'sections/journal/wording'], ['expenses', 'performance']],
  refinement: [[], ['refinement']],
};

function askAhead({ section }) {
  if (!Object.hasOwn(BEHIND, section)) return;
  const [scripts, styles] = BEHIND[section];
  const ask = (given) => document.head.append(Object.assign(document.createElement('link'), given));
  for (const name of ['app/shell', 'account/gate', `sections/${section}`, ...scripts]) {
    ask({ rel: 'modulepreload', href: new URL(`../${name}.js`, import.meta.url).href });
  }
  for (const name of ['ui', ...styles]) {
    ask({ rel: 'preload', as: 'style', href: new URL(`../../css/${name}.css`, import.meta.url).href });
  }
}
askAhead(parseAddress(location.hash));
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
  const descentModule = import('../entrance/descent.js');
  descentModule.catch(() => {}); // noted when it is needed
  const dashboard = import('./dashboard.js')
    .then(({ createDashboard }) => createDashboard(section, { onpress: press }))
    .catch((error) => note('the dashboard could not be built.', error));

  const router = createRouter({ onchange: () => follow() });
  const HOME = { section: 'dashboard', detail: '' };

  let here = null; // the address on screen, once past the entrance
  let moving = false;
  let chosen = null; // the card just pressed: only then does the next move zoom into it
  let shell = null;
  let zooming = null; // the zoom under way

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
    for (const name of Object.keys(TITLES)) await import(`../sections/${name}.js`).catch(() => {});
  }

  async function openShell() {
    const { createShell } = await import('./shell.js');
    import('./ui.js').then(({ useStyles }) => useStyles('print')).catch(() => {}); // printing can do without
    shell ??= createShell({ go: router.go });
    return shell;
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
      // Another way was taken meanwhile. Back turns the zoom round; the loop below does the rest.
      if (turnedBack()) zooming?.back();
      return;
    }
    moving = true;
    while (!same(router.address(), here)) {
      const to = router.address();
      const card = chosen;
      chosen = null;
      try {
        here = await move(to, card);
      } catch (error) {
        note('a page could not be reached.', error);
        here = to; // not tried for ever
      }
      entitle();
    }
    moving = false;
  }

  // Each day by its own name, so that tabs, bookmarks and the history can be told apart.
  async function entitle() {
    const { section: name, detail } = here;
    const put = (words) => { document.title = words ? `${words} · AEVUM` : 'AEVUM'; };
    if (name === 'dashboard') return put('');
    put(calledNow() || TITLES[name]);
    if (calledNow() || !['journal', 'calendar'].includes(name) || !detail) return undefined;
    const { formatDate, isDate, isMonth } = await import('../data/dates.js');
    const day = name === 'journal' ? isDate(detail) && formatDate(detail) : isMonth(detail) && formatDate(detail, 'month');
    if (day && here.detail === detail && here.section === name && !calledNow()) put(`${TITLES[name]}, ${day}`);
    return undefined;
  }
  onCalled(() => { if (here && here.section !== 'dashboard' && !moving) entitle(); });

  const turnedBack = () => router.address().section === 'dashboard';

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
      const moved = card && !reducedMotion.matches;
      await Promise.race([ready, wait(moved ? HEAD_START : SECTION_LIMIT)]);
      if (moved && !turnedBack()) {
        let arrived = false;
        try {
          arrived = await zoom(card);
        } catch (error) {
          note('the way to the page could not be shown.', error);
        }
        if (turnedBack()) {
          await shell.leave(arrived ? FADE : 0);
          return stayHome(card);
        }
        await shell.show(arrived ? 0 : FADE);
      } else if (turnedBack()) {
        await shell.leave();
        return stayHome(card);
      } else {
        await shell.show(FADE);
      }
      root.dataset.screen = 'section';
      shell.focus();
      return to;
    } finally {
      card?.classList.remove('is-chosen');
    }
  }

  /** Resolves to true once the page fills the screen, false if it turned back on the way. */
  async function zoom(card) {
    const calm = () => zooming.finish();
    const [board, ground] = ['sheet', 'mist'].map((name) => section.querySelector(`.dashboard-${name}`));
    zooming = zoomInto({ card, board, ground, page: shell.node });
    shell.uncover();
    reducedMotion.addEventListener('change', calm);
    try {
      return await zooming.done;
    } finally {
      reducedMotion.removeEventListener('change', calm);
      zooming.clear();
      zooming = null;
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
    const card = board.card?.(WITHIN[here.section] ?? here.section);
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
  });
  // Pressed before this file had loaded: see index.html.
  if (router.address().section !== 'dashboard') openDirectly();
  else if ('pressed' in button.dataset) enter();

  return { repainted: planDescent, enter };
}
