// The curve: one line of ink over the days, read off with a pointer, a finger or the arrow keys. It is the
// equity where a starting balance is known, and the P&L added up from $0 where none is.

import { dayNumber, addDays, formatDate } from '../../data/dates.js';
import { formatMoney, shortMoney } from '../../data/money.js';
import { el } from '../../app/ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const EDGE = { top: 14, right: 10, bottom: 30 };
const LETTER = 9; // px, a wide one of the amounts
const DATE_ROOM = 96; // px for one date under the line
const MOST_DATES = 6; // steps between them
const PAPER = [680, 260]; // px, across an upright page

function svg(name, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

const tone = (cents) => (cents > 0 ? 'gain' : cents < 0 ? 'loss' : '');
const said = (cents) => formatMoney(cents, { sign: true });

/** Amounts of a balance, as short as they can be while each is still exact: $10k and $10.5k, but $10,050. */
function balances(lines) {
  const step = lines[1] - lines[0];
  const most = Math.max(...lines.map(Math.abs));
  const [size, letter] = [[1e11, 'b'], [1e8, 'm'], [1e5, 'k']].find(([unit]) => step >= unit / 10 && most >= unit) ?? [];
  return lines.map((cents) => {
    if (size && cents) return `${cents < 0 ? '−' : ''}$${Math.round((Math.abs(cents) / size) * 10) / 10}${letter}`;
    return step % 100 ? formatMoney(cents) : formatMoney(cents).slice(0, -3);
  });
}

/** Round amounts, three to six of them, from below the lowest to above the highest. */
function amounts(low, high) {
  const rough = Math.max(high - low, 100, Math.abs(high) / 100) / 4; // a balance that hardly moves looks that way
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * ten).find((size) => size >= rough);
  const list = [];
  for (let n = Math.floor(low / step); n <= Math.ceil(high / step); n += 1) list.push(n * step);
  if (list.length === 1) list.push(list[0] + step); // nothing but break-even
  return list;
}

/**
 * createCurve() -> { node, set(points, openingCents, { from, to }), destroy() }, the first two as performance()
 * gives them, with at least one point. openingCents null: no balance is known, so it is the P&L of the period, from
 * $0. from and to are the days the line spans, whether or not they have a result; without from it begins at the first.
 */
