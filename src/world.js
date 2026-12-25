// World mode: the same design, built from the inside. You walk (or fly) around a meadow in
// first person and use what you hold where the crosshair points, with the controls everybody
// knows from block-building games. All the building logic is the editor's own: this file only
// moves the player, aims from the centre of the screen and draws the game interface.
import { THREE } from './scene.js';
import { buildScenery, treeBoxes } from './scenery.js';
import { groundAt, WORLD_EDGE } from './terrain.js';
import {
  P, FLOOR, BLOCK_COLORS, SERVO_MODELS, PULLEY_SIZES, PIN_LABEL, BEAM_COLORS, isBeam, isBlock, isServo, solidBox, holeWorld, docBounds,
  findById, partLabel, pinMembers, mountOf, shaftMembers, servoSpec, TOYS,
} from './model.js';
import { carveCell, sceneTree } from './ops.js';
import { createCues } from './cues.js';
import { CHALLENGES } from './challenges.js';
import { createNoise, createGame, result, ICE } from './play.js';

const LS = 'robotbuilder.world.v1';
const BODY = { r: 4.6, h: 27, eye: 24 }; // the player, in mm: about three holes tall
const COLOR_NAME = { '#c9ced6': 'grigio', '#d8342c': 'rosso', '#f2b51c': 'giallo', '#2a6fdb': 'blu', '#3c9a4a': 'verde', '#ee7a1a': 'arancio', '#8a4fd0': 'viola', '#2b2f36': 'nero' };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ------------------------------------------------------------------ things you can hold
const block = (color) => ({ key: 'block:' + color, tool: 'block', color, name: `Blocco ${COLOR_NAME[color] || ''}`.trim(), tip: 'Clic lo posa, tenendo premuto lo allunghi', act: 'posa, tieni premuto per allungare' });
const pin = (type, tip, act) => ({ key: 'pin:' + type, tool: 'pin', pinType: type, name: PIN_LABEL[type], tip, act });
const servo = (m) => ({ key: 'servo:' + m, tool: 'servo', model: m, name: 'Servo ' + m, tip: 'Clic a terra o su un pezzo lo monta, R e T lo girano', act: 'monta' });
const pulley = ([r, t]) => ({ key: 'pulley:' + r, tool: 'pulley', r, name: 'Puleggia ' + t, tip: 'Clic su un foro la monta', act: 'monta su un foro' });
const toy = (k) => ({ key: 'toy:' + k, tool: 'block', toy: k, name: TOYS[k].name, tip: 'Resta libera: nella prova la puoi spingere, alzare o buttare giù', act: 'posa' });
const CATALOG = [
  ['Blocchi', BLOCK_COLORS.map(block)],
  ['Travi e perni', [
    { key: 'beam', tool: 'beam', name: 'Trave', tip: 'Clic dove inizia, clic dove finisce. Resta fissata', act: 'comincia da qui' },
    pin('hinge', 'Clic su un foro: da lì il pezzo può girare', 'rendi girevole questo foro'), pin('weld', 'Clic su un foro: i pezzi restano bloccati', 'blocca questo foro'), pin('servo', 'Clic su un foro: un motore generico', 'metti un motore in questo foro')]],
  ['Motori', [...Object.keys(SERVO_MODELS).map(servo), { key: 'winch', tool: 'winch', name: 'Verricello', tip: 'Clic su un foro, poi facci partire un filo', act: 'monta su un foro' }]],
  ['Fili e pulegge', [
    { key: 'string', tool: 'string', kind: 'string', name: 'Filo', tip: 'Clic sui punti in ordine, F per finire', act: 'comincia da qui' },
    { key: 'elastic', tool: 'string', kind: 'elastic', name: 'Elastico', tip: 'Clic sui punti in ordine, F per finire', act: 'comincia da qui' }, ...PULLEY_SIZES.map(pulley)]],
  ['Da spostare', Object.keys(TOYS).map(toy)],
  ['Mano', [{ key: 'hand', tool: 'select', name: 'Mano', tip: 'Clic prende il pezzo, clic lo lascia. Con Shift prendi tutta la macchina', act: 'prendi' }]],
];
const ITEMS = new Map(CATALOG.flatMap(([, l]) => l).map((i) => [i.key, i]));
const DEFAULT_BAR = ['block:#c9ced6', 'block:#d8342c', 'beam', 'pin:hinge', 'servo:SG90', 'servo:MG996R', 'pulley:6', 'string', 'hand'];

