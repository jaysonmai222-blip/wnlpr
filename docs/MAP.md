# Where everything is

To change something, find it here, open that file and run that test. `node tools/check-structure.cjs` fails when this map names something that is gone.

| Folder | Holds |
| --- | --- |
| `js/entrance/` | The painted tree, the leaves, the way down |
| `js/app/` | What all pages share: screens, addresses, header, dashboard, dialogs and buttons |
| `js/sections/` | One file for each page; `js/sections/journal/` and `js/sections/expenses/` hold their parts |
| `js/data/` | The records, the rules and the figures. Uses nothing of the pages or the account |
| `js/account/` | Signing in, syncing, deleting an account |
| `js/files/` | Making zip and PDF files, and saving them |
| `css/` | One file for each part, named after it. `styles.css` has the entrance and the colours |

`js/main.js` starts everything; `js/config.js` says where the accounts are.

## To change something

Tests are `tests/<name>.test.cjs`.

| What | Open | Test |
| --- | --- | --- |
| The writing page: typing, pasting, images | `js/sections/journal/page.js`, `css/page.css`; its lines in `js/sections/journal/lines.js` | journal |
| Undo and redo | `js/sections/journal/history.js` | journal |
| The rest of a day: result, More, moving, deleting | `js/sections/journal/day.js`, `css/journal.css` | journal |
| Saving by itself | `js/sections/journal/autosave.js` | autosave |
| The wall of all days | `js/sections/journal/library.js`; a new day `js/sections/journal/create.js` | journal |
| Search | `js/sections/journal/search.js` | search |
| Trades | `js/sections/journal/trades.js`, `css/trades.css` | trades |
| Screenshots, tags, sessions and instruments | `js/sections/journal/gallery.js`, `js/sections/journal/tags.js`, `js/sections/journal/listfield.js` | trades |
| Backtesting, and what sets it apart from the Journal | `js/sections/journal/books.js` | backtest |
| Export of backtests | `js/sections/journal/export.js`, `js/files/pdf.js` | backtest |
| Calendar | `js/sections/calendar.js`, `css/calendar.css` | calendar |
| Expenses | `js/sections/expenses.js`, `css/expenses.css` | expenses |
| Equity curve | `js/sections/expenses/curve.js`, `css/performance.css` | performance |
| R figures, period, starting balance | `js/sections/expenses/performance.js` | performance |
| How results and R are worked out | `js/data/results.js` | data, performance |
| Refinement | `js/sections/refinement.js`, `css/refinement.css` | expenses |
| Syncing between devices | `js/account/sync.js`; requests `js/account/server.js` | accounts |
| Two versions of one record made into one | `js/data/merge.js` | data, accounts |
| "Nothing is being saved" in the header | `js/account/standing.js` | status |
| The sign-in window and the account's own | `js/account/door.js`, `css/account.css`; what it does `js/account/session.js` | accounts |
| What a visitor may touch | `js/account/gate.js` | gate |
| Records from before there was an account | `js/account/adopt.js` | accounts |
| Deleting an account | `js/account/session.js`, `supabase/limits.sql` | accounts |
| Copy and restore | `js/data/copy.js`; its panel `js/account/copy.js` | copy |
| Notices, dialogs, buttons, fields | `js/app/ui.js`, `css/ui.css` | ui |
| Printing | `css/print.css` | ui |
| Entrance: tree, leaves, wind | `js/entrance/art/tree.js`, `js/entrance/art/leaf.js`, `js/entrance/motion.js`, `styles.css` | entrance |
| Going down to the dashboard | `js/entrance/descent.js`, `css/descent.css` | entrance |
| Dashboard and its cards | `js/app/dashboard.js`, `css/dashboard.css` | entrance |
| From a card into its page, Back | `js/app/screens.js`, `js/app/zoom.js` | navigation |
| Header of the pages | `js/app/shell.js`, `css/shell.css` | navigation |
| Colours and type | `styles.css`; results, lines and sheets at the top of `css/ui.css` | entrance, journal |
| What a record may hold, and how long it may be | `js/data/schema.js` | data |
| The database in the browser | `js/data/database.js`; a new step in `MIGRATIONS` of `js/data/schema.js` | data |
| Limits of an account | `supabase/limits.sql`, see `supabase/README.md` | accounts |
| Link preview, icons, manifest, lost addresses | `index.html`, `preview.jpg`, `manifest.webmanifest`, `robots.txt`, `404.html` | platform |
| Privacy page | `privacy.html`, `css/privacy.css` | accounts |
| Releases: what is live and what is waiting | `docs/STATUS.md`; headers `vercel.json`, what stays off the site `.vercelignore` | platform |

A new page needs a file in `js/sections/`, its name in `TITLES` of `js/app/router.js`, in the lists of `js/app/screens.js` and in the script of `index.html`, whose hash is in `vercel.json`. `tests/navigation.test.cjs` and `tests/platform.test.cjs` say what was forgotten.

## Before you write a helper, look here

Each of these is in one place only.

| For | Use |
| --- | --- |
| Reading and writing records | `js/data/store.js`, never IndexedDB itself |
| Money | `js/data/money.js`: `parseMoney()`, `formatMoney()`, `shortMoney()`, `editMoney()` |
| Dates | `js/data/dates.js`: `today()`, `isDate()`, `formatDate()`, `addDays()`, `addMonths()`, `monthGrid()`, `onNewDay()` |
| Results | `js/data/results.js`: `dayResult()`, `summarise()`, `totals()`, `realizedR()`, `performance()`, `breakdown()` |
| Words for a day and its result | `js/sections/journal/wording.js`: `count()`, `dateParts()`, `isPlausible()`, `fold()` for searching |
| Elements and fields | `js/app/ui.js`: `el()`, `button()`, `field()`, `input()`, `textarea()`, `select()` |
| Dialogs and notices | `js/app/ui.js`: `openDialog()`, `confirm()`, `openPicture()`, `notify()` |
| Loading, empty and failed | `js/app/ui.js`: `loading()`, `emptyState()`, `errorState()`, `sayable()` |
| The brushed arrow and the name | `js/app/marks.js`: `drawing()`, `brandLetters()` |
| Addresses and the title of the tab | `js/app/router.js`: `addressOf()`, `parseAddress()`, `callThis()` |
| Typed but not storable | `js/data/drafts.js`: `draftsOf()` |
| An error that people may read | `js/data/errors.js` |
| Who is signed in | `js/data/whose.js`: `isVisitor()`, `onAccount()` |
| Whether everything has come yet | `js/data/arrival.js`: `arrival()`, `arrivalWords()` |
| Days from the old form as a page | `js/data/earlier.js`: `pageOf()` |
| Checking a picture, or records from outside | `js/data/pictures.js`, `js/data/check.js` |
| Zip and PDF | `js/files/zip.js`: `createZip()`, `openZip()`; `js/files/pdf.js`: `createPdf()`; saving a file: `js/files/download.js`: `download()`, `sizeOf()` |
