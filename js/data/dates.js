// Calendar days as text, 'YYYY-MM-DD', and months as 'YYYY-MM'. The arithmetic is done on the
// numbers themselves: a Date would bring a time zone with it, and with that the day before.

import { DataError } from './errors.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHIFT = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]; // Sakamoto's month table

const text = (y, m, d) => [String(y).padStart(4, '0'), String(m).padStart(2, '0'),
  ...(d ? [String(d).padStart(2, '0')] : [])].join('-');
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y, m) => (m === 2 ? 28 + isLeap(y) : 30 + ((m + (m > 7)) % 2));

function weekday(y, m, d) {
  const year = m < 3 ? y - 1 : y;
  return (year + Math.floor(year / 4) - Math.floor(year / 100) + Math.floor(year / 400)
    + SHIFT[m - 1] + d) % 7;
}

// The visitor's own day, by their own clock.
export function today(now = new Date()) {
  return text(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function isMonth(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value)) return false;
  const [y, m] = value.split('-').map(Number);
  return y >= 1 && m >= 1 && m <= 12;
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (!isMonth(value.slice(0, 7))) return false;
  const [y, m, d] = value.split('-').map(Number);
  return d >= 1 && d <= daysIn(y, m);
}

function monthOf(value) {
  if (!isMonth(value)) throw new DataError('invalid', 'That is not a month.', { field: 'month' });
  return value.split('-').map(Number);
}

export function addMonths(month, n) {
  const [y, m] = monthOf(month);
  const count = y * 12 + m - 1 + n;
  return text(Math.floor(count / 12), (count % 12) + 1);
}

// Only the weeks the month touches: four to six of them.
export function monthGrid(month) {
  const [y, m] = monthOf(month);
  const lead = weekday(y, m, 1);
  const length = daysIn(y, m);
  const before = addMonths(month, -1).split('-').map(Number);
  const after = addMonths(month, 1).split('-').map(Number);
  const weeks = [];
  for (let day = 1 - lead; day <= length; day += 7) {
    weeks.push(Array.from({ length: 7 }, (_, i) => {
      const d = day + i;
      if (d < 1) return { date: text(...before, daysIn(...before) + d), inMonth: false };
      if (d > length) return { date: text(...after, d - length), inMonth: false };
      return { date: text(y, m, d), inMonth: true };
    }));
  }
  return weeks;
}

// A day as a whole number, one more for each day later: for distances between days. In UTC every
// day is equally long, so nothing is lost on the way there and back.
export function dayNumber(date) {
  if (!isDate(date)) throw new DataError('invalid', 'That is not a day in the calendar.', { field: 'date' });
  const [y, m, d] = date.split('-').map(Number);
  return new Date(0).setUTCFullYear(y, m - 1, d) / 864e5;
}

export const addDays = (date, n) => new Date((dayNumber(date) + n) * 864e5).toISOString().slice(0, 10);

// 'month' also takes a full date. Anything that is not a date gives an empty string.
export function formatDate(date, style = 'medium') {
  if (style === 'month') {
    const month = isDate(date) ? date.slice(0, 7) : date;
    if (!isMonth(month)) return '';
    const [y, m] = month.split('-').map(Number);
    return `${MONTHS[m - 1]} ${y}`;
  }
  if (!isDate(date)) return '';
  const [y, m, d] = date.split('-').map(Number);
  const day = WEEKDAYS[weekday(y, m, d)];
  if (style === 'weekday') return day.slice(0, 3);
  if (style === 'long') return `${day}, ${MONTHS[m - 1]} ${d}, ${y}`;
  const short = `${MONTHS[m - 1].slice(0, 3)} ${d}`;
  return style === 'short' ? short : `${short}, ${y}`;
}

/** Calls back when the day has changed, also after the machine has slept. Gives what stops it. */
export function onNewDay(tell) {
  let now = today();
  let timer = 0;
  function watch() {
    clearTimeout(timer);
    const date = new Date();
    timer = setTimeout(watch, new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1) - date + 50);
    if (now === today()) return;
    now = today();
    tell(now);
  }
  // Timers sleep with the machine, so a page coming back into view looks for itself.
  const seen = () => !document.hidden && watch();
  document.addEventListener('visibilitychange', seen);
  watch();
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', seen);
  };
}
