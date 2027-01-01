// All days of a book as a wall of cards, newest first, with the way to start another. Cards are
// built once and only touched again when what they show has changed.

import { arrival, arrivalWords, onArrival } from '../../data/arrival.js';
import { formatMoney } from '../../data/money.js';
import { summarise } from '../../data/results.js';
import { ARROW, drawing } from '../../marks.js';
import { addressOf } from '../../router.js';
import { button, el, errorState, notify } from '../../ui.js';
import { openCreate } from './create.js';
import { STATUS, count, dateParts, withoutPnl } from './wording.js';

const PAUSE = 80; // ms; one save often brings several changes

// Two dry strokes, each thicker where the brush lands.
const PLUS = 'M.4 19.4C9 18.5 25 18.9 39.6 19.5 39.9 20 39.7 20.5 39.3 20.8 25 21.4 10 21.7.6 21.3.1 20.7 0 20 .4 19.4Z'
  + 'M19.2.6C19.9.1 20.9.2 21.4.8 21.7 12 21.3 26 20.7 39.4 20.3 39.8 19.8 39.8 19.5 39.3 18.8 27 18.6 12 19.2.6Z';

// What a backtest's card shows: the first of its images, and how its page begins.
function createSight(images) {
  const picture = el('img', { class: 'journal-card-image', alt: '', hidden: true, draggable: false });
  const words = el('span', { class: 'journal-card-words' });
  let shown = null; // the image's id
  let url = '';
  const free = () => { if (url) URL.revokeObjectURL(url); url = ''; };
  // Read only once it is about to be seen, since there may be hundreds.
  const seen = new IntersectionObserver(async ([{ isIntersecting }]) => {
    if (!isIntersecting) return;
    seen.disconnect();
    const id = shown;
    const image = await images.get(id).catch(() => null);
    if (id !== shown || !image) return;
    free();
    url = URL.createObjectURL(image.blob);
    picture.src = url;
    picture.hidden = false;
  }, { rootMargin: '400px' });
  return {
    words,
    nodes: [picture, words],
    /** again: an image may have arrived since. */
    show({ page }, again) {
      const text = (page ?? []).map((part) => part.text ?? '').join('\n').trim().replace(/\s*\n\s*/g, '\n');
      words.textContent = text.slice(0, 400) || 'Nothing written yet';
      words.classList.toggle('is-blank', !text);
      const next = page?.find(({ image }) => image)?.image ?? null;
      if (next === shown && !(again && picture.hidden)) return;
      seen.disconnect();
      shown = next;
      picture.hidden = true;
      if (next) seen.observe(words);
    },
    destroy() {
      seen.disconnect();
      shown = null;
      free();
    },
  };
}

function createCard({ id }, open, { keyOf, oneADay, images }) {
  const sight = oneADay ? null : createSight(images);
  const part = (name) => el('span', { class: `journal-card-${name}` });
  const [weekday, day, month, status, pnl, trades, note] = ['weekday', 'day', 'month', 'status', 'pnl', 'trades', 'note']
    .map((name) => part(name));
  let shown = null;
  let last = '';
  const card = el('button', { type: 'button', class: 'journal-card', dataset: { id }, 'data-browse': true, onclick: () => open(keyOf(shown)) },
    sight ? el('span', { class: 'journal-card-sight' }, weekday, sight.nodes)
      : el('span', { class: 'journal-card-date' }, weekday, day, month),
    el('span', { class: 'journal-card-result' }, status, pnl, trades, note));

  return {
    node: el('li', { class: 'journal-cell' }, card),
    card,
    get key() { return keyOf(shown); },
    destroy: () => sight?.destroy(),
    /**
     * number: a backtest's, which goes by it instead of by a day. isWhole: whether its trades are sure to
     * be here too; if not, it says nothing of a result.
     */
    show(journal, number, isWhole) {
      shown = journal;
      const { date, result } = journal;
      sight?.show(journal, true);
      const now = JSON.stringify([date, result, number, isWhole]);
      if (now === last) return;
      last = now;
      const money = formatMoney(result.pnlCents, { sign: true });
      card.dataset.status = isWhole ? result.status : 'unrecorded';
      let name = `Backtest ${number}`;
      if (sight) {
        weekday.textContent = name;
      } else {
        const parts = dateParts(date);
        weekday.textContent = parts.weekday;
        day.textContent = parts.day;
        month.textContent = `${parts.month} ${parts.year}`;
        name = `${parts.weekday}, ${parts.month} ${parts.day}, ${parts.year}`;
      }
      status.textContent = isWhole ? STATUS[result.status] : '';
      pnl.textContent = isWhole ? money || '–' : '';
      trades.textContent = isWhole ? count(result.tradeCount, 'trade') : '';
      note.textContent = isWhole ? withoutPnl(result) : '';
      card.setAttribute('aria-label', [
        name,
        ...(isWhole ? [STATUS[result.status], money || 'P&L not recorded', trades.textContent, note.textContent] : ['the result is not here yet']),
      ].filter(Boolean).join(', '));
    },
  };
}

