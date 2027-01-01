// Marks that the dashboard and the pages behind it have in common.

const SVG = 'http://www.w3.org/2000/svg';

// One dry stroke with a flick at its end, thicker where the brush lands.
export const ARROW = 'M0 6.1C9 5 25 5.6 41 6.2 38 4.7 35.6 2.9 33.8.6 37.6 3.3 42 5.5 48 6.6'
  + ' 42.3 7.9 37.9 10.2 34.2 13.4 35.7 10.9 38 8.9 40.7 7.5 25 7.3 9.5 7.7.3 7.5-.2 7.1-.2 6.5 0 6.1Z';

export function drawing(className, shape, attributes, viewBox) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  if (viewBox) svg.setAttribute('viewBox', viewBox);
  const node = document.createElementNS(SVG, shape);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  svg.append(node);
  return svg;
}

/** The name, letter by letter, so they can be spaced by eye. Its element needs the class `brand`. */
export function brandLetters() {
  return [...'AEVUM'].map((letter) => {
    const node = document.createElement('span');
    node.className = 'brand-letter';
    node.append(letter);
    return node;
  });
}
