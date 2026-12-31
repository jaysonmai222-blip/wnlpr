// The way from a card to its page. The card is a window in the paper: something rises
// behind it, comes through and does its work, and the eye closes in on the one blank
// surface it ends with, until there is only paper. The object plays its own part; this file
// moves it, the camera and the shadows. Every moment is worked out from the time alone.

const OBJECTS = { journal: 'book', calendar: 'calendar', expenses: 'vault', refinement: 'forge' };

const LOAD_LIMIT = 4000; // how long a press waits for all this before the plain fade
const GRACE = 1500; // how far past its own length it may run before it is cut short
const KEEP = 20000; // made ready but not pressed, an object is given up after this long
const PIXELS = 4.5e6; // the most the canvas may hold, for speed on large screens

// The timetable, in ms. The object starts its own part as it comes through, a little earlier
// if that part is long, so that the whole stays near five seconds.
const RISE = 1000; // up from below the window
const FORWARD = [250, 1600]; // through the paper towards the eye
const GROW = [800, 2100]; // small enough to pass through its window at first, then to its full size
const WHOLE = 4700;
const OVERLAP = 500; // of the camera with the end of the object's part
const APPROACH = 1250;

const TALL = 0.62; // of the screen's height, the object once it is in front
const WIDE = 0.86; // of the screen's width, the widest it gets
const SNUG = 0.88; // of the window's height or width, the object as it passes through
const COVER = 0.93; // of the blank surface, the part that fills the screen in the end

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const note = (what, error) => console.error(`AEVUM: ${what}`, error);

const idle = () => new Promise((resolve) => {
  if (globalThis.requestIdleCallback) requestIdleCallback(resolve, { timeout: 400 });
  else setTimeout(resolve, 30);
});

const loadStudio = () => import('./objects/studio.js');
const loadObject = (id) => import(`./objects/${OBJECTS[id]}.js`);
// Objects draw their lettering on canvases, which do not wait for a font by themselves.
const loadFont = () => document.fonts.load('400 40px "Kaisei Tokumin"', '0123 AZ').catch(() => {});

