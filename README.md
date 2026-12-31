# AEVUM

A personal trading journal. The entrance is an ink tree with falling crimson leaves, the name and an ENTER button. ENTER descends through the painting to the dashboard, which has four cards: Journal, Calendar, Expenses and Refinement. Each card opens through an animated object: a book, a desk calendar, a vault, an anvil. Journal, Calendar and Expenses are working pages; Refinement is a placeholder. Anyone can look around; writing needs an account, and what is written is kept in it and follows its owner to every device.

How it is put together, the design system and what is left to do: [docs/PROJECT.md](docs/PROJECT.md).

## Run it

On Windows, double-click `start-aevum.bat`. It needs nothing installed. Anywhere else:

```
python3 -m http.server
```

Then open http://localhost:8000. It has to be served; opening `index.html` straight from disk shows the name and button without the artwork. There is nothing to install or build.

## Test it

```
node tests/platform.test.cjs
```

That walks through everything. `entrance`, `navigation`, `data`, `journal`, `trades`, `calendar`, `expenses` and `gate` test the parts. `accounts` needs a Supabase of its own on this computer, which `tests/supabase.sh` starts in Docker.

This needs [Playwright](https://playwright.dev) and its Chromium installed; the site itself does not. Add words to run only the tests whose names contain them all, as in `node tests/entrance.test.cjs keyboard`.

## Licence of the font

Kaisei Tokumin is under the SIL Open Font License; its licence is in `fonts/`. Three.js is under the MIT licence, in `js/vendor/`.
