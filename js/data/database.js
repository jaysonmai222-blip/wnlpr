// The connection to IndexedDB, transactions, and word of changes to this tab and the others.

import { DataError } from './errors.js';
import { EVERYTHING, MIGRATIONS } from './schema.js';
import { account, databaseOf, isVisitor, onAccount } from './whose.js';

export const OUTBOX = 'outbox'; // what the account has not been told yet: { key: [store, id], mark }
export const BASES = 'bases'; // beside it, for a record that was changed: { key, data }, as the account last had it

/** A record without an image's bytes, which travel apart from it and never change. */
export const bare = ({ bytes, ...record }) => record;

const unavailable = (cause) => new DataError('unavailable',
  'This browser is not letting Aevum keep records. Private windows and blocked site data can cause this.',
  { cause });

let opening = null;
let asked = false;

function connect() {
  if (!opening) {
    const mine = openDatabase(databaseOf(account), () => { if (opening === mine) opening = null; });
    opening = mine;
    mine.catch(() => { if (opening === mine) opening = null; });
  }
  return opening;
}

/** onclose() is called when the connection ends without having been asked to. */
export function openDatabase(name, onclose) {
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(name, MIGRATIONS.length);
    } catch (error) {
      reject(unavailable(error));
      return;
    }
    let late = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      for (const step of MIGRATIONS.slice(oldVersion)) step(request.result, request.transaction);
    };
    request.onblocked = () => {
      late = true;
      reject(new DataError('unavailable',
        'An older version of Aevum is open in another tab. Close that tab and try again.'));
    };
    request.onerror = () => {
      if (request.error?.name === 'VersionError') {
        reject(new DataError('unavailable', 'Aevum has been updated. Reload this page to carry on.',
          { cause: request.error }));
      } else {
        reject(readable(request.error));
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (late) {
        db.close();
        return;
      }
      db.onversionchange = () => { // a newer version in another tab is waiting for us
        db.close();
        onclose?.();
      };
      db.onclose = () => onclose?.(); // the browser cleared the site's data
      resolve(db);
    };
  });
}

function readable(error) {
  if (error instanceof DataError) return error;
  if (error?.name === 'QuotaExceededError') {
    return new DataError('full', 'There is no room left to save this. Free some space on this device or remove some images.',
      { cause: error });
  }
  if (error === null || error instanceof DOMException) return unavailable(error);
  // A fault of ours. Its words mean nothing to whoever reads them on the page.
  console.error('AEVUM: the records could not be used.', error);
  return new DataError('unexpected', 'Something went wrong. Try again.', { cause: error });
}

// Without this the browser may clear the journal when the disk runs low.
function askToStay() {
  if (asked) return;
  asked = true;
  globalThis.navigator?.storage?.persist?.().catch(() => {});
}

// A request as a promise. A failure does not end the transaction by itself: whoever asked may
// want to look at why, and an error nobody catches ends it in write().
export function ask(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = (event) => {
      event.preventDefault();
      reject(request.error);
    };
  });
}

/** Every record of a store, one at a time, so that not all of them are in memory at once. visit() may not wait for anything. */
export function each(store, visit) {
  return new Promise((resolve, reject) => {
    const request = store.openCursor();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve();
        return;
      }
      try {
        visit(cursor.value);
        cursor.continue();
      } catch (error) {
        reject(error);
      }
    };
  });
}

// Runs `work(store, changed)` in one transaction and resolves once it is really finished. Work may
// await nothing but its own requests, or the transaction closes underneath it.
async function run(mode, names, work) {
  const who = account;
  let tx;
  try {
    tx = (await connect()).transaction(names, mode);
  } catch (error) {
    if (error?.name !== 'InvalidStateError') throw readable(error);
    if (mode === 'readwrite' && account?.id !== who?.id) { // signed out or in meanwhile: this belongs elsewhere
      throw new DataError('signed-out', 'Sign in to save your data.');
    }
    opening = null; // the connection closed between two calls
    try {
      tx = (await connect()).transaction(names, mode);
    } catch (again) {
      throw readable(again);
    }
  }
  const finished = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  finished.catch(() => {}); // looked at below
  const changes = [];
  let value;
  try {
    value = await work((name) => tx.objectStore(name), (change) => changes.push(change));
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // It had already ended by itself.
    }
    await finished.catch(() => {});
    throw readable(error?.name === 'AbortError' && tx.error ? tx.error : error);
  }
  try {
    await finished;
  } catch (error) {
    throw readable(error);
  }
  announce(changes);
  return value;
}

export const read = (names, work) => run('readonly', names, work);

// Signed in, every record written or deleted is noted in the same transaction, so that nothing can
// be stored here and forgotten there.
function noting(store) {
  const seen = new Map();
  const note = (name, key) => store(OUTBOX).put({ key: [name, key], mark: crypto.getRandomValues(new Uint32Array(2)).join() });
  // Before the first change since it was last the same as in the account. Asked for ahead of the change
  // itself, and requests are answered in turn, so this is the record as it was. If it cannot be kept,
  // the transaction fails as a whole. A deletion needs none: it is never merged with anything.
  const remember = (name, real, key) => {
    const known = store(OUTBOX).getKey([name, key]);
    const before = real.get(key);
    before.onsuccess = () => {
      if (known.result === undefined && before.result) store(BASES).put({ key: [name, key], data: bare(before.result) });
    };
  };
  return (name) => {
    if (!seen.has(name)) {
      const real = store(name);
      const idOf = (record) => record[real.keyPath];
      seen.set(name, {
        get: (key) => real.get(key),
        getAll: (...range) => real.getAll(...range),
        getKey: (key) => real.getKey(key),
        index: (key) => real.index(key),
        add: (record) => { note(name, idOf(record)); return real.add(record); },
        put: (record) => {
          remember(name, real, idOf(record));
          note(name, idOf(record));
          return real.put(record);
        },
        delete: (key) => { note(name, key); return real.delete(key); },
      });
    }
    return seen.get(name);
  };
}

export const write = async (names, work) => {
  if (isVisitor()) throw new DataError('signed-out', 'Sign in to save your data.');
  askToStay();
  if (!account) return run('readwrite', names, work);
  return run('readwrite', [...names, OUTBOX, BASES], (store, changed) => work(noting(store), changed));
};

/** For what comes from the account, and must not be sent back to it. */
export const writeQuietly = async (names, work) => {
  if (!account) throw new DataError('signed-out', 'Sign in to save your data.');
  return run('readwrite', names, work);
};

const listeners = new Set();
let channel;

function openChannel() {
  if (channel === undefined) {
    channel = globalThis.BroadcastChannel ? new BroadcastChannel(databaseOf(account)) : null;
    if (channel) channel.onmessage = ({ data }) => data.forEach(tell);
  }
  return channel;
}

function tell(change) {
  for (const listener of [...listeners]) {
    try {
      listener(change);
    } catch (error) {
      reportError(error); // one broken listener must not look like a failed save
    }
  }
}

function announce(changes) {
  if (!changes.length) return;
  openChannel()?.postMessage(changes);
  changes.forEach(tell);
}

export function subscribe(listener) {
  openChannel();
  const own = (change) => listener(change); // so that the same function can subscribe twice
  listeners.add(own);
  return () => listeners.delete(own);
}

// Someone signed in: from here on it is their database, and every page reads again.
onAccount(() => {
  opening?.then((db) => db.close(), () => {});
  opening = null;
  channel?.close();
  channel = undefined;
  if (listeners.size) openChannel();
  for (const store of EVERYTHING) tell({ store, id: null });
});
