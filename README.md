# AEVUM

A personal trading journal. The entrance is an ink tree with falling crimson leaves, the name and an ENTER button. ENTER descends through the painting to the dashboard, which has four cards: Journal, Calendar, Expenses and Refinement.

Not built yet: the pages behind the four cards. Nothing is stored, and a reload returns to the entrance.

## Run it

```
python3 -m http.server
```

Then open http://localhost:8000. It has to be served; opening `index.html` straight from disk will show the name and button without the artwork. There is nothing to install or build.

## Files

| File | What it does |
| --- | --- |
| `index.html` | The page: name, button and three canvases, with the dashboard behind them |
| `styles.css` | Paper, type, button and arrival |
| `css/descent.css`, `css/dashboard.css` | Styles of the descent and of the dashboard |
| `js/main.js` | Measures the screen, has the art painted, starts and stops the motion, drifts the layers with the mouse |
| `js/screens.js` | Leads from the entrance to the dashboard |
| `js/descent.js` | The descent through the painting |
| `js/dashboard.js` | The dashboard and its four cards |
| `js/layout.js` | Where everything sits; the art and the page share these numbers |
| `js/art/tree.js` | Paints the tree |
| `js/art/leaf.js` | Draws the leaves |
| `js/motion.js` | The wind and the leaves it carries |
| `fonts/` | Kaisei Tokumin, with its licence (SIL Open Font License) |
| `tests/` | A browser test of the way in; `.vercelignore` keeps it off the site |
| `vercel.json` | Tells Vercel to serve the files as they are |

## How the screens connect

`js/screens.js` keeps the current screen on `<html data-screen>`: `entrance`, then `descending`, then `dashboard`. It runs once and one way.

- The descent is painted ahead of time, when the entrance has settled, and again after a resize.
- The dashboard waits hidden behind the scene and is revealed as the descent slows.
- On arrival the scene is hidden, its leaves stop and its canvases are freed.
- If the descent fails or stalls, the scene fades out and the dashboard appears anyway.

People who ask their device for less motion see a still picture, and a short fade instead of the descent.

## Test it

```
node tests/entrance.test.cjs
```

This needs [Playwright](https://playwright.dev) and its Chromium installed; the site itself does not. Add words to run only the tests whose names contain them, as in `node tests/entrance.test.cjs keyboard`.
