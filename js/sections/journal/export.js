// Backtests as files to keep, or to hand to an AI: a PDF with the images in their places, or a text
// file with the images beside it, since not every AI looks at the pictures inside a document. Both are
// made in the browser and go nowhere but to the visitor's own downloads.

import { formatDate } from '../../data/dates.js';
import { formatMoney } from '../../data/money.js';
import { dayResult } from '../../data/results.js';
import { createPdf } from '../../files/pdf.js';
import { createZip } from '../../files/zip.js';
import { button, el, openDialog } from '../../ui.js';
import { STATUS, count } from './wording.js';

const SEEN = 100; // pages of a PDF up to which Claude looks at the images in it
const ENDINGS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const TRADE = [['instrument', 'Instrument'], ['direction', 'Direction'], ['r', 'Realized R'], ['session', 'Session'],
  ['size', 'Position size'], ['entry', 'Entry'], ['stop', 'Initial stop loss'], ['target', 'Take profit'], ['exit', 'Exit'],
  ['setup', 'Setup'], ['trigger', 'Entry trigger'], ['confluences', 'Confluences'], ['management', 'Management'],
  ['quality', 'Execution quality'], ['mistakes', 'Mistakes'], ['notes', 'Notes'], ['hypothetical', 'Hypothetical']];

const line = (label, value) => (value?.length ? [`${label}: ${Array.isArray(value) ? value.join(', ') : value}`] : []);

/** One backtest as { title }, { heading }, { text } and { image, caption }, in order. */
async function tell({ trades, images }, journal, number) {
  const [deals, pictures] = await Promise.all([trades.list(journal.id), images.list({ journalId: journal.id, coming: true })]);
  const byId = new Map(pictures.map((image) => [image.id, image]));
  const result = dayResult(journal, deals);
  const shown = (image) => ({ image: image?.blob ?? null, caption: image?.caption ?? '' });
  const section = (heading, text) => (text?.trim() ? [{ heading }, { text }] : []);
  return [
    { title: `Backtest ${number}` },
    { text: [
      ...line('Day tested', journal.date && formatDate(journal.date, 'long')),
      `Result: ${STATUS[result.status]}${result.pnlCents === null ? '' : `, ${formatMoney(result.pnlCents, { sign: true })}`}`,
      ...line('Sessions', journal.sessions), ...line('Instruments', journal.instruments), ...line('Tags', journal.tags),
    ].join('\n') },
    ...(journal.page?.some(({ text, image }) => image || text.trim()) ? [{ heading: 'Analysis' }] : []),
    ...(journal.page ?? []).flatMap(({ text, image }) => {
      if (image) return [shown(byId.get(image))];
      return text.trim() ? [{ text }] : [];
    }),
    ...deals.flatMap((trade, i) => [
      { heading: `Trade ${i + 1}` },
      { text: [`P&L: ${trade.pnlCents === null ? 'Not recorded' : formatMoney(trade.pnlCents, { sign: true })}`,
        ...TRADE.flatMap(([key, label]) => line(label, trade[key])), ...line('Tags', trade.tags)].join('\n') },
      ...pictures.filter(({ tradeId }) => tradeId === trade.id).map(shown),
    ]),
    ...section('Missed opportunities', journal.missed), ...section('Rule violations', journal.violations),
    ...section('Hypothetical outcome', journal.hypothetical),
  ];
}

const AWAY = '[An image that is not on this device yet]';

/** entries: { journal, number }. onstep(n) before each. Both resolve to { blob, away, pages? }. */
export async function toPdf(book, entries, onstep = () => {}) {
  const pdf = createPdf();
  let away = 0;
  for (const [i, { journal, number }] of entries.entries()) {
    onstep(i + 1);
    if (i) pdf.space(28);
    for (const part of await tell(book, journal, number)) {
      if (part.title) {
        pdf.keep(180); // not at the very foot of a page
        await pdf.text(part.title, { size: 18, bold: true });
      } else if (part.heading) {
        pdf.space(10);
        pdf.keep(60);
        await pdf.text(part.heading, { size: 12, bold: true });
      } else if ('text' in part) {
        await pdf.text(part.text);
      } else {
        pdf.space(8);
        if (part.image) await pdf.image(part.image);
        else { away += 1; await pdf.text(AWAY); }
        if (part.caption) await pdf.text(part.caption, { size: 9 });
        pdf.space(8);
      }
    }
  }
  return { blob: pdf.finish(), away, pages: pdf.pages };
}

