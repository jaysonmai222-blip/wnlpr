// The way from a card to its page: the camera moves straight into the card, and the page is
// already written on it, small, until it fills the screen. The page brings no paper of its own on
// the way, so no edge of it is seen; the card and the rest fade into the sheet they lie on.

const TIME = 850; // ms
const GRACE = 600; // how far past that it may run, in a tab out of sight for instance
// Drawing near looks slow at first and fast at the end, so most of the way is taken early.
const DRAW_NEAR = 'cubic-bezier(.5, 0, .14, 1)';

const placed = (x, y, scale) => `translate(${x}px, ${y}px) scale(${scale})`;

/**
 * board: the part of the dashboard that moves, with the card in it; ground: the mist behind it;
 * page: what comes, in a box that fills the screen. Resolves `done` to true once the page fills it, or to false if back()
 * was called and the dashboard is as it was. Leaves nothing behind on either.
 */
export function zoomInto({ card, board, ground, page }) {
  const { width: w, height: h, left, top } = page.getBoundingClientRect();
  const from = board.getBoundingClientRect();
  const box = card.getBoundingClientRect();
  // The largest piece of the card with the shape of the screen is what fills it in the end.
  const scale = Math.max(w / box.width, h / box.height);
  const x = box.left + box.width / 2 - w / scale / 2 - left;
  const y = box.top + box.height / 2 - h / scale / 2 - top;
  // Both are moved in even steps of the same time, so the page keeps its place in the card.
  const timing = { duration: TIME, easing: DRAW_NEAR, fill: 'both' };
  const origin = { transformOrigin: '0 0' };
  const move = (node, a, b) => node.animate([{ ...origin, transform: a }, { ...origin, transform: b }], timing);
  const share = (node, frames) => node.animate(frames, timing);
  const offX = from.left - left;
  const offY = from.top - top;
  const words = card.querySelectorAll('.card-heading, .card-text');
  const animations = [
    move(board, placed(0, 0, 1), placed((offX - x) * scale - offX, (offY - y) * scale - offY, scale)),
    move(page, placed(x, y, 1 / scale), placed(0, 0, 1)),
    share(page, [{ opacity: 0 }, { opacity: 0, offset: 0.15 }, { opacity: 1, offset: 0.75 }, { opacity: 1 }]),
    ...[board, ground].map((node) => share(node, [{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0, offset: 0.85 }, { opacity: 0 }])),
    ...[...words].map((node) => share(node, [{ opacity: 1 }, { opacity: 0, offset: 0.25 }, { opacity: 0 }])),
  ];

  page.classList.add('is-arriving');
  let arriving = true;
  const finish = () => { for (const animation of animations) animation.finish(); };
  const late = setTimeout(finish, TIME + GRACE);
  const done = Promise.allSettled(animations.map(({ finished }) => finished)).then(() => {
    clearTimeout(late);
    return arriving;
  });
  return {
    done,
    /** Turns round where it is. */
    back() {
      if (!arriving) return;
      arriving = false;
      for (const animation of animations) animation.reverse();
    },
    finish,
    /** Once the page or the dashboard is out of sight: puts both back as they were. */
    clear() {
      page.classList.remove('is-arriving');
      for (const animation of animations) animation.cancel();
    },
  };
}