export function createCurve() {
  let points = [];
  let opening = null;
  let span = {};
  let spots = []; // where each of them is, in px
  let height = 0;
  let width = 0;
  let at = null; // the one being read

  const plot = svg('svg', { class: 'performance-plot', 'aria-hidden': 'true' });
  const thread = svg('line', { class: 'performance-thread' });
  const dot = svg('circle', { class: 'performance-dot', r: 4.5 });
  const reading = svg('g', {}, thread, dot);
  const total = el('strong', { class: 'performance-tip-total' });
  const kind = el('span', {});
  const date = el('span', {});
  const day = el('span', {});
  const tip = el('div', { class: 'performance-tip', 'aria-hidden': 'true', hidden: true }, date, kind, total, day);
  // A slider that sets nothing: how a screen reader is told that the arrows lead along the days.
  const field = el('div', {
    class: 'performance-curve', tabIndex: 0, role: 'slider', 'data-browse': true,
    onpointermove: point, onpointerdown: point, onkeydown,
    onpointerleave: ({ pointerType }) => { if (pointerType === 'mouse') read(null); }, // a finger leaves it to be read
    onfocus: () => { if (at === null && field.matches(':focus-visible')) read(points.length - 1); },
    onblur: () => read(null),
  }, plot, tip);
  const title = el('h3', { class: 'performance-title' });
  const origin = el('p', { class: 'performance-origin' });
  const node = el('div', { class: 'performance-course' }, el('div', { class: 'performance-caption' }, title, origin), field);

  const name = () => (opening === null ? 'Cumulative P&L' : 'Equity from trading');
  const level = ({ totalCents, equityCents }) => (opening === null ? totalCents : equityCents);
  const worth = (cents) => (opening === null ? said(cents) : formatMoney(cents));

  function say() {
    const now = points[at ?? points.length - 1];
    field.setAttribute('aria-label', `${name()}, day by day`);
    field.setAttribute('aria-valuemin', 1);
    field.setAttribute('aria-valuemax', points.length);
    field.setAttribute('aria-valuenow', (at ?? points.length - 1) + 1);
    field.setAttribute('aria-valuetext', `${formatDate(now.date)}: ${name()} ${worth(level(now))}, that day ${said(now.pnlCents)}`);
  }

  function read(index) {
    at = index;
    reading.setAttribute('visibility', index === null ? 'hidden' : 'visible');
    tip.hidden = index === null;
    if (!points.length) return;
    say();
    if (index === null) return;
    const { date: when, pnlCents } = points[index];
    const [x, y] = spots[index];
    for (const [name, value] of Object.entries({ x1: x, x2: x, y1: EDGE.top, y2: height - EDGE.bottom })) thread.setAttribute(name, value);
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    date.textContent = formatDate(when);
    kind.textContent = name();
    total.textContent = worth(level(points[index]));
    total.dataset.tone = opening === null ? tone(points[index].totalCents) : '';
    day.textContent = `${said(pnlCents)} that day`;
    // Beside the thread, on whichever side there is room, and never past the edges.
    const { offsetWidth: wide, offsetHeight: tall } = tip;
    const left = x + 14 + wide <= width ? x + 14 : x - 14 - wide;
    tip.style.left = `${Math.max(0, Math.min(left, width - wide))}px`;
    tip.style.top = `${Math.max(0, Math.min(y - tall - 10, height - EDGE.bottom - tall))}px`;
  }

  function point({ clientX }) {
    if (!spots.length) return;
    const x = clientX - field.getBoundingClientRect().left;
    let nearest = 0;
    for (let i = 1; i < spots.length; i += 1) if (Math.abs(spots[i][0] - x) < Math.abs(spots[nearest][0] - x)) nearest = i;
    if (nearest !== at) read(nearest);
  }

  function onkeydown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const last = points.length - 1;
    const now = at ?? last;
    const next = {
      ArrowLeft: now - 1, ArrowDown: now - 1, ArrowRight: now + 1, ArrowUp: now + 1,
      Home: 0, End: last, PageDown: now - 10, PageUp: now + 10,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    read(Math.max(0, Math.min(next, last)));
  }

  function draw() {
    if (!points.length || !width || !height) return;
    const begin = span.from ?? points[0].date;
    const end = span.to ?? points.at(-1).date;
    const first = dayNumber(begin) - 1; // it starts from the opening, the day before
    const last = dayNumber(end);
    const base = opening ?? 0;
    const lines = amounts(...minmax([base, ...points.map(level)]));
    const [low, high] = [lines[0], lines.at(-1)];
    const names = opening === null ? lines.map((cents) => (cents ? shortMoney(cents) : '$0')) : balances(lines);
    const start = 14 + LETTER * Math.max(...names.map((name) => name.length));
    const [right, bottom] = [width - EDGE.right, height - EDGE.bottom];
    const x = (number) => start + ((number - first) / (last - first)) * (right - start);
    const y = (cents) => bottom - ((cents - low) / (high - low)) * (bottom - EDGE.top);
    const round = (number) => Math.round(number * 100) / 100;
    spots = points.map((each) => [round(x(dayNumber(each.date))), round(y(level(each)))]);

    // Level until the day before the first result, and from the last one on.
    const path = `M${round(x(first))} ${round(y(base))}H${round(x(dayNumber(points[0].date) - 1))}${
      spots.map((spot) => `L${spot.join(' ')}`).join('')}H${round(right)}`;
    const count = Math.max(1, Math.min(last - first - 1, Math.floor((right - start) / DATE_ROOM), MOST_DATES));
    const numbers = [...new Set(Array.from({ length: count + 1 }, (_, i) => Math.round(first + 1 + ((last - first - 1) * i) / count)))];
    // Days while they cannot be mistaken; over New Year, months once there is more than one between any two dates.
    const years = last - first > MOST_DATES * 31 && begin.slice(0, 4) !== end.slice(0, 4);
    const dates = numbers.map((number, i) => {
      const text = svg('text', {
        class: 'performance-label', x: round(x(number)), y: height - 6,
        'text-anchor': i === numbers.length - 1 ? 'end' : i === 0 && x(number) - start < DATE_ROOM / 2 ? 'start' : 'middle',
      });
      const full = formatDate(addDays('1970-01-01', number));
      text.textContent = years ? `${full.slice(0, 3)} ${full.slice(-4)}` : full.slice(0, -6);
      return text;
    });
    plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    plot.replaceChildren(
      ...lines.flatMap((cents, i) => {
        const label = svg('text', { class: 'performance-label', x: start - 12, y: round(y(cents)), dy: '.34em', 'text-anchor': 'end' });
        label.textContent = names[i];
        return [svg('line', { class: 'performance-line', x1: start, x2: right, y1: round(y(cents)), y2: round(y(cents)) }), label];
      }),
      svg('line', { class: 'performance-line is-base', x1: start, x2: right, y1: round(y(base)), y2: round(y(base)) }),
      ...dates,
      svg('path', { class: 'performance-wash', d: `${path}V${round(y(base))}H${round(x(first))}Z` }),
      svg('path', { class: 'performance-ink', d: path }),
      svg('circle', { class: 'performance-end', cx: round(right), cy: spots.at(-1)[1], r: 3.5 }),
      reading,
    );
    read(at === null ? null : Math.min(at, points.length - 1));
  }

  // Spreading a long list into Math.max would overflow the stack.
  const minmax = (list) => list.reduce(([low, high], one) => [Math.min(low, one), Math.max(high, one)], [Infinity, -Infinity]);

  // On paper the screen's own drawing would be shrunk, and its words with it.
  let printing = false;
  function onprint({ type }) {
    printing = type === 'beforeprint';
    [width, height] = printing ? PAPER : [field.clientWidth, field.clientHeight];
    draw();
  }
  const PRINTS = ['beforeprint', 'afterprint'];
  for (const type of PRINTS) addEventListener(type, onprint);

  const watch = new ResizeObserver(() => {
    if (printing || (field.clientWidth === width && field.clientHeight === height)) return;
    [width, height] = [field.clientWidth, field.clientHeight];
    draw();
  });
  watch.observe(field);

  return {
    node,
    set(next, openingCents = null, { from = null, to = null } = {}) {
      const day = at === null ? null : points[at].date;
      points = next;
      opening = openingCents;
      span = { from, to };
      title.textContent = name();
      origin.textContent = `starting at ${formatMoney(opening ?? 0).replace(/^\$0\.00$/, '$0')}`;
      const same = next.findIndex((each) => each.date === day);
      at = same < 0 ? null : same; // still on the day being read, if it is there
      draw();
      say();
    },
    destroy() {
      watch.disconnect();
      for (const type of PRINTS) removeEventListener(type, onprint);
    },
  };
}
