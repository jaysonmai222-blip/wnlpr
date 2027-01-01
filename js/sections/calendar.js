// The month at a glance. Everything here is worked out from the journals; the calendar keeps
// nothing of its own, so it can never disagree with them.

import { arrival, arrivalWords, onArrival } from '../data/arrival.js';
import { journals, subscribe } from '../data/store.js';
import { addMonths, formatDate, isDate, isMonth, monthGrid, today } from '../data/dates.js';
import { formatMoney, shortMoney } from '../data/money.js';
import { summarise } from '../data/results.js';
import { ARROW, drawing } from '../marks.js';
import { button, el, emptyState, errorState, field, input, loading, notify, openDialog, useStyles } from '../ui.js';

const PATIENCE = 300; // ms before "Loading" is worth showing
const TYPING = 350; // ms: a date typed by hand is wrong until its last digit
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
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

const ring = () => drawing('calendar-ring', 'path', { d: RING }, '0 0 40 40');
const lastDay = (month) => monthGrid(month).flat().findLast((day) => day.inMonth).date;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const withoutPnl = (n) => (n ? `${plural(n, 'trade')} without P&L` : '');
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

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
  let chosen = null; // the one day of the grid that Tab stops at
  let wanted = null; // a day to focus once its month is there
  let gone = false;

  const monthAsked = () => (isMonth(detail) ? detail : now.slice(0, 7));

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
        node.disabled = !isMonth(to); // the calendar ends with the year 9999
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
      el('th', { scope: 'col', 'aria-label': name }, name.slice(0, 3)))))),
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
    if (!isDate(date)) return;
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
    weeks.replaceChildren(...monthGrid(month).map((week) => el('tr', {}, week.map(({ date, inMonth }) => {
      const number = String(Number(date.slice(8)));
      if (!inMonth) {
        return el('td', { class: 'calendar-outside', 'aria-label': formatDate(date, 'long'), 'aria-disabled': 'true' }, number);
      }
      const day = createDay(date, () => open(date));
      days.set(date, day);
      return el('td', {}, day.node);
    }))));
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

  let choice = 'year'; // a key of PERIODS, or null for dates chosen by hand
  let typing = 0;
  const from = field('From', input({ type: 'date', max: '9999-12-31', onchange: byHand }));
  const to = field('To', input({ type: 'date', max: '9999-12-31', onchange: byHand }));
  const sums = createFigures(['pnl', 'rate', 'trades']);
  const choices = Object.entries(PERIODS).map(([key, [label]]) => button(label, () => {
    choice = key;
    clearTimeout(typing);
    renderPeriod();
  }, { kind: 'quiet', dataset: { period: key }, 'data-browse': true }));

  function byHand() {
    choice = null;
    clearTimeout(typing);
    typing = setTimeout(renderPeriod, TYPING);
  }

  function renderPeriod() {
    if (choice) {
      const range = PERIODS[choice][1](now.slice(0, 7));
      const dates = range ? [`${range[0]}-01`, lastDay(range[1])] : ['', ''];
      // Writing the same date again would throw away what is being typed.
      [from, to].forEach(({ control }, i) => {
        if (control.value !== dates[i] || control.validity.badInput) control.value = dates[i];
      });
    }
    for (const node of choices) node.setAttribute('aria-pressed', String(node.dataset.period === choice));
    const unfinished = [from, to].map(({ control }) => (
      control.validity.badInput || (control.value !== '' && control.value < '1000')
        ? 'Enter the whole date, or leave it empty.' : null));
    const [start, end] = [from.control.value, to.control.value];
    const reversed = !unfinished.some(Boolean) && start && end && start > end;
    from.setError(unfinished[0]);
    to.setError(reversed ? 'This date must not be before the first one.' : unfinished[1]);
    if (state || reversed || unfinished.some(Boolean)) sums.clear();
    else sums.set(summarise(list, start || null, end || null));
  }

  const period = el('section', { class: 'calendar-period', 'aria-labelledby': 'calendar-period' },
    el('h2', { class: 'calendar-subtitle', id: 'calendar-period' }, 'Selected period'),
    el('div', { class: 'calendar-range' }, from.node, to.node,
      el('div', { class: 'calendar-choices', role: 'group', 'aria-label': 'Quick choices' }, choices)),
    sums.node);

  // ---------- Reading ----------

  const nothing = el('div', { class: 'calendar-nothing' }, emptyState('No journals yet.',
    'Choose a day to write its first one.'));
  const coming = el('p', { class: 'ui-text calendar-coming', role: 'status', hidden: true });
  const content = el('div', { class: 'calendar-content' }, coming,
    el('section', { class: 'calendar-overview', 'aria-labelledby': heading.id },
      el('div', { class: 'calendar-head' }, toToday, back.node, heading, forward.node),
      monthly.node, table, createLegend()),
    nothing, period);
  const place = el('div');
  body.append(el('div', { class: 'calendar-page' }, el('h1', { class: 'calendar-title' }, 'CALENDAR'), place));

  let reading = false;
  let again = false;

  // Signing in can bring hundreds of records at once: whatever comes in during a reading is
  // answered by a single one after it.
  async function load() {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    const slow = setTimeout(() => !list && place.replaceChildren(loading()), PATIENCE);
    try {
      do {
        again = false;
        const standing = await arrival(); // first, so that it is never ahead of the list
        const read = await journals.list();
        if (gone) return;
        [list, state] = [read, standing];
        byDate = new Map(list.map((journal) => [journal.date, journal]));
      } while (again);
      render();
      if (!content.isConnected) place.replaceChildren(content);
    } catch (error) {
      if (gone) return;
      if (list) {
        console.error('AEVUM: the calendar could not be brought up to date.', error);
        notify('The calendar could not be brought up to date.', { error: true });
      } else {
        place.replaceChildren(errorState(error, () => {
          place.replaceChildren();
          load();
        }));
      }
    } finally {
      clearTimeout(slow);
      reading = false;
    }
  }

  // ---------- The clock ----------

  let midnight = 0;

  function watchClock() {
    clearTimeout(midnight);
    const date = new Date();
    midnight = setTimeout(watchClock, new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1) - date + 50);
    if (now === today()) return;
    now = today();
    render();
  }

  // Timers sleep with the machine, so a page coming back into view looks for itself.
  const seen = () => !document.hidden && watchClock();

  document.addEventListener('visibilitychange', seen);
  const unsubscribe = subscribe(load);
  const stopArrival = onArrival(load);
  watchClock();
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
      document.removeEventListener('visibilitychange', seen);
      clearTimeout(midnight);
      clearTimeout(typing);
    },
  };
}
