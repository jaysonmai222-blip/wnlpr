// Choosing tags. Closed, it shows only the chosen ones; the whole list opens underneath.

import { subscribe, tags } from '../../data/store.js';
import { tagKey } from '../../data/schema.js';
import { button, el, field, input, notify, useStyles } from '../../app/ui.js';

useStyles('trades');

const byName = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
let pickers = 0;

/** onchange(tags) is called with a new list after every change made here. */
export function createTagPicker({ value = [], onchange = () => {} } = {}) {
  let chosen = [...value];
  let known = [];
  let shown = [...chosen]; // in this order until it is opened or closed, so nothing moves when pressed
  let open = false;
  let editing = false;
  let gone = false;
  let adding = Promise.resolve(); // one after the other, so a quick second tag is not lost

  const holds = (list, name) => list.some((other) => tagKey(other) === tagKey(name));

  const chips = el('div', { class: 'tag-row' });
  const none = el('p', { class: 'tag-none' }, 'No tags chosen');
  const more = button('Choose tags', () => setOpen(!open), { kind: 'quiet' });
  const custom = field('New tag', input({ maxLength: 200, enterKeyHint: 'done' }));
  const add = button('Add tag', () => addTyped());
  const edit = button('Edit list', () => {
    editing = !editing;
    render();
  }, { kind: 'quiet' });
  const help = el('p', { class: 'ui-hint' },
    'Press a tag to take it off the list. Days and trades that already use it keep it.');
  const panel = el('div', { class: 'tag-panel', id: `tag-panel-${++pickers}`, hidden: true },
    help, el('div', { class: 'tag-new' }, custom.node, add, edit));
  more.setAttribute('aria-controls', panel.id);
  const node = el('div', { class: 'tag-picker', role: 'group', 'aria-label': 'Tags' },
    el('div', { class: 'tag-line' }, none, chips, more), panel);

  function chip(name) {
    if (editing) {
      return el('button', {
        type: 'button', class: 'tag-chip is-removable', dataset: { tag: tagKey(name) },
        'aria-label': `Take ${name} off the list`, onclick: () => forget(name),
      }, name);
    }
    return el('button', {
      type: 'button', class: 'tag-chip', dataset: { tag: tagKey(name) },
      'aria-pressed': String(holds(chosen, name)), onclick: () => toggle(name),
    }, name);
  }

  function render() {
    const before = [...chips.children];
    const at = before.indexOf(document.activeElement);
    const names = editing ? known : shown;
    chips.replaceChildren(...names.map(chip));
    if (at >= 0) {
      const same = [...chips.children].find((other) => other.dataset.tag === before[at].dataset.tag);
      (same ?? chips.children[at] ?? chips.lastElementChild ?? more).focus({ preventScroll: true });
    }
    chips.hidden = names.length === 0;
    none.hidden = names.length > 0;
    none.textContent = open ? 'The list is empty' : 'No tags chosen';
    more.textContent = open ? 'Done' : 'Choose tags';
    more.setAttribute('aria-label', open ? 'Done choosing tags' : 'Choose tags');
    more.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    help.hidden = !editing;
    edit.textContent = editing ? 'Finish editing' : 'Edit list';
    edit.setAttribute('aria-pressed', String(editing));
  }

  function arrange() {
    shown = open
      ? [...chosen, ...known.filter((name) => !holds(chosen, name)).sort(byName)]
      : [...chosen];
  }

  function setOpen(next) {
    open = next;
    editing = false;
    custom.setError(null);
    arrange();
    render();
  }

  function toggle(name) {
    chosen = holds(chosen, name)
      ? chosen.filter((other) => tagKey(other) !== tagKey(name)) : [...chosen, name];
    render();
    onchange([...chosen]);
  }

  function addTyped() {
    const typed = custom.control.value;
    if (typed.trim()) adding = adding.then(() => addOne(typed));
    else custom.control.focus();
  }

  async function addOne(typed) {
    try {
      const name = await tags.add(typed); // spelled as it is listed, if it was there already
      if (gone) return;
      if (custom.control.value === typed) custom.control.value = '';
      custom.setError(null);
      if (!holds(known, name)) known.push(name);
      if (!holds(shown, name)) shown.push(name);
      if (!holds(chosen, name)) toggle(name);
      else render();
      custom.control.focus();
    } catch (error) {
      custom.setError(error.message);
    }
  }

  async function forget(name) {
    try {
      await tags.remove(name);
    } catch (error) {
      notify(error.message, { error: true });
    }
  }

  async function load() {
    try {
      const list = await tags.list();
      if (gone) return;
      known = list;
      if (open) {
        // Those already there keep their places.
        shown = shown.filter((name) => holds(known, name) || holds(chosen, name));
        shown.push(...known.filter((name) => !holds(shown, name)));
      }
      render();
    } catch (error) {
      if (!gone) custom.setError(error.message);
    }
  }

  custom.control.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    addTyped();
  });
  const stop = subscribe(({ store }) => store === 'tags' && load());
  render();
  load();

  return {
    node,
    set(next) {
      if (next.length === chosen.length && next.every((name, i) => name === chosen[i])) return;
      chosen = [...next];
      arrange();
      render();
    },
    destroy() {
      gone = true;
      stop();
    },
  };
}
