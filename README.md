# AEVUM

A personal trading journal. So far this is only the entrance screen: an ink tree, falling crimson leaves, white grass, the name and an ENTER button. The button is not connected to anything yet.

## Run it

```
python3 -m http.server
```

Then open http://localhost:8000. It has to be served; opening `index.html` straight from disk will show the name and button without the artwork. There is nothing to install or build.

## Files

| File | What it does |
| --- | --- |
| `index.html` | The page: name, button and two canvases |
| `styles.css` | Paper, type, button and arrival |
| `js/main.js` | Measures the screen, has the art painted, starts and stops the motion |
| `js/layout.js` | Where everything sits; the art and the page share these numbers |
| `js/art/tree.js` | Paints the tree |
| `js/art/leaf.js` | Draws the leaves |
| `js/art/grass.js` | Shapes and draws the grass |
| `js/motion.js` | Falling leaves and wind in the grass |
| `fonts/` | Kaisei Tokumin, with its licence (SIL Open Font License) |
| `vercel.json` | Tells Vercel to serve the files as they are |

People who ask their device for less motion see a still picture.
