// Undo and redo for the page. The browser's own knows nothing of images that are put in or taken out,
// and forgets everything once a page is drawn anew. Each step is the whole page as text, which is small
// beside one image; the images themselves stay in the store.

import { weave } from '../../account/merge.js';
import { follow, pad } from './lines.js';

const PAUSE = 1000; // ms; writing on after a longer one is a step of its own
const MOST = 300; // steps
const MOST_TEXT = 4000000; // letters in all of them
const LONGEST = 200; // ms for putting someone else's change into them; the oldest are given up after that

/** A state is { page, cursor }: the lines as JSON, and the place of the cursor or null. */
export function createHistory(lines) {
  let past = [];
  let future = [];
  let now = { page: JSON.stringify(lines), cursor: null };
  let last = { kind: null, at: 0 };

  function trim() {
    let room = MOST_TEXT;
    let keep = 0;
    while (keep < Math.min(past.length, MOST)) {
      room -= past.at(-1 - keep).page.length;
      if (room < 0 && keep) break;
      keep += 1;
    }
    if (keep < past.length) past = past.slice(-keep);
  }

  return {
    get now() { return now; },
    get isEmpty() { return !past.length && !future.length; },

    /**
     * The page has changed. before: where the cursor stood. Changes of one kind that follow quickly
     * are one step, unless this is the start of something fresh, such as the next word.
     */
    note(next, cursor, { before = null, kind = null, fresh = false } = {}) {
      const page = JSON.stringify(next);
      if (page === now.page) return;
      const goesOn = kind && kind === last.kind && !fresh && Date.now() - last.at < PAUSE;
      if (!goesOn) past.push({ page: now.page, cursor: before });
      future = [];
      now = { page, cursor };
      last = { kind, at: Date.now() };
      trim();
    },

    /** The state to show, or null. */
    undo() {
      if (!past.length) return null;
      future.push(now);
      now = past.pop();
      last.kind = null;
      return now;
    },
    redo() {
      if (!future.length) return null;
      past.push(now);
      now = future.pop();
      last.kind = null;
      return now;
    },
    /** What was undone is not to come back. */
    drop() { future = []; },

    /** The page as it is now, without a step: something fell away by itself. */
    amend(next) { now = { ...now, page: JSON.stringify(next) }; },
    /**
     * Someone else changed the page, which is now as `next`. Their change is put into every state, so that
     * an undo only ever takes back what was written here.
     */
    join(next) {
      const was = JSON.parse(now.page);
      const until = performance.now() + LONGEST;
      const joined = (states) => {
        const out = [];
        for (const { page, cursor } of states.slice().reverse()) { // the nearest first
          if (performance.now() > until) break;
          const lines = JSON.parse(page);
          const woven = weave(was, lines, next, { yielding: true });
          const state = pad(woven.lines, cursor && follow(cursor, lines, woven));
          out.unshift({ page: JSON.stringify(state.lines), cursor: state.cursor });
        }
        return out;
      };
      past = joined(past);
      future = joined(future);
      now = { page: JSON.stringify(next), cursor: now.cursor && follow(now.cursor, was, weave(was, was, next)) };
      trim();
    },
  };
}
