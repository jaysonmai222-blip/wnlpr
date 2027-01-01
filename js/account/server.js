// Everything asked of Supabase. The rules on its side are in supabase/schema.sql and limits.sql.

import { SUPABASE } from '../config.js';
import { bookOf } from '../data/schema.js';
import { account } from '../data/whose.js';
import { checkRows } from '../data/check.js';
import { setClock } from '../data/merge.js';

const WAIT = 30000; // ms for an answer
const WAIT_IMAGE = 180000;
const ROWS = 200; // read at a time; a journal's page can be long
const FILES = 1000; // listed at a time

/**
 * code: 'offline', 'signed-out', 'day-taken', 'exists', 'gone', 'refused', or 'busy' for one image that had no
 * luck. 'full' when the account has no room for more, 'large' for too much at once, and 'no-account' when it
 * has been deleted.
 */
export class ServerError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'ServerError';
    this.code = code;
  }
}

export const GONE = 'This account no longer exists. What is in this browser stays here until you remove it.';

let client = null;
let recovering = false;

/** The sign-in client. It keeps the session and renews it by itself. */
export async function auth() {
  if (!client) {
    client = import('../vendor/supabase-auth.js').then(({ AuthClient }) => {
      const made = new AuthClient({
        url: `${SUPABASE.url}/auth/v1`,
        headers: { apikey: SUPABASE.key },
        storageKey: 'aevum-session',
        flowType: 'pkce', // links in mails come back as ?code=, and leave our addresses alone
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      });
      // Listened for from the start: the link in the address is followed whoever asks first.
      made.onAuthStateChange((event) => { recovering ||= event === 'PASSWORD_RECOVERY'; });
      return made;
    });
    client.catch(() => { client = null; }); // asked for again next time
  }
  return client;
}

/** Whether the link that opened this page was one for a new password. */
export const isRecovery = () => recovering;

/** refused: a token that the account no longer takes. By a slow clock it still seems good, so a new one is asked for. */
async function token(refused) {
  const who = account?.id; // whom the request is for; somebody else may be signed in by the time there is an answer
  let answer;
  try {
    const client = await auth();
    answer = await client.getSession();
    if (refused && answer.data.session?.access_token === refused) answer = await client.refreshSession();
  } catch (error) {
    throw new ServerError('offline', 'The account cannot be reached right now.', error);
  }
  const { data: { session }, error } = answer;
  if (session && session.user.id === who && account?.id === who) return session.access_token;
  if (error?.name === 'AuthRetryableFetchError') {
    throw new ServerError('offline', 'The account cannot be reached right now.', error);
  }
  throw new ServerError('signed-out', 'Sign in again to carry on saving to your account.', error);
}

// Storage says it in words of its own, with another status.
const isStale = (status, said) => status === 401 || said.statusCode === '401'
  || (said.statusCode === '403' && /jwt|"exp"/i.test(said.message));

const KEPT = 'It is kept in this browser, and the rest is saved as before.';

/** What the limits of an account say, see supabase/limits.sql; null for anything else. */
function limit(path, status, { code, message }) {
  if (path.startsWith('/storage/')) {
    // One's own folder refuses nothing else. Before there were limits it refused nothing at all.
    return /row-level security/.test(message) ? new ServerError('full',
      'Your account has no room for more images. What you add is kept in this browser, and the rest is saved as before.') : null;
  }
  if (code === 'PT413' && message === 'records full') {
    return new ServerError('full', `Your account has no room for anything new. ${KEPT}`);
  }
  if (status === 413 || (code === '23514' && /records_data_check/.test(message))) {
    return new ServerError('large', `One entry is too long for your account. ${KEPT}`);
  }
  return null;
}

async function call(path, options = {}, refused = null) {
  const { headers, wait = WAIT, ...rest } = options;
  const bearer = await token(refused);
  let response;
  try {
    response = await fetch(SUPABASE.url + path, {
      ...rest,
      headers: { apikey: SUPABASE.key, authorization: `Bearer ${bearer}`, ...headers },
      signal: AbortSignal.timeout?.(wait), // Safari before 16 has none
    });
  } catch (error) {
    throw new ServerError('offline', 'The account cannot be reached right now.', error);
  }
  if (path.startsWith('/rest/')) setClock(Date.parse(response.headers.get('date'))); // Storage may answer from a cache
  if (response.ok) return response;
  const said = await response.json().catch(() => ({}));
  const detail = new Error(`${response.status} ${said.code ?? said.error ?? ''} ${said.message ?? ''}`);
  const full = limit(path, response.status, said);
  if (full) throw Object.assign(full, { cause: detail });
  if (said.code === '23503') throw new ServerError('no-account', GONE, detail); // nobody is there to own it
  if (said.code === 'PT409') throw new ServerError('exists', 'Some images are there still.', detail);
  if (said.code === '23505') throw new ServerError('day-taken', 'Another device has written about that day.', detail);
  if (isStale(response.status, said)) {
    if (!refused) return call(path, options, bearer); // once; if no new token is given, token() says who is signed out
    throw new ServerError('refused', 'The account did not accept something.', detail);
  }
  if (response.status === 409 || said.statusCode === '409') throw new ServerError('exists', 'It is there already.', detail);
  if (response.status === 404 || said.statusCode === '404') throw new ServerError('gone', 'It is not there.', detail);
  // Said of one image, it need not be true of the next, or of the records.
  if (response.status >= 500 && path.startsWith('/storage/')) {
    throw new ServerError('busy', 'An image could not be sent or fetched just now.', detail);
  }
  if (response.status >= 500 || response.status === 429) {
    throw new ServerError('offline', 'The account cannot be reached right now.', detail);
  }
  throw new ServerError('refused', 'The account did not accept something.', detail);
}

