// Everything the visitor records, kept in their own browser and, signed in, copied to their account. The contract is in docs/PLATFORM.md.
// Whatever depends on what is stored is checked inside the transaction that writes, so two quick
// saves or two open tabs can never undo each other.

import { joinPages } from '../account/merge.js';
import { ask, read, subscribe, write } from './database.js';
import { DataError } from './errors.js';
import { fromBase64, readPicture, toBase64 } from './pictures.js';
import { dayResult } from './results.js';
import {
  IMAGE, JOURNAL, TRADE, TRANSACTION, checkCategory, clean, cleanTag, complete, invalid, merge, tagKey,
} from './schema.js';

export { DataError, subscribe };
export { EXPENSE_CATEGORIES, IMAGE_KINDS, INCOME_CATEGORIES } from './schema.js';

export const EVERYTHING = ['journals', 'trades', 'images', 'tags', 'transactions'];
const NOUNS = { journals: 'journal', trades: 'trade', images: 'image', transactions: 'transaction' };

const isId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200;
const missing = (name) => new DataError('missing', `That ${NOUNS[name]} no longer exists.`);

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // Absent when the site is opened over plain http.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function stamped(record, id = newId()) {
  const now = Date.now();
  return { id, ...record, createdAt: now, updatedAt: now };
}

// Later than before even when the clock is not, since an import goes by this.
const touched = (record) => ({ ...record, updatedAt: Math.max(Date.now(), record.updatedAt + 1) });

async function find(store, name, id) {
  const record = isId(id) ? await ask(store(name).get(id)) : null;
  if (!record) throw missing(name);
  return record;
}

const getOne = (name, id) => read([name], async (store) => (
  isId(id) ? (await ask(store(name).get(id))) ?? null : null));

// The unique index decides who has a date, however many presses or tabs are after it.
async function saveJournal(store, method, journal) {
  try {
    await ask(store('journals')[method](journal));
  } catch (error) {
    if (error?.name !== 'ConstraintError') throw error;
    const id = await ask(store('journals').index('date').getKey(journal.date));
    throw new DataError('duplicate', 'There is already a journal for that day.', { field: 'date', id });
  }
}

async function nextPlace(store, name, journalId) {
  const range = IDBKeyRange.bound([journalId], [journalId, []]);
  const last = await ask(store(name).index('place').openKeyCursor(range, 'prev'));
  return last ? last.key[1] + 1 : 0;
}

async function removeBy(store, name, index, id) {
  const keys = await ask(store(name).index(index).getAllKeys(id));
  await Promise.all(keys.map((key) => ask(store(name).delete(key))));
  return keys.length;
}

const inOrder = (a, b) => a.order - b.order || a.createdAt - b.createdAt;

async function amend(name, fields, id, patch, check) {
  const given = clean(fields, patch);
  return write([name], async (store, changed) => {
    const current = await find(store, name, id);
    if (!Object.keys(given).length) return current;
    const next = touched(merge(fields, current, given));
    check?.(next, current);
    if (name === 'journals') await saveJournal(store, 'put', next);
    else await ask(store(name).put(next));
    changed({ store: name, id, ...(next.journalId && { journalId: next.journalId }) });
    return next;
  });
}

export const journals = {
  list: () => read(['journals', 'trades'], async (store) => {
    const [days, trades] = await Promise.all([
      ask(store('journals').getAll()), ask(store('trades').getAll()),
    ]);
    const byJournal = Map.groupBy ? Map.groupBy(trades, (trade) => trade.journalId) : grouped(trades);
    return days
      .map((journal) => ({ ...journal, result: dayResult(journal, byJournal.get(journal.id)) }))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }),

  get: (id) => getOne('journals', id),

  byDate: (date) => read(['journals'], async (store) => (
    typeof date === 'string' ? (await ask(store('journals').index('date').get(date))) ?? null : null)),

  async create(fields) {
    const journal = stamped(complete(JOURNAL, fields, ['date']));
    return write(['journals'], async (store, changed) => {
      await saveJournal(store, 'add', journal);
      changed({ store: 'journals', id: journal.id });
      return journal;
    });
  },

  // seen: the page that patch.page was written on. If another tab or device has stored a different one
  // since, what only that one says is added, instead of being written over.
  update: (id, patch, { seen } = {}) => amend('journals', JOURNAL, id, patch, (next, current) => {
    if (seen === undefined || !patch.page || !current.page) return;
    if (JSON.stringify(current.page) !== JSON.stringify(seen)) next.page = joinPages(next.page, current.page);
  }),

  remove: (id) => write(['journals', 'trades', 'images'], async (store, changed) => {
    if (!isId(id) || !(await ask(store('journals').getKey(id)))) return;
    await ask(store('journals').delete(id));
    changed({ store: 'journals', id });
    for (const name of ['trades', 'images']) {
      if (await removeBy(store, name, 'journalId', id)) changed({ store: name, id: null, journalId: id });
    }
  }),
};

