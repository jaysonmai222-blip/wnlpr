# Where AEVUM stands

The one place for what is live and what is left. Whoever releases or finishes something changes it here.

## Live

Everything up to pull request 12: the entrance, the dashboard, the Journal, Backtesting, the Calendar, Expenses with trading performance, accounts and syncing. Phase 1 came with it: what two tabs or devices write is put together line by line, syncing goes on past what fails, the trading figures are corrected, the site sends security headers, and the tests run on every pull request.

Phase 2 came after it:

- Drafts of what was typed and cannot be stored
- A copy of everything in one file, and putting it back
- Searching the wall
- Limits of an account, and deleting it
- Steadier dialogs and notices, images in full
- Printing
- Faster opening of a section
- The page about privacy
- Files in clear folders with a map, what was written twice joined, and a test run of 3.5 minutes instead of 12

Refinement is a placeholder on purpose; jay has larger plans for it.

## Built, not live: phases 3 and 4

- Trading performance: average per trade, largest fall, results by tag, session, instrument and weekday
- Expenses: history first, and a search
- Trades: clearer R and prices, moved up and down, "After commissions"
- Calendar: totals of each week
- Journal: Today in one press, and a wall that opens faster with very many days
- Syncing: images of the open day first, less traffic while writing
- Lighter entrance, link preview, icons, a page for lost addresses

## Waiting for jay

Soon:

- Run `supabase/limits.sql` on the live project. Without it there are no limits, and the site says that deleting an account is not available yet.
- Read `privacy.html`. It is a draft, and the comment at its top says what is still open.
- Set the minimum password length in Supabase to 10. The site asks for 10 already; the server should too.

Whenever it suits:

- A mail service (SMTP) of its own in Supabase. Until then, mails about an account reach only members of the Supabase team, so nobody else can reset a password.
- Decide how backups are made: the plan in Supabase, or a copy saved by hand now and then.
- The default branch on GitHub is an old one. It should be `main`.
- Two test accounts are still in the live database. jay decides whether they go.

## Left to do

- Accounts with deposits and payouts, for true equity: needs new records, so jay decides first.
- A weekly review to write in: needs new records too. The Calendar shows the week already.
- A chart on the page joined to a trade: with today's records, deleting the trade would delete the chart. Copying it into the trade works.
- Writing records only through `push_records` (SEC-09): a small database step, of little weight.

## Not tested

Only Chromium is, with phone sizes emulated. Not Safari, Firefox or real phones.
