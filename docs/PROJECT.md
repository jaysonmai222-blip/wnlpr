# Project notes

What to know before changing AEVUM. How to run and test it is in the [README](../README.md).

## Architecture

A static site: one HTML page, plain CSS and JavaScript modules. No build step, framework or server code of its own; accounts are kept by Supabase. Three.js draws the card objects; it is kept in the repository as one minified file, about 150 kB on the wire, and fetched only after the dashboard is quiet. Vercel serves the files as they are; `.vercelignore` keeps `tests/` and `docs/` off the site.

The entrance is `<main class="scene">`: three canvases (`#far`, `#back`, `#front`) with the name and button as ordinary HTML between them. The dashboard is `<section id="dashboard">`, which lies behind the scene and starts hidden.

## Screen flow

`js/screens.js` keeps the current screen on `<html data-screen>`. From the entrance to the dashboard it goes one way, once; a reload there starts again.

1. `entrance`: the tree is painted and leaves fall. The descent is prepared once the entrance has settled, and again after a repaint.
2. `descending`: set by ENTER. The dashboard is unhidden as bare paper, the camera runs for 3.6 s, and the dashboard is revealed from 70% of the way.
3. `dashboard`: the scene is hidden, the leaves stop, the canvases are emptied and focus moves to the dashboard.

4. `leaving`: a card was pressed. `js/voyage.js` plays its object and `js/shell.js` prepares the page underneath.
5. `section`: a page is shown. Its address is in the hash, so it can be reloaded, linked and left with Back. Opening such an address skips the entrance.

- With reduced motion, or without WebGL, a card gives a 350 ms fade.
- With reduced motion there is a still picture and a 350 ms fade instead of the descent.
- If the descent fails or stalls, the scene fades out and the dashboard appears anyway.
- If the dashboard cannot be built, the visitor stays at the entrance.
- A press before the scripts load is remembered in `data-pressed` on the button.

## Modules

| Module | Does | Used by |
| --- | --- | --- |
| `js/main.js` | Measures, has the art painted, drifts the layers with the mouse | `index.html` |
| `js/layout.js` | `computeLayout(w, h)`: where everything sits | `main.js` |
| `js/motion.js` | The wind and the falling leaves | `main.js` |
| `js/screens.js` | Moves between the screens | `main.js` |
| `js/descent.js` | The camera and the sheets it passes | `screens.js`, loaded with `import()` |
| `js/router.js` | Reads and sets the address | `screens.js`, `shell.js` |
| `js/voyage.js` | From a card, through its object, to its page | `screens.js`, loaded with `import()` |
| `js/shell.js` | Header and frame of every page | `screens.js`, loaded with `import()` |
| `js/marks.js` | The brushed arrow and the letters of the name | dashboard, shell, sections |
| `js/ui.js` | Buttons, fields, dialogs, notices, states | the sections |
| `js/objects/`, `js/sections/`, `js/data/` | See [PLATFORM.md](PLATFORM.md) | |
| `js/vendor/three.js` | Three.js 0.188, only the parts used | `js/objects/studio.js` |
| `js/dashboard.js` | Header and four cards; the list is `SECTIONS` | `screens.js`, loaded with `import()` |
| `js/art/tree.js` | `paintTree`, `paintFoot`, `paintSpray`, `finish` | `main.js`, `descent.js`, `passing.js` |
| `js/art/passing.js` | `paintBranches`, `paintBands`, `scatterLeaves` | `descent.js` |
| `js/art/leaf.js` | `createLeafSprites`, `createLargeLeaf`, `seeded` | `main.js`, `tree.js`, `passing.js` |

### Interfaces

- `createMotion({ back, front, layout, tree, sprites, reduced })` returns `{ start, stop }`.
- `createScreens({ scene, landing })` returns `{ repainted }`, to be called after each painting. `landing` is `{ painted, art(), hold(), close() }`, described in `screens.js`.
- `createDescent({ scene, layout, sprites })` returns `{ prepare, play, stop, seek, dispose, duration }`. `prepare()` paints the sheets a little at a time and returns a promise; `play({ onReveal })` paints whatever is left, runs the descent and returns a promise; `seek(ms)` shows a single moment.
- The painters the descent uses (`paintFoot`, `paintSpray` and those in `passing.js`) are generators, so the page gets its turn between strokes. `finish(steps)` runs one to its end at once.
- `createDashboard(root)` returns `{ reveal }`. `reveal({ instant })` returns a promise and is safe to call twice.

## Design system

- **Colours**, in `styles.css`: `--paper` `#f2ece0`, `--ink` `#16130f`, `--crimson-deep` `#6f1216`. On the dashboard, crimson is only for the arrow of a chosen card.
- **Paper**: `--paper-image`, made of inline SVG tiles and gradients. Both screens use it in the same box, so one fades into the other without a seam.
- **Type**: Kaisei Tokumin 400, served from `fonts/`, with Mincho and Georgia as fallbacks. The file holds Latin letters only. The letters of the name are spaced pair by pair. Sizes on the dashboard are in `rem`, so they follow the visitor's text size.
- **Movement**: `--settle` is the shared easing.
- **Hover**: ENTER takes a crimson brush stroke. A card's paper lifts, its edge is drawn in ink and an arrow is brushed in; the words stay still. Without a pointer the arrow always shows.
- **Dashboard background**: set `--backdrop-colour` and `--backdrop-image` at the top of `css/dashboard.css`. Nothing else needs to change, though a different background will show through as the scene fades.

## Conventions

- Size artwork from `layout.unit`, never from raw pixels. In CSS use `var(--vh)`, not `vh`.
- The clear area for the name is in both `layout.js` and the defaults in `styles.css`; keep them the same.
- Artwork is decoration: if it fails, log it as `AEVUM: ...` and leave the page usable.
- Every movement needs a reduced-motion answer.
- Paint once, then only move. Free a canvas by setting its size to 0.
- Comments say why, in plain English.

## Status

- Built: entrance, descent, dashboard, the four card animations, Journal, Calendar and Expenses.
- Refinement is a placeholder on purpose; jay has larger plans for it.
- Records live in a database in the browser (IndexedDB), which is what the pages read and write. Signed in, that database is the account's and is kept the same as Supabase: [ACCOUNTS.md](ACCOUNTS.md). Visitors can browse and change nothing.

## Known issues

- Tested only in Chromium, with phone sizes emulated. Not tested on Safari, Firefox or real phones.
