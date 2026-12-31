// The backtests, at #backtest and #backtest/<id>. The Journal's own pages, on records of their own.

import { BACKTEST } from './journal/books.js';
import { createBookSection } from './journal/section.js';

export const createSection = (given) => createBookSection(BACKTEST, given);
