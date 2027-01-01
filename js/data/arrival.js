// Whether everything the account holds has come into this browser yet. Until it has, what is missing
// here says nothing, and no page may show it as an empty one. js/account/sync.js does the bringing.

import { ask, read, subscribe } from './database.js';
import { account, onAccount } from './whose.js';

/** In 'meta', while the records of an account are brought in for the first time: { key, until, step, rev }. */
export const BRINGING = 'bringing';

/** store as in database.js; meta and synced are open. A browser from before this was noted has a cursor, or has seen records. */
export const isArriving = async (store) => Boolean(await ask(store('meta').getKey(BRINGING)))
  || ((await ask(store('meta').getKey('cursor'))) === undefined && !(await ask(store('synced').count())));

let hindrance = null; // what the last try ended with: 'offline', 'trouble' or 'signed-out'
const listeners = new Set();

/** For sync.js: what stands in the way, or null. */
export function hinder(what) {
  if (what === hindrance) return;
  hindrance = what;
  for (const listener of [...listeners]) listener();
}
onAccount(() => hinder(null));

/** Resolves to null once all is here, which it always is without an account; until then 'coming', or what stands in the way. */
export async function arrival() {
  if (!account || !(await read(['meta', 'synced'], isArriving))) return null;
  return hindrance ?? 'coming';
}

/** listener() whenever arrival() may have another answer, in this tab or another. */
export function onArrival(listener) {
  const stop = subscribe(({ store }) => store === 'meta' && listener());
  listeners.add(listener);
  return () => {
    stop();
    listeners.delete(listener);
  };
}

/** what: 'journal', 'backtests', 'records'. */
export function arrivalWords(state, what) {
  return {
    coming: `Bringing your ${what} in…`,
    'signed-out': `Your ${what} could not be brought in yet. Sign in again to carry on.`,
  }[state] ?? `Your ${what} could not be brought in yet. It is tried again by itself, as soon as possible.`;
}
