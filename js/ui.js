// The small shared parts every section is built from. Styled in css/ui.css.

const styles = new Map();

/** Loads a stylesheet once; resolves when it applies. */
export function useStyles(name) {
  if (!styles.has(name)) {
    styles.set(name, new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL(`../css/${name}.css`, import.meta.url).href;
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
  node.querySelector('label').htmlFor = id;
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

/**
 * A sheet of paper over the page. Returns { dialog, body, close }.
 * Escape, the backdrop and the close button all ask beforeClose(), which may return false.
 */
export function openDialog({ title, size = 'small', onclose, beforeClose }) {
  const before = document.activeElement;
  const heading = el('h2', { class: 'ui-dialog-title', id: `dialog-${++fields}` }, title);
  const body = el('div', { class: 'ui-dialog-body' });
  const shut = el('button', { type: 'button', class: 'ui-close', 'aria-label': 'Close', onclick: () => ask() });
  const dialog = el('dialog', { class: `ui-dialog is-${size}`, 'aria-labelledby': heading.id },
    el('div', { class: 'ui-dialog-sheet' }, el('header', { class: 'ui-dialog-head' }, heading, shut), body));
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
  dialog.addEventListener('click', (event) => event.target === dialog && pressed === dialog && ask());
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, body, close };
}

/** Resolves to true only if the visitor presses the named action. */
export function confirm({ title, text, action = 'Delete' }) {
  return new Promise((resolve) => {
    let answer = false;
    const { body, close } = openDialog({ title, onclose: () => resolve(answer) });
    const keep = button('Cancel', () => close());
    body.append(el('p', { class: 'ui-text' }, text),
      el('div', { class: 'ui-actions' }, keep, button(action, () => { answer = true; close(); }, { kind: 'solid' })));
    keep.focus();
  });
}

/** One quiet line at the foot of the screen. Pass { error: true } for a failure. */
let notice = null;
let noticeTimer = 0;
export function notify(text, { error = false } = {}) {
  notice ??= el('div', { class: 'ui-notice', role: 'status' });
  notice.textContent = text;
  notice.classList.toggle('is-error', error);
  // Above an open dialog, not under it.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(notice);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.remove(), error ? 7000 : 3000);
}

export const loading = (text = 'Loading') => el('p', { class: 'ui-state', role: 'status' }, text);

export function emptyState(title, text, ...actions) {
  return el('div', { class: 'ui-state' }, el('p', { class: 'ui-state-title' }, title),
    text && el('p', { class: 'ui-text' }, text), actions.length > 0 && el('div', { class: 'ui-actions' }, actions));
}

export function errorState(error, retry) {
  console.error('AEVUM:', error);
  return el('div', { class: 'ui-state is-error', role: 'alert' },
    el('p', { class: 'ui-state-title' }, 'This could not be loaded.'),
    el('p', { class: 'ui-text' }, error?.message ?? 'Something went wrong.'),
    retry && el('div', { class: 'ui-actions' }, button('Try again', retry, { 'data-browse': true })));
}
