// The Journal: all days as a wall of cards, or one day in full at #journal/2026-12-10.
// The wall stays built behind an open day, so Back finds it as it was left.

import { isDate } from '../data/dates.js';
import { images, journals } from '../data/store.js';
import { addressOf } from '../router.js';
import { errorState, useStyles } from '../ui.js';
import { createDay, createOffer } from './journal/day.js';
import { pageOf } from './journal/earlier.js';
import { createLibrary } from './journal/library.js';

export function createSection({ body, go, detail }) {
  useStyles('journal');
  const scroller = body.closest('.shell-sheet') ?? document.scrollingElement;
  const library = createLibrary({ open: (date) => go('journal', date) });
  let day = null; // the open day, or the offer to begin one: { node, date, focus, destroy }
  let left = 0; // how far the wall was scrolled when a day was opened
  let turn = 0; // calls off a day that is still being read
  let gone = false;
  body.append(library.node);

  /** Resolves once what was being written is stored. */
  function close() {
    const stored = day?.destroy();
    day?.node.remove();
    day = null;
    return stored;
  }

  // The address changes without a new step in the history: Back must not lead to a day that has
  // moved or is no longer there. The router reads the address again when it hears this event.
  function follow(date = '') {
    history.replaceState(null, '', location.pathname + location.search + addressOf({ section: 'journal', detail: date }));
    dispatchEvent(new PopStateEvent('popstate'));
  }

  function put(view, focus) {
    close();
    if (!library.node.hidden) left = scroller.scrollTop;
    library.node.hidden = true;
    day = view;
    body.append(view.node);
    scroller.scrollTop = 0;
    if (focus) view.focus?.();
  }

  async function showDay(date, focus) {
    const mine = ++turn;
    let view;
    const back = () => go('journal');
    try {
      const journal = await journals.byDate(date);
      const blocks = journal && pageOf(journal, journal.page ? [] : await images.list({ journalId: journal.id, tradeId: null, coming: true }));
      if (mine !== turn) return;
      view = journal
        ? createDay({ journal, blocks, back, onMove: follow, onRemoved: () => follow(), onLost: () => showDay(date, false) })
        : createOffer({ date, back, onCreated: () => showDay(date, true) });
    } catch (error) {
      if (mine !== turn) return;
      view = { node: errorState(error, () => showDay(date, true)), date: null, destroy() {} };
    }
    put(view, focus);
  }

  async function showWall(focus) {
    const mine = ++turn;
    const from = day?.date;
    const restore = library.node.hidden && day !== null;
    // Read after what was being written is stored; a large image still being added is not waited for.
    await Promise.race([close(), new Promise((resolve) => { setTimeout(resolve, 400); })]);
    await library.ready;
    await library.settle();
    if (mine !== turn || gone) return;
    library.node.hidden = false;
    if (!restore) return;
    scroller.scrollTop = left;
    if (focus) library.focus(from);
  }

  function show(next, focus) {
    if (!isDate(next)) showWall(focus);
    else if (next !== day?.date) showDay(next, focus);
    else turn++; // back again before another day had been read
  }

  show(detail, false); // on arrival the shell places the focus itself

  return {
    update: (next) => show(next, true),
    destroy() {
      gone = true;
      turn++;
      close();
      library.destroy();
    },
  };
}
