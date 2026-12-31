// The main screen: the name at the top left and four panels on the same sheet of paper.
// It is built out of sight; reveal() brings it in once the descent has arrived.

export const SECTIONS = [
  {
    id: 'journal',
    title: 'JOURNAL',
    description: 'Trades and daily observations.',
  },
  {
    id: 'calendar',
    title: 'CALENDAR',
    description: 'Trading history and daily activity.',
  },
  {
    id: 'expenses',
    title: 'EXPENSES',
    description: 'Prop firms, fees, subscriptions, and payouts.',
  },
  {
    id: 'refinement',
    title: 'REFINEMENT',
    description: 'Performance analytics, execution, discipline, and improvement.',
  },
];

// Arrival, in ms and CSS px. The last panel settles at 1.4 s.
const SETTLE = 'cubic-bezier(.22, .61, .36, 1)';
const RISE = 14;
const RISE_TIME = 950;
const FIRST_CARD = 120;
const CARD_GAP = 110;
const MIST_TIME = 1400;

const SVG = 'http://www.w3.org/2000/svg';

// One dry stroke with a flick at its end, thicker where the brush lands.
const ARROW = 'M0 6.1C9 5 25 5.6 41 6.2 38 4.7 35.6 2.9 33.8.6 37.6 3.3 42 5.5 48 6.6'
  + ' 42.3 7.9 37.9 10.2 34.2 13.4 35.7 10.9 38 8.9 40.7 7.5 25 7.3 9.5 7.7.3 7.5-.2 7.1-.2 6.5 0 6.1Z';

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

function drawing(className, shape, attributes, viewBox) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  if (viewBox) svg.setAttribute('viewBox', viewBox);
  const node = document.createElementNS(SVG, shape);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  svg.append(node);
  return svg;
}

// The face is a layer of its own: the paper grows and lifts while the words stay still
// and sharp, and the button's edge never moves out from under the pointer.
function createCard({ id, title, description }) {
  const face = el('span', 'card-face', drawing('card-line', 'rect', { pathLength: 1 }));
  const heading = el(
    'span',
    'card-heading',
    el('span', 'card-title', title),
    drawing('card-arrow', 'path', { d: ARROW }, '0 0 48 14'),
  );
  // The space keeps the title and description apart when they are read aloud.
  const card = el('button', 'card', face, heading, ' ', el('span', 'card-text', description));
  card.type = 'button';
  card.dataset.section = id;
  return card;
}

// Letters are separate so they can be spaced by eye, as in the large name.
function createBrand() {
  const letters = [...'AEVUM'].map((letter) => el('span', 'brand-letter', letter));
  const brand = el('h1', 'brand', ...letters);
  brand.setAttribute('aria-label', 'AEVUM');
  return brand;
}

export function createDashboard(root) {
  const mist = el('div', 'dashboard-mist');
  mist.setAttribute('aria-hidden', 'true');
  const header = el('header', 'dashboard-header', createBrand());
  // Each card arrives inside a panel, so arriving and hovering never share a transform.
  const panels = SECTIONS.map((section) => el('div', 'panel', createCard(section)));
  const cards = el('div', 'panels', ...panels);
  // Only this scrolls on the smallest screens; the paper stays where it is.
  const sheet = el('div', 'dashboard-sheet', header, cards);
  root.replaceChildren(mist, sheet);

  // iPhones show the pressed state only when something listens for touches.
  cards.addEventListener('touchstart', () => {}, { passive: true });

  let animations = [];
  let settled = null;

  function enter(node, from, duration, delay) {
    return node.animate([from, {}], { duration, delay, easing: SETTLE, fill: 'backwards' });
  }

  function reveal({ instant = false } = {}) {
    if (!settled) {
      root.classList.add('is-revealed');
      if (!instant) {
        const below = { opacity: 0, transform: `translateY(${RISE}px)` };
        animations = [
          enter(mist, { opacity: 0 }, MIST_TIME, 0),
          enter(header, below, RISE_TIME, 0),
          ...panels.map((panel, i) => enter(panel, below, RISE_TIME, FIRST_CARD + i * CARD_GAP)),
        ];
      }
      // allSettled, because an animation cut short still leaves everything in place.
      settled = Promise.allSettled(animations.map((a) => a.finished)).then(() => {});
    } else if (instant) {
      for (const animation of animations) animation.finish();
    }
    return settled;
  }

  return { reveal };
}
