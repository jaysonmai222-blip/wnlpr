// The page every section is shown on: the same paper as the dashboard, lying over it, with
// the name, the way back and the four sections along the top. It knows nothing of what a
// section does; the contract is in docs/PLATFORM.md.

import { accountLink } from '../account/door.js';
import { startGate } from '../account/gate.js';
import { ARROW, brandLetters, drawing } from './marks.js';
import { TITLES, WITHIN, addressOf, parseAddress, same } from './router.js';
import { el, errorState, loading, useStyles } from './ui.js';

const PATIENCE = 300; // ms before "Loading" is worth showing
const SWAP = 170; // one section gives way to another: this out, then this in

const HOLD = 3000; // for how long a page that is still filling up is brought back to its place
const STEADY = 400; // its height has not changed for this long, so it has filled up
const HANDS = ['wheel', 'touchstart', 'pointerdown', 'keydown']; // from here on the visitor decides

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const note = (what, error) => console.error(`AEVUM: ${what}`, error);

export function createShell({ go }) {
  const styled = useStyles('shell');

  // Real links, so they can be opened in another tab; a plain press stays in this one.
  function link(section, props, ...children) {
    return el('a', {
      ...props,
      href: addressOf({ section }) || location.pathname + location.search,
      onclick: (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(section);
      },
    }, ...children);
  }

  const links = Object.entries(TITLES).filter(([section]) => !WITHIN[section])
    .map(([section, title]) => link(section, { class: 'shell-link', dataset: { section } }, title));
  const header = el('header', { class: 'shell-header' },
    link('dashboard', { class: 'brand shell-brand', 'aria-label': 'AEVUM, back to the dashboard' }, brandLetters()),
    link('dashboard', { class: 'shell-back' }, drawing('shell-arrow', 'path', { d: ARROW }, '0 0 48 14'), el('span', {}, 'Dashboard')),
    el('nav', { class: 'shell-nav', 'aria-label': 'Sections' }, links), accountLink() ?? []);
  startGate();
  const main = el('main', { class: 'shell-main', tabIndex: -1 });
  const sheet = el('div', { class: 'shell-sheet' }, header, main);
  const node = el('div', { class: 'shell', id: 'shell' }, sheet);
  node.hidden = true;
  // After the dashboard, so that it lies over it; before the entrance.
  document.getElementById('dashboard').after(node);
  // iPhones show the pressed state only when something listens for touches.
  header.addEventListener('touchstart', () => {}, { passive: true });

  let current = null; // what createSection returned
  let shown = null; // { section, detail }
  let turn = 0; // calls off a section still loading
  const failures = {}; // how often each section's module could not be had

  // ---------- Places ----------

  // Where each step of the history was left: { id, address, from, top, mark }. from is the place it was
  // opened from, mark finds what was pressed last. A step carries its id, so one that has it has been here
  // before, and was reached with Back or Forward. After a reload every step is new.
  const places = new Map();
  let now = null;
  let wanted = null; // a place to return to by a link rather than with Back: goBack()
  let frame = 0;

  function leavePlace() {
    release();
    if (now) now.top = sheet.scrollTop;
  }

  /** Notes that this address is shown now. Returns the place to return to, if it was shown before. */
  function takePlace(address) {
    const asked = wanted;
    wanted = null;
    if (!same(parseAddress(location.hash), address)) { // gone on already
      now = null;
      return null;
    }
    const known = places.get(history.state?.step);
    if (known && known === now) { // the same step, whose address was put right
      now.address = address;
      return null;
    }
    if (known && same(known.address, address)) {
      now = known;
      return now;
    }
    const id = `${performance.timeOrigin}-${places.size}`;
    const back = asked && same(asked.address, address) ? asked : null;
    now = { id, address, from: back ? back.from : now, top: 0, mark: back?.mark ?? null };
    places.set(id, now);
    history.replaceState({ ...history.state, step: id }, '');
    return back;
  }

  main.addEventListener('click', ({ target }) => {
    const { date, id } = target.closest?.('[data-date], [data-id]')?.dataset ?? {};
    if (now) now.mark = date || id ? `[data-${date ? 'date' : 'id'}="${CSS.escape(date || id)}"]` : null;
  }, { capture: true });

  let returning = null; // the place that is being gone back to

  /** Focuses what was pressed when this page was left, or else the page. */
  function placeFocus() {
    const pressed = returning?.mark && main.querySelector(returning.mark);
    pressed?.focus({ preventScroll: true });
    if (!pressed || document.activeElement !== pressed) main.focus({ preventScroll: true });
  }

  function release() {
    returning = null;
    cancelAnimationFrame(frame);
    for (const type of HANDS) removeEventListener(type, release, { capture: true });
  }

  /** Brings a page back to where it was left. It fills up by and by, so this takes more than one look. */
  function bringBack(place) {
    release();
    if (!place || (!place.top && !place.mark)) return;
    returning = place;
    for (const type of HANDS) addEventListener(type, release, { capture: true, passive: true });
    const start = performance.now();
    let height = 0;
    let changed = start;
    let stands = false;
    const look = () => {
      const time = performance.now();
      const late = time - start > HOLD;
      if (sheet.scrollHeight !== height) [height, changed] = [sheet.scrollHeight, time];
      if (!stands && (late || height - sheet.clientHeight >= place.top)) {
        sheet.scrollTop = place.top;
        stands = time - changed > STEADY;
      }
      if (document.activeElement === main) placeFocus();
      const waits = place.mark && document.activeElement === main; // for what was pressed to be there again
      if (late || (stands && !waits)) release();
      else frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
  }

  /** Given to a section: the address this page was opened from, or null, and the way back to it. */
  const origin = () => now?.from?.address ?? null;
  function goBack() {
    wanted = now.from;
    go(wanted.address.section, wanted.address.detail);
  }

  function empty() {
    turn++;
    const old = current;
    current = null;
    try { old?.destroy?.(); } catch (error) { note('a section could not be closed.', error); }
    // Leaving with the browser's Back button must not leave a section's sheet lying open.
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    main.replaceChildren();
  }

  function fail(error) {
    empty();
    main.append(errorState(error, () => mount(shown)));
  }

  function name({ section }) {
    for (const item of links) {
      if (item.dataset.section === section) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    main.setAttribute('aria-label', TITLES[section]);
  }

  /**
   * Builds the section. place: where it was left, if it is gone back to. Resolves once it stands, or once
   * its failure is shown; never rejects.
   */
  async function mount(address, place = null) {
    empty();
    const mine = turn;
    shown = address;
    name(address);
    sheet.scrollTop = 0;
    bringBack(place);
    // Each section has an element of its own, so a late one cannot write into the next.
    const body = el('div', { class: 'shell-body' });
    main.append(body);
    const slow = setTimeout(() => body.append(loading()), PATIENCE);
    try {
      // A browser may remember that a module failed; asked for differently, it tries again.
      const tries = failures[address.section];
      const { createSection } = await import(`../sections/${address.section}.js${tries ? `?again=${tries}` : ''}`)
        .catch((error) => {
          failures[address.section] = (tries ?? 0) + 1;
          note('a section could not be fetched.', error);
          throw new Error('The page did not arrive. Check the connection and try again.');
        });
      if (mine !== turn) return;
      clearTimeout(slow);
      body.replaceChildren();
      const { detail } = shown;
      current = createSection({ body, go, detail, origin, goBack });
      if (shown.detail !== detail) current.update?.(shown.detail);
    } catch (error) {
      if (mine === turn) fail(error);
    } finally {
      clearTimeout(slow);
    }
  }

  return {
    node,

    /** Gets a section ready out of sight, laid out so that it can measure itself. */
    async prepare(address) {
      node.hidden = false;
      node.classList.add('is-waiting');
      node.inert = true;
      const mine = turn;
      const place = takePlace(address);
      await styled;
      if (mine !== turn) return; // turned back already
      await mount(address, place);
    },

    /** Lets it be seen while it is still on its way: js/app/zoom.js. */
    uncover: () => node.classList.remove('is-waiting'),

    /** Shows what was prepared, at once or over `fade` ms. */
    async show(fade = 0) {
      node.classList.remove('is-waiting');
      if (fade) {
        node.animate({ opacity: [0, 1] }, { duration: fade, easing: 'ease-in-out' });
        await wait(fade);
      }
      node.inert = false;
    },

    focus: placeFocus,

    /** Another section, or another part of this one. */
    async change(address) {
      leavePlace();
      const place = takePlace(address);
      if (address.section === shown?.section) {
        shown = address;
        try {
          const mine = now;
          Promise.resolve(current?.update?.(address.detail)).then(() => { if (mine === now) bringBack(place); });
        } catch (error) {
          fail(error);
        }
        return;
      }
      main.inert = true;
      const out = main.animate({ opacity: 0 }, { duration: SWAP, easing: 'ease-in', fill: 'forwards' });
      name(address);
      await wait(SWAP);
      await Promise.race([mount(address, place), wait(PATIENCE * 2)]);
      out.cancel();
      main.animate({ opacity: [0, 1] }, { duration: SWAP, easing: 'ease-out' });
      main.inert = false;
      placeFocus();
    },

    /** Goes away over `fade` ms and frees the section. */
    async leave(fade = 0) {
      leavePlace();
      now = null;
      node.inert = true;
      if (fade && !node.classList.contains('is-waiting')) {
        const out = node.animate({ opacity: 0 }, { duration: fade, easing: 'ease-in-out', fill: 'forwards' });
        await wait(fade);
        node.hidden = true;
        out.cancel();
      }
      node.hidden = true;
      empty();
      shown = null;
    },
  };
}
