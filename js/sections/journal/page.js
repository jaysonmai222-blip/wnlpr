// The day's page: one open sheet to write on, with images among the lines. Kept in the store as
// a list of { text } (its lines parted by line breaks) and { image: id }, never as HTML.
//
// Writing itself is left to the browser. Whatever touches an image, and every paste, is worked out
// on the page's lines (lines.js) and drawn, and undo is our own (history.js).

import { weave } from '../../data/merge.js';
import { backtestBook, journalBook } from '../../data/store.js';
import { isVisitor, onAccount } from '../../data/whose.js';
import { button, el, notify, openDialog, openPicture, sayable, useStyles } from '../../app/ui.js';
import { STILL } from './autosave.js';
import { hasFiles, imageField, meansWords, readData, sayLeftOut } from './clipboard.js';
import { createHistory } from './history.js';
import { endOf, follow, isBefore, pad, replace, slice, toBlocks, toLines } from './lines.js';

useStyles('page');

const PAUSE = 500; // ms after the last keystroke
const REGRET = 12000; // ms in which a removed image can be put back where it was
const DAY = 86400000;
const KEPT = 30; // days that an image is kept after it was first found to be on no page

const isFigure = (node) => node?.nodeName === 'FIGURE' && node.dataset.image !== undefined;
const isBlock = (node) => /^(P|DIV|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|TABLE|TR|SECTION|ARTICLE)$/.test(node.nodeName);

/**
 * The lines of a sheet, or of something copied from one. points: [{ node, offset }], places in the
 * document, each of which is given its place on the page as `at`.
 */
function readLines(root, points = []) {
  const lines = [];
  let line = null;
  const endLine = () => { if (line !== null) lines.push(line); line = null; };
  const mark = (node, offset, letters = 0) => {
    for (const point of points) {
      if (point.node === node && (offset === null || point.offset === offset)) {
        point.at = { line: lines.length, offset: (line ?? '').length + (offset === null ? Math.min(point.offset, letters) : 0) };
      }
    }
  };
  function children(node) {
    node.childNodes.forEach((child, i) => {
      mark(node, i);
      walk(child);
    });
    mark(node, node.childNodes.length);
  }
  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      mark(node, null, node.data.length);
      // Between blocks, the white space of copied HTML says nothing.
      if (node.parentNode === root && !node.data.trim()) return;
      line = (line ?? '') + node.data.replaceAll('\u00a0', ' ');
    } else if (isFigure(node)) {
      endLine();
      for (const point of points) if (node.contains(point.node)) point.at = { line: lines.length, offset: node.dataset.image ? 1 : 0 };
      if (node.dataset.image) lines.push({ image: node.dataset.image }); // otherwise removed
    } else if (node.nodeName === 'BR') {
      line ??= '';
      if (node.nextSibling) endLine(); // the last one in a line only holds it open
    } else if (node.nodeType === Node.ELEMENT_NODE && !/^(STYLE|SCRIPT|FIGURE)$/.test(node.nodeName)) {
      if (!isBlock(node)) {
        children(node);
        return;
      }
      endLine();
      const before = lines.length;
      children(node);
      if (line === null && lines.length === before) line = '';
      endLine();
    }
  }
  children(root);
  endLine();
  if (!lines.length) lines.push('');
  for (const point of points) if (point.at?.line >= lines.length) point.at = endOf(lines);
  return lines;
}

// ---------- Images that are on no page ----------

// When this browser first found each of them unused: { id: time }. Kept here and not in the account, so
// that no other device's clock counts. Without it nothing is ever deleted.
const UNUSED = 'aevum-unused-images';
function readUnused() {
  try {
    return JSON.parse(localStorage.getItem(UNUSED)) ?? {};
  } catch {
    return {};
  }
}
function writeUnused(marks) {
  try {
    localStorage.setItem(UNUSED, JSON.stringify(marks));
  } catch {
    // Blocked or full: they are kept longer.
  }
}

/**
 * Notes which of the images are not used, and gives the ids of those that have not been for KEPT days.
 * One that was put back anywhere has been touched since, and starts afresh.
 */
