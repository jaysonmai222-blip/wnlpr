// Finding days on the wall: what each day says, what was asked for, and the quiet line where one asks.
// Nothing is kept in the store. What was asked stands beside the wall's place in the browser's history,
// so Back finds it again and the address stays as it was.

import { formatDate, isDate } from '../../data/dates.js';
import { tagKey } from '../../data/schema.js';
import { button, el, input } from '../../app/ui.js';
import { pageOf } from '../../data/earlier.js';

// ---------- What a day says ----------

const MONTHS = Array.from({ length: 12 }, (_, i) => formatDate(`2000-${String(i + 1).padStart(2, '0')}`, 'month').split(' ')[0].toLowerCase());
const LATER = [['missed', 'Missed'], ['violations', 'Violation'], ['hypothetical', 'Hypothetical']];
const DEAL = ['setup', 'trigger', 'confluences', 'management', 'quality', 'mistakes', 'notes'];
const PRICES = ['entry', 'stop', 'target', 'exit', 'size'];

/** What people can filter by, and what of a day and of its trades counts for it. */
const KINDS = [
  ['tags', 'Tags', (day, trades) => [...day.tags, ...trades.flatMap((trade) => trade.tags)]],
  ['sessions', 'Sessions', (day, trades) => [...day.sessions, ...trades.map((trade) => trade.session)]],
  ['instruments', 'Instruments', (day, trades) => [...day.instruments, ...trades.map((trade) => trade.instrument)]],
];

/** Capitals, and the curly signs that phones put in, make no difference. As long as the text was, nearly always. */
const fold = (text) => text.normalize('NFC').toLowerCase().replace(/[‘’]/g, '\'').replace(/[“”]/g, '"').replace(/[−–]/g, '-');

/** Everything written on a day, ready to be looked through. journal: as journals.list({ trades: true }) gives it. */
export function readingOf(journal) {
  const { trades = [] } = journal;
  const lines = [];
  const add = (text, label = '') => {
    for (const part of (text ?? '').split('\n')) if (part.trim()) lines.push({ label, text: part, low: fold(part) });
  };
  for (const { text } of pageOf(journal, [])) add(text);
  for (const [i, trade] of trades.entries()) {
    const label = `Trade ${i + 1}`;
    add([trade.instrument, trade.direction, trade.session].filter(Boolean).join(', '), label);
    for (const key of DEAL) add(trade[key], label);
    add(PRICES.filter((key) => trade[key]).map((key) => `${key} ${trade[key]}`).join(', '), label);
    add(trade.tags.join(', '), label);
    add(trade.hypothetical, 'Hypothetical');
  }
  for (const [key, label] of LATER) add(journal[key], label);

  const names = {};
  for (const [kind, label, of] of KINDS) {
    names[kind] = new Map(of(journal, trades).filter((name) => name.trim()).map((name) => [tagKey(name), name.trim()]));
    add(journal[kind].join(', '), label);
  }
  const { date } = journal;
  return {
    lines,
    low: lines.map((line) => line.low).join('\n'),
    names,
    date: date ? date.split('-').map(Number) : null,
    said: date ? formatDate(date, 'long').toLowerCase().split(/\W+/) : [], // 'thursday', 'december', '10', '2026'
  };
}

// ---------- What was asked for ----------

const monthOf = (word = '') => {
  const name = word.replace(/\.$/, '');
  return name.length < 3 ? 0 : MONTHS.findIndex((month) => month.startsWith(name) || (name === 'sept' && month === 'september')) + 1;
};
const dayOf = (word = '') => {
  const day = Number(/^(\d{1,2})(st|nd|rd|th)?$/.exec(word)?.[1]);
  return day >= 1 && day <= 31 ? day : 0;
};
const yearOf = (word = '') => (/^\d{4}$/.test(word) ? Number(word) : 0);
const real = (year, month, day) => isDate([String(year || 2000).padStart(4, '0'), ...[month, day || 1].map((n) => String(n).padStart(2, '0'))].join('-'));

/** '2026-12-10', '2026-12', '12/10', '12/10/2026', '10.12.2026' -> [year, month, day], 0 for what is not said. Otherwise null. */
function inFigures(word) {
  const ways = [
    [/^(\d{4})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/, (y, m, d) => [y, m, d]],
    [/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, (d, m, y) => [y, m, d]],
    [/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/, (m, d, y) => (m > 12 ? [y, d, m] : [y, m, d])], // as in America, unless that is no day
  ];
  for (const [form, order] of ways) {
    const found = form.exec(word);
    if (!found) continue;
    const date = order(...found.slice(1).map((n) => Number(n ?? 0)));
    return real(...date) ? date : null;
  }
  return null;
}

