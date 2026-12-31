// The equity curve: one line of ink over the days, read off with a pointer, a finger or the arrow keys.

import { dayNumber, addDays, formatDate } from '../../data/dates.js';
import { formatMoney, shortMoney } from '../../data/money.js';
import { el } from '../../ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const EDGE = { top: 14, right: 10, bottom: 30 };
const LETTER = 9; // px, a wide one of the amounts
const DATE_ROOM = 96; // px for one date under the line

function svg(name, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

const tone = (cents) => (cents > 0 ? 'gain' : cents < 0 ? 'loss' : '');
const said = (cents) => formatMoney(cents, { sign: true });

/** Round amounts, three to six of them, from below the lowest to above the highest. */
function amounts(low, high) {
  const rough = Math.max(high - low, 100) / 4;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * ten).find((size) => size >= rough);
  const list = [];
  for (let n = Math.floor(low / step); n <= Math.ceil(high / step); n += 1) list.push(n * step);
  if (list.length === 1) list.push(step); // nothing but break-even
  return list;
}

/** createCurve() -> { node, set(points), destroy() }. points as performance() gives them, at least one. */
export function createCurve() {
  let points = [];
  let spots = []; // where each of them is, in px
  let height = 0;
  let width = 0;
  let at = null; // the one being read

  const plot = svg('svg', { class: 'performance-plot', 'aria-hidden': 'true' });
  const thread = svg('line', { class: 'performance-thread' });
  const dot = svg('circle', { class: 'performance-dot', r: 4.5 });
  const reading = svg('g', {}, thread, dot);
  const total = el('strong', { class: 'performance-tip-total' });
  const date = el('span', {});
  const day = el('span', {});
  const tip = el('div', { class: 'performance-tip', 'aria-hidden': 'true', hidden: true }, date, total, day);
  // A slider that sets nothing: how a screen reader is told that the arrows lead along the days.
  const node = el('div', {
    class: 'performance-curve', tabIndex: 0, role: 'slider', 'aria-label': 'Equity curve, day by day', 'data-browse': true,
    onpointermove: point, onpointerdown: point, onkeydown,
    onpointerleave: ({ pointerType }) => { if (pointerType === 'mouse') read(null); }, // a finger leaves it to be read
    onfocus: () => { if (at === null && node.matches(':focus-visible')) read(points.length - 1); },
    onblur: () => read(null),
  }, plot, tip);

  function say() {
    const { date: when, totalCents, pnlCents } = points[at ?? points.length - 1];
    node.setAttribute('aria-valuemin', 1);
    node.setAttribute('aria-valuemax', points.length);
    node.setAttribute('aria-valuenow', (at ?? points.length - 1) + 1);
    node.setAttribute('aria-valuetext', `${formatDate(when)}: cumulative ${said(totalCents)}, that day ${said(pnlCents)}`);
  }

  function read(index) {
    at = index;
    reading.setAttribute('visibility', index === null ? 'hidden' : 'visible');
    tip.hidden = index === null;
    if (!points.length) return;
    say();
    if (index === null) return;
    const { date: when, totalCents, pnlCents } = points[index];
    const [x, y] = spots[index];
    for (const [name, value] of Object.entries({ x1: x, x2: x, y1: EDGE.top, y2: height - EDGE.bottom })) thread.setAttribute(name, value);
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    date.textContent = formatDate(when);
    total.textContent = said(totalCents);
    total.dataset.tone = tone(totalCents);
    day.textContent = `${said(pnlCents)} that day`;
    // Beside the thread, on whichever side there is room, and never past the edges.
    const { offsetWidth: wide, offsetHeight: tall } = tip;
    const left = x + 14 + wide <= width ? x + 14 : x - 14 - wide;
    tip.style.left = `${Math.max(0, Math.min(left, width - wide))}px`;
    tip.style.top = `${Math.max(0, Math.min(y - tall - 10, height - EDGE.bottom - tall))}px`;
  }

  function point({ clientX }) {
    if (!spots.length) return;
    const x = clientX - node.getBoundingClientRect().left;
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
    const first = dayNumber(points[0].date) - 1; // it starts from nothing, the day before
    const last = dayNumber(points.at(-1).date);
    const totals = points.map(({ totalCents }) => totalCents);
    const lines = amounts(Math.min(0, ...minmax(totals)), Math.max(0, ...minmax(totals)));
    const [low, high] = [lines[0], lines.at(-1)];
    const names = lines.map((cents) => (cents ? shortMoney(cents) : '$0'));
    const start = 14 + LETTER * Math.max(...names.map((name) => name.length));
    const [right, bottom] = [width - EDGE.right, height - EDGE.bottom];
    const x = (number) => start + ((number - first) / (last - first)) * (right - start);
    const y = (cents) => bottom - ((cents - low) / (high - low)) * (bottom - EDGE.top);
    const round = (number) => Math.round(number * 100) / 100;
    spots = points.map((each) => [round(x(dayNumber(each.date))), round(y(each.totalCents))]);

    const path = `M${round(x(first))} ${round(y(0))}${spots.map((spot) => `L${spot.join(' ')}`).join('')}`;
    const count = Math.max(1, Math.min(last - first, Math.floor((right - start) / DATE_ROOM), 6));
    const numbers = [...new Set(Array.from({ length: count + 1 }, (_, i) => Math.round(first + ((last - first) * i) / count)))];
    const years = points[0].date.slice(0, 4) !== points.at(-1).date.slice(0, 4);
    const dates = numbers.map((number, i) => {
      const text = svg('text', {
        class: 'performance-label', x: round(x(number)), y: height - 6,
        'text-anchor': i === 0 ? 'start' : i === numbers.length - 1 ? 'end' : 'middle',
      });
      const full = formatDate(addDays('1970-01-01', number));
      text.textContent = years ? `${full.slice(0, 3)} ${full.slice(-4)}` : full.slice(0, -6);
      return text;
    }).filter((text, i, all) => text.textContent !== all[i - 1]?.textContent);
    plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    plot.replaceChildren(
      ...lines.flatMap((cents, i) => {
        const label = svg('text', { class: 'performance-label', x: start - 12, y: round(y(cents)), dy: '.34em', 'text-anchor': 'end' });
        label.textContent = names[i];
        return [svg('line', { class: `performance-line${cents ? '' : ' is-zero'}`, x1: start, x2: right, y1: round(y(cents)), y2: round(y(cents)) }), label];
      }),
      ...dates,
      svg('path', { class: 'performance-wash', d: `${path}V${round(y(0))}H${round(x(first))}Z` }),
      svg('path', { class: 'performance-ink', d: path }),
      svg('circle', { class: 'performance-end', cx: spots.at(-1)[0], cy: spots.at(-1)[1], r: 3.5 }),
      reading,
    );
    read(at === null ? null : Math.min(at, points.length - 1));
  }

  // Spreading a long list into Math.max would overflow the stack.
  const minmax = (list) => list.reduce(([low, high], one) => [Math.min(low, one), Math.max(high, one)], [Infinity, -Infinity]);

  const watch = new ResizeObserver(() => {
    if (node.clientWidth === width && node.clientHeight === height) return;
    [width, height] = [node.clientWidth, node.clientHeight];
    draw();
  });
  watch.observe(node);

  return {
    node,
    set(next) {
      const day = at === null ? null : points[at].date;
      points = next;
      const same = next.findIndex((each) => each.date === day);
      at = same < 0 ? null : same; // still on the day being read, if it is there
      draw();
      say();
    },
    destroy: () => watch.disconnect(),
  };
}
