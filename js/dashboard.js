// The main screen: the name at the top left and four panels on the same sheet of paper.
// It is built out of sight; reveal() brings it in once the descent has arrived.

import { accountLink } from './account/door.js';
import { ARROW, brandLetters, drawing } from './marks.js';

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
const FIRST_CARD = 350;
const CARD_GAP = 110;
const MIST_TIME = 1400;

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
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

function createBrand() {
  const brand = el('h1', 'brand', ...brandLetters());
  brand.setAttribute('aria-label', 'AEVUM');
  return brand;
}

/**
 * onpress(id, card) is called when a card is pressed; onnear(id) when one is likely to be,
 * so that what lies behind it can be made ready.
 */
export function createDashboard(root, { onpress, onnear } = {}) {
  const mist = el('div', 'dashboard-mist');
  mist.setAttribute('aria-hidden', 'true');
  const header = el('header', 'dashboard-header', createBrand(), ...[accountLink()].filter(Boolean));
  // Each card arrives inside a panel, so arriving and hovering never share a transform.
  const panels = SECTIONS.map((section) => el('div', 'panel', createCard(section)));
  const cards = el('div', 'panels', ...panels);
  // Only this scrolls on the smallest screens; the paper stays where it is.
  const sheet = el('div', 'dashboard-sheet', header, cards);
  root.replaceChildren(mist, sheet);

  // iPhones show the pressed state only when something listens for touches.
  cards.addEventListener('touchstart', () => {}, { passive: true });

  const cardOf = (event) => event.target.closest?.('.card');
  cards.addEventListener('click', (event) => {
    const card = cardOf(event);
    if (card) onpress?.(card.dataset.section, card);
  });
  for (const card of cards.querySelectorAll('.card')) {
    card.addEventListener('pointerenter', () => onnear?.(card.dataset.section));
    card.addEventListener('focus', (event) => {
      // Tabbing along the cards, not being handed the focus on the way back.
      if (root.contains(event.relatedTarget)) onnear?.(card.dataset.section);
    });
  }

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

  return { reveal, card: (id) => cards.querySelector(`[data-section="${id}"]`) };
}
