// All days of a book as a wall of cards, newest first, with the way to today and to start
// another. Every day has its cell at once, so the wall has its full length from the start; the first cards
// are drawn with it and the rest a little at a time. A card is only touched again when what it shows has changed.

import { arrival, arrivalWords, onArrival } from '../../data/arrival.js';
import { today } from '../../data/dates.js';
import { formatMoney } from '../../data/money.js';
import { summarise } from '../../data/results.js';
import { ARROW, drawing } from '../../app/marks.js';
import { addressOf, parseAddress } from '../../app/router.js';
import { button, el, errorState, notify, setText } from '../../app/ui.js';
import { openCreate } from './create.js';
import { createSearch, readingOf } from './search.js';
import { STATUS, count, dateParts, withoutPnl } from './wording.js';

const PAUSE = 80; // ms; one save often brings several changes
const FIRST = 60; // cards drawn at once: more than a large screen shows
const SLICE = 10; // ms of drawing the others, before the browser has its turn again

// Two dry strokes, each thicker where the brush lands.
const PLUS = 'M.4 19.4C9 18.5 25 18.9 39.6 19.5 39.9 20 39.7 20.5 39.3 20.8 25 21.4 10 21.7.6 21.3.1 20.7 0 20 .4 19.4Z'
  + 'M19.2.6C19.9.1 20.9.2 21.4.8 21.7 12 21.3 26 20.7 39.4 20.3 39.8 19.8 39.8 19.5 39.3 18.8 27 18.6 12 19.2.6Z';

/** The line where something was found, and what stands for it when it is read aloud. */
function foundIn({ label, parts }) {
  return [label && el('span', { class: 'journal-found-label' }, `${label}: `), ...parts.map(({ text, hit }) => (hit ? el('mark', {}, text) : text))].filter(Boolean);
}
const saidOf = ({ label, parts }) => `found in ${label ? `${label}: ` : ''}${parts.map(({ text }) => text).join('')}`;

