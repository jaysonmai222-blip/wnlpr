// How a day and its result are put into words, the same on a card and on its page.

import { formatDate, isDate } from '../../data/dates.js';

export const STATUS = { win: 'Win', loss: 'Loss', neutral: 'Neutral', unrecorded: 'Unrecorded' };

export const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** '2026-12-10' -> { weekday: 'Thursday', month: 'December', day: '10', year: '2026' } */
export function dateParts(date) {
  const [weekday, monthDay, year] = formatDate(date, 'long').split(', ');
  const [month, day] = monthDay.split(' ');
  return { weekday, month, day, year };
}

export const withoutPnl = ({ unrecorded }) => (unrecorded ? `${count(unrecorded, 'trade')} without P&L` : '');

/** The same for a stretch of days, from summarise(); also said so in the Calendar. */
export const leftWithoutPnl = ({ unrecordedDays, unrecordedTrades }) => [
  unrecordedDays && `${count(unrecordedDays, 'journal')} without P&L left out`, withoutPnl({ unrecorded: unrecordedTrades }),
].filter(Boolean).join(', ');

/** A year being typed is 0002, then 0020, then 0202: real days, but nobody means them. */
export const isPlausible = (date) => isDate(date) && date >= '1900';

/** For comparing what is searched for: capitals, and the curly signs that phones put in, make no difference.
 *  As long as the text was, nearly always. */
export const fold = (text = '') => text.normalize('NFC').toLowerCase().replace(/[‘’]/g, '\'').replace(/[“”]/g, '"').replace(/[−–]/g, '-');
