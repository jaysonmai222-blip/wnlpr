# AEVUM

A personal trading journal. The entrance is an ink tree with falling crimson leaves, the name and an ENTER button. ENTER descends through the painting to the dashboard, which has four cards: Journal, Calendar, Expenses and Refinement. The pages behind the cards are not built yet, and nothing is stored.

How it is put together, the design system and what is left to do: [docs/PROJECT.md](docs/PROJECT.md).

## Run it

```
python3 -m http.server
```

Then open http://localhost:8000. It has to be served; opening `index.html` straight from disk shows the name and button without the artwork. There is nothing to install or build.

## Test it

```
node tests/entrance.test.cjs
```

This needs [Playwright](https://playwright.dev) and its Chromium installed; the site itself does not. Add words to run only the tests whose names contain them all, as in `node tests/entrance.test.cjs keyboard`.

## Licence of the font

Kaisei Tokumin is under the SIL Open Font License; its licence is in `fonts/`.
