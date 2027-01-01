// The month at a glance. Everything here is worked out from the journals; the calendar keeps
// nothing of its own, so it can never disagree with them.

import { arrival, arrivalWords, onArrival } from '../data/arrival.js';
import { journalBook, journals } from '../data/store.js';
import { WEEKDAYS, addDays, addMonths, formatDate, isMonth, monthGrid, onNewDay, today } from '../data/dates.js';
import { formatMoney, shortMoney } from '../data/money.js';
import { summarise } from '../data/results.js';
import { ARROW, drawing } from '../app/marks.js';
import { isPlausible } from './journal/wording.js';
import { button, createReader, el, emptyState, field, input, notify, openDialog, setText, useStyles } from '../app/ui.js';

const PATIENCE = 300; // ms before "Loading" is worth showing
const TYPING = 350; // ms: a date typed by hand is wrong until its last digit
const NOT_RECORDED = 'journal, P&L not recorded';

// Once round the number with a loaded brush, running dry as it passes its own beginning.
const RING = 'M29.1 5.5C27.5 5 22.7 2.5 19.4 2.4C16.1 2.4 12.1 3.5 9.4 5.3C6.8 7 4.7 10.1 3.5 12.9C2.2'
  + ' 15.7 1.7 19 2 21.9C2.3 24.9 3.3 28.4 5.3 30.7C7.2 33 10.7 34.9 13.7 35.7C16.7 36.5 20.4'
  + ' 36.2 23.4 35.5C26.4 34.8 29.5 33.4 31.8 31.6C34 29.7 36.3 27 37.1 24.3C37.8 21.7 37.3 18.2'
  + ' 36.3 15.7C35.2 13.1 32.9 10.7 30.7 9.2C28.4 7.6 24.1 6.8 22.8 6.3L22.7 6.7C24 7.2 28.1 8.1'
  + ' 30.3 9.7C32.4 11.2 34.4 13.5 35.4 15.9C36.3 18.3 36.7 21.6 36 24C35.2 26.4 33 28.9 30.8'
  + ' 30.6C28.7 32.2 25.9 33.4 23.1 34C20.3 34.5 17 34.9 14.3 34.1C11.6 33.4 8.5 31.6 6.8 29.5C5'
  + ' 27.4 4.2 24.3 4 21.7C3.7 19.1 4.2 16.2 5.3 13.8C6.4 11.3 8.1 8.4 10.4 6.8C12.8 5.2 16.4 4'
  + ' 19.5 3.9C22.5 3.8 27.1 5.9 28.6 6.4Z';

const PERIODS = {
  month: ['This month', (month) => [month, month]],
  quarter: ['Last 3 months', (month) => [addMonths(month, -2), month]],
  year: ['This year', (month) => [`${month.slice(0, 4)}-01`, `${month.slice(0, 4)}-12`]],
  all: ['All time', () => null],
};

// No journal is begun in the years before these, so there is nothing to turn back to.
const isShown = (month) => isMonth(month) && isPlausible(`${month}-01`);

// Outside the section, so that the same stretch of days is still chosen after a look at a day.
let choice = 'year'; // a key of PERIODS, or null for dates chosen by hand
let dates = ['', '']; // those

const ring = () => drawing('calendar-ring', 'path', { d: RING }, '0 0 40 40');
const lastDay = (month) => monthGrid(month).flat().findLast((day) => day.inMonth).date;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const withoutPnl = (n) => (n ? `${plural(n, 'trade')} without P&L` : '');

function percent(rate) {
  return rate == null ? '–' : `${Math.round(rate * 1000) / 10}%`;
}

function decided({ wins, losses }) {
  return wins + losses
    ? `won ${wins} of ${plural(wins + losses, 'decided trade')}, break-even left out`
    : 'no decided trades';
}

