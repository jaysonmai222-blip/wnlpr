# Where AEVUM stands

The one place for what is live and what is left. Whoever releases or finishes something changes it here.

## Live

Everything up to pull request 11: the entrance, the dashboard, the Journal, Backtesting, the Calendar, Expenses with trading performance, accounts and syncing. Phase 1 came with it: what two tabs or devices write is put together line by line, syncing goes on past what fails, the trading figures are corrected, the site sends security headers, and the tests run on every pull request.

Refinement is a placeholder on purpose; jay has larger plans for it.

## Built, not live: Phase 2

- Drafts of what was typed and cannot be stored
- A copy of everything in one file, and putting it back
- Searching the wall
- Limits of an account, and deleting it
- Steadier dialogs and notices, images in full
- Printing
- Faster opening of a section
- The page about privacy
- Files in clear folders with a map, what was written twice joined, and a test run of 3.5 minutes instead of 12

## Waiting for jay

Before the release of Phase 2:

- Run `supabase/limits.sql` on the live project. Without it there are no limits, and the site says that deleting an account is not available yet.
- Read `privacy.html`. It is a draft, and the comment at its top says what is still open.
- Set the minimum password length in Supabase to 10. The site asks for 10 already; the server should too.

Whenever it suits:

- A mail service (SMTP) of its own in Supabase. Until then, mails about an account reach only members of the Supabase team, so nobody else can reset a password.
- Decide how backups are made: the plan in Supabase, or a copy saved by hand now and then.
- The default branch on GitHub is an old one. It should be `main`.
- Two test accounts are still in the live database. jay decides whether they go.

## Left to do

- The rest of Phase 3.
- Phase 4.

## Not tested

Only Chromium is, with phone sizes emulated. Not Safari, Firefox or real phones.
