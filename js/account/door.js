// The way in: one small sheet of paper that asks visitors to sign in, makes accounts, and
// afterwards shows how the account stands. Contracts in docs/ACCOUNTS.md.

import { account, accountsOn, isVisitor, onAccount } from '../data/whose.js';
import { button, confirm, el, field, input, notify, openDialog, useStyles } from '../ui.js';
import { onTrouble, startAfresh, troubleWords } from './standing.js';

const SHORTEST = 8; // letters in a password
const session = () => import('./session.js');

let open = null; // the promise of the popup on screen

/** Resolves to true once someone is signed in, false if it was closed. */
export function openDoor({ view = 'choose' } = {}) {
  open ??= (isVisitor() || view === 'link' ? askIn(view) : showAccount()).finally(() => { open = null; });
  return open;
}

// ---------- Signing in ----------

function askIn(first) {
  useStyles('account');
  return new Promise((resolve) => {
    let done = false;
    let working = false;
    let written = ''; // the address, carried from one view to the next
    const { dialog, body, close } = openDialog({
      title: '',
      onclose: () => resolve(done),
      beforeClose: () => !working,
    });
    dialog.classList.add('account-dialog');
    const heading = dialog.querySelector('.ui-dialog-title');

    function finish({ brought }) {
      done = true;
      startAfresh();
      close();
      if (brought) notify('What you had written here is in your account now.');
    }

    function show(title, ...parts) {
      heading.textContent = title;
      body.replaceChildren(...parts.filter(Boolean));
      const target = body.querySelector('input:not([hidden]):placeholder-shown, input:not([hidden])') ?? body.querySelector('button');
      target?.focus({ preventScroll: true });
    }

    const words = (text) => el('p', { class: 'ui-text' }, text);
    const turn = (text, label, to) => el('p', { class: 'account-turn' }, text, ' ',
      button(label, () => views[to](), { kind: 'quiet' }));

    /** fields: [[label, props, check?]]. work(values) does it; what it throws is shown. */
    function form(fields, label, work) {
      const made = fields.map(([name, props]) => field(name, input({ required: true, placeholder: ' ', ...props })));
      const trouble = el('p', { class: 'ui-error', role: 'alert' });
      const go = button(label, null, { kind: 'solid', type: 'submit' });
      const node = el('form', { class: 'account-form', noValidate: true, onsubmit: async (event) => {
        event.preventDefault();
        if (working) return;
        trouble.textContent = '';
        let wrong = null;
        for (const [i, { control, setError }] of made.entries()) {
          const message = fields[i][2]?.(control.value) ?? null;
          setError(message);
          if (message) wrong ??= control;
        }
        if (wrong) {
          wrong.focus();
          return;
        }
        working = true;
        go.disabled = true;
        go.textContent = 'One moment…';
        try {
          await work(...made.map(({ control }) => control.value));
        } catch (error) {
          trouble.textContent = error.message;
          if (error.cause) console.warn('AEVUM:', error.cause);
        }
        working = false;
        go.disabled = false;
        go.textContent = label;
      } }, made.map(({ node: each }) => each), trouble, go);
      return node;
    }

    const email = () => ['Email', {
      type: 'email', name: 'email', autocomplete: 'username', inputMode: 'email', autocapitalize: 'none',
      spellcheck: false, value: written, oninput: ({ target }) => { written = target.value; },
    }, (value) => (/^\s*[^\s@]+@[^\s@]+\.[^\s@]+\s*$/.test(value) ? null : 'Enter your email address.')];
    const password = (kind) => ['Password', { type: 'password', name: 'password', autocomplete: `${kind}-password` },
      (value) => {
        if (!value) return 'Enter your password.';
        return kind === 'new' && value.length < SHORTEST ? `Use at least ${SHORTEST} characters.` : null;
      }];

    const views = {
      choose() {
        show('Sign in to save your data',
          words('Connect your email or create an account to access your personal workspace and save your progress.'),
          el('div', { class: 'account-ways' },
            button('Sign in with email', () => views.signin(), { kind: 'solid' }),
            button('Create an account', () => views.create())));
      },
      create() {
        show('Create an account',
          form([email(), password('new')], 'Create account', async (address, secret) => {
            const result = await (await session()).signUp(address.trim(), secret);
            if (result.confirm) views.sent(`Open the link we sent to ${address.trim()} in this browser, and you are in.`);
            else finish(result);
          }),
          turn('Already have an account?', 'Sign in', 'signin'));
      },
      signin(message) {
        show('Sign in', message && words(message),
          form([email(), password('current')], 'Sign in', async (address, secret) => {
            finish(await (await session()).signIn(address.trim(), secret));
          }),
          el('div', { class: 'account-turns' }, turn('New here?', 'Create an account', 'create'),
            button('Forgot your password?', () => views.forgot(), { kind: 'quiet' })));
      },
      forgot() {
        show('Choose a new password', words('We will send you a link to do it with.'),
          form([email()], 'Send the link', async (address) => {
            await (await session()).askForReset(address.trim());
            views.sent(`If ${address.trim()} has an account, a link is on its way. Open it in this browser.`);
          }),
          turn('Remembered it?', 'Sign in', 'signin'));
      },
      sent(message) {
        show('Check your email', words(message), el('div', { class: 'ui-actions' }, button('Close', () => close())));
      },
      renew() {
        show('Choose a new password',
          form([password('new')], 'Save password', async (secret) => finish(await (await session()).setPassword(secret))));
      },
      async link() {
        show('One moment', words('Signing you in…'));
        working = true;
        try {
          const result = await (await session()).followLink();
          working = false;
          if (result.recovery) views.renew();
          else finish(result);
        } catch (error) {
          working = false;
          if (isVisitor()) views.signin(error.message);
          else {
            close();
            notify(error.message, { error: true });
          }
        }
      },
    };
    views[first]();
  });
}