function longUnused(pictures, used) {
  const now = Date.now();
  const marks = readUnused();
  const long = [];
  for (const { id, updatedAt } of pictures) {
    if (used.has(id)) delete marks[id];
    else if (!(marks[id] >= updatedAt && marks[id] <= now)) marks[id] = now;
    else if (marks[id] < now - KEPT * DAY) {
      long.push(id);
      delete marks[id];
    }
  }
  writeUnused(marks);
  return long;
}

/**
 * value: the blocks to begin with. onchange(blocks, pause) after anything has changed.
 * Also gives take(data), which takes in what was pasted elsewhere on the day, idle(), which resolves
 * when no image is on its way to the store any more, and tidy(blocks), which deletes the images that the
 * stored page has not shown for a long time.
 */
export function createPage({ book: { images, words }, journalId, value, onchange }) {
  let gone = false;
  let typed = 0; // when something was last written here
  let shown = JSON.stringify(value);
  let used = new Set(value.map(({ image }) => image)); // the images on the page, as far as they are stored
  const pictures = new Map(); // image id -> { image, url }, also of those taken off the page
  const seen = new Set(used); // everything that has been on this sheet
  const asked = new Set(); // images of others that were looked for in the store
  let fetching = null;
  let drawn = false; // with its images
  const pending = new Map(); // id of an image still being added -> its promise
  const failed = new Set(); // ids that came to nothing
  const busy = new Set(); // promises of what is on its way to the store
  const history = createHistory(pad(toLines(value)).lines);

  const sheet = el('div', {
    class: 'page-sheet', role: 'textbox', 'aria-multiline': 'true', 'aria-label': words.page,
    'data-hint': words.hint, contentEditable: 'true', spellcheck: true,
  });
  const file = imageField('Images', (files) => {
    const { to } = whereNow();
    add(files, { from: to, to }); // beside what is selected, not in place of it
  });
  const removed = button('', () => showRemoved(), { kind: 'quiet', hidden: true });
  const node = el('div', { class: 'page' }, sheet,
    el('div', { class: 'page-foot' }, button('Add image', () => file.click()),
      el('span', { class: 'ui-hint' }, 'Or paste one with Ctrl+V, or drop it on the page.'), removed, file));

  // ---------- Building ----------

  const paragraph = (text = '') => el('p', {}, text || el('br'));

  function figure(id) {
    const waits = pending.has(id);
    return el('figure', { class: `page-figure${waits ? ' is-adding' : ''}`, contentEditable: 'false', dataset: { image: id } },
      waits ? 'Adding image…' : picture(id));
  }
  function picture(id) {
    const url = pictures.get(id)?.url;
    if (!url) return [el('span', { class: 'page-missing' }, 'This image is not on this device yet.'), removal()];
    return [el('button', { type: 'button', class: 'page-open', 'data-browse': true, 'aria-label': 'See the image larger' },
      el('img', { src: url, alt: '', draggable: false })), removal()];
  }
  const removal = () => el('button', { type: 'button', class: 'page-remove', 'aria-label': 'Remove image' }, 'Remove');

  function keepPicture(image) {
    if (!gone && !pictures.has(image.id)) pictures.set(image.id, { image, url: URL.createObjectURL(image.blob) });
  }

  /** The same as pad(), for what the browser has written. */
  function settle() {
    if (!sheet.lastElementChild) sheet.append(paragraph());
    for (const each of sheet.querySelectorAll(':scope > figure')) {
      if (!each.previousElementSibling || each.previousElementSibling.nodeName === 'FIGURE') each.before(paragraph());
      if (!each.nextElementSibling) each.after(paragraph());
    }
    sheet.classList.toggle('is-empty', !sheet.querySelector('figure') && !sheet.textContent.trim()
      && sheet.children.length < 2);
  }

  // What is stored: without the images that are not in the store yet.
  const blocksNow = () => toBlocks(readLines(sheet).filter((line) => !pending.has(line.image)));

  function changed(pause = 0) {
    settle();
    const blocks = blocksNow();
    const next = JSON.stringify(blocks);
    if (next === shown) return;
    shown = next;
    const before = used;
    used = new Set(blocks.flatMap(({ image }) => image ?? []));
    for (const id of used) {
      seen.add(id);
      if (!before.has(id) && pictures.has(id)) keep(pictures.get(id).image);
    }
    countRemoved();
    onchange(blocks, pause);
  }

  function during(work) {
    busy.add(work);
    work.finally(() => busy.delete(work));
  }
  // Back on the page, so that no tab and no other device clears it away as unused.
  function keep(image) {
    during(images.keep(image).catch((error) => {
      if (error.code !== 'missing') notify(sayable(error), { error: true });
    }));
  }

  async function load() {
    for (const image of await images.list({ journalId, tradeId: null })) {
      if (gone) return;
      keepPicture(image);
    }
    countRemoved();
  }

  function draw(lines) {
    resume = null;
    // The images stay the same elements, or each would be decoded again and flicker.
    const old = new Map([...sheet.querySelectorAll(':scope > figure')].map((each) => [each.dataset.image, each]));
    sheet.replaceChildren(...lines.map((line) => {
      if (typeof line === 'string') return paragraph(line);
      const same = old.get(line.image);
      old.delete(line.image);
      return same ?? figure(line.image);
    }));
    settle();
  }

  /**
   * Only what is different, so that the cursor and the line it is in stay as they are. False if the browser
   * has made something else of the lines, and everything was drawn anew.
   */
  function redraw(mine, { lines, from }) {
    const old = [...sheet.childNodes].filter((each) => each.nodeName !== 'FIGURE' || each.dataset.image); // without removed ones
    if (old.length !== mine.length || !old.every((each) => isFigure(each) || isBlock(each))) {
      draw(lines);
      return false;
    }
    const stays = new Set(from);
    old.forEach((each, i) => { if (!stays.has(i)) each.remove(); });
    let last = null;
    lines.forEach((line, i) => {
      const each = old[from[i]] ?? (typeof line === 'string' ? paragraph(line) : figure(line.image));
      if (from[i] < 0) {
        if (last) last.after(each);
        else sheet.prepend(each);
      }
      last = each;
    });
    if (resume) resume = pad(lines, follow(resume, mine, { lines, from })).cursor;
    settle();
    return true;
  }

  // ---------- Where things go ----------

  const isWriting = () => document.hasFocus() && sheet.contains(document.activeElement);

  /** The selection as two places on the page, or null if it is not in the sheet. */
  function readSelection() {
    const selection = getSelection();
    if (!selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return sheet.contains(range.startContainer) && sheet.contains(range.endContainer) ? placesOf(range) : null;
  }
  function placesOf(range) {
    const from = { node: range.startContainer, offset: range.startOffset };
    const to = { node: range.endContainer, offset: range.endOffset };
    const lines = readLines(sheet, [from, to]);
    if (!from.at) return null;
    return { lines, from: from.at, to: range.collapsed || !to.at ? from.at : to.at };
  }
  let resume = null; // where writing would go on, after something was put in without the focus
  const readCursor = () => (isWriting() ? readSelection()?.to ?? null : null);

  function whereNow() {
    const lines = readLines(sheet);
    const at = resume ?? endOf(lines); // nowhere in particular is at the end
    return readSelection() ?? { lines, from: at, to: at };
  }

  function placeCursor({ line, offset }, { scroll = true } = {}) {
    const block = sheet.children[Math.min(line, sheet.children.length - 1)];
    if (isFigure(block)) return;
    const text = block.firstChild;
    if (text?.nodeType === Node.TEXT_NODE) getSelection().collapse(text, Math.min(offset, text.length));
    else getSelection().collapse(block, 0);
    if (!scroll) return;
    const box = getSelection().getRangeAt(0).getBoundingClientRect();
    const { top, bottom } = box.height ? box : block.getBoundingClientRect();
    if (top < 0 || bottom > innerHeight) block.scrollIntoView({ block: 'center' });
  }

  /** Puts lines in place of what stands between two places, as one step. */
  function edit({ from, to }, put, { focus = isWriting(), before = readCursor() } = {}) {
    typed = Date.now();
    const next = replace(readLines(sheet), from, to, put);
    const selected = readSelection();
    draw(next.lines);
    if (focus) {
      sheet.focus({ preventScroll: true });
      placeCursor(next.cursor);
    } else if (selected) { // the browser would leave it at the very top
      getSelection().removeAllRanges();
      resume = next.cursor;
    }
    history.note(readLines(sheet), next.cursor, { before });
    changed();
  }

  // ---------- Undo ----------

  function show({ page, cursor }) {
    draw(JSON.parse(page).filter(({ image }) => !failed.has(image)));
    if (cursor && isWriting()) placeCursor(cursor);
    changed();
  }
  /** direction: 'undo' or 'redo'. */
  function step(direction) {
    const before = JSON.stringify(readLines(sheet));
    for (let state = history[direction](); state; state = history[direction]()) {
      show(state);
      if (JSON.stringify(readLines(sheet)) !== before) return; // else only what came to nothing
    }
  }

  function onkeydown(event) {
    if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey) || isVisitor()) return;
    // By the key's place where the letters are of another script.
    const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace('Key', '').toLowerCase();
    const redo = key === 'z' ? event.shiftKey : key === 'y' && event.ctrlKey && !event.shiftKey;
    if (key !== 'z' && !redo) return;
    // Also when the focus is nowhere, as after an image was removed; never from another field.
    const nowhere = event.target === document.body || event.target.matches?.('.shell-main');
    if (!sheet.contains(event.target) && (!nowhere || history.isEmpty || document.querySelector('dialog[open]'))) return;
    event.preventDefault();
    if (!composing && !event.isComposing) step(redo ? 'redo' : 'undo'); // half a word is the keyboard's own
  }
  document.addEventListener('keydown', onkeydown);

  // ---------- Images ----------

  const placesFor = (id) => [...sheet.querySelectorAll(':scope > figure')].filter((each) => each.dataset.image === id);

  /**
   * Puts lines on the page, some of them images that are new here. sources: Map of the id of each of
   * those -> how to get its { file, caption }. Resolves to how many of those were lost.
   */
  function put(lines, sources, where, options) {
    const errors = [];
    let last = [...pending.values()].at(-1); // one after another: decoding several at once is hard on a phone
    for (const [id, source] of sources) {
      last = (async (before) => {
        await before;
        try {
          return await images.add({ id, journalId, kind: 'page', ...await source() });
        } catch (error) {
          errors.push(error);
          return null;
        }
      })(last);
      pending.set(id, last);
    }
    edit(where, lines, options);
    const mine = history.now;
    const work = (async () => {
      const lost = [];
      for (const id of sources.keys()) {
        const image = await pending.get(id);
        if (image) arrive(image);
        else lost.push(id);
      }
      if (lost.length) giveUp(lost, errors, lines.length === lost.length && mine);
      return lost.length;
    })();
    during(work);
    return work;
  }

  function arrive(image) {
    const { id } = image;
    keepPicture(image);
    pending.delete(id);
    const places = placesFor(id); // none, if it was undone meanwhile
    for (const place of places) {
      place.classList.remove('is-adding');
      place.replaceChildren(...(gone ? [] : picture(id)));
    }
    if (places.length) used.add(id);
    // Also after leaving: the page is read once more when the last one is in.
    changed();
    countRemoved();
  }

  /** only: the state that nothing but these led to, if that is so. */
  function giveUp(lost, errors, only) {
    for (const id of lost) {
      pending.delete(id);
      failed.add(id);
    }
    if (only && history.now === only) {
      show(history.undo()); // nothing came of it, so what they were put in place of comes back
      history.drop();
    } else {
      for (const place of lost.flatMap(placesFor)) place.remove();
      settle();
      history.amend(readLines(sheet));
    }
    const message = sayable(errors[0]);
    notify(lost.length > 1 ? `${lost.length} images were not added. ${message}` : message, { error: true });
  }

  function add(files, where = whereNow(), options = {}) {
    if (!files.length) return Promise.resolve(0);
    const sources = new Map(files.map((each) => [images.newId(), async () => ({ file: each })]));
    return put([...sources.keys()].map((image) => ({ image })), sources, where, options);
  }

  /**
   * Lines copied from a day or a backtest. An image that was cut from this page is the same one again;
   * any other gets a record of its own, so that no two places depend on one. An id proves nothing:
   * the image is read from this browser's own records, and what is not there is left out.
   */
  function putCopied(lines, where, options) {
    const here = new Set(readLines(sheet).map(({ image }) => image));
    const between = new Set(slice(readLines(sheet), where.from, where.to).map(({ image }) => image)); // about to be replaced
    const sources = new Map();
    const own = lines.map((line) => {
      const { image: id } = line;
      if (!id) return line;
      if (seen.has(id) && !pending.has(id) && !failed.has(id) && (!here.has(id) || between.has(id))) {
        here.add(id);
        between.delete(id);
        return line;
      }
      const copy = images.newId();
      const coming = pending.get(id);
      sources.set(copy, async () => {
        await coming;
        const image = await journalBook.images.get(id) ?? await backtestBook.images.get(id);
        if (!image) throw new Error('An image could not be pasted, because it is not in this browser.');
        return { file: image.blob, caption: image.caption };
      });
      return { image: copy };
    });
    return put(own, sources, where, options);
  }

  function remove(target) {
    const id = target.dataset.image;
    const before = readCursor();
    const hadFocus = target.contains(document.activeElement);
    target.dataset.image = '';
    target.classList.add('is-removed');
    const old = [...target.childNodes];
    const finish = () => { target.remove(); if (!gone) settle(); };
    const timer = setTimeout(finish, REGRET);
    const back = button('Put it back', () => {
      clearTimeout(timer);
      const cursor = readCursor();
      target.dataset.image = id;
      target.classList.remove('is-removed');
      target.replaceChildren(...old);
      history.note(readLines(sheet), cursor, { before: cursor });
      changed();
    }, { kind: 'quiet' });
    target.replaceChildren('Image removed.', back);
    if (hadFocus) back.focus({ preventScroll: true }); // and Ctrl+Z still reaches the page
    history.note(readLines(sheet), before, { before });
    changed();
  }

  function enlarge(target) {
    openPicture(el('img', { class: 'page-large', src: pictures.get(target.dataset.image).url, alt: '' }));
  }

  // ---------- Images taken off the page ----------

  const removedNow = () => {
    const onSheet = new Set(readLines(sheet).map(({ image }) => image));
    return [...pictures.keys()].filter((id) => !used.has(id) && !onSheet.has(id));
  };
  function countRemoved() {
    if (gone) return;
    const { length } = isVisitor() ? [] : removedNow();
    removed.hidden = !length;
    removed.textContent = `Removed images (${length})`;
  }

  function showRemoved() {
    const { body, close } = openDialog({ title: 'Removed images' });
    const list = el('ul', { class: 'page-removed' }, removedNow().map((id) => {
      const item = el('li', {}, el('img', { src: pictures.get(id).url, alt: 'A removed image' }),
        button('Put it back', () => {
          const lines = readLines(sheet);
          edit({ from: endOf(lines), to: endOf(lines) }, [{ image: id }]);
          const next = item.nextElementSibling ?? item.previousElementSibling;
          item.remove();
          if (next) next.querySelector('button').focus();
          else {
            close(); // first, or the notice would go with it
            placesFor(id).at(-1)?.querySelector('.page-open')?.focus(); // the button that led here is gone too
          }
          notify('Put back at the end of the page.');
        }));
      return item;
    }));
    body.append(el('p', { class: 'ui-text' }, `Images taken off this page are kept for at least ${KEPT} days.`), list);
  }

  sheet.addEventListener('click', (event) => {
    if (event.detail === 3) onlyThisLine();
    const target = event.target.closest('figure');
    if (!isFigure(target)) return;
    if (event.target.closest('.page-remove')) remove(target);
    else if (event.target.closest('.page-open')) enlarge(target);
  });

  // Three clicks select a line up to the start of the next one, and so over an image that follows it.
  function onlyThisLine() {
    const { from, to } = readSelection() ?? {};
    if (from && to.line > from.line) getSelection().selectAllChildren(sheet.children[from.line]);
  }

  // ---------- Writing ----------

  // Browsers show the ring of a text field after a click as well. Here it is for who came with Tab.
  sheet.addEventListener('keyup', ({ key }) => { if (key === 'Tab') sheet.classList.add('is-reached'); });
  for (const type of ['blur', 'pointerdown', 'input']) {
    sheet.addEventListener(type, () => sheet.classList.remove('is-reached'));
  }

  document.execCommand('defaultParagraphSeparator', false, 'p');

  let composing = false; // in the middle of an accent or of a word in another script
  let before = null; // where the cursor stood before the change that is being made
  let lastLetter = '';

  function noteWriting(kind, letters) {
    // A word at a time, each with the space behind it.
    const { cursor } = history.now;
    const moved = before && cursor && (before.line !== cursor.line || before.offset !== cursor.offset);
    const fresh = moved || (kind === 'text' && (letters === '\n' || (/\s/.test(lastLetter) && /^\S/.test(letters))));
    lastLetter = kind === 'text' ? letters.at(-1) ?? '' : '';
    history.note(readLines(sheet), readCursor(), { before, kind, fresh });
  }

  sheet.addEventListener('compositionstart', () => {
    before = readCursor();
    composing = true;
  });
  sheet.addEventListener('compositionend', (event) => {
    composing = false;
    noteWriting('text', event.data || 'x');
  });
  sheet.addEventListener('input', (event) => {
    typed = Date.now();
    changed(PAUSE);
    if (!event.isComposing) composing = false; // ended without a word of it
    if (composing) return; // one step, once it is finished
    const { inputType } = event;
    if (inputType === 'insertParagraph') noteWriting('text', '\n');
    else if (inputType === 'insertText') noteWriting('text', event.data ?? 'x');
    else noteWriting(inputType?.startsWith('delete') ? inputType : null, '');
  });

  sheet.addEventListener('beforeinput', (event) => {
    const { inputType } = event;
    if (inputType === 'historyUndo' || inputType === 'historyRedo') { // from a menu, or by shaking a phone
      event.preventDefault();
      if (!composing) step(inputType === 'historyUndo' ? 'undo' : 'redo');
      return;
    }
    if (inputType.startsWith('format')) event.preventDefault(); // plain words, no bold
    if (event.defaultPrevented || composing) return;
    const where = readSelection();
    before = where?.to ?? null;
    if (!where || event.isComposing || !event.cancelable) return;
    if (inputType === 'insertLineBreak') {
      event.preventDefault();
      edit(where, ['', '']);
      return;
    }
    // Over images, browsers disagree about what is left. Here it is what was not selected.
    if (!slice(where.lines, where.from, where.to).some(({ image }) => image)) return;
    const letters = { insertText: [event.data ?? ''], insertParagraph: ['', ''] }[inputType]
      ?? (inputType.startsWith('delete') ? [] : null);
    if (!letters) return;
    event.preventDefault();
    edit(where, letters);
    lastLetter = '';
  });

  // Next to an image, these keys take the image and not the line; and it can be put back.
  sheet.addEventListener('keydown', (event) => {
    if ((event.key !== 'Backspace' && event.key !== 'Delete') || event.isComposing) return;
    const selection = getSelection();
    if (!selection.isCollapsed || !selection.rangeCount || event.target !== sheet) return;
    const range = selection.getRangeAt(0);
    let block = range.startContainer;
    if (block === sheet) return;
    while (block.parentNode !== sheet) block = block.parentNode;
    const back = event.key === 'Backspace';
    const beside = back ? block.previousSibling : block.nextSibling;
    if (!isFigure(beside) || !beside.dataset.image || pending.has(beside.dataset.image)) return;
    const between = document.createRange();
    between.selectNodeContents(block);
    if (back) between.setEnd(range.startContainer, range.startOffset);
    else between.setStart(range.startContainer, range.startOffset);
    if (between.toString()) return;
    event.preventDefault();
    remove(beside);
  });

  // ---------- Copying, pasting and dragging ----------

  /** Puts lines on a clipboard: the words for everywhere, and which images for the pages here. */
  function hand(data, lines) {
    data.setData('text/plain', lines.filter((line) => typeof line === 'string').join('\n'));
    data.setData('text/html', el('div', {}, lines.length === 1 && !lines[0].image ? el('span', { style: 'white-space:pre-wrap' }, lines) : lines.map((line) => (line.image
      ? el('figure', { dataset: { image: line.image } })
      : el('p', { style: 'white-space:pre-wrap;margin:0' }, line || el('br'))))).innerHTML);
  }

  function oncopy(event) {
    const where = readSelection();
    if (!where || getSelection().isCollapsed) return;
    event.preventDefault();
    hand(event.clipboardData, slice(where.lines, where.from, where.to));
    if (event.type === 'cut') edit(where, []);
  }
  sheet.addEventListener('copy', oncopy);
  sheet.addEventListener('cut', oncopy);

  /**
   * brought: see readData(). atEnd: words begin a line of their own. Resolves to 'images' or 'words', or
   * to null when something could not be taken, which is said here.
   */
  async function takeIn(brought, where, { atEnd = false, ...options } = {}) {
    const { html, text, files } = brought;
    const apart = (lines) => (atEnd && typeof lines[0] === 'string' && where.to.offset ? ['', ...lines] : lines);
    if (html.includes('data-image=')) {
      const lines = readLines(new DOMParser().parseFromString(html, 'text/html').body);
      if (lines.some(({ image }) => image)) return await putCopied(apart(lines), where, options) ? null : 'images';
    }
    if (files.length && !meansWords(brought)) return await add(files, where, options) ? null : 'images';
    if (text) {
      edit(where, apart(text.replace(/\r\n?/g, '\n').split('\n')), options);
      sayLeftOut(brought);
      return 'words';
    }
    if (html) notify('That could not be pasted. Copy the image itself and try again.', { error: true });
    return null;
  }

  sheet.addEventListener('paste', (event) => {
    event.preventDefault();
    takeIn(readData(event.clipboardData), whereNow());
  });

  let dragged = null; // what of the sheet's own is being dragged: { lines, from, to }
  sheet.addEventListener('dragstart', (event) => {
    dragged = getSelection().isCollapsed ? null : readSelection();
    if (dragged) hand(event.dataTransfer, slice(dragged.lines, dragged.from, dragged.to));
  });
  sheet.addEventListener('dragend', () => { dragged = null; });
  sheet.addEventListener('dragover', (event) => {
    if (dragged) return;
    event.preventDefault();
    sheet.classList.add('is-over');
  });
  sheet.addEventListener('dragleave', () => sheet.classList.remove('is-over'));

  // A file let go beside the sheet is meant for it too; the browser would open it in place of the site.
  // Whatever takes files itself, as the screenshots of a trade do, has answered before this.
  function onoutside(event) {
    if (event.type === 'dragleave') {
      if (!event.relatedTarget) sheet.classList.remove('is-over'); // out of the window
      return;
    }
    const isOurs = !event.defaultPrevented && hasFiles(event);
    const isTaken = isOurs && !isVisitor() && !document.querySelector('dialog[open]');
    if (isOurs) event.preventDefault();
    if (!sheet.contains(event.target)) sheet.classList.toggle('is-over', isTaken && event.type === 'dragover');
    if (!isOurs) return;
    if (!isTaken) event.dataTransfer.dropEffect = 'none';
    else if (event.type === 'drop') take(readData(event.dataTransfer));
  }
  const OUTSIDE = ['dragover', 'dragleave', 'drop'];
  for (const type of OUTSIDE) document.addEventListener(type, onoutside);

  function placeUnder({ clientX, clientY }) {
    const range = document.caretRangeFromPoint?.(clientX, clientY);
    const spot = range ? { node: range.startContainer, offset: range.startOffset } : null;
    const found = spot ?? (({ offsetNode, offset } = {}) => ({ node: offsetNode, offset }))(document.caretPositionFromPoint?.(clientX, clientY) ?? {});
    if (!found.node || !sheet.contains(found.node)) return null;
    const lines = readLines(sheet, [found]);
    return found.at ? { lines, from: found.at, to: found.at } : null;
  }

  sheet.addEventListener('drop', (event) => {
    sheet.classList.remove('is-over');
    event.preventDefault();
    const spot = placeUnder(event);
    if (dragged) {
      if (spot) move(dragged, spot.to);
      dragged = null;
      return;
    }
    takeIn(readData(event.dataTransfer), spot ?? whereNow(), { focus: true });
  });

  /** Something of the page to another place on it, as one step. The later of the two goes first. */
  function move({ lines, from, to }, spot) {
    if (!isBefore(spot, from) && !isBefore(to, spot)) return; // onto itself
    const piece = slice(lines, from, to);
    const over = isBefore(to, spot);
    const once = over ? replace(lines, spot, spot, piece) : replace(lines, from, to, []);
    const next = over ? replace(once.lines, from, to, []) : replace(once.lines, spot, spot, piece);
    draw(next.lines);
    sheet.focus({ preventScroll: true });
    placeCursor(next.cursor);
    history.note(readLines(sheet), next.cursor, { before: to });
    changed();
  }

  draw(toLines(value.filter(({ image }) => !image))); // the words at once, the images as soon as they are read
  sheet.contentEditable = 'false';
  // A visitor can read, select and copy the page. The gate answers whoever begins to write.
  const allow = () => {
    sheet.contentEditable = String(!isVisitor());
    if (isVisitor()) sheet.tabIndex = 0;
    else sheet.removeAttribute('tabindex');
  };
  let forget = () => {};
  const ready = load().catch((error) => notify(sayable(error), { error: true })).then(() => {
    if (gone) return;
    draw(toLines(JSON.parse(shown)));
    drawn = true;
    allow();
    countRemoved();
    forget = onAccount(allow);
  });

  /**
   * What was pasted or dropped elsewhere on the day. It goes where the cursor was left, or else at the
   * end, and the focus stays where it is.
   */
  async function take(brought) {
    await ready;
    if (gone) return;
    const taken = await takeIn(brought, whereNow(), { atEnd: !readSelection() && !resume, focus: false });
    if (taken && !gone) notify(taken === 'images' ? 'Added to the page.' : 'Pasted on the page.');
  }

  return {
    node,
    ready,
    take,
    /** What is on the sheet, as it is stored. */
    value: blocksNow,
    /**
     * From another tab or another device, what became of base, the stored page that this one was written on.
     * Only those lines change. Returns false if it has to wait: no word is cut and no line that is being
     * written is taken away.
     */
    keepUp(base, blocks) {
      if (gone) return true;
      if (!drawn || pending.size || composing) return false;
      if (blocks.some(({ image }) => image && !pictures.has(image) && !asked.has(image))) {
        for (const { image } of blocks) if (image) asked.add(image);
        fetching = load().catch(() => {}).then(() => { fetching = null; }); // shown as missing if it fails
      }
      if (fetching) return false;
      const mine = readLines(sheet);
      const linesOf = (page) => (page.length ? pad(toLines(page)).lines : []);
      const woven = weave(base.length ? linesOf(base) : [''], mine, linesOf(blocks));
      const place = sheet.contains(document.activeElement) ? readSelection()?.to : null;
      const stays = place && woven.from.includes(place.line);
      if (place && !stays && Date.now() - typed < STILL) return false;
      const inPlace = redraw(mine, woven);
      if (place && !(stays && inPlace)) placeCursor(pad(woven.lines, follow(place, mine, woven)).cursor, { scroll: false });
      history.join(readLines(sheet));
      shown = JSON.stringify(blocksNow());
      used = new Set(blocksNow().flatMap(({ image }) => image ?? []));
      for (const id of used) seen.add(id);
      countRemoved();
      return true;
    },
    /** Images whose bytes have come in since the page was drawn. */
    async arrived() {
      if (!sheet.querySelector('.page-missing')) return;
      await load();
      if (gone) return;
      for (const missing of sheet.querySelectorAll('.page-missing')) {
        const target = missing.closest('figure');
        if (pictures.has(target.dataset.image)) target.replaceChildren(...picture(target.dataset.image));
      }
    },
    idle: async () => { while (busy.size) await Promise.all(busy); },
    async tidy(blocks) {
      const own = await images.list({ journalId, tradeId: null });
      const long = longUnused(own, new Set(blocks.map(({ image }) => image)));
      if (long.length) await images.removeUnused(journalId, long, Date.now() - KEPT * DAY);
    },
    destroy() {
      gone = true;
      forget();
      document.removeEventListener('keydown', onkeydown);
      for (const type of OUTSIDE) document.removeEventListener(type, onoutside);
      for (const { url } of pictures.values()) URL.revokeObjectURL(url);
    },
  };
}
