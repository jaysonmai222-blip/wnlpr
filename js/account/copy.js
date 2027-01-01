// Under "Your account": everything in one file to keep, and back from it. What is in the file and how
// it is put back is in js/data/copy.js, which is only fetched once one of the two is pressed.

import { arrival } from '../data/arrival.js';
import { formatDate, today } from '../data/dates.js';
import { isVisitor } from '../data/whose.js';
import { download, sizeOf } from '../files/download.js';
import { count } from '../sections/journal/wording.js';
import { button, el, notify, useStyles } from '../app/ui.js';

const data = () => import('../data/copy.js');

/** counts: by store, as in js/data/copy.js. '2 days, 3 trades and 1 image', or '' if there is nothing. */
function list(counts) {
  const both = (a, b) => (counts[a] ?? 0) + (counts[b] ?? 0);
  const parts = [[counts.journals, 'day'], [counts.backtests, 'backtest'], [both('trades', 'backtestTrades'), 'trade'],
    [both('images', 'backtestImages'), 'image'], [counts.transactions, 'payment'], [counts.tags, 'tag']]
    .filter(([n]) => n).map(([n, one]) => count(n, one));
  if (counts.settings) parts.push('the starting balance');
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts.join('');
}

const without = (n) => n > 0 && `${count(n, 'image')} had not reached this device yet and ${n === 1 ? 'is' : 'are'} not in it.`;

/** What the file holds, in sentences. */
const describe = ({ savedAt, isWhole, counts, missing, unreadable }) => [
  `This copy${Number.isNaN(savedAt.getTime()) ? '' : ` from ${formatDate(today(savedAt))}`} holds ${list(counts) || 'nothing'}.`,
  !isWhole && 'It was saved before everything had reached that device, so it is not complete.',
  without(missing),
  unreadable > 0 && `${count(unreadable, 'record')} in it cannot be read and will be left out.`,
].filter(Boolean).join(' ');

/** What is left as it is, in sentences. */
const left = ({ differing }) => differing > 0
  && `${count(differing, 'record')} ${differing === 1 ? 'differs' : 'differ'} from what is here and ${differing === 1 ? 'stays' : 'stay'} as ${differing === 1 ? 'it is' : 'they are'} here.`;

