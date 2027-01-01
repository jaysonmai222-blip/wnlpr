// The day's trades: a line each, which opens in place into its form. Everything written saves itself.

import { draftsOf } from '../../data/drafts.js';
import { TRADE, clean } from '../../data/schema.js';
import { editMoney, formatMoney, parseMoney } from '../../data/money.js';
import { doubtR, suggestR } from '../../data/results.js';
import { backtestBook, journalBook } from '../../data/store.js';
import { button, confirm, el, errorState, field, input, notify, readLatest, select, textarea, useStyles } from '../../app/ui.js';
import { createAutosave } from './autosave.js';
import { meansWords, readData, sayLeftOut } from './clipboard.js';
import { createGallery } from './gallery.js';
import { createTagPicker } from './tags.js';

useStyles('trades');

export const SESSIONS = ['Asia', 'London', 'New York AM', 'New York PM'];
const DIRECTIONS = [['', 'Not set'], ['long', 'Long'], ['short', 'Short']];
const NOT_PASTED = 'That could not be pasted. Copy the image itself and try again.';
const DIRECTION = new Map([['long', 'Long'], ['short', 'Short']]);

let made = 0;

const inR = (r) => `${String(r).replace('-', '−')}R`;
// Checked as it is typed by the store's own rules, so one bad number never holds up the rest.
const checked = (key) => (text) => clean(TRADE, { [key]: text })[key];

/** What doubtR() found, said calmly: which R counts, and why not the other. */
function doubtWords({ why, written, worked, r }, pnlCents) {
  if (why === 'different') return `The prices give ${inR(worked)}. The R written here is the one that counts.`;
  const result = `the P&L is a ${pnlCents > 0 ? 'gain' : 'loss'}`;
  if (written === null) return `The prices give ${inR(worked)}, but ${result}. This trade is left out of the R figures.`;
  return r === null ? `Left out of the R figures: this says ${inR(written)}, but ${result}.`
    : `${inR(written)} does not count, because ${result}. The ${inR(r)} the prices give counts instead.`;
}

// What was once written in the details is not hidden behind them.
const DETAILS = ['size', 'entry', 'stop', 'target', 'exit', 'session', 'setup', 'trigger', 'confluences',
  'management', 'quality', 'mistakes', 'notes', 'hypothetical'];
const detailed = (trade) => trade.tags.length > 0 || DETAILS.some((key) => trade[key]);

/** The images of a page that were copied here. They are records, and come without files. */
async function copiedImages({ html }) {
  const figures = new DOMParser().parseFromString(html, 'text/html').querySelectorAll('figure[data-image]');
  const found = await Promise.all([...figures].map(async ({ dataset: { image: id } }) => (
    await journalBook.images.get(id) ?? await backtestBook.images.get(id))));
  return found.filter(Boolean).map(({ blob }) => blob);
}

