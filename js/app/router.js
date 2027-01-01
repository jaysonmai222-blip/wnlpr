// Addresses: #journal, #journal/2026-12-10, #calendar/2026-12, #expenses, #refinement,
// #backtest/<id>.
// Nothing after the page's own address, or nothing known, is the dashboard.

export const TITLES = {
  journal: 'Journal',
  calendar: 'Calendar',
  expenses: 'Expenses',
  refinement: 'Refinement',
  backtest: 'Backtesting',
};

/** Pages that have no card and no place in the header, and the section they are reached from. */
export const WITHIN = { backtest: 'journal' };

let called = { hash: null, words: '' };
let onname = () => {};

/** For a section: what it shows at the address as it is now, for the title of the browser's tab. */
export function callThis(words) {
  called = { hash: location.hash, words };
  onname();
}
export const calledNow = () => (called.hash === location.hash ? called.words : '');
export const onCalled = (listener) => { onname = listener; };

const HOME = { section: 'dashboard', detail: '' };

export function parseAddress(hash) {
  const [, section, rest = ''] = /^#([a-z]+)(?:\/(.*))?$/s.exec(hash) ?? [];
  if (!Object.hasOwn(TITLES, section ?? '')) return HOME;
  try {
    return { section, detail: decodeURIComponent(rest) };
  } catch {
    return { section, detail: '' }; // a broken escape, typed by hand
  }
}

/** What to put in a link. */
export function addressOf({ section, detail = '' }) {
  if (!Object.hasOwn(TITLES, section)) return '';
  return `#${section}${detail ? `/${encodeURIComponent(detail)}` : ''}`;
}

export const same = (a, b) => a?.section === b?.section && a?.detail === b?.detail;

/** onchange() is called whenever the address becomes another, however it came about. */
export function createRouter({ onchange }) {
  let last = parseAddress(location.hash);

  function look() {
    const next = parseAddress(location.hash);
    if (same(next, last)) return;
    last = next;
    onchange();
  }

  const full = (address) => location.pathname + location.search + addressOf(address);

  // Links, typed addresses and the browser's own buttons; some fire one of these, some both.
  addEventListener('popstate', look);
  addEventListener('hashchange', look);

  return {
    address: () => last,
    go(section, detail = '') {
      const next = { section, detail: String(detail ?? '') };
      if (same(next, last)) return;
      history.pushState(null, '', full(next));
      look();
    },
    /** Puts the address right without a new step in the history, and without a move. */
    correct(address) {
      last = address;
      history.replaceState(null, '', full(address));
    },
  };
}
