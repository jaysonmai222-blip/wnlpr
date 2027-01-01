// What a record may hold, and how the database came to its present shape.

import { DataError } from './errors.js';
import { isDate } from './dates.js';
import { MONEY_LIMIT, plainDashes } from './money.js';

export const EXPENSE_CATEGORIES = ['Prop firm purchases', 'Activations', 'Resets', 'Subscriptions',
  'Trading software', 'Data feeds', 'Equipment', 'Other'];
export const INCOME_CATEGORIES = ['Prop firm payouts', 'Trading income', 'Refunds', 'Other'];
export const IMAGE_KINDS = [['premarket', 'Premarket'], ['scenario', 'Scenario'], ['entry', 'Entry'],
  ['management', 'Management'], ['exit', 'Exit'], ['post-trade', 'Post-trade']];

const DEFAULT_TAGS = ['MMXM', 'PO3', 'AMD', 'OTE', 'SMT', 'CISD', 'IFVG', 'Order block',
  'Rejection block', 'BPR', 'NWOG', 'NDOG', 'Liquidity sweep', 'Judas swing', 'Quarterly theory',
  'Fractal time'];

// The database's version is the length of this list. Add steps at the end; never change one that
// has shipped, because browsers out there have already taken it.
export const MIGRATIONS = [
  (db) => {
    db.createObjectStore('journals', { keyPath: 'id' }).createIndex('date', 'date', { unique: true });

    // 'place' finds the last position in a journal without reading any record.
    const trades = db.createObjectStore('trades', { keyPath: 'id' });
    trades.createIndex('journalId', 'journalId');
    trades.createIndex('place', ['journalId', 'order']);

    const images = db.createObjectStore('images', { keyPath: 'id' });
    images.createIndex('journalId', 'journalId');
    images.createIndex('tradeId', 'tradeId');
    images.createIndex('place', ['journalId', 'order']);

    const tags = db.createObjectStore('tags', { keyPath: 'key' });
    for (const name of DEFAULT_TAGS) tags.add({ key: tagKey(name), name });

    db.createObjectStore('transactions', { keyPath: 'id' }).createIndex('date', 'date');
  },
  // For accounts: js/account/sync.js. They stay empty while nobody is signed in.
  (db) => {
    db.createObjectStore('outbox', { keyPath: 'key' }); // [store, id] of what is still to be sent
    db.createObjectStore('synced', { keyPath: 'key' }); // [store, id] -> the rev last seen
    db.createObjectStore('waiting', { keyPath: 'id' }); // images whose bytes are still to come
    db.createObjectStore('meta', { keyPath: 'key' });
  },
  // Backtests, in stores of their own so that nothing of them can turn up in the Journal.
  (db, transaction) => {
    db.createObjectStore('backtests', { keyPath: 'id' });
    for (const name of ['backtestTrades', 'backtestImages']) {
      const store = db.createObjectStore(name, { keyPath: 'id' });
      store.createIndex('journalId', 'journalId');
      store.createIndex('place', ['journalId', 'order']);
      if (name === 'backtestImages') store.createIndex('tradeId', 'tradeId');
    }
    // Until now this browser passed over backtests sent by other devices, so the account is read anew.
    transaction.objectStore('meta').delete('cursor');
  },
  // What is set once rather than recorded. Read anew for the same reason.
  (db, transaction) => {
    db.createObjectStore('settings', { keyPath: 'id' });
    transaction.objectStore('meta').delete('cursor');
  },
  // What the account last had of a record that has been changed here since, so that when another device
  // has changed it too, it can be told who changed what. What was waiting to be sent already has none.
  (db) => {
    db.createObjectStore('bases', { keyPath: 'key' }); // [store, id] -> data; only beside an outbox entry
  },
];

// The Journal and the backtests are two books of the same make: days, their trades and their images,
// each in a store of its own. A day comes once in the Journal; it may be tested many times.
export const BOOKS = [
  { journals: 'journals', trades: 'trades', images: 'images', oneADay: true },
  { journals: 'backtests', trades: 'backtestTrades', images: 'backtestImages', oneADay: false },
];
const ROLES = ['journals', 'trades', 'images'];
export const bookOf = (store) => BOOKS.find((book) => ROLES.some((role) => book[role] === store));
/** 'journals', 'trades' or 'images', whichever book the store is in; otherwise undefined. */
export const roleOf = (store) => ROLES.find((role) => BOOKS.some((book) => book[role] === store));

