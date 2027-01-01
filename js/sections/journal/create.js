// The sheet that starts a journal: only the day is asked for.

import { formatDate, today } from '../../data/dates.js';
import { journals } from '../../data/store.js';
import { button, el, field, input, openDialog } from '../../app/ui.js';
import { isPlausible } from './wording.js';

export function openCreate({ open }) {
  let closed = false;
  const { body, close } = openDialog({ title: 'New journal', onclose: () => { closed = true; } });
  let turn = 0;

  const day = field('Date', input({ type: 'date', value: today(), required: true }));
  const taken = el('p', { class: 'ui-text journal-taken', role: 'status' });
  const submit = button('Create journal', null, { kind: 'solid', type: 'submit' });

  // A day that is taken is said before anything is pressed, and the same button then opens it.
  async function look() {
    const mine = ++turn;
    const date = day.control.value;
    if (isPlausible(date)) day.setError(null);
    const found = isPlausible(date) ? await journals.byDate(date).catch(() => null) : null;
    if (mine === turn) tell(found && date);
  }
  function tell(date) {
    taken.textContent = date ? `${formatDate(date)} already has a journal. Each day has one.` : '';
    submit.textContent = date ? 'Open journal' : 'Create journal';
  }

  function leaveTo(date) {
    if (closed) return;
    close();
    open(date);
  }

  let busy = false; // a second press must not be answered with "already has a journal"
  async function send(event) {
    event.preventDefault();
    if (busy) return;
    const date = day.control.value;
    if (!isPlausible(date)) {
      day.setError('Choose a day.');
      day.control.focus();
      return;
    }
    busy = true;
    try {
      if (!(await journals.byDate(date))) await journals.create({ date });
      leaveTo(date);
    } catch (error) {
      if (error.code === 'duplicate') tell(date); // another tab was a moment quicker
      else day.setError(error.message);
    }
    busy = false;
  }

  day.control.addEventListener('input', look);
  // Our own words for a missing day, not the browser's.
  body.append(el('form', { class: 'journal-create', noValidate: true, onsubmit: send },
    day.node, taken, el('div', { class: 'ui-actions' }, submit, button('Cancel', () => close(), { kind: 'quiet' }))));
  day.control.focus();
  look();
}
