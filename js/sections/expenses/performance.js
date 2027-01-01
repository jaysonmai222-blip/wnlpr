// How the trading itself has gone, beside what it costs. Everything here is worked out from the
// Journal each time; only the starting balance is kept. Nothing of it enters the totals of the expenses.

import { addDays, formatDate, onNewDay, today } from '../../data/dates.js';
import { DataError } from '../../data/errors.js';
import { editMoney, formatMoney, parseMoney } from '../../data/money.js';
import { breakdown, performance } from '../../data/results.js';
import { journals, settings, subscribe } from '../../data/store.js';
import { count, leftWithoutPnl } from '../journal/wording.js';
import { button, confirmLoss, createReader, el, emptyState, field, input, notify, openDialog } from '../../app/ui.js';
import { createCurve } from './curve.js';

const RANGES = {
  '7D': ['Last 7 days', () => addDays(today(), -6)],
  '30D': ['Last 30 days', () => addDays(today(), -29)],
  '90D': ['Last 90 days', () => addDays(today(), -89)],
  YTD: ['This year so far', () => `${today().slice(0, 4)}-01-01`],
  All: ['All time', () => null],
};
const GROUPINGS = { tag: 'Tag', session: 'Session', instrument: 'Instrument', weekday: 'Weekday' };
// Outside the section, so they are still chosen after a look at another page.
let range = 'All';
let grouping = 'tag';
let isOpen = false;

const EARLY = 30; // trades; an average of fewer says little

