# The platform behind the cards

Contracts of the sections and the data. Which file does what is in [MAP.md](MAP.md), the entrance and the look in [PROJECT.md](PROJECT.md), signing in and syncing in [ACCOUNTS.md](ACCOUNTS.md).

## Sections (`js/sections/`)

`journal.js`, `backtest.js`, `calendar.js`, `expenses.js` and `refinement.js` each export:

```
createSection({ body, go, detail, origin, goBack }) -> { update?(detail), destroy() }
```

`body` is an empty element below the shared header, inside the scrolling page. `detail` is the rest of the address: `#journal/2026-12-10` gives `'2026-12-10'`, otherwise `''`. `go(section, detail)` navigates, and `go('dashboard')` returns. `origin()` is the address the page was opened from or null, and `goBack()` returns there. `update(detail)` is called when only the detail changes; it may return a promise, and the shell then restores the scroll place. `destroy()` removes listeners, subscriptions and object URLs. A section puts its own `<h1>` in the body and loads its own `css/<section>.css` through `useStyles` in `js/app/ui.js`, which it awaits only if it must measure. It must work when opened directly, without the dashboard; the files it takes are then asked for ahead by the lists at the top of `js/app/screens.js`, and `tests/ui.test.cjs` fails when a list is out of date.

A section that reads records uses `createReader` in `js/app/ui.js`, which shows Loading, errors and a retry, and answers changes during a reading with one more. A part of a page uses `readLatest`. `openDialog` also returns `ask()`, which closes as the cross does; `confirmLoss()` is the question before typing is lost.

A section may name what it shows with `callThis(words)` from `js/app/router.js`, for the browser tab. It shows an error through `sayable(error)` from `js/app/ui.js`, never its raw message.

Class names start with the section: `journal-…`, `calendar-…`, `expenses-…`. Shared pieces come from `js/app/ui.js` and `css/ui.css`.

## A day in the Journal (`js/sections/journal/`)

One open sheet to write on through the day, with images pasted among the lines (`page.js`). Under it the result: the P&L by hand, or trades that add up to it. Everything else is folded away under "More", and opens by itself where something is filled in. Nothing else is asked. An image taken off the page can be put back, by undo or under Removed images, and is deleted only when the day is left after this browser has known it unused for 30 days.

The wall of all days can be searched (`search.js`): by words, dates, tags, sessions and instruments, in everything written on a day and its trades except image captions. What was asked is kept in `history.state.search`, not in the address or the store. While searching, the head speaks only of the days shown. Behind an open day the wall reads nothing until it is shown again. It draws 60 cards first and the rest in slices. "Today" opens today's page and makes nothing until Create journal is pressed.

## Backtesting

`#backtest`, reached from the corner of the Journal, is the Journal's pages on other records. `js/sections/journal/books.js` describes both books (`JOURNAL`, `BACKTEST`: records, words, what stands in the address), and every page in `js/sections/journal/` is given one as `book`. A backtest needs no day: `date` may be null. It goes by a number, counted in the order they were made and never stored, and its address holds its id. Its card shows the first image and the first words of its page.

`export.js` makes files of them in the browser: a PDF with the images in place (`js/files/pdf.js`), or a zip of one text file and the images (`js/files/zip.js`), since not every AI looks at the pictures inside a PDF.

Backtests are in stores of their own (`backtests`, `backtestTrades`, `backtestImages`; the list is `BOOKS` in `js/data/schema.js`), with the same fields as below. `store.js` offers them as `backtestBook.journals`, `.trades`, `.images` and `.subscribe`. The plain `journals`, `trades` and `images` are the Journal alone, so the Calendar and every total can never see a backtest. Only the list of tag names is shared.

## Trading performance (`js/sections/expenses/`)

A part of the Expenses page: the equity curve (`curve.js`) and the R figures (`performance.js`), all from `performance()` in `results.js`, for one chosen period. It keeps only the starting balance, in `settings`. Deposits and withdrawals of a trading account are not recorded anywhere, so equity is the starting balance and the realized P&L alone; the payments on the page are never mixed in. Expenses shows its totals and history first, then this part; the history can be searched by description, category and notes, together with the filters.

## Calendar

A week counts all its seven days, also those of the neighbouring month; the month counts only its own. Choosing a week sets the Selected period, which lists its journals when it is seven days or shorter.

## Data (`js/data/`)

Records are kept in an account and, for the pages to read and write, in IndexedDB in the browser ([ACCOUNTS.md](ACCOUNTS.md) says how the two are kept the same). All of it goes through `js/data/store.js`; no section touches IndexedDB. All calls are async and validate what they are given, rejecting with `DataError` (`.code`, `.field`, a readable `.message`).

