// A page still to come: its name, one line and a brushed ring on empty paper.

import { drawing } from '../app/marks.js';
import { el, useStyles } from '../app/ui.js';

// One turn of the brush: heavy where it lands, thin where it leaves, and not quite closed.
const RING = 'M31 13.5C18 21 9.5 34.5 9.2 50 8.8 73.5 27 91.3 50.5 91.2 74 91 91.5 72.5 91.2 49.5'
  + ' 90.9 26.5 73.5 9.5 51 8.8 47.5 8.7 44.3 9 41.2 9.7 44.5 9.6 47.6 9.7 50.8 10.2'
  + ' 72 11.5 88 28 88.2 49.7 88.3 70.5 71.5 87.3 50.7 87.3 30 87.3 14.3 71.5 14.3 51'
  + ' 14.3 36.5 21.3 24.3 32.8 16.6 33.6 15.2 32.7 13.2 31 13.500Z';

export function createSection({ body }) {
  const root = el('div', { class: 'refinement' },
    el('h1', { class: 'refinement-title' }, 'REFINEMENT'),
    el('div', { class: 'refinement-rest' },
      drawing('refinement-ring', 'path', { d: RING }, '0 0 100 100'),
      el('p', { class: 'refinement-text' }, 'This page is being prepared.')));
  root.style.visibility = 'hidden'; // rather than a moment of bare text
  useStyles('refinement').then(() => { root.style.visibility = ''; });
  body.append(root);
  return { destroy() {} };
}
