// Writing that saves itself. A form gathers what has changed and stores only that, so
// nothing already recorded is ever written over with something older.

import { mergeLists, weave } from '../../data/merge.js';
import { follow } from './lines.js';

const PAUSE = 500; // ms after the last keystroke
const LATEST = 2000; // ms after the first one not stored yet, however long the typing goes on
const LATER = 500; // ms until something from elsewhere that could not be shown yet is tried again
export const STILL = 4000; // ms without a keystroke, after which also the line someone is on may change
const COMPOSING = ['compositionstart', 'compositionend'];

const read = (record, path) => path.split('.').reduce((from, key) => from?.[key], record);

/** A text area on which others may be writing too: what part of hold() is for the page. */
function linesIn(control) {
  let typed = 0;
  control.addEventListener('input', () => { typed = Date.now(); });
  const placeOf = (at) => {
    const before = control.value.slice(0, at).split('\n');
    return { line: before.length - 1, offset: before.at(-1).length };
  };
  return {
    value: () => control.value,
    take(base, theirs) {
      const own = control.value.split('\n');
      const woven = weave(base.split('\n'), own, theirs ? theirs.split('\n') : []);
      const places = document.activeElement === control
        ? [control.selectionStart, control.selectionEnd].map(placeOf) : [];
      if (places.length && Date.now() - typed < STILL && !woven.from.includes(places[1].line)) return false;
      const text = woven.lines.join('\n');
      if (text === control.value) return true;
      const { scrollTop, selectionDirection } = control;
      control.value = text;
      if (places.length) {
        const [start, end] = places.map((place) => follow(place, own, woven))
          .map(({ line, offset }) => woven.lines.slice(0, line).reduce((sum, { length }) => sum + length + 1, offset));
        control.setSelectionRange(start, end, selectionDirection);
      }
      control.scrollTop = scrollTop;
      return true;
    },
  };
}

/**
 * save(patch, seen) stores a partial record and returns a promise of the whole one as it is stored then.
 * seen: for what is held (below), what the patch was written on; the store needs it to keep what others
 * have written meanwhile.
 * onState('waiting' | 'saving' | 'saved' | 'error', error) tells the page how it stands.
 *
 * bind(field, 'notes') or bind(field, 'premarket.bias', { parse }): field is what field() in
 * js/app/ui.js returned. parse(text) may throw; its message is shown at the field, what was
 * recorded before stays, and the rest of the form still saves.
 * With `value`, what is stored in it now, the field is a text area that is also followed: what others write
 * appears in it line by line, without touching the line being typed. list(path, value, show) does that
 * for a list, and hold(path, part) for anything else. take(record) hands in what is stored now.
 * set(path, value) is for anything that is not a text control, and refuse(path, value, field, message) for
 * when that cannot be stored. flush() saves now, and resolves to true if everything on the page is stored.
 *
 * drafts, from draftsOf() in js/data/drafts.js, keeps what cannot be stored: bind() puts it back in its
 * field, marked. Each is { text, base }; base is what a held part was written on.
 */
