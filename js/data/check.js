// What the account sends is looked at before it goes among the records here: one that the pages or the
// indexes cannot read would stop everything after it. Only its shape counts. Texts put together from two
// devices may be longer than can be typed, older records may lack a field, newer ones have more.

import { BACKTEST, IMAGE, JOURNAL, SETTINGS, TRADE, TRANSACTION, roleOf } from './schema.js';

const FIELDS = {
  journals: JOURNAL, trades: TRADE, images: IMAGE, backtests: BACKTEST, backtestTrades: TRADE, backtestImages: IMAGE,
  transactions: TRANSACTION, settings: SETTINGS,
};
const OPEN = ['direction', 'kind']; // a later version may know more of them

export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value) => typeof value === 'string' && value !== '';
function insist(holds, name) {
  if (!holds) throw new Error(`its ${name} cannot be read`);
}

// The beginning of a text or list says what it is, whatever its length.
const beginning = (value) => (typeof value === 'string' ? value.slice(0, 200)
  : Array.isArray(value) ? value.slice(0, 100).map(beginning) : value);

/** The fields as they are, with a blank in place of a missing text, list or group. Throws if one is of the wrong kind. */
function readable(fields, given) {
  const filled = {};
  for (const [name, kind] of Object.entries(fields)) {
    const value = given[name];
    if (kind.fields) {
      insist(value == null || isObject(value), name);
      filled[name] = readable(kind.fields, value ?? {});
    } else if (name === 'page') {
      insist(value == null || (Array.isArray(value)
        && value.every((part) => isName(part?.image) || typeof part?.text === 'string')), name);
    } else if (value == null && kind.blank() !== null) filled[name] = kind.blank();
    else if (OPEN.includes(name)) insist(typeof value === 'string', name);
    else kind.clean(beginning(value ?? null), name);
  }
  return { ...given, ...filled };
}

function readRecord({ store, id, data }) {
  insist(isObject(data), 'content');
  if (store === 'tags') {
    insist(data.key === id, 'key');
    insist(isName(data.name), 'name');
    return data;
  }
  insist(data.id === id, 'id');
  const next = readable(FIELDS[store], data);
  for (const name of ['createdAt', 'updatedAt']) {
    next[name] ??= 0;
    insist(Number.isFinite(next[name]), name);
  }
  if (['trades', 'images'].includes(roleOf(store))) {
    next.order ??= 0;
    insist(Number.isFinite(next.order), 'order');
    insist(isName(next.journalId), 'journalId');
  }
  if (roleOf(store) === 'images') {
    next.tradeId ??= null;
    insist(next.tradeId === null || isName(next.tradeId), 'tradeId');
  }
  return next;
}

const said = new Set();

/** The rows, each that cannot be read marked `aside`: it stays as it is at the account, and is passed over here. */
export function checkRows(rows) {
  const bad = [];
  const checked = rows.map((row) => {
    if (row.data === null || (row.store !== 'tags' && !FIELDS[row.store])) return row; // gone, or of a later version
    try {
      return { ...row, data: readRecord(row) };
    } catch (error) {
      const name = `${row.store} ${row.id}: ${error.message}`;
      if (!said.has(name)) bad.push(name);
      said.add(name);
      return { ...row, data: {}, aside: true };
    }
  });
  if (bad.length) console.warn('AEVUM: the account holds something that cannot be read. It was left there, and the rest carries on.', bad);
  return checked;
}
