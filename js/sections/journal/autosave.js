// Writing that saves itself. A form gathers what has changed and stores only that, so
// nothing already recorded is ever written over with something older.

const PAUSE = 500; // ms after the last keystroke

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
  let failed = false;
  const wrong = new Map(); // path -> field, where what is typed cannot be stored

  const isEmpty = () => Object.keys(patch).length === 0;

  function set(path, value, pause = 0) {
    const [group, key] = path.split('.');
    if (key) patch[group] = { ...patch[group], [key]: value };
    else patch[group] = value;
    onState('waiting');
    clearTimeout(timer);
    timer = setTimeout(flush, pause);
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

  async function run() {
    while (!isEmpty()) {
      const sending = patch;
      patch = {};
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
        return;
      }
    }
    onState('saved');
  }

  async function flush() {
    clearTimeout(timer);
    if (!running && !isEmpty()) running = run().finally(() => { running = null; });
    await running;
    return isEmpty() && !failed && wrong.size === 0;
  }

  // The last chance on a phone, where a page is put away without being closed.
  const hide = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', hide);
  addEventListener('pagehide', flush);

  function destroy() {
    flush();
    document.removeEventListener('visibilitychange', hide);
    removeEventListener('pagehide', flush);
  }

  return { bind, set, flush, destroy, get invalid() { return wrong.size > 0; },
    /** Something typed here is not in the store yet. */
    get pending() { return wrong.size > 0 || running !== null || !isEmpty(); } };
}
