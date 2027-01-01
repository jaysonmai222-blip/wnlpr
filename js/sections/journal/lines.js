// A page as a list of lines: a text for each line, or { image: id }. A place on it is { line, offset },
// by letters; before an image the offset is 0, and after it 1. All plain values, so that taking a
// piece out and putting one in never depends on what a browser makes of a selection.

const isText = (line) => typeof line === 'string';
const lengthOf = (line) => (isText(line) ? line.length : 1);

export const isBefore = (a, b) => a.line < b.line || (a.line === b.line && a.offset < b.offset);
export const startOf = () => ({ line: 0, offset: 0 });
export const endOf = (lines) => ({ line: lines.length - 1, offset: lengthOf(lines.at(-1)) });

export const toLines = (blocks) => blocks.flatMap(({ text, image }) => (image ? [{ image }] : text.split('\n')));

/** As a page is stored. Empty lines alone are nothing. */
export function toBlocks(lines) {
  if (lines.every((line) => isText(line) && !line.trim())) return [];
  const blocks = [];
  for (const line of lines) {
    if (!isText(line)) blocks.push({ image: line.image });
    else if (blocks.at(-1)?.text === undefined) blocks.push({ text: line });
    else blocks.at(-1).text += `\n${line}`;
  }
  return blocks;
}

/** What stands between two places. An image that begins or ends outside leaves an empty line. */
export function slice(lines, from, to) {
  return lines.slice(from.line, to.line + 1).map((line, i) => {
    const start = i === 0 ? from.offset : 0;
    const end = from.line + i === to.line ? to.offset : lengthOf(line);
    if (isText(line)) return line.slice(start, end);
    return start < end ? line : '';
  });
}

// The last line of one piece and the first of the next are one line, if both are words.
function join(a, b) {
  if (!a.length || !b.length || !isText(a.at(-1)) || !isText(b[0])) return [...a, ...b];
  return [...a.slice(0, -1), a.at(-1) + b[0], ...b.slice(1)];
}

/** Where a place on lines is after weave() (js/account/merge.js) made `next` of them. */
export function follow({ line, offset }, lines, { lines: next, from }) {
  const at = from.indexOf(line);
  if (at >= 0) return { line: at, offset };
  // Its line gave way: the place is on the one that is there now, at the end if it was at the end.
  const before = from.reduce((last, was, i) => (was >= 0 && was < line ? i : last), -1);
  const now = Math.max(0, Math.min(before + 1, next.length - 1));
  const most = next.length ? lengthOf(next[now]) : 0;
  return { line: now, offset: offset >= lengthOf(lines[line] ?? '') ? most : Math.min(offset, most) };
}

/** There is always a line to write on, before, between and after the images. */
export function pad(lines, cursor = null) {
  const out = [];
  let at = cursor;
  lines.forEach((line, i) => {
    if (!isText(line) && !isText(out.at(-1))) out.push('');
    if (cursor?.line === i) at = { line: out.length, offset: cursor.offset };
    out.push(line);
  });
  if (!out.length || !isText(out.at(-1))) out.push('');
  if (at && !isText(out[at.line])) at = { line: at.line + 1, offset: 0 }; // after the image, never in it
  return { lines: out, cursor: at };
}

/** put in place of what stands from one place to another. Gives the lines, and the place after it. */
export function replace(lines, from, to, put) {
  let head = slice(lines, startOf(), from);
  // An image on an empty line takes that line, instead of leaving it empty above.
  if (put.length && !isText(put[0]) && head.at(-1) === '') head = head.slice(0, -1);
  const upTo = join(head, put);
  const whole = join(upTo, slice(lines, to, endOf(lines)));
  return pad(whole, upTo.length ? endOf(upTo) : startOf());
}
