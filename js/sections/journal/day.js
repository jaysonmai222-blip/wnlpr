// One day in full: a page to write on while trading, and under it the result, for when the day is
// done. Everything is optional and stores itself; nothing here has a Save button.

import { formatDate } from '../../data/dates.js';
import { editMoney, formatMoney, parseMoney } from '../../data/money.js';
import { dayResult } from '../../data/results.js';
import { images, journals, subscribe, trades } from '../../data/store.js';
import { isVisitor } from '../../data/whose.js';
import { ARROW, drawing } from '../../marks.js';
import { button, confirm, el, field, input, notify, textarea } from '../../ui.js';
import { createAutosave } from './autosave.js';
import { createListField } from './listfield.js';
import { createPage } from './page.js';
import { createTagPicker } from './tags.js';
import { createTrades } from './trades.js';
import { STATUS, count, dateParts, isPlausible, withoutPnl } from './wording.js';

const SESSIONS = ['Asia', 'London', 'New York AM', 'New York PM'];
const INSTRUMENTS = ['NQ', 'MNQ', 'ES', 'MES', 'YM', 'GC', 'CL', 'EURUSD'];

const SHOWN = 1800; // ms that "Saved" stays before it fades
const PAUSE = 60; // ms; one change often comes as several

let made = 0;

function backLink(back) {
  return el('button', { type: 'button', class: 'journal-back', 'data-browse': true, onclick: back },
    drawing('journal-arrow', 'path', { d: ARROW }, '0 0 48 14'), 'All journals');
}

// The day as it stands on the cards, only larger. Said in one piece to a screen reader.
function dateHeading() {
  const [spoken, day, weekday, month] = ['spoken', 'day', 'weekday', 'month']
    .map((name) => el('span', { class: `journal-date-${name}` }));
  const drawn = el('span', { class: 'journal-date', 'aria-hidden': 'true' }, day,
    el('span', { class: 'journal-date-words' }, weekday, month));
  return {
    node: el('h1', { class: 'journal-day-title', tabIndex: -1 }, spoken, drawn),
    set(date) {
      const parts = dateParts(date);
      spoken.textContent = formatDate(date, 'long');
      day.textContent = parts.day;
      weekday.textContent = parts.weekday;
      month.textContent = `${parts.month} ${parts.year}`;
    },
  };
}

