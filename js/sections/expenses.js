// A plain account of what trading costs and brings in, with its own records. The results of the Journal
// are shown beside it (expenses/performance.js) and never counted in it: a day's result is not a payment.

import { arrival, arrivalWords, onArrival } from '../data/arrival.js';
import { formatDate, isDate, today } from '../data/dates.js';
import { draftsOf } from '../data/drafts.js';
import { DataError } from '../data/errors.js';
import { editMoney, formatMoney, parseMoney } from '../data/money.js';
import { totals } from '../data/results.js';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, subscribe, transactions } from '../data/store.js';
import { button, confirm, confirmLoss, createReader, el, emptyState, field, input, notify, openDialog, setText, textarea, useStyles } from '../app/ui.js';
import { createPerformance } from './expenses/performance.js';
import { count, fold } from './journal/wording.js';

const CATEGORIES = { expense: EXPENSE_CATEGORIES, income: INCOME_CATEGORIES };
const WORDS = { expense: 'Expense', income: 'Income' };
const LONG_AMOUNT = 13; // characters; longer ones get a line of their own on phones

const NO_FILTERS = { kind: 'all', from: '', to: '', words: '' };
// Outside the section, so the choices are still there after a look at another page.
let filters = { ...NO_FILTERS };
let order = 'newest';

const signed = ({ type, amountCents }) => formatMoney(type === 'expense' ? -amountCents : amountCents, { sign: true });

/** Every word must be there, in the description, the category or the notes. */
function says({ description, category, notes }, words) {
  if (!words) return true;
  const text = fold([description, category, notes].join('\n'));
  return fold(words).split(/\s+/).every((word) => text.includes(word));
}

// 'all', 'expense', 'income', or a category under its type: 'Other' is in both.
function matches(record, { kind, from, to, words }) {
  const { type, category, date } = record;
  return (kind === 'all' || kind === type || kind === `${type}:${category}`)
    && (!from || date >= from) && (!to || date <= to) && says(record, words);
}
/** Whether one of the filters is set, the words apart. */
const isNarrowed = ({ kind, from, to }) => kind !== 'all' || Boolean(from || to);

/**
 * The sheet for a new record, or for `record` when it is being edited. like: one that a new record is to
 * repeat. onsaved(record) runs once it is shut. What is typed is kept as a draft until it is saved or let
 * go, and is there again when the same sheet is opened anew.
 */