export function createWorld(api) {
  const { S, view, $ } = api;
  const canvas = view.renderer.domElement;
  const root = $('world');
  const saved = (() => { try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { return {}; } })();
  const bar = DEFAULT_BAR.map((k, i) => (ITEMS.has(saved.bar?.[i]) ? saved.bar[i] : k));
  const opt = { sens: saved.sens > 0 ? saved.sens : 1, sound: saved.sound !== false, quests: saved.quests >= 5 ? 99 : saved.quests ?? 0 };
  const save = () => { try { localStorage.setItem(LS, JSON.stringify({ bar, ...opt })); } catch { /* storage blocked */ } };

  const w = {
    on: false, state: 'menu', slot: 0, motor: 0, free: false,
    pos: new THREE.Vector3(0, -170, FLOOR.z), vel: new THREE.Vector3(), yaw: 0, pitch: 0, eye: BODY.eye,
    ground: false, fly: false, sprint: false, keys: new Set(), bob: 0, walked: 0,
  };
  let env = null, aim = null, lastAim = null, lastSpace = 0, lastW = 0, press = null, breaking = 0, ghostT = 0, swing = 0, placed = 0, turned = false, spunOne = false, ownUnlock = false;
  let spin = null, spun = null, newFrom = 0; // R held down; the piece being turned where it stands; first id of what is being placed
  const cues = createCues();
  const shift = () => w.keys.has('ShiftLeft') || w.keys.has('ShiftRight');
  const cx = () => view.size.w / 2, cy = () => view.size.h / 2;
  const item = () => ITEMS.get(bar[w.slot]);
  const running = () => S.mode === 'run';

  // ---------------------------------------------------------------- sounds, made on the spot
  let ac = null;
  const noise = createNoise(() => ac);
  function sound(kind, late = 0, note = 0) {
    if (!opt.sound) return;
    try {
      ac ||= new AudioContext();
      const t = ac.currentTime + late, g = ac.createGain();
      g.connect(ac.destination);
      const [f0, f1, dur, vol, type] = { place: [230, 120, 0.09, 0.16, 'square'], pick: [520, 760, 0.07, 0.05, 'sine'], pop: [300, 900, 0.1, 0.09, 'sine'], done: [660, 990, 0.24, 0.07, 'triangle'], stick: [180, 620, 0.16, 0.11, 'triangle'], turn: [380, 460, 0.045, 0.06, 'triangle'], ice: [1500, 2300, 0.2, 0.05, 'sine'], slow: [520, 170, 0.3, 0.07, 'sine'], fast: [170, 520, 0.2, 0.07, 'sine'], note: [note, note * 1.005, 0.32, 0.09, 'triangle'] }[kind] || [160, 60, 0.14, 0.2, 'sawtooth'];
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(vol * 0.5, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(g); o.start(t); o.stop(t + dur);
    } catch { /* no audio here */ }
  }

  // ---------------------------------------------------------------- crumbs when something breaks
  const CR = 90, crumbs = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), new THREE.MeshLambertMaterial(), CR);
  const bits = [];
  crumbs.count = 0; crumbs.frustumCulled = false; crumbs.raycast = () => {};
  crumbs.setColorAt(0, new THREE.Color(1, 1, 1));
  function burst(p, color, n = 16) {
    for (let i = 0; i < n; i++) {
      if (bits.length >= CR) bits.shift();
      const r = () => Math.random() - 0.5;
      bits.push({ p: new THREE.Vector3(p.x + r() * 6, p.y + r() * 6, p.z + r() * 6), v: new THREE.Vector3(r() * 70, r() * 70, 25 + Math.random() * 55), life: 0.5 + Math.random() * 0.4, c: new THREE.Color(color) });
    }
  }
  function tickCrumbs(dt) {
    const m = new THREE.Matrix4();
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i];
      b.life -= dt; b.v.z -= 260 * dt; b.p.addScaledVector(b.v, dt);
      if (b.life <= 0) bits.splice(i, 1);
    }
    bits.forEach((b, i) => { const s = Math.min(1, b.life * 3); crumbs.setMatrixAt(i, m.makeScale(s, s, s).setPosition(b.p)); crumbs.setColorAt(i, b.c); });
    crumbs.count = bits.length;
    crumbs.instanceMatrix.needsUpdate = true;
    if (crumbs.instanceColor) crumbs.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------- challenges
  const game = createGame({ S, view, panel: $('wQuest'), onWin() {
    [660, 880, 990, 1320].forEach((f, i) => sound('note', i * 0.13, f));
    const at = view.camera.position.clone().addScaledVector(aimVec(), 60);
    for (const c of ['#ffd24a', '#e0453a', '#3d8bff', '#46c26a', '#ffffff']) burst(at, c, 16);
  } });
  // pieces that belong to a challenge stay as they are
  function locked(o) {
    if (!o?.fixed) return false;
    api.toast('Questo fa parte della sfida: costruisci la tua macchina attorno.');
    sound('break');
    return true;
  }

  // outline of the cell or the piece you are looking at
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x101216, transparent: true, opacity: 0.85 }));
  outline.raycast = () => {};
  outline.visible = false;

  // from the point you grabbed to where you are pulling it
  const rope = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(6, 3)), new THREE.LineBasicMaterial({ color: 0xffd24a, depthTest: false, transparent: true }));
  rope.raycast = () => {}; rope.visible = false; rope.frustumCulled = false; rope.renderOrder = 20;

  // a small patch of grid on the grass, fading out, so you see where a piece will land
  const patch = (() => {
    const R = 6, p = [], c = [], g = new THREE.BufferGeometry();
    const at = (i, j) => { p.push((i - 0.5) * P, (j - 0.5) * P, 0); c.push(1, 1, 1, Math.max(0, 1 - Math.hypot(i - 0.5, j - 0.5) / R) * 0.75); };
    for (let i = -R; i <= R + 1; i++) for (let j = -R; j <= R; j++) { at(i, j); at(i, j + 1); at(j, i); at(j + 1, i); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 4));
    const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    m.raycast = () => {}; m.visible = false;
    return m;
  })();

  // ---------------------------------------------------------------- models of the items: icons and hand
  function itemModel(it) {
    const g = new THREE.Group();
    const std = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
    let size = 10;
    if (it.toy) {
      const n = TOYS[it.toy].n, m = std(TOYS[it.toy].color), c = ((n - 1) * P) / 2;
      m.map = view.toyTexture(it.toy, n);
      const q = new THREE.Mesh(view.toyGeometry(it.toy, n), m); q.position.set(-c, -c, -c); g.add(q); size = n * P * 1.25;
    } else if (it.tool === 'block') {
      const m = std(it.color); m.map = view.blockTexture();
      g.add(new THREE.Mesh(view.blockGeometry([1, 1, 1]), m)); size = 9.5;
    } else if (it.tool === 'beam') {
      const m = new THREE.Mesh(view.beamGeometry(4), std(BEAM_COLORS[0])); m.position.x = -12; g.add(m); size = 23;
    } else if (it.tool === 'servo') {
      const sm = view.servoMeshes({ type: 'servo', model: it.model, x: 0, z: 0, layer: 0, angle: 0 });
      g.add(sm.body, sm.horn); size = servoSpec(it).body[0] * 1.3; sm.body.parent.children.forEach((c) => { c.position.y -= servoSpec(it).body[2] / 2; });
    } else if (it.tool === 'pulley' || it.tool === 'winch') { const r = it.r || 8; g.add(view.wheelMesh({ id: -1, r }, it.tool)); size = r * 2.7; }
    else if (it.tool === 'pin') { g.add(view.pinMesh({ id: -1, type: it.pinType }, 15).g); size = it.pinType === 'servo' ? 22 : 15; }
    else if (it.tool === 'string') {
      const pts = [], el = it.kind === 'elastic';
      for (let i = 0; i <= 120; i++) { const t = i / 120, a = t * Math.PI * (el ? 16 : 10); pts.push(el ? new THREE.Vector3(Math.cos(a) * 2.4, Math.sin(a) * 2.4, (t - 0.5) * 17) : new THREE.Vector3(Math.cos(a) * 6.2, (t - 0.5) * 8, Math.sin(a) * 6.2)); }
      g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 260, el ? 0.55 : 0.75, 6), std(el ? '#2f9e44' : '#e8590c')));
      if (!el) g.add(new THREE.Mesh(new THREE.CylinderGeometry(5.4, 5.4, 11, 20), std('#d9b98a')));
      size = 17;
    } else { // the hand: a two-finger gripper
      const a = new THREE.Mesh(new THREE.BoxGeometry(9, 9, 12), std('#f2b51c'));
      g.add(a);
      for (const s of [-1, 1]) { const f = new THREE.Mesh(new THREE.BoxGeometry(2.6, 6, 10), std('#2b2f36')); f.position.set(s * 4, 0, 10); g.add(f); }
      size = 24;
    }
    g.userData.size = size;
    return g;
  }
  const lights = () => { const h = new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.4), d = new THREE.DirectionalLight(0xffffff, 1.8); h.position.set(0, 0, 1); d.position.set(-2, -3, 4); return [h, d]; };
  const icons = new Map();
  function makeIcons() {
    if (icons.size) return;
    const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setSize(96, 96);
    const sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-0.62, 0.62, 0.62, -0.62, -20, 20);
    sc.add(...lights());
    cam.up.set(0, 0, 1); cam.position.set(-0.75, -1, 0.72); cam.lookAt(0, 0, 0);
    for (const it of ITEMS.values()) {
      const m = itemModel(it);
      m.scale.setScalar(1 / m.userData.size);
      if (it.tool === 'beam') m.rotation.y = -0.35;
      sc.add(m); r.render(sc, cam); sc.remove(m);
      icons.set(it.key, r.domElement.toDataURL());
    }
    r.dispose(); r.forceContextLoss();
  }
  // the hand has a scene of its own, drawn last so it never sinks into a wall
  const hand = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(50, 1, 0.1, 100), held: null };
  hand.scene.add(...lights());
  hand.camera.up.set(0, 0, 1); hand.camera.lookAt(0, 1, 0);
  function holdItem() {
    if (hand.held) hand.scene.remove(hand.held);
    hand.held = null;
    if (running()) return;
    const m = itemModel(item()), g = new THREE.Group();
    m.scale.setScalar(1.7 / m.userData.size);
    m.rotation.z = -0.5;
    g.add(m); hand.scene.add(g); hand.held = g;
  }

  // ---------------------------------------------------------------- the player and what stops it
  const boxHit = (p, b) => p.x + BODY.r > b.min[0] && p.x - BODY.r < b.max[0] && p.y + BODY.r > b.min[1] && p.y - BODY.r < b.max[1] && p.z + BODY.h > b.min[2] && p.z < b.max[2];
  const cell = (c, h = P / 2) => ({ min: [c.x - h, c.y - h, c.z - h], max: [c.x + h, c.y + h, c.z + h] });
  // Boxes of everything solid within reach of the player: as designed, or as it is now in a test.
  function solids() {
    const out = [...treeBoxes.filter((b) => Math.abs(b.min[0] - w.pos.x) < 60 && Math.abs(b.min[1] - w.pos.y) < 60)];
    const near = (b) => b.min[0] < w.pos.x + 40 && b.max[0] > w.pos.x - 40 && b.min[1] < w.pos.y + 40 && b.max[1] > w.pos.y - 40 && b.min[2] < w.pos.z + 60 && b.max[2] > w.pos.z - 40;
    for (const p of S.doc.parts) {
      if (S.carry?.ids.has(p.id)) continue;
      if (running()) {
        const o = view.objects.get(p.id)?.group;
        if (!o) continue;
        const still = isBlock(p) && Math.abs(o.quaternion.w) > 0.9999;
        const far = isBeam(p) ? p.holes * P : isBlock(p) ? Math.hypot(...p.s) * P : 60;
        if (o.position.distanceTo(w.pos) > far + 60) continue;
        if (still) { const b = solidBox(p), d = [o.position.x - p.c[0], o.position.y - p.c[1], o.position.z - p.c[2]]; out.push({ min: b.min.map((v, k) => v + d[k]), max: b.max.map((v, k) => v + d[k]) }); continue; }
        const cells = [];
        if (isBeam(p)) for (let i = 0; i < p.holes; i++) cells.push([i * P, 0, 0]);
        else if (isBlock(p)) for (let i = 0; i < p.s[0]; i++) for (let j = 0; j < p.s[1]; j++) for (let k = 0; k < p.s[2]; k++) cells.push([i * P, j * P, k * P]);
        else { const h = servoSpec(p)?.body || [22, 12, 22]; for (let k = 1; k * P < h[2] + P; k++) cells.push([0, k * P, 0]); }
        for (const c of cells) { const b = cell(new THREE.Vector3(...c).applyQuaternion(o.quaternion).add(o.position), 3.6); if (near(b)) out.push(b); }
      } else if (isBeam(p)) { for (let i = 0; i < p.holes; i++) { const b = cell(holeWorld(p, i), 3.6); if (near(b)) out.push(b); } }
      else { const b = solidBox(p); if (near(b)) out.push(b); }
    }
    return out;
  }
  // Highest ground under the player's feet.
  function floorZ(p) {
    let z = -Infinity;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) z = Math.max(z, groundAt(p.x + sx * BODY.r, p.y + sy * BODY.r));
    return z;
  }
  function stuck(p, list) { return p.z < floorZ(p) - 0.01 || list.some((b) => boxHit(p, b)); }
  // Out of whatever has been built around you.
  function unstick() {
    const list = solids();
    for (let i = 0; i < 80 && stuck(w.pos, solids()); i++) w.pos.z = Math.ceil((w.pos.z - FLOOR.z + 0.1) / P) * P + FLOOR.z;
    return list;
  }
  function movePlayer(dt) {
    const K = w.keys, f = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0), r = (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0);
    if (f <= 0) w.sprint = false;
    const sneak = K.has('ShiftLeft') || K.has('ShiftRight');
    const speed = w.fly ? (w.sprint ? 330 : 165) : (w.sprint ? 150 : sneak ? 34 : 88);
    const L = Math.hypot(f, r) || 1, s = Math.sin(w.yaw), c = Math.cos(w.yaw);
    const tx = ((s * f + c * r) / L) * speed, ty = ((c * f - s * r) / L) * speed, a = 1 - Math.exp(-dt * (w.ground || w.fly ? 14 : 5));
    w.vel.x += (tx - w.vel.x) * a; w.vel.y += (ty - w.vel.y) * a;
    if (w.fly) w.vel.z += (((K.has('Space') ? 1 : 0) - (sneak ? 1 : 0)) * 130 - w.vel.z) * a;
    else { w.vel.z = Math.max(-420, w.vel.z - 270 * dt); if (w.ground && K.has('Space')) { w.vel.z = 104; w.ground = false; } }

    const list = solids(), was = w.pos.clone(), free = !stuck(w.pos, list), p = w.pos;
    // sideways, one axis at a time; a step one hole high is climbed without jumping
    for (const k of ['x', 'y']) {
      const d = w.vel[k] * dt;
      if (!d) continue;
      const old = p[k];
      p[k] += d;
      if (free && stuck(p, list)) {
        const z = p.z;
        if (w.ground && !w.fly) { p.z = z + P + 0.05; if (!stuck(p, list)) continue; p.z = z; }
        p[k] = old; w.vel[k] = 0;
      } else if (sneak && w.ground && !w.fly) { // crouched, you never walk off an edge
        p.z -= 1.5;
        const held = stuck(p, list);
        p.z += 1.5;
        if (!held) { p[k] = old; w.vel[k] = 0; }
      }
    }
    // up and down
    const d = w.vel.z * dt;
    p.z += d;
    w.ground = false;
    if (free && stuck(p, list)) {
      if (d <= 0) {
        // land exactly on top of what is below
        let top = floorZ(p);
        for (const b of list) if (boxHit(p, b)) top = Math.max(top, b.max[2]);
        p.z = Math.min(p.z - d, top + 0.001);
        if (stuck(p, list)) p.z -= d;
        w.ground = true;
        if (w.fly && sneak) w.fly = false;
      } else p.z -= d;
      w.vel.z = 0;
    } else if (!free) p.z = Math.max(p.z, floorZ(p));
    p.x = clamp(p.x, WORLD_EDGE.x0, WORLD_EDGE.x1); p.y = clamp(p.y, WORLD_EDGE.y0, WORLD_EDGE.y1); p.z = Math.min(p.z, 620);
    const run = Math.hypot(p.x - was.x, p.y - was.y);
    w.walked += run;
    if (w.ground) w.bob += run * 0.075;
    // the eye glides over steps instead of jerking
    w.eye += (p.z - was.z > 0 && p.z - was.z < P + 1 && w.ground ? -(p.z - was.z) : 0);
    w.eye += (BODY.eye - (sneak && !w.fly ? 4 : 0) - w.eye) * (1 - Math.exp(-dt * 13));
  }
  function placeCamera() {
    const cam = view.camera, cp = Math.cos(w.pitch), b = Math.sin(w.bob) * 0.5;
    cam.position.set(w.pos.x, w.pos.y, w.pos.z + w.eye + b);
    cam.lookAt(cam.position.x + Math.sin(w.yaw) * cp, cam.position.y + Math.cos(w.yaw) * cp, cam.position.z + Math.sin(w.pitch));
    cam.updateMatrixWorld();
  }
  // In front of the model, at a distance that shows it whole, looking at it.
  function goHome() {
    const b = docBounds(S.doc);
    const c = b ? [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2) : [0, -40, 30];
    const size = b ? Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2], game.now ? 170 : 60) : 190;
    w.pos.set(clamp(c[0] - size * 0.35, WORLD_EDGE.x0 + 20, WORLD_EDGE.x1 - 20), Math.max((b ? b.min[1] : -60) - size * 0.85 - 25, WORLD_EDGE.y0 + 20), FLOOR.z);
    w.vel.set(0, 0, 0); w.fly = false;
    w.pos.z = Math.max(FLOOR.z, floorZ(w.pos));
    unstick();
    const dx = c[0] - w.pos.x, dy = c[1] - w.pos.y, dz = c[2] - w.pos.z - BODY.eye;
    w.yaw = Math.atan2(dx, dy); w.pitch = clamp(Math.atan2(dz, Math.hypot(dx, dy)), -1, 1);
  }

  // ---------------------------------------------------------------- aiming
  function lookAt() {
    let hit = view.pickObject(cx(), cy());
    if (!running()) { // looking through a hole of a beam still means that beam
      const h = api.hoverTarget(cx(), cy(), { shafts: false }), eye = view.camera.position;
      if (h?.t === 'hole' && h.i >= 0 && hit?.id !== h.part.id) {
        const q = holeWorld(h.part, h.i), v = new THREE.Vector3(q.x, q.y, q.z), s = view.project(q);
        if ((!hit?.point || hit.point.distanceTo(eye) > v.distanceTo(eye) + P * 0.3) && Math.hypot(s.x - cx(), s.y - cy()) < (2.6 * view.size.h) / (1.45 * v.distanceTo(eye)) + 6) hit = { id: h.part.id, kind: 'part', point: v };
      }
    }
    if (!hit) return null;
    const f = findById(S.doc, hit.id);
    if (!f) return null;
    const o = f.obj;
    let name = o.name;
    if (!name) name = f.coll === 'parts' ? partLabel(o) : f.coll === 'pins' ? PIN_LABEL[o.type] : f.coll === 'pulleys' ? `Puleggia Ø ${o.r * 2}` : f.coll === 'winches' ? 'Verricello' : o.kind === 'elastic' ? 'Elastico' : 'Filo';
    const a = { ...hit, coll: f.coll, obj: o, name };
    if (f.coll === 'parts' && isBlock(o) && !o.toy && !o.fixed && hit.point && !running()) {
      const s = view.pickSurface(cx(), cy());
      if (s.id === o.id) a.cell = [s.point.x, s.point.y, s.point.z].map((v, k) => clamp(Math.round((v - [s.normal.x, s.normal.y, s.normal.z][k] * 2 - o.c[k]) / P), 0, o.s[k] - 1));
    }
    return a;
  }
  // The piece you are turning stays the one you mean, even if it swings away from the crosshair.
  const stillOn = () => (spun && !running() && Math.abs(w.yaw - spun.yaw) < 0.02 && Math.abs(w.pitch - spun.pitch) < 0.02 && w.pos.distanceTo(spun.pos) < 2 ? S.doc.parts.find((q) => q.id === spun.id) : null);
  function target() {
    const a = lookAt(), p = stillOn();
    return p && a?.id !== p.id ? { id: p.id, kind: 'part', coll: 'parts', obj: p, name: p.name || partLabel(p), point: new THREE.Vector3(...extent([p]).at) } : a;
  }
  // Pieces that nothing holds to the ground.
  let loose = new Set(), looseFor = null, looseT = 0;
  function findLoose() {
    loose = new Set();
    const walk = (l) => l.forEach((n) => { loose.add(n.id); walk(n.children); });
    walk(sceneTree(S.doc).loose);
  }
  function showAim() {
    const label = (t, cls = '') => { const el = $('wAim'); if (el.textContent !== t) el.textContent = t; el.className = 'waim ' + cls; };
    if (spin && performance.now() - spin.t > 160) label('Muovi il mouse: di lato gira, su e giù ribalta');
    if (S.carry) {
      const c = S.carry, to = c.link?.to;
      aim = null; outline.visible = patch.visible = false;
      cues.shadow(docBounds({ parts: c.parts, pulleys: c.wheels, winches: [] })); cues.stick(c.bad ? null : c.link);
      if (!spin) {
        if (c.bad) label(c.kind === 'wheel' && !c.socket ? 'Serve un foro libero' : 'Qui non ci sta', 'bad');
        else if (!to) label('In aria: nella prova cadrà', 'warn');
        else if (c.main.toy && !c.whole) label('Appoggiata, resta libera', 'ok');
        else label(to === 'G' ? (c.whole ? 'Poggia a terra' : 'Si fissa a terra') : c.link.how === 'shaft' ? 'Girerà col servo' : `Si attacca: ${(to.name || partLabel(to)).toLowerCase()}`, 'ok');
      }
      drawTip();
      return;
    }
    cues.shadow(null); cues.stick(null);
    aim = target();
    outline.visible = !!aim?.cell;
    if (aim?.cell) { outline.position.set(...aim.cell.map((v, k) => aim.obj.c[k] + v * P)); outline.scale.setScalar(P + 0.25); }
    if (!running()) api.setHover(aim && !aim.cell ? aim.id : null);
    if (aim && !running() && (aim.id !== looseFor || performance.now() - looseT > 800)) { looseFor = aim.id; looseT = performance.now(); findLoose(); }
    const falls = aim && !running() && loose.has(aim.id) && !aim.obj.toy;
    if (!spin) label(aim ? aim.name + (falls ? ' · non attaccato, cadrà' : aim.obj.fixed ? ' · fa parte della sfida' : running() && iced.has(aim.id) ? ' · fermo a mezz\'aria' : '') : '', falls ? 'warn' : '');
    // the cells of the ground around where you are aiming
    const g = !running() && item().tool !== 'select' && !S.draw ? view.pickSurface(cx(), cy()) : null;
    patch.visible = g?.surface === 'floor' && g.distance < 420;
    if (patch.visible) patch.position.set(Math.round(g.point.x / P) * P, Math.round(g.point.y / P) * P, FLOOR.z + 0.2);
    // looking at another motor chooses it; the number keys work wherever you look
    if (running() && aim && aim.id !== lastAim) { const i = api.motors().findIndex((m) => m.id === aim.id); if (i >= 0 && i !== w.motor) { w.motor = i; drawBar(); } }
    lastAim = aim?.id ?? null;
    drawTip();
  }

  // ---------------------------------------------------------------- building
  function useItem() {
    const it = item();
    if (!it) return;
    api.setTool(it.tool);
    S.toy = it.toy || null;
    if (it.tool === 'block' && it.color) S.blockColor = it.color;
    if (it.tool === 'pin') S.pinType = it.pinType;
    if (it.tool === 'servo') S.servoModel = it.model;
    if (it.tool === 'pulley') S.pulleyR = it.r;
    if (it.tool === 'string') S.stringKind = it.kind;
  }
  const count = () => S.doc.parts.length + S.doc.pins.length + S.doc.pulleys.length + S.doc.winches.length + S.doc.strings.length;
  function afterBuild(n) {
    const more = count() - n;
    if (more > 0) { placed += more; swing = 1; sound('place'); popNew(); unstick(); }
    api.select(null);
  }
  function popNew() {
    for (const l of [S.doc.parts, S.doc.pins, S.doc.pulleys, S.doc.winches]) for (const o of l) if (o.id >= newFrom) view.pop(o.id);
    newFrom = S.doc.nextId;
  }
  const aimVec = () => new THREE.Vector3(Math.sin(w.yaw) * Math.cos(w.pitch), Math.cos(w.yaw) * Math.cos(w.pitch), Math.sin(w.pitch));

  function useDown() {
    if (running()) { if (S.drag) { letGo(); return; } grab(); return; }
    if (S.carry) { press = null; dropIt(); return; }
    const it = item(), n = count(), x = cx(), y = cy();
    newFrom = S.doc.nextId; spun = null;
    press = { t: performance.now(), yaw: w.yaw, pitch: w.pitch, n };
    if (it.toy) {
      press = null;
      if (!api.blockCellAt(x, y)) nothingHere();
      else if (api.placeToy(x, y)) afterBuild(n);
    } else if (it.tool === 'block') {
      const c = api.blockCellAt(x, y);
      if (c) { press.onto = c.onto; S.blockDraft = { a: c.c, b: c.c, normal: c.normal }; api.updateGhost(x, y); } else nothingHere();
    } else if (it.tool === 'select') {
      if (!take3d()) press = null;
    } else if (it.tool === 'beam') {
      press.second = !!S.draw;
      api.onClick(x, y);
      if (press.second) { S.draw = null; api.updateGhost(x, y); afterBuild(n); } else if (S.draw) sound('pick'); else nothingHere();
    } else {
      const pts = S.stringDraft?.anchors.length || 0;
      api.updateGhost(x, y);
      const socket = S.hover;
      api.onClick(x, y);
      if (it.tool === 'string') {
        if (S.stringDraft && S.stringDraft.anchors.length > pts) sound('pick');
        else if (!S.stringDraft && count() === n && !pts) nothingHere();
        if (count() !== n) { useItem(); afterBuild(n); strung(); } else if (S.tool !== 'string') { useItem(); api.select(null); }
      } else { if (!socket) nothingHere(); afterBuild(n); }
    }
    drawTip();
  }
  const strung = () => api.toast('Filo teso. Clic su un altro punto per cominciarne uno nuovo.');
  function nothingHere() { api.toast(aim ? 'Qui non c\'è un foro libero: spostati un po\' o guarda un\'altra faccia.' : 'Si costruisce sul prato e sui pezzi già posati, le colline sono solo da esplorare. Premi C per tornare.'); }
  // Carrying: a click takes, another leaves. Holding the button down and letting go works too.
  function take3d(copy = false) {
    const whole = shift();
    const at = aim && aim.coll !== 'strings' && aim.coll !== 'pins' ? aim : pickNear();
    if (!at) { api.toast(aim ? 'Un filo o un perno non si sposta da solo: prendi il pezzo, oppure premi F per cambiarlo.' : 'Guarda un pezzo e clicca per prenderlo.'); return false; }
    if (locked(findById(S.doc, at.id)?.obj)) return false;
    while (stepBack()) { /* drop what was half drawn */ }
    outline.visible = false; api.setHover(null);
    if (!api.carry.start(at.id, { whole, copy, point: at.point || null })) return false;
    spun = null; api.updateGhost(cx(), cy());
    if (S.carry.freed && at.point) { burst(at.point, '#63e06a', 7); sound('pop'); } else sound('pick');
    drawTip();
    return true;
  }
  function dropIt() {
    api.carry.update(cx(), cy());
    const servo = S.carry.kind === 'servo' && S.carry.socket ? S.carry.main.angle : null;
    const r = api.carry.drop();
    if (!r) { sound('break'); return; }
    if (r.link?.p) { burst({ x: r.link.p[0], y: r.link.p[1], z: r.link.p[2] }, '#63e06a', 9); sound('stick'); } else sound('place');
    for (const id of r.ids) if (r.ids.length < 12) view.pop(id);
    if (servo !== null && item().tool === 'servo') S.servoAngle = servo; // the next one starts the same way round
    swing = 1; cues.clear(); unstick(); api.select(null); useItem(); looseFor = null; drawTip();
  }
  function letGo() { S.drag = null; S.sim?.clearForces(); press = null; rope.visible = false; drawTip(); }
  function useUp() {
    if (S.drag && (!press || performance.now() - press.t > 260)) { letGo(); return; } // a short click keeps hold of it
    if (S.drag) return;
    if (S.carry) { if (press && performance.now() - press.t > 260 && Math.hypot(w.yaw - press.yaw, w.pitch - press.pitch) > 0.05) dropIt(); press = null; return; }
    if (!press) return;
    const pr = press, held = performance.now() - pr.t > 260 && Math.hypot(w.yaw - pr.yaw, w.pitch - pr.pitch) > 0.05;
    press = null;
    if (running()) return;
    if (S.blockDraft) { const near = S.blockDraft.a; api.placeBlock(); if (count() > pr.n) holdToBeam(pr.onto, near); afterBuild(pr.n); }
    else if (S.draw && !pr.second && held) { // pressed on a hole, looked elsewhere, let go: the beam goes from one to the other
      api.updateGhost(cx(), cy()); api.onClick(cx(), cy());
      S.draw = null; afterBuild(pr.n);
    }
    drawTip();
  }
  // Blocks stick to blocks by touching. On a beam they are pinned in a hole, or glued if none is there.
  function holdToBeam(id, near) {
    const beam = S.doc.parts.find((p) => p.id === id && isBeam(p)), b = S.doc.parts[S.doc.parts.length - 1];
    if (!beam) return;
    if (api.carry.stick(b, beam, { x: near[0], y: near[1], z: near[2] })) { api.commit(); sound('stick'); }
  }
  // Step back from what you were drawing. True if there was something.
  function stepBack() {
    if (S.carry) { api.carry.cancel(); cues.clear(); press = null; useItem(); sound('pop'); }
    else if (S.blockDraft) { S.blockDraft = null; press = null; }
    else if (S.draw) S.draw = null;
    else if (S.stringDraft) { S.stringDraft.anchors.pop(); if (!S.stringDraft.anchors.length) S.stringDraft = null; api.updateNodes(); }
    else return false;
    api.updateGhost(cx(), cy()); drawTip();
    return true;
  }
  function breakIt() {
    if (running() || S.carry) return;
    const a = target();
    spun = null; swing = 1;
    if (!a || locked(a.obj)) return;
    const doc = S.doc, o = a.obj, whole = shift();
    api.pushUndo();
    const at = a.point || new THREE.Vector3(...w.pos);
    if (a.cell && !whole && o.glue !== false && o.s.some((v) => v > 1)) {
      const wheels = [...doc.pulleys, ...doc.winches].filter((x) => mountOf(doc, x).part === o);
      carveCell(doc, o, a.cell);
      const gone = new Set(wheels.filter((x) => mountOf(doc, x).kind === 'world').map((x) => x.id));
      doc.pulleys = doc.pulleys.filter((x) => !gone.has(x.id)); doc.winches = doc.winches.filter((x) => !gone.has(x.id));
      burst({ x: outline.position.x, y: outline.position.y, z: outline.position.z }, o.color || '#888');
    } else {
      const pins = a.coll === 'parts' ? doc.pins.filter((q) => pinMembers(doc, q).some((m) => m.part === o)) : [];
      api.removeObject(o.id);
      const loose = new Set(pins.filter((q) => pinMembers(doc, q).length < 2).map((q) => q.id)); // pins left holding nothing
      doc.pins = doc.pins.filter((q) => !loose.has(q.id));
      burst(at, o.color || (isServo(o) && servoSpec(o)?.color) || '#9aa3ae');
    }
    sound('break');
    api.setHover(null);
    api.commit();
    showAim();
  }
  // Middle button: hold the same thing you are looking at.
  function pickItem() {
    if (!aim || running()) return;
    const o = aim.obj;
    const key = aim.coll === 'parts' ? (o.toy ? 'toy:' + o.toy : isBlock(o) ? 'block:' + o.color : isServo(o) ? 'servo:' + o.model : 'beam') : aim.coll === 'pins' ? 'pin:' + o.type : aim.coll === 'pulleys' ? 'pulley:' + o.r : aim.coll === 'winches' ? 'winch' : o.kind === 'elastic' ? 'elastic' : 'string';
    if (!ITEMS.has(key)) return;
    const i = bar.indexOf(key);
    if (i >= 0) setSlot(i); else { bar[w.slot] = key; save(); setSlot(w.slot); }
    sound('pick');
  }
  // ---- turning. how: 'yaw' round on the spot, 'tilt' over, 'roll' like a steering wheel, always
  // as seen from where you stand. What you hold turns in your hand, what you look at where it is.
  const extent = (parts) => { const b = docBounds({ parts, pulleys: [], winches: [] }); return b && { at: [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2), r: clamp(Math.hypot(...b.max.map((v, k) => v - b.min[k])) * 0.56, 9, 70) }; };
  const tiltAxis = () => (Math.abs(Math.cos(w.yaw)) >= Math.abs(Math.sin(w.yaw)) ? 0 : 1);
  function turning() { // what R and T act on now
    if (S.carry) return S.carry.parts;
    if (item().tool === 'servo' && S.hover) return null;
    const p = stillOn() || S.doc.parts.find((q) => aim?.coll === 'parts' && q.id === aim.id);
    return p ? [p] : null;
  }
  function turn(how, dir = 1) {
    if (running() || S.draw || S.stringDraft || S.blockDraft) return;
    if (!S.carry && item().tool === 'servo' && S.hover) { // the servo you are about to mount: from now on you hold a real one
      if (!api.carry.fresh(api.servoCandidate(S.hover))) return;
      api.updateGhost(cx(), cy()); api.carry.update(cx(), cy());
    }
    if (S.carry) {
      const k = api.carry.turn(how, dir);
      if (k === null) return;
      api.carry.update(cx(), cy());
      const e = extent(S.carry.parts);
      if (!spin) cues.flash(k, e.at, e.r);
    } else {
      const p = turning()?.[0];
      if (!p) { api.toast(aim && aim.coll !== 'parts' ? 'Questo segue il pezzo su cui è montato: gira quello.' : 'Guarda un pezzo per girarlo, oppure prendilo con G.'); return; }
      if (locked(p)) return;
      const r = api.carry.spin(p.id, how, dir);
      if (!r) { sound('break'); return; }
      spun = { id: p.id, yaw: w.yaw, pitch: w.pitch, pos: w.pos.clone() };
      if (!spin) { const e = extent(S.doc.parts.filter((q) => q.id === p.id)); cues.flash(r.k, e.at, e.r); }
      if (r.free) api.toast('Girato così non tocca più niente: prendilo con G e appoggialo dove vuoi.');
      unstick(); looseFor = null;
    }
    spunOne = true;
    sound('turn'); drawTip();
  }
  // R held down: the view stops and the mouse turns the piece, one click at a time.
  const SPIN_PX = 58;
  function spinBy(dx, dy) {
    if (Math.abs(dx) > 400 || Math.abs(dy) > 400) return;
    spin.x += dx * opt.sens; spin.y += dy * opt.sens;
    const side = Math.abs(spin.x) >= Math.abs(spin.y);
    if (Math.max(Math.abs(spin.x), Math.abs(spin.y)) < SPIN_PX) return;
    const d = Math.sign(side ? spin.x : -spin.y);
    spin.x = spin.y = 0; spin.used = true;
    turn(side ? 'yaw' : 'tilt', d);
  }

  // ---------------------------------------------------------------- trying the machine
  function toggleRun() {
    if (running()) api.stopSim();
    else {
      while (stepBack()) { /* drop what was half drawn */ }
      if (!S.doc.parts.length) { api.toast('Costruisci qualcosa, poi premi P per provarlo.'); return; }
      outline.visible = patch.visible = false; api.setHover(null); cues.clear(); view.settle(); spun = null;
      api.startSim();
      if (!running()) return;
      game.start();
      w.motor = clamp(w.motor, 0, Math.max(0, api.motors().length - 1));
    }
    sound('pop'); modeChanged();
  }
  function modeChanged() {
    press = null; breaking = 0;
    motors = running() ? api.motors() : [];
    if (!running()) { game.stop(); setSlow(false); snapped.clear(); for (const id of iced) view.setHighlight(id, false); iced.clear(); useItem(); unstick(); }
    holdItem(); drawBar(); drawTip();
  }
  // The piece at the crosshair or just beside it: a thin beam is hard to hit dead on.
  const SLACK = [[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16], [34, 0], [-34, 0], [0, 34], [0, -34]];
  function pickNear() {
    for (const [dx, dy] of SLACK) { const h = view.pickObject(cx() + dx, cy() + dy); if (h?.kind === 'part' && h.point) return h; }
    return null;
  }
  // Slow motion, to see what really happens.
  function setSlow(on) {
    if ((S.speed < 1) === on) return;
    S.speed = on ? 0.25 : 1; $('selSpeed').value = String(S.speed);
    if (running()) { sound(on ? 'slow' : 'fast'); drawTip(); }
  }
  const HANDS_OFF = 'In una sfida conta solo la tua macchina: muovila con i tasti dei motori.';
  // A piece stopped in mid-air, and everything that moves with it.
  const iced = new Set();
  function mates(id) { const M = S.sim.model.body_weldid, of = (q) => M[S.sim.bodyId[q]], b = of(id); return S.doc.parts.filter((p) => of(p.id) === b).map((p) => p.id); }
  function thaw(id) {
    if (!S.sim.thaw(id)) return false;
    for (const q of mates(id)) { iced.delete(q); view.setHighlight(q, false); }
    return true;
  }
  function freeze(id) {
    if (game.running) { api.toast(HANDS_OFF); return; }
    if (thaw(id)) sound('pop');
    else if (S.sim.freeze(id)) {
      for (const q of mates(id)) { iced.add(q); view.setHighlight(q, true, ICE); }
      sound('ice');
      if (!told.ice) { told.ice = true; api.toast('Fermo a mezz\'aria. Un altro clic destro lo libera.'); }
    } else api.toast('Questo pezzo è fissato a terra, è già fermo.');
    drawTip();
  }
  const told = {};
  function grab() {
    if (game.running) { api.toast(HANDS_OFF); return; }
    const hit = pickNear();
    if (hit?.kind !== 'part' || !hit.point) return;
    thaw(hit.id);
    if (S.sim.model.body_weldid[S.sim.bodyId[hit.id]] === 0) { api.toast('Questo pezzo è fissato a terra. Prendi una parte che si muove.'); return; }
    const pose = S.sim.bodyPose(hit.id);
    if (!pose) return;
    const q = new THREE.Quaternion(pose.quat[1], pose.quat[2], pose.quat[3], pose.quat[0]), pm = hit.point.clone().multiplyScalar(0.001);
    S.drag = { partId: hit.id, local: pm.clone().sub(new THREE.Vector3(...pose.pos)).applyQuaternion(q.invert()), target: pm.clone() };
    press = { t: performance.now(), dist: hit.point.distanceTo(view.camera.position) };
    sound('pick'); drawTip();
  }
  // Every motor has two keys of its own: hold one and it turns, more than one motor at a time.
  // With Shift it goes as fast as it can. "Scatta": all the way at once, and back when you let go.
  let motors = [];
  const snapped = new Set(), byKey = (c) => motors.find((m) => m.keys.includes(c)), letter = (k) => (k || '').replace('Key', '');
  const held = (m) => (w.keys.has(m.keys[0]) ? 1 : 0) - (w.keys.has(m.keys[1]) ? 1 : 0);
  // The motor travels at the speed you asked for, evenly, instead of jumping a little every frame.
  function pace(m, rate) { if (rate) S.sim.pace[m.id] = m.kind === 'servo' ? (rate * Math.PI) / 180 : rate / 1000; else delete S.sim.pace[m.id]; }
  function push(m, d, rate, dt) { pace(m, rate * 1.1); m.set(clamp(m.get() + d * rate * dt * S.speed, m.lo, m.hi)); }
  function drive(dt) {
    for (const m of motors) {
      const d = held(m);
      if (!d && !snapped.has(m.id)) continue;
      if (S.seq) api.stopSeq();
      if (m.snap) { pace(m, 0); m.set(d ? (d > 0 ? m.hi : m.lo) : clamp(0, m.lo, m.hi)); if (d) snapped.add(m.id); else snapped.delete(m.id); }
      else push(m, d, m.kind === 'servo' ? (shift() ? 620 : 130) : shift() ? 120 : 45, dt);
      if (d) { turned = true; w.motor = motors.indexOf(m); }
    }
  }
  function turnMotor(dir, amount, dt = 0) {
    const m = motors[w.motor], k = m?.kind === 'servo' ? 1 : 0.4;
    if (!m) return;
    if (S.seq) api.stopSeq();
    if (dt) push(m, dir, amount * k, dt);
    else { pace(m, 0); m.set(clamp(m.get() + dir * amount * k, m.lo, m.hi)); }
    turned = true;
    drawMotors();
  }

  // ---------------------------------------------------------------- interface
  function setSlot(i) {
    if (S.stringDraft && ITEMS.get(bar[i])?.tool !== 'string') { S.stringDraft = null; api.toast('Filo lasciato a metà: annullato.'); }
    if (S.carry) stepBack();
    w.slot = (i + 9) % 9;
    press = null;
    useItem(); holdItem(); drawBar(); drawTip();
  }
  function drawBar() {
    const el = $('wBar');
    el.classList.toggle('motors', running());
    if (running()) { el.innerHTML = ''; api.motors().forEach((m, i) => { const d = document.createElement('div'); d.className = 'wm'; d.innerHTML = `<b></b><span></span><i><u></u></i><small>${m.keys.map((k) => (k ? `<kbd data-k="${k}">${letter(k)}</kbd>` : '')).join('')}${m.snap ? 'scatta' : ''}</small>`; d.querySelector('b').textContent = m.name; el.appendChild(d); }); if (!api.motors().length) el.innerHTML = '<div class="wm none">Nessun motore: monta un servo e metti una trave sul suo albero</div>'; drawMotors(); return; }
    el.innerHTML = bar.map((k, i) => `<div class="ws${i === w.slot ? ' on' : ''}"><img alt="" src="${icons.get(k)}"><kbd>${i + 1}</kbd></div>`).join('');
  }
  function drawMotors() {
    const list = api.motors();
    [...$('wBar').querySelectorAll('.wm:not(.none)')].forEach((d, i) => {
      const m = list[i];
      if (!m) return;
      d.classList.toggle('on', i === w.motor);
      d.querySelectorAll('kbd').forEach((k) => k.classList.toggle('on', w.keys.has(k.dataset.k)));
      d.querySelector('span').textContent = m.text();
      const z = (v) => ((v - m.lo) / (m.hi - m.lo || 1)) * 100, a = z(clamp(0, m.lo, m.hi)), b = z(m.get());
      Object.assign(d.querySelector('u').style, { left: `${Math.min(a, b)}%`, width: `${Math.max(2, Math.abs(b - a))}%` });
    });
  }
  // What you can do right now, as keys to press: only the ones that make sense here.
  const MOUSE = (part) => `<svg viewBox="0 0 16 22" aria-hidden="true"><rect x="1" y="1" width="14" height="20" rx="7"/>${{ L: '<path d="M8 1v8H1V8a7 7 0 0 1 7-7z"/>', D: '<path d="M8 1v8h7V8a7 7 0 0 0-7-7z"/>', W: '<rect class="on" x="6" y="4" width="4" height="7" rx="2"/>' }[part]}</svg>`;
  function prompts() {
    const it = item();
    if (running()) {
      if (S.drag) return ['Lo tieni', [['L', 'lascia'], ['D', 'congelalo lì'], ['W', 'avvicina o allontana'], ['P', 'torna a costruire']]];
      const ks = motors.slice(0, 3).map((m) => m.keys.filter(Boolean).map(letter).join(' ')).filter(Boolean);
      return [S.speed < 1 ? 'Prova al rallentatore' : 'Prova in corso', [
        ...ks.map((k, i) => [k, i === ks.length - 1 ? (motors.length > 1 ? 'muovi i motori' : 'muovi il motore') : '']), ...(ks.length ? [['Shift', 'a tutta velocità']] : []),
        ...(game.running ? [] : [['L', 'afferra'], ['D', aim && iced.has(aim.id) ? 'libera' : 'congela']]), ['X', S.speed < 1 ? 'velocità normale' : 'rallentatore'], ['P', 'torna a costruire']]];
    }
    const c = S.carry;
    if (c) {
      const name = c.kind === 'group' && c.whole ? 'Tutta la macchina' : c.main.name || (c.parts.includes(c.main) ? partLabel(c.main) : 'Puleggia');
      return [name, [['L', 'lascia qui'], ...(c.kind === 'wheel' ? [] : [['R', 'gira'], ['T', 'ribalta'], ['W', c.kind === 'beam' ? 'inclina di poco' : 'ruota di lato'], ['R + mouse', 'giralo come vuoi']]), ['D', 'annulla']]];
    }
    if (S.draw) return [it.name, [['L', 'finisce qui'], ['Shift', 'angoli più fini'], ['D', 'annulla']]];
    if (S.stringDraft) { const n = S.stringDraft.anchors.length; return [`${it.name}, ${n} ${n === 1 ? 'punto' : 'punti'}`, [['L', 'passa anche di qui'], ['F', 'finisci'], ['D', 'togli l\'ultimo punto']]]; }
    if (S.blockDraft) return [it.name, [['L', 'tieni premuto e guarda più in là per allungarlo'], ['D', 'annulla']]];
    const part = aim?.coll === 'parts', list = [];
    if (aim?.obj.fixed) return [it.name, it.tool === 'select' ? [] : [['L', it.act]]];
    if (it.tool !== 'select' || aim) list.push(['L', it.act]);
    if (it.tool === 'select' && part) list.push(['Shift + clic', 'tutta la macchina']);
    if (it.tool === 'servo' && S.hover) list.push(['R', 'giralo'], ['T', 'ribaltalo'], ...(aim ? [['D', 'rompi']] : []));
    else if (part) list.push(...(it.tool === 'select' ? [] : [['G', 'prendi']]), ['R', 'gira'], ['T', 'ribalta'], ['F', 'impostazioni'], ['D', 'rompi']);
    else if (aim) list.push(['F', 'impostazioni'], ['D', 'rompi']);
    return [it.name, list];
  }
  let tipNow = '';
  function drawTip() {
    const [name, list] = prompts(), key = JSON.stringify([name, list]);
    if (key === tipNow) return;
    tipNow = key;
    $('wName').textContent = name;
    $('wTip').innerHTML = list.map(([k]) => `<span>${k.length === 1 && 'LDW'.includes(k) ? MOUSE(k) : k.split(' ').map((q) => (q === '+' ? '+' : `<kbd>${q}</kbd>`)).join('')}<i></i></span>`).join('');
    [...$('wTip').querySelectorAll('i')].forEach((el, i) => { el.textContent = list[i][1]; });
  }

  // First steps, one at a time, ticked off by doing them.
  const QUESTS = [
    ['Cammina con W A S D e guardati attorno col mouse', () => w.walked > 60],
    ['Posa tre blocchi sul prato col tasto sinistro (il destro li rompe)', () => placed >= 3],
    ['Guarda un blocco e premi R per girarlo, T per ribaltarlo. Con G lo prendi e un clic lo lascia', () => spunOne],
    ['Prendi il servo (tasto 5) e montalo su un blocco', () => S.doc.parts.some(isServo)],
    ['Prendi la trave (tasto 3): clic sull\'albero del servo, clic dove finisce', () => S.doc.parts.some((p) => isServo(p) && shaftMembers(S.doc, p).length)],
    ['Premi P, poi tieni premuto R o F: il servo muove la trave', () => running() && turned],
  ];
  let questT = 0;
  function tickQuests(now) {
    if (game.tick(now)) return;
    const el = $('wQuest');
    if (opt.quests >= QUESTS.length || opt.quests < 0) { if (!questT || now > questT) el.hidden = true; return; }
    el.hidden = false;
    if (QUESTS[opt.quests][1]()) { opt.quests++; save(); sound('done'); if (opt.quests >= QUESTS.length) { questT = now + 7000; el.innerHTML = '<b>La tua prima macchina!</b><span>P torna a costruire, E mostra tutti i pezzi. Quando vuoi, nel menu (Esc) trovi le sfide.</span>'; return; } }
    const t = `Primi passi ${opt.quests + 1} di ${QUESTS.length}`;
    if (el.dataset.i !== String(opt.quests)) { el.dataset.i = opt.quests; el.innerHTML = `<b>${t}</b><span></span><small>H per nasconderli</small>`; el.querySelector('span').textContent = QUESTS[opt.quests][0]; }
  }

  function setState(s) {
    w.state = s;
    root.dataset.state = s;
    $('wMenu').hidden = s !== 'menu'; $('wInv').hidden = s !== 'inv'; $('wEdit').hidden = s !== 'edit'; $('wChal').hidden = s !== 'chal';
    spin = null; cues.clear();
    if (s !== 'play') { if (S.carry) stepBack(); if (S.drag) letGo(); w.keys.clear(); breaking = 0; if (S.blockDraft) S.blockDraft = null; useUp(); }
    if (s === 'menu') $('wPlay').textContent = w.walked > 0 ? 'Riprendi' : 'Entra e costruisci';
  }
  async function lock() {
    w.free = false;
    try {
      await canvas.requestPointerLock();
      // older browsers return nothing: the outcome arrives with the event
      if (!document.pointerLockElement) await new Promise((r) => setTimeout(r, 150));
    } catch { /* refused */ }
    if (!document.pointerLockElement) { w.free = true; api.toast('Il browser non blocca il mouse: trascina per guardarti attorno, clic breve per posare, destro per rompere.'); }
  }
  function play() { setState('play'); if (!running()) useItem(); drawBar(); drawTip(); lock(); }
  function unlock() { if (document.pointerLockElement) { ownUnlock = true; document.exitPointerLock(); } }
  document.addEventListener('pointerlockchange', () => {
    if (!w.on || document.pointerLockElement) return;
    if (ownUnlock) { ownUnlock = false; return; }
    if (w.state === 'play') setState('menu');
  });

  // ---- settings of the piece you look at: the same fields as in the project view, beside the scene
  function openEdit() {
    if (running()) toggleRun();
    const id = aim?.id;
    if (id === undefined || id === null) { api.toast('Guarda un pezzo e premi F per le sue impostazioni.'); return; }
    if (locked(aim.obj)) return;
    if (S.carry) stepBack();
    setState('edit'); unlock();
    outline.visible = patch.visible = false; $('wAim').textContent = '';
    api.setTool('select', true); api.setHover(null); api.select(id);
  }
  function closeEdit() { document.activeElement?.blur?.(); api.select(null); play(); }
  $('wEditClose').onclick = () => closeEdit();
  // a piece can disappear (Elimina) or ask for its string to be drawn again: back to the game then
  $('wEditBody').addEventListener('click', () => setTimeout(() => {
    if (w.state !== 'edit') return;
    if (S.stringDraft) { const d = S.stringDraft, i = bar.indexOf(d.kind); S.stringDraft = null; if (i >= 0) w.slot = i; else bar[w.slot] = d.kind; api.select(null); play(); S.stringDraft = d; holdItem(); drawTip(); }
    else if (S.selected === null) closeEdit();
  }));

  function openInv() {
    if (running()) return;
    if (S.carry) stepBack();
    setState('inv'); unlock();
    const el = $('wItems');
    el.innerHTML = '';
    for (const [title, list] of CATALOG) {
      const sec = document.createElement('section');
      sec.innerHTML = `<h3>${title}</h3><div></div>`;
      for (const it of list) {
        const b = document.createElement('button');
        b.dataset.key = it.key; b.title = it.tip;
        b.innerHTML = `<img alt="" src="${icons.get(it.key)}"><span>${it.name}</span>`;
        b.onclick = () => { take(it.key, w.slot); play(); };
        sec.lastChild.appendChild(b);
      }
      el.appendChild(sec);
    }
    const sec = document.createElement('section');
    sec.innerHTML = '<h3>Macchine pronte</h3><div class="pf"></div>';
    for (const pf of api.PREFABS) {
      const b = document.createElement('button');
      b.innerHTML = '<span></span><small></small>'; b.children[0].textContent = pf.name; b.children[1].textContent = pf.sub;
      b.onclick = () => { api.insertPrefab(pf); api.select(null); useItem(); goHome(); play(); };
      sec.lastChild.appendChild(b);
    }
    el.appendChild(sec);
  }
  function openChallenges() {
    setState('chal'); unlock();
    const el = $('wCards'), cur = game.now;
    el.innerHTML = '';
    for (const c of CHALLENGES) {
      const b = document.createElement('button'), rec = game.best[c.id];
      b.dataset.id = c.id;
      b.innerHTML = '<b></b><em></em><span></span><small></small>';
      b.children[0].textContent = c.name; b.children[1].textContent = c.level; b.children[2].textContent = c.goal;
      b.children[3].textContent = [rec === undefined ? 'Ancora da vincere' : `Vinta, record ${result(c, rec)}`, cur === c ? 'è quella aperta: riprendi' : ''].filter(Boolean).join(' · ');
      b.classList.toggle('won', rec !== undefined);
      b.onclick = () => { if (cur !== c) beginChallenge(c); play(); };
      el.appendChild(b);
    }
    $('wAgain').hidden = !cur;
  }
  function beginChallenge(c) { game.forget(); api.challenge(c); goHome(); }
  function take(key, i) { bar[i] = key; save(); w.slot = i; useItem(); holdItem(); drawBar(); drawTip(); sound('pick'); }

  // ---------------------------------------------------------------- mouse and keyboard
  let dragLook = null;
  function look(dx, dy) {
    if (Math.abs(dx) > 400 || Math.abs(dy) > 400) return; // a known browser hiccup
    const k = 0.0021 * opt.sens;
    w.yaw += dx * k;
    w.pitch = clamp(w.pitch - dy * k, -1.55, 1.55);
  }
  function button(b, isDown) {
    if (b === 0) (isDown ? useDown : useUp)();
    else if (b === 1) { if (isDown) pickItem(); }
    else if (b === 2) { if (!isDown) { breaking = 0; return; } if (running()) { const id = S.drag ? S.drag.partId : pickNear()?.id; if (S.drag) letGo(); if (id !== undefined) freeze(id); return; } if (stepBack()) return; breakIt(); breaking = performance.now() + 380; }
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (w.on && w.state === 'edit' && e.button === 0) { const hit = view.pickObject(e.offsetX, e.offsetY); if (hit) api.select(hit.id); else closeEdit(); return; }
    if (!w.on || w.state !== 'play') return;
    if (w.free) { dragLook = { b: e.button, moved: 0 }; canvas.setPointerCapture(e.pointerId); return; }
  });
  // mousedown, not pointerdown: a second button pressed while the first is held only shows up here
  canvas.addEventListener('mousedown', (e) => { if (!w.on || w.state !== 'play' || w.free) return; e.preventDefault(); if (document.pointerLockElement) button(e.button, true); });
  document.addEventListener('mouseup', (e) => {
    if (!w.on || w.state !== 'play') return;
    if (w.free) { if (dragLook && dragLook.moved < 5) { button(dragLook.b, true); button(dragLook.b, false); } dragLook = null; return; }
    button(e.button, false);
  });
  document.addEventListener('mousemove', (e) => {
    if (!w.on || w.state !== 'play') return;
    if (spin) { spinBy(e.movementX, e.movementY); return; }
    if (w.free) { if (dragLook) { dragLook.moved += Math.abs(e.movementX) + Math.abs(e.movementY); if (dragLook.moved >= 5) look(-e.movementX * 1.4, -e.movementY * 1.4); } return; }
    if (document.pointerLockElement) look(e.movementX, e.movementY);
  });
  canvas.addEventListener('wheel', (e) => {
    if (!w.on || w.state !== 'play') return;
    e.preventDefault();
    const d = Math.sign(e.deltaY || e.deltaX); // with Shift some systems scroll sideways
    if (!d) return;
    if (running()) { if (S.drag && press) press.dist = clamp(press.dist - d * 8, 25, 400); else turnMotor(-d, 5); }
    else if (S.carry) turn('roll', d);
    else if (!S.blockDraft) setSlot(w.slot + d);
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (w.on && w.state === 'edit') {
      const typing = e.target.matches?.('input:not([type=checkbox]), select');
      if (e.code === 'Escape' || (e.code === 'KeyF' && !typing && !e.ctrlKey)) { e.preventDefault(); closeEdit(); }
      else if (e.code === 'Enter' && typing) e.target.blur();
      else if ((e.ctrlKey || e.metaKey) && !typing && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? api.redo() : api.undo(); }
      return;
    }
    if (!w.on || e.target.matches?.('input:not([type=checkbox]):not([type=range]), select, textarea') || !$('projDialog').hidden) return;
    const c = e.code;
    if (w.state === 'inv') {
      if (c === 'KeyE') { e.preventDefault(); play(); }
      else if (c === 'Escape') setState('menu');
      else if (/^Digit[1-9]$/.test(c)) { const b = $('wItems').querySelector('button[data-key]:hover') || document.activeElement?.closest?.('button[data-key]'); if (b) take(b.dataset.key, +c[5] - 1); }
      return;
    }
    if (w.state === 'chal' && c === 'Escape') { setState('menu'); return; }
    if (w.state !== 'play') return;
    if (c === 'Escape') { setState('menu'); return; } // only seen when the mouse is not locked
    if (e.ctrlKey || e.metaKey) { if (c === 'KeyZ' || c === 'KeyY') { e.preventDefault(); c === 'KeyY' || e.shiftKey ? api.redo() : api.undo(); useItem(); } return; }
    if (['Space', 'Tab', 'Quote', 'Slash', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'].includes(c)) e.preventDefault();
    if (running() && byKey(c)) { w.keys.add(c); return; }
    if (!e.repeat) {
      const now = performance.now();
      if (c === 'Space') { if (now - lastSpace < 300) { w.fly = !w.fly; w.vel.z = 0; lastSpace = 0; api.toast(w.fly ? 'Voli: Spazio sale, Shift scende. Due colpi di Spazio per tornare a terra.' : 'Di nuovo a terra.'); } else lastSpace = now; }
      if (c === 'KeyW') { if (now - lastW < 280) w.sprint = true; lastW = now; }
      if (/^Digit[1-9]$/.test(c)) { const i = +c[5] - 1; if (!running()) setSlot(i); else if (i < api.motors().length) { w.motor = i; drawMotors(); } }
      else if (c === 'KeyE' && !running()) openInv();
      else if (c === 'KeyP') toggleRun();
      else if (c === 'KeyX' && running()) setSlow(S.speed === 1);
      else if (c === 'KeyR' && !running()) { spin = { x: 0, y: 0, used: false, t: now, dir: e.shiftKey ? -1 : 1 } }
      else if (c === 'KeyT' && !running()) turn('tilt', e.shiftKey ? -1 : 1);
      else if (S.carry && c.startsWith('Arrow')) { turn(c === 'ArrowLeft' || c === 'ArrowRight' ? 'yaw' : 'tilt', c === 'ArrowRight' || c === 'ArrowUp' ? 1 : -1); return; }
      else if ((c === 'KeyF' || c === 'Enter') && S.stringDraft) { const n = count(); api.finishString(); useItem(); if (count() !== n) { afterBuild(n); strung(); } drawTip(); }
      else if (c === 'KeyF') openEdit();
      else if (c === 'KeyG' && !running()) { if (S.carry) dropIt(); else take3d(); }
      else if (c === 'KeyV' && !running() && !S.carry) take3d(true);
      else if (c === 'KeyZ' && !running()) { if (!stepBack()) { api.undo(); useItem(); } }
      else if (c === 'KeyC') goHome();
      else if (c === 'KeyM') { opt.sound = !opt.sound; save(); api.toast(opt.sound ? 'Suoni accesi.' : 'Suoni spenti.'); }
      else if (c === 'KeyH') { opt.quests = opt.quests < 0 || opt.quests >= QUESTS.length ? 0 : -1; $('wQuest').dataset.i = ''; save(); }
    }
    if (S.carry && c.startsWith('Arrow')) return;
    w.keys.add(c);
  });
  window.addEventListener('keyup', (e) => {
    w.keys.delete(e.code);
    if (e.code === 'KeyR' && spin) { const s = spin; spin = null; cues.hold(null); if (!s.used && w.on && w.state === 'play') turn('yaw', s.dir); }
  });
  window.addEventListener('blur', () => { w.keys.clear(); breaking = 0; spin = null; cues.hold(null); });

  // ---------------------------------------------------------------- menu
  $('wPlay').onclick = play;
  $('wNew').onclick = () => { api.newProject(); goHome(); play(); };
  $('wLoad').onclick = api.openProjects;
  $('wSfide').onclick = openChallenges;
  $('wChalClose').onclick = () => setState('menu');
  $('wAgain').onclick = () => { beginChallenge(game.now); play(); };
  $('wCad').onclick = () => leave();
  $('wInvClose').onclick = play;
  document.querySelectorAll('#wMenu [data-ex]').forEach((b) => (b.onclick = () => { api.example(+b.dataset.ex); goHome(); play(); }));
  $('wSens').value = opt.sens;
  $('wSens').oninput = (e) => { opt.sens = +e.target.value; save(); };

  function enter(menu = false) {
    if (w.on) return;
    if (running()) api.stopSim();
    api.cancelDrafts(); api.select(null);
    if (view.schema) api.toggleSchema();
    makeIcons();
    env ||= buildScenery();
    w.on = true; S.world = w;
    $('app').classList.add('inworld'); root.hidden = false;
    view.setFirstPerson(true);
    view.resize();
    view.scene.add(env.root, outline, patch, rope, crumbs, cues.root, game.root);
    $('wEditBody').appendChild($('inspSec'));
    view.hand = hand;
    try { localStorage.setItem('robotbuilder.mode', 'world'); } catch { /* ignore */ }
    goHome(); useItem(); holdItem(); drawBar(); drawTip();
    setState('menu');
    if (!menu) play();
  }
  function leave() {
    if (!w.on) return;
    if (running()) api.stopSim();
    unlock(); setState('menu');
    w.on = false; S.world = null;
    api.cancelDrafts(); api.setHover(null);
    env.root.removeFromParent(); outline.removeFromParent(); patch.removeFromParent(); rope.removeFromParent(); cues.root.removeFromParent(); game.root.removeFromParent(); S.toy = null; noise.tick(null, [], false, 1);
    document.querySelector('.tabpane[data-pane="props"]').appendChild($('inspSec')); crumbs.removeFromParent();
    view.hand = null;
    view.setFirstPerson(false);
    root.hidden = true; $('app').classList.remove('inworld');
    view.resize();
    canvas.style.cursor = '';
    try { localStorage.setItem('robotbuilder.mode', 'cad'); } catch { /* ignore */ }
    api.left();
  }

  let wasRun = false, motorT = 0;
  let lastTick = 0;
  function tick(dt, now) {
    if (running() !== wasRun) { wasRun = running(); modeChanged(); }
    if (w.state === 'play') {
      // real time in small steps, so a slow computer walks as fast as a quick one
      const real = Math.min(0.3, (now - lastTick) / 1000), n = Math.max(1, Math.ceil(real / 0.025));
      for (let i = 0; i < n; i++) movePlayer(real / n);
      if (breaking && now > breaking) { breakIt(); breaking = now + 240; }
      const q = (w.keys.has('KeyE') ? 1 : 0) - (w.keys.has('KeyQ') ? 1 : 0);
      if (running() && q) turnMotor(q, 75, dt);
      if (running() && !S.paused) drive(dt);
    }
    lastTick = now;
    placeCamera();
    env.tick(now, view.camera.position);
    // the light follows you, on a coarse grid so shadows do not shimmer
    const gx = Math.round(w.pos.x / 40) * 40, gy = Math.round(w.pos.y / 40) * 40;
    view.sun.position.set(gx - 150, gy - 260, 380); view.sun.target.position.set(gx, gy, 0); view.sun.target.updateMatrixWorld();
    if (w.state === 'play' && now - ghostT > 33) {
      ghostT = now;
      showAim();
      if (running()) { if (S.drag && press) { S.drag.target.copy(view.camera.position).addScaledVector(aimVec(), press.dist).multiplyScalar(0.001); if (S.drag.target.z < FLOOR.z / 1000) S.drag.target.z = FLOOR.z / 1000; } }
      else if (S.carry) api.carry.update(cx(), cy());
      else if (S.blockDraft) { if (press && now - press.t > 160) api.dragBlock(cx(), cy()); }
      else if (S.tool !== 'select') api.updateGhost(cx(), cy());
    }
    noise.tick(running() ? S.sim : null, running() ? S.doc.parts.filter((p) => p.toy) : [], opt.sound && w.state === 'play' && !S.paused, S.speed);
    if (running() && now - motorT > 60) { motorT = now; drawMotors(); }
    rope.visible = !!(S.drag?.point && running());
    if (rope.visible) { const a = rope.geometry.attributes.position, p = S.drag.point, q = S.drag.target; a.setXYZ(0, p.x * 1000, p.y * 1000, p.z * 1000); a.setXYZ(1, q.x * 1000, q.y * 1000, q.z * 1000); a.needsUpdate = true; }
    // while R is held the two rings show what the mouse will do
    if (spin && now - spin.t > 160) { const p = turning(), q = p && extent(p); if (q) cues.hold(q.at, q.r, tiltAxis()); }
    cues.tick(dt, now, view.camera.position);
    if (!running()) view.tickMotion(dt);
    // running widens the view a little
    const fov = 72 + (w.sprint && Math.hypot(w.vel.x, w.vel.y) > 60 ? 7 : 0);
    if (Math.abs(view.persp.fov - fov) > 0.05) { view.persp.fov += (fov - view.persp.fov) * (1 - Math.exp(-dt * 9)); view.persp.updateProjectionMatrix(); }
    tickQuests(now);
    tickCrumbs(dt);
    swing = Math.max(0, swing - dt * 5);
    if (hand.held) {
      const a = Math.sin(swing * Math.PI);
      hand.camera.aspect = view.persp.aspect; hand.camera.updateProjectionMatrix();
      const x = Math.min(5.6, 3.6 * hand.camera.aspect);
      hand.held.visible = w.state === 'play' && !S.carry;
      hand.held.position.set(x - a * 1.6, 11 + a * 1.6, -3.5 + a * 0.6 + Math.abs(Math.sin(w.bob * 0.5)) * 0.18);
      hand.held.rotation.x = -a * 0.7;
    }
  }
  return Object.assign(w, { enter, leave, tick, goHome, respawn: goHome, setSlot, take, toggleRun, play, button, look, turn, bar });
}