/** Shown at the address of a day that has no journal; the Calendar sends people here. */
export function createOffer({ date, back, onCreated }) {
  const heading = dateHeading();
  heading.set(date);
  const begin = button('Create journal', async () => {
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
  return {
    node: el('div', { class: 'journal-day' }, backLink(back), el('header', { class: 'journal-day-head' }, heading.node),
      el('div', { class: 'journal-offer' }, el('p', { class: 'ui-text' }, 'This day has no journal yet.'), begin)),
    date,
    focus: () => heading.node.focus({ preventScroll: true }),
    destroy() {},
  };
}

/**
 * blocks: what is on the page, see page.js.
 * onMove(date) after the journal was given another day, onRemoved() after it was deleted here,
 * onLost() if it was deleted somewhere else.
 */
export function createDay({ journal: first, blocks, back, onMove, onRemoved, onLost }) {
  const { id } = first;
  let journal = first; // as last read from the store
  let gone = false;
  let deleting = false;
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

  let seen = first.page; // the stored page that the sheet has taken in
  const autosave = createAutosave({
    async save(patch) {
      await journals.update(id, patch, { seen });
      if (patch.page) seen = patch.page; // more may have been stored: the sheet has not shown it yet
    },
    onState,
  });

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

  const long = (label, path, options) => bound(label, textarea({ ...options }), path);

  function listed(part, key) {
    let known = JSON.stringify(first[key]);
    held.push((record) => {
      const next = JSON.stringify(record[key]);
      if (next !== known) part.set(record[key]);
      known = next;
    });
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

  const page = createPage({
    journalId: id,
    value: blocks,
    onchange: (next, pause) => autosave.set('page', next, pause),
  });
  held.push(async (record) => {
    if (record.page && await page.set(record.page)) seen = record.page;
  });

  // ---------- The date ----------

  // Not part of the autosave: a day that is taken must not hold up everything else.
  const day = field('Date', input({ type: 'date', value: first.date, required: true }));
  let typing = false; // a year typed digit by digit passes through 0002 and 0202
  day.control.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') move();
    else if (event.key !== 'Tab') typing = true;
  });
  day.control.addEventListener('pointerdown', () => { typing = false; });
  day.control.addEventListener('change', () => { if (!typing) move(); });
  day.control.addEventListener('blur', () => { typing = false; move(); });

  async function move() {
    const date = day.control.value;
    if (date === journal.date || gone) return;
    if (!isPlausible(date)) {
      day.control.value = journal.date;
      day.setError(`Choose a day. This journal stays on ${formatDate(journal.date)}.`);
      return;
    }
    day.setError(null);
    try {
      const next = await journals.update(id, { date });
      if (gone) return;
      moved(next);
    } catch (error) {
      if (gone) return;
      day.control.value = journal.date;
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
    if (!typing) day.control.value = next.date;
    onMove(next.date);
  }

  // ---------- The result ----------

  const heading = dateHeading();
  const status = el('span', { class: 'journal-result-status' });
  const figure = el('span', { class: 'journal-result-pnl' });
  const number = el('span', { class: 'journal-result-trades' });
  const result = el('p', { class: 'journal-result' }, status, figure, number);

  const byHand = bound('Realized P&L', input({ placeholder: 'Not recorded' }), 'pnlCents', {
    parse: parseMoney, show: editMoney, hint: 'Leave empty if unrecorded. $0 means a recorded break-even day.',
  });
  const sum = el('output', { class: 'journal-sum' });
  const from = el('span', { class: 'ui-hint' });
  const kept = el('span', { class: 'ui-hint' });
  const sumLabel = el('span', { class: 'ui-label', id: `journal-sum-${made}` }, 'Realized P&L');
  sum.setAttribute('aria-labelledby', sumLabel.id);
  const added = el('div', { class: 'ui-field' }, sumLabel, sum, from, kept);

  function showResult(deals) {
    const now = dayResult(journal, deals);
    const money = formatMoney(now.pnlCents, { sign: true });
    result.dataset.status = now.status;
    status.textContent = STATUS[now.status];
    figure.textContent = money || 'Not recorded';
    figure.classList.toggle('is-missing', !money);
    number.textContent = [count(now.tradeCount, 'trade'), withoutPnl(now)].filter(Boolean).join(', ');

    const summed = now.source === 'trades';
    added.hidden = !summed;
    byHand.node.hidden = summed;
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
    let next;
    let deals;
    try {
      [next, deals] = await Promise.all([journals.get(id), trades.list(id)]);
    } catch (error) {
      if (mine === turn && !gone) notify(error.message, { error: true });
      return;
    }
    if (mine !== turn || gone || deleting) return;
    if (!next) {
      onLost();
      return;
    }
    moved(next);
    showResult(deals);
    // While something is still on its way to the store, the page is newer than what was read.
    if (state === 'saved') for (const take of held) take(next);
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

  /** Images taken off the page are kept until now, so that they could be put back. */
  async function tidy() {
    if (isVisitor()) return; // who only looked, and may delete nothing
    const now = await journals.get(id);
    if (now?.page) await page.tidy(now.page);
  }

  async function leave() {
    await move();
    if (await flush() || await confirm({
      title: 'Leave without saving?',
      text: 'Something on this page could not be saved. It is marked where it stands, and is lost if you leave now.',
      action: 'Leave',
    })) back();
  }

  async function remove() {
    try {
      const [listed, pictures] = await Promise.all([trades.list(id), images.list({ journalId: id })]);
      const parts = [listed.length && count(listed.length, 'trade'), pictures.length && count(pictures.length, 'screenshot')]
        .filter(Boolean);
      const sure = await confirm({
        title: 'Delete this journal?',
        text: `${formatDate(journal.date, 'long')}${parts.length ? `, with its ${parts.join(' and ')},` : ''} will be deleted. This cannot be undone.`,
        action: 'Delete journal',
      });
      if (!sure || gone) return;
      await flush(); // nothing may be written to it once it is gone
      deleting = true;
      await journals.remove(id);
      notify('Journal deleted.');
      onRemoved();
    } catch (error) {
      deleting = false;
      notify(error.message, { error: true });
    }
  }

  // ---------- Putting it together ----------

  const deals = createTrades({ journalId: id });
  const extra = [long('Missed opportunities', 'missed', { rows: 2 }), long('Rule violations', 'violations', { rows: 2 }),
    long('Hypothetical outcome', 'hypothetical', { rows: 2 })];
  const used = first.tags.length || first.sessions.length || first.instruments.length
    || first.missed || first.violations || first.hypothetical;
  const more = el('details', { class: 'journal-more', open: Boolean(used) },
    el('summary', {}, 'More, if you want it'),
    el('div', { class: 'journal-more-fields' }, day.node, ...lists, tagField),
    el('div', { class: 'journal-apart' },
      el('p', { class: 'journal-apart-text' }, 'What is written here never changes a realized P&L.'),
      el('div', { class: 'journal-apart-fields' }, extra.map((each) => each.node))));

  const label = `journal-results-${made}`;
  const node = el('div', { class: 'journal-day' },
    backLink(leave),
    el('header', { class: 'journal-day-head' }, heading.node, result),
    page.node,
    el('section', { class: 'journal-section journal-overview', 'aria-labelledby': label },
      el('h2', { class: 'journal-heading', id: label }, 'Done for the day?'),
      el('div', { class: 'journal-overview-facts' }, byHand.node, added),
      el('div', { class: 'journal-overview-trades' },
        el('p', { class: 'ui-hint' }, 'Or add your trades, and they add up to the day’s result.'), deals.node)),
    more,
    el('div', { class: 'journal-end' }, button('Delete this journal', remove, { kind: 'danger' })),
    saveState);

  heading.set(first.date);
  for (const take of held) take(first);
  showResult([]);
  result.classList.add('is-reading'); // no figure is shown until the trades have been read
  refresh().then(() => result.classList.remove('is-reading'));

  return {
    node,
    get date() { return journal.date; },
    focus: () => heading.node.focus({ preventScroll: true }),
    /** Stores what is still waiting; resolves when that is done. */
    destroy() {
      if (autosave.invalid && !deleting) notify('The P&L was not saved, because it is not an amount.', { error: true });
      const date = day.control.value; // typed, and left without so much as a Tab
      if (typing && !deleting && date !== journal.date && isPlausible(date)) {
        journals.update(id, { date }).catch((error) => notify(error.message, { error: true }));
      }
      gone = true;
      clearTimeout(timer);
      clearTimeout(fade);
      stop();
      removeEventListener('beforeunload', unload);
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