/** open(key) goes to that day's own page, go(section) to another section. */
export function createLibrary({ book, open, go }) {
  const { journals, subscribe, keyOf, oneADay, beside, words } = book;
  const cards = new Map(); // id -> card
  let timer = 0;
  let turn = 0;
  let gone = false;

  // A backtest asks for nothing first: its page opens at once.
  let beginning = false;
  async function begin() {
    if (beginning) return;
    beginning = true;
    try {
      open(keyOf(await journals.create({})));
    } catch (error) {
      notify(error.message, { error: true });
    }
    beginning = false;
  }

  // Fetched when it is wanted: few visits need it, and whatever is wrong with it must not take the wall along.
  let fetching = false;
  let failures = 0;
  async function exportAll() {
    if (fetching) return;
    fetching = true;
    try {
      // A browser may remember that a module failed; asked for differently, it tries again.
      const { openExport } = await import(`./export.js${failures ? `?again=${failures}` : ''}`);
      if (!gone) openExport({ book });
    } catch (error) {
      failures += 1;
      console.error('AEVUM: the export could not be fetched.', error);
      if (!gone) notify('The export could not be opened. Check the connection and try again.', { error: true });
    }
    fetching = false;
  }

  const total = el('span');
  const realized = el('span', { class: 'journal-total-figure' });
  const totals = el('p', { class: 'journal-totals' }, total, realized);
  const send = oneADay ? null : button('Export', exportAll, { class: 'ui-button is-line journal-send', hidden: true });
  const add = el('button', { type: 'button', class: 'journal-card journal-add', onclick: () => (oneADay ? openCreate({ open }) : begin()) },
    drawing('journal-plus', 'path', { d: PLUS }, '0 0 40 40'),
    el('span', { class: 'journal-add-label' }, words.add));
  const empty = el('li', { class: 'journal-empty' },
    el('p', { class: 'ui-text' }, words.empty));
  const grid = el('ul', { class: 'journal-grid', role: 'list' }, el('li', { class: 'journal-cell' }, add));
  const trouble = el('div');
  const coming = el('p', { class: 'ui-text journal-coming', role: 'status', hidden: true });
  // In the corner of the screen, wherever on the wall one is. A real link, as in the header.
  const corner = el('a', {
    class: `journal-beside${beside.back ? ' is-back' : ''}`, href: addressOf(beside),
    onclick: (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(beside.section);
    },
  }, beside.label, drawing('journal-arrow', 'path', { d: ARROW }, '0 0 48 14'));
  const node = el('div', { class: 'journal-library' },
    el('header', { class: 'journal-head' }, el('h1', { class: 'journal-title' }, words.title), totals, send),
    trouble, coming, grid, corner);
  node.hidden = true; // until the first reading, so that the empty page is never shown by mistake

  /** state: see arrival(). Until it is null, this is only a part. */
  function show(list, state) {
    const { pnlCents } = summarise(list);
    total.textContent = count(list.length, ...words.counted) + (state ? ' so far' : '');
    realized.hidden = Boolean(state);
    realized.textContent = pnlCents === null ? words.noResults : `${formatMoney(pnlCents, { sign: true })} ${words.total}`;
    const said = state ? arrivalWords(state, words.whole) : '';
    if (coming.textContent !== said) coming.textContent = said; // read aloud only when it is news
    coming.hidden = !state;
    totals.hidden = Boolean(state) && !list.length;

    const present = new Set(list.map(({ id }) => id));
    for (const [id, old] of cards) {
      if (present.has(id)) continue;
      old.destroy();
      old.node.remove();
      cards.delete(id);
    }
    if (send) send.hidden = !list.length || Boolean(state);
    if (list.length || state) empty.remove();
    else grid.append(empty);
    // Walks along the wall and moves only what is out of place.
    let place = grid.children[1] ?? null;
    for (const [i, journal] of list.entries()) {
      let card = cards.get(journal.id);
      if (!card) cards.set(journal.id, card = createCard(journal, open, book));
      card.show(journal, list.length - i, !state);
      if (card.node === place) place = place.nextElementSibling;
      else grid.insertBefore(card.node, place);
    }
  }

  async function refresh() {
    clearTimeout(timer);
    timer = 0;
    const mine = ++turn;
    try {
      const state = await arrival(); // first, so that a list read after the last portion is never called a part of it
      const list = await journals.list();
      if (mine !== turn || gone) return;
      show(list, state);
      trouble.replaceChildren();
      grid.hidden = false;
    } catch (error) {
      if (mine !== turn || gone) return;
      grid.hidden = totals.hidden = coming.hidden = true;
      trouble.replaceChildren(errorState(error, refresh));
    }
  }

  const stop = subscribe(({ store }) => {
    if (store === 'images' && oneADay) return; // no card of the Journal shows one
    timer ||= setTimeout(refresh, PAUSE);
  });
  const stopArrival = onArrival(() => { timer ||= setTimeout(refresh, PAUSE); });

  return {
    node,
    ready: refresh(),
    /** Anything still on its way is read now rather than a moment after the page is seen. */
    settle: () => (timer ? refresh() : undefined),
    focus(key) {
      const card = [...cards.values()].find((each) => each.key === key);
      (card?.card ?? add).focus({ preventScroll: true });
    },
    destroy() {
      gone = true;
      clearTimeout(timer);
      for (const card of cards.values()) card.destroy();
      stop();
      stopArrival();
    },
  };
}
