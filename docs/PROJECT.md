# The entrance, the dashboard and the look

Which file does what is in [MAP.md](MAP.md); the sections and the data are in [PLATFORM.md](PLATFORM.md).

## Architecture

A static site: `index.html` with everything in it, `privacy.html` to read, plain CSS and JavaScript modules. No build step or framework. Accounts are kept by Supabase, and the only code on that side is the SQL in `supabase/`. Vercel serves the files as they are, with the headers in `vercel.json`, but not what `.vercelignore` names.

The entrance is `<main class="scene">`: three canvases (`#far`, `#back`, `#front`) with the name and button as ordinary HTML between them. The dashboard is `<section id="dashboard">`, which lies behind the scene and starts hidden.

## Screen flow

`js/app/screens.js` keeps the current screen on `<html data-screen>`. From the entrance to the dashboard it goes one way, once; a reload there starts again.

1. `entrance`: the tree is painted and leaves fall. The descent is prepared once the entrance has settled, and again after a repaint.
2. `descending`: set by ENTER. The dashboard is unhidden as bare paper, the camera runs for 3.6 s, and the dashboard is revealed from 70% of the way.
3. `dashboard`: the scene is hidden, the leaves stop, the canvases are emptied and focus moves to the dashboard.
4. `leaving`: a card was pressed. `js/app/shell.js` prepares the page and `js/app/zoom.js` moves the camera into the card, 850 ms, with the page's writing already on it. Back turns it round.
5. `section`: a page is shown. Its address is in the hash, so it can be reloaded, linked and left with Back. Opening such an address skips the entrance.

- With reduced motion the entrance is a still picture, and the descent and the zoom are 350 ms fades.
- If the descent fails or stalls, the scene fades out and the dashboard appears anyway.
- If the dashboard cannot be built, the visitor stays at the entrance.
- A press before the scripts load is remembered in `data-pressed` on the button.

## Interfaces

- `createMotion({ back, front, layout, tree, sprites, reduced })` returns `{ start, stop }`.
- `createScreens({ scene, landing })` returns `{ repainted }`, to be called after each painting. `landing` is `{ painted, art(), hold(), close() }`, described in `js/app/screens.js`.
- `createDescent({ scene, layout, sprites })` returns `{ prepare, play, stop, seek, dispose, duration }`. `prepare()` paints the sheets a little at a time and returns a promise; `play({ onReveal })` paints whatever is left, runs the descent and returns a promise; `seek(ms)` shows a single moment.
- The painters the descent uses (`paintFoot`, `paintSpray` and those in `passing.js`) are generators, so the page gets its turn between strokes. `finish(steps)` runs one to its end at once.
- `createDashboard(root, { onpress })` returns `{ reveal }`; its cards are the list `SECTIONS`. `reveal({ instant })` returns a promise and is safe to call twice.

## Design system

- **Colours**, `--paper`, `--ink` and `--crimson-deep` in `styles.css`; those of sheets, lines and results at the top of `css/ui.css`. On the dashboard, crimson is only for the arrow of a chosen card.
- **Paper**: `--paper-image`, made of inline SVG tiles and gradients. Both screens use it in the same box, so one fades into the other without a seam.
- **Type**: Kaisei Tokumin 400, served from `fonts/`, with Mincho and Georgia as fallbacks. The file holds Latin letters only. The letters of the name are spaced pair by pair. Sizes on the dashboard are in `rem`, so they follow the visitor's text size.
- **Movement**: `--settle` is the shared easing.
- **Hover**: ENTER takes a crimson brush stroke. A card's paper lifts, its edge is drawn in ink and an arrow is brushed in; the words stay still. Without a pointer the arrow always shows.
- **Dashboard background**: set `--backdrop-colour` and `--backdrop-image` at the top of `css/dashboard.css`. Nothing else needs to change, though a different background will show through as the scene fades.

## Conventions

- Size artwork from `layout.unit`, never from raw pixels. In CSS use `var(--vh)`, not `vh`.
- The clear area for the name is in both `js/entrance/layout.js` and the defaults in `styles.css`; keep them the same.
- Artwork is decoration: if it fails, log it as `AEVUM: ...` and leave the page usable.
- Every movement needs a reduced-motion answer.
- Paint once, then only move. Free a canvas by setting its size to 0.
- Comments say why, in plain English.