function grouped(trades) {
  const groups = new Map();
  for (const trade of trades) {
    if (groups.has(trade.journalId)) groups.get(trade.journalId).push(trade);
    else groups.set(trade.journalId, [trade]);
  }
  return groups;
}

export const trades = {
  list: (journalId) => read(['trades'], async (store) => (
    isId(journalId) ? (await ask(store('trades').index('journalId').getAll(journalId))).sort(inOrder) : [])),

  async create(journalId, fields = {}) {
    const trade = stamped({ journalId, ...complete(TRADE, fields) });
    return write(['journals', 'trades'], async (store, changed) => {
      await find(store, 'journals', journalId);
      if (fields.order === undefined) trade.order = await nextPlace(store, 'trades', journalId);
      await ask(store('trades').add(trade));
      changed({ store: 'trades', id: trade.id, journalId });
      return trade;
    });
  },

  update: (id, patch) => amend('trades', TRADE, id, patch),

  remove: (id) => write(['trades', 'images'], async (store, changed) => {
    const trade = isId(id) ? await ask(store('trades').get(id)) : null;
    if (!trade) return;
    const { journalId } = trade;
    await ask(store('trades').delete(id));
    changed({ store: 'trades', id, journalId });
    if (await removeBy(store, 'images', 'tradeId', id)) changed({ store: 'images', id: null, journalId });
  }),
};

// As the pages see it: a Blob in place of the stored bytes.
function shown({ bytes, ...image }) {
  return { ...image, blob: bytes ? new Blob([bytes], { type: image.type }) : null };
}
const isHere = ({ bytes }) => Boolean(bytes); // from another device, the bytes come after the record

export const images = {
  // coming: also those whose bytes are still on their way here, with null for a blob.
  list: ({ journalId, tradeId, coming = false } = {}) => read(['images'], async (store) => {
    if (!isId(journalId)) return [];
    const found = await ask(store('images').index('journalId').getAll(journalId));
    return found.filter((image) => (coming || isHere(image)) && (tradeId === undefined || image.tradeId === tradeId)).sort(inOrder).map(shown);
  }),

  async add({ journalId, tradeId = null, kind, caption, file }) {
    const fields = complete(IMAGE, { kind, caption }, ['kind']);
    const picture = await readPicture(file); // before the transaction, which would not wait for it
    const image = stamped({ journalId, tradeId, ...fields, order: 0, ...picture });
    return write(['journals', 'trades', 'images'], async (store, changed) => {
      await find(store, 'journals', journalId);
      if (tradeId !== null) {
        const trade = await find(store, 'trades', tradeId);
        if (trade.journalId !== journalId) throw invalid('tradeId', 'That trade belongs to another journal.');
      }
      image.order = await nextPlace(store, 'images', journalId);
      await ask(store('images').add(image));
      changed({ store: 'images', id: image.id, journalId });
      return shown(image);
    });
  },

  update: async (id, patch) => shown(await amend('images', IMAGE, id, patch)),

  // The images named share out the places they already hold, so any others stay where they are.
  async reorder(ids) {
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) {
      throw invalid('ids', 'Each image can be placed only once.');
    }
    if (!ids.length) return;
    await write(['images'], async (store, changed) => {
      const found = [];
      for (const id of ids) found.push(await find(store, 'images', id));
      const [{ journalId }] = found;
      if (found.some((image) => image.journalId !== journalId)) {
        throw invalid('ids', 'Those images belong to different journals.');
      }
      let last = -1;
      const places = found.map((image) => image.order).sort((a, b) => a - b)
        .map((order) => { last = Math.max(order, last + 1); return last; });
      let moved = false;
      for (const [i, image] of found.entries()) {
        if (image.order === places[i]) continue;
        moved = true;
        await ask(store('images').put(touched({ ...image, order: places[i] })));
      }
      if (moved) changed({ store: 'images', id: null, journalId });
    });
  },

  remove: (id) => write(['images'], async (store, changed) => {
    const image = isId(id) ? await ask(store('images').get(id)) : null;
    if (!image) return;
    await ask(store('images').delete(id));
    changed({ store: 'images', id, journalId: image.journalId });
  }),
};

