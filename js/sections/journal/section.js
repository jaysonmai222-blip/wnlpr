// A book, which is the Journal or the backtests: all days as a wall of cards, or one day in full.
// The wall stays built behind an open day, so Back finds it as it was left.

import { TITLES, addressOf, callThis } from '../../app/router.js';
import { errorState, notify, useStyles } from '../../app/ui.js';
import { createDay, createOffer } from './day.js';
import { pageOf } from '../../data/earlier.js';
import { createLibrary } from './library.js';
import { isPlausible } from './wording.js';

/** book: see books.js. The rest is what every section is given. */
export function createBookSection(book, { body, go, detail, origin = () => null, goBack }) {
  const { section, images, keyOf } = book;
  useStyles('journal');
  const scroller = body.closest('.shell-sheet') ?? document.scrollingElement;
  const library = createLibrary({ book, go, open: (key) => go(section, key) });
  let day = null; // the open day, or the offer to begin one: { node, key, focus, destroy }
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
  function follow(key = '') {
    history.replaceState(history.state, '', location.pathname + location.search + addressOf({ section, detail: key }));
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

  // The first is 1. The list is newest first.
  async function numberOf({ id }) {
    const list = await book.journals.list();
    return list.length - list.findIndex((other) => other.id === id);
  }

  async function showDay(key, focus) {
    const mine = ++turn;
    let view;
    // Opened from another section, such as the Calendar, a day leads back there.
    const from = origin();
    const isVisit = Boolean(from && from.section !== section);
    const back = isVisit ? goBack : () => go(section);
    const backTo = isVisit ? TITLES[from.section] : book.words.all;
    const kept = (next) => (keyOf(next) === day?.key ? showDay(day.key, true) : follow(keyOf(next)));
    try {
      const journal = await book.find(key);
      const blocks = journal && pageOf(journal, journal.page ? [] : await images.list({ journalId: journal.id, tradeId: null, coming: true }));
      const number = book.oneADay || !journal ? null : await numberOf(journal);
      if (mine !== turn) return;
      if (number) callThis(`Backtest ${number}`); // a day is called by its date, which the address holds
      // Deleted meanwhile, or an address from somewhere else. A day of the year 2 is opened if it is there, but not begun.
      if (!journal && !(book.oneADay && isPlausible(key))) {
        if (!book.oneADay) notify('That backtest no longer exists.');
        follow();
        return;
      }
      view = journal
        ? createDay({ book, journal, number, blocks, back, backTo, onMove: (next) => follow(keyOf(next)), onRemoved: () => follow(), onLost: () => showDay(day?.key ?? key, false), onKept: kept })
        : createOffer({ book, date: key, back, backTo, onCreated: () => showDay(key, true) });
    } catch (error) {
      if (mine !== turn) return;
      view = { node: errorState(error, () => showDay(key, true)), key: null, destroy() {} };
    }
    put(view, focus);
  }

  async function showWall(focus) {
    const mine = ++turn;
    const from = day?.key;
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

  /** Resolves once it stands. */
  async function show(next, focus) {
    if (!book.isKey(next)) await showWall(focus);
    else if (next !== day?.key) await showDay(next, focus);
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
