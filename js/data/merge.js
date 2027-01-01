// Two versions of one record, written on two devices or before and after signing in, made into one.
// Where it is known what both began from, mergeChanges() takes the changes of each. Where it is not,
// nothing written is dropped: what only the older version says is added to the newer one.

import { pageOf } from './earlier.js';
import { formatMoney } from './money.js';
import { inOrder } from './schema.js';

// ---------- The time ----------

// Which of two versions is the later one goes by when they were written, on two devices. One whose clock
// is wrong goes by the account's instead, as soon as it has heard it.
const SLIGHT = 5000; // ms, which an answer may take to come
let ahead = 0; // ms that the account's clock is ahead of this one

/** What the account's clock says right now, to about a second; anything else is passed over. */
export function setClock(time) {
  const by = time - Date.now();
  if (Number.isFinite(by)) ahead = Math.abs(by) > SLIGHT ? by : 0;
}
/** The time to write into a record. */
export const now = () => Date.now() + ahead;

// ---------- Two versions ----------

const LISTS = ['sessions', 'instruments', 'tags'];
const TEXTS = ['notes', 'hypothetical', 'missed', 'violations'];
const GROUPS = ['premarket', 'actual'];

const joinText = (kept, other) => {
  if (!other?.trim() || kept.includes(other.trim())) return kept;
  return kept.trim() ? `${kept}\n\n${other}` : other;
};

/** kept, with whatever only other says at its end. */
function joinPages(kept, other) {
  const lines = new Set(kept.flatMap(({ text }) => text?.split('\n').map((line) => line.trim()) ?? []));
  const pictures = new Set(kept.map(({ image }) => image));
  const extra = other.flatMap(({ text, image }) => {
    if (image) return pictures.has(image) ? [] : [{ image }];
    const fresh = text.split('\n').filter((line) => line.trim() && !lines.has(line.trim()));
    return fresh.length ? [{ text: fresh.join('\n') }] : [];
  });
  return extra.length ? [...kept, ...extra] : kept;
}

/**
 * kept is the version that counts where both cannot be had, such as the P&L. The images of each
 * are only needed for days from before there was a page.
 */
export function mergeJournals(kept, other, { keptImages = [], otherImages = [] } = {}) {
  const next = { ...kept };
  for (const key of LISTS) next[key] = [...new Set([...kept[key], ...other[key]])].slice(0, 100);
  for (const key of TEXTS) next[key] = joinText(kept[key], other[key]);
  for (const key of GROUPS) {
    next[key] = Object.fromEntries(Object.entries(kept[key]).map(([part, text]) => [part, joinText(text, other[key][part])]));
  }
  if (kept.page || other.page || kept.id !== other.id) {
    next.page = joinPages(pageOf(kept, keptImages), pageOf(other, otherImages));
  }
  if (kept.pnlCents === null) next.pnlCents = other.pnlCents;
  else if (other.pnlCents !== null && other.pnlCents !== kept.pnlCents) {
    next.page = joinPages(next.page ?? pageOf(kept, keptImages),
      [{ text: `P&L also entered: ${formatMoney(other.pnlCents, { sign: true })}` }]);
  }
  if (next.page && !next.page.length) next.page = kept.page;
  const same = JSON.stringify({ ...next }) === JSON.stringify({ ...kept });
  return same ? kept : { ...next, updatedAt: Math.max(now(), kept.updatedAt + 1, other.updatedAt + 1) };
}

const LONG = ['setup', 'trigger', 'confluences', 'management', 'quality', 'mistakes', 'notes', 'hypothetical'];

/** The same for a trade: kept, with the texts of both, and whatever it leaves empty taken from other. */
export function mergeTrades(kept, other) {
  const next = { ...kept };
  for (const [key, value] of Object.entries(kept)) if (value === '' || value === null) next[key] = other[key] ?? value;
  for (const key of LONG) next[key] = joinText(kept[key], other[key]);
  next.tags = [...new Set([...kept.tags, ...other.tags])].slice(0, 100);
  const same = JSON.stringify(next) === JSON.stringify(kept);
  return same ? kept : { ...next, updatedAt: Math.max(now(), kept.updatedAt + 1, other.updatedAt + 1) };
}

// ---------- Knowing what both began from ----------

const WRITTEN = new Set([...LONG, ...TEXTS]);
const FIGURES = {
  entry: 'Entry', stop: 'Stop', target: 'Target', exit: 'Exit', size: 'Size', r: 'R', pnlCents: 'P&L', amountCents: 'Amount',
};
const MOST_PAIRS = 4000000; // lines of one times lines of the other; more would take too long to compare

