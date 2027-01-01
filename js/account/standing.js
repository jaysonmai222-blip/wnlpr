// Whether anything stands between this browser and the account that its owner should know of: the
// link in the headers says it, and one notice when it begins. It only listens to sync.js, which is
// fetched for somebody signed in and never for a visitor.

import { OUTBOX, ask, read } from '../data/database.js';
import { account, onAccount } from '../data/whose.js';
import { notify } from '../app/ui.js';

// How long changes may wait before it is worth saying, in ms. A tunnel or a sleeping router is nobody's
// worry; something the account refuses is, if the next round (45 s later) has not put it right.
const PATIENCE = { offline: 5 * 60000, trouble: 60000 };
const KEY = 'aevum-waiting'; // { id, since }, so that loading the page again does not start the wait afresh

// For the link, whose second part is only heard on a phone; and for the notice.
const WORDS = {
  'signed-out': [['Sign in again'], 'You are signed out of your account. What you write stays in this browser until you sign in again.'],
  unsent: [['Not saved', 'to account'], 'Your latest changes have not reached your account. They are kept in this browser.'],
  full: [['Account full'], 'Your account has no room left. What is new is kept in this browser.'],
  gone: [['Account deleted'], 'This account no longer exists. What is in this browser stays here until you remove it.'],
  behind: [['Not up to date'], 'This browser could not be brought up to date with your account.'],
};

const AT_ONCE = ['signed-out', 'gone', 'full']; // no patience with these: they do not go away by themselves

let trouble = null; // a key of WORDS
let state = null; // how the last round ended
let code = ''; // and on what
let message = ''; // for the notice, where the account has said what is wrong
let began = null; // the same as under KEY, for a browser that stores nothing
let timer = 0;
let turn = 0;
const listeners = new Set();

/** What the link in the headers has to say, in one part or two, or null while all is well. */
export const troubleWords = () => trouble && WORDS[trouble][0];
export const onTrouble = (listener) => listeners.add(listener);

// ---------- Since when ----------

function since() {
  try { began = JSON.parse(localStorage.getItem(KEY)) ?? began; } catch { /* blocked, or not ours */ }
  if (began?.id !== account.id || !(began.since <= Date.now())) {
    began = { id: account.id, since: Date.now() };
    try { localStorage.setItem(KEY, JSON.stringify(began)); } catch { /* blocked */ }
  }
  return began.since;
}

function forget() {
  began = null;
  try { localStorage.removeItem(KEY); } catch { /* blocked */ }
}

// ---------- Saying it ----------

let waiting = false;

/** Not over the entrance, which has no header and nothing to be done there. */
function sayOnceInside() {
  const root = document.documentElement;
  const say = () => {
    // The account's own popup says it already.
    if (trouble && !document.querySelector('.account-dialog[open]')) notify(message || WORDS[trouble][1], { error: true });
  };
  const isInside = () => ['dashboard', 'section'].includes(root.dataset.screen);
  if (isInside()) say();
  else if (!waiting) {
    waiting = true;
    const watcher = new MutationObserver(() => {
      if (!isInside()) return;
      watcher.disconnect();
      waiting = false;
      say();
    });
    watcher.observe(root, { attributes: true, attributeFilter: ['data-screen'] });
  }
}

function set(next) {
  if (next === trouble) return;
  const isNew = next && (!trouble || AT_ONCE.includes(next));
  trouble = next;
  for (const listener of listeners) listener();
  if (isNew) sayOnceInside();
}

// ---------- Judging ----------

async function judge() {
  const mine = ++turn;
  clearTimeout(timer);
  if (state === 'signed-out' || state === 'gone') {
    set(state);
    return;
  }
  const unsent = state !== 'saved' && await read([OUTBOX], (store) => ask(store(OUTBOX).count())).catch(() => 0);
  if (mine !== turn) return;
  if (state === 'saved' || (state === 'offline' && !unsent && trouble !== 'signed-out')) { // nothing is at stake
    forget();
    set(null);
    return;
  }
  // Once said it stands until it is over, whatever else goes wrong meanwhile.
  if (trouble === 'signed-out') return;
  if (code === 'full' && unsent) {
    set('full');
    return;
  }
  const left = since() + PATIENCE[state] - Date.now();
  if (left > 0 && !trouble) timer = setTimeout(judge, left);
  else set(unsent ? 'unsent' : 'behind');
}

function hear(status) {
  if (status.state === 'idle' || status.state === 'working') return; // it is only known at the end of a round
  if (!account) return; // it has just been left
  ({ state, code } = status);
  message = ['full', 'large', 'leaving'].includes(code) ? status.message : '';
  judge();
}

/** Signed in again, or somebody else: whatever was wrong is to be found out anew. */
export function startAfresh() {
  turn++;
  clearTimeout(timer);
  forget();
  set(null);
}

let watching = false;
export async function watchTrouble() {
  if (!account || watching) return;
  const { getStatus, watchStatus } = await import('./sync.js');
  if (watching) return;
  watching = true;
  watchStatus(hear);
  hear(getStatus());
}

onAccount(() => {
  startAfresh();
  watchTrouble().catch((error) => console.warn('AEVUM: how the account stands cannot be shown.', error));
});