/** A figure set like type on the page: its name, itself, and perhaps a small note. */
function figure(name, label) {
  const value = el('dd', { class: 'calendar-value' });
  const note = el('dd', { class: 'calendar-note' });
  const node = el('div', { class: `calendar-figure is-${name}` },
    el('dt', { class: 'calendar-term' }, label), value, note);
  return {
    node,
    set(text, { small = '', tone = '' } = {}) {
      setText(value, text);
      setText(note, small);
      note.hidden = !small;
      value.dataset.tone = tone;
    },
  };
}

function setMoney(target, cents, small) {
  if (cents == null) target.set('Nothing recorded', { small, tone: 'none' });
  else target.set(formatMoney(cents, { sign: true }), { small, tone: cents > 0 ? 'gain' : cents < 0 ? 'loss' : '' });
}

/** The figures of whatever stretch of days they are given. */
function createFigures(names) {
  const all = {
    pnl: figure('pnl', 'Total realized P&L'),
    rate: figure('rate', 'Trade win rate'),
    trades: figure('trades', 'Total trades'),
    winning: figure('winning', 'Winning days'),
    losing: figure('losing', 'Losing days'),
    neutral: figure('neutral', 'Neutral days'),
  };
  return {
    node: el('dl', { class: 'calendar-figures' }, names.map((name) => all[name].node)),
    set(sum) {
      const left = sum.unrecordedDays;
      setMoney(all.pnl, sum.pnlCents, [left && `${plural(left, 'journal')} without P&L left out`,
        withoutPnl(sum.unrecordedTrades)].filter(Boolean).join(', '));
      all.rate.set(percent(sum.winRate), { small: decided(sum) });
      all.trades.set(String(sum.tradeCount));
      all.winning.set(String(sum.winningDays));
      all.losing.set(String(sum.losingDays));
      all.neutral.set(String(sum.neutralDays));
    },
    // For dates that make no sense, and while journals are missing: no figure, rather than a wrong one.
    clear() {
      for (const name of names) all[name].set('–');
    },
  };
}

/** One day of the month. set() changes only what is different, so focus and page stay still. */
function createDay(date, onclick) {
  const number = el('span', { class: 'calendar-number' }, el('span', {}, String(Number(date.slice(8)))));
  const full = el('span', { class: 'calendar-full' });
  const short = el('span', { class: 'calendar-short' });
  const count = el('span', { class: 'calendar-count' });
  const node = el('button', { type: 'button', class: 'calendar-day', tabIndex: -1, dataset: { date }, 'data-browse': true, onclick },
    number, el('span', { class: 'calendar-result' }, full, short), count);
  return {
    node,
    /** isComing: a journal, or the trades of one, may not be here yet. Nothing is said of any result then. */
    set(journal, isToday, isComing) {
      const { pnlCents = null, status = 'none', tradeCount = 0, unrecorded = 0 }
        = (isComing ? journal && { status: 'unrecorded' } : journal?.result) ?? {};
      node.dataset.status = status; // 'none' is a day without a journal
      const amount = formatMoney(pnlCents, { sign: true });
      setText(full, amount);
      setText(short, pnlCents == null ? '' : shortMoney(pnlCents));
      node.classList.toggle('is-long', amount.length > 11);
      count.replaceChildren(...(tradeCount ? [
        el('span', { class: 'calendar-full' }, plural(tradeCount, 'trade')),
        el('span', { class: 'calendar-short' }, `×${tradeCount}`),
        ...(unrecorded ? [el('span', { class: 'calendar-open' })] : []),
      ] : []));
      const said = {
        none: isComing ? 'nothing here yet' : 'no journal',
        unrecorded: isComing ? 'journal, its result is not here yet' : NOT_RECORDED,
        neutral: `break-even, ${amount}`,
        win: `gain, ${amount}`,
        loss: `loss, ${amount}`,
      }[status];
      const label = [formatDate(date, 'long'), said, tradeCount && plural(tradeCount, 'trade'), withoutPnl(unrecorded)];
      node.setAttribute('aria-label', label.filter(Boolean).join(', '));
      if (isToday === node.hasAttribute('aria-current')) return;
      if (isToday) {
        node.setAttribute('aria-current', 'date');
        number.append(ring());
      } else {
        node.removeAttribute('aria-current');
        number.querySelector('.calendar-ring').remove();
      }
    },
  };
}