// In the order they are sent to an account: nothing before the day it belongs to.
export const EVERYTHING = [...BOOKS.flatMap((book) => ROLES.map((role) => book[role])), 'tags', 'transactions', 'settings'];

export const isId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200;
/** As the trades and the images of a day stand. */
export const inOrder = (a, b) => a.order - b.order || a.createdAt - b.createdAt;

/** Trades or images by the id of their day. */
export function grouped(records) {
  const groups = new Map();
  for (const record of records) {
    if (groups.has(record.journalId)) groups.get(record.journalId).push(record);
    else groups.set(record.journalId, [record]);
  }
  return groups;
}

const SHORT = 200;
const LONG = 20000;
const PAGE = 200000;
const PAGE_PARTS = 2000;
const MOST = 100; // entries in a list

const LABELS = { pnlCents: 'P&L', amountCents: 'amount', r: 'R', tradeId: 'trade' };

export function invalid(field, message) {
  return new DataError('invalid', message, { field });
}

/** The name of a field as it is said: 'P&L', 'Draw'. */
export function named(field) {
  const key = field.split('.').at(-1);
  const label = LABELS[key] ?? key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
  return label[0].toUpperCase() + label.slice(1);
}

const field = (blank, clean) => ({ blank: () => structuredClone(blank), clean });

// room: how many times the usual length is let through, see amend() in store.js.
const text = (most) => field('', (value, name, room = 1) => {
  if (value === null) return '';
  if (typeof value !== 'string') throw invalid(name, `${named(name)} must be text.`);
  if (value.length > most * room) {
    throw invalid(name, `${named(name)} is too long: ${most.toLocaleString('en-US')} characters at most.`);
  }
  return value;
});

const words = field([], (value, name) => {
  if (!Array.isArray(value)) throw invalid(name, `${named(name)} must be a list.`);
  if (value.length > MOST) throw invalid(name, `${named(name)}: ${MOST} at most.`);
  const kept = new Map();
  for (const entry of value) {
    if (typeof entry !== 'string') throw invalid(name, `${named(name)} must be a list of words.`);
    const word = short.clean(entry, name).trim();
    if (word && !kept.has(tagKey(word))) kept.set(tagKey(word), word);
  }
  return [...kept.values()];
});

// signed: an R, which may also be written as it is shown here: '+2.00R'.
const decimal = (signed) => field('', (value, name) => {
  if (value === null) return '';
  if (typeof value !== 'string') throw invalid(name, `${named(name)} must be text.`);
  let typed = plainDashes(value.trim());
  if (signed) typed = typed.replace(/^\+(?=[\d.])/, '').replace(/([\d.])\s*R$/i, '$1');
  if (!typed) return '';
  const plain = /^-?(\d+|\d{1,3}(,\d{3})+)?(\.\d*)?$/.test(typed) && /\d/.test(typed);
  if (!plain || typed.length > 40 || (!signed && typed[0] === '-')) {
    throw invalid(name, `${named(name)} must be a plain number${signed ? '' : ', without a sign'}.`);
  }
  return typed.replaceAll(',', '');
});

const money = field(null, (value, name) => {
  if (value === null) return null;
  if (!Number.isSafeInteger(value)) throw invalid(name, `${named(name)} must be an amount of money.`);
  if (Math.abs(value) > MONEY_LIMIT) throw invalid(name, `${named(name)} is too large.`);
  return value || 0; // never minus zero
});

const amount = field(null, (value, name) => {
  if (!(money.clean(value, name) > 0)) throw invalid(name, 'The amount must be above zero.');
  return value;
});

const day = field(null, (value, name) => {
  if (!isDate(value)) throw invalid(name, 'That is not a day in the calendar.');
  return value;
});

// What was written on a day, in order: { text } and { image: id }. Null until something is, which
// is also how days from before there was a page are told apart.
const page = field(null, (value, name, room = 1) => {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > PAGE_PARTS * room) throw invalid(name, 'The page is too long.');
  let length = 0;
  const parts = value.map((part) => {
    if (typeof part?.image === 'string' && part.image && part.image.length <= SHORT) return { image: part.image };
    if (typeof part?.text !== 'string') throw invalid(name, 'The page holds something that cannot be stored.');
    length += part.text.length;
    return { text: part.text };
  });
  if (length > PAGE * room) throw invalid(name, `The page is too long: ${PAGE.toLocaleString('en-US')} characters at most.`);
  return parts;
});