export const tags = {
  list: () => read(['tags'], async (store) => (await ask(store('tags').getAll()))
    .map((tag) => tag.name)
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))),

  // Resolves to the name as it is listed: 'amd' gives 'AMD'.
  async add(given) {
    const name = cleanTag(given);
    const key = tagKey(name);
    return write(['tags'], async (store, changed) => {
      const existing = await ask(store('tags').get(key));
      if (existing) return existing.name;
      await ask(store('tags').add({ key, name }));
      changed({ store: 'tags', id: name });
      return name;
    });
  },

  // Only from the list: records that use it keep it.
  async remove(given) {
    const key = tagKey(cleanTag(given));
    await write(['tags'], async (store, changed) => {
      const existing = await ask(store('tags').get(key));
      if (!existing) return;
      await ask(store('tags').delete(key));
      changed({ store: 'tags', id: existing.name });
    });
  },
};

const NEEDED = ['type', 'amountCents', 'date'];

export const transactions = {
  list: () => read(['transactions'], async (store) => (await ask(store('transactions').getAll()))
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : (a.date < b.date ? 1 : -1)))),

  // A form that sends the id it made up can be submitted twice and still record one payment.
  async create({ id, ...fields } = {}) {
    if (id !== undefined && !isId(id)) throw invalid('id', 'That is not a usable id.');
    const transaction = stamped(complete(TRANSACTION, fields, NEEDED), id);
    checkCategory(transaction);
    return write(['transactions'], async (store, changed) => {
      const existing = await ask(store('transactions').get(transaction.id));
      if (existing) return existing;
      await ask(store('transactions').add(transaction));
      changed({ store: 'transactions', id: transaction.id });
      return transaction;
    });
  },

  update: (id, patch) => amend('transactions', TRANSACTION, id, patch, checkCategory),

  remove: (id) => write(['transactions'], async (store, changed) => {
    if (!isId(id) || !(await ask(store('transactions').getKey(id)))) return;
    await ask(store('transactions').delete(id));
    changed({ store: 'transactions', id });
  }),
};

const FORMAT = 1; // of the backup file

export async function exportAll() {
  const found = await read(EVERYTHING, (store) => Promise.all(
    EVERYTHING.map((name) => ask(store(name).getAll())),
  ));
  if (!found[EVERYTHING.indexOf('images')].every(isHere)) {
    throw new DataError('unavailable', 'Some images are still arriving from your account. Try again in a moment.');
  }
  // Each record is a piece of its own, since one string cannot hold every image.
  const parts = [`{"app":"aevum","version":${FORMAT},"exportedAt":${JSON.stringify(new Date().toISOString())}`];
  for (const [i, name] of EVERYTHING.entries()) {
    parts.push(`,\n"${name}":[`);
    for (const [n, record] of found[i].entries()) {
      let out = record;
      if (name === 'tags') out = record.name;
      if (name === 'images') {
        const { bytes, ...rest } = record;
        out = { ...rest, data: toBase64(bytes) };
      }
      parts.push(`${n ? ',' : ''}\n${JSON.stringify(out)}`);
    }
    parts.push(']');
  }
  parts.push('}\n');
  return new Blob(parts, { type: 'application/json' });
}

async function parseBackup(file) {
  let backup;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    throw invalid('file', 'That file is not an Aevum backup, or it is damaged.');
  }
  if (backup?.app !== 'aevum' || !Number.isInteger(backup.version) || backup.version < 1) {
    throw invalid('file', 'That file is not an Aevum backup.');
  }
  if (backup.version > FORMAT) {
    throw invalid('file', 'That backup was made by a newer version of Aevum. Reload this page and try again.');
  }
  for (const name of EVERYTHING) {
    if (!Array.isArray(backup[name])) throw invalid('file', 'That backup is incomplete.');
  }
  return backup;
}

// Takes apart one record from a backup: what the store adds, and the fields a visitor could set.
function checkRecord(name, record, fields, required) {
  if (record === null || typeof record !== 'object') throw invalid(name, 'That backup holds a damaged record.');
  const { id, createdAt, updatedAt, ...rest } = record;
  if (!isId(id) || ![createdAt, updatedAt].every((time) => Number.isSafeInteger(time) && time >= 0)) {
    throw invalid(name, 'That backup holds a damaged record.');
  }
  return { id, ...complete(fields, rest, required), createdAt, updatedAt };
}