/** One week beside its days, or below them where there is no room: all seven, those of the next month too. */
function createWeek([{ date: first, inMonth: startsHere }, , , , , , { date: last, inMonth: endsHere }], onclick) {
  const when = el('span', { class: 'calendar-when' });
  const amount = el('span', { class: 'calendar-amount' });
  const count = el('span');
  const left = el('span');
  const node = el('button', { type: 'button', class: 'calendar-sum', 'data-browse': true, onclick: () => onclick(first, last) },
    when, amount, count, left);
  const crosses = !startsHere || !endsHere;
  return {
    node,
    crosses,
    /** sum: null while journals may be missing. A week without a journal is left empty. */
    set(sum, now) {
      const days = sum && sum.winningDays + sum.losingDays + sum.neutralDays + sum.unrecordedDays;
      node.hidden = !days;
      if (!days) return;
      const soFar = now <= last && 'so far';
      const money = sum.pnlCents == null ? '' : formatMoney(sum.pnlCents, { sign: true });
      const counted = [sum.tradeCount && plural(sum.tradeCount, 'trade'), plural(days, 'day')].filter(Boolean).join(', ');
      const open = [sum.unrecordedDays && plural(sum.unrecordedDays, 'journal'), sum.unrecordedTrades && plural(sum.unrecordedTrades, 'trade')]
        .filter(Boolean).join(', ');
      const missing = open && `${open} without P&L`; // shorter than at the month, for the narrow column
      setText(when, [crosses ? `${formatDate(first, 'short')} – ${formatDate(last, 'short')}` : 'Week', soFar].filter(Boolean).join(', '));
      when.classList.toggle('is-plain', !crosses && !soFar);
      setText(amount, money);
      setText(count, counted);
      setText(left, missing);
      node.setAttribute('aria-label', [`Week of ${formatDate(first)} to ${formatDate(last)}`, soFar,
        money || 'no P&L recorded', counted, missing].filter(Boolean).join(', '));
    },
  };
}

function createLegend() {
  const item = (mark, text) => el('li', {}, el('span', { class: `calendar-key is-${mark}` }, mark === 'today' && ring()), text);
  return el('ul', { class: 'calendar-legend', 'aria-label': 'What the marks mean' },
    item('win', '+ above zero'), item('loss', '− below zero'), item('flat', 'Zero, or nothing recorded'),
    item('unrecorded', 'Journal, P&L not recorded'), item('open', 'Trades without P&L'), item('today', 'Today'),
    el('li', { class: 'calendar-short' }, '×2 number of trades'));
}