const place = field(0, (value, name) => {
  if (!Number.isSafeInteger(value) || value < 0) throw invalid(name, 'The order must be a whole number.');
  return value;
});

const oneOf = (choices, blank = null) => field(blank, (value, name) => {
  if (!choices.includes(value)) throw invalid(name, `Choose one of the listed options for ${named(name).toLowerCase()}.`);
  return value;
});

const group = (fields) => ({
  fields, blank: () => blank(fields), clean: (value, name, room) => clean(fields, value, `${name}.`, room),
});

const short = text(SHORT);
const long = text(LONG);
const all = (names, kind) => Object.fromEntries(names.map((name) => [name, kind]));

export const JOURNAL = {
  date: day,
  pnlCents: money,
  page,
  sessions: words,
  instruments: words,
  notes: long,
  tags: words,
  premarket: group(all(['bias', 'bullish', 'bearish', 'draw', 'delivery', 'levels'], long)),
  actual: group(all(['happened', 'playedOut', 'targets', 'differences'], long)),
  ...all(['hypothetical', 'missed', 'violations'], long),
};

// The day tested may be left out: what was found is what matters.
export const BACKTEST = { ...JOURNAL, date: field(null, (value, name) => (value === null ? null : day.clean(value, name))) };

export const TRADE = {
  order: place,
  instrument: short,
  direction: oneOf(['long', 'short', ''], ''),
  ...all(['entry', 'stop', 'target', 'exit', 'size'], decimal(false)),
  pnlCents: money,
  r: decimal(true),
  session: short,
  ...all(['setup', 'trigger', 'confluences', 'management', 'quality', 'mistakes', 'notes'], long),
  tags: words,
  hypothetical: long,
};

export const IMAGE = {
  kind: oneOf([...IMAGE_KINDS.map(([value]) => value), 'page']),
  caption: short,
};

export const TRANSACTION = {
  type: oneOf(['expense', 'income']),
  description: short,
  amountCents: amount,
  date: day,
  category: short,
  notes: long,
};

export const SETTINGS = {
  startingBalanceCents: field(null, (value, name) => { // before the first day in the Journal
    if (value !== null && !(money.clean(value, name) > 0)) throw invalid(name, 'The starting balance must be above zero.');
    return value;
  }),
};

export function tagKey(name) {
  return name.normalize('NFC').trim().toLowerCase();
}

export function cleanTag(name) {
  const tag = typeof name === 'string' ? short.clean(name, 'name').trim() : '';
  if (!tag) throw invalid('name', 'Give the tag a name.');
  return tag;
}

function blank(fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, kind]) => [key, kind.blank()]));
}

// The part of a record that was given, checked. Keys left undefined are as good as absent.
export function clean(fields, given, path = '', room = 1) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) {
    throw invalid(path.slice(0, -1) || null, 'Expected a set of fields.');
  }
  const out = {};
  for (const key of Object.keys(given)) {
    if (given[key] === undefined) continue;
    if (!Object.hasOwn(fields, key)) throw invalid(path + key, `“${path + key}” cannot be set here.`);
    out[key] = fields[key].clean(given[key], path + key, room);
  }
  return out;
}

// A patch laid over a record; groups such as premarket merge by key.
export function merge(fields, record, patch) {
  const next = { ...record };
  for (const [key, value] of Object.entries(patch)) {
    next[key] = fields[key].fields ? { ...record[key], ...value } : value;
  }
  return next;
}

// A whole record out of the fields given: the rest blank, and those without a blank insisted on.
export function complete(fields, given, required = []) {
  const patch = clean(fields, given);
  for (const key of required) if (!Object.hasOwn(patch, key)) fields[key].clean(null, key);
  return merge(fields, blank(fields), patch);
}

export function checkCategory({ type, category }) {
  const choices = type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
  if (!choices.includes(category)) {
    throw invalid('category', `Choose a category for ${type === 'expense' ? 'an expense' : 'income'}.`);
  }
}
