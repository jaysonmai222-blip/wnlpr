// Signing in and out. The pages use door.js, which asks for what is needed; this does it.

import { SUPABASE } from '../config.js';
import { OUTBOX, ask as read, openDatabase } from '../data/database.js';
import { account, databaseOf, setAccount } from '../data/whose.js';
import { auth, dropAccount, dropAllImages, isRecovery, lookForAccount } from './server.js';

const FIRST = 'aevum-brought'; // set once somebody's account has taken in what was in this browser
const OTHERS = 'aevum-others'; // [{ id, email }] of accounts whose records were left in this browser
const SESSION = 'aevum-session'; // where the sign-in client keeps its own, and names that begin like it
const GOODBYE = 1500; // ms the server is given to hear of a sign-out

const SAID = {
  invalid_credentials: 'That email and password do not match an account.',
  email_not_confirmed: 'Confirm your email first. The link is in the message you were sent.',
  user_already_exists: 'There is already an account with that email. Sign in instead.',
  email_exists: 'There is already an account with that email. Sign in instead.',
  email_address_invalid: 'That email address cannot be used.',
  email_address_not_authorized: 'A message could not be sent to that address.',
  weak_password: 'Choose a longer or less common password.',
  same_password: 'That is already your password.',
  signup_disabled: 'New accounts are closed for now.',
  over_email_send_rate_limit: 'Too many messages were sent. Try again in an hour.',
  over_request_rate_limit: 'Too many tries. Wait a few minutes.',
  otp_expired: 'That link has expired or was already used. Ask for a new one.',
  flow_state_not_found: 'Open the link in the same browser you asked for it in.',
  bad_code_verifier: 'Open the link in the same browser you asked for it in.',
};

function readable(error) {
  if (error.name === 'AuthRetryableFetchError' || error instanceof TypeError) {
    return new Error('There is no connection right now. Try again in a moment.', { cause: error });
  }
  return new Error(SAID[error.code] ?? 'That did not work. Try again in a moment.', { cause: error });
}

async function ask(work) {
  let answer;
  try {
    answer = await work(await auth());
  } catch (error) {
    throw readable(error);
  }
  if (answer.error) throw readable(answer.error);
  return answer.data;
}

const home = () => location.origin + location.pathname;

