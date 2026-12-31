// The screenshots of a day or of one trade, grouped by what they show.

import { IMAGE_KINDS } from '../../data/store.js';
import { button, confirm, el, field, input, notify, openDialog, select, useStyles } from '../../ui.js';
import { createAutosave } from './autosave.js';

useStyles('trades');

const KINDS = IMAGE_KINDS.map(([kind, label]) => [kind, kind === 'post-trade' ? 'Post-trade analysis' : label]);
const LABEL = new Map(KINDS);
const PLACE = new Map(KINDS.map(([kind], i) => [kind, i]));
const SETTLE = 120; // ms: a burst of changes is read back once, since reading brings every image along

const inOrder = (a, b) => PLACE.get(a.kind) - PLACE.get(b.kind) || a.order - b.order || a.createdAt - b.createdAt;
const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');

/** Also gives idle(), which resolves when nothing is being added any more. */
export function createGallery({ book: { images, subscribe }, journalId, tradeId = null, title = 'Screenshots' }) {
  let items = [];
  let gone = false;
  let preview = null;
  let dragged = null;
  const thumbs = new Map(); // id -> { item, button, img, text }
  const urls = new Map();

  // ---------- The parts ----------

  const kind = select(KINDS, { class: 'ui-control', value: tradeId ? 'entry' : 'premarket', 'aria-label': 'Kind of the images being added' });
  const picker = el('input', {
    type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, hidden: true,
    'aria-label': `${title}: choose images`,
    onchange: () => {
      const files = [...picker.files];
      picker.value = ''; // so that the same file can be chosen again
      addFiles(files);
    },
  });
  const addButton = button('Add images', () => picker.click());
  const progress = el('p', { class: 'gallery-progress', role: 'status' });
  const refused = el('div', { class: 'gallery-refused', role: 'alert' });
  const groups = el('div', { class: 'gallery-groups' });
  // Focusable by a press anywhere on it, so that a paste lands here.
  const node = el('section', { class: 'gallery', 'aria-label': title, tabIndex: -1 },
    !tradeId && el('h2', { class: 'gallery-title' }, title), // a trade's form has its own headings
    groups,
    el('div', { class: 'gallery-add' }, kind, addButton, picker,
      el('p', { class: 'ui-hint' }, 'You can also drop images here, or paste them.')),
    progress, refused);

  // ---------- Showing them ----------

  function urlOf(item) {
    if (!urls.has(item.id)) urls.set(item.id, URL.createObjectURL(item.blob));
    return urls.get(item.id);
  }

  const seen = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      const thumb = isIntersecting && thumbs.get(target.dataset.id);
      if (!thumb) continue;
      seen.unobserve(target);
      thumb.img.src = urlOf(thumb.item);
    }
  });

  function makeThumb(item) {
    const img = el('img', { class: 'gallery-image', alt: '', draggable: false });
    const text = el('span', { class: 'gallery-caption' });
    const press = el('button', { type: 'button', class: 'gallery-thumb', 'data-browse': true, onclick: () => openPreview(item.id) },
      el('span', { class: 'gallery-frame' }, img), text);
    const holder = el('li', { class: 'gallery-item', draggable: true, dataset: { id: item.id } }, press);
    seen.observe(holder);
    return { item, node: holder, button: press, img, text };
  }

  const ofKind = (name) => items.filter((item) => item.kind === name);

  function render() {
    const kept = new Set(items.map((item) => item.id));
    for (const [id, thumb] of thumbs) {
      if (kept.has(id)) continue;
      seen.unobserve(thumb.node);
      thumb.node.remove();
      thumbs.delete(id);
      if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
      urls.delete(id);
    }
    const focused = groups.contains(document.activeElement) ? document.activeElement : null;
    groups.replaceChildren(...KINDS.filter(([name]) => ofKind(name).length).map(([name, label]) => {
      const list = ofKind(name);
      return el('div', { class: 'gallery-group', dataset: { kind: name } },
        el('p', { class: 'gallery-kind' }, label),
        el('ul', { class: 'gallery-list', 'aria-label': label }, list.map((item, i) => {
          if (!thumbs.has(item.id)) thumbs.set(item.id, makeThumb(item));
          const thumb = thumbs.get(item.id);
          thumb.item = item;
          thumb.text.textContent = item.caption;
          thumb.button.setAttribute('aria-label',
            `Open ${label} image ${i + 1} of ${list.length}${item.caption ? `: ${item.caption}` : ''}`);
          return thumb.node;
        })));
    }));
    groups.hidden = items.length === 0;
    if (focused?.isConnected) focused.focus({ preventScroll: true }); // moving it took the focus away
    preview?.update();
  }

  function take(list) {
    // An image itself never changes, so the first copy read is kept and the others can be freed.
    const blobs = new Map(items.map((item) => [item.id, item.blob]));
    items = list.map((item) => ({ ...item, blob: blobs.get(item.id) ?? item.blob })).sort(inOrder);
    render();
  }

  let reading = null;
  let again = false;
  function refresh() {
    again = true;
    reading ??= (async () => {
      try {
        while (again && !gone) {
          again = false;
          const list = await images.list({ journalId, tradeId });
          if (!gone && !again) take(list);
        }
      } finally {
        reading = null;
      }
    })();
    return reading;
  }

  let timer = 0;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(load, SETTLE);
  };

  async function load() {
    if (adding) return; // read once at the end instead
    try {
      await refresh();
    } catch (error) {
      if (!gone) refused.replaceChildren(el('p', {}, `The images could not be loaded. ${error.message}`));
    }
  }

  // ---------- Adding ----------

  let queue = [];
  let adding = null;
  let count = 0;
  let total = 0;

  /** Resolves to { added, refused }: how many, and a sentence about the first that was not. */
  async function addFiles(files) {
    if (!files.length) return { added: 0, refused: '' };
    if (!adding) {
      refused.replaceChildren();
      count = 0;
      total = 0;
    }
    total += files.length;
    const refusals = [];
    queue.push(...files.map((file) => ({ file, kind: kind.value, refusals })));
    adding ??= work();
    await adding;
    return { added: files.length - refusals.length, refused: refusals[0] ?? '' };
  }

  // One after another: decoding several large screenshots at once is hard on a phone.
  async function work() {
    let added = 0;
    while (queue.length) {
      const { refusals, ...next } = queue.shift();
      count += 1;
      progress.textContent = total > 1 ? `Adding ${count} of ${total}` : 'Adding';
      try {
        const item = await images.add({ journalId, tradeId, ...next });
        added += 1;
        if (!gone) take([...items.filter((other) => other.id !== item.id), item]);
      } catch (error) {
        refusals.push(refuse(next.file, error));
      }
    }
    adding = null;
    progress.textContent = added ? `${added} ${added === 1 ? 'image' : 'images'} added` : '';
    if (!gone) await load();
  }

  function refuse(file, error) {
    if (!refused.childElementCount) {
      refused.append(el('ul', {}), button('Dismiss', () => {
        refused.replaceChildren();
        addButton.focus();
      }, { kind: 'quiet' }));
    }
    const text = `${file.name || 'The image'} was not added. ${error.message}`;
    refused.querySelector('ul')?.append(el('li', {}, text));
    return text;
  }

  node.addEventListener('paste', (event) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    addFiles(files);
  });

  // ---------- Dragging: files in, or a thumbnail to another place ----------

  const clearMark = () => node.querySelectorAll('.is-before, .is-after').forEach((other) => other.classList.remove('is-before', 'is-after'));

  // Where the dragged thumbnail would land, or null where it cannot.
  function landing(event) {
    const over = event.target.closest?.('.gallery-item');
    const item = over && thumbs.get(over.dataset.id)?.item;
    if (!item || !dragged || item.id === dragged.id || item.kind !== dragged.kind) return null;
    const box = over.getBoundingClientRect();
    return { over, item, after: event.clientX > box.left + box.width / 2 };
  }

  node.addEventListener('dragstart', (event) => {
    dragged = thumbs.get(event.target.closest?.('.gallery-item')?.dataset.id)?.item ?? null;
    if (!dragged) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragged.caption || LABEL.get(dragged.kind)); // Firefox needs something
  });
  node.addEventListener('dragend', () => {
    dragged = null;
    clearMark();
  });
  node.addEventListener('dragover', (event) => {
    if (dragged) {
      clearMark();
      const spot = landing(event);
      if (!spot) return;
      event.preventDefault();
      spot.over.classList.add(spot.after ? 'is-after' : 'is-before');
    } else if (hasFiles(event)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      node.classList.add('is-over');
    }
  });
  node.addEventListener('dragleave', (event) => {
    if (node.contains(event.relatedTarget)) return;
    node.classList.remove('is-over');
    clearMark();
  });
  node.addEventListener('drop', (event) => {
    node.classList.remove('is-over');
    if (dragged) {
      event.preventDefault();
      const spot = landing(event);
      clearMark();
      if (!spot) return;
      const ids = ofKind(dragged.kind).map((item) => item.id).filter((id) => id !== dragged.id);
      ids.splice(ids.indexOf(spot.item.id) + (spot.after ? 1 : 0), 0, dragged.id);
      place(ids);
    } else if (hasFiles(event)) {
      event.preventDefault();
      addFiles([...event.dataTransfer.files]);
    }
  });

  async function place(ids) {
    try {
      await images.reorder(ids);
      await refresh();
      return true;
    } catch (error) {
      notify(error.message, { error: true });
      return false;
    }
  }

  // ---------- The preview ----------

  function openPreview(id) {
    if (preview) return;
    let current = id;
    let at = 0;
    let form = null;
    let kindField = null;
    let busy = false;
    let warned = false;
    const removed = new Set();

    const img = el('img', { class: 'gallery-large' });
    const where = el('p', { class: 'gallery-where', role: 'status' });
    const back = button('Previous', () => step(-1), { kind: 'quiet', 'data-browse': true });
    const next = button('Next', () => step(1), { kind: 'quiet', 'data-browse': true });
    const words = el('div', { class: 'gallery-words' });
    const earlier = button('Earlier', () => move(-1));
    const after = button('Later', () => move(1));
    const order = el('div', { class: 'gallery-order', role: 'group', 'aria-label': 'Place among images of this kind' }, earlier, after);
    const erase = button('Delete image', remove, { kind: 'danger' });

    const { dialog, body, close } = openDialog({
      title,
      size: 'large',
      async beforeClose() {
        if (await form.flush() || warned) return true;
        warned = true; // once; it must still be possible to leave
        notify('The caption could not be saved. Close again to leave without it.', { error: true });
        return false;
      },
      onclose() {
        form?.destroy();
        preview = null;
        if (!gone) (thumbs.get(current)?.button ?? addButton).focus();
      },
    });
    body.classList.add('gallery-preview');
    body.dataset.gated = ''; // visitors may see an image larger, not change it
    body.append(
      el('div', { class: 'gallery-stage' }, img, el('div', { class: 'gallery-steps' }, back, where, next)),
      el('div', { class: 'gallery-side' }, words, order, erase),
    );

    const item = () => items.find((other) => other.id === current);

    function show(nextId) {
      form?.destroy(); // which saves what is still waiting
      current = nextId;
      const subject = item();
      form = createAutosave({
        save: async (patch) => {
          if (!removed.has(subject.id)) await images.update(subject.id, patch);
        },
        onState: (state, error) => state === 'error' && notify(error.message, { error: true }),
      });
      const caption = field('Caption', input({ value: subject.caption, maxLength: 200 }));
      kindField = field('Kind', select(KINDS, { value: subject.kind }));
      form.bind(caption, 'caption');
      form.bind(kindField, 'kind');
      words.replaceChildren(caption.node, kindField.node);
      img.src = urlOf(subject);
      update();
    }

    function update() {
      if (!items.length) {
        close();
        return;
      }
      if (!item()) { // deleted, perhaps in another tab: on to what took its place
        show(items[Math.min(at, items.length - 1)].id);
        return;
      }
      const subject = item();
      at = items.indexOf(subject);
      const mates = ofKind(subject.kind);
      const label = LABEL.get(subject.kind);
      const mate = mates.indexOf(subject);
      const text = `${label}${mates.length > 1 ? ` ${mate + 1} of ${mates.length}` : ''}`;
      if (where.textContent !== text) where.textContent = text;
      img.alt = subject.caption || `${label} screenshot`;
      if (document.activeElement !== kindField.control) kindField.control.value = subject.kind;
      back.hidden = next.hidden = items.length < 2;
      order.hidden = mates.length < 2;
      // Not `disabled`, which would drop the focus of whoever is pressing.
      earlier.setAttribute('aria-disabled', String(mate === 0));
      after.setAttribute('aria-disabled', String(mate === mates.length - 1));
    }

    function step(by) {
      show(items[(at + by + items.length) % items.length].id);
    }

    async function move(by) {
      const ids = ofKind(item().kind).map((other) => other.id);
      const from = ids.indexOf(current);
      if (busy || !ids[from + by]) return;
      busy = true;
      [ids[from], ids[from + by]] = [ids[from + by], ids[from]];
      await place(ids);
      busy = false;
    }

    async function remove() {
      const target = current;
      const sure = await confirm({ title: 'Delete this image?', text: 'It is removed from this journal. This cannot be undone.' });
      if (!sure || !items.some((other) => other.id === target)) return;
      removed.add(target);
      try {
        await images.remove(target);
        await refresh();
      } catch (error) {
        removed.delete(target);
        notify(error.message, { error: true });
      }
    }

    dialog.addEventListener('keydown', (event) => {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!by || items.length < 2 || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target.matches('input, select, textarea')) return; // there the arrows have work of their own
      event.preventDefault();
      step(by);
    });

    preview = { update, close };
    show(id);
    (items.length > 1 ? next : dialog.querySelector('.ui-close')).focus();
  }

  const stop = subscribe((change) => {
    if (change.store === 'images' && (!change.journalId || change.journalId === journalId)) later();
  });
  groups.hidden = true;
  load();

  return {
    node,
    add: addFiles,
    idle: async () => { while (adding) await adding; },
    destroy() {
      gone = true;
      stop();
      clearTimeout(timer);
      seen.disconnect();
      preview?.close();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}
