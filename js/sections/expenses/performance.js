// How the trading itself has gone, beside what it costs. Everything here is worked out from the
// Journal each time; only the starting balance is kept. Nothing of it enters the totals of the expenses.

import { addDays, formatDate, today } from '../../data/dates.js';
import { DataError } from '../../data/errors.js';
import { editMoney, formatMoney, parseMoney } from '../../data/money.js';
import { performance } from '../../data/results.js';
import { journals, settings, subscribe } from '../../data/store.js';
import { leftWithoutPnl } from '../journal/wording.js';
import { button, el, emptyState, errorState, field, input, loading, notify, openDialog } from '../../ui.js';
import { createCurve } from './curve.js';

const RANGES = {
  '7D': ['Last 7 days', () => addDays(today(), -6)],
  '30D': ['Last 30 days', () => addDays(today(), -29)],
  '90D': ['Last 90 days', () => addDays(today(), -89)],
  YTD: ['This year so far', () => `${today().slice(0, 4)}-01-01`],
  All: ['All time', () => null],
};
let range = 'All'; // outside the section, so it is still chosen after a look at another page

const SOURCES = ['journals', 'trades', 'settings'];
const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const minus = (text) => text.replace('-', '−');
const tone = (value) => (value > 0 ? 'gain' : value < 0 ? 'loss' : '');
const inR = (r) => {
  const text = (Math.round(r * 100) / 100 || 0).toFixed(2);
  return `${r > 0 && Number(text) ? '+' : ''}${minus(text)}R`;
};
const percent = (share) => {
  const rounded = Math.round(share * 1e4) / 100 || 0;
  return `${rounded > 0 ? '+' : ''}${minus(rounded.toLocaleString('en-US', { maximumFractionDigits: 2 }))}%`;
};

function createFigure(label) {
  const value = el('dd', { class: 'performance-value' });
  const note = el('dd', { class: 'performance-note', hidden: true });
  return {
    node: el('div', {}, el('dt', {}, label), value, note),
    set(text, { small = '', mark = '' } = {}) {
      value.textContent = text;
      value.dataset.tone = mark;
      note.textContent = small;
      note.hidden = !small;
    },
  };
}

function openBalance(current, onclose) {
  const amount = field('Starting balance in dollars', input({ inputMode: 'decimal', placeholder: '0.00', value: editMoney(current) }), {
    hint: 'What the account held before the first day in the Journal. Leave it empty to go without.',
  });
  amount.control.addEventListener('input', () => amount.setError(null));
  let saving = false;
  async function save(event) {
    event.preventDefault();
    if (saving) return;
    saving = true;
    try {
      await settings.update({ startingBalanceCents: parseMoney(amount.control.value) });
      close();
      notify('The starting balance is saved.');
    } catch (error) {
      saving = false;
      if (error instanceof DataError && error.code === 'invalid') {
        amount.setError(error.field === 'amount' && !/large/.test(error.message) ? 'Enter an amount like 50,000.' : error.message);
        amount.control.focus();
      } else {
        console.error('AEVUM: the starting balance could not be saved.', error);
        notify(`Not saved. ${error.message}`, { error: true });
      }
    }
  }
  const { body, close } = openDialog({ title: 'Starting balance', onclose });
  body.append(el('form', { class: 'performance-form', noValidate: true, onsubmit: save }, amount.node,
    el('div', { class: 'ui-actions' }, el('button', { type: 'submit', class: 'ui-button is-solid' }, 'Save'),
      button('Cancel', () => close(), { kind: 'quiet' }))));
  amount.control.focus();
  return close;
}

