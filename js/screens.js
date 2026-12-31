// From the entrance to the dashboard: entrance -> descending -> dashboard, one way, once.
// The current screen is kept on <html data-screen>. Whatever breaks on the way down,
// the visitor still arrives; only without a dashboard to arrive at do they stay.

const ARRIVAL = 2600; // the entrance has settled by now, so heavy work cannot make it stutter
const FADE = 350; // the plain cross-fade, when the descent is unwanted or unavailable
const GRACE = 1500; // how far past its own length the descent may run before it is cut short
const BOARD_LIMIT = 8000; // how long a press waits for a dashboard still loading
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
    .then(({ createDashboard }) => createDashboard(section))
    .catch((error) => note('the dashboard could not be built.', error));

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
      .filter(({ effect }) => effect.target.matches('.art, .name'));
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
    section.setAttribute('role', 'main'); // the page's main part, now that the entrance is gone
    section.tabIndex = -1;
    // Focus lands on the whole screen, so the next Tab reaches its first control.
    section.style.outline = 'none';
    section.focus({ preventScroll: true });
  }

  button.addEventListener('click', enter);
  reducedMotion.addEventListener('change', () => {
    if (root.dataset.screen === 'entrance' && landing.art()) planDescent();
  });
  // Pressed before this file had loaded: see index.html.
  if ('pressed' in button.dataset) enter();

  return { repainted: planDescent };
}