function openForm({ type, record = null, like = null, onclose, onsaved }) {
  const noun = WORDS[type].toLowerCase();
  const drafts = draftsOf(record ? `payment:${record.id}` : like ? `repeat:${like.id}` : `new:${type}`);
  // Made now, not on Save: however often Save is pressed, it is one payment. A draft keeps it.
  let id = record?.id ?? drafts.read('id') ?? crypto.randomUUID?.();
  const given = record ?? like;
  const start = {
    description: given?.description ?? '',
    amount: editMoney(given?.amountCents),
    date: record?.date ?? today(),
    category: given?.category ?? '',
    notes: given?.notes ?? '',
  };

  const categories = el('select', { name: 'category', required: true },
    !record && el('option', { value: '' }, 'Choose a category'),
    CATEGORIES[type].map((name) => el('option', { value: name }, name)));
  const fields = {
    description: field('Description', input({ name: 'description', maxLength: 200, required: true }), { wide: true }),
    amount: field('Amount in dollars', input({ name: 'amount', inputMode: 'decimal', placeholder: '0.00', required: true })),
    date: field('Date', input({ name: 'date', type: 'date', max: '9999-12-31', required: true })),
    category: field('Category', categories, { wide: true }),
    notes: field('Notes, if any', textarea({ name: 'notes', maxLength: 20000 }), { wide: true }),
  };
  const hint = el('p', { class: 'ui-hint expenses-hint', role: 'status' });
  const setHint = () => {
    hint.textContent = type === 'income' && categories.value === 'Refunds'
      ? 'Record a refund here once, and leave the original expense as it is, so that it is not counted twice.' : '';
  };
  for (const [name, { control, setError }] of Object.entries(fields)) {
    control.value = drafts.read(name) ?? start[name];
    control.addEventListener('input', () => setError(null));
  }
  categories.addEventListener('change', setHint);
  setHint();

  const typed = () => Object.fromEntries(Object.entries(fields).map(([name, { control }]) => [name, control.value]));
  const isTouched = () => fields.date.control.validity.badInput
    || Object.entries(typed()).some(([name, value]) => value !== start[name]);

  // Only what was typed, so that a date left alone is today's whenever the draft is taken up.
  function keep() {
    const changed = Object.entries(typed()).filter(([name, value]) => value !== start[name]);
    drafts.replace(changed.length ? { ...Object.fromEntries(changed), ...(id && !record && { id }) } : {});
  }

  const begun = el('p', { class: 'ui-hint expenses-begun', hidden: !drafts.any }, 'This is what you had begun.',
    button('Start afresh', () => {
      drafts.clear();
      id = record?.id ?? crypto.randomUUID?.();
      for (const [name, { control, setError }] of Object.entries(fields)) {
        control.value = start[name];
        setError(null);
      }
      setHint();
      begun.hidden = true;
      fields.description.control.focus();
    }, { kind: 'quiet' }));

  // The record as typed, or null once every wrong field says what is wrong with it.
  function read() {
    const { description, amount, date, category, notes } = typed();
    const wrong = {};
    let amountCents = null;
    if (!description.trim()) wrong.description = 'Say what it was for.';
    try {
      amountCents = parseMoney(amount);
      if (amountCents === null) wrong.amount = 'Enter an amount.';
      else if (amountCents <= 0) wrong.amount = 'Enter an amount above zero, without a minus.';
    } catch (error) {
      // The shared message gives a loss as its example, which would be refused here.
      wrong.amount = /large/.test(error.message) ? error.message : 'Enter an amount like 150 or 1,250.50.';
    }
    if (!isDate(date)) wrong.date = 'Enter a whole date.';
    if (!category) wrong.category = 'Choose a category.';
    for (const [name, { setError }] of Object.entries(fields)) setError(wrong[name]);
    const first = Object.keys(fields).find((name) => wrong[name]);
    if (first) {
      fields[first].control.focus();
      return null;
    }
    return { description: description.trim(), amountCents, date, category, notes: notes.trim() };
  }

  let saving = false;
  async function save(event) {
    event.preventDefault();
    if (saving) return;
    const values = read();
    if (!values) return;
    saving = true;
    let saved = record;
    try {
      if (record) {
        // Only what was changed, so that a change made meanwhile in another tab stays.
        const patch = Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== record[name]));
        if (Object.keys(patch).length) saved = await transactions.update(id, patch);
      } else {
        saved = await transactions.create({ id, type, ...values });
      }
      drafts.clear();
      close();
      notify(record ? 'The change is saved.' : `The ${noun} is saved.`);
      onsaved(saved);
    } catch (error) {
      saving = false;
      const known = error instanceof DataError && fields[error.field === 'amountCents' ? 'amount' : error.field];
      if (known) {
        known.setError(error.message);
        known.control.focus();
      } else {
        console.error('AEVUM: a transaction could not be saved.', error);
        notify(`Not saved. ${error.message}`, { error: true });
      }
    }
  }

  const { body, close, ask } = openDialog({
    title: `${record ? 'Edit' : 'Add'} ${noun}`,
    onclose: () => {
      if (drafts.any) notify('What you typed is kept for when you open this again.'); // left with Back, say
      onclose();
    },
    beforeClose: async () => {
      if (isTouched() && !await confirmLoss()) return false;
      drafts.clear();
      return true;
    },
  });
  body.append(el('form', { class: 'expenses-form', noValidate: true, onsubmit: save, oninput: keep },
    begun, fields.description.node, fields.amount.node, fields.date.node, fields.category.node, hint, fields.notes.node,
    el('div', { class: 'ui-actions expenses-form-actions' },
      el('button', { type: 'submit', class: 'ui-button is-solid' }, record ? 'Save changes' : `Save ${noun}`),
      // As the cross does, it asks before anything typed is lost.
      button('Cancel', ask, { kind: 'quiet' }))));
  fields.description.control.focus();
  return close;
}

