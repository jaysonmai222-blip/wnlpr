# Tests

They need [Playwright](https://playwright.dev) with its Chromium. Nothing here reaches the live site or its database.

```
node tests/run.cjs                     all of them, several at a time
node tests/run.cjs journal trades      these files
node tests/run.cjs --changed           what belongs to the changes since main
node tests/journal.test.cjs two tabs   one file, and only the tests with these words in their name
PICTURES=/some/folder node tests/status.test.cjs     leaves pictures there (accounts, copy, platform, status, trades)
```

`accounts` needs a Supabase of its own in Docker: `bash tests/supabase.sh` first, `bash tests/supabase.sh down` after. Without it, it is skipped and says so; in CI that is a failure.

| File | What it covers |
| --- | --- |
| `platform` | The whole way through with nothing replaced, the privacy page, the link preview, icons and lost addresses, what Safari 15.4 can read, the security policy |
| `entrance` | The tree, ENTER, the descent, signing up from there |
| `navigation` | From the dashboard to a section and back, addresses, Back and Forward |
| `ui` | Dialogs, notices, images in full, printing, titles, what is fetched ahead |
| `data` | The records and the rules: results, merging, money, days, limits |
| `journal` | The wall and the page of a day, images, undo, two tabs |
| `autosave` | When writing is stored, and drafts |
| `trades` | Trades, tags, lists and screenshots |
| `search` | Finding days, in both books |
| `backtest` | The backtests, and that nothing else knows of them; the export |
| `calendar` | The Calendar |
| `expenses` | The Expenses and the Refinement page |
| `performance` | Trading performance on the Expenses page |
| `copy` | A copy of everything, and putting it back |
| `gate` | What a visitor may touch |
| `status` | What the headers say when the account is out of reach |
| `accounts` | Signing in, two devices, security and limits, against a real Supabase |

`helpers/web.cjs` is the site, the browser and the running; `helpers/days.cjs` is days in a book and the page of a day. Each test gets browsers of its own, in which it is noon on December 15, 2026 (not in `accounts`), and the headers of `vercel.json`. An error in the console that a test did not announce with `expect()` fails it.

A new file needs a line in the table at the top of `run.cjs`; until it has one it always runs. Wait for the thing itself, not for a time: `eventually`, `becomes`.