/** Whether two records say the same. The account gives the keys back in another order. */
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
}

/** For each line of next, which line of base it is, or -1 for a new one: as many as can be, in order. */
function pairUp(base, next) {
  const pairs = next.map(() => -1);
  let start = 0;
  while (start < base.length && start < next.length && base[start].key === next[start].key) pairs[start] = start++;
  let [n, m] = [base.length, next.length];
  while (n > start && m > start && base[n - 1].key === next[m - 1].key) pairs[--m] = --n;
  const [high, wide] = [n - start, m - start + 1];
  if (!high || wide === 1 || high * wide > MOST_PAIRS) return pairs;
  const longest = new Uint32Array((high + 1) * wide); // from here to the end
  for (let i = high - 1; i >= 0; i -= 1) {
    for (let j = wide - 2; j >= 0; j -= 1) {
      longest[i * wide + j] = base[start + i].key === next[start + j].key ? longest[(i + 1) * wide + j + 1] + 1
        : Math.max(longest[(i + 1) * wide + j], longest[i * wide + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < high && j < wide - 1;) {
    if (base[start + i].key === next[start + j].key) pairs[start + j++] = start + i++;
    else if (longest[(i + 1) * wide + j] >= longest[i * wide + j + 1]) i += 1;
    else j += 1;
  }
  return pairs;
}

/** What became of base: the lines of it that stay, as they are in next, and those added, each before a line of base. */
function changesTo(base, next) {
  const pairs = pairUp(base, next);
  const stays = new Map(pairs.map((was, i) => [was, next[i]]));
  const added = Array.from({ length: base.length + 1 }, () => []);
  let at = 0;
  for (const [i, line] of next.entries()) {
    if (pairs[i] >= 0) at = pairs[i] + 1;
    else {
      added[at].push(line);
      if (at < base.length && !stays.has(at)) at += 1; // written in place of that one
    }
  }
  return { stays, added };
}

/**
 * A line stays if neither took it away, and whatever either added is there; an edited line is both.
 * yields(line, was): whether what kept has in place of a line gives way, where other changed that one too.
 */
function mergeLines(base, kept, other, yields = () => false) {
  const [ours, theirs] = [changesTo(base, kept), changesTo(base, other)];
  base.forEach((was, i) => {
    if (!ours.stays.has(i) && !theirs.stays.has(i)) ours.added[i] = ours.added[i].filter((line) => !yields(line.key, was.key));
  });
  const said = new Set(ours.added.flat().map(({ key }) => key.trim()));
  const isBlank = ({ key }) => !key.trim();
  return ours.added.flatMap((lines, i) => {
    const more = theirs.added[i].filter((line) => (isBlank(line) ? !lines.some(isBlank) : !said.has(line.key.trim())));
    // What other put above a line stays above it, also where kept has written on that line.
    const isAbove = i < base.length && !ours.stays.has(i) && theirs.stays.has(i);
    return [
      ...(isAbove ? [...more, ...lines] : [...lines, ...more]),
      ...(i < base.length && ours.stays.has(i) && theirs.stays.has(i) ? [{ ...base[i], at: ours.stays.get(i).at }] : []),
    ];
  });
}

const linesOf = (text) => (text ? text.split('\n').map((key) => ({ key })) : []);
const mergeTexts = (base, kept, other) => mergeLines(...[base, kept, other].map(linesOf)).map(({ key }) => key).join('\n');

const partsOf = (page) => page.flatMap(({ text, image }) => (image ? [{ key: `\0${image}`, image }]
  : text.split('\n').map((key, i) => ({ key, begins: !i }))));

/** Two pages that both began as base. What either took away stays away, unless the other wrote on it. */
function mergePages(base, kept, other) {
  const page = [];
  for (const { key, image, begins } of mergeLines(...[base, kept, other].map(partsOf))) {
    const last = page.at(-1);
    if (image) page.push({ image });
    else if (last?.text === undefined || begins) page.push({ text: key });
    else last.text += `\n${key}`;
  }
  return page;
}

/** Whether one is the other with something more, or less, in one place. */
function isWording(one, other) {
  const most = Math.min(one.length, other.length);
  let begins = 0;
  while (begins < most && one[begins] === other[begins]) begins += 1;
  let ends = 0;
  while (ends < most && one.at(-1 - ends) === other.at(-1 - ends)) ends += 1;
  return begins + ends >= most;
}

/**
 * The same for lines on a screen, each a text or { image }. from: for each line, which of mine it is, or
 * -1 for one of theirs. yielding: of a line that both changed, only theirs stays, if mine is no more
 * than an earlier or later wording of it.
 */
export function weave(base, mine, theirs, { yielding = false } = {}) {
  const [was, own, other] = [base, mine, theirs].map((lines) => lines.map((line, i) => ({
    key: line.image ? `\0${line.image}` : line, line, at: lines === mine ? i : -1,
  })));
  const woven = mergeLines(was, own, other, yielding ? isWording : undefined);
  return { lines: woven.map(({ line }) => line), from: woven.map(({ at }) => at) };
}

export function mergeLists(base, kept, other) {
  const [was, there] = [new Set(base), new Set(other)];
  return [...new Set([...kept.filter((each) => there.has(each) || !was.has(each)), ...other.filter((each) => !was.has(each))])].slice(0, 100);
}

/**
 * Part of a record (given), put together with the record as it is stored now. seen: what was known to be
 * stored when given was written. Only pages, texts and lists can be had from both; the rest is as given.
 */
export function mergeWritten(seen, given, now, isText = false) {
  const next = { ...given };
  for (const [key, mine] of Object.entries(given)) {
    const [was, theirs] = [seen[key], now[key]];
    if (was == null || mine == null || theirs == null || same(theirs, was) || same(theirs, mine)) continue;
    if (key === 'page') next.page = mergePages(was, mine, theirs);
    else if (LISTS.includes(key)) next[key] = mergeLists(was, mine, theirs);
    else if (GROUPS.includes(key)) next[key] = mergeWritten(was, mine, theirs, true);
    else if (isText || WRITTEN.has(key)) next[key] = mergeTexts(was, mine, theirs);
  }
  return next;
}

/**
 * A record of any kind, changed here (mine) and on another device (theirs) since both had base. What
 * one side changed is taken from it. What both changed: texts keep both; of anything else the later
 * change counts, and a figure that gives way is written down beside it.
 * For a day: pictures are its own images, as pageOf expects them; gone are the ids of images that
 * were deleted, and edited of those deleted on one side but changed on the other.
 * Gives theirs or mine itself when that already says it all.
 */
export function mergeChanges(base, mine, theirs, { pictures = [], gone = new Set(), edited = new Set() } = {}) {
  const [kept, other] = mine.updatedAt > theirs.updatedAt ? [mine, theirs] : [theirs, mine];
  const lost = [];
  const choose = (was, one, two, both) => {
    if (same(one, two) || same(two, was)) return one;
    return same(one, was) ? two : both(was ?? '', one, two);
  };
  const together = (was, one, two, isText) => {
    const next = { ...one };
    for (const key of new Set([...Object.keys(one), ...Object.keys(two)])) {
      if (key === 'updatedAt' || key === 'page') continue;
      const value = choose(was?.[key], one[key], two[key], (before, first, second) => {
        if (Array.isArray(first)) return mergeLists(before, first, second ?? []);
        if (first && typeof first === 'object') return together(before, first, second ?? {}, true);
        if (isText || WRITTEN.has(key)) return mergeTexts(before, first ?? '', second ?? '');
        if (FIGURES[key] && second != null && second !== '') {
          lost.push(`${FIGURES[key]} also entered: ${key.endsWith('Cents') ? formatMoney(second, { sign: key === 'pnlCents' }) : second}`);
        }
        return first;
      });
      if (value !== undefined) next[key] = value;
    }
    return next;
  };
  const next = together(base, kept, other);
  if (kept.category !== undefined) { // which ones there are depends on the type
    const pair = ({ type, category }) => ({ type, category });
    Object.assign(next, choose(pair(base), pair(kept), pair(other), (was, one) => one));
  }

  const isDay = Boolean(kept.premarket);
  if (isDay && (base.page || kept.page || other.page || lost.length)) {
    const [was, one, two] = [base, kept, other].map((day) => pageOf(day, pictures));
    const known = was.filter(({ image }) => !edited.has(image)); // and so it counts as newly put there
    next.page = joinPages(choose(known, one, two, mergePages)
      .filter(({ image }) => !gone.has(image)), lost.map((text) => ({ text })));
  } else if (lost.length) {
    const lines = new Set(next.notes.split('\n'));
    next.notes = [next.notes, ...lost.filter((line) => !lines.has(line))].filter(Boolean).join('\n');
  }

  for (const version of [theirs, mine]) if (same({ ...next, updatedAt: 0 }, { ...version, updatedAt: 0 })) return version;
  return { ...next, updatedAt: Math.max(now(), mine.updatedAt + 1, theirs.updatedAt + 1) };
}

/** As pageOf expects them. */
export const ownImages = (images, journalId) => images
  .filter((image) => image.journalId === journalId && image.tradeId === null)
  .sort(inOrder);
