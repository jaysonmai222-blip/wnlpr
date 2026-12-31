// Signing in and out. The pages use door.js, which asks for what is needed; this does it.

import { account, databaseOf, setAccount } from '../data/whose.js';
import { auth, isRecovery } from './server.js';

const FIRST = 'aevum-brought'; // set once somebody's account has taken in what was in this browser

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

/** Resolves to { brought }, or { confirm: true } when the address has to be confirmed first. */
export async function signUp(email, password) {
  const { user, session } = await ask((client) => client.signUp({ email, password, options: { emailRedirectTo: home() } }));
  // For an address that is taken, no error is given, only a user without identities.
  if (!session && user?.identities?.length === 0) throw new Error(SAID.user_already_exists);
  return session ? { brought: await arrive(session.user) } : { confirm: true };
}

export async function signIn(email, password) {
  const { user } = await ask((client) => client.signInWithPassword({ email, password }));
  return { brought: await arrive(user) };
}

export const askForReset = (email) => ask((client) => client.resetPasswordForEmail(email, { redirectTo: home() }));

export async function setPassword(password) {
  const { user } = await ask((client) => client.updateUser({ password }));
  return { brought: await arrive(user) };
}

// As the page was opened. The sign-in client follows the link and tidies the address by itself, which
// may be before anyone here has looked.
let link = new URLSearchParams(`${location.search.slice(1)}&${location.hash.slice(1)}`);

/** Whether this page was opened from a link in a message. */
export const cameByLink = () => ['code', 'error', 'error_code', 'error_description'].some((key) => link.has(key));

/** Resolves to { recovery: true } if a new password is wanted, or { brought }. */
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
    await new Promise((resolve) => { setTimeout(resolve, 50); }); // the event comes a moment later
    // Confirmed in another browser than the one that asked: the address is fine, sign in.
    if (!session) throw new Error('Your email is confirmed. Sign in to continue.');
    return isRecovery() ? { recovery: true } : { brought: await arrive(session.user) };
  } catch (error) {
    if (error.code === 'bad_code_verifier' || error.name === 'AuthPKCECodeVerifierMissingError') {
      throw new Error('This link was opened in another browser. If it was to confirm your email, sign in now.', { cause: error });
    }
    throw error.name?.startsWith('Auth') ? readable(error) : error;
  } finally {
    if (location.search) history.replaceState(null, '', home());
  }
}

/** Takes the account's records off this browser. Whoever calls it makes sure they are sent first. */
export async function signOut() {
  const name = databaseOf(account);
  await (await auth()).signOut({ scope: 'local' }).catch(() => {}); // without a connection too
  setAccount(null);
  await (await import('./adopt.js')).forget(name).catch(() => {});
  location.replace(home());
}
