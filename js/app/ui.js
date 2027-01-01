// The small shared parts every section is built from. Styled in css/ui.css.

const styles = new Map();

/** Loads a stylesheet once; resolves when it applies. */
export function useStyles(name) {
  if (!styles.has(name)) {
    styles.set(name, new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL(`../../css/${name}.css`, import.meta.url).href;
      link.onload = link.onerror = () => resolve();
      document.head.append(link);
    }));
  }
  return styles.get(name);
}
useStyles('ui');

/**
 * el('p', { class: 'x', onclick, dataset: {}, 'aria-label': 'y', value }, ...children)
 * Text is always set as text, never as HTML.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name === 'dataset') Object.assign(node.dataset, value);
    else if (name === 'class') node.className = value;
    else if (name in node && !name.includes('-') && name !== 'list' && name !== 'form') node[name] = value;
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  // Once its options are in, a select can take its value.
  if (tag === 'select' && props?.value !== undefined) node.value = props.value;
  return node;
}

/** kind: 'solid' (black), 'line' (outlined), 'quiet' (text only), 'danger' (crimson text). */
export function button(label, onclick, { kind = 'line', ...props } = {}) {
  return el('button', { type: 'button', class: `ui-button is-${kind}`, onclick, ...props }, label);
}

/** Changes a text only when it is another one, so that it is read aloud only when it is news. */
export const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

let fields = 0;

/**
 * A labelled control. control is an input, select or textarea.
 * Returns { node, control, setError(message or null) }.
 */
export function field(label, control, { hint, wide = false } = {}) {
  const id = control.id || `field-${++fields}`;
  control.id = id;
  control.classList.add('ui-control');
  const error = el('span', { class: 'ui-error', id: `${id}-error`, role: 'alert' });
  const help = hint && el('span', { class: 'ui-hint', id: `${id}-hint` }, hint);
  const describe = [help && `${id}-hint`, `${id}-error`].filter(Boolean).join(' ');
  control.setAttribute('aria-describedby', describe);
  const node = el('div', { class: `ui-field${wide ? ' is-wide' : ''}` },
    el('label', { class: 'ui-label', for: id }, label), control, help, error);
  const setError = (message) => {
    error.textContent = message ?? '';
    if (message) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
  };
  return { node, control, setError };
}

export const input = (props) => el('input', { type: 'text', autocomplete: 'off', ...props });

/** A text area that grows with what is written in it. */
export function textarea(props) {
  return el('textarea', { rows: 3, ...props });
}

/** options: strings, or [value, label] pairs. */
export function select(options, props) {
  return el('select', props, options.map((option) => {
    const [value, label] = Array.isArray(option) ? option : [option, option];
    return el('option', { value }, label);
  }));
}

const DOUBLE = 500; // ms within which a second press belongs to the first

/**
 * A sheet of paper over the page. Returns { dialog, body, close, ask }.
 * Escape, the backdrop, the close button and ask() all ask beforeClose(), which may return false.
 */
export function openDialog({ title, size = 'small', onclose, beforeClose }) {
  const before = document.activeElement;
  const opened = performance.now();
  const heading = el('h2', { class: 'ui-dialog-title', id: `dialog-${++fields}` }, title);
  const body = el('div', { class: 'ui-dialog-body' });
  const shut = el('button', { type: 'button', class: 'ui-close', 'aria-label': 'Close', onclick: () => ask() });
  const dialog = el('dialog', { class: `ui-dialog is-${size}`, 'aria-labelledby': heading.id },
    el('div', { class: 'ui-dialog-sheet' }, el('header', { class: 'ui-dialog-head' }, heading, shut), body),
    noticePlace());
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    dialog.close();
    dialog.remove();
    if (before?.isConnected) before.focus({ preventScroll: true });
    onclose?.();
  };
  const ask = async () => {
    if (done || (await beforeClose?.()) === false) return;
    close();
  };
  dialog.addEventListener('cancel', (event) => {
    if (event.target !== dialog) return; // a file picker inside was cancelled
    event.preventDefault();
    ask();
  });
  dialog.addEventListener('close', () => !done && close());
  let pressed = null; // a drag that starts in a field and ends outside must not close it
  dialog.addEventListener('pointerdown', (event) => { pressed = event.target; });
  // The second press of a double click was meant for the button that opened this, whatever lies there now.
  const isLate = (event) => event.detail > 1 || event.timeStamp - opened < DOUBLE;
  dialog.addEventListener('click', (event) => event.target === dialog && pressed === dialog && !isLate(event) && ask());
  dialog.addEventListener('click', (event) => {
    if (event.detail < 2 || event.timeStamp - opened >= DOUBLE) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, body, close, ask };
}