/** One line of the ledger. It keeps its elements when the record changes, and the focus with them. */
function createRow(id) {
  const part = (name, tag = 'span') => el(tag, { class: `expenses-row-${name}` });
  const parts = {
    description: part('description', 'p'),
    date: part('date', 'time'),
    category: part('category'),
    type: part('type'),
    amount: part('amount', 'p'),
    notes: part('notes', 'p'),
  };
  const edit = button('Edit', null, { kind: 'quiet', dataset: { action: 'edit' } });
  const again = button('Repeat', null, { kind: 'quiet', dataset: { action: 'repeat' } });
  const remove = button('Delete', null, { kind: 'quiet', dataset: { action: 'delete' } });
  const node = el('li', { class: 'expenses-row', dataset: { id } },
    parts.description,
    el('p', { class: 'expenses-row-meta' }, parts.date, ' ', parts.type, ' ', parts.category),
    parts.amount,
    parts.notes,
    el('div', { class: 'expenses-row-actions' }, edit, again, remove));
  let shown = null;
  return {
    node,
    fill(record) {
      if (shown && JSON.stringify(shown) === JSON.stringify(record)) return;
      shown = record;
      const amount = signed(record);
      parts.description.textContent = record.description;
      parts.date.textContent = formatDate(record.date);
      parts.date.dateTime = record.date;
      parts.category.textContent = record.category;
      parts.type.textContent = WORDS[record.type];
      parts.amount.textContent = amount;
      parts.notes.textContent = record.notes;
      parts.notes.hidden = !record.notes;
      node.dataset.type = record.type;
      node.classList.toggle('is-long', amount.length > LONG_AMOUNT);
      const name = `${record.description}, ${amount}, ${formatDate(record.date)}`;
      edit.setAttribute('aria-label', `Edit ${name}`);
      again.setAttribute('aria-label', `Repeat ${name}`);
      remove.setAttribute('aria-label', `Delete ${name}`);
    },
  };
}

/** Spent, earned and net, as a list of names and figures. */
function createTotals(className, names) {
  const figures = names.map(() => el('dd'));
  const node = el('dl', { class: className },
    names.map((name, i) => el('div', {}, el('dt', {}, name), figures[i])));
  return {
    node,
    /** isKnown: false while some of them are not here yet. */
    fill(records, isKnown = true) {
      const { spentCents, earnedCents, netCents } = totals(records);
      const texts = [spentCents, earnedCents, netCents].map((cents) => (isKnown ? formatMoney(cents) : '–'));
      figures.forEach((figure, i) => { figure.textContent = texts[i]; });
      // One size for all three: the longest decides it.
      node.style.setProperty('--longest', Math.max(...texts.map((text) => text.length)));
    },
  };
}

