// Two journals for one day, begun apart: one takes in the other, with its trades and images.

import { ask } from '../data/database.js';
import { mergeJournals, now, ownImages } from '../data/merge.js';

/**
 * store as in database.js; journals, trades and images are open. The winner is returned and still
 * has to be stored; the loser is gone. more: images on their way in, for days without a page yet.
 * note(store, id, was) is told of every record that changes, and what it was until now.
 */
export async function absorb(store, winner, loser, { note = async () => {}, more = [] } = {}) {
  const imagesOf = async (id) => ownImages([
    ...await ask(store('images').index('journalId').getAll(id)), ...more,
  ].filter((image, i, all) => all.findIndex((other) => other.id === image.id) === i), id);
  const merged = mergeJournals(winner, loser, {
    keptImages: await imagesOf(winner.id), otherImages: await imagesOf(loser.id),
  });
  for (const name of ['trades', 'images']) {
    for (const child of await ask(store(name).index('journalId').getAll(loser.id))) {
      await ask(store(name).put({ ...child, journalId: winner.id, updatedAt: Math.max(now(), child.updatedAt + 1) }));
      await note(name, child.id, child);
    }
  }
  await ask(store('journals').delete(loser.id));
  await note('journals', loser.id, loser);
  if (merged !== winner) await note('journals', winner.id, winner);
  return merged;
}