let question = null; // the dialog that is asking

/** Resolves to true only if the visitor presses the named action. Asked again meanwhile, that one is a no. */
export function confirm({ title, text, action = 'Delete' }) {
  if (question?.open) return Promise.resolve(false);
  return new Promise((resolve) => {
    let answer = false;
    const { dialog, body, close } = openDialog({ title, onclose: () => resolve(answer) });
    question = dialog;
    const keep = button('Cancel', () => close());
    body.append(el('p', { class: 'ui-text' }, text),
      el('div', { class: 'ui-actions' }, keep, button(action, () => { answer = true; close(); }, { kind: 'solid' })));
    keep.focus();
  });
}

/** For beforeClose(), when something typed is not saved. */
export const confirmLoss = () => confirm({
  title: 'Close without saving?', text: 'What you have typed will be lost.', action: 'Close',
});

/**
 * One image on the whole screen, to be seen at its real size and moved about: by a press on it, with the
 * button, or with + and - and the arrows. image: an img element.
 */
export function openPicture(image) {
  const stage = el('div', { class: 'ui-stage', tabIndex: 0, role: 'group', 'aria-label': 'The image, which the arrow keys move' }, image);
  const turn = button('', () => show(!isReal()), { kind: 'quiet', hidden: true, 'data-browse': true });
  const isReal = () => stage.classList.contains('is-real');

  function look() {
    turn.hidden = !isReal() && image.naturalWidth <= image.clientWidth + 1;
    turn.textContent = isReal() ? 'Whole image' : 'Real size';
    stage.classList.toggle('is-whole', turn.hidden);
  }

  /** The point that was pressed stays where it is, or else the middle. */
  function show(real, at = null) {
    if (real === isReal() || (real && turn.hidden)) return;
    const from = image.getBoundingClientRect();
    const room = stage.getBoundingClientRect();
    const [x, y] = at ?? [room.left + room.width / 2, room.top + room.height / 2];
    stage.classList.toggle('is-real', real);
    look();
    stage.scrollLeft = ((x - from.left) / from.width) * image.offsetWidth - (x - room.left);
    stage.scrollTop = ((y - from.top) / from.height) * image.offsetHeight - (y - room.top);
  }

  const watch = new ResizeObserver(look);
  const { dialog, body } = openDialog({ title: 'Image', size: 'full', onclose: () => watch.disconnect() });
  dialog.querySelector('.ui-close').before(turn);
  body.append(stage);
  look();
  watch.observe(stage);
  image.addEventListener('load', look);
  image.addEventListener('click', ({ clientX, clientY }) => show(!isReal(), [clientX, clientY]));
  dialog.addEventListener('keydown', (event) => {
    const { key } = event;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    if (step) stage.scrollBy(step[0] * 80, step[1] * 80);
    else if (key === '+' || key === '=') show(true);
    else if (key === '-') show(false);
    else return;
    event.preventDefault();
  });
  stage.focus({ preventScroll: true });
}

// ---------- Notices ----------