const JSON_BODY = { 'content-type': 'application/json' };

/** The first rows written after `rev`, in the order they were written, and whether those were all. */
export async function pullSome(rev, filter = '') {
  const query = `select=store,id,data,device,rev&rev=gt.${rev}&order=rev&limit=${ROWS}${filter}`;
  const got = await (await call(`/rest/v1/records?${query}`)).json();
  return { rows: checkRows(got), isAll: got.length < ROWS };
}

/** Every one of them. */
export async function pull(rev, filter = '') {
  const rows = [];
  for (;;) {
    const got = await pullSome(rows.at(-1)?.rev ?? rev, filter);
    rows.push(...got.rows);
    if (got.isAll) return rows;
  }
}

/** The rev of what was written last. */
export async function lastRev() {
  const [last] = await (await call('/rest/v1/records?select=rev&order=rev.desc&limit=1')).json();
  return last?.rev ?? 0;
}

/** Whether the account has the record, as of now. */
export async function isKept(store, id) {
  return (await pull(0, `&store=eq.${store}&id=eq.${encodeURIComponent(id)}`)).some((row) => row.data);
}

/** A day or a trade with all that belongs to it, whenever it was written. */
export async function pullWhole(store, id) {
  const { journals, trades, images } = bookOf(store);
  const is = `eq.${encodeURIComponent(id)}`;
  return [
    ...await pull(0, `&store=eq.${store}&id=${is}`),
    ...await pull(0, `&store=in.(${trades},${images})&data->>${store === journals ? 'journalId' : 'tradeId'}=${is}`),
  ];
}

// Postgres can hold neither of these: a zero character, or half of a surrogate pair.
const storable = (key, value) => (typeof value === 'string' ? (value.toWellFormed?.() ?? value).replaceAll('\0', '') : value);

/** changes: [{ store, id, base, data }]. Resolves to those that were accepted, [{ store, id, rev }]. */
export async function push(device, changes) {
  return (await call('/rest/v1/rpc/push_records', {
    method: 'POST', headers: JSON_BODY, body: JSON.stringify({ device, changes }, storable),
  })).json();
}

const place = (id) => `${account.id}/${encodeURIComponent(id)}`;

/** Resolves to false if it was there already. */
export async function sendImage(id, bytes, type) {
  try {
    await call(`/storage/v1/object/images/${place(id)}`, {
      method: 'POST', headers: { 'content-type': type, 'cache-control': 'max-age=3600' }, body: bytes, wait: WAIT_IMAGE,
    });
    return true;
  } catch (error) {
    // Sent before, and the answer was lost. A full account looks at its room before it looks for the file.
    if (error.code === 'full' && (await listSome(account.id, 0, id)).some(({ name }) => name === id)) return false;
    if (error.code !== 'exists') throw error;
    return false;
  }
}

/** The first files after `offset`, or those with `search` in their names. One without an id is a folder. */
const listSome = async (prefix, offset = 0, search = '') => (await call('/storage/v1/object/list/images', {
  method: 'POST', headers: JSON_BODY,
  body: JSON.stringify({ prefix, search, limit: FILES, offset, sortBy: { column: 'name', order: 'asc' } }),
})).json();

/** The ids of all images whose files the account has. */
export async function listImages() {
  const ids = new Set();
  for (let offset = 0; ; offset += FILES) {
    const got = await listSome(account.id, offset);
    for (const { name } of got) ids.add(name);
    if (got.length < FILES) return ids;
  }
}

export async function fetchImage(id) {
  return (await call(`/storage/v1/object/authenticated/images/${place(id)}`, { wait: WAIT_IMAGE, cache: 'no-store' })).arrayBuffer();
}

const dropFiles = (names) => call('/storage/v1/object/images', {
  method: 'DELETE', headers: JSON_BODY, body: JSON.stringify({ prefixes: names }),
});

export const dropImage = (id) => dropFiles([`${account.id}/${id}`]);

// ---------- Deleting an account ----------

/**
 * 'there', 'gone', or 'unknown' while supabase/limits.sql has not been run. It is asked as nobody, since
 * the sign-in of a deleted account ends with it.
 */
export async function lookForAccount(id) {
  let response;
  try {
    response = await fetch(`${SUPABASE.url}/rest/v1/rpc/account_is_gone?who=${encodeURIComponent(id)}`, {
      headers: { apikey: SUPABASE.key }, signal: AbortSignal.timeout?.(WAIT), cache: 'no-store',
    });
    if (response.status === 404) return 'unknown';
    if (response.ok) return (await response.json()) === true ? 'gone' : 'there';
  } catch (error) {
    throw new ServerError('offline', 'The account cannot be reached right now.', error);
  }
  throw new ServerError('offline', 'The account cannot be reached right now.', new Error(String(response.status)));
}

/** Takes away the files of all images, some at a time. tell(n) hears how many are gone. */
export async function dropAllImages(tell) {
  let gone = 0;
  async function empty(prefix) {
    for (let last = ''; ;) { // from the start each time, as those before have gone
      const got = await listSome(prefix);
      if (!got.length) return;
      const names = got.map(({ name }) => `${prefix}/${name}`);
      if (names[0] === last) throw new ServerError('refused', 'The images could not be removed. Try again in a moment.');
      [last] = names;
      const files = names.filter((name, i) => got[i].id);
      if (files.length) await dropFiles(files);
      for (const folder of names.filter((name, i) => !got[i].id)) await empty(folder);
      tell(gone += files.length);
    }
  }
  await empty(account.id);
}

/** The records and the sign-in, at once. Refused with 'exists' while there are images. */
export async function dropAccount() {
  await call('/rest/v1/rpc/delete_account', { method: 'POST', headers: JSON_BODY, body: '{}' });
}
