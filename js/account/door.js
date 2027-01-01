// The way in: one small sheet of paper that asks visitors to sign in, makes accounts, and
// afterwards shows how the account stands. Contracts in docs/ACCOUNTS.md.

import { account, accountsOn, isVisitor, onAccount } from '../data/whose.js';
import { button, confirm, el, field, input, notify, openDialog, useStyles } from '../app/ui.js';
import { onTrouble, startAfresh, troubleWords } from './standing.js';

const SHORTEST = 10; // letters in a new password; the one of an older account may have fewer
const session = () => import('./session.js');

let open = null; // the promise of the popup on screen

/** Resolves to true once someone is signed in, false if it was closed. */
export function openDoor({ view = 'choose' } = {}) {
  open ??= (isVisitor() || view === 'link' ? askIn(view) : showAccount()).finally(() => { open = null; });
  return open;
}

// ---------- Signing in ----------

/** known: an address to begin with. */
function askIn(first, known = '') {
  useStyles('account');
  return new Promise((resolve) => {
    let done = false;
    let working = false;
    let undecided = null; // settle() of views.other, while it waits for an answer
    let written = known; // the address, carried from one view to the next
    const { dialog, body, close } = openDialog({
      title: '',
      onclose: () => {
        undecided?.('back').catch((error) => console.warn('AEVUM: the sign-in could not be taken back.', error));
        resolve(done);
      },
      beforeClose: () => !working,
    });
    dialog.classList.add('account-dialog');
    const heading = dialog.querySelector('.ui-dialog-title');

    function finish(result) {
      if (result.other) {
        views.other(result);
        return;
      }
      const { brought } = result;
      done = true;
      startAfresh();
      close();
      if (brought) notify('What you had written here is in your account now.');
    }

    function show(title, ...parts) {
      heading.textContent = title;
      body.replaceChildren(...parts.filter(Boolean));
      const target = body.querySelector('input:placeholder-shown') ?? body.querySelector('input') ?? body.querySelector('button');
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
        // A button that waits lets go of the focus. Back to what may have to be written again.
        if (trouble.textContent && node.isConnected) {
          const { control } = made.at(-1);
          control.focus();
          control.select();
        }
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
          turn('Already have an account?', 'Sign in', 'signin'),
          el('p', { class: 'account-note' }, el('a', { href: 'privacy.html', target: '_blank', rel: 'noopener' }, 'What is kept, and where')));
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
      // Signed in as somebody else than the one whose records are in this browser.
      other({ other: { email: whose, left, isGone }, settle }) {
        undecided = settle;
        const trouble = el('p', { class: 'ui-error', role: 'alert' });
        const choose = (label, how, props) => button(label, async () => {
          if (working) return;
          if (how === 'remove' && left && !(await confirm({ title: 'Remove what was never saved?', action: 'Remove',
            text: `${count(left, 'change')} exist${left === 1 ? 's' : ''} only in this browser, and will be lost.` }))) return;
          working = true;
          trouble.textContent = '';
          let result = null;
          try {
            result = await settle(how);
          } catch (error) {
            console.error('AEVUM: the records of the other account could not be settled.', error);
            trouble.textContent = 'That did not work. Try again in a moment.';
            working = false;
            return;
          }
          working = false;
          undecided = null;
          if (result) finish(result);
          else {
            written = whose;
            views.signin();
          }
        }, props);
        show('Someone else’s journal is here',
          words(`This browser still holds the journal of ${whose}, who was signed in here before.`),
          left > 0 && el('p', { class: 'ui-text account-warning' }, `${count(left, 'change')} in it never reached that account.`
            + (isGone ? ' It no longer exists.' : ' Go back and sign in as its owner to save them.')),
          el('div', { class: 'account-ways' },
            !isGone && choose(`Go back to ${whose}`, 'back', { kind: 'solid' }),
            choose('Remove it and go on', 'remove'),
            choose('Leave it here and go on', 'keep', { kind: 'quiet' })),
          trouble);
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

function describe({ state, left, coming, message }) {
  const waiting = left ? ` ${count(left, 'change')} still to go.` : '';
  if (state === 'saved' && !left) {
    return `Everything is saved to your account.${coming ? ` ${count(coming, 'image')} still on the way to this device.` : ''}`;
  }
  if (state === 'offline') return `No connection right now. What you write is kept here and saved later.${waiting}`;
  if (state === 'gone') return left ? `${message} ${count(left, 'change')} never reached it.` : message;
  if (state === 'trouble' || state === 'signed-out') return `${message}${waiting}`;
  return `Saving to your account…${waiting}`;
}

const SEND = 8000; // ms that what is unsent is given to go out when signing out

/** A button that is out of use while work() goes on. What that throws is said in a notice. */
function act(label, work, props) {
  const node = button(label, async () => {
    node.disabled = true;
    try {
      await work();
    } catch (error) {
      notify(error.message, { error: true });
    }
    node.disabled = false;
  }, props);
  return node;
}

async function showAccount() {
  useStyles('account');
  const [sync, adopt, people, { createCopyPanel }] = await Promise.all([
    import('./sync.js'), import('./adopt.js'), session(), import('./copy.js')]);
  return new Promise((resolve) => {
    let stop = () => {};
    const { dialog, body, close } = openDialog({ title: 'Your account', onclose: () => { stop(); resolve(true); } });
    dialog.classList.add('account-dialog');

    const standing = el('p', { class: 'ui-text', role: 'status' });
    const again = button('Sign in again', async () => {
      const { email } = account;
      close();
      await askIn('signin', email);
    }, { hidden: true });
    const retry = button('Try again', () => sync.tryAgain(), { kind: 'quiet', hidden: true });
    // A deletion that was not finished, here or before the page was loaded.
    const unfinished = el('div', { class: 'account-earlier', hidden: true },
      el('p', { class: 'ui-text' }, 'Deleting your account was not finished, and nothing is being saved meanwhile. If you keep it, the images in this browser are sent again.'),
      el('div', { class: 'ui-actions' },
        button('Finish deleting', () => askToDelete()),
        act('Keep my account', () => people.keepAccount())));
    const leave = button('Sign out', () => signOut());
    const erase = button('Delete my account', () => askToDelete(), { kind: 'danger' });
    const show = (status) => {
      if (!account) return; // deleted just now
      const isGone = status.state === 'gone';
      unfinished.hidden = !sync.isLeaving() || isGone;
      standing.hidden = !unfinished.hidden;
      standing.textContent = describe(status);
      again.hidden = status.state !== 'signed-out';
      retry.hidden = !['offline', 'trouble'].includes(status.state) || !unfinished.hidden;
      if (!leave.disabled) leave.textContent = isGone ? 'Remove from this browser' : 'Sign out';
      erase.hidden = isGone || !unfinished.hidden;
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
      earlier.replaceChildren(
        el('p', { class: 'ui-text' }, isNew
          ? `This browser also holds ${what} written without an account.`
          : `The original ${what} from before your account can still be seen in this browser by anyone.`),
        isNew ? act('Add to my account', async () => {
          await adopt.bringIn();
          notify('Added to your account.');
          await lookEarlier();
        }) : act('Remove the original', async () => {
          if (sync.getStatus().state !== 'saved' || sync.getStatus().left) {
            throw new Error('Wait until everything is saved to your account.');
          }
          if (await confirm({ title: 'Remove the original?', action: 'Remove',
            text: 'Your account keeps its copy. Only what was in this browser before is removed.' })) await adopt.forget('aevum');
          await lookEarlier();
        }));
    }
    lookEarlier().catch((error) => console.error('AEVUM: earlier entries could not be read.', error));

    // Left by somebody who was signed in here before: see views.other.
    const left = el('div', { class: 'account-earlier', hidden: true });
    async function lookLeft() {
      const all = await people.leftHere();
      left.hidden = !all.length;
      left.replaceChildren(...all.flatMap((who) => [
        el('p', { class: 'ui-text' }, `This browser still holds the journal of ${who.email}.`
          + (who.left ? ` ${count(who.left, 'change')} in it never reached that account.` : '')),
        act('Remove it', async () => {
          if (await confirm({ title: `Remove the journal of ${who.email}?`, action: 'Remove',
            text: who.left ? `${count(who.left, 'change')} exist${who.left === 1 ? 's' : ''} only in this browser, and will be lost.`
              : 'Their account keeps its copy. Only what is in this browser is removed.' })) await people.removeOther(who);
          await lookLeft();
        })]));
    }
    lookLeft().catch((error) => console.error('AEVUM: what others left here could not be read.', error));

    async function signOut() {
      const isGone = sync.getStatus().state === 'gone';
      leave.disabled = true;
      leave.textContent = 'One moment…';
      const unsent = () => sync.countLeft().catch(() => 0);
      let waiting = await unsent();
      // Whatever can still go out does, but nobody is kept waiting for a connection that is not there.
      if (waiting && navigator.onLine && !['signed-out', 'gone'].includes(sync.getStatus().state)) {
        let stopWatching;
        const sent = new Promise((resolve) => { // without waiting for images that are only on their way here
          stopWatching = sync.watchStatus(({ state, left }) => { if (state === 'saved' && !left) resolve(); });
        });
        await Promise.race([sync.sync(), sent, new Promise((resolve) => { setTimeout(resolve, SEND); })]);
        stopWatching();
        waiting = await unsent();
      }
      const isSure = isGone ? await confirm({ title: 'Remove it from this browser?', action: 'Remove',
        text: 'The account no longer exists, so this may be the last copy of what is here. Once removed it cannot be brought back.' })
        : !waiting || await confirm({ title: 'Sign out without saving?', action: 'Sign out',
          text: `${count(waiting, 'change')} could not be saved to your account yet, and will be lost from this browser.` });
      if (isSure) await people.signOut();
      leave.disabled = false;
      show(sync.getStatus());
    }

    function askToDelete() {
      openDelete({ people, ondone: close, onend: () => show(sync.getStatus()) });
    }

    body.append(el('p', { class: 'account-email' }, account.email), standing,
      el('div', { class: 'ui-actions' }, again, retry), unfinished, earlier, left,
      createCopyPanel(),
      el('div', { class: 'ui-actions account-end' }, leave, erase));
    leave.focus({ preventScroll: true });
  });
}

// ---------- Deleting the account ----------

/** people: session.js. ondone() is called once the account is gone, onend() when this is closed and it is still there. */
function openDelete({ people, ondone, onend }) {
  const { email } = account;
  let working = false;
  let isDone = false;
  const { dialog, body, close } = openDialog({
    title: 'Delete your account?',
    beforeClose: () => !working,
    onclose: () => (isDone ? people.goHome() : onend()),
  });
  dialog.classList.add('account-dialog');
  const { node: line, control, setError } = field('Type your email address to confirm',
    input({ type: 'email', name: 'confirm', inputMode: 'email', autocapitalize: 'none', spellcheck: false }));
  const progress = el('p', { class: 'ui-text', role: 'status', hidden: true });
  const trouble = el('p', { class: 'ui-error', role: 'alert' });
  const keep = button('Cancel', () => close());
  const go = button('Delete my account', null, { kind: 'solid', type: 'submit' });
  const say = (text) => {
    progress.hidden = !text;
    progress.textContent = text;
  };

  async function onsubmit(event) {
    event.preventDefault();
    if (working) return;
    const isSame = control.value.trim().toLowerCase() === email.toLowerCase();
    setError(isSame ? null : `Type ${email} to confirm.`);
    if (!isSame) {
      control.focus();
      return;
    }
    working = go.disabled = keep.disabled = true;
    trouble.textContent = '';
    say('Deleting your account…');
    try {
      await people.deleteAccount((n) => say(`Deleting your account… ${count(n, 'image')} removed.`));
      isDone = true;
    } catch (error) {
      console.warn('AEVUM: the account could not be deleted.', error, error.cause ?? '');
      trouble.textContent = error.code === 'offline'
        ? 'The connection broke before everything was deleted. Press again to carry on, now or later.' : error.message;
    }
    working = go.disabled = keep.disabled = false;
    say('');
    if (!isDone) {
      go.focus();
      return;
    }
    ondone();
    dialog.querySelector('.ui-dialog-title').textContent = 'Your account is deleted';
    const end = button('Close', () => close());
    body.replaceChildren(el('p', { class: 'ui-text' }, 'Your records, your images and your sign-in are gone, here and on the server.'),
      el('div', { class: 'ui-actions' }, end));
    end.focus();
  }

  body.append(
    el('p', { class: 'ui-text' }, 'This removes for good:'),
    el('ul', { class: 'ui-text account-list' },
      ['every journal, trade, backtest, payment, tag and setting of this account', 'every image in them',
        'your email address and password', 'the copy in this browser, with anything not saved yet'].map((each) => el('li', {}, each))),
    el('p', { class: 'ui-text' }, 'It cannot be undone. Your other devices keep their own copy until you remove it there.'),
    el('form', { class: 'account-form', noValidate: true, onsubmit }, line, progress, trouble,
      el('div', { class: 'ui-actions' }, keep, go)));
  control.focus({ preventScroll: true });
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
