// The two books that the same pages show: the Journal, and the backtests. They share the pages and
// nothing else: each has its own records, and what is in one is never counted in the other.

import { isDate } from '../../data/dates.js';
import { backtestBook, journalBook } from '../../data/store.js';

/**
 * keyOf(journal) is what stands for it in the address, isKey(text) whether a text could be that, and
 * find(key) reads it. beside: the book that is linked to in the corner of the wall.
 */
export const JOURNAL = {
  ...journalBook,
  section: 'journal',
  oneADay: true,
  keyOf: ({ date }) => date,
  isKey: isDate,
  find: journalBook.journals.byDate,
  beside: { section: 'backtest', label: 'Backtesting', back: false },
  words: {
    title: 'Journal',
    add: 'ADD NEW JOURNAL',
    empty: 'Nothing is written yet. Begin with today.',
    counted: ['entry', 'entries'],
    noResults: 'No results recorded',
    total: 'realized',
    create: 'New journal',
    submit: 'Create journal',
    date: 'Date',
    all: 'All journals',
    page: 'Journal page',
    hint: 'Write as the day goes. Paste your charts anywhere.',
    done: 'Done for the day?',
    pnl: 'Realized P&L',
    addUp: 'Or add your trades, and they add up to the day’s result.',
    apart: 'What is written here never changes a realized P&L.',
    remove: 'Delete this journal',
    removeTitle: 'Delete this journal?',
    removeAction: 'Delete journal',
    removed: 'Journal deleted.',
  },
};

export const BACKTEST = {
  ...backtestBook,
  section: 'backtest',
  oneADay: false, // the same day may be tested again, another way
  keyOf: ({ id }) => id,
  isKey: Boolean,
  find: backtestBook.journals.get,
  beside: { section: 'journal', label: 'Journal', back: true },
  words: {
    title: 'Backtesting',
    add: 'ADD NEW BACKTEST',
    empty: 'Nothing is tested yet. Begin with any past day.',
    counted: ['backtest'],
    noResults: 'No results recorded',
    total: 'backtested',
    create: 'New backtest',
    submit: 'Create backtest',
    date: 'Day tested',
    all: 'All backtests',
    page: 'Backtest page',
    hint: 'Write what you find. Paste your charts anywhere.',
    done: 'Done testing?',
    pnl: 'P&L',
    addUp: 'Or add the trades you would have taken, and they add up to the result.',
    apart: 'What is written here never changes the P&L.',
    remove: 'Delete this backtest',
    removeTitle: 'Delete this backtest?',
    removeAction: 'Delete backtest',
    removed: 'Backtest deleted.',
  },
};
