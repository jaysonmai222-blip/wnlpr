// Where everything sits. Artwork, motion and page all read the same numbers.
// Units are CSS pixels.

export function computeLayout(w, h) {
  const narrow = w < h * 0.85;
  return {
    w,
    h,
    narrow,
    dpr: Math.min(2, globalThis.devicePixelRatio || 1),
    // One brush length. Size every stroke, and leaf from this, never from raw pixels.
    unit: narrow ? Math.min(h * 0.8, w * 1.7) : Math.min(h, w * 0.7),
    // The trunk rises here and leans in from the right.
    trunkX: w * (narrow ? 0.86 : 0.82),
    // The trunk's foot lies below the screen, so the tree rises from beyond the edge.
    ground: h * 1.2,
    // Top of the low mist.
    mistTop: h * (narrow ? 0.84 : 0.8),
    // Kept free of trunk, heavy limbs and dense foliage: the title and button live here.
    clear: narrow
      ? { x: w * 0.1, y: h * 0.24, w: w * 0.72, h: h * 0.32 }
      : { x: w * 0.26, y: h * 0.22, w: w * 0.48, h: h * 0.42 },
  };
}