/** The words asked for: { text, date?: [year, month, day] }. 'dec 10 swept' is one date and one word. */
function termsOf(query) {
  const words = fold(query).split(/\s+/).map((word) => word.replace(/^,+|[,;]+$/g, '')).filter(Boolean);
  const terms = [];
  for (let i = 0; i < words.length; i += 1) {
    const from = i;
    let date = inFigures(words[i]);
    const month = date ? 0 : monthOf(words[i]);
    if (month) {
      let day = dayOf(words[i + 1]);
      let before = false;
      if (day) i += 1;
      else if (terms.length && !terms.at(-1).date) { // '10 dec'
        day = dayOf(terms.at(-1).text);
        before = Boolean(day);
      }
      const year = yearOf(words[i + 1]);
      if (year) i += 1;
      if ((day || year) && real(year, month, day)) {
        date = [year, month, day];
        if (before) terms.pop();
        terms.push({ text: words.slice(from - before, i + 1).join(' '), date });
        continue;
      }
      i = from;
    }
    terms.push(date ? { text: words[i], date } : { text: words[i] });
  }
  return terms;
}

/** A date may also be written about on another day. A part of a word is enough in a text; of a date, its beginning. */
function says({ low, date, said }, term) {
  if (low.includes(term.text)) return true;
  if (term.date) return Boolean(date) && term.date.every((part, i) => !part || part === date[i]);
  return said.some((word) => word === term.text || (term.text.length > 2 && word.startsWith(term.text)));
}

const BEFORE = 16; // letters of the line that come before what was found
const MOST = 160;

/** The line that says most of it: { label, parts: [{ text, hit }] }, or null if only the date does. */
function lineFound({ lines }, terms) {
  let best = null;
  let most = 0;
  for (const line of lines) {
    const hits = terms.filter(({ text }) => line.low.includes(text)).length;
    if (hits > most) [best, most] = [line, hits];
    if (hits === terms.length) break;
  }
  if (!best) return null;
  const { label, text, low } = best;
  if (low.length !== text.length) return { label, parts: [{ text: text.slice(0, MOST), hit: false }] }; // a rare letter; only the marks are left out
  const marks = terms.flatMap(({ text: word }) => {
    const at = low.indexOf(word);
    return at < 0 ? [] : [[at, at + word.length]];
  }).sort((a, b) => a[0] - b[0]);
  let start = Math.max(0, marks[0][0] - BEFORE);
  if (start) start = Math.min(marks[0][0], (text.indexOf(' ', start) + 1) || start);
  const end = Math.min(text.length, start + MOST);
  const parts = start ? [{ text: '… ', hit: false }] : [];
  let at = start;
  for (const [from, to] of marks) {
    if (from < at || to > end) continue;
    parts.push({ text: text.slice(at, from), hit: false }, { text: text.slice(from, to), hit: true });
    at = to;
  }
  parts.push({ text: text.slice(at, end) + (end < text.length ? '…' : ''), hit: false });
  return { label, parts: parts.filter((part) => part.text) };
}

// ---------- The line ----------

const PAUSE = 400; // ms; Safari allows a hundred notes in the history in half a minute
const byName = ([, a], [, b]) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });

const isTyping = (target) => target instanceof Element
  && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');

/**
 * isWall(): whether the address is the wall's now. onchange() when something else is asked for, or the
 * names to filter by are wanted for the first time.
 */
