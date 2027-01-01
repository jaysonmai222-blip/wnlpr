# The database

Run these by hand in the SQL editor of Supabase. Nothing here runs by itself.

| File | What it is |
| --- | --- |
| `schema.sql` | **Needed.** The records, the images, and who may reach them. For a new project, once; a second time it stops with an error. |
| `limits.sql` | **Needed.** How much an account may keep, and deleting an account. After `schema.sql`; running it again does no harm. |
| `settings.sql` | History. Lets a project from an older `schema.sql` keep backtests and the starting balance. |
| `backtests.sql` | History, and overtaken by `settings.sql`. Not to be run any more: after `settings.sql` it would forbid the starting balance again. |

- **A new project:** `schema.sql`, then `limits.sql`. Then put its address and public key into `js/config.js`, and the address into the policy in `vercel.json`.
- **A project from before:** `settings.sql`, if it cannot keep backtests or the starting balance yet, then `limits.sql`.

What is still to be run on the live project is in [docs/STATUS.md](../docs/STATUS.md). `tests/supabase.sh` makes a database from the same two files in Docker.