export function createPerformance() {
  let days = null;
  let startCents = null;
  let gone = false;
  let closeBalance = null;

  const balance = button('Set starting balance', () => {
    closeBalance = openBalance(startCents, () => { closeBalance = null; });
  }, { kind: 'quiet', class: 'ui-button is-quiet performance-balance' });
  const choices = Object.entries(RANGES).map(([key, [label]]) => button(key, () => {
    range = key;
    render();
  }, { kind: 'quiet', 'aria-label': label, dataset: { range: key }, 'data-browse': true }));

  const start = createFigure('Starting balance');
  const equity = createFigure('Equity from trading');
  const net = createFigure('Net P&L');
  const growth = createFigure('Return');
  const ratio = createFigure('Average R:R');
  const average = createFigure('Average R per trade');
  const curve = createCurve();
  const gaps = el('p', { class: 'performance-left' });
  const nothing = el('div', { class: 'performance-nothing' });
  const leftOut = el('p', { class: 'performance-left' });

  const content = el('div', { hidden: true },
    el('div', { class: 'performance-ranges', role: 'group', 'aria-label': 'Period' }, choices),
    el('dl', { class: 'performance-figures' }, [start, equity, net, growth].map(({ node }) => node)),
    gaps, curve.node, nothing,
    el('dl', { class: 'performance-figures is-ratios' }, [ratio, average].map(({ node }) => node)),
    leftOut);
  const empty = el('div', { hidden: true }, emptyState('No trading results yet.', 'The curve begins with the first P&L in the Journal.'));
  const problem = el('div');
  const node = el('section', { class: 'performance', 'aria-labelledby': 'performance-heading' },
    el('div', { class: 'performance-head' },
      el('h2', { class: 'performance-heading', id: 'performance-heading' }, 'Trading performance'),
      el('p', { class: 'performance-source' }, 'From the Journal, apart from the totals above'), balance),
    problem, content, empty);

  function render() {
    if (!days) return;
    const from = RANGES[range][1]();
    // Every period ends today: what is dated later has not happened yet.
    const all = performance(days, { from, to: today(), startCents });
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.range === range));
    balance.textContent = startCents === null ? 'Set starting balance' : 'Edit starting balance';

    const isEmpty = !days.some(({ result, trades }) => result.pnlCents !== null || trades.length);
    empty.hidden = !isEmpty;
    content.hidden = isEmpty;
    if (isEmpty) return;

    const isSet = startCents !== null;
    start.set(isSet ? formatMoney(all.openingCents) : 'Not set', { mark: isSet ? '' : 'none', small: isSet && from ? `at the start of ${formatDate(from)}` : '' });
    equity.set(isSet ? formatMoney(all.equityCents) : '–', { small: isSet ? 'starting balance plus realized P&L, no deposits or payouts' : 'needs a starting balance' });
    if (all.netCents === null) net.set('Nothing recorded', { mark: 'none' });
    else net.set(formatMoney(all.netCents, { sign: true }), { mark: tone(all.netCents) });
    growth.set(all.growth === null ? '–' : percent(all.growth), {
      mark: tone(all.growth), small: isSet ? (all.openingCents > 0 ? '' : 'nothing was left to grow from') : 'needs a starting balance',
    });

    const [missing, before] = [leftWithoutPnl(all.missing), isSet ? leftWithoutPnl(all.missingBefore) : ''];
    const lacking = [
      missing && `${isSet ? 'Net P&L, equity and return' : 'Net P&L'}: ${missing}.`,
      before && `Before this period, and so in the equity: ${before}.`,
      all.laterDays && `${plural(all.laterDays, 'journal')} dated after today left out.`,
    ].filter(Boolean);
    gaps.hidden = !lacking.length;
    gaps.textContent = lacking.join(' ');

    curve.node.hidden = !all.points.length;
    if (all.points.length) curve.set(all.points, all.openingCents);
    nothing.hidden = all.points.length > 0;
    nothing.replaceChildren(el('p', { class: 'performance-quiet' }, 'No P&L is recorded in this period.'));

    const { averageWin, averageLoss, leftOut: out } = all;
    ratio.set(all.rewardToRisk === null ? '–' : `1 : ${all.rewardToRisk.toFixed(2)}`, {
      small: all.rewardToRisk === null ? 'needs a winning and a losing trade with an R'
        : `average loss ${inR(averageLoss)}, average win ${inR(averageWin)}`,
    });
    average.set(all.averageR === null ? '–' : inR(all.averageR), {
      mark: tone(Math.round((all.averageR ?? 0) * 100)),
      small: all.measured ? `over ${plural(all.measured, 'trade')}, break-even as 0R` : 'no trades with an R',
    });
    const reasons = [
      out.unfinished && `${out.unfinished} without a P&L`,
      out.riskless && `${out.riskless} without an R or a stop to work it out from`,
      out.contradictory && `${out.contradictory} whose R says the opposite of the P&L`,
    ].filter(Boolean);
    leftOut.hidden = !reasons.length;
    leftOut.textContent = `Left out of the R figures: ${reasons.join(', ')}.`;
  }

  let reading = false;
  let again = false;
  // As in expenses.js: changes during a reading are caught by one more.
  async function refresh() {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    const slow = setTimeout(() => !days && !gone && problem.replaceChildren(loading()), 250);
    try {
      do {
        again = false;
        const [list, { startingBalanceCents }] = await Promise.all([journals.list({ trades: true }), settings.get()]);
        if (gone) return;
        days = list;
        startCents = startingBalanceCents;
      } while (again);
      problem.replaceChildren();
      render();
    } catch (error) {
      if (gone) return;
      if (days) {
        console.error('AEVUM: the trading performance could not be brought up to date.', error);
        notify('The trading performance could not be brought up to date.', { error: true });
      } else {
        problem.replaceChildren(errorState(error, refresh));
      }
    } finally {
      clearTimeout(slow);
      reading = false;
    }
  }

  const seen = () => !document.hidden && render(); // a new day may have begun meanwhile
  document.addEventListener('visibilitychange', seen);
  const unsubscribe = subscribe(({ store }) => SOURCES.includes(store) && refresh());
  refresh();

  return {
    node,
    destroy() {
      gone = true;
      unsubscribe();
      document.removeEventListener('visibilitychange', seen);
      closeBalance?.();
      curve.destroy();
    },
  };
}