export function createSearch({ words, isWall, onchange }) {
  let terms = [];
  let chosen = new Map(KINDS.map(([kind]) => [kind, new Map()])); // kind -> key -> name
  let used = null; // the same of all that is used, once it has been read
  let open = false;
  let noting = 0;

  const box = input({
    type: 'search', class: 'journal-search-words', placeholder: words.find, 'aria-label': words.find, 'aria-keyshortcuts': '/',
    title: 'Press / to come here', enterKeyHint: 'search', spellcheck: false, 'data-browse': true, oninput, onblur: note, onkeydown,
  });
  const filter = button('Filter', () => {
    open = !open;
    render();
    if (open) onchange();
  }, { kind: 'quiet', 'data-browse': true });
  const clearer = button('Clear', clear, { kind: 'quiet', 'data-browse': true });
  const panel = el('div', { class: 'journal-search-names', id: 'journal-search-names' });
  filter.setAttribute('aria-controls', panel.id);
  const node = el('div', { class: 'journal-search', role: 'search', 'aria-label': words.find, hidden: true },
    el('div', { class: 'journal-search-line' }, box, filter, clearer), panel);

  const anyChosen = () => [...chosen.values()].some((names) => names.size);
  const isActive = () => terms.length > 0 || anyChosen();

  function chip(kind, key, name) {
    return button(name, () => {
      const names = chosen.get(kind);
      if (!names.delete(key)) names.set(key, name);
      changed();
      note();
    }, { class: 'tag-chip', 'aria-pressed': String(chosen.get(kind).has(key)), 'data-browse': true, dataset: { key: `${kind} ${key}` } });
  }

  /** Closed, only what is chosen is shown. */
  function render() {
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const all = open && used ? used : chosen;
    const groups = KINDS.flatMap(([kind, label]) => {
      const names = [...new Map([...all.get(kind), ...chosen.get(kind)])].sort(byName);
      return names.length ? [el('div', { class: 'journal-search-kind', role: 'group', 'aria-label': label },
        open && el('span', { class: 'ui-label', 'aria-hidden': 'true' }, label),
        el('div', { class: 'tag-row' }, names.map(([key, name]) => chip(kind, key, name))))] : [];
    });
    if (open && used) groups.push(el('p', { class: 'ui-hint' }, groups.length ? 'Choose several, and only what has all of them is shown.' : 'No tags, sessions or instruments are used yet.'));
    panel.replaceChildren(...groups);
    panel.classList.toggle('is-open', open);
    panel.hidden = !groups.length;
    filter.setAttribute('aria-expanded', String(open));
    clearer.hidden = !isActive();
    if (focused) ([...panel.querySelectorAll('button')].find((each) => each.dataset.key === focused) ?? filter).focus({ preventScroll: true });
  }

  function changed() {
    terms = termsOf(box.value);
    render();
    onchange();
  }

  function oninput() {
    changed();
    clearTimeout(noting);
    noting = setTimeout(note, PAUSE);
  }

  function onkeydown(event) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (isActive()) clear();
      else box.blur();
    } else if (event.key === 'Enter' && matchMedia('(pointer: coarse)').matches) box.blur(); // puts the keyboard of a phone away
  }

  function clear() {
    box.value = '';
    for (const names of chosen.values()) names.clear();
    changed();
    note();
    box.focus({ preventScroll: true });
  }

  /** Writes what is asked beside this place in the history. No new step. */
  function note() {
    clearTimeout(noting);
    if (!isWall()) return;
    const search = { words: box.value, chosen: [...chosen].flatMap(([kind, names]) => [...names.values()].map((name) => [kind, name])) };
    try {
      history.replaceState({ ...history.state, search }, '');
    } catch { /* too many at once; the next one tells it */ }
  }

  /** Takes up what was asked at this place in the history. Resolves to whether that is something else. A new place carries on with what was. */
  function recall() {
    const kept = isWall() ? history.state?.search : null;
    const before = JSON.stringify([box.value, [...chosen].map(([, names]) => [...names.keys()])]);
    if (kept) {
      box.value = String(kept.words ?? '');
      for (const [kind, names] of chosen) {
        names.clear();
        for (const [of, name] of kept.chosen ?? []) if (of === kind) names.set(tagKey(name), name);
      }
      terms = termsOf(box.value);
      render();
    }
    note();
    return before !== JSON.stringify([box.value, [...chosen].map(([, names]) => [...names.keys()])]);
  }

  // Only when nobody is writing, and the wall is what is in front.
  function onslash(event) {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (isTyping(event.target) || !node.getClientRects().length || node.closest('[inert]') || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    box.focus();
    box.select();
  }
  document.addEventListener('keydown', onslash);
  render();

  return {
    node,
    note,
    recall,
    clear,
    focus: () => box.focus({ preventScroll: true }),
    get isActive() { return isActive(); },
    /** Whether the days must be read whole: to look through them, or to name what they use. */
    get isWanted() { return isActive() || open; },
    /** readings: of all days, newest first, so that a name is spelled as it was last. */
    offer(readings) {
      used = new Map(KINDS.map(([kind]) => [kind, new Map()]));
      for (const { names } of readings) {
        for (const [kind, all] of used) for (const [key, name] of names[kind]) if (!all.has(key)) all.set(key, name);
      }
      if (open) render();
    },
    /** All of it must be there. */
    accepts: (reading) => [...chosen].every(([kind, names]) => [...names.keys()].every((key) => reading.names[kind].has(key)))
      && terms.every((term) => says(reading, term)),
    found: (reading) => (terms.length ? lineFound(reading, terms) : null),
    destroy() {
      clearTimeout(noting);
      document.removeEventListener('keydown', onslash);
    },
  };
}
