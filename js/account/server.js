// Everything asked of Supabase. The rules on its side are in supabase/schema.sql.

import { SUPABASE } from '../config.js';
import { bookOf } from '../data/schema.js';
import { account } from '../data/whose.js';

const WAIT = 30000; // ms for an answer
const WAIT_IMAGE = 180000;
const ROWS = 200; // read at a time; a journal's page can be long

/** code: 'offline', 'signed-out', 'day-taken', 'gone' or 'refused'. */
export class ServerError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'ServerError';
    this.code = code;
  }
}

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

async function token() {
  const who = account?.id; // whom the request is for; somebody else may be signed in by the time there is an answer
  let answer;
  try {
    answer = await (await auth()).getSession();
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

async function call(path, { headers, wait = WAIT, ...options } = {}) {
  const bearer = await token();
  let response;
  try {
    response = await fetch(SUPABASE.url + path, {
      ...options,
      headers: { apikey: SUPABASE.key, authorization: `Bearer ${bearer}`, ...headers },
      signal: AbortSignal.timeout?.(wait), // Safari before 16 has none
    });
  } catch (error) {
    throw new ServerError('offline', 'The account cannot be reached right now.', error);
  }
  if (response.ok) return response;
  const said = await response.json().catch(() => ({}));
  const detail = new Error(`${response.status} ${said.code ?? said.error ?? ''} ${said.message ?? ''}`);
  if (said.code === '23505') throw new ServerError('day-taken', 'Another device has written about that day.', detail);
  if (response.status === 401) throw new ServerError('signed-out', 'Sign in again to carry on saving to your account.', detail);
  if (response.status === 409 || said.statusCode === '409') throw new ServerError('exists', 'It is there already.', detail);
  if (response.status === 404 || said.statusCode === '404') throw new ServerError('gone', 'It is not there.', detail);
  if (response.status >= 500 || response.status === 429) {
    throw new ServerError('offline', 'The account cannot be reached right now.', detail);
  }
  throw new ServerError('refused', 'The account did not accept something.', detail);
}

const JSON_BODY = { 'content-type': 'application/json' };

/** Every row written after `rev`, in the order they were written. */
export async function pull(rev, filter = '') {
  const rows = [];
  for (;;) {
    const from = rows.at(-1)?.rev ?? rev;
    const query = `select=store,id,data,device,rev&rev=gt.${from}&order=rev&limit=${ROWS}${filter}`;
    const got = await (await call(`/rest/v1/records?${query}`)).json();
    rows.push(...got);
    if (got.length < ROWS) return rows;
  }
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

export async function sendImage(id, bytes, type) {
  try {
    await call(`/storage/v1/object/images/${place(id)}`, {
      method: 'POST', headers: { 'content-type': type, 'cache-control': 'max-age=3600' }, body: bytes, wait: WAIT_IMAGE,
    });
  } catch (error) {
    if (error.code !== 'exists') throw error; // sent before, and the answer was lost
  }
}

export async function fetchImage(id) {
  return (await call(`/storage/v1/object/authenticated/images/${place(id)}`, { wait: WAIT_IMAGE, cache: 'no-store' })).arrayBuffer();
}

export async function dropImage(id) {
  await call('/storage/v1/object/images', {
    method: 'DELETE', headers: JSON_BODY, body: JSON.stringify({ prefixes: [`${account.id}/${id}`] }),
  });
}
