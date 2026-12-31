// Whose records this browser is showing: an account's, or those of nobody in particular. Each has
// a database of its own, so that signing in or out never mixes or overwrites anything.

import { SUPABASE } from '../config.js';

const KEY = 'aevum-account';

export const accountsOn = Boolean(SUPABASE.url);

function stored() {
  if (!accountsOn) return null;
  try {
    const { id, email } = JSON.parse(localStorage.getItem(KEY)) ?? {};
    return typeof id === 'string' && id ? { id, email: String(email ?? '') } : null;
  } catch {
    return null; // blocked, or not ours
  }
}

/** { id, email }, or null when nobody is signed in. Changes only through setAccount(). */
export let account = stored();

/** Someone who may look at everything and change nothing. */
export const isVisitor = () => accountsOn && !account;

export const DEVICE = 'aevum'; // the database of nobody in particular
export const databaseOf = (who) => (who ? `${DEVICE}-${who.id}` : DEVICE);

const listeners = new Set();
/** listener(account) is called when someone signs in here. Signing out loads the page again. */
export function onAccount(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setAccount(who) {
  account = who ? { id: who.id, email: who.email ?? '' } : null;
  if (account) localStorage.setItem(KEY, JSON.stringify(account));
  else localStorage.removeItem(KEY);
  for (const listener of [...listeners]) listener(account);
}

/** Another tab signed in or out: this one must not go on writing in the old place. */
addEventListener('storage', ({ key }) => {
  if ((key === KEY || key === null) && stored()?.id !== account?.id) location.reload();
});