export function createSection({ body, go, detail }) {
  useStyles('calendar');

  let now = today();
  let month = null; // the one that is shown
  let list = null; // the journals, once they have been read
  let state = null; // whether they are all here: see arrival()
  let byDate = new Map();
  let days = new Map(); // date -> its cell
  let sumsOfWeeks = []; // { first, last, week }, one for each row
  let chosen = null; // the one day of the grid that Tab stops at
  let wanted = null; // a day to focus once its month is there
  let gone = false;

  const monthAsked = () => (isShown(detail) ? detail : now.slice(0, 7));

  // ---------- The month ----------

  const heading = el('h2', { class: 'calendar-month', id: 'calendar-month', 'aria-live': 'polite' });
  const turner = (name, step) => {
    const node = el('button', {
      type: 'button',
      class: `calendar-turn is-${name}`,
      'data-browse': true,
      onclick: () => go('calendar', addMonths(month, step)),
    }, drawing('calendar-arrow', 'path', { d: ARROW }, '0 0 48 14'));
    return {
      node,
      set() {
        const to = addMonths(month, step);
        node.disabled = !isShown(to); // the calendar ends with the year 9999
        node.setAttribute('aria-label', `${name === 'back' ? 'Previous' : 'Next'} month, ${formatDate(to, 'month')}`);
      },
    };
  };
  const back = turner('back', -1);
  const forward = turner('forward', 1);
  const toToday = button('Today', () => {
    wanted = now; // the button goes away, so the focus moves on to the day itself
    go('calendar');
  }, { kind: 'quiet', class: 'ui-button is-quiet calendar-today', 'data-browse': true });

  const monthly = createFigures(['pnl', 'rate', 'trades', 'winning', 'losing', 'neutral']);
  const weeks = el('tbody');
  const table = el('table', { class: 'calendar-grid', role: 'grid', 'aria-labelledby': heading.id, onkeydown },
    el('thead', {}, el('tr', {}, WEEKDAYS.map((name) => (
      el('th', { scope: 'col', 'aria-label': name }, name.slice(0, 3)))),
      el('th', { scope: 'col', class: 'calendar-week' }, 'Week'))),
    weeks);
  table.addEventListener('focusin', ({ target }) => target.dataset.date && choose(target.dataset.date));

  function choose(date) {
    if (days.has(chosen)) days.get(chosen).node.tabIndex = -1;
    chosen = date;
    days.get(date).node.tabIndex = 0;
  }

  function focusDay(date) {
    if (days.has(date)) {
      days.get(date).node.focus();
      return;
    }
    if (!isPlausible(date)) return;
    wanted = date;
    go('calendar', date.slice(0, 7));
  }

  function onkeydown(event) {
    const { date } = event.target.dataset;
    if (!date || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // Three months of days in a row: every key ends up somewhere among them.
    const here = date.slice(0, 7);
    const monthDays = (of) => monthGrid(of).flat().filter((day) => day.inMonth).map((day) => day.date);
    const around = [-1, 0, 1].map((n) => addMonths(here, n)).flatMap(monthDays);
    const at = around.indexOf(date);
    const weekday = monthGrid(here).flat().findIndex((day) => day.date === date) % 7;
    const sameDay = (n) => {
      const to = monthDays(addMonths(here, n));
      return to[Math.min(Number(date.slice(8)), to.length) - 1];
    };
    const target = {
      ArrowLeft: () => around[at - 1],
      ArrowRight: () => around[at + 1],
      ArrowUp: () => around[at - 7],
      ArrowDown: () => around[at + 7],
      Home: () => around[at - weekday],
      End: () => around[at + 6 - weekday],
      PageUp: () => sameDay(-1),
      PageDown: () => sameDay(1),
    }[event.key]?.();
    if (!target) return;
    event.preventDefault();
    focusDay(target);
  }

  function buildMonth() {
    month = monthAsked();
    const hadFocus = weeks.contains(document.activeElement);
    setText(heading, formatDate(month, 'month'));
    back.set();
    forward.set();
    days = new Map();
    sumsOfWeeks = monthGrid(month).map((all) => ({ all, first: all[0].date, last: all[6].date, week: createWeek(all, chooseWeek) }));
    weeks.replaceChildren(...sumsOfWeeks.map(({ all, week }) => el('tr', {}, all.map(({ date, inMonth }) => {
      const number = String(Number(date.slice(8)));
      if (!inMonth) {
        return el('td', { class: 'calendar-outside', 'aria-label': formatDate(date, 'long'), 'aria-disabled': 'true' }, number);
      }
      const day = createDay(date, () => open(date));
      days.set(date, day);
      return el('td', {}, day.node);
    }), el('td', { class: 'calendar-week' }, week.node))));
    const first = [wanted, chosen, now].find((date) => days.has(date)) ?? `${month}-01`;
    choose(first);
    if (hadFocus || wanted === first) days.get(first).node.focus({ preventScroll: hadFocus });
    wanted = null;
  }

  /** Brings everything up to date with the journals and the clock. */
  function render() {
    if (!list) return;
    if (month !== monthAsked()) buildMonth();
    toToday.classList.toggle('is-here', month === now.slice(0, 7));
    for (const [date, day] of days) day.set(byDate.get(date), date === now, Boolean(state));
    for (const { first, last, week } of sumsOfWeeks) week.set(state ? null : summarise(list, first, last), now);
    wholeWeeks.hidden = !sumsOfWeeks.some(({ week }) => week.crosses && !week.node.hidden);
    if (state) monthly.clear();
    else monthly.set(summarise(list, `${month}-01`, `${month}-31`));
    renderPeriod();
    nothing.hidden = list.length > 0 || Boolean(state);
    setText(coming, state ? arrivalWords(state, 'journal') : '');
    coming.hidden = !state;
    period.hidden = list.length === 0;
  }

  // ---------- Opening a day ----------

  function open(date) {
    if (byDate.has(date)) go('journal', date);
    else offer(date);
  }

  function offer(date) {
    let closed = false;
    const { body: sheet, close } = openDialog({
      title: formatDate(date, 'long'),
      onclose: () => { closed = true; },
    });
    const create = button('Create journal', async () => {
      create.disabled = true;
      try {
        await journals.create({ date });
      } catch (error) {
        if (error?.code !== 'duplicate') {
          console.error('AEVUM: a journal could not be created.', error);
          notify(error?.message ?? 'The journal could not be created.', { error: true });
          create.disabled = false;
          return;
        }
      }
      if (closed || gone) return; // turned away in the meantime
      close();
      go('journal', date);
    }, { kind: 'solid' });
    sheet.dataset.gated = ''; // visitors may ask about a day, not begin it
    sheet.append(
      el('p', { class: 'ui-text' }, date > now
        ? 'This day is still to come. Its journal can be prepared already.'
        : state ? 'The journal of this day is not here yet, if there is one. What you write now is put together with it.'
          : 'There is no journal for this day.'),
      el('div', { class: 'ui-actions' }, create, button('Cancel', () => close(), { 'data-browse': true })));
    create.focus();
  }

  // ---------- A stretch of days ----------

  let typing = 0;
  const [from, to] = ['From', 'To'].map((label, i) => (
    field(label, input({ type: 'date', max: '9999-12-31', value: choice ? '' : dates[i], onchange: byHand }))));
  const sums = createFigures(['pnl', 'rate', 'trades']);
  const choices = Object.entries(PERIODS).map(([key, [label]]) => button(label, () => {
    choice = key;
    clearTimeout(typing);
    renderPeriod();
  }, { kind: 'quiet', dataset: { period: key }, 'data-browse': true }));

  function byHand() {
    choice = null;
    dates = [from.control.value, to.control.value];
    clearTimeout(typing);
    typing = setTimeout(renderPeriod, TYPING);
  }

  function chooseWeek(...ends) {
    choice = null;
    dates = ends;
    [from, to].forEach(({ control }, i) => { control.value = ends[i]; });
    clearTimeout(typing);
    renderPeriod();
    periodTitle.focus({ preventScroll: true });
    period.scrollIntoView({ block: 'start' });
  }

  /** The journals of a stretch no longer than a week, each a way to its page. */
  function renderEntries(start, end) {
    const isShort = start && end && end <= addDays(start, 6);
    const found = isShort ? list.filter(({ date }) => date >= start && date <= end).sort((a, b) => (a.date < b.date ? -1 : 1)) : [];
    const lines = found.map(({ date, result: { pnlCents, tradeCount, unrecorded } }) => [date,
      `${formatDate(date, 'weekday')}, ${formatDate(date, 'short')}`,
      pnlCents == null ? 'P&L not recorded' : formatMoney(pnlCents, { sign: true }),
      [tradeCount && plural(tradeCount, 'trade'), withoutPnl(unrecorded)].filter(Boolean).join(', ')]);
    entries.hidden = !lines.length;
    const written = JSON.stringify(lines);
    if (written === entries.dataset.written) return; // the focus stays where it is
    entries.dataset.written = written;
    entries.replaceChildren(...lines.map(([date, ...parts]) => el('li', {},
      el('button', { type: 'button', class: 'calendar-entry', 'data-browse': true, 'aria-label': parts.filter(Boolean).join(', '),
        onclick: () => go('journal', date) }, parts.map((part) => el('span', {}, part))))));
  }

  function renderPeriod() {
    if (choice) {
      const range = PERIODS[choice][1](now.slice(0, 7));
      const ends = range ? [`${range[0]}-01`, lastDay(range[1])] : ['', ''];
      // Writing the same date again would throw away what is being typed.
      [from, to].forEach(({ control }, i) => {
        if (control.value !== ends[i] || control.validity.badInput) control.value = ends[i];
      });
    }
    for (const node of choices) node.setAttribute('aria-pressed', String(node.dataset.period === choice));
    const unfinished = [from, to].map(({ control }) => (
      control.validity.badInput || (control.value !== '' && !isPlausible(control.value))
        ? 'Enter the whole date, or leave it empty.' : null));
    const [start, end] = [from.control.value, to.control.value];
    const reversed = !unfinished.some(Boolean) && start && end && start > end;
    from.setError(unfinished[0]);
    to.setError(reversed ? 'This date must not be before the first one.' : unfinished[1]);
    const isUnknown = state || reversed || unfinished.some(Boolean);
    if (isUnknown) sums.clear();
    else sums.set(summarise(list, start || null, end || null));
    renderEntries(...(isUnknown ? [] : [start, end]));
  }

  const entries = el('ul', { class: 'calendar-entries', 'aria-label': 'Journals of this period', hidden: true });
  const periodTitle = el('h2', { class: 'calendar-subtitle', id: 'calendar-period', tabIndex: -1 }, 'Selected period');
  const period = el('section', { class: 'calendar-period', 'aria-labelledby': 'calendar-period' },
    periodTitle,
    el('div', { class: 'calendar-range' }, from.node, to.node,
      el('div', { class: 'calendar-choices', role: 'group', 'aria-label': 'Quick choices' }, choices)),
    sums.node, entries);

  // ---------- Reading ----------

  const nothing = el('div', { class: 'calendar-nothing' }, emptyState('No journals yet.',
    'Choose a day to write its first one.'));
  const coming = el('p', { class: 'ui-text calendar-coming', role: 'status', hidden: true });
  const wholeWeeks = el('p', { class: 'calendar-whole' },
    'A week counts all its seven days, also those of the month before or after. The month counts only its own.');
  const content = el('div', { class: 'calendar-content' }, coming,
    el('section', { class: 'calendar-overview', 'aria-labelledby': heading.id },
      el('div', { class: 'calendar-head' }, toToday, back.node, heading, forward.node),
      monthly.node, table, createLegend(), wholeWeeks),
    nothing, period);
  const place = el('div');
  body.append(el('div', { class: 'calendar-page' }, el('h1', { class: 'calendar-title' }, 'CALENDAR'), place));

  const load = createReader({
    place,
    what: 'The calendar',
    patience: PATIENCE,
    isGone: () => gone,
    async read() {
      const standing = await arrival(); // first, so that it is never ahead of the list
      return [await journals.list(), standing];
    },
    take(found) {
      [list, state] = found;
      byDate = new Map(list.map((journal) => [journal.date, journal]));
    },
    show() {
      render();
      if (!content.isConnected) place.replaceChildren(content);
    },
  });

  // ---------- The clock ----------

  const stopClock = onNewDay((date) => { now = date; render(); });
  // Images say nothing of a result, and the other records are not shown here at all.
  const unsubscribe = journalBook.subscribe(({ store }) => store !== 'images' && load());
  const stopArrival = onArrival(load);
  load();

  return {
    update(next) {
      detail = next;
      render();
    },
    destroy() {
      gone = true;
      unsubscribe();
      stopArrival();
      stopClock();
      clearTimeout(typing);
    },
  };
}