/** dashboard: the element that holds the cards. The canvas lies over everything but dialogs. */
export function createVoyages({ dashboard }) {
  let ahead = null; // { id, work, hurry(), timer }: the one stage made ready before a press
  let stage = null; // the one in use
  let halt = null; // ends the voyage under way
  let held = null; // the moment seek() is holding on to

  // ---------- Making ready ----------

  /** Fetches the code for every card, one after another. */
  async function preload() {
    try {
      await Promise.all([loadStudio(), loadFont()]);
    } catch {
      return; // noted when it is needed
    }
    for (const id of Object.keys(OBJECTS)) {
      await idle();
      await loadObject(id).catch(() => {});
    }
  }

  function make(id) {
    let hurried;
    const hurry = new Promise((resolve) => { hurried = resolve; });
    const job = { id, hurry: hurried, timer: 0, unwanted: false };
    // One piece of work per turn, so that a card can go on answering the pointer meanwhile.
    job.work = build(id, () => Promise.race([idle(), hurry])).then((made) => {
      if (job.unwanted) made.free();
      return made;
    });
    job.work.catch(() => {}); // noted when it is needed
    return job;
  }

  function giveUp(job) {
    if (!job) return;
    clearTimeout(job.timer);
    job.unwanted = true;
    job.work.then((made) => made.free(), () => {});
    if (ahead === job) ahead = null;
  }

  /** Makes a card's object ready, in case it is pressed. */
  function prepare(id) {
    if (stage || halt || !OBJECTS[id]) return;
    if (ahead?.id !== id) {
      giveUp(ahead);
      ahead = make(id);
    }
    const mine = ahead;
    clearTimeout(mine.timer);
    mine.timer = setTimeout(() => giveUp(mine), KEEP);
  }

  async function build(id, pause) {
    const [kit, module] = await Promise.all([loadStudio(), loadObject(id), loadFont()]);
    const create = Object.entries(module).find(([name, value]) => /^create/.test(name) && typeof value === 'function')?.[1];
    if (!create) throw new Error(`Nothing to show for ${id}.`);
    await pause();
    const small = Math.min(dashboard.clientWidth, dashboard.clientHeight) < 600;
    const studio = kit.createStudio({ shadow: small ? 1024 : 2048 });
    let made;
    try {
      await pause();
      const object = create({ now: new Date() });
      made = createStage({ kit, studio, object, dashboard });
      await pause();
      await made.warm();
      return made;
    } catch (error) {
      if (made) made.free();
      else studio.dispose();
      throw error;
    }
  }

  // ---------- The voyage ----------

  /**
   * Resolves to true once the screen is nothing but paper, with the canvas still covering it:
   * put the page underneath, then call lift(). Resolves to false if it was cut short, and
   * rejects if it could not be shown; then too, lift() clears it away.
   */
  async function play(id, card, { onstart } = {}) {
    let ended = false;
    let timer = 0;
    let frame = 0;
    const away = () => document.hidden && halt?.();
    const size = () => `${dashboard.clientWidth}x${dashboard.clientHeight}`;
    const before = size();
    const turned = () => size() !== before && halt?.();
    try {
      return await new Promise((resolve, reject) => {
        halt = () => resolve(false);
        document.addEventListener('visibilitychange', away);
        addEventListener('resize', turned);
        if (ahead?.id !== id) {
          giveUp(ahead);
          ahead = make(id);
        }
        const job = ahead;
        ahead = null;
        clearTimeout(job.timer);
        job.hurry();
        timer = setTimeout(() => {
          giveUp(job);
          reject(new Error('It took too long to load.'));
        }, LOAD_LIMIT);

        const attempt = (step) => (...given) => {
          if (ended) return;
          try { step(...given); } catch (error) { reject(error); }
        };
        job.work.then((made) => {
          if (ended) return giveUp(job); // cut short while it was loading
          attempt(() => {
            clearTimeout(timer);
            stage = made;
            stage.canvas.addEventListener('webglcontextlost', () => reject(new Error('The drawing context was lost.')));
            stage.open(card);
            stage.pose(0);
            onstart?.();
            let start = null;
            const overdue = () => reject(new Error('It stalled.'));
            const expect = (rest) => {
              clearTimeout(timer);
              timer = setTimeout(overdue, rest + GRACE);
            };
            const step = (now) => {
              // Counted from the first frame shown, so a slow start is not skipped over.
              start ??= now;
              if (held !== null) {
                start = now - held;
                expect(stage.length - held);
              }
              const ms = now - start;
              stage.pose(Math.min(ms, stage.length));
              if (ms >= stage.length && held === null) return resolve(true);
              frame = requestAnimationFrame(attempt(step));
            };
            frame = requestAnimationFrame(attempt(step));
            expect(stage.length);
          })();
        }, reject);
      });
    } finally {
      ended = true;
      removeEventListener('resize', turned);
      document.removeEventListener('visibilitychange', away);
      halt = null;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    }
  }

  /** Takes the canvas away over `fade` ms, puts the dashboard back and frees everything. */
  async function lift(fade = 0) {
    const mine = stage;
    if (!mine) return;
    try {
      if (fade) {
        mine.close(fade);
        await wait(fade);
      }
    } finally {
      stage = null;
      mine.free();
    }
  }

  return {
    preload,
    prepare,
    play,
    lift,
    /** Ends a voyage at once; play() resolves to false. */
    cut: () => halt?.(),
    /** Gives up whatever was made ready. */
    rest: () => giveUp(ahead),
    /** For tests: holds the voyage at one moment, until seek(null) lets it run on from there. */
    seek(ms) {
      held = ms;
      if (stage && ms !== null) stage.pose(Math.min(ms, stage.length));
    },
    get length() { return stage?.length ?? 0; },
  };
}

// ---------- One object, its camera and the dashboard it leaves ----------

