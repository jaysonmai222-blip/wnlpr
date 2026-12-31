// Days written when the Journal was a form. Their fields are laid out as one page, and stay in
// the store untouched, also after that page has been written on.

const PARTS = [
  ['premarket', 'bias', 'Bias'], ['premarket', 'bullish', 'Bullish scenario'],
  ['premarket', 'bearish', 'Bearish scenario'], ['premarket', 'draw', 'Draw on liquidity'],
  ['premarket', 'delivery', 'Expected price delivery'], ['premarket', 'levels', 'Important levels'],
  ['actual', 'playedOut', 'Did the scenario play out?'], ['actual', 'happened', 'What happened'],
  ['actual', 'targets', 'Liquidity targets reached'],
  ['actual', 'differences', 'Differences between expectation and execution'],
];

const upper = (text) => text[0].toUpperCase() + text.slice(1);

/** The blocks of a day's page. pictures: the journal's own images, in order. */
export function pageOf(journal, pictures) {
  if (journal.page) return journal.page;
  const texts = [journal.notes, ...PARTS.map(([group, key, label]) => {
    const text = journal[group]?.[key];
    if (!text) return '';
    return key === 'bias' || key === 'playedOut' ? `${label.replace('?', '')}: ${upper(text)}` : `${label}\n${text}`;
  })].filter((text) => text?.trim());
  return [
    ...(texts.length ? [{ text: texts.join('\n\n') }] : []),
    ...pictures.map(({ id }) => ({ image: id })),
  ];
}