// Where notices are said. It is there before the first of them, or a screen reader may miss it. Every
// dialog has one of its own, since nothing outside an open dialog is heard.
const noticePlace = () => el('div', { class: 'ui-notices', 'aria-live': 'polite' });
const foot = noticePlace();
document.body.append(foot);
// The page ends above a notice, so that no control is ever under it: css/ui.css.
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--notice-room', `${foot.offsetHeight}px`);
}).observe(foot);

/** One quiet line at the foot of the screen, or of the open dialog. Pass { error: true } for a failure. */
let notice = null;
let noticeTimer = 0;
export function notify(text, { error = false } = {}) {
  notice?.remove();
  const mine = el('div', { class: `ui-notice${error ? ' is-error' : ''}`, role: 'status' }, text);
  notice = mine;
  ([...document.querySelectorAll('dialog[open] > .ui-notices')].at(-1) ?? foot).append(mine);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => mine.remove(), error ? 7000 : 3000);
}

/**
 * What to say of an error. Only sentences written for people are: those of a DataError, and of an Error
 * made here. What the browser throws has another name, and its words go to the console.
 */
export function sayable(error, otherwise = 'Something went wrong. Try again.') {
  if (['DataError', 'Error'].includes(error?.name) && error.message) return error.message;
  console.error('AEVUM:', error);
  return otherwise;
}

export const loading = () => el('p', { class: 'ui-state', role: 'status' }, 'Loading');

export function emptyState(title, text, ...actions) {
  return el('div', { class: 'ui-state' }, el('p', { class: 'ui-state-title' }, title),
    text && el('p', { class: 'ui-text' }, text), actions.length > 0 && el('div', { class: 'ui-actions' }, actions));
}

export function errorState(error, retry) {
  const said = sayable(error);
  if (said === error?.message) console.error('AEVUM:', error);
  return el('div', { class: 'ui-state is-error', role: 'alert' },
    el('p', { class: 'ui-state-title' }, 'This could not be loaded.'),
    el('p', { class: 'ui-text' }, said),
    retry && el('div', { class: 'ui-actions' }, button('Try again', retry, { 'data-browse': true })));
}

// ---------- Reading what a page shows ----------

/**
 * Returns refresh(), for the first reading and for every change after it. Signing in can bring hundreds of
 * records at once: whatever comes in during a reading is answered by a single one after it.
 * read() gives what take() puts by, after each reading; show() follows the last. Until something is known,
 * `place` holds "Loading", or what went wrong and a way to try again; later a notice says that `what`
 * ('The calendar') is not up to date. patience: ms before "Loading" is worth showing. clears: whether trying
 * again takes the error away at once. isGone(): whether the page has been left.
 */
export function createReader({ place, what, read, take, show = () => {}, isGone, patience = 250, clears = true }) {
  let isKnown = false;
  let reading = false;
  let again = false;
  return async function refresh() {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    const slow = setTimeout(() => !isKnown && !isGone() && place.replaceChildren(loading()), patience);
    try {
      do {
        again = false;
        const found = await read();
        if (isGone()) return;
        isKnown = true;
        take(found);
      } while (again);
      show();
    } catch (error) {
      if (isGone()) return;
      if (isKnown) {
        const said = `${what} could not be brought up to date.`;
        console.error(`AEVUM: ${said}`, error);
        notify(said, { error: true });
      } else {
        place.replaceChildren(errorState(error, () => {
          if (clears) place.replaceChildren();
          refresh();
        }));
      }
    } finally {
      clearTimeout(slow);
      reading = false;
    }
  };
}

/**
 * For a part of a page, which says itself what went wrong. Returns refresh(), which resolves once take() has
 * been given something read after the call; readings that are out of date by then are passed over.
 */
export function readLatest({ read, take, isGone }) {
  let reading = null;
  let again = false;
  return () => {
    again = true;
    reading ??= (async () => {
      try {
        while (again && !isGone()) {
          again = false;
          const found = await read();
          if (!isGone() && !again) take(found);
        }
      } finally {
        reading = null;
      }
    })();
    return reading;
  };
}
