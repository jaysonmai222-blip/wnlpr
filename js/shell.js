// The page every section is shown on: the same paper as the dashboard, lying over it, with
// the name, the way back and the four sections along the top. It knows nothing of what a
// section does; the contract is in docs/PLATFORM.md.

import { accountLink } from './account/door.js';
import { startGate } from './account/gate.js';
import { ARROW, brandLetters, drawing } from './marks.js';
import { TITLES, WITHIN, addressOf } from './router.js';
import { el, errorState, loading, useStyles } from './ui.js';

const PATIENCE = 300; // ms before "Loading" is worth showing
const SWAP = 170; // one section gives way to another: this out, then this in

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

  /** Builds the section. Resolves once it stands, or once its failure is shown; never rejects. */
  async function mount(address) {
    empty();
    const mine = turn;
    shown = address;
    name(address);
    sheet.scrollTop = 0;
    // Each section has an element of its own, so a late one cannot write into the next.
    const body = el('div', { class: 'shell-body' });
    main.append(body);
    const slow = setTimeout(() => body.append(loading()), PATIENCE);
    try {
      // A browser may remember that a module failed; asked for differently, it tries again.
      const tries = failures[address.section];
      const { createSection } = await import(`./sections/${address.section}.js${tries ? `?again=${tries}` : ''}`)
        .catch((error) => {
          failures[address.section] = (tries ?? 0) + 1;
          note('a section could not be fetched.', error);
          throw new Error('The page did not arrive. Check the connection and try again.');
        });
      if (mine !== turn) return;
      clearTimeout(slow);
      body.replaceChildren();
      const { detail } = shown;
      current = createSection({ body, go, detail });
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
      await styled;
      if (mine !== turn) return; // turned back already
      await mount(address);
    },

    /** Lets it be seen while it is still on its way: js/zoom.js. */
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

    focus() {
      main.focus({ preventScroll: true });
    },

    /** Another section, or another part of this one. */
    async change(address) {
      if (address.section === shown?.section) {
        shown = address;
        try {
          current?.update?.(address.detail);
        } catch (error) {
          fail(error);
        }
        return;
      }
      main.inert = true;
      const out = main.animate({ opacity: 0 }, { duration: SWAP, easing: 'ease-in', fill: 'forwards' });
      name(address);
      await wait(SWAP);
      await Promise.race([mount(address), wait(PATIENCE * 2)]);
      out.cancel();
      main.animate({ opacity: [0, 1] }, { duration: SWAP, easing: 'ease-out' });
      main.inert = false;
      main.focus({ preventScroll: true });
    },

    /** Goes away over `fade` ms and frees the section. */
    async leave(fade = 0) {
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