/** The quiet part with the two actions; null for a visitor, who has nothing to keep and may not write. */
export function createCopyPanel() {
  if (isVisitor()) return null;
  useStyles('copy');
  let busy = false;
  const state = el('div', { class: 'copy-state', role: 'status' });
  const choice = el('div', { class: 'ui-actions copy-choice', hidden: true });
  const file = el('input', { type: 'file', accept: '.zip,application/zip', hidden: true, tabIndex: -1, 'aria-label': 'A copy saved by AEVUM' });
  const keep = button('Save a copy', () => run(saveCopy, 'The copy could not be made. Try again.'), { kind: 'quiet' });
  const back = button('Restore from a copy', () => !busy && file.click(), { kind: 'quiet' });

  const say = (...sentences) => {
    state.replaceChildren(...sentences.filter(Boolean).map((text) => el('p', { class: 'ui-text' }, text)));
  };

  async function run(work, trouble) {
    if (busy) return;
    busy = true;
    for (const each of [keep, back]) each.setAttribute('aria-disabled', 'true');
    try {
      await work();
    } catch (error) {
      if (error?.name !== 'DataError' || error.cause) console.warn('AEVUM: a copy could not be saved or restored.', error, error.cause ?? '');
      end(error?.name === 'DataError' ? error.message : trouble, { error: true });
    }
    busy = false;
    for (const each of [keep, back]) each.removeAttribute('aria-disabled');
  }

  // Closing the account's sheet does not stop anything, so the end of it is said wherever one is by then.
  function end(text, options) {
    say(text);
    if (!node.isConnected) notify(text, options);
  }

  /** Resolves to whether the action was pressed; unless: to true as soon as that resolves, with no need of an answer. */
  const ask = (action, from, unless) => new Promise((resolve) => {
    const answer = (yes) => {
      choice.hidden = true;
      choice.replaceChildren();
      if (node.contains(document.activeElement) || document.activeElement === document.body) from.focus({ preventScroll: true });
      resolve(yes);
    };
    unless?.then(() => { if (choice.contains(yes)) answer(true); });
    const yes = button(action, () => answer(true), { kind: 'solid' });
    choice.replaceChildren(button('Cancel', () => answer(false)), yes);
    choice.hidden = false;
    yes.focus({ preventScroll: true });
    choice.scrollIntoView({ block: 'nearest' });
  });

  /** Until the images on their way here have come, or will not for now. Resolves to false if it is called off. */
  async function waitForImages() {
    const { countComing, sync, watchStatus } = await import('./sync.js');
    if (!(await countComing())) return true;
    const tell = (n) => n && say(`${count(n, 'image')} still on the way to this device. The copy is made once ${n === 1 ? 'it is' : 'they are'} here.`);
    const ended = sync();
    tell(await countComing());
    const stop = watchStatus(({ coming }) => tell(coming));
    const goes = await ask('Save without them', keep, ended);
    stop();
    return goes;
  }

  async function saveCopy() {
    say('Reading your records…');
    if (await arrival()) {
      say('Not everything in your account has reached this device yet. A copy made now would not be complete.');
      if (!(await ask('Save what is here', keep))) {
        say();
        return;
      }
    } else if (!(await waitForImages())) {
      say();
      return;
    }
    say('Reading your records…');
    const { blob, name, counts, missing, isWhole } = await (await data()).makeCopy({
      onstep: (n, all) => say(`Adding image ${n} of ${all}…`),
    });
    download(blob, name);
    end([`Saved ${name}, ${sizeOf(blob)}, with ${list(counts) || 'nothing in it yet'}.`, without(missing),
      !isWhole && 'It is not complete. Save another once everything is here.'].filter(Boolean).join(' '));
  }

  async function restoreCopy(chosen) {
    if (await arrival()) {
      end('Your records are still being brought in. Restore the copy once they are here.');
      return;
    }
    say('Looking through the copy…');
    const { lookOver, openCopy, restore } = await data();
    const copy = await openCopy(chosen, { onstep: (n, all) => say(`Looking at image ${n} of ${all}…`) });
    say('Comparing it with what is here…');
    const would = await lookOver(copy);
    if (!would.isAnything) {
      end([describe(copy), left(would), 'There is nothing in it to put back.'].filter(Boolean).join(' '));
      return;
    }
    const { joined, filled } = would;
    const comes = list(would.back);
    say(describe(copy),
      comes && `Missing here, and will be put back: ${comes}.`,
      filled > 0 && `${count(filled, 'image')} here ${filled === 1 ? 'is' : 'are'} without ${filled === 1 ? 'its' : 'their'} file, and will get it from the copy.`,
      joined > 0 && `${count(joined, 'day')} ${joined === 1 ? 'has' : 'have'} another journal here. What only the copy says is added at its end, with its images, and its trades count towards that day.`,
      left(would),
      'Nothing that is here is deleted or replaced.');
    if (!(await ask('Put it back', back))) {
      say();
      return;
    }
    try {
      const done = await restore(copy, { onstep: (n, all) => say(`Putting back ${n} of ${all}…`) });
      const came = list(done.back);
      end([came && `Put back: ${came}.`, done.joined > 0 && `Added to ${count(done.joined, 'day')} written here.`,
        done.filled > 0 && `${count(done.filled, 'image')} ${done.filled === 1 ? 'has its file' : 'have their files'} again.`,
        left(done)].filter(Boolean).join(' ') || 'There was nothing left to put back.');
    } catch (error) {
      console.warn('AEVUM: a copy could not be restored to the end.', error, error.cause ?? '');
      const why = error?.name === 'DataError' ? `${error.message} ` : '';
      end(`${why}Not everything was put back. Choose the same file again to carry on.`, { error: true });
    }
  }

  file.addEventListener('change', () => {
    const [chosen] = file.files;
    file.value = ''; // so that the same one can be chosen again
    if (chosen) run(() => restoreCopy(chosen), 'The copy could not be read. Nothing was changed.');
  });

  const node = el('section', { class: 'copy', 'aria-label': 'A copy of everything' },
    el('p', { class: 'ui-hint' }, 'One file with everything you have written, and your images.'),
    el('div', { class: 'copy-actions' }, keep, back), file, state, choice);
  return node;
}
