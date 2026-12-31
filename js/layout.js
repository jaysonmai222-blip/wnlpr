// Where everything sits. Artwork, motion and page all read the same numbers.
// Units are CSS pixels.

export function computeLayout(w, h) {
  const narrow = w < h * 0.85;
  return {
    w,
    h,
    narrow,
    dpr: Math.min(2, globalThis.devicePixelRatio || 1),
    // One brush length. Size every stroke, leaf and blade from this, never from raw pixels.
    unit: narrow ? Math.min(h * 0.8, w * 1.7) : Math.min(h, w * 0.7),
    // The trunk leaves the ground here and leans in from the right.
    trunkX: w * (narrow ? 0.86 : 0.82),
    // Ground line; the grass grows up from below it and hides the foot of the trunk.
    ground: h * 0.93,
    // Tallest the grass should reach.
    grassTop: h * (narrow ? 0.84 : 0.8),
    // Kept free of trunk, heavy limbs and dense foliage: the title and button live here.
    clear: narrow
      ? { x: w * 0.08, y: h * 0.24, w: w * 0.76, h: h * 0.32 }
      : { x: w * 0.26, y: h * 0.22, w: w * 0.48, h: h * 0.42 },
  };
}
