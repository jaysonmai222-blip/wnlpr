// What was typed and is not a record: a number with a letter in it, a text that is too long, a payment
// half filled in. It is kept in this tab, through a reload, until it is put right, saved or let go, and
// never reaches the records. It belongs to whoever wrote it and goes when somebody else is signed in.

import { account, databaseOf, onAccount } from './whose.js';

const KEY = 'aevum-drafts';

let whose = databaseOf(account);
let all = {}; // name -> { field: value }. This is what counts; the stored copy is for a reload.

function write() {
  try {
    if (Object.keys(all).length) sessionStorage.setItem(KEY, JSON.stringify({ whose, all }));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Blocked or full: they last as long as the page does.
  }
}

try {
  const stored = JSON.parse(sessionStorage.getItem(KEY));
  if (stored?.whose === whose) all = stored.all ?? {};
  else if (stored) write(); // somebody else's
} catch {
  // Blocked, or not ours.
}

onAccount(() => {
  if (databaseOf(account) === whose) return;
  whose = databaseOf(account);
  all = {};
  write();
});

/** The drafts under one name, such as 'trade:<id>': one for each field. */
export function draftsOf(name) {
  /** fields: everything there is to keep from now on. */
  function replace(fields) {
    if (Object.keys(fields).length) all[name] = fields;
    else if (!Object.hasOwn(all, name)) return;
    else delete all[name];
    write();
  }
  const now = () => (Object.hasOwn(all, name) ? all[name] : {});
  return {
    get any() { return Object.hasOwn(all, name); },
    all: now,
    read: (field) => now()[field],
    keep: (field, value) => replace({ ...now(), [field]: value }),
    drop(field) {
      const { [field]: old, ...rest } = now();
      if (old !== undefined) replace(rest);
    },
    replace,
    clear: () => replace({}),
    /** To the record that took the place of this one. */
    moveTo(other) {
      if (!Object.hasOwn(all, name)) return;
      all[other] = all[name];
      replace({});
    },
  };
}
