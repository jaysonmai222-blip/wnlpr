// Writing that saves itself. A form gathers what has changed and stores only that, so
// nothing already recorded is ever written over with something older.

const PAUSE = 500; // ms after the last keystroke
const LATEST = 2000; // ms after the first one not stored yet, however long the typing goes on
const COMPOSING = ['compositionstart', 'compositionend'];

/**
 * save(patch) stores a partial record and returns a promise.
 * onState('waiting' | 'saving' | 'saved' | 'error', error) tells the page how it stands.
 *
 * bind(field, 'notes') or bind(field, 'premarket.bias', { parse }): field is what field() in
 * js/ui.js returned. parse(text) may throw; its message is shown at the field, what was
 * recorded before stays, and the rest of the form still saves.
 * set(path, value) is for anything that is not a text control. flush() saves now, and
 * resolves to true if everything on the page is stored.
 */
export function createAutosave({ save, onState = () => {} }) {
  let patch = {};
  let timer = 0;
  let running = null;
  let first = null; // when the oldest change in the patch was made
  let composing = false; // a word is being put together with an input method
  let draining = false; // the run goes on until nothing is left
  let failed = false;
  const wrong = new Map(); // path -> field, where what is typed cannot be stored

  const isEmpty = () => Object.keys(patch).length === 0;

  function set(path, value, pause = 0) {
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

  function bind(field, path, { parse = (text) => text } = {}) {
    const { control } = field;
    control.addEventListener(control.localName === 'select' || control.type === 'date' ? 'change' : 'input', () => {
      let value;
      try {
        value = parse(control.value);
      } catch (error) {
        unset(path);
        wrong.set(path, field);
        // Half a number is not a mistake yet: it is pointed out on leaving the field.
        if (document.activeElement !== control) field.setError(error.message);
        return;
      }
      wrong.delete(path);
      field.setError(null);
      set(path, value, PAUSE);
    });
    control.addEventListener('blur', () => {
      if (wrong.has(path)) {
        try { parse(control.value); } catch (error) { field.setError(error.message); }
      }
      flush();
    });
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

  async function saveOnce() {
    const sending = patch;
    patch = {};
    first = null;
    onState('saving');
    try {
      await save(sending);
      failed = false;
    } catch (error) {
      patch = merge(sending, patch); // kept, and tried again with the next change
      failed = true;
      const field = error.field && [...wrong].find(([path]) => path === error.field)?.[1];
      field?.setError(error.message);
      onState('error', error);
    }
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
    flush();
    document.removeEventListener('visibilitychange', hide);
    removeEventListener('pagehide', flush);
    for (const type of COMPOSING) document.removeEventListener(type, compose);
  }

  return { bind, set, flush, destroy, get invalid() { return wrong.size > 0; },
    /** Something typed here is not in the store yet. */
    get pending() { return wrong.size > 0 || running !== null || !isEmpty(); } };
}