// ---------- Signed in ----------

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function describe({ state, left, message }) {
  const waiting = left ? ` ${count(left, 'change')} still to go.` : '';
  if (state === 'saved' && !left) return 'Everything is saved to your account.';
  if (state === 'offline') return `No connection right now. What you write is kept here and saved later.${waiting}`;
  if (state === 'trouble' || state === 'signed-out') return `${message}${waiting}`;
  return `Saving to your account…${waiting}`;
}

async function showAccount() {
  useStyles('account');
  const [sync, adopt] = await Promise.all([import('./sync.js'), import('./adopt.js')]);
  return new Promise((resolve) => {
    let stop = () => {};
    const { dialog, body, close } = openDialog({ title: 'Your account', onclose: () => { stop(); resolve(true); } });
    dialog.classList.add('account-dialog');

    const standing = el('p', { class: 'ui-text', role: 'status' });
    const again = button('Sign in again', async () => {
      close();
      await askIn('signin');
    }, { hidden: true });
    const retry = button('Try again', () => sync.sync(), { kind: 'quiet', hidden: true });
    const show = (status) => {
      standing.textContent = describe(status);
      again.hidden = status.state !== 'signed-out';
      retry.hidden = !['offline', 'trouble'].includes(status.state);
    };
    show(sync.getStatus());
    stop = sync.watchStatus(show);
    sync.startSync();

    // From before there was an account, or written signed out by somebody else.
    const earlier = el('div', { class: 'account-earlier', hidden: true });
    async function lookEarlier() {
      const { days, payments, isNew } = await adopt.deviceRecords();
      earlier.hidden = !(days + payments);
      if (earlier.hidden) return;
      const what = [days && count(days, 'day'), payments && count(payments, 'payment')].filter(Boolean).join(' and ');
      const act = (label, work) => {
        const node = button(label, async () => {
          node.disabled = true;
          try {
            await work();
            await lookEarlier();
          } catch (error) {
            node.disabled = false;
            notify(error.message, { error: true });
          }
        });
        return node;
      };
      earlier.replaceChildren(
        el('p', { class: 'ui-text' }, isNew
          ? `This browser also holds ${what} written without an account.`
          : `The original ${what} from before your account can still be seen in this browser by anyone.`),
        isNew ? act('Add to my account', async () => {
          await adopt.bringIn();
          notify('Added to your account.');
        }) : act('Remove the original', async () => {
          if (sync.getStatus().state !== 'saved' || sync.getStatus().left) {
            throw new Error('Wait until everything is saved to your account.');
          }
          if (await confirm({ title: 'Remove the original?', action: 'Remove',
            text: 'Your account keeps its copy. Only what was in this browser before is removed.' })) await adopt.forget('aevum');
        }));
    }
    lookEarlier().catch((error) => console.error('AEVUM: earlier entries could not be read.', error));

    const leave = button('Sign out', async () => {
      leave.disabled = true;
      await sync.sync();
      const left = await sync.countLeft().catch(() => 0);
      if (left && !(await confirm({
        title: 'Sign out without saving?', action: 'Sign out',
        text: `${count(left, 'change')} could not be saved to your account yet, and will be lost from this browser.`,
      }))) {
        leave.disabled = false;
        return;
      }
      await (await session()).signOut();
    });

    body.append(el('p', { class: 'account-email' }, account.email), standing,
      el('div', { class: 'ui-actions' }, again, retry), earlier, el('div', { class: 'ui-actions' }, leave));
    leave.focus({ preventScroll: true });
  });
}

// ---------- The link in the headers ----------

/** Null while there are no accounts at all. */
export function accountLink() {
  if (!accountsOn) return null;
  useStyles('account');
  const node = el('button', { type: 'button', class: 'account-link', 'aria-haspopup': 'dialog',
    onclick: () => openDoor({ view: 'choose' }) });
  const name = () => {
    const wrong = isVisitor() ? null : troubleWords();
    const [words, rest] = wrong ?? [isVisitor() ? 'Sign in' : 'Account'];
    node.replaceChildren(words, ...(rest ? [el('span', { class: 'account-rest' }, ` ${rest}`)] : []));
    node.classList.toggle('is-wrong', Boolean(wrong));
  };
  name();
  onAccount(name);
  onTrouble(name);
  return node;
}