async function checkBackup(backup) {
  const damaged = (name) => invalid(name, `That backup holds ${NOUNS[name]}s that do not fit together.`);
  const unique = (name, records) => {
    const byId = new Map(records.map((record) => [record.id, record]));
    if (byId.size !== records.length) throw damaged(name);
    return byId;
  };

  const days = unique('journals', backup.journals.map((r) => checkRecord('journals', r, JOURNAL, ['date'])));
  if (new Set([...days.values()].map((journal) => journal.date)).size !== days.size) throw damaged('journals');

  const deals = unique('trades', backup.trades.map((record) => {
    const { journalId, ...rest } = record ?? {};
    if (!days.has(journalId)) throw damaged('trades');
    return { ...checkRecord('trades', rest, TRADE), journalId };
  }));

  const pictures = [];
  for (const record of backup.images) {
    const { journalId, tradeId = null, order, data, type, width, height, ...rest } = record ?? {};
    if (!days.has(journalId) || (tradeId !== null && deals.get(tradeId)?.journalId !== journalId)
      || !Number.isSafeInteger(order) || order < 0) throw damaged('images');
    const image = checkRecord('images', rest, IMAGE, ['kind']);
    pictures.push({ ...image, journalId, tradeId, order, ...await readPicture(new Blob([fromBase64(data)])) });
  }
  unique('images', pictures);

  const payments = unique('transactions', backup.transactions.map((record) => {
    const payment = checkRecord('transactions', record, TRANSACTION, NEEDED);
    checkCategory(payment);
    return payment;
  }));
  return { days, deals, pictures, payments, names: backup.tags.map(cleanTag) };
}

export async function importAll(file) {
  if (!(file instanceof Blob)) throw invalid('file', 'Choose a backup file.');
  const { days, deals, pictures, payments, names } = await checkBackup(await parseBackup(file));

  return write(EVERYTHING, async (store, changed) => {
    const count = { added: 0, updated: 0, skipped: 0 };
    const touchedStores = new Set();

    const put = async (name, record, existing) => {
      await ask(store(name).put(record));
      count[existing ? 'updated' : 'added'] += 1;
      touchedStores.add(name);
    };
    const mergeIn = async (name, record) => {
      const existing = await ask(store(name).get(record.id));
      const moved = existing && existing.journalId !== record.journalId;
      if (moved || (existing && record.updatedAt <= existing.updatedAt)) count.skipped += 1;
      else await put(name, record, existing);
    };

    // Journals first. One that would take a day from another journal here stays out, and by staying
    // out keeps its own day, which may in turn keep out the next: so round again until it settles.
    const here = new Map((await ask(store('journals').getAll())).map((journal) => [journal.id, journal]));
    const coming = new Map([...days].filter(([id, journal]) => (
      !here.has(id) || journal.updatedAt > here.get(id).updatedAt)));
    const refused = new Set();
    for (let settled = false; !settled;) {
      settled = true;
      const taken = new Set([...here.values()].filter(({ id }) => !coming.has(id)).map(({ date }) => date));
      for (const [id, journal] of coming) {
        if (!taken.has(journal.date)) continue;
        coming.delete(id);
        refused.add(id);
        settled = false;
      }
    }
    // All out before any goes in, or two that trade days would collide on the way.
    for (const id of coming.keys()) if (here.has(id)) await ask(store('journals').delete(id));
    for (const [id, journal] of days) {
      if (coming.has(id)) await put('journals', journal, here.has(id));
      else count.skipped += 1;
    }

    for (const trade of deals.values()) {
      if (refused.has(trade.journalId)) count.skipped += 1;
      else await mergeIn('trades', trade);
    }
    for (const image of pictures) {
      const trade = image.tradeId && await ask(store('trades').get(image.tradeId));
      const orphan = image.tradeId && trade?.journalId !== image.journalId;
      if (refused.has(image.journalId) || orphan) count.skipped += 1;
      else await mergeIn('images', image);
    }
    for (const payment of payments.values()) await mergeIn('transactions', payment);

    // Tags are only a list of suggestions, so they are not counted.
    for (const name of names) {
      const key = tagKey(name);
      if (await ask(store('tags').getKey(key))) continue;
      await ask(store('tags').add({ key, name }));
      touchedStores.add('tags');
    }
    for (const name of touchedStores) changed({ store: name, id: null });
    return count;
  });
}
