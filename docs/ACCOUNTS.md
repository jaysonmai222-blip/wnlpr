# Accounts

Contracts between the parts that sign people in. How the records themselves are kept is in [PLATFORM.md](PLATFORM.md).

- `js/config.js`: `SUPABASE { url, key }`, both public. An empty `url` turns accounts off: no popup, no gate, everything stays in the browser. The older tests run that way.
- `js/data/whose.js`: `account` (`{ id, email }` or null, a live binding), `isVisitor()` (accounts are on and nobody is signed in), `onAccount(listener)` (someone signed in; signing out loads the page again).
- `js/account/door.js`: `openDoor({ view })` shows the popup and resolves to true once someone is signed in, or false if it was closed. `view` is `'choose'` (the default: "Sign in to save your data"), `'create'` or `'signin'`. A second call while it is open gets the same promise. `accountLink()` returns the quiet link in the headers: "Sign in" for a visitor, "Account" otherwise.
- `js/account/gate.js`: `startGate()` listens once, on the document, and opens the popup when a visitor touches something in a section that would change anything. What is only looking around is marked `data-browse`; a dialog that a section lays over the page needs `data-gated` on its body.
- `js/account/session.js`: signing up, in and out. `js/account/sync.js`: keeps the browser and the account the same. `js/account/server.js`: every request. `js/data/merge.js`: puts two versions of one record together.
- `js/account/standing.js`: what the headers say when the account is out of reach: at once for a dead session, a full account or a deleted one, after 5 minutes for unsent changes, after 1 for something refused.
- `signIn`, `signUp`, `setPassword` and `followLink` resolve to `{ brought }`, or to `{ other, settle }` while somebody else's records are in this browser; nothing changes until `settle('back' | 'remove' | 'keep')`.
- `deleteAccount(tell)` can be called again after a break; until it ends or `keepAccount()` is called, nothing is synced.
- `supabase/limits.sql` holds the limits of an account and its deletion; until it has been run, the site says deleting is not available yet.
- `js/data/arrival.js`: `arrival()` is null once all of an account's records have come into this browser. Until then no page may show an empty state or a total as a fact.
- `js/data/check.js`: a row that cannot be read stays at the account and is passed over here.
- `vercel.json` sends the security headers. Its policy names the inline scripts of `index.html` by their hash and the address in `js/config.js`; whoever changes either changes it too, and `tests/platform.test.cjs` fails until then.

Which SQL to run, in which order, is in [supabase/README.md](../supabase/README.md).

What really protects the records is in `supabase/schema.sql`: each account can reach only its own rows and images. The gate is a courtesy; the store also refuses to write for a visitor (`DataError` code `signed-out`).

Turning **Confirm email** off in Supabase is what lets a new account go straight in. With it on, a link is mailed first, and opening it goes in the same way. The built-in mail service of Supabase only reaches members of the Supabase team; for anyone else to reset a password, the project needs its own SMTP service.

Where the same record is changed on two devices, each field takes the side that changed it. If both did, texts keep both and anything else takes the later change; a figure that gives way is written into the notes, or onto the day's page. A line or image taken off a page stays off unless the other device changed it.

To test: `tests/supabase.sh`, then `node tests/run.cjs accounts`. `node tests/gate.test.cjs` and `node tests/status.test.cjs` need only a browser.

Images of an open day are fetched first, the rest after them. `getStatus().coming` counts those on the way, `left` only unsent changes. While someone writes, changes are sent about every ten seconds, and at once when the page is hidden.

## The sign-in library

`js/vendor/supabase-auth.js` is `AuthClient` of [@supabase/auth-js](https://www.npmjs.com/package/@supabase/auth-js) 2.121.0 in one file, used by `js/account/server.js` alone. To bring in another version, in an empty folder outside the repository:

```
npm init -y && npm install @supabase/auth-js@<version> esbuild@0.28.2
echo "export { AuthClient } from '@supabase/auth-js';" > in.js
npx esbuild in.js --bundle --minify --format=esm --target=es2020 --legal-comments=none --outfile=out.js
```

Put `out.js` in its place under the three lines of comment that name the version and the licence, and run `tests/accounts.test.cjs`.