/** Makes the browser theirs. Resolves to how many days and payments came along from before. */
async function arrive(user) {
  if (account?.id !== user.id) setAccount(user);
  const [{ startSync }, { bringIn, deviceRecords }] = await Promise.all([import('./sync.js'), import('./adopt.js')]);
  let brought = 0;
  try {
    if (!localStorage.getItem(FIRST)) {
      const { days, payments, isNew } = await deviceRecords();
      if (isNew) {
        await bringIn();
        brought = days + payments;
      }
      localStorage.setItem(FIRST, user.id);
    }
  } catch (error) {
    console.error('AEVUM: earlier entries could not be brought in.', error); // the account page offers it again
  }
  startSync();
  return brought;
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const forget = async (name) => (await import('./adopt.js')).forget(name);

/**
 * Resolves to { brought }. If the records of somebody else are still in this browser, to { other, settle }
 * instead: other is { email, left, isGone }, where left counts what never reached their account, and nothing
 * has changed yet. settle('remove'), settle('keep') go on, to { brought }; settle('back') makes it theirs again.
 */
async function meet(user) {
  const before = account;
  if (!before || before.id === user.id) return { brought: await arrive(user) };
  const { countLeft, getStatus } = await import('./sync.js');
  return {
    other: { email: before.email, left: await countLeft().catch(() => 0), isGone: getStatus().state === 'gone' },
    async settle(how) {
      if (how === 'back') {
        endSession();
        await (await auth()).signOut({ scope: 'local' }).catch(() => {});
        return null;
      }
      const brought = await arrive(user);
      if (how === 'remove') await forget(databaseOf(before)).catch(() => {});
      else remember([...others().filter(({ id }) => id !== before.id), before]);
      return { brought };
    },
  };
}

// ---------- Records of others ----------

function others() {
  try {
    const list = JSON.parse(localStorage.getItem(OTHERS));
    return Array.isArray(list) ? list.filter(({ id }) => typeof id === 'string' && id && id !== account?.id) : [];
  } catch {
    return []; // none, blocked, or not ours
  }
}
function remember(list) {
  if (list.length) localStorage.setItem(OTHERS, JSON.stringify(list));
  else localStorage.removeItem(OTHERS);
}

/** Whose records were left here besides those of the account: [{ id, email, left }]. */
export async function leftHere() {
  const found = [];
  for (const other of others()) {
    const db = await openDatabase(databaseOf(other));
    try {
      found.push({ ...other, left: await read(db.transaction(OUTBOX).objectStore(OUTBOX).count()) });
    } finally {
      db.close();
    }
  }
  return found;
}

export async function removeOther(who) {
  if (who.id === account?.id) return;
  await forget(databaseOf(who));
  remember(others().filter(({ id }) => id !== who.id));
}

// ---------- In ----------

/** Resolves as meet() does, or to { confirm: true } when the address has to be confirmed first. */
export async function signUp(email, password) {
  const { user, session } = await ask((client) => client.signUp({ email, password, options: { emailRedirectTo: home() } }));
  // For an address that is taken, no error is given, only a user without identities.
  if (!session && user?.identities?.length === 0) throw new Error(SAID.user_already_exists);
  return session ? meet(session.user) : { confirm: true };
}

export async function signIn(email, password) {
  const { user } = await ask((client) => client.signInWithPassword({ email, password }));
  return meet(user);
}

export const askForReset = (email) => ask((client) => client.resetPasswordForEmail(email, { redirectTo: home() }));

export async function setPassword(password) {
  const { user } = await ask((client) => client.updateUser({ password }));
  return meet(user);
}

// As the page was opened. The sign-in client follows the link and tidies the address by itself, which
// may be before anyone here has looked.
let link = new URLSearchParams(`${location.search.slice(1)}&${location.hash.slice(1)}`);

/** Whether this page was opened from a link in a message. */
export const cameByLink = () => ['code', 'error', 'error_code', 'error_description'].some((key) => link.has(key));

/** Resolves to { recovery: true } if a new password is wanted, or as meet() does. */
export async function followLink() {
  const given = link;
  link = new URLSearchParams(); // it works only once
  if (!given.has('code')) {
    history.replaceState(null, '', home());
    throw new Error(SAID[given.get('error_code')] ?? 'That link did not work. Ask for a new one.');
  }
  try {
    const client = await auth();
    const { error } = await client.initialize();
    if (error) throw error;
    const { data: { session } } = await client.getSession();
    await wait(50); // the event comes a moment later
    // Confirmed in another browser than the one that asked: the address is fine, sign in.
    if (!session) throw new Error('Your email is confirmed. Sign in to continue.');
    return isRecovery() ? { recovery: true } : await meet(session.user);
  } catch (error) {
    if (error.code === 'bad_code_verifier' || error.name === 'AuthPKCECodeVerifierMissingError') {
      throw new Error('This link was opened in another browser. If it was to confirm your email, sign in now.', { cause: error });
    }
    throw error.name?.startsWith('Auth') ? readable(error) : error;
  } finally {
    if (location.search) history.replaceState(null, '', home());
  }
}

// ---------- Out ----------

/** Ends the session in this browser at once. Resolves when the server has heard of it, which may fail. */
function endSession() {
  let bearer = null;
  try { bearer = JSON.parse(localStorage.getItem(SESSION))?.access_token; } catch { /* not there, or not whole */ }
  for (const key of Object.keys(localStorage)) if (key.startsWith(SESSION)) localStorage.removeItem(key);
  if (!bearer) return Promise.resolve();
  return fetch(`${SUPABASE.url}/auth/v1/logout?scope=local`, {
    method: 'POST', keepalive: true, headers: { apikey: SUPABASE.key, authorization: `Bearer ${bearer}` },
  }).catch(() => {});
}

/** Takes the account and its records off this browser. */
async function leave() {
  const name = databaseOf(account);
  setAccount(null);
  await forget(name).catch(() => {});
}

/**
 * Takes the account's records off this browser. Whoever calls it makes sure they are sent first. The
 * sign-in client is not asked: without a connection it would try for half a minute.
 */
export async function signOut() {
  const heard = endSession();
  await leave();
  await Promise.race([heard, wait(GOODBYE)]);
  location.replace(home());
}

/**
 * Deletes the account with everything in it, and then what is in this browser. tell(n) hears how many
 * images are gone. If it stops midway it can be called again, and until then nothing is sent or put back:
 * see isLeaving() in sync.js. Until supabase/limits.sql has been run it is refused, with nothing touched.
 */
export async function deleteAccount(tell) {
  const { alone, setLeaving } = await import('./sync.js');
  const { id } = account;
  const isGone = async () => await lookForAccount(id) === 'gone'; // perhaps only the answer was lost
  const state = await lookForAccount(id);
  if (state === 'unknown') throw new Error('Deleting an account is not available here yet. Nothing was removed.');
  if (state === 'there') {
    setLeaving(true);
    await alone(async () => {
      try {
        for (let tries = 3; ; tries -= 1) {
          await dropAllImages(tell);
          try {
            await dropAccount();
            break;
          } catch (error) { // another device has just sent one more
            if (error.code !== 'exists' || tries === 1) throw error;
          }
        }
      } catch (error) {
        if (!(await isGone().catch(() => false))) throw error;
      }
    });
  }
  setLeaving(false);
  endSession();
  localStorage.removeItem(`aevum-brought-${id}`); // see adopt.js; nothing of it is in an account now
  await leave();
}

/** After a deletion that was not finished: the images that are still in this browser are sent again. */
export async function keepAccount() {
  const { lookAtFiles, setLeaving, sync } = await import('./sync.js');
  setLeaving(false);
  await lookAtFiles(0);
  sync();
}

export const goHome = () => location.replace(home());