```
journals.list()                    -> all, newest date first, as summaries (below)
journals.list({ trades: true })    -> the same, each with its `trades`, all read at one moment
journals.get(id), journals.byDate(date)   -> journal or null
journals.create({ date })          -> journal; rejects with code 'duplicate' and .id if the date is taken
journals.update(id, patch, { seen }?)  -> merges into what is stored now; patch.premarket etc. merge by key. seen holds, for a page, text or list
                                      in the patch, the value it was written on; if that has changed since, the changes of both are kept, line by line
journals.remove(id)                -> with its trades and images, in one transaction
trades.list(journalId), trades.create(journalId, fields), trades.update(id, patch, { seen }?), trades.remove(id)
images.list({ journalId, tradeId? })      -> tradeId null means the journal's own; left out means all
images.add({ journalId, tradeId, kind, file }), images.update(id, { kind, caption }), images.reorder(ids), images.remove(id)
images.newId(), images.keep(image), images.removeUnused(journalId, ids, before)     // for the page; add takes an optional id
tags.list(), tags.add(name), tags.remove(name)
transactions.list(), .create(fields), .update(id, patch), .remove(id)     // create takes an optional id: the same id twice is one record
settings.get() -> { startingBalanceCents | null }, settings.update(patch)
subscribe(listener) -> unsubscribe  // after any change, in this tab or another: { store, id, journalId? }
```

Records (`null` means not recorded, never zero):

- journal: `id, date 'YYYY-MM-DD', pnlCents (entered by hand) | null, page | null, sessions [], instruments [], notes, tags [], premarket { bias, bullish, bearish, draw, delivery, levels }, actual { happened, playedOut, targets, differences }, hypothetical, missed, violations, createdAt, updatedAt`
  - `page` is what the day shows and is written on: null until first written on, then a list of `{ text }` and `{ image: id }` in order, never HTML. `notes`, `premarket` and `actual` belong to the form that was there before. Nothing writes them any more and they are never deleted; `js/data/earlier.js` lays them out as a page while `page` is null.
- trade: `id, journalId, order, instrument, direction ('long'|'short'|''), entry, stop, target, exit, size (decimal strings as typed), pnlCents | null, r (decimal string), session, setup, trigger, confluences, management, quality, mistakes, notes, tags [], hypothetical, createdAt, updatedAt`
- image: `id, journalId, tradeId | null, kind ('premarket'|'scenario'|'entry'|'management'|'exit'|'post-trade', or 'page' for one pasted on the day's page), caption, order, blob, type, width, height`
- transaction: `id, type ('expense'|'income'), description, amountCents > 0, date, category, notes, createdAt, updatedAt`

Rules, in `js/data/results.js` as pure functions, the only place they are worked out:

- `dayResult(journal, trades)` -> `{ pnlCents, status, tradeCount, wins, losses, breakeven, unrecorded, source }`. A figure typed for the day counts (`source: 'manual'`) until every trade has a P&L; then their sum does (`'trades'`). Without one, the trades recorded so far are added up; without either it is null. A sum of exactly zero while some trades have no P&L is null, not break-even.
- `status`: `'win'` above zero, `'loss'` below, `'neutral'` at exactly zero, `'unrecorded'` when null.
- A summary from `journals.list()` is the journal with `result: dayResult(...)` added.
- `summarise(summaries, from?, to?)` -> `{ pnlCents (null if nothing is recorded), tradeCount, wins, losses, breakeven, winRate (of trades, 0 to 1, null without any won or lost), winningDays, losingDays, neutralDays, unrecordedDays, unrecordedTrades }`.
- `totals(transactions)` -> `{ spentCents, earnedCents, netCents }`.
- Hypothetical, missed and violation notes never affect a figure.
- `realizedR(trade)` -> `{ r }` or `{ why: 'unfinished' | 'riskless' | 'contradictory' }`. No P&L is unfinished. A break-even is always 0R. Otherwise the R written down, or else the one its prices give, as long as its sign agrees with the P&L.
- `doubtR(trade)` -> null or `{ why: 'different' | 'contradictory', written, worked, r }`: what to point out at the trade about its R.
- `breakdown(days, by, { from, to })` groups trades with a P&L by tag, session, instrument or weekday, regardless of capitals. A trade with several tags counts under each.
- P&L is meant after commissions.
- `trades.reorder(ids)` puts trades in order, as `images.reorder(ids)` does.
- `performance()` also gives `fall` `{ cents, from, to }` and `made` `{ priced, pnlCents, averageCents, byHand: { days, cents } }`; `made.pnlCents` and `byHand.cents` add up to the net P&L.
- `performance(days, { from, to, startCents })` -> the curve and figures of a period; `to` is today. Points also carry `equityCents`; `missing`, `missingBefore` and `laterDays` say what is left out. A day counts once, with its `dayResult`, so days with a single typed P&L are in the curve; R comes from trades alone. `rewardToRisk` is the average R of the wins over that of the losses.

`js/data/money.js`: `parseMoney(text)` -> integer cents, null when empty, throws `DataError` otherwise, never through floating point; `formatMoney(cents, { sign })`; `editMoney(cents)` for an input. `js/data/dates.js`: `today()`, `isDate(text)`, `addMonths('YYYY-MM', n)`, `monthGrid('YYYY-MM')` -> weeks of 7 `{ date, inMonth }` from Sunday, `formatDate(date, style)` ('short' is "Dec 10"), `onNewDay(tell)` -> what stops it. Dates are local calendar days as text and never pass through UTC.

Two versions of one record, from two tabs or two devices, are put together in `js/data/merge.js` alone.

What is typed and cannot be stored is kept by `js/data/drafts.js` in the tab, never in the records.

`js/data/copy.js` saves everything in one zip (`aevum.json`, `journal.txt`, `images/`) and puts back only what is missing. Raise its `VERSION` only when an older AEVUM would read the file wrongly.