function createStage({ kit, studio, object, dashboard }) {
  const { THREE, smooth, mix, clamp, release } = kit;
  const { renderer, scene, camera, key } = studio;
  const canvas = renderer.domElement;
  canvas.className = 'voyage';
  canvas.setAttribute('aria-hidden', 'true');

  const start = clamp(WHOLE - object.duration - (APPROACH - OVERLAP), 900, 1000);
  const turnTo = start + object.duration - OVERLAP; // when the camera sets off
  const length = turnTo + APPROACH * 0.93; // the last breath of the camera shows only blank paper

  const carrier = new THREE.Group(); // moved by the stage; the object only turns within it
  carrier.add(object.group);
  scene.add(carrier);

  const part = new THREE.Box3();
  // Only what can be seen: some parts wait out of sight for their turn.
  function measure(group, box) {
    box.makeEmpty();
    group.traverseVisible((node) => {
      if (!node.isMesh || [node.material].flat().every(({ opacity }) => opacity < 0.05)) return;
      const holder = node.isInstancedMesh ? node : node.geometry;
      holder.computeBoundingBox();
      box.union(part.copy(holder.boundingBox).applyMatrix4(node.matrixWorld));
    });
  }

  // How much room the object takes, at rest and over its whole part.
  const rest = new THREE.Box3();
  const most = new THREE.Box3();
  const last = new THREE.Box3();
  for (let i = 0; i <= 6; i++) {
    object.seek((object.duration * i) / 6);
    object.group.updateWorldMatrix(true, true);
    measure(object.group, last);
    if (i === 0) rest.copy(last);
    most.union(last);
  }

  // Shadows fall on the inside of the card, on the page around it, and on the card's own
  // paper once the object is through and the opening has closed behind it.
  const shadeOf = () => new THREE.ShadowMaterial({ color: '#5c3a1e', opacity: 0 });
  const plane = (geometry) => {
    const mesh = new THREE.Mesh(geometry, shadeOf());
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const inside = plane(new THREE.PlaneGeometry(30, 30));
  let around = null;
  let patch = null;

  // Keeps what has come through the paper; pushed far back, it keeps everything.
  const paper = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  renderer.clippingPlanes = [paper];
  renderer.autoClear = false;
  renderer.shadowMap.autoUpdate = false;

  let view = null; // measured when the voyage opens
  let faded = []; // [element, share of the way from there to gone]
  let shade = null;
  let words = [];
  let card = null;
  let panel = null;

  const from = new THREE.Quaternion();
  const to = new THREE.Quaternion();
  const basis = new THREE.Matrix4();
  const side = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const back = new THREE.Vector3();

  function fit() {
    const w = dashboard.clientWidth;
    const h = dashboard.clientHeight;
    studio.resize(w, h, Math.min(2, devicePixelRatio || 1, Math.sqrt(PIXELS / (w * h))));
    // Far enough forward that no part of it reaches back through the paper as it turns.
    const front = Math.max(0.6, 0.12 - most.min.z);
    const size = last.getSize(side);
    const seen = Math.min(TALL * h, (WIDE * w) / Math.max(size.x, rest.max.x - rest.min.x), (0.9 * h) / (most.max.y - most.min.y));
    // Seen from this near, coming forward makes it larger; at rest it is that much smaller.
    const reach = studio.distanceFor(h, 1);
    const unit = seen / (1 + (front * seen) / reach);
    view = { w, h, unit, front, far: reach / unit, middleX: -(last.min.x + last.max.x) / 2, middleY: -(most.min.y + most.max.y) / 2 };
  }

  /** Draws once out of sight, so that nothing is compiled or handed over on the way. */
  async function warm() {
    fit();
    camera.position.set(0, 0, view.far);
    object.seek(object.duration / 2);
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
    else renderer.compile(scene, camera);
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    renderer.clear();
    object.seek(0);
  }

  function open(chosen) {
    card = chosen;
    panel = card.closest('.panel') ?? card;
    fit();
    const page = dashboard.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const { w, h, unit, far } = view;
    // The line drawn round the card stays outside the window.
    const hole = { x: box.left - page.left + 1, y: box.top - page.top + 1, w: box.width - 2, h: box.height - 2 };
    hole.left = (hole.x - w / 2) / unit;
    hole.right = hole.left + hole.w / unit;
    hole.top = (h / 2 - hole.y) / unit;
    hole.bottom = hole.top - hole.h / unit;
    view.hole = hole;
    const room = rest.getSize(side);
    const small = Math.min(1, (SNUG * (hole.top - hole.bottom)) / room.y, (SNUG * (hole.right - hole.left)) / room.x);
    view.small = small;
    view.offX = (-(rest.min.x + rest.max.x) / 2) * small; // in the middle of the window, whatever its shape
    view.offY = (-(rest.min.y + rest.max.y) / 2) * small;
    view.deep = -(rest.max.z * small + 0.3); // where it starts, wholly behind the paper
    inside.position.z = view.deep + rest.min.z * small - 0.12;
    // Its top edge just below the window's sill, as seen from the eye.
    const nearest = view.deep + rest.max.z * small;
    view.below = (hole.top + hole.bottom) / 2 + view.offY - (hole.bottom - ((rest.max.y * small + 0.03) * far) / (far - nearest));

    const outline = [[hole.left, hole.top], [hole.right, hole.top], [hole.right, hole.bottom], [hole.left, hole.bottom]];
    const trace = (path, points) => {
      points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
      path.closePath();
      return path;
    };
    const sheet = trace(new THREE.Shape(), [[-20, -20], [20, -20], [20, 20], [-20, 20]]);
    sheet.holes.push(trace(new THREE.Path(), outline));
    around = plane(new THREE.ShapeGeometry(sheet));
    patch = plane(new THREE.PlaneGeometry(hole.right - hole.left, hole.top - hole.bottom));
    patch.position.set((hole.left + hole.right) / 2, (hole.top + hole.bottom) / 2, 0);

    shade = document.createElement('span');
    shade.className = 'voyage-shade';
    shade.style.opacity = 0;
    card.querySelector('.card-face')?.append(shade);
    words = [...card.querySelectorAll('.card-heading, .card-text')];
    faded = [...dashboard.querySelectorAll('.dashboard-header, .dashboard-mist, .panel')].filter((el) => el !== panel);
    dashboard.after(canvas);
    // Above the page being made ready, which comes right after the dashboard.
    const shell = document.getElementById('shell');
    if (shell) shell.after(canvas);
  }

  const share = (el, value) => { el.style.opacity = value; };

  function pose(ms) {
    const { w, h, far, front, deep, hole, small } = view;

    // The dashboard: the words go first, then the other cards, then the opening itself.
    const through = smooth(1300, 2100, ms);
    for (const el of words) share(el, 1 - smooth(60, 520, ms));
    share(shade, smooth(0, 700, ms) * (1 - smooth(1200, 1700, ms)));
    for (const el of faded) share(el, 1 - smooth(700, 1900, ms));
    share(panel, 1 - through);

    // The object. Its place is given on the page and carried back or forward along the line
    // of sight, so that it stays in the middle of its window while it comes nearer.
    const z = mix(deep, front, smooth(...FORWARD, ms));
    const middle = smooth(700, start + object.duration * 0.7, ms);
    const x = mix((hole.left + hole.right) / 2 + view.offX, view.middleX, middle);
    const risen = 1 - (1 - clamp(ms / RISE)) ** 3;
    const y = mix((hole.top + hole.bottom) / 2 + view.offY, view.middleY, middle) - view.below * (1 - risen);
    const nearer = (far - z) / far;
    carrier.position.set(x * nearer, y * nearer, z);
    const size = mix(small, 1, smooth(...GROW, ms));
    carrier.scale.setScalar(size);
    object.seek(clamp(ms - start, 0, object.duration));
    key.target.position.copy(carrier.position);
    key.position.set(carrier.position.x - 2.4, carrier.position.y + 3.6, z + 5);

    // The camera: a straight line towards the blank surface, turning to face it on the way.
    const s = smooth(turnTo, turnTo + APPROACH, ms);
    camera.position.set(0, 0, far);
    camera.quaternion.identity();
    if (s > 0) {
      object.group.updateWorldMatrix(true, true);
      const focus = object.focus();
      const near = studio.distanceFor(Math.min(focus.width / (w / h), focus.height) * COVER, 1);
      const off = far - focus.position.z; // measured from the point straight ahead at its depth
      // Even steps of nearness look even; even steps of distance would rush at the end.
      const distance = off * (near / off) ** s;
      const along = (off - distance) / (off - near);
      aim.set(0, 0, focus.position.z).lerp(focus.position, along);
      side.crossVectors(focus.up, focus.normal).normalize();
      back.crossVectors(focus.normal, side).normalize();
      to.setFromRotationMatrix(basis.makeBasis(side, back, focus.normal));
      camera.quaternion.slerpQuaternions(from, to, Math.sin((s * Math.PI) / 2));
      camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion).add(aim);
    }
    object.approach(clamp(s * 1.06));

    // Two pictures on one canvas: what is seen through the window, then what is out of it.
    const out = z + most.min.z * size >= 0;
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.shadowMap.needsUpdate = true;
    // The further it stands off the page, the softer and fainter its shadow.
    const off = clamp(z / front);
    const cast = mix(0.22, 0.1, off);
    key.shadow.radius = mix(4, 13, off);
    inside.material.opacity = 0.24 * smooth(0, 500, ms) * (1 - through);
    if (!out) {
      paper.constant = 1000;
      inside.visible = true;
      around.visible = patch.visible = false;
      renderer.setScissor(hole.x, h - hole.y - hole.h, hole.w, hole.h);
      renderer.setScissorTest(true);
      renderer.render(scene, camera);
      renderer.setScissorTest(false);
      paper.constant = 0;
    } else {
      paper.constant = 1000;
    }
    if (z + most.max.z * size > 0) {
      inside.visible = false;
      around.visible = patch.visible = true;
      around.material.opacity = cast;
      patch.material.opacity = cast * through;
      renderer.render(scene, camera);
    }
  }

  /** The canvas fades; whatever was faded on the dashboard comes back underneath. */
  function close(fade) {
    const timing = { duration: fade, easing: 'ease-in-out', fill: 'forwards' };
    canvas.animate({ opacity: 0 }, timing);
    for (const el of [...words, ...faded, panel]) {
      const { opacity } = el.style;
      el.style.opacity = '';
      el.animate([{ opacity }, {}], { duration: fade, easing: 'ease-in-out' });
    }
    shade?.animate({ opacity: 0 }, timing);
  }

  let freed = false;
  function free() {
    if (freed) return;
    freed = true;
    canvas.remove();
    shade?.remove();
    for (const el of [...words, ...faded, panel]) if (el) el.style.opacity = '';
    try {
      object.dispose();
    } catch (error) {
      note('an object could not be put away.', error);
    }
    for (const mesh of [inside, around, patch]) if (mesh) release(mesh);
    studio.dispose();
    canvas.width = canvas.height = 0; // Safari holds on to canvas memory otherwise
  }

  return { canvas, length, warm, open, pose, close, free };
}
