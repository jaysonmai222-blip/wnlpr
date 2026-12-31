// All journals as a wall of cards, newest first, with the way to start another. Cards are
// built once and only touched again when what they show has changed.

import { today } from '../../data/dates.js';
import { formatMoney } from '../../data/money.js';
import { summarise } from '../../data/results.js';
import { exportAll, importAll, journals, subscribe } from '../../data/store.js';
import { account, onAccount } from '../../data/whose.js';
import { drawing } from '../../marks.js';
import { button, el, errorState, notify } from '../../ui.js';
import { openCreate } from './create.js';
import { STATUS, count, dateParts, withoutPnl } from './wording.js';

const PAUSE = 80; // ms; one save often brings several changes

// Two dry strokes, each thicker where the brush lands.
const PLUS = 'M.4 19.4C9 18.5 25 18.9 39.6 19.5 39.9 20 39.7 20.5 39.3 20.8 25 21.4 10 21.7.6 21.3.1 20.7 0 20 .4 19.4Z'
  + 'M19.2.6C19.9.1 20.9.2 21.4.8 21.7 12 21.3 26 20.7 39.4 20.3 39.8 19.8 39.8 19.5 39.3 18.8 27 18.6 12 19.2.6Z';

function createCard({ id }, open) {
  const part = (name, tag = 'span') => el(tag, { class: `journal-card-${name}` });
  const [weekday, day, month, status, pnl, trades, note] = ['weekday', 'day', 'month', 'status', 'pnl', 'trades', 'note']
    .map((name) => part(name));
  let shown = null;
  let last = '';
  const card = el('button', { type: 'button', class: 'journal-card', dataset: { id }, 'data-browse': true, onclick: () => open(shown.date) },
    el('span', { class: 'journal-card-date' }, weekday, day, month),
    el('span', { class: 'journal-card-result' }, status, pnl, trades, note));

  return {
    node: el('li', { class: 'journal-cell' }, card),
    card,
    get date() { return shown.date; },
    show(journal) {
      shown = journal;
      const { date, result } = journal;
      const now = JSON.stringify([date, result]);
      if (now === last) return;
      last = now;
      const parts = dateParts(date);
      const money = formatMoney(result.pnlCents, { sign: true });
      card.dataset.status = result.status;
      weekday.textContent = parts.weekday;
      day.textContent = parts.day;
      month.textContent = `${parts.month} ${parts.year}`;
      status.textContent = STATUS[result.status];
      pnl.textContent = money || '–';
      trades.textContent = count(result.tradeCount, 'trade');
      note.textContent = withoutPnl(result);
      card.setAttribute('aria-label', [
        `${parts.weekday}, ${parts.month} ${parts.day}, ${parts.year}`,
        STATUS[result.status], money || 'P&L not recorded', trades.textContent, note.textContent,
      ].filter(Boolean).join(', '));
    },
  };
}

/** open(date) goes to that day's own page. */
export function createLibrary({ open }) {
  const cards = new Map(); // id -> card
  let timer = 0;
  let turn = 0;
  let gone = false;

  const total = el('span');
  const realized = el('span', { class: 'journal-total-figure' });
  const totals = el('p', { class: 'journal-totals' }, total, realized);
  const add = el('button', { type: 'button', class: 'journal-card journal-add', onclick: () => openCreate({ open }) },
    drawing('journal-plus', 'path', { d: PLUS }, '0 0 40 40'),
    el('span', { class: 'journal-add-label' }, 'ADD NEW JOURNAL'));
  const empty = el('li', { class: 'journal-empty' },
    el('p', { class: 'ui-text' }, 'Nothing is written yet. Begin with today.'));
  const grid = el('ul', { class: 'journal-grid', role: 'list' }, el('li', { class: 'journal-cell' }, add));
  const trouble = el('div');
  const backup = createBackup();
  const node = el('div', { class: 'journal-library' },
    el('header', { class: 'journal-head' }, el('h1', { class: 'journal-title' }, 'Journal'), totals),
    trouble, grid, backup.node);
  node.hidden = true; // until the first reading, so that the empty page is never shown by mistake

  function show(list) {
    const { pnlCents } = summarise(list);
    total.textContent = count(list.length, 'entry', 'entries');
    realized.textContent = pnlCents === null
      ? 'No results recorded' : `${formatMoney(pnlCents, { sign: true })} realized`;

    const present = new Set(list.map(({ id }) => id));
    for (const [id, { node: old }] of cards) {
      if (present.has(id)) continue;
      old.remove();
      cards.delete(id);
    }
    if (list.length) empty.remove();
    else grid.append(empty);
    // Walks along the wall and moves only what is out of place.
    let place = grid.children[1] ?? null;
    for (const journal of list) {
      let card = cards.get(journal.id);
      if (!card) cards.set(journal.id, card = createCard(journal, open));
      card.show(journal);
      if (card.node === place) place = place.nextElementSibling;
      else grid.insertBefore(card.node, place);
    }
  }

  async function refresh() {
    clearTimeout(timer);
    timer = 0;
    const mine = ++turn;
    try {
      const list = await journals.list();
      if (mine !== turn || gone) return;
      show(list);
      trouble.replaceChildren();
      grid.hidden = totals.hidden = false;
    } catch (error) {
      if (mine !== turn || gone) return;
      grid.hidden = totals.hidden = true;
      trouble.replaceChildren(errorState(error, refresh));
    }
  }

  const stop = subscribe(({ store }) => {
    if (store !== 'journals' && store !== 'trades') return;
    timer ||= setTimeout(refresh, PAUSE);
  });

  return {
    node,
    ready: refresh(),
    /** Anything still on its way is read now rather than a moment after the page is seen. */
    settle: () => (timer ? refresh() : undefined),
    focus(date) {
      const card = [...cards.values()].find((each) => each.date === date);
      (card?.card ?? add).focus({ preventScroll: true });
    },
    destroy() {
      gone = true;
      clearTimeout(timer);
      stop();
      backup.destroy();
    },
  };
}

// ---------- Backup ----------

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // a slow phone may still be reading it
}

function createBackup() {
  const outcome = el('p', { class: 'journal-backup-outcome', role: 'status' });
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': 'Backup file' });
  const keep = button('Back up', () => run(async () => {
    save(await exportAll(), `aevum-backup-${today()}.json`);
    return 'The backup was handed to your downloads.';
  }), { kind: 'quiet' });
  const restore = button('Restore', () => file.click(), { kind: 'quiet' });

  async function run(work) {
    keep.disabled = restore.disabled = true;
    outcome.textContent = 'Working…';
    try {
      outcome.textContent = await work();
    } catch (error) {
      outcome.textContent = '';
      notify(error.message, { error: true });
    }
    keep.disabled = restore.disabled = false;
  }

  file.addEventListener('change', () => {
    const [chosen] = file.files;
    file.value = ''; // so that the same file can be chosen again
    if (!chosen) return;
    run(async () => {
      const { added, updated, skipped } = await importAll(chosen);
      const figure = (n) => n.toLocaleString('en-US');
      return `${count(added, 'record')} added, ${figure(updated)} updated, ${figure(skipped)} left as before.`;
    });
  });

  const text = el('p', { class: 'journal-backup-text' });
  const say = () => {
    text.textContent = account ? 'Your records are saved to your account. A copy of your own never hurts.'
      : 'Your records are kept only in this browser. Keep a copy somewhere safe.';
  };
  say();

  return {
    node: el('footer', { class: 'journal-backup' }, text,
      el('div', { class: 'journal-backup-actions' }, keep, restore, file), outcome),
    destroy: onAccount(say),
  };
}
