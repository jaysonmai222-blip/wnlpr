// Money is whole cents. Text becomes cents by moving digits, never through a fraction.

import { DataError } from './errors.js';

export const MONEY_LIMIT = 1e13; // cents either way: far beyond any account, well within safe integers

const AMOUNT = /^(?:(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{0,2}))?|\.(\d{1,2}))$/;

// Phones and word processors make long dashes of a minus.
export const plainDashes = (text) => text.replace(/[\u2010-\u2015\u2212]/g, '-');

// '1,234.5', '$350', '+350', '-$200', '−200', '—200' and '(200)' are all understood.
export function parseMoney(given) {
  let text = plainDashes(String(given ?? '').trim());
  if (!text) return null;
  const refuse = (message) => {
    throw new DataError('invalid', message, { field: 'amount' });
  };
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim().replace(/^\$\s*/, '');
  } else {
    const [lead] = /^(?:[+-]\s*\$?|\$\s*[+-]?)?\s*/.exec(text);
    negative = lead.includes('-');
    text = text.slice(lead.length);
  }
  const match = AMOUNT.exec(text);
  if (!match) refuse('Enter an amount like 350 or −200.50.');
  const [, whole = '', cents, onlyCents] = match;
  const digits = (whole.replaceAll(',', '') + (cents ?? onlyCents ?? '').padEnd(2, '0')).replace(/^0+/, '');
  if (digits.length > 14 || Number(digits) > MONEY_LIMIT) refuse('That amount is too large.');
  const value = Number(digits);
  return negative && value ? -value : value;
}

function split(cents) {
  const digits = String(Math.abs(cents)).padStart(3, '0');
  return [digits.slice(0, -2), digits.slice(-2)];
}

// `sign` puts a plus before gains. Null gives an empty string.
export function formatMoney(cents, { sign = false } = {}) {
  if (cents == null) return '';
  const [whole, rest] = split(cents);
  const lead = cents < 0 ? '−' : (sign && cents > 0 ? '+' : '');
  const dollars = whole.replace(/\B(?=(\d{3})+$)/g, ',');
  return `${lead}$${dollars}.${rest}`;
}

// For narrow places: +$350, −$1.2k. Never rounds a gain or a loss away to zero.
export function shortMoney(cents) {
  const size = Math.abs(cents);
  if (size < 100) return formatMoney(cents, { sign: true });
  const lead = cents < 0 ? '−$' : '+$';
  let count = Math.round(size / 100);
  let letter = '';
  for (const next of ['k', 'm', 'b']) {
    if (count < 1000) break;
    const smaller = (size / 100) / { k: 1e3, m: 1e6, b: 1e9 }[next];
    count = smaller < 9.95 ? Math.round(smaller * 10) / 10 : Math.round(smaller);
    letter = next;
  }
  return lead + count + letter;
}

// What to put back into an input: plain, with a minus from the keyboard.
export function editMoney(cents) {
  if (cents == null) return '';
  const [whole, rest] = split(cents);
  return `${cents < 0 ? '-' : ''}${whole}${rest === '00' ? '' : `.${rest}`}`;
}
