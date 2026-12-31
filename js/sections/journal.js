// The Journal, at #journal and #journal/2026-12-10.

import { JOURNAL } from './journal/books.js';
import { createBookSection } from './journal/section.js';

export const createSection = (given) => createBookSection(JOURNAL, given);
