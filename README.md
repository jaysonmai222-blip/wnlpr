# AEVUM

A personal trading journal. The entrance is an ink tree with falling crimson leaves, the name and an ENTER button. ENTER descends through the painting to the dashboard, which has four cards: Journal, Calendar, Expenses and Refinement. A card that is pressed is zoomed into, and its page is there. Journal, Calendar and Expenses are working pages; Refinement is a placeholder. Anyone can look around; writing needs an account, and what is written is kept in it and follows its owner to every device.

- Where everything is: [docs/MAP.md](docs/MAP.md)
- What is live, and what is waiting: [docs/STATUS.md](docs/STATUS.md)

## Run it

On Windows, double-click `start-aevum.bat`. It needs nothing installed. Anywhere else:

```
python3 -m http.server
```

Then open http://localhost:8000. It has to be served; opening `index.html` straight from disk shows the name and button without the artwork. There is nothing to install or build.

## Test it

```
node tests/run.cjs
```

That runs every test, several at a time. What each file covers, and how to run one of them or only what changed: [tests/README.md](tests/README.md).

This needs [Playwright](https://playwright.dev) and its Chromium installed; the site itself does not. Add words to run only the tests whose names contain them all, as in `node tests/entrance.test.cjs keyboard`.

After adding, moving or deleting a file, `node tools/check-structure.cjs` says whether the files still hang together and the map is right. It needs nothing installed.

## Licence of the font

Kaisei Tokumin is under the SIL Open Font License; its licence is in `fonts/`.
