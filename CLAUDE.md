# Working on AEVUM

Begin with `docs/MAP.md`: it says which file to open for what, which test goes with it, and where each rule and helper lives. Then read only the one document your task needs, and the files it touches:

- `docs/PLATFORM.md`: the sections, the records, the figures.
- `docs/ACCOUNTS.md`: signing in, syncing, the limits, deleting an account.
- `docs/PROJECT.md`: the entrance, the dashboard, colours, type and movement.
- `docs/STATUS.md`: what is live, what is waiting, what is left.

After adding, moving or deleting a file, correct the map and run `node tools/check-structure.cjs`.

## Rules

- **Never push, open a pull request or deploy without jay's explicit approval.** Vercel publishes every branch that is pushed. Work and commit locally. The repository is public: no trading or financial data in it.
- **Manager.** One Manager leads each task: it inspects, splits the work, chooses the smallest effective team (1 to 10), gives each agent its own prompt with files it owns, files it must not touch, the deliverable and the checks, then reviews and integrates everything itself. No two agents edit the same file. Only the Manager commits, and only the Manager starts agents.
- **Look.** Minimal, sleek and calm: rice paper, ink, restrained crimson. Nothing shiny or busy, and nothing like a generic SaaS dashboard.
- **Truth.** The Journal is the only source of trading results; a missing P&L is never zero; hypothetical results never change realized ones; journal results never enter the totals or the ledger of Expenses, whose Trading performance only shows them; backtests never enter the Journal, its totals or the Calendar. The rules live in `js/data/results.js` alone.
- **Database changes** go through a new step at the end of `MIGRATIONS` in `js/data/schema.js`, made by one agent. Never edit an old step.
- **Tests:** `node tests/run.cjs` runs all, `--changed` only what belongs to the changes, and names run those; `tests/README.md` says which file covers what. Say what was run and what was not.
