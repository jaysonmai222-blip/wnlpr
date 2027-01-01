// One day in full: a page to write on while trading, and under it the result, for when the day is
// done. Everything is optional and stores itself; nothing here has a Save button.

import { mergeJournals } from '../../data/merge.js';
import { formatDate } from '../../data/dates.js';
import { draftsOf } from '../../data/drafts.js';
import { editMoney, formatMoney, parseMoney } from '../../data/money.js';
import { arrival } from '../../data/arrival.js';
import { dayResult } from '../../data/results.js';
import { JOURNAL, clean } from '../../data/schema.js';
import { isVisitor } from '../../data/whose.js';
import { ARROW, drawing } from '../../app/marks.js';
import { button, confirm, el, field, input, notify, openDialog, textarea } from '../../app/ui.js';
import { createAutosave } from './autosave.js';
import { meansWords, readData, sayLeftOut } from './clipboard.js';
import { createListField } from './listfield.js';
import { toBlocks, toLines } from './lines.js';
import { createPage } from './page.js';
import { createTagPicker } from './tags.js';
import { SESSIONS, createTrades } from './trades.js';
import { STATUS, count, dateParts, isPlausible, withoutPnl } from './wording.js';

const INSTRUMENTS = ['NQ', 'MNQ', 'ES', 'MES', 'YM', 'GC', 'CL', 'EURUSD'];

const SHOWN = 1800; // ms that "Saved" stays before it fades
const PAUSE = 60; // ms; one change often comes as several

let made = 0;

function backLink(back, label) {
  return el('button', { type: 'button', class: 'journal-back', 'data-browse': true, onclick: back },
    drawing('journal-arrow', 'path', { d: ARROW }, '0 0 48 14'), label);
}

// The day as it stands on the cards, only larger. Said in one piece to a screen reader. number: of a
// backtest, which stands in the place of the day.
function dateHeading(number = null) {
  const [spoken, day, weekday, month] = ['spoken', 'day', 'weekday', 'month']
    .map((name) => el('span', { class: `journal-date-${name}` }));
  const drawn = el('span', { class: 'journal-date', 'aria-hidden': 'true' }, day,
    el('span', { class: 'journal-date-words' }, weekday, month));
  return {
    node: el('h1', { class: 'journal-day-title', tabIndex: -1 }, spoken, drawn),
    set(date) {
      if (number !== null) {
        spoken.textContent = `Backtest ${number}`;
        day.textContent = number;
        weekday.textContent = 'Backtest';
        month.textContent = date ? formatDate(date) : '';
        return;
      }
      const parts = dateParts(date);
      spoken.textContent = formatDate(date, 'long');
      day.textContent = parts.day;
      weekday.textContent = parts.weekday;
      month.textContent = `${parts.month} ${parts.year}`;
    },
  };
}

/** Shown at the address of a day that has no journal. backTo: what the way back says. */
export function createOffer({ book: { journals, words }, date, back, backTo = words.all, onCreated }) {
  const heading = dateHeading();
  heading.set(date);
  const begin = button(words.submit, async () => {
    begin.disabled = true;
    try {
      await journals.create({ date });
    } catch (error) {
      if (error.code !== 'duplicate') {
        begin.disabled = false;
        notify(error.message, { error: true });
        return;
      }
    }
    onCreated();
  }, { kind: 'solid' });
  const said = el('p', { class: 'ui-text' }, 'This day has no journal yet.');
  arrival().then((state) => {
    if (state) said.textContent = 'The journal of this day is not here yet, if there is one. What you write now is put together with it.';
  }, () => {});
  return {
    node: el('div', { class: 'journal-day' }, backLink(back, backTo), el('header', { class: 'journal-day-head' }, heading.node),
      el('div', { class: 'journal-offer' }, said, begin)),
    key: date,
    focus: () => heading.node.focus({ preventScroll: true }),
    destroy() {},
  };
}

