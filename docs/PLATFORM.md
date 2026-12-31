# The platform behind the cards

Contracts between the parts. How the entrance and dashboard work is in [PROJECT.md](PROJECT.md).

## Objects (`js/objects/`)

Each card has a physical object, drawn with the small Three.js build in `js/vendor/three.js`. Import `THREE` and the helpers from `./studio.js`, never the vendor file. `book.js`, `calendar.js`, `vault.js` and `forge.js` each export one function:

```
createX({ now }) -> {
  group,        // Object3D. One unit is the object's height at rest; centred on the origin; faces +z.
  width,        // its width at rest, in units, everything included
  duration,     // ms of its own performance, 2400 to 3400
  seek(ms),     // poses everything for that moment. A pure function of ms, in any order, 0 to duration and beyond.
  focus(),      // { position, normal, up, width, height } in world space (Vector3s and numbers): the flat
                // rectangle the camera ends on, at the current pose
  approach(p),  // 0 to 1 while the camera closes in; at 1 the focus rectangle is exactly PALETTE.paper, unlit
  dispose(),    // frees everything it made
}
```

The stage, not the object, brings it up out of the card, moves the camera and fades to the page. The object only turns and works its own parts. At ms 0 it is at rest and closed, seen from the front.

No clocks, timers or `Math.random` in an object: the same ms always gives the same picture. No allocation in `seek`. Meshes cast and receive shadows. Under 120,000 triangles and 60 draw calls.

Look at one with `node tests/shoot-object.cjs book /tmp/book.png 0,800,1600,2600`, or serve the folder and open `tests/object.html?object=book`.

## Sections (`js/sections/`)

`journal.js`, `calendar.js`, `expenses.js` and `refinement.js` each export:

```
createSection({ body, go, detail }) -> { update?(detail), destroy() }
```

`body` is an empty element below the shared header, inside the scrolling page. `detail` is the rest of the address: `#journal/2026-12-10` gives `'2026-12-10'`, otherwise `''`. `go(section, detail)` navigates, and `go('dashboard')` returns. `update(detail)` is called when only the detail changes. `destroy()` removes listeners, subscriptions and object URLs. A section puts its own `<h1>` in the body and loads its own `css/<section>.css` through `useStyles` in `js/ui.js`, which it awaits only if it must measure. It must work when opened directly, without the dashboard.

Class names start with the section: `journal-…`, `calendar-…`, `expenses-…`. Shared pieces come from `js/ui.js` and `css/ui.css`.

## A day in the Journal (`js/sections/journal/`)

One open sheet to write on through the day, with images pasted among the lines (`page.js`). Under it the result: the P&L by hand, or trades that add up to it. Everything else is folded away under "More", and opens by itself where something is filled in. Nothing else is asked. An image taken off the page can be put back for a moment, and is deleted from the store only after the day is left.

## Data (`js/data/`)

The Journal is the only source of trading results. Everything is stored in IndexedDB in the visitor's own browser. All of it goes through `js/data/store.js`; no section touches IndexedDB. All calls are async and validate what they are given, rejecting with `DataError` (`.code`, `.field`, a readable `.message`).

```
journals.list()                    -> all, newest date first, as summaries (below)
journals.get(id), journals.byDate(date)   -> journal or null
journals.create({ date })          -> journal; rejects with code 'duplicate' and .id if the date is taken
journals.update(id, patch)         -> merges into what is stored now; patch.premarket etc. merge by key
journals.remove(id)                -> with its trades and images, in one transaction
trades.list(journalId), trades.create(journalId, fields), trades.update(id, patch), trades.remove(id)
images.list({ journalId, tradeId? })      -> tradeId null means the journal's own; left out means all
images.add({ journalId, tradeId, kind, file }), images.update(id, { kind, caption }), images.reorder(ids), images.remove(id)
tags.list(), tags.add(name), tags.remove(name)
transactions.list(), .create(fields), .update(id, patch), .remove(id)     // create takes an optional id: the same id twice is one record
subscribe(listener) -> unsubscribe  // after any change, in this tab or another: { store, id, journalId? }
exportAll() -> Blob, importAll(file)      // a backup of everything, images included
```

Records (`null` means not recorded, never zero):

- journal: `id, date 'YYYY-MM-DD', pnlCents (entered by hand) | null, page | null, sessions [], instruments [], notes, tags [], premarket { bias, bullish, bearish, draw, delivery, levels }, actual { happened, playedOut, targets, differences }, hypothetical, missed, violations, createdAt, updatedAt`
  - `page` is what the day shows and is written on: null until first written on, then a list of `{ text }` and `{ image: id }` in order, never HTML. `notes`, `premarket` and `actual` belong to the form that was there before. Nothing writes them any more and they are never deleted; `js/sections/journal/earlier.js` lays them out as a page while `page` is null.
- trade: `id, journalId, order, instrument, direction ('long'|'short'|''), entry, stop, target, exit, size (decimal strings as typed), pnlCents | null, r (decimal string), session, setup, trigger, confluences, management, quality, mistakes, notes, tags [], hypothetical, createdAt, updatedAt`
- image: `id, journalId, tradeId | null, kind ('premarket'|'scenario'|'entry'|'management'|'exit'|'post-trade', or 'page' for one pasted on the day's page), caption, order, blob, type, width, height`
- transaction: `id, type ('expense'|'income'), description, amountCents > 0, date, category, notes, createdAt, updatedAt`

Rules, in `js/data/results.js` as pure functions, the only place they are worked out:

- `dayResult(journal, trades)` -> `{ pnlCents, status, tradeCount, wins, losses, breakeven, unrecorded, source }`. If any trade has a realized P&L, the day is the sum of the trades (`source: 'trades'`). Otherwise it is the figure entered by hand (`'manual'`), or null (`null`). A sum of exactly zero while some trades have no P&L is null, not break-even.
- `status`: `'win'` above zero, `'loss'` below, `'neutral'` at exactly zero, `'unrecorded'` when null.
- A summary from `journals.list()` is the journal with `result: dayResult(...)` added.
- `summarise(summaries, from?, to?)` -> `{ pnlCents (null if nothing is recorded), tradeCount, wins, losses, breakeven, winRate (of trades, 0 to 1, null without any won or lost), winningDays, losingDays, neutralDays, unrecordedDays }`.
- `totals(transactions)` -> `{ spentCents, earnedCents, netCents }`.
- Hypothetical, missed and violation notes never affect a figure. Journal results never enter the expenses.

`js/data/money.js`: `parseMoney(text)` -> integer cents, null when empty, throws `DataError` otherwise, never through floating point; `formatMoney(cents, { sign })`; `editMoney(cents)` for an input. `js/data/dates.js`: `today()`, `isDate(text)`, `addMonths('YYYY-MM', n)`, `monthGrid('YYYY-MM')` -> weeks of 7 `{ date, inMonth }` from Sunday, `formatDate(date, style)`. Dates are local calendar days as text and never pass through UTC.
