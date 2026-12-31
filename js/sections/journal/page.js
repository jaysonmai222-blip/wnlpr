// The day's page: one open sheet to write on, with images among the lines. Kept in the store as
// a list of { text } (its lines parted by line breaks) and { image: id }, never as HTML.

import { joinPages } from '../../account/merge.js';
import { images } from '../../data/store.js';
import { isVisitor, onAccount } from '../../data/whose.js';
import { button, el, notify, openDialog, useStyles } from '../../ui.js';

useStyles('page');

const PAUSE = 500; // ms after the last keystroke
const REGRET = 12000; // ms in which a removed image can be put back where it was
const STILL = 4000; // ms without a keystroke, after which the page may be drawn anew
const RECENT = 60000; // ms; a younger image may belong to another tab that has not saved yet

const isFigure = (node) => node?.nodeName === 'FIGURE' && node.dataset.image !== undefined;
const isBlock = (node) => /^(P|DIV|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|TABLE|TR|SECTION|ARTICLE)$/.test(node.nodeName);
const picturesIn = (data) => [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'));

/** What a sheet, or something copied from one, says. */
export function readPage(root) {
  const blocks = [];
  let lines = [];
  let line = null;
  const endLine = () => { if (line !== null) lines.push(line); line = null; };
  const endText = () => { endLine(); if (lines.length) blocks.push({ text: lines.join('\n') }); lines = []; };
  function walk(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      // Between blocks, the white space of copied HTML says nothing.
      if (node.parentNode === root && !node.data.trim()) return;
      line = (line ?? '') + node.data.replaceAll('\u00a0', ' ');
    } else if (isFigure(node)) {
      if (!node.dataset.image) return; // still being added, or removed
      endText();
      blocks.push({ image: node.dataset.image });
    } else if (node.nodeName === 'BR') {
      line ??= '';
      if (node.nextSibling) endLine(); // the last one in a line only holds it open
    } else if (node.nodeType === Node.ELEMENT_NODE && !/^(STYLE|SCRIPT|FIGURE)$/.test(node.nodeName)) {
      if (!isBlock(node)) {
        node.childNodes.forEach(walk);
        return;
      }
      endLine();
      const before = lines.length + blocks.length;
      node.childNodes.forEach(walk);
      if (line === null && lines.length + blocks.length === before) line = '';
      endLine();
    }
  }
  root.childNodes.forEach(walk);
  endText();
  return blocks.every(({ image, text }) => !image && !text.trim()) ? [] : blocks;
}

/**
 * value: the blocks to begin with. onchange(blocks, pause) after anything has changed.
 * Also gives idle(), which resolves when no image is being added any more, and tidy(blocks),
 * which deletes the images that the stored page no longer shows.
 */
