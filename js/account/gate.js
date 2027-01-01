// Visitors may look at everything. What would type, add, change or delete opens the way in instead.
// It is a courtesy only: the store and the server refuse a visitor's writing by themselves.

import { isVisitor } from '../data/whose.js';
import { notify } from '../app/ui.js';

// The sections, and what they lay over the page: see [data-gated] in calendar.js and gallery.js.
const PLACE = '.shell-main, [data-gated]';
const CONTROLS = 'button, input, select, textarea, label, option, [contenteditable]:not([contenteditable="false"]),'
  + ' [role="button"], [role="textbox"], [role="checkbox"], [role="switch"], [role="combobox"], [role="slider"]';
const ONLY_LOOKING = 'a[href], summary, [data-browse]';

const TEXT_KEYS = ['Enter', 'Backspace', 'Delete', 'Process', 'Unidentified', 'Dead']; // the last three write accents and other scripts
const CHOICE_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'F4'];
const CHOICES = 'select, input:is([type="date"], [type="number"], [type="time"], [type="month"], [type="range"])';

const elementOf = ({ target }) => (target instanceof Element ? target : target?.parentElement);
const isInside = (event) => isVisitor() && Boolean(elementOf(event)?.closest(PLACE));

/** The control that is not a visitor's to use, or null. */
function gated(event) {
  if (!isInside(event)) return null;
  const target = elementOf(event);
  return target.closest(ONLY_LOOKING) ? null : target.closest(CONTROLS);
}

// What begins something new is carried on with once its visitor is signed in. Anything else would touch
// a record, and those on the page may be others by then.
const isBeginning = (control) => control?.matches('button') && /^(add new|add (an )?(expense|income)|create journal)\b/i
  .test(control.textContent.trim());

let asking = null; // one popup, however many events one gesture makes
function ask(control) {
  asking ??= import('./door.js')
    .then(({ openDoor }) => openDoor())
    .then((isIn) => { if (isIn && isBeginning(control) && control.isConnected && !isVisitor()) control.click(); })
    .catch((error) => {
      console.error('AEVUM: signing in could not be opened.', error);
      notify('Signing in could not be opened. Check the connection and try again.', { error: true });
    })
    .finally(() => { asking = null; });
}

function stop(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

const isPage = (control) => control.matches('[role="textbox"]');

// Neither the focus nor a list of choices. The Journal's page may still be selected and copied.
function onmousedown(event) {
  const control = gated(event);
  if (control && !isPage(control)) event.preventDefault();
}

function onclick(event) {
  const control = gated(event);
  if (!control) return;
  stop(event);
  if (isPage(control) && !getSelection().isCollapsed) return; // the end of selecting some words
  ask(control);
}

// Tab must lead through and out again, so only a key that would change something counts. Those
// held with Ctrl or Cmd belong to the browser; what they would paste or undo is caught below.
function wouldChange({ key, altKey, ctrlKey, metaKey }, control) {
  if (ctrlKey || metaKey) return false;
  if (CHOICE_KEYS.includes(key)) return control.matches(CHOICES);
  return TEXT_KEYS.includes(key) || (key?.length === 1 && !altKey);
}

function onkeydown(event) {
  const control = gated(event);
  if (!control || control.matches('button, [role="button"]')) return; // Enter and Space press those: see onclick
  if (!wouldChange(event, control)) return;
  stop(event);
  if (!event.repeat) ask(); // a key still held down when the popup closes does not open it again
}

function onedit(event) {
  if (!isInside(event)) return;
  if (event.type !== 'drop' && elementOf(event).closest('[data-browse]')) return; // words to look for, which nothing stores
  stop(event);
  ask();
}

// Without this the browser would open a dropped file in place of the site.
function ondragover(event) {
  if (!isInside(event)) return;
  stop(event);
}

let started = false;

/** Safe to call more than once. */
export function startGate() {
  if (started) return;
  started = true;
  const listen = (type, listener) => document.addEventListener(type, listener, { capture: true });
  listen('mousedown', onmousedown);
  listen('click', onclick);
  listen('keydown', onkeydown);
  listen('dragenter', ondragover);
  listen('dragover', ondragover);
  // input and change come too late to be prevented, but not to be kept from what would store them.
  for (const type of ['beforeinput', 'input', 'change', 'paste', 'cut', 'drop', 'submit']) listen(type, onedit);
}