const SOURCES = ['journals', 'trades', 'settings'];
const minus = (text) => text.replace('-', '−');
const tone = (value) => (value > 0 ? 'gain' : value < 0 ? 'loss' : '');
// A result too small for two places is never shown as none at all.
const tiny = (value, unit) => (value > 0 ? `<0.01${unit}` : `>−0.01${unit}`);
const inR = (r) => {
  const rounded = Math.round(r * 100) / 100 || 0;
  if (r && !rounded) return tiny(r, 'R');
  return `${r > 0 ? '+' : ''}${minus(rounded.toFixed(2))}R`;
};
const percent = (share) => {
  const rounded = Math.round(share * 1e4) / 100 || 0;
  if (share && !rounded) return tiny(share, '%');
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
  const before = amount.control.value;
  const { body, close, ask } = openDialog({
    title: 'Starting balance',
    onclose,
    beforeClose: () => amount.control.value === before || confirmLoss(),
  });
  body.append(el('form', { class: 'performance-form', noValidate: true, onsubmit: save }, amount.node,
    el('div', { class: 'ui-actions' }, el('button', { type: 'submit', class: 'ui-button is-solid' }, 'Save'),
      // As the cross does, it asks before anything typed is lost.
      button('Cancel', ask, { kind: 'quiet' }))));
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

  const start = createFigure('Opening balance');
  const equity = createFigure('Equity from trading');
  const net = createFigure('Net P&L');
  const growth = createFigure('Return');
  const mean = createFigure('Average P&L per trade');
  const fall = createFigure('Largest fall');
  const ratio = createFigure('Average win to average loss');
  const average = createFigure('Average R per trade');
  const curve = createCurve();
  const gaps = el('p', { class: 'performance-left' });
  const nothing = el('div', { class: 'performance-nothing' });
  const leftOut = el('p', { class: 'performance-left' });

  const groupings = Object.entries(GROUPINGS).map(([key, label]) => button(label, () => {
    grouping = key;
    renderGroups();
  }, { kind: 'quiet', dataset: { grouping: key }, 'data-browse': true }));
  const rows = el('ul', { class: 'performance-groups' });
  const several = el('p', { class: 'performance-left' }, 'A trade with several tags counts under each of them.');
  const groups = el('details', { class: 'performance-breakdown', open: isOpen, ontoggle: () => { isOpen = groups.open; renderGroups(); } },
    el('summary', {}, 'By tag, session, instrument or weekday'),
    el('div', { class: 'performance-ranges', role: 'group', 'aria-label': 'Group the trades by' }, groupings), rows, several);

  const content = el('div', { hidden: true },
    el('div', { class: 'performance-ranges', role: 'group', 'aria-label': 'Period' }, choices),
    el('dl', { class: 'performance-figures' }, [start, equity, net, growth].map(({ node }) => node)),
    gaps, curve.node, nothing,
    el('dl', { class: 'performance-figures is-ratios' }, [mean, fall, ratio, average].map(({ node }) => node)),
    leftOut, groups);
  const empty = el('div', { hidden: true }, emptyState('No trading results yet.', 'The curve begins with the first P&L in the Journal.'));
  const problem = el('div');
  const node = el('section', { class: 'performance', 'aria-labelledby': 'performance-heading' },
    el('div', { class: 'performance-head' },
      el('h2', { class: 'performance-heading', id: 'performance-heading' }, 'Trading performance'),
      el('p', { class: 'performance-source' }, 'From the Journal, apart from the totals above'), balance),
    problem, content, empty);

  // Every period ends today: what is dated later has not happened yet.
  const period = () => ({ from: RANGES[range][1](), to: today() });

  function renderGroups() {
    if (!days || !groups.open) return;
    for (const choice of groupings) choice.setAttribute('aria-pressed', String(choice.dataset.grouping === grouping));
    several.hidden = grouping !== 'tag';
    // The spaces are for screen readers.
    rows.replaceChildren(...breakdown(days, grouping, period()).map(({ name, tradeCount, winRate, pnlCents, averageR }) => el('li', {},
      el('span', { class: 'performance-group' }, name ?? `No ${grouping}`), ' ',
      el('span', { class: 'performance-sum', dataset: { tone: tone(pnlCents) } }, formatMoney(pnlCents, { sign: true })), ' ',
      el('span', { class: 'performance-detail' },
        el('span', {}, count(tradeCount, 'trade')), ' ',
        el('span', {}, winRate === null ? 'all break-even' : `${Math.round(winRate * 100)}% won`), ' ',
        el('span', {}, averageR === null ? 'no R' : `${inR(averageR)} on average`)))));
  }

  function render() {
    if (!days) return;
    const { from, to } = period();
    const all = performance(days, { from, to, startCents });
    for (const choice of choices) choice.setAttribute('aria-pressed', String(choice.dataset.range === range));
    balance.textContent = startCents === null ? 'Set starting balance' : 'Edit starting balance';

    const isEmpty = !days.some(({ result, trades }) => result.pnlCents !== null || trades.length);
    empty.hidden = !isEmpty;
    content.hidden = isEmpty;
    if (isEmpty) return;

    const isSet = startCents !== null;
    start.set(isSet ? formatMoney(all.openingCents) : 'Not set', { mark: isSet ? '' : 'none', small: !isSet ? '' : from ? `at the start of ${formatDate(from)}` : 'the starting balance' });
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
      all.laterDays && `${count(all.laterDays, 'journal')} dated after today left out.`,
    ].filter(Boolean);
    gaps.hidden = !lacking.length;
    gaps.textContent = lacking.join(' ');

    curve.node.hidden = !all.points.length;
    if (all.points.length) curve.set(all.points, all.openingCents, { from, to });
    nothing.hidden = all.points.length > 0;
    nothing.replaceChildren(el('p', { class: 'performance-quiet' }, 'No P&L is recorded in this period.'));

    const { averageWin, averageLoss, leftOut: out, made, fall: worst } = all;
    mean.set(made.averageCents === null ? '–' : formatMoney(made.averageCents, { sign: true }), {
      mark: tone(made.averageCents),
      small: !made.priced ? 'no trades with a P&L'
        : made.priced < EARLY ? `early: only ${count(made.priced, 'trade')} so far` : `over ${count(made.priced, 'trade')}`,
    });
    fall.set(worst ? formatMoney(-worst.cents) : '–', {
      mark: worst?.cents ? 'loss' : '',
      small: !worst ? '' : worst.cents
        ? `from ${worst.from ? `the high of ${formatDate(worst.from)}` : 'the start'} to ${formatDate(worst.to)}, day by day` : 'never below an earlier day',
    });
    ratio.set(all.rewardToRisk === null ? '–' : `${all.rewardToRisk.toFixed(2)} : 1`, {
      small: all.rewardToRisk === null ? 'needs a winning and a losing trade with an R'
        : `average loss ${inR(averageLoss)}, average win ${inR(averageWin)}`,
    });
    average.set(all.averageR === null ? '–' : inR(all.averageR), {
      mark: tone(Math.round((all.averageR ?? 0) * 100)),
      small: all.measured ? `over ${count(all.measured, 'trade')}, break-even as 0R` : 'no trades with an R',
    });
    const reasons = [
      out.unfinished && `${out.unfinished} without a P&L`,
      out.riskless && `${out.riskless} without an R or a stop to work it out from`,
      out.contradictory && `${out.contradictory} whose R says the opposite of the P&L`,
    ].filter(Boolean);
    const { byHand } = made;
    const unmade = [
      byHand.days && `${formatMoney(byHand.cents, { sign: true })} from ${count(byHand.days, 'day total')} typed by hand`,
      out.unfinished && `${count(out.unfinished, 'trade')} without a P&L`,
    ].filter(Boolean);
    const said = [
      made.priced && unmade.length && `Left out of the average per trade and the groups below: ${unmade.join(', ')}.`,
      reasons.length && `Left out of the R figures: ${reasons.join(', ')}.`,
    ].filter(Boolean);
    leftOut.hidden = !said.length;
    leftOut.textContent = said.join(' ');
    groups.hidden = !made.priced;
    renderGroups();
  }

  const refresh = createReader({
    place: problem,
    what: 'The trading performance',
    clears: false,
    isGone: () => gone,
    read: () => Promise.all([journals.list({ trades: true }), settings.get()]),
    take([list, { startingBalanceCents }]) {
      days = list;
      startCents = startingBalanceCents;
    },
    show() {
      problem.replaceChildren();
      render();
    },
  });

  // At midnight the periods move on, as the Calendar does.
  const stopClock = onNewDay(render);
  const unsubscribe = subscribe(({ store }) => SOURCES.includes(store) && refresh());
  refresh();

  return {
    node,
    destroy() {
      gone = true;
      unsubscribe();
      stopClock();
      closeBalance?.();
      curve.destroy();
    },
  };
}