export function createPage({ journalId, value, onchange }) {
  let gone = false;
  let adding = 0;
  let typed = 0; // when something was last written here
  let waiting = []; // those who asked for idle()
  let shown = JSON.stringify(value);
  const urls = new Map(); // image id -> object URL

  const sheet = el('div', {
    class: 'page-sheet', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Journal page',
    'data-hint': 'Write as the day goes. Paste your charts anywhere.', contentEditable: 'true', spellcheck: true,
  });
  const file = el('input', {
    type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, hidden: true,
    'aria-label': 'Images', onchange: () => { add([...file.files]); file.value = ''; },
  });
  const node = el('div', { class: 'page' }, sheet,
    el('div', { class: 'page-foot' }, button('Add image', () => file.click()),
      el('span', { class: 'ui-hint' }, 'Or paste one with Ctrl+V, or drop it on the page.'), file));

  // ---------- Building ----------

  const paragraph = (text = '') => el('p', {}, text || el('br'));

  function figure(id = '') {
    return el('figure', { class: `page-figure${id ? '' : ' is-adding'}`, contentEditable: 'false', dataset: { image: id } },
      id ? picture(id) : 'Adding image…');
  }
  function picture(id) {
    const url = urls.get(id);
    if (!url) return [el('span', { class: 'page-missing' }, 'This image is not on this device.'), removal()];
    return [el('button', { type: 'button', class: 'page-open', 'data-browse': true, 'aria-label': 'See the image larger' },
      el('img', { src: url, alt: '', draggable: false })), removal()];
  }
  const removal = () => el('button', { type: 'button', class: 'page-remove', 'aria-label': 'Remove image' }, 'Remove');

  const build = (blocks) => blocks.flatMap(({ text, image }) => (
    image ? [figure(image)] : text.split('\n').map((line) => paragraph(line))));

  /** There is always a line to write on, before, between and after the images. */
  function settle() {
    if (!sheet.lastElementChild) sheet.append(paragraph());
    for (const each of sheet.querySelectorAll(':scope > figure')) {
      if (!each.previousElementSibling || each.previousElementSibling.nodeName === 'FIGURE') each.before(paragraph());
      if (!each.nextElementSibling) each.after(paragraph());
    }
    sheet.classList.toggle('is-empty', !sheet.querySelector('figure') && !sheet.textContent.trim()
      && sheet.children.length < 2);
  }

  function changed(pause = 0) {
    settle();
    const blocks = readPage(sheet);
    const next = JSON.stringify(blocks);
    if (next === shown) return;
    shown = next;
    onchange(blocks, pause);
  }

  async function load() {
    for (const image of await images.list({ journalId, tradeId: null })) {
      if (gone) return;
      if (!urls.has(image.id)) urls.set(image.id, URL.createObjectURL(image.blob));
    }
  }

  function draw(blocks) {
    sheet.replaceChildren(...build(blocks));
    settle();
  }

  // ---------- Where things go ----------

  /** The block on the sheet that holds the cursor, split there; whatever is put in goes before it. */
  function split(at) {
    const selection = getSelection();
    let range = at ?? (selection.rangeCount ? selection.getRangeAt(0) : null);
    if (!range || !sheet.contains(range.startContainer)) {
      // Nowhere in particular: at the end, on a line of its own.
      const last = sheet.lastElementChild;
      if (last?.nodeName !== 'FIGURE' && !last?.textContent) return last;
      return sheet.appendChild(paragraph());
    }
    if (!range.collapsed && !at) range.deleteContents();
    if (range.startContainer === sheet) {
      const next = sheet.childNodes[range.startOffset];
      return next ?? sheet.appendChild(paragraph());
    }
    let block = range.startContainer;
    while (block.parentNode !== sheet) block = block.parentNode;
    if (isFigure(block)) return block.nextSibling ?? sheet.appendChild(paragraph());
    if (block.nodeType === Node.TEXT_NODE) {
      const line = paragraph();
      block.before(line);
      const offset = range.startOffset;
      line.replaceChildren(block);
      range = document.createRange();
      range.setStart(block, offset);
      block = line;
    }
    if (!block.textContent) return block;
    const rest = document.createRange();
    rest.setStart(range.startContainer, range.startOffset);
    rest.setEnd(block, block.childNodes.length);
    const after = block.cloneNode(false);
    after.append(rest.extractContents());
    if (!after.textContent) after.replaceChildren(el('br'));
    block.after(after);
    if (!block.textContent) block.remove();
    return after;
  }

  function placeCursor(block) {
    const range = document.createRange();
    range.setStart(block, 0);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }

  const isWriting = () => document.hasFocus() && sheet.contains(document.activeElement);

  // By line and letter, which is near enough after a page has been drawn anew.
  function readCursor() {
    const { anchorNode, anchorOffset } = getSelection();
    const line = [...sheet.children].findIndex((each) => each.contains(anchorNode));
    return line < 0 ? null : { line, offset: anchorNode.nodeType === Node.TEXT_NODE ? anchorOffset : 0 };
  }
  function restoreCursor({ line, offset }) {
    const block = sheet.children[Math.min(line, sheet.children.length - 1)];
    const text = block?.firstChild;
    if (text?.nodeType === Node.TEXT_NODE) getSelection().collapse(text, Math.min(offset, text.length));
    else if (block && !isFigure(block)) placeCursor(block);
  }

  // ---------- Images ----------

  async function add(files, at) {
    if (!files.length) return;
    const hadFocus = sheet.contains(document.activeElement);
    const after = split(at);
    const places = files.map(() => figure());
    after.before(...places);
    settle();
    if (hadFocus || at) {
      sheet.focus({ preventScroll: true });
      placeCursor(after);
    }
    adding += 1;
    for (const [i, each] of files.entries()) {
      const place = places[i];
      try {
        const image = await images.add({ journalId, kind: 'page', file: each });
        if (!gone) urls.set(image.id, URL.createObjectURL(image.blob));
        // Filled in even after leaving: the page is read once more when the last one is in.
        place.dataset.image = image.id;
        place.classList.remove('is-adding');
        place.replaceChildren(...(gone ? [] : picture(image.id)));
        changed();
      } catch (error) {
        place.remove();
        notify(error.message, { error: true });
      }
    }
    adding -= 1;
    settle();
    if (!adding) {
      for (const done of waiting) done();
      waiting = [];
    }
  }

  function remove(target) {
    const id = target.dataset.image;
    target.dataset.image = '';
    target.classList.add('is-removed');
    const old = [...target.childNodes];
    const finish = () => { target.remove(); if (!gone) settle(); };
    const timer = setTimeout(finish, REGRET);
    const back = button('Put it back', () => {
      clearTimeout(timer);
      target.dataset.image = id;
      target.classList.remove('is-removed');
      target.replaceChildren(...old);
      changed();
    }, { kind: 'quiet' });
    target.replaceChildren('Image removed.', back);
    changed();
  }

  function enlarge(target) {
    const { body } = openDialog({ title: 'Image', size: 'large' });
    body.append(el('img', { class: 'page-large', src: urls.get(target.dataset.image), alt: '' }));
  }

  sheet.addEventListener('click', (event) => {
    const target = event.target.closest('figure');
    if (!isFigure(target)) return;
    if (event.target.closest('.page-remove')) remove(target);
    else if (event.target.closest('.page-open')) enlarge(target);
  });

  // ---------- Writing ----------

  document.execCommand('defaultParagraphSeparator', false, 'p');
  sheet.addEventListener('input', () => { typed = Date.now(); changed(PAUSE); });

  sheet.addEventListener('beforeinput', (event) => {
    if (event.inputType.startsWith('format')) event.preventDefault(); // plain words, no bold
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
    if (!isFigure(beside) || !beside.dataset.image) return;
    const between = document.createRange();
    between.selectNodeContents(block);
    if (back) between.setEnd(range.startContainer, range.startOffset);
    else between.setStart(range.startContainer, range.startOffset);
    if (between.toString()) return;
    event.preventDefault();
    remove(beside);
  });

  sheet.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    event.preventDefault();
    const html = data.getData('text/html');
    const text = data.getData('text/plain');
    const pictures = picturesIn(data);
    // Spreadsheets hand over a picture of the cells beside their text: there the text is meant.
    if (pictures.length && !(text.trim() && html)) {
      add(pictures);
      return;
    }
    // Something cut from this page, images and all, goes back in as it was.
    if (html.includes('data-image=')) {
      const parsed = new DOMParser().parseFromString(html, 'text/html');
      const blocks = readPage(parsed.body);
      if (blocks.some(({ image }) => urls.has(image))) {
        const after = split();
        after.before(...build(blocks.filter(({ image }) => !image || urls.has(image))));
        placeCursor(after);
        changed();
        return;
      }
    }
    if (text) document.execCommand('insertText', false, text.replace(/\r\n?/g, '\n'));
    else if (html) notify('That could not be pasted. Copy the image itself and try again.', { error: true });
  });

  let inside = false; // something of the sheet's own is being dragged; the browser moves it
  sheet.addEventListener('dragstart', () => { inside = true; });
  sheet.addEventListener('dragend', () => { inside = false; });
  sheet.addEventListener('dragover', (event) => {
    if (inside) return;
    event.preventDefault();
    sheet.classList.add('is-over');
  });
  sheet.addEventListener('dragleave', () => sheet.classList.remove('is-over'));
  sheet.addEventListener('drop', (event) => {
    sheet.classList.remove('is-over');
    if (inside) return;
    event.preventDefault();
    let at = document.caretRangeFromPoint?.(event.clientX, event.clientY) ?? undefined;
    if (at && !sheet.contains(at.startContainer)) at = undefined;
    const pictures = picturesIn(event.dataTransfer);
    if (pictures.length) {
      add(pictures, at);
      return;
    }
    const text = event.dataTransfer.getData('text/plain');
    if (!text) return;
    sheet.focus({ preventScroll: true });
    if (at) {
      getSelection().removeAllRanges();
      getSelection().addRange(at);
    }
    document.execCommand('insertText', false, text);
  });

  draw(value.filter(({ image }) => !image)); // the words at once, the images as soon as they are read
  sheet.contentEditable = 'false';
  // A visitor can read, select and copy the page. The gate answers whoever begins to write.
  const allow = () => {
    sheet.contentEditable = String(!isVisitor());
    if (isVisitor()) sheet.tabIndex = 0;
    else sheet.removeAttribute('tabindex');
  };
  let forget = () => {};
  const ready = load().catch((error) => notify(error.message, { error: true })).then(() => {
    if (gone) return;
    draw(JSON.parse(shown));
    allow();
    forget = onAccount(allow);
  });

  return {
    node,
    ready,
    /** From another tab or another device. Resolves to true if the sheet now shows it. */
    async set(blocks) {
      const next = JSON.stringify(blocks);
      if (next === shown) return true;
      if (adding) return false;
      const before = shown;
      await load();
      if (gone || adding || shown !== before) return false; // written on meanwhile; asked again once that is stored
      if (isWriting() && Date.now() - typed < STILL) {
        // In the middle of a sentence nothing may move, so only what is new is put at the end.
        const extra = joinPages(readPage(sheet), blocks).slice(readPage(sheet).length);
        if (extra.length) sheet.append(...build(extra));
        changed();
        return false;
      }
      const cursor = isWriting() ? readCursor() : null;
      shown = next;
      draw(blocks);
      if (cursor) restoreCursor(cursor);
      return true;
    },
    /** Images whose bytes have come in since the page was drawn. */
    async arrived() {
      if (!sheet.querySelector('.page-missing')) return;
      await load();
      if (gone) return;
      for (const missing of sheet.querySelectorAll('.page-missing')) {
        const target = missing.closest('figure');
        if (urls.has(target.dataset.image)) target.replaceChildren(...picture(target.dataset.image));
      }
    },
    idle: () => (adding ? new Promise((resolve) => { waiting.push(resolve); }) : Promise.resolve()),
    async tidy(blocks) {
      const used = new Set(blocks.map(({ image }) => image));
      for (const { id, createdAt } of await images.list({ journalId, tradeId: null })) {
        if (!used.has(id) && createdAt < Date.now() - RECENT) await images.remove(id);
      }
    },
    destroy() {
      gone = true;
      forget();
      for (const url of urls.values()) URL.revokeObjectURL(url);
    },
  };
}