/** One trade. list gives { book, sessionsId, onRemove(id), onMove(id, by) }. */
function createRow(record, { book, sessionsId, onRemove, onMove }) {
  const { trades, images } = book;
  const { id, journalId } = record;
  let known = record; // as last stored
  let number = 0;
  let total = 0;
  let panel = null; // made when first opened, and kept, so nothing typed is lost by closing
  let form = null;
  let gone = false;
  const drafts = draftsOf(`trade:${id}`); // what was typed here and cannot be stored

  const part = (name) => el('span', { class: `trade-${name}` });
  const parts = Object.fromEntries(['number', 'instrument', 'direction', 'session', 'setup', 'r', 'pnl'].map((name) => [name, part(name)]));
  const holder = el('div', { class: 'trade-panel', id: `trade-panel-${++made}`, hidden: true });
  const canMove = (by) => number + by >= 1 && number + by <= total;
  const mover = (label, by) => button(label, async ({ currentTarget }) => {
    if (!canMove(by)) return;
    await onMove(id, by);
    currentTarget.focus(); // moving it took the focus away
  }, { kind: 'quiet' });
  const [up, down] = [mover('Move up', -1), mover('Move down', 1)];
  const movers = el('div', { class: 'trade-move' }, up, down);
  const toggle = el('button', {
    type: 'button', class: 'trade-toggle', 'aria-expanded': 'false', 'aria-controls': holder.id, 'data-browse': true,
    onclick: () => setOpen(holder.hidden),
  });
  // On a phone the session and the setup share a line. The spaces are for screen readers.
  const more = el('span', { class: 'trade-more' }, parts.session, ' ', parts.setup);
  for (const span of [parts.number, parts.instrument, parts.direction, more, parts.r, parts.pnl]) toggle.append(span, ' ');
  toggle.append(el('span', { class: 'trade-sign', 'aria-hidden': 'true' }));
  const node = el('li', { class: 'trade-row' }, el('h3', { class: 'trade-heading' }, toggle), holder);

  function render() {
    const { instrument, direction, session, setup, r, pnlCents } = known;
    parts.number.textContent = `${number}`;
    parts.instrument.textContent = instrument || 'Untitled';
    parts.instrument.classList.toggle('is-blank', !instrument);
    parts.direction.textContent = DIRECTION.get(direction) ?? '';
    parts.session.textContent = session;
    parts.setup.textContent = setup;
    parts.r.textContent = r && inR(r);
    const status = pnlCents === null ? 'blank' : ['loss', 'flat', 'gain'][Math.sign(pnlCents) + 1];
    parts.pnl.className = `trade-pnl is-${status}`;
    parts.pnl.textContent = pnlCents === null ? 'Not recorded' : formatMoney(pnlCents, { sign: true });
    const isWrong = form ? form.invalid : drafts.any; // also from an earlier visit, before it is opened
    node.classList.toggle('is-wrong', isWrong);
    movers.hidden = total < 2;
    for (const [move, by] of [[up, -1], [down, 1]]) {
      move.setAttribute('aria-label', `${move.textContent}: trade ${number} of ${total}`);
      move.setAttribute('aria-disabled', String(!canMove(by))); // not `disabled`, which would drop the focus
    }
    toggle.title = isWrong ? 'Something in this trade is not saved' : '';
  }

  function setOpen(open) {
    if (open && !panel) panel = createPanel();
    holder.hidden = !open;
    node.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) form?.flush();
    render();
  }

  // A newer record, from a save here or from another tab.
  function take(next) {
    if (next.updatedAt < known.updatedAt) return;
    known = next;
    panel?.sync();
    render();
  }

  function createPanel() {
    const fields = new Map(); // key -> { control, parse, text, base }; base is the text last known to be stored

    const state = el('p', { class: 'trade-state', role: 'status' });
    const retry = button('Try again', () => form.flush(), { kind: 'quiet', hidden: true });

    form = createAutosave({
      drafts,
      async save(patch, seen) {
        if (gone) return null; // deleted while this was waiting
        const stored = await trades.update(id, patch, { seen });
        for (const key of Object.keys(patch)) {
          const entry = fields.get(key);
          if (entry && holds(entry, patch[key])) entry.base = entry.control.value;
        }
        take(stored);
        return stored; // the texts and tags take it from here
      },
      onState(name, error) {
        const words = {
          waiting: '', saving: 'Saving', error: `Not saved. ${error?.message ?? ''}`,
          saved: form?.invalid ? 'Saved, except what is marked' : 'Saved',
        };
        state.textContent = words[name];
        state.classList.toggle('is-error', name === 'error');
        retry.hidden = name !== 'error';
        render();
      },
    });

    function holds({ control, parse }, value) {
      try {
        return parse(control.value) === value;
      } catch {
        return false;
      }
    }

    function write(entry, key) {
      const text = entry.text(known[key]);
      if (entry.control.value !== text) entry.control.value = text;
      entry.base = entry.control.value;
    }

    function add(key, label, control, { parse = checked(key), text = String, ...options } = {}) {
      const made = field(label, control, options);
      const entry = { control, parse, text, base: '' };
      fields.set(key, entry);
      write(entry, key);
      form.bind(made, key, { parse });
      control.addEventListener('blur', () => {
        // Changed elsewhere while the cursor was in it, but never typed in.
        if (control.value === entry.base) write(entry, key);
        render();
      });
      return made;
    }

    const number_ = (key, label, options) => add(key, label, input({ inputMode: 'decimal' }), options);
    // Texts, which another tab or device may be writing on too: see bind() in autosave.js.
    const words = (key, label, props, options) => {
      const made = form.bind(field(label, textarea(props), options), key, { parse: checked(key), value: known[key] });
      made.control.addEventListener('blur', render);
      return made;
    };

    const direction = add('direction', 'Direction', select(DIRECTIONS));
    const pnl = add('pnlCents', book.words.pnl, input({ placeholder: 'Not recorded' }), // phones' number pads have no minus
      { parse: parseMoney, text: editMoney, hint: 'After commissions. $0 is a break-even, 0R' });
    const r = add('r', 'Realized R', input({}), { hint: 'A loss is a negative R, as in −1' });

    const suggestion = el('span', {});
    const use = button('Use', () => {
      r.control.value = suggestion.dataset.r;
      r.control.dispatchEvent(new Event('input', { bubbles: true }));
      r.control.focus();
    }, { kind: 'quiet', 'aria-label': 'Use the R worked out from prices' });
    const suggested = el('p', { class: 'trade-suggested' }, suggestion, use);
    const doubt = el('p', { class: 'ui-hint', id: `${r.control.id}-doubt`, hidden: true });
    r.control.setAttribute('aria-describedby', `${r.control.getAttribute('aria-describedby')} ${doubt.id}`);
    r.node.append(suggested, doubt);

    // As it is typed; what cannot be stored says nothing yet.
    function written() {
      return Object.fromEntries(['direction', 'entry', 'stop', 'exit', 'r', 'pnlCents'].map((key) => {
        const { control, parse } = fields.get(key);
        try {
          return [key, parse(control.value)];
        } catch {
          return [key, null];
        }
      }));
    }

    function suggest(event) {
      const trade = written();
      const found = doubtR(trade);
      // Half a number is no mistake yet: pointed out once the field is left, and taken back at once.
      if (!found || event?.type !== 'input' || !doubt.hidden) {
        doubt.hidden = !found;
        doubt.textContent = found ? doubtWords(found, trade.pnlCents) : '';
      }
      // Without a direction the side of the stop tells it, which counts once the P&L agrees: see realizedR(). Until
      // then the stop may as well have been moved. A break-even is 0R anyway.
      const useful = (trade.direction || trade.pnlCents !== null) && trade.pnlCents !== 0 && !found;
      const worked = r.control.value.trim() || !useful ? null : suggestR(trade);
      suggested.hidden = worked === null;
      if (worked === null) return;
      suggestion.dataset.r = worked;
      const side = Number(trade.stop) < Number(trade.entry) ? 'long, as the stop is below' : 'short, as the stop is above';
      suggestion.textContent = `Worked out from prices: ${inR(worked)}${trade.direction ? '' : `. Taken for a ${side} the entry`}`;
    }

    const picker = createTagPicker({
      value: known.tags,
      onchange: (tags) => form.set('tags', tags),
    });
    form.list('tags', known.tags, picker.set);
    const gallery = createGallery({ book, journalId, tradeId: id, title: 'Screenshots' });

    const group = (name, className, ...children) => {
      const title = el('h4', { class: 'trade-group-title', id: `${holder.id}-${name.split(' ')[0]}` }, name);
      return el('div', { class: 'trade-group', role: 'group', 'aria-labelledby': title.id }, title,
        el('div', { class: className }, children));
    };

    const hypothetical = words('hypothetical', 'Hypothetical', { rows: 2 }, {
      hint: 'What might have been. It never changes the realized P&L: a break-even exit stays break-even, wherever price went later.',
    });
    hypothetical.node.classList.add('trade-hypothetical');

    const details = el('details', { class: 'trade-details', open: detailed(known) || DETAILS.some(drafts.read) }, el('summary', {}, 'More details'),
      group('Trade', 'trade-short',
        add('session', 'Session', input({ maxLength: 200, list: sessionsId })).node,
        number_('size', 'Position size').node),
      group('Prices', 'trade-short',
        number_('entry', 'Entry').node, number_('stop', 'Initial stop loss', { hint: 'Where it stood at the entry' }).node,
        number_('target', 'Take profit').node, number_('exit', 'Exit').node),
      group('Execution', 'trade-long',
        words('setup', 'Setup').node, words('trigger', 'Entry trigger').node,
        words('confluences', 'Confluences').node, words('management', 'Management').node,
        words('quality', 'Execution quality').node, words('mistakes', 'Mistakes').node),
      group('What might have been', 'trade-notes', hypothetical.node),
      group('Notes and tags', 'trade-notes', words('notes', 'Notes', { rows: 4 }).node,
        el('div', { class: 'ui-field' }, el('span', { class: 'ui-label', 'aria-hidden': 'true' }, 'Tags'), picker.node)),
      group('Screenshots', 'trade-pictures', gallery.node));
    images.list({ journalId, tradeId: id }).then((all) => { if (all.length) details.open = true; }).catch(() => {}); // the gallery says so itself

    holder.append(
      el('div', { class: 'trade-short trade-main' },
        add('instrument', 'Instrument', input({ maxLength: 200 })).node,
        direction.node, pnl.node, r.node),
      details,
      el('div', { class: 'trade-foot' }, state, retry, movers, button('Delete trade', remove, { kind: 'danger' })),
    );
    // An image pasted while writing about a trade is one of that trade's.
    holder.addEventListener('paste', async (event) => {
      if (event.defaultPrevented) return; // by the screenshots themselves
      const brought = readData(event.clipboardData);
      const isCopied = brought.html.includes('data-image=') && !brought.text.trim();
      if (!isCopied && (!brought.files.length || meansWords(brought))) {
        if (!event.target.matches('input, textarea')) return;
        event.stopPropagation();
        if (brought.text) sayLeftOut(brought);
        else if (brought.html) notify(NOT_PASTED, { error: true });
        return;
      }
      event.preventDefault();
      const files = isCopied ? await copiedImages(brought).catch(() => []) : brought.files;
      if (!files.length) {
        notify(NOT_PASTED, { error: true });
        return;
      }
      details.open = true;
      const { added, refused } = await gallery.add(files);
      if (refused) notify(refused, { error: true });
      else notify(`${added === 1 ? 'Image' : `${added} images`} added to trade ${number}.`);
    });
    holder.addEventListener('input', suggest);
    holder.addEventListener('change', suggest);
    holder.addEventListener('focusout', suggest);
    suggest();
    if (drafts.any) form.take(known); // others may have written on since

    return {
      focus: () => fields.get('instrument').control.focus(),
      sync() {
        for (const [key, entry] of fields) {
          // Not where someone is writing, nor over something not stored yet.
          if (document.activeElement !== entry.control && entry.control.value === entry.base) write(entry, key);
        }
        form.take(known);
        suggest();
      },
      pending: () => form.pending,
      unsaved: () => form.unsaved,
      stuck: () => form.stuck,
      async flush() {
        const [stored] = await Promise.all([form.flush(), gallery.idle()]);
        return stored;
      },
      destroy() {
        form.destroy();
        picker.destroy();
        gallery.destroy();
      },
    };
  }

  async function remove() {
    const sure = await confirm({
      title: `Delete trade ${number}?`,
      text: 'Its notes and screenshots are deleted with it. This cannot be undone.',
      action: 'Delete trade',
    });
    if (!sure || gone) return;
    gone = true; // from here on nothing waiting is saved
    try {
      await trades.remove(id);
      onRemove(id);
    } catch (error) {
      gone = false;
      notify(error.message, { error: true });
    }
  }

  return {
    id,
    node,
    toggle,
    take,
    setNumber(next, of) {
      number = next;
      total = of;
      render();
    },
    open() {
      setOpen(true);
      panel.focus();
    },
    pending: () => panel?.pending() ?? false,
    get invalid() { return Boolean(form?.invalid); },
    get stuck() { return panel?.stuck() ?? false; },
    /** For a trade that is deleted elsewhere while it is written on: all of it, or null if it was not. */
    unsaved() {
      const patch = panel?.unsaved() ?? {};
      if (!Object.keys(patch).length && !drafts.any) return null;
      const own = Object.keys(TRADE).filter((key) => key !== 'order').map((key) => [key, known[key]]);
      return { fields: { ...Object.fromEntries(own), ...patch }, drafts: { ...drafts.all() } };
    },
    flush: async () => panel?.flush() ?? true,
    /** removed: the trade no longer exists, so what is still waiting has nowhere to go. */
    destroy({ removed = false } = {}) {
      if (removed) {
        gone = true;
        drafts.clear();
      }
      panel?.destroy();
    },
  };
}

