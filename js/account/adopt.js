// What was written in this browser before there was an account, copied into the account. The
// original is left alone until its owner removes it.

import { ask, openDatabase, write } from '../data/database.js';
import { BOOKS } from '../data/schema.js';
import { DEVICE, account } from '../data/whose.js';
import { mergeJournals, ownImages } from '../data/merge.js';

const MARK = () => `aevum-brought-${account.id}`;

async function withDevice(work) {
  const db = await openDatabase(DEVICE);
  try {
    return await work((name, method = 'getAll', ...args) => ask(db.transaction(name).objectStore(name)[method](...args)),
      (name, id) => ask(db.transaction(name).objectStore(name).index('journalId').getAll(id)));
  } finally {
    db.close();
  }
}

/** { days, payments, isNew }: isNew when some of it has not been copied into this account yet. */
export const deviceRecords = () => withDevice(async (get) => {
  const days = (await Promise.all(BOOKS.map(({ journals }) => get(journals)))).flat();
  const payments = await get('transactions');
  const stamp = [...days, ...payments].reduce((last, { updatedAt }) => Math.max(last, updatedAt), 0);
  return {
    days: days.length, payments: payments.length, stamp,
    isNew: days.length + payments.length > 0 && localStorage.getItem(MARK()) !== String(stamp),
  };
});

// One transaction a day, so that the images of a single day are in memory at a time. Safe to run
// twice: what is in the account already is only added to.
export async function bringIn() {
  const { stamp } = await deviceRecords();
  await withDevice(async (get, ofDay) => {
    for (const book of BOOKS) {
      for (const journal of await get(book.journals)) {
        const [trades, images] = [await ofDay(book.trades, journal.id), await ofDay(book.images, journal.id)];
        await write([book.journals, book.trades, book.images], async (store, changed) => {
          const there = await ask(store(book.journals).get(journal.id))
            ?? (book.oneADay ? await ask(store(book.journals).index('date').get(journal.date)) : undefined);
          const day = there ? mergeJournals(there, journal, {
            keptImages: ownImages(await ask(store(book.images).index('journalId').getAll(there.id)), there.id),
            otherImages: ownImages(images, journal.id),
          }) : journal;
          if (day !== there) await ask(store(book.journals).put(day));
          for (const [name, records] of [[book.trades, trades], [book.images, images]]) {
            for (const record of records) {
              if (await ask(store(name).getKey(record.id))) continue;
              await ask(store(name).put({ ...record, journalId: day.id }));
            }
          }
          for (const name of [book.journals, book.trades, book.images]) changed({ store: name, id: null, journalId: day.id });
        });
      }
    }
    const [payments, tags, settings] = [await get('transactions'), await get('tags'), await get('settings')];
    await write(['transactions', 'tags', 'settings'], async (store, changed) => {
      for (const payment of payments) {
        const there = await ask(store('transactions').get(payment.id));
        if (!there || payment.updatedAt > there.updatedAt) await ask(store('transactions').put(payment));
      }
      for (const tag of tags) if (!(await ask(store('tags').getKey(tag.key)))) await ask(store('tags').put(tag));
      // What the account has set already stands.
      for (const one of settings) if (!(await ask(store('settings').getKey(one.id)))) await ask(store('settings').put(one));
      changed({ store: 'transactions', id: null });
      changed({ store: 'tags', id: null });
      changed({ store: 'settings', id: null });
    });
  });
  localStorage.setItem(MARK(), String(stamp));
}

/** Takes a whole database away. Resolves once it is gone, or will be when other tabs let go of it. */
export const forget = (name) => new Promise((resolve, reject) => {
  const request = indexedDB.deleteDatabase(name);
  request.onsuccess = request.onblocked = () => resolve();
  request.onerror = () => reject(request.error);
});