// What a backtest's card shows: the first of its images, and how its page begins.
function createSight(images) {
  const picture = el('img', { class: 'journal-card-image', alt: '', hidden: true, draggable: false });
  const words = el('span', { class: 'journal-card-words' });
  let shown = null; // the image's id
  let url = '';
  let text = '';
  let found = null; // stands in place of the beginning
  function put() {
    words.replaceChildren(...(found ? foundIn(found) : [text.slice(0, 400) || 'Nothing written yet']));
    words.classList.toggle('is-blank', !text && !found);
  }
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
    show({ page }) {
      const next = page?.find(({ image }) => image)?.image ?? null;
      text = (page ?? []).map((part) => part.text ?? '').join('\n').trim().replace(/\s*\n\s*/g, '\n');
      put();
      if (next === shown) return;
      seen.disconnect();
      shown = next;
      picture.hidden = true;
      if (next) seen.observe(words);
    },
    /** The image may have arrived since. */
    look() {
      if (!shown || !picture.hidden) return;
      seen.disconnect();
      seen.observe(words);
    },
    find(line) {
      found = line;
      put();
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
  const found = sight ? null : part('found');
  let shown = null;
  let last = '';
  let name = '';
  let foundNow = '';
  const card = el('button', { type: 'button', class: 'journal-card', dataset: { id }, 'data-browse': true, onclick: () => open(keyOf(shown)) },
    sight ? el('span', { class: 'journal-card-sight' }, weekday, sight.nodes)
      : el('span', { class: 'journal-card-date' }, weekday, day, month),
    found,
    el('span', { class: 'journal-card-result' }, status, pnl, trades, note));

  return {
    card,
    look: () => sight?.look(),
    destroy: () => sight?.destroy(),
    /**
     * number: a backtest's, which goes by it instead of by a day. isWhole: whether its trades are sure to
     * be here too; if not, it says nothing of a result.
     */
    show(journal, number, isWhole) {
      shown = journal;
      const { date, result } = journal;
      sight?.show(journal);
      const now = JSON.stringify([date, result, number, isWhole]);
      if (now === last) return;
      last = now;
      const money = formatMoney(result.pnlCents, { sign: true });
      card.dataset.status = isWhole ? result.status : 'unrecorded';
      let called = `Backtest ${number}`;
      if (sight) {
        weekday.textContent = called;
      } else {
        const parts = dateParts(date);
        weekday.textContent = parts.weekday;
        day.textContent = parts.day;
        month.textContent = `${parts.month} ${parts.year}`;
        called = `${parts.weekday}, ${parts.month} ${parts.day}, ${parts.year}`;
      }
      status.textContent = isWhole ? STATUS[result.status] : '';
      pnl.textContent = isWhole ? money || '–' : '';
      pnl.style.setProperty('--letters', pnl.textContent.length || 1);
      trades.textContent = isWhole ? count(result.tradeCount, 'trade') : '';
      note.textContent = isWhole ? withoutPnl(result) : '';
      name = [
        called,
        ...(isWhole ? [STATUS[result.status], money || 'P&L not recorded', trades.textContent, note.textContent] : ['the result is not here yet']),
      ].filter(Boolean).join(', ');
      card.setAttribute('aria-label', name);
      foundNow = '';
    },
    /** line: see found() in search.js, or null. After show(). */
    find(line) {
      const now = JSON.stringify(line);
      if (now === foundNow) return;
      foundNow = now;
      if (sight) sight.find(line);
      else found.replaceChildren(...(line ? foundIn(line) : []));
      card.setAttribute('aria-label', line ? `${name}, ${saidOf(line)}` : name);
    },
  };
}

/** The place of a day on the wall, which takes up what its card is to show and draws it when asked to. */
function createCell(open, book) {
  const node = el('li', { class: 'journal-cell' });
  let card = null;
  let given = null;
  let line = null;
  return {
    node,
    get key() { return book.keyOf(given[0]); },
    get isDrawn() { return card !== null; },
    /** As of a card. */
    show(...now) {
      given = now;
      card?.show(...now);
    },
    find(next) {
      line = next;
      card?.find(next);
    },
    draw() {
      if (card) return;
      card = createCard(given[0], open, book);
      card.show(...given);
      card.find(line);
      node.append(card.card);
    },
    focus() {
      this.draw();
      card.card.focus({ preventScroll: true });
    },
    look: () => card?.look(),
    destroy: () => card?.destroy(),
  };
}

/** open(key) goes to that day's own page, go(section) to another section. */
export function createLibrary({ book, open, go }) {
  const { journals, subscribe, keyOf, oneADay, beside, words } = book;
  const cells = new Map(); // id -> cell
  let waiting = []; // cells still to be drawn
  let drawTimer = 0;
  let all = null; // the days as they were last read
  let standing = null; // what arrival() said then
  let readings = null; // journal -> what it says, when they were read whole: only for a search
  let isOld = false; // something has changed since
  let isReading = false;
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

  const search = createSearch({
    words,
    isWall: () => {
      const { section, detail } = parseAddress(location.hash);
      return section === book.section && !book.isKey(detail);
    },
    onchange: () => {
      if (search.isWanted && !readings) refresh();
      else if (all) show();
    },
  });
  const nothing = el('div', { class: 'journal-nothing' });

  const total = el('span', { role: 'status' });
  const realized = el('span', { class: 'journal-total-figure' });
  const totals = el('p', { class: 'journal-totals' }, total, realized);
  const send = oneADay ? null : button('Export', exportAll, { class: 'ui-button is-line', hidden: true });
  // Opened, not made: a day that has no journal yet is offered there, and nothing is left behind by looking.
  const now = oneADay ? button('Today', () => leave(today()), { class: 'ui-button is-line', 'data-browse': true }) : null;
  const add = el('button', { type: 'button', class: 'journal-card journal-add', onclick: () => (oneADay ? openCreate({ open }) : begin()) },
    drawing('journal-plus', 'path', { d: PLUS }, '0 0 40 40'),
    el('span', { class: 'journal-add-label' }, words.add));
  const empty = el('li', { class: 'journal-empty' },
    el('p', { class: 'ui-text' }, words.empty));
  const first = el('li', { class: 'journal-cell' }, add);
  const grid = el('ul', { class: 'journal-grid', role: 'list' }, first);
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
    el('header', { class: 'journal-head' }, el('h1', { class: 'journal-title' }, words.title), totals, send, now),
    trouble, coming, search.node, nothing, grid, corner);
  node.hidden = true; // until the first reading, so that the empty page is never shown by mistake

  // A card that leads away: what is asked for is noted first, so that Back finds it.
  function leave(key) {
    search.note();
    open(key);
  }

  /** Draws what waits, for so many ms; then the browser has its turn, and it goes on. */
  function draw(ms = SLICE) {
    clearTimeout(drawTimer);
    const end = performance.now() + ms;
    let i = 0;
    while (i < waiting.length && performance.now() < end) waiting[i++].draw();
    waiting = waiting.slice(i);
    drawTimer = waiting.length ? setTimeout(draw) : 0;
  }
  const drawAll = () => draw(Infinity);

  /** Puts up what was last read, or what of it is looked for. */
  function show() {
    const [list, state] = [all, standing]; // state: see arrival(). Until it is null, this is only a part
    const isSearched = search.isActive && list.length > 0;
    const kept = isSearched ? list.filter((journal) => search.accepts(readings.get(journal))) : list;
    const { pnlCents } = summarise(kept);
    const figure = pnlCents === null ? words.noResults : `${formatMoney(pnlCents, { sign: true })} ${words.total}`;
    setText(total, `${isSearched ? `${kept.length.toLocaleString('en-US')} of ` : ''}${count(list.length, ...words.counted)}${state ? ' so far' : ''}`);
    realized.hidden = Boolean(state) || (isSearched && !kept.length);
    realized.textContent = isSearched ? `${figure} ${words.shown}` : figure; // never to be taken for the whole book's
    setText(coming, state ? arrivalWords(state, words.whole) : '');
    coming.hidden = !state;
    totals.hidden = Boolean(state) && !list.length;
    search.node.hidden = !list.length;
    first.hidden = isSearched;
    grid.hidden = isSearched && !kept.length;
    if (!grid.hidden) nothing.replaceChildren();
    else if (!nothing.hasChildNodes()) {
      nothing.append(el('p', { class: 'ui-text' }, 'Nothing found.'),
        button('Clear the search', () => search.clear(), { 'data-browse': true }));
    }
    if (grid.hidden) setText(nothing.firstChild, state ? 'Nothing found in what is here so far.' : 'Nothing found.');

    const present = new Set(list.map(({ id }) => id));
    for (const [id, old] of cells) {
      if (present.has(id)) continue;
      old.destroy();
      old.node.remove();
      cells.delete(id);
    }
    if (send) send.hidden = !list.length || Boolean(state) || isSearched; // it takes all of them
    if (list.length || state) empty.remove();
    else grid.append(empty);
    // Walks along the wall and moves only what is out of place.
    let place = grid.children[1] ?? null;
    const isKept = new Set(kept);
    const [seen, unseen] = [[], []];
    for (const [i, journal] of list.entries()) {
      let cell = cells.get(journal.id);
      if (!cell) cells.set(journal.id, cell = createCell(leave, book));
      cell.show(journal, list.length - i, !state);
      cell.node.hidden = !isKept.has(journal);
      if (!cell.node.hidden) cell.find(isSearched ? search.found(readings.get(journal)) : null);
      if (cell.node === place) place = place.nextElementSibling;
      else grid.insertBefore(cell.node, place);
      (cell.node.hidden ? unseen : seen).push(cell);
    }
    for (const cell of seen.slice(0, FIRST)) cell.draw();
    waiting = [...seen, ...unseen].filter((cell) => !cell.isDrawn);
    clearTimeout(drawTimer);
    drawTimer = waiting.length ? setTimeout(draw) : 0;
  }

  async function refresh() {
    clearTimeout(timer);
    timer = 0;
    isOld = false;
    isReading = true;
    const mine = ++turn;
    try {
      const state = await arrival(); // first, so that a list read after the last portion is never called a part of it
      const whole = search.isWanted;
      const list = await journals.list({ trades: whole });
      if (mine !== turn || gone) return;
      if (search.isWanted && !whole) { // asked for in the meantime
        await refresh();
        return;
      }
      isReading = false;
      [all, standing] = [list, state];
      readings = whole ? new Map(list.map((journal) => [journal, readingOf(journal)])) : null;
      if (whole) search.offer(readings.values());
      show();
      trouble.replaceChildren();
    } catch (error) {
      if (mine !== turn || gone) return;
      isReading = false;
      isOld = true;
      grid.hidden = totals.hidden = coming.hidden = search.node.hidden = true;
      nothing.replaceChildren();
      trouble.replaceChildren(errorState(error, refresh));
    }
  }

  // Behind an open day nothing is read, however much is written there: settle() does it, once.
  function plan() {
    isOld = true;
    timer ||= setTimeout(() => {
      timer = 0;
      if (!node.hidden) refresh();
    }, PAUSE);
  }

  const stop = subscribe(({ store, journalId }) => {
    if (store !== 'images') plan();
    else if (!oneADay) { // no card of the Journal shows one; on the others it changes the picture alone
      for (const cell of journalId ? [cells.get(journalId)] : cells.values()) cell?.look();
    }
  });
  // It is also heard when the connection goes and comes, which changes nothing once all is here.
  const stopArrival = onArrival(async () => {
    const state = await arrival().catch(() => undefined);
    if (!gone && (isReading || isOld || state !== standing)) plan();
  });

  // Back from one wall to another, with no day between them.
  function onpopstate() {
    if (!node.hidden && search.recall()) update();
  }
  function update() {
    return isOld || !all || (search.isWanted && !readings) ? refresh() : show();
  }
  addEventListener('popstate', onpopstate);
  addEventListener('beforeprint', drawAll);
  search.recall();

  return {
    node,
    ready: refresh(),
    /** Before the wall is seen: takes up what is asked for here, and reads what has changed meanwhile. */
    async settle() {
      const isOther = search.recall();
      if (isOther || isOld) await update();
      if (isOld) plan(); // once more, when it is seen
    },
    focus(key) {
      const cell = [...cells.values()].find((each) => each.key === key);
      if (cell && !cell.node.hidden) cell.focus();
      else if (search.isActive) search.focus();
      else add.focus({ preventScroll: true });
    },
    destroy() {
      gone = true;
      clearTimeout(timer);
      clearTimeout(drawTimer);
      for (const cell of cells.values()) cell.destroy();
      stop();
      stopArrival();
      removeEventListener('popstate', onpopstate);
      removeEventListener('beforeprint', drawAll);
      search.destroy();
    },
  };
}