/** The day was deleted elsewhere while it was written on. Resolves to false only if the words are let go. */
function askToKeep({ oneADay, hasImages }) {
  return new Promise((resolve) => {
    let isKept = true; // closing the question, or leaving it unanswered, loses nothing
    const what = oneADay ? 'day' : 'backtest';
    const { body, close } = openDialog({ title: `This ${what} was deleted`, onclose: () => resolve(isKept) });
    const keep = button('Keep what I wrote', () => close(), { kind: 'solid' });
    body.append(
      el('p', { class: 'ui-text' }, 'It was deleted in another tab or on another device. What you were writing here'
        + ` was not saved yet. Keep it, and the ${what} is made again with those words.${hasImages ? ' Its images cannot be brought back.' : ''}`),
      el('div', { class: 'ui-actions' }, keep, button('Let it go', () => { isKept = false; close(); }, { kind: 'quiet' })));
    keep.focus();
  });
}

/**
 * number: a backtest's; null in the Journal. blocks: what is on the page, see page.js. back() leaves the
 * day, and backTo says where to.
 * onMove(journal) after the journal was given another day, onRemoved() after it was deleted here,
 * onLost() if it was deleted somewhere else, onKept(journal) if it was then made again with what had been
 * written here.
 */
export function createDay({ book, journal: first, number = null, blocks, back, backTo = book.words.all, onMove, onRemoved, onLost, onKept }) {
  const { journals, trades, images, subscribe, words, oneADay } = book;
  const { id } = first;
  let journal = first; // as last read from the store
  let gone = false;
  let deleting = false; // or deleted elsewhere: nothing may be stored in it, or said about it
  const drafts = draftsOf(`day:${id}`); // what was typed here and cannot be stored
  let state = 'saved';
  let timer = 0;
  let turn = 0;

  // ---------- Saving ----------

  const saveText = el('span');
  const again = button('Try again', () => autosave.flush(), { kind: 'quiet', hidden: true });
  const saveState = el('div', { class: 'journal-save' }, saveText, again);
  let fade = 0;

  function onState(next, error) {
    state = next;
    if (gone) {
      // The page has gone, so its own line can no longer say it.
      if (next === 'error' && !deleting) notify(`The last change was not saved. ${error.message}`, { error: true });
      return;
    }
    clearTimeout(fade);
    saveState.dataset.state = next;
    again.hidden = next !== 'error';
    if (error?.code === 'missing') plan(); // deleted elsewhere
    if (next === 'error') {
      saveText.textContent = `Not saved. ${error.message}`;
      saveText.setAttribute('role', 'alert');
      return;
    }
    saveText.removeAttribute('role'); // "Saved" after every pause would be tiresome to hear
    saveText.textContent = next === 'saved' ? 'Saved' : 'Saving…';
    if (next === 'saved') {
      fade = setTimeout(() => { saveState.dataset.state = 'idle'; }, SHOWN);
      plan();
    }
  }

  const autosave = createAutosave({ save: (patch, seen) => journals.update(id, patch, { seen }), onState, drafts });

  // ---------- Fields ----------

  const held = []; // each: take(journal) puts in what is stored, unless something is being written

  const read = (record, path) => path.split('.').reduce((from, key) => from[key], record);

  function bound(label, control, path, { show = (value) => value, parse, ...options } = {}) {
    const own = autosave.bind(field(label, control, options), path, parse && { parse });
    let known = null; // the stored value the control was last given, or agreed with
    held.push((record) => {
      const next = read(record, path);
      let typed;
      try {
        typed = parse ? parse(control.value) : control.value;
      } catch {
        return; // half a number; left for whoever is writing it
      }
      const written = known !== null && typed !== known.value;
      known = { value: next };
      const text = show(next);
      if (written || control.value === text) return;
      if (typed === next && control === document.activeElement) return; // "1,000" becomes 1000 later
      control.value = text;
    });
    return own;
  }

  // Checked here by the store's own rules, so that one text that is too long never holds up the rest. What
  // was put together from two devices may be longer already, and can still be written on.
  const checked = (key) => (value) => {
    const fits = (text) => clean(JOURNAL, { [key]: text });
    try {
      fits(value);
    } catch (error) {
      try { fits(journal[key]); } catch { return value; }
      throw error;
    }
    return value;
  };

  // Texts and lists that another tab or device may be writing on too.
  const long = (label, path, options) => autosave.bind(field(label, textarea({ ...options })), path,
    { value: first[path], parse: checked(path) });

  function listed(part, key) {
    autosave.list(key, first[key], part.set);
    return part.node;
  }

  const lists = [['Sessions', 'sessions', SESSIONS], ['Instruments', 'instruments', INSTRUMENTS]]
    .map(([label, key, suggestions]) => listed(createListField({
      label, value: first[key], suggestions, onchange: (value) => autosave.set(key, value),
    }), key));
  const picker = createTagPicker({ value: first.tags, onchange: (value) => autosave.set('tags', value) });
  const tagLabel = el('span', { class: 'ui-label', id: `journal-tags-${++made}` }, 'Tags');
  const tagField = el('div', { class: 'ui-field', role: 'group', 'aria-labelledby': tagLabel.id },
    tagLabel, listed(picker, 'tags'));

  // ---------- The page ----------

  const pageError = el('p', { class: 'ui-error', role: 'alert' });
  const pageField = { setError: (message) => { pageError.textContent = message ?? ''; } };
  function writePage(next, pause) {
    try {
      autosave.set('page', checked('page')(next), pause);
    } catch (error) {
      autosave.refuse('page', next, pageField, error.message);
    }
  }
  const unfit = drafts.read('page'); // a page that was too long to be stored
  const page = createPage({ book, journalId: id, value: unfit?.text ?? blocks, onchange: writePage });
  autosave.hold('page', { base: unfit?.base ?? blocks, value: page.value, take: page.keepUp });
  if (unfit) writePage(unfit.text);

  // ---------- The date ----------

  // Not part of the autosave: a day that is taken must not hold up everything else.
  const day = field(words.date, input({ type: 'date', value: first.date ?? '', required: oneADay }));
  let typing = false; // a year typed digit by digit passes through 0002 and 0202
  day.control.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') move();
    else if (event.key !== 'Tab') typing = true;
  });
  day.control.addEventListener('pointerdown', () => { typing = false; });
  day.control.addEventListener('change', () => { if (!typing) move(); });
  day.control.addEventListener('blur', () => { typing = false; move(); });

  async function move() {
    const date = day.control.value || (oneADay ? '' : null);
    if (date === journal.date || gone) return;
    if (date !== null && !isPlausible(date)) {
      day.control.value = journal.date ?? '';
      day.setError(oneADay ? `Choose a day. This journal stays on ${formatDate(journal.date)}.` : 'That is not a day.');
      return;
    }
    day.setError(null);
    try {
      const next = await journals.update(id, { date });
      if (gone) return;
      moved(next);
    } catch (error) {
      if (gone) return;
      day.control.value = journal.date ?? '';
      day.setError(error.code === 'duplicate'
        ? `${formatDate(date)} already has a journal. This one stays on ${formatDate(journal.date)}.`
        : error.message);
    }
  }

  function moved(next) {
    const before = journal.date;
    journal = next;
    if (next.date === before) return;
    heading.set(next.date);
    if (!typing) day.control.value = next.date ?? '';
    onMove(next);
  }

  // ---------- The result ----------

  const heading = dateHeading(number);
  const status = el('span', { class: 'journal-result-status' });
  const figure = el('span', { class: 'journal-result-pnl' });
  const tally = el('span', { class: 'journal-result-trades' });
  const result = el('p', { class: 'journal-result' }, status, figure, tally);

  const byHand = bound(words.pnl, input({ placeholder: 'Not recorded' }), 'pnlCents', {
    parse: parseMoney, show: editMoney, hint: 'After commissions. Leave empty if unrecorded. $0 means a recorded break-even day.',
  });
  const sum = el('output', { class: 'journal-sum' });
  const from = el('span', { class: 'ui-hint' });
  const kept = el('span', { class: 'ui-hint' });
  const sumLabel = el('span', { class: 'ui-label', id: `journal-sum-${made}` }, words.pnl);
  sum.setAttribute('aria-labelledby', sumLabel.id);
  const added = el('div', { class: 'ui-field' }, sumLabel, sum, from, kept);
  const until = el('p', { class: 'ui-hint', hidden: true }); // how long the figure typed for the day counts
  byHand.control.addEventListener('blur', plan); // the field was kept in place while it was being written in

  function showResult(deals) {
    const now = dayResult(journal, deals);
    const money = formatMoney(now.pnlCents, { sign: true });
    result.dataset.status = now.status;
    status.textContent = STATUS[now.status];
    figure.textContent = money || 'Not recorded';
    figure.classList.toggle('is-missing', !money);
    tally.textContent = [count(now.tradeCount, 'trade'), withoutPnl(now)].filter(Boolean).join(', ');

    const summed = now.source === 'trades';
    added.hidden = !summed;
    byHand.node.hidden = summed && document.activeElement !== byHand.control // emptied to be typed anew
      && !autosave.isWrong('pnlCents');
    until.hidden = now.source !== 'manual' || !now.tradeCount;
    until.textContent = until.hidden ? '' : `This counts until every trade has a P&L. Then the trades’ sum does. Now: ${withoutPnl(now)}.`;
    if (!summed) return;
    const counted = now.tradeCount - now.unrecorded;
    sum.textContent = money || 'Not recorded';
    from.textContent = `Added up from ${count(counted, 'trade')}${now.unrecorded ? `; ${withoutPnl(now)}` : ''}.`;
    const other = journal.pnlCents !== null && journal.pnlCents !== now.pnlCents;
    kept.hidden = !other;
    kept.textContent = other
      ? `You entered ${formatMoney(journal.pnlCents, { sign: true })} by hand. It is kept, but the trades count.` : '';
  }

  // ---------- Keeping up with the store ----------

  async function refresh() {
    clearTimeout(timer);
    timer = 0;
    const mine = ++turn;
    const { edition } = autosave;
    let next;
    let list;
    try {
      [next, list] = await Promise.all([journals.get(id), trades.list(id)]);
    } catch (error) {
      if (mine === turn && !gone) notify(error.message, { error: true });
      return;
    }
    if (mine !== turn || gone || deleting) return;
    if (!next) {
      lost();
      return;
    }
    deals.settled();
    moved(next);
    showResult(list);
    if (!autosave.take(next, edition)) {
      plan();
      return;
    }
    // While something is still on its way to the store, the page is newer than what was read.
    if (state === 'saved') for (const take of held) take(next);
  }

  /** Deleted in another tab or on another device. Only what was not stored yet is still here. */
  async function lost(written = deals.unsaved()) {
    deleting = true;
    const patch = autosave.unsaved;
    if (!Object.keys(patch).length && !written.length && !drafts.any) {
      onLost();
      return;
    }
    const own = patch.page ?? drafts.read('page')?.text ?? [];
    if (!await askToKeep({ oneADay, hasImages: own.some(({ image }) => image) })) {
      drafts.clear();
      if (!gone) onLost();
      return;
    }
    try {
      const next = await makeAgain(patch, written);
      notify(`The ${oneADay ? 'day' : 'backtest'} is here again, with what you wrote.`);
      if (!gone) onKept(next);
    } catch (error) {
      notify(`Not saved. ${error.message}`, { error: true });
      if (!gone) lost(written); // asked again, with what is left to do
    }
  }

  let remade = null; // kept in case its trades fail, so that it is not made twice
  async function makeAgain(patch, written) {
    const fields = { ...patch };
    if (patch.page) fields.page = toBlocks(toLines(patch.page).filter((line) => !line.image));
    remade ??= await journals.create({ date: journal.date, ...fields }).catch(async (error) => {
      if (error.code !== 'duplicate') throw error;
      // Somebody has begun the day anew meanwhile: what is there stays, and this is added to it.
      const there = await journals.get(error.id);
      const both = mergeJournals(there, { ...there, ...fields });
      return journals.update(there.id, Object.fromEntries(['page', ...Object.keys(fields)].map((key) => [key, both[key]])));
    });
    while (written.length) {
      const trade = await trades.create(remade.id, written[0].fields);
      draftsOf(`trade:${trade.id}`).replace(written.shift().drafts);
    }
    drafts.moveTo(`day:${remade.id}`);
    return remade;
  }

  function plan() {
    timer ||= setTimeout(refresh, PAUSE);
  }
  const stop = subscribe(({ store, id: which, journalId }) => {
    if ((store === 'journals' && (which === id || which === null))
      || (store === 'trades' && (journalId === id || which === null))) plan();
    if (store === 'images' && (journalId === id || !journalId)) page.arrived().catch(() => {}); // tried again with the next
  });

  // ---------- Leaving and deleting ----------

  // A page that is closed or reloaded has no time left to store anything, so the browser asks
  // first. Only while something is on its way, which is hardly ever.
  const unload = (event) => {
    if (state === 'saved' && !autosave.pending && !deals.pending()) return;
    event.preventDefault();
    flush();
  };
  addEventListener('beforeunload', unload);

  async function flush() {
    // What is typed goes first, so that a large image still being added does not hold it up.
    await Promise.all([autosave.flush(), deals.flush(), page.idle()]);
    const stored = await Promise.all([autosave.flush(), deals.flush()]);
    return stored.every((each) => each !== false);
  }

  /** Images that have been off the page for a long time are deleted, see page.js. */
  async function tidy() {
    if (isVisitor()) return; // who only looked, and may delete nothing
    const now = await journals.get(id);
    if (now?.page) await page.tidy(now.page);
  }

  const isKept = () => autosave.invalid || deals.invalid; // typed, not stored, and there again next time

  async function leave() {
    await move();
    // What is only marked as wrong is not lost by leaving: see drafts.js.
    if (await flush() || !(autosave.stuck || deals.stuck) || await confirm({
      title: 'Leave without saving?',
      text: 'Something on this page could not be saved. It is marked where it stands, and is lost if you leave now.',
      action: 'Leave',
    })) back();
  }

  async function remove() {
    try {
      const [listed, all, stored] = await Promise.all([trades.list(id), images.list({ journalId: id }), journals.get(id)]);
      // Not those that were taken off the page and are only kept for a while.
      const pictures = all.filter((image) => image.tradeId !== null || !stored?.page
        || stored.page.some((part) => part.image === image.id));
      const parts = [listed.length && count(listed.length, 'trade'), pictures.length && count(pictures.length, 'screenshot')]
        .filter(Boolean);
      const sure = await confirm({
        title: words.removeTitle,
        text: `${oneADay ? formatDate(journal.date, 'long') : `Backtest ${number}`}${parts.length ? `, with its ${parts.join(' and ')},` : ''} will be deleted. This cannot be undone.`,
        action: words.removeAction,
      });
      if (!sure || gone) return;
      await flush(); // nothing may be written to it once it is gone
      deleting = true;
      await journals.remove(id);
      drafts.clear();
      notify(words.removed);
      onRemoved();
    } catch (error) {
      deleting = false;
      notify(error.message, { error: true });
    }
  }

  // Read only when it is wanted; hardly any day is.
  async function takeAway() {
    await flush();
    try {
      const { openExport } = await import('./export.js');
      if (!gone) openExport({ book, only: id });
    } catch (error) {
      console.error('AEVUM: the export could not be loaded.', error);
      notify('The export could not be opened. Check the connection and try again.', { error: true });
    }
  }

  // ---------- Pasting ----------

  // The page and the trades take in what is pasted on them. This is for everywhere else on the day, above
  // all straight after arriving, when the focus is on nothing in particular.
  function onpaste(event) {
    if (event.defaultPrevented || !event.clipboardData || document.querySelector('dialog[open]')) return;
    if (isVisitor()) { // with the focus on nothing at all, which the gate leaves alone
      import('../../account/door.js').then(({ openDoor }) => openDoor()).catch((error) => notify(error.message, { error: true }));
      return;
    }
    const brought = readData(event.clipboardData);
    if (event.target.closest?.('input, textarea, [contenteditable="true"]')) { // the words are the field's
      if (meansWords(brought)) sayLeftOut(brought);
      else if (brought.files.length) notify('Only words go in this field. Click on the page to paste an image there.', { error: true });
      return;
    }
    event.preventDefault();
    page.take(brought);
  }
  document.addEventListener('paste', onpaste);

  // ---------- Putting it together ----------

  const deals = createTrades({ book, journalId: id });
  const extra = [long('Missed opportunities', 'missed', { rows: 2 }), long('Rule violations', 'violations', { rows: 2 }),
    long('Hypothetical outcome', 'hypothetical', { rows: 2 })];
  const used = first.tags.length || first.sessions.length || first.instruments.length
    || ['missed', 'violations', 'hypothetical'].some((key) => first[key] || drafts.read(key));
  const more = el('details', { class: 'journal-more', open: Boolean(used) },
    el('summary', {}, 'More, if you want it'),
    el('div', { class: 'journal-more-fields' }, day.node, ...lists, tagField),
    el('div', { class: 'journal-apart' },
      el('p', { class: 'journal-apart-text' }, words.apart),
      el('div', { class: 'journal-apart-fields' }, extra.map((each) => each.node))));

  const label = `journal-results-${made}`;
  const node = el('div', { class: 'journal-day' },
    backLink(leave, backTo),
    el('header', { class: 'journal-day-head' }, heading.node, result),
    page.node, pageError,
    el('section', { class: 'journal-section journal-overview', 'aria-labelledby': label },
      el('h2', { class: 'journal-heading', id: label }, words.done),
      el('div', { class: 'journal-overview-facts' }, byHand.node, until, added),
      el('div', { class: 'journal-overview-trades' },
        el('p', { class: 'ui-hint' }, words.addUp), deals.node)),
    more,
    el('div', { class: 'journal-end' }, !oneADay && button('Export this backtest', takeAway), button(words.remove, remove, { kind: 'danger' })),
    saveState);

  heading.set(first.date);
  for (const take of held) take(first);
  showResult([]);
  result.classList.add('is-reading'); // no figure is shown until the trades have been read
  refresh().then(() => result.classList.remove('is-reading'));

  return {
    node,
    get key() { return book.keyOf(journal); },
    focus: () => heading.node.focus({ preventScroll: true }),
    /** Stores what is still waiting; resolves when that is done. */
    destroy() {
      if (isKept() && !deleting) notify('Something you typed could not be saved. It is kept where you typed it.');
      const date = day.control.value; // typed, and left without so much as a Tab
      if (typing && !deleting && date !== journal.date && isPlausible(date)) {
        journals.update(id, { date }).catch((error) => notify(error.message, { error: true }));
      }
      gone = true;
      clearTimeout(timer);
      clearTimeout(fade);
      stop();
      removeEventListener('beforeunload', unload);
      document.removeEventListener('paste', onpaste);
      const stored = flush().catch(() => false).then((all) => {
        if (all && !deleting) tidy().catch((error) => console.error('AEVUM: old images could not be cleared.', error));
        return all;
      });
      autosave.destroy();
      deals.destroy();
      page.destroy();
      picker.destroy();
      return stored;
    },
  };
}