export async function toZip(book, entries, onstep = () => {}) {
  const words = [];
  const files = [];
  let away = 0;
  for (const [i, { journal, number }] of entries.entries()) {
    onstep(i + 1);
    let picture = 0;
    for (const part of await tell(book, journal, number)) {
      if (part.title) words.push(`${words.length ? '\n\n' : ''}${part.title.toUpperCase()}\n`);
      else if (part.heading) words.push(`\n${part.heading}\n`);
      else if ('text' in part) words.push(`${part.text}\n`);
      else if (part.image) {
        const name = `backtest-${number}-image-${picture += 1}.${ENDINGS[part.image.type] ?? 'png'}`;
        files.push({ name, blob: part.image });
        words.push(`[Image: ${name}${part.caption ? `, ${part.caption}` : ''}]\n`);
      } else {
        away += 1;
        words.push(`${AWAY}\n`);
      }
    }
  }
  const text = { name: 'backtests.txt', blob: new Blob([words.join('')], { type: 'text/plain' }) };
  return { blob: await createZip([text, ...files]), away };
}

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: name, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const sizeOf = ({ size }) => (size < 1e6 ? `${Math.ceil(size / 1e3)} KB` : `${(size / 1e6).toFixed(1)} MB`);

/** only: the id of the one backtest to export; all of them without it. */
export function openExport({ book, only }) {
  const { body } = openDialog({ title: only ? 'Export this backtest' : 'Export backtests' });
  const state = el('p', { class: 'ui-text journal-export-state', role: 'status' });
  const choices = [];
  let busy = false;

  async function run(make, ending) {
    if (busy) return;
    busy = true;
    for (const each of choices) each.setAttribute('aria-disabled', 'true');
    state.textContent = 'Reading your backtests…';
    try {
      const list = await book.journals.list();
      const all = list.map((journal, i) => ({ journal, number: list.length - i }));
      const entries = only ? all.filter(({ journal }) => journal.id === only) : all.reverse(); // oldest first
      const { blob, away, pages } = await make(book, entries, (n) => {
        state.textContent = entries.length > 1 ? `Adding ${n} of ${entries.length}…` : 'Preparing the file…';
      });
      const name = only ? `aevum-backtest-${entries[0].number}.${ending}` : `aevum-backtests.${ending}`;
      save(blob, name);
      state.textContent = [
        `Saved ${name}, ${pages ? `${count(pages, 'page')}, ` : ''}${sizeOf(blob)}.`,
        away && `${count(away, 'image')} had not reached this device yet and ${away === 1 ? 'is' : 'are'} missing.`,
        pages > SEEN && `Claude looks at images only in PDFs of up to ${SEEN} pages, so export single backtests for that.`,
      ].filter(Boolean).join(' ');
    } catch (error) {
      console.error('AEVUM: the export failed.', error);
      state.textContent = 'The file could not be made. Try again.';
    }
    busy = false;
    for (const each of choices) each.removeAttribute('aria-disabled');
  }

  const choice = (label, hint, make, ending) => {
    const press = button(label, () => run(make, ending));
    choices.push(press);
    return el('div', { class: 'journal-export-choice' }, press, el('p', { class: 'ui-hint' }, hint));
  };
  body.append(el('div', { class: 'journal-export' },
    choice('PDF', 'One file, with your images in place. Good for Claude and other AIs that look at the pages.', toPdf, 'pdf'),
    choice('Text and images', 'A zip with one text file and every image. For AIs that skip pictures inside a PDF: unzip it and add the files to the chat.', toZip, 'zip'),
    state));
}