export function createTrades({ book, journalId, onCount = () => {} }) {
  const { trades, subscribe } = book;
  const rows = new Map();
  const forgotten = new Set(); // deleted here; an older reading may still hold them
  let adrift = []; // written on here, and deleted elsewhere just now: perhaps with the whole day
  let gone = false;
  let adding = false;
  let count = null;

  const sessions = el('datalist', { id: `trade-sessions-${++made}` }, SESSIONS.map((value) => el('option', { value })));
  const list = el('ol', { class: 'trade-list' });
  const none = el('p', { class: 'trade-none', hidden: true }, 'No trades recorded.');
  const trouble = el('div', { hidden: true });
  const addButton = button('Add trade', add);
  const node = el('div', { class: 'trade-day' }, trouble, none, list, el('div', { class: 'trade-add' }, addButton), sessions);

  function apply(found) {
    const current = found.filter((record) => !forgotten.has(record.id));
    const ids = new Set(current.map((record) => record.id));
    for (const [id, row] of rows) {
      if (ids.has(id)) continue;
      if (!forgotten.has(id)) adrift.push(row.unsaved());
      row.destroy({ removed: true });
      row.node.remove();
      rows.delete(id);
    }
    current.forEach((record, i) => {
      if (rows.has(record.id)) rows.get(record.id).take(record);
      else rows.set(record.id, createRow(record, { book, sessionsId: sessions.id, onRemove, onMove }));
      const row = rows.get(record.id);
      row.setNumber(i + 1, current.length);
      // Only moved when out of place: moving a field being typed in would take its focus.
      if (list.children[i] !== row.node) list.insertBefore(row.node, list.children[i] ?? null);
    });
    none.hidden = current.length > 0;
    list.hidden = current.length === 0;
    if (count !== current.length) {
      count = current.length;
      onCount(count);
    }
  }

  const refresh = readLatest({ read: () => trades.list(journalId), take: apply, isGone: () => gone });

  async function load() {
    try {
      await refresh();
      trouble.hidden = true;
    } catch (error) {
      if (gone) return;
      trouble.replaceChildren(errorState(error, load));
      trouble.hidden = false;
    }
  }

  async function add() {
    if (adding) return; // a double press is one trade
    adding = true;
    addButton.setAttribute('aria-disabled', 'true');
    try {
      const { id } = await trades.create(journalId);
      await refresh();
      if (!gone) rows.get(id)?.open();
    } catch (error) {
      notify(error.message, { error: true });
    } finally {
      adding = false;
      addButton.removeAttribute('aria-disabled');
    }
  }

  function onRemove(id) {
    if (gone) return;
    const order = [...list.children];
    const at = order.indexOf(rows.get(id)?.node);
    const near = order[at + 1] ?? order[at - 1];
    forgotten.add(id);
    (near?.querySelector('.trade-toggle') ?? addButton).focus();
    load();
  }

  let moving = false;
  const placeOf = (id) => [...list.children].indexOf(rows.get(id).node);
  async function onMove(id, by) {
    const ids = [...rows.keys()].sort((a, b) => placeOf(a) - placeOf(b));
    const from = ids.indexOf(id);
    if (moving || !ids[from + by]) return;
    moving = true;
    [ids[from], ids[from + by]] = [ids[from + by], ids[from]];
    try {
      await trades.reorder(ids);
      await refresh();
    } catch (error) {
      notify(error.message, { error: true });
    } finally {
      moving = false;
    }
  }

  const stop = subscribe((change) => {
    if (change.store === 'trades' && (!change.journalId || change.journalId === journalId)) load();
  });
  load();

  return {
    node,
    /** Whether anything typed in an open trade is not stored yet. */
    pending: () => [...rows.values()].some((row) => row.pending()),
    get invalid() { return [...rows.values()].some((row) => row.invalid); },
    get stuck() { return [...rows.values()].some((row) => row.stuck); },
    /** The trades that were written on and not stored, for when the whole day is deleted elsewhere. */
    unsaved: () => [...adrift, ...[...rows.values()].map((row) => row.unsaved())].filter(Boolean),
    /** The day is still there, so a trade that went was deleted by itself. */
    settled() { adrift = []; },
    flush: async () => (await Promise.all([...rows.values()].map((row) => row.flush()))).every(Boolean),
    destroy() {
      gone = true;
      stop();
      for (const row of rows.values()) row.destroy();
    },
  };
}