export function createSection({ body }) {
  let all = null; // newest first, as the store gives them
  let standing = null; // whether they are all here: see arrival()
  let gone = false;
  let closeForm = null;
  let arrived = null; // just saved, and not yet seen in the list
  const rows = new Map();

  // ---------- The parts ----------

  /** more: { record } or { like }, see openForm(). */
  const open = (type, more = {}) => {
    hidden.hidden = true;
    closeForm = openForm({
      type,
      ...more,
      onclose: () => { closeForm = null; },
      onsaved: (saved) => {
        if (gone) return;
        if (matches(saved, filters)) arrived = saved;
        else tellHidden(saved, more);
        if (document.activeElement === document.body) heading.focus({ preventScroll: true });
        refresh();
      },
    });
  };

  // Saved, and nowhere to be seen: said where the form was opened from, until it is no longer so.
  const hiddenText = el('span');
  const hidden = el('p', { class: 'ui-text expenses-hidden', hidden: true }, hiddenText,
    button('Show', () => {
      const { id } = hidden.dataset;
      showAll();
      goTo(id);
    }, { kind: 'quiet', 'aria-label': 'Show it, and clear the search and the filters' }));
  function goTo(id) {
    const line = rows.get(id)?.node;
    line?.scrollIntoView({ block: 'center' });
    line?.querySelector('[data-action="edit"]').focus({ preventScroll: true });
  }
  function tellHidden(saved, { record, like }) {
    const { id, type, description } = saved;
    const what = says(saved, filters.words) ? 'filter' : 'search';
    hidden.dataset.id = id;
    hiddenText.textContent = `“${description}” is saved, but the ${what} hides it.`;
    hidden.hidden = false;
    if (record || like) filterBar.after(hidden);
    else head.after(hidden);
    notify(`The ${WORDS[type].toLowerCase()} is saved, but the ${what} hides it.`);
  }

  const summary = createTotals('expenses-totals', ['Total spent', 'Total earned', 'Net balance']);
  const filtered = createTotals('expenses-filtered-totals', ['Filtered spent', 'Filtered earned', 'Filtered net']);
  const tally = el('p', { class: 'expenses-count', role: 'status' });
  const heading = el('h2', { class: 'expenses-heading', tabIndex: -1 }, 'History');
  const ledger = el('ul', { class: 'expenses-ledger', onclick: press });
  const state = el('div', { class: 'expenses-state' });

  const option = (value, label) => el('option', { value }, label);
  const kind = field('Category', el('select', { onchange: filter },
    option('all', 'All'), option('expense', 'All expenses'), option('income', 'All income'),
    Object.entries(CATEGORIES).map(([type, names]) => el('optgroup', { label: type === 'expense' ? 'Expenses' : 'Income' },
      names.map((name) => option(`${type}:${name}`, name === 'Other' ? `Other ${type === 'expense' ? 'expenses' : 'income'}` : name))))));
  const day = () => input({ type: 'date', max: '9999-12-31', onchange: filter, onblur: checkDates });
  const from = field('From', day());
  const to = field('To', day());
  const sort = field('Order', el('select', { onchange: filter },
    option('newest', 'Newest first'), option('oldest', 'Oldest first')));
  const clear = button('Clear filters', clearFilters, { kind: 'quiet', class: 'ui-button is-quiet expenses-clear' });
  const filterBar = el('div', { class: 'expenses-filters', id: 'expenses-filters', role: 'group', 'aria-label': 'Filter and order' },
    kind.node, from.node, to.node, sort.node, clear);
  const words = input({
    type: 'search', class: 'expenses-search-words', placeholder: 'Find an entry', 'aria-label': 'Find an entry',
    enterKeyHint: 'search', spellcheck: false, 'data-browse': true, oninput: filter, onkeydown: leaveWords,
  });
  const clearWords = button('Clear', forgetWords, { kind: 'quiet', 'aria-label': 'Clear the search', 'data-browse': true });
  const search = el('div', { class: 'expenses-search', role: 'search', 'aria-label': 'Find an entry' }, words, clearWords);
  // Phones only: there the filters would push the ledger off the screen.
  const toggle = button('Filter', () => unfold(toggle.getAttribute('aria-expanded') !== 'true'), {
    kind: 'quiet', class: 'ui-button is-quiet expenses-toggle', 'aria-controls': 'expenses-filters', 'data-browse': true,
  });

  const trading = createPerformance();
  const tradingHeading = trading.node.querySelector('h2');
  tradingHeading.tabIndex = -1;
  // The history can be long, and what follows it would be far away.
  const jump = button('See Trading performance', () => {
    trading.node.scrollIntoView({ block: 'start' });
    tradingHeading.focus({ preventScroll: true });
  }, { kind: 'quiet', 'data-browse': true });
  const account = el('div', { class: 'expenses-account', hidden: true },
    el('section', { 'aria-label': 'Totals' }, summary.node),
    el('div', { class: 'expenses-aside' }, el('p', {}, 'Journal results are not counted in the totals or the history.'), jump),
    el('section', { class: 'expenses-history', 'aria-label': 'History' },
      el('div', { class: 'expenses-history-head' }, heading, tally, toggle, search),
      filterBar, filtered.node, ledger, state),
    trading.node);
  const problem = el('div');
  const coming = el('p', { class: 'ui-text expenses-coming', role: 'status', hidden: true });
  const head = el('header', { class: 'expenses-head' },
    el('h1', { class: 'expenses-title' }, 'EXPENSES'),
    el('div', { class: 'ui-actions' },
      button('ADD EXPENSE', () => open('expense'), { kind: 'solid' }),
      button('ADD INCOME', () => open('income'))));
  const root = el('div', { class: 'expenses' },
    head, problem, coming, account);

  // ---------- Filters ----------

  function unfold(on) {
    toggle.setAttribute('aria-expanded', String(on));
    filterBar.classList.toggle('is-open', on);
  }

  function showFilters() {
    kind.control.value = filters.kind;
    from.control.value = filters.from;
    to.control.value = filters.to;
    sort.control.value = order;
    words.value = filters.words;
  }

  // A year still being typed passes through 0002 and 0020; no date is taken from that.
  const settled = ({ control }) => (control.value >= '1000' && isDate(control.value) ? control.value : '');

  function checkDates() {
    for (const one of [from, to]) {
      const unfinished = one.control.validity.badInput || (one.control.value && !settled(one));
      one.setError(unfinished ? 'Enter a whole date, or clear it.' : null);
    }
    const [first, last] = [settled(from), settled(to)];
    const reversed = Boolean(first && last && first > last);
    if (reversed) to.setError('This is before the first date, so no dates are applied.');
    return reversed ? ['', ''] : [first, last];
  }

  function filter() {
    const [first, last] = checkDates();
    filters = { kind: kind.control.value, from: first, to: last, words: words.value.trim() };
    order = sort.control.value;
    hidden.hidden ||= matches(all.find(({ id }) => id === hidden.dataset.id) ?? {}, filters);
    render();
  }

  /** The words stay: they have a button of their own. */
  function clearFilters() {
    filters = { ...NO_FILTERS, words: filters.words };
    showFilters();
    filter();
    heading.focus({ preventScroll: true }); // the button that was pressed is gone
  }

  function showAll() {
    words.value = '';
    filters = { ...NO_FILTERS };
    clearFilters();
  }

  function forgetWords() {
    words.value = '';
    filter();
    words.focus({ preventScroll: true });
  }

  function leaveWords(event) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (words.value) forgetWords();
      else words.blur();
    } else if (event.key === 'Enter' && matchMedia('(pointer: coarse)').matches) words.blur(); // puts the keyboard of a phone away
  }

  // ---------- The ledger ----------

  /** Puts `records` in the list, moving only what is out of place. */
  function arrange(records) {
    const active = document.activeElement;
    const row = ledger.contains(active) ? active.closest('.expenses-row') : null;
    const wanted = new Set(records.map(({ id }) => id));
    let neighbour = null; // who has the focus next, should its row go
    if (row && !wanted.has(row.dataset.id)) {
      for (const way of ['nextElementSibling', 'previousElementSibling']) {
        let other = row[way];
        while (other && !wanted.has(other.dataset.id)) other = other[way];
        neighbour ??= other;
      }
    }
    for (const node of [...ledger.children]) if (!wanted.has(node.dataset.id)) node.remove();
    let place = ledger.firstElementChild;
    for (const record of records) {
      let line = rows.get(record.id);
      if (!line) rows.set(record.id, line = createRow(record.id));
      line.fill(record);
      if (line.node === place) place = place.nextElementSibling;
      else ledger.insertBefore(line.node, place);
    }
    // A moved element loses the focus even though it is still there.
    if (row && document.activeElement !== active) {
      const next = ledger.contains(active) ? active
        : neighbour?.querySelector(`[data-action="${active.dataset.action}"]`);
      (next ?? heading).focus({ preventScroll: !next || next === active });
    }
  }

  function nothingFound() {
    if (!filters.words) return 'Nothing matches these filters.';
    return `Nothing matches “${filters.words}”${isNarrowed(filters) ? ' with these filters' : ''}.`;
  }

  /** A new entry with an older date, or one repeated from far down, would land out of sight. */
  function showArrived() {
    const found = arrived && all.find(({ id, updatedAt }) => id === arrived.id && updatedAt >= arrived.updatedAt);
    if (!found) return;
    arrived = null;
    const box = rows.get(found.id)?.node.getBoundingClientRect();
    if (box?.height && (box.top < 0 || box.bottom > innerHeight)) goTo(found.id);
  }

  function render() {
    if (!all) return;
    const isFiltered = isNarrowed(filters) || Boolean(filters.words);
    const shown = isFiltered ? all.filter((record) => matches(record, filters)) : [...all];
    if (order === 'oldest') shown.reverse();
    const entries = count(all.length, 'entry', 'entries');

    summary.fill(all, !standing);
    setText(coming, standing ? arrivalWords(standing, 'records') : '');
    coming.hidden = !standing;
    jump.hidden = Boolean(standing);
    trading.node.hidden = Boolean(standing); // a curve of some of the days would be another curve
    filtered.fill(shown, !standing);
    filtered.node.hidden = !isFiltered || !shown.length;
    setText(tally, isFiltered ? `${shown.length.toLocaleString('en-US')} of ${entries} shown` : entries + (standing ? ' so far' : ''));
    tally.hidden = !all.length;
    toggle.hidden = !all.length;
    filterBar.hidden = !all.length;
    search.hidden = !all.length;
    clearWords.hidden = !words.value;
    clear.hidden = !isNarrowed(filters) && !from.control.value && !to.control.value;

    // One width for all the amounts, so that they stand under each other.
    ledger.style.setProperty('--amount', `${shown.reduce((most, record) => Math.max(most, signed(record).length), 0)}ch`);
    arrange(shown);
    ledger.hidden = !shown.length;
    if (shown.length) state.replaceChildren();
    else if (all.length) state.replaceChildren(emptyState(nothingFound(), null, button('Show everything', showAll, { 'data-browse': true })));
    else if (standing) state.replaceChildren(); // said above
    else state.replaceChildren(emptyState('Nothing is written here yet.', 'Fees, subscriptions and payouts appear here once you add them.'));
  }

  async function press(event) {
    const action = event.target.closest('[data-action]')?.dataset.action;
    const id = event.target.closest('.expenses-row')?.dataset.id;
    const record = action && all.find((one) => one.id === id);
    if (!record) return;
    if (action === 'edit') {
      open(record.type, { record });
      return;
    }
    if (action === 'repeat') {
      open(record.type, { like: record });
      return;
    }
    const sure = await confirm({
      title: `Delete this ${WORDS[record.type].toLowerCase()}?`,
      text: `“${record.description}”, ${signed(record)}, ${formatDate(record.date)}. This cannot be undone.`,
    });
    if (!sure) return;
    try {
      await transactions.remove(id);
      notify(`The ${WORDS[record.type].toLowerCase()} is deleted.`);
      refresh();
    } catch (error) {
      console.error('AEVUM: a transaction could not be deleted.', error);
      notify(`Not deleted. ${error.message}`, { error: true });
    }
  }

  // ---------- Loading ----------

  const refresh = createReader({
    place: problem,
    what: 'The list',
    isGone: () => gone,
    async read() {
      const now = await arrival(); // first, so that it is never ahead of the list
      return [await transactions.list(), now];
    },
    take(found) {
      [all, standing] = found;
      const known = new Set(all.map(({ id }) => id));
      for (const id of rows.keys()) if (!known.has(id)) rows.delete(id);
      problem.replaceChildren();
      account.hidden = false;
      render();
      showArrived();
    },
  });

  showFilters();
  unfold(isNarrowed(filters));
  root.style.visibility = 'hidden'; // rather than a moment of bare text
  Promise.all(['expenses', 'performance'].map(useStyles)).then(() => { root.style.visibility = ''; });
  body.append(root);
  const unsubscribe = subscribe(({ store }) => store === 'transactions' && refresh());
  const stopArrival = onArrival(refresh);
  refresh();

  return {
    destroy() {
      gone = true;
      unsubscribe();
      stopArrival();
      trading.destroy();
      closeForm?.();
      rows.clear();
    },
  };
}
