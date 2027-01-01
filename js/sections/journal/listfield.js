// A short list of words, such as the day's sessions or instruments. What is commonly chosen
// waits as light chips to press; anything else is typed.

import { tagKey } from '../../data/schema.js';
import { el, field, input, useStyles } from '../../app/ui.js';

useStyles('trades');

const same = (a, b) => a.length === b.length && a.every((word, i) => word === b[i]);

/** onchange(list) is called with a new list after every change. */
export function createListField({ label, value = [], suggestions = [], onchange = () => {} }) {
  let list = [...value];
  const usual = new Map(suggestions.map((word) => [tagKey(word), word]));
  const control = input({ maxLength: 200, enterKeyHint: 'done' });
  const { node } = field(label, control);
  const own = el('ul', { class: 'tag-row', 'aria-label': `${label}, added` });
  const light = el('div', { class: 'tag-row', role: 'group', 'aria-label': `${label}, suggestions` });
  control.before(own);
  control.after(light);

  const holds = (word) => list.some((other) => tagKey(other) === tagKey(word));

  function change(next) {
    list = next;
    render();
    onchange([...list]);
  }

  function commit() {
    const words = control.value.split(',').map((word) => word.trim()).filter(Boolean);
    control.value = '';
    const next = [...list];
    for (const word of words) {
      // Spelled as it is suggested, so that 'nq' and 'NQ' are one instrument.
      if (!next.some((other) => tagKey(other) === tagKey(word))) next.push(usual.get(tagKey(word)) ?? word);
    }
    if (next.length > list.length) change(next);
  }

  function remove(word) {
    const others = [...own.querySelectorAll('button')];
    const at = others.indexOf(document.activeElement);
    change(list.filter((other) => other !== word));
    if (at >= 0) (own.querySelectorAll('button')[at] ?? control).focus();
  }

  function toggle(word) {
    if (tagKey(word).startsWith(tagKey(control.value))) control.value = ''; // the start of this very word
    change(holds(word) ? list.filter((other) => tagKey(other) !== tagKey(word)) : [...list, word]);
  }

  const chips = [...usual.values()].map((word) => el('button', {
    type: 'button',
    class: 'tag-chip',
    onclick: () => toggle(word),
    // Leaving the text would add it and move this chip away from under the pointer.
    onpointerdown: (event) => event.preventDefault(),
    onmousedown: (event) => event.preventDefault(),
  }, word));
  light.append(...chips);
  light.hidden = chips.length === 0;

  function render() {
    // A suggestion that is chosen shows it on its own chip; only the rest need one here.
    const rest = list.filter((word) => !usual.has(tagKey(word)));
    own.replaceChildren(...rest.map((word) => el('li', {}, el('button', {
      type: 'button', class: 'tag-chip is-removable', 'aria-label': `Remove ${word}`, onclick: () => remove(word),
    }, word))));
    own.hidden = rest.length === 0;
    for (const chip of chips) chip.setAttribute('aria-pressed', String(holds(chip.textContent)));
  }

  control.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    commit();
  });
  // Seen in the text and not at the key, because phone keyboards do not name their keys.
  control.addEventListener('input', () => control.value.includes(',') && commit());
  control.addEventListener('blur', commit);
  render();

  return {
    node,
    set(next) {
      if (same(next, list)) return;
      list = [...next];
      render();
    },
  };
}