export function createAutosave({ save, onState = () => {}, drafts = null }) {
  let patch = {};
  let timer = 0;
  let running = null;
  let onTheWay = {}; // what is being stored right now
  let first = null; // when the oldest change in the patch was made
  let composing = false; // a word is being put together with an input method
  let draining = false; // the run goes on until nothing is left
  let failed = false;
  const wrong = new Map(); // path -> field, where what is typed cannot be stored

  // What others may be writing on too: path -> { base, value(), take(base, theirs) }. base is the stored value
  // that what is on the page was written on, so it changes only when something of the store's is shown, or
  // when a save has gone through: then it is what was sent, and not what the store made of that, which
  // the page has not shown yet.
  const held = new Map();
  let edition = 0; // saves that went through; a record read before the last of them is too old to show
  let waiting = 0;
  let over = false;

  const isEmpty = () => Object.keys(patch).length === 0;

  function set(path, value, pause = 0) {
    if (wrong.has(path)) {
      wrong.get(path).setError(null);
      wrong.delete(path);
      drafts?.drop(path);
    }
    held.get(path)?.wrote?.(value);
    const [group, key] = path.split('.');
    if (key) patch[group] = { ...patch[group], [key]: value };
    else patch[group] = value;
    onState('waiting');
    first ??= performance.now();
    plan(pause);
  }

  // A word half put together is only stored after a pause, as it always was, never in full flow.
  function plan(pause) {
    clearTimeout(timer);
    timer = setTimeout(due, composing ? pause : Math.min(pause, Math.max(0, first + LATEST - performance.now())));
  }

  /** While something is being stored, it goes right after that. */
  function due() {
    if (running) draining = true;
    else start();
  }

  /** Takes a value back out, when what replaced it cannot be stored. */
  function unset(path) {
    const [group, key] = path.split('.');
    if (!key) delete patch[group];
    else if (patch[group]) {
      delete patch[group][key];
      if (!Object.keys(patch[group]).length) delete patch[group];
    }
  }

  /** What is typed cannot be stored. Without a message nothing is said about it yet. */
  function refuse(path, text, field, message) {
    unset(path);
    wrong.set(path, field);
    drafts?.keep(path, { text, base: held.get(path)?.base });
    if (message) field.setError(message);
  }

  /** part.take(base, theirs) puts in what changed from one to the other, or returns false if that has to wait. */
  function hold(path, part) {
    held.set(path, part);
  }

  function list(path, base, show) {
    let own = base;
    hold(path, {
      base,
      value: () => own,
      wrote: (value) => { own = value; },
      take(was, theirs) {
        own = mergeLists(was, own, theirs);
        show(own);
      },
    });
  }

  /**
   * What is stored now, if it was read at `at`. Returns false if something was saved here since, and it has
   * to be read again. Whatever cannot be shown at this moment is tried again by itself.
   */
  function take(record, at = edition, { own = false } = {}) {
    if (at !== edition) return false;
    clearTimeout(waiting);
    if (over) return true;
    let all = !composing && (own || !running); // what is being stored right now may or may not be in it
    if (all) {
      for (const [path, part] of held) {
        const theirs = read(record, path);
        if (theirs == null || JSON.stringify(theirs) === JSON.stringify(part.base)) continue;
        if (part.take(part.base, theirs) === false) {
          all = false;
          continue;
        }
        part.base = theirs;
        if (wrong.has(path)) drafts?.keep(path, { text: part.value(), base: theirs });
        if (read(patch, path) !== undefined) set(path, part.value(), PAUSE); // it was written on the old one
      }
    }
    if (!all) waiting = setTimeout(() => take(record, at), LATER);
    return true;
  }

  function bind(field, path, { parse = (text) => text, value: stored } = {}) {
    const { control } = field;
    if (stored !== undefined) {
      control.value = stored;
      hold(path, { base: stored, ...linesIn(control) });
    }
    const written = () => {
      let value;
      try {
        value = parse(control.value);
      } catch (error) {
        // Half a number is not a mistake yet: it is pointed out on leaving the field.
        refuse(path, control.value, field, document.activeElement !== control && error.message);
        return;
      }
      field.setError(null);
      set(path, value, PAUSE);
    };
    control.addEventListener(control.localName === 'select' || control.type === 'date' ? 'change' : 'input', written);
    control.addEventListener('blur', () => {
      if (wrong.has(path)) {
        try { parse(control.value); } catch (error) { field.setError(error.message); }
      }
      flush();
    });
    const draft = drafts?.read(path);
    if (draft) {
      control.value = draft.text;
      if (held.has(path)) held.get(path).base = draft.base; // take() adds what others have written since
      written();
    }
    return field;
  }

  // Newer writing wins over what could not be stored, key by key.
  function merge(older, newer) {
    const merged = { ...older, ...newer };
    for (const key of Object.keys(older)) {
      const both = [older[key], newer[key]];
      if (both.every((v) => v && typeof v === 'object' && !Array.isArray(v))) merged[key] = { ...both[0], ...both[1] };
    }
    return merged;
  }

  /** From each part held that is in the patch, its base, in the shape of the patch. */
  function seenBy(sending) {
    const seen = {};
    for (const [path, { base }] of held) {
      if (read(sending, path) === undefined) continue;
      const [group, key] = path.split('.');
      if (key) seen[group] = { ...seen[group], [key]: base };
      else seen[group] = base;
    }
    return seen;
  }

  async function saveOnce() {
    const sending = patch;
    patch = {};
    onTheWay = sending;
    first = null;
    onState('saving');
    let stored;
    try {
      stored = await save(sending, seenBy(sending));
      failed = false;
    } catch (error) {
      onTheWay = {};
      patch = merge(sending, patch); // kept, and tried again with the next change
      failed = true;
      const field = error.field && [...wrong].find(([path]) => path === error.field)?.[1];
      field?.setError(error.message);
      onState('error', error);
      return;
    }
    onTheWay = {};
    edition += 1;
    for (const [path, part] of held) part.base = read(sending, path) ?? part.base;
    if (stored) take(stored, edition, { own: true });
  }

  /** One save after the other. What is typed meanwhile keeps its own pause, unless all of it is wanted now. */
  function start() {
    if (isEmpty()) return;
    running = (async () => {
      try {
        do await saveOnce(); while (draining && !failed && !isEmpty());
        if (!failed) onState(isEmpty() ? 'saved' : 'waiting');
      } finally {
        running = null;
        draining = false;
      }
    })();
  }

  async function flush() {
    clearTimeout(timer);
    if (!running) start();
    if (running) draining = true;
    await running;
    return isEmpty() && !failed && wrong.size === 0;
  }

  // The last chance on a phone, where a page is put away without being closed.
  const hide = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', hide);
  addEventListener('pagehide', flush);
  const compose = ({ type }) => {
    composing = type === 'compositionstart';
    if (!composing && first !== null) plan(PAUSE); // it may have been held back by the word
  };
  for (const type of COMPOSING) document.addEventListener(type, compose);

  function destroy() {
    over = true;
    clearTimeout(waiting);
    flush();
    document.removeEventListener('visibilitychange', hide);
    removeEventListener('pagehide', flush);
    for (const type of COMPOSING) document.removeEventListener(type, compose);
  }

  return { bind, hold, list, set, refuse, take, flush, destroy, get invalid() { return wrong.size > 0; },
    isWrong: (path) => wrong.has(path),
    /** What can be stored and is not yet, as a patch. */
    get unsaved() { return merge(onTheWay, patch); },
    get edition() { return edition; },
    /** Something that can be stored is not stored yet; after flush(), because it failed. */
    get stuck() { return running !== null || !isEmpty(); },
    /** Something typed here is not in the store yet. */
    get pending() { return wrong.size > 0 || running !== null || !isEmpty(); } };
}
