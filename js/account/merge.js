// Two versions of one day, written on two devices or before and after signing in, made into one.
// Nothing written is dropped: what only the older version says is added to the newer one.

import { pageOf } from '../sections/journal/earlier.js';
import { formatMoney } from '../data/money.js';

const LISTS = ['sessions', 'instruments', 'tags'];
const TEXTS = ['notes', 'hypothetical', 'missed', 'violations'];
const GROUPS = ['premarket', 'actual'];

const joinText = (kept, other) => {
  if (!other?.trim() || kept.includes(other.trim())) return kept;
  return kept.trim() ? `${kept}\n\n${other}` : other;
};

/** kept, with whatever only other says at its end. */
export function joinPages(kept, other) {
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
  return same ? kept : { ...next, updatedAt: Math.max(Date.now(), kept.updatedAt + 1, other.updatedAt + 1) };
}

const LONG = ['setup', 'trigger', 'confluences', 'management', 'quality', 'mistakes', 'notes', 'hypothetical'];

/** The same for a trade: kept, with the texts of both, and whatever it leaves empty taken from other. */
export function mergeTrades(kept, other) {
  const next = { ...kept };
  for (const [key, value] of Object.entries(kept)) if (value === '' || value === null) next[key] = other[key] ?? value;
  for (const key of LONG) next[key] = joinText(kept[key], other[key]);
  next.tags = [...new Set([...kept.tags, ...other.tags])].slice(0, 100);
  const same = JSON.stringify(next) === JSON.stringify(kept);
  return same ? kept : { ...next, updatedAt: Math.max(Date.now(), kept.updatedAt + 1, other.updatedAt + 1) };
}

/** As pageOf expects them. */
export const ownImages = (images, journalId) => images
  .filter((image) => image.journalId === journalId && image.tradeId === null)
  .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
