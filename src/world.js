// World mode: the same design, built from the inside. You walk (or fly) around a meadow in
// first person and use what you hold where the crosshair points, with the controls everybody
// knows from block-building games. All the building logic is the editor's own: this file only
// moves the player, aims from the centre of the screen and draws the game interface.
import { THREE } from './scene.js';
import { buildScenery, treeBoxes } from './scenery.js';
import { groundAt, WORLD_EDGE } from './terrain.js';
import {
  P, FLOOR, BLOCK_COLORS, SERVO_MODELS, PULLEY_SIZES, PIN_LABEL, STRING_LABEL, stringLabel, RODS, BEAM_COLORS, isBeam, isBlock, isServo, solidBox, holeWorld, docBounds, fam, NVEC,
  findById, partLabel, pinMembers, mountOf, shaftMembers, servoSpec, TOYS, WHEELS, GEARS, gearAt, motorName, wheelAt, toyPart, magnetPart, rampPart, rampSteps, onePiece, passing,
} from './model.js';
import { carveCell, extract, sceneTree } from './ops.js';
import { pictures } from './pictures.js';
import { createGarage } from './garage.js';
import { park } from './park.js';
import { createCues } from './cues.js';
import { CHALLENGES, challengeDoc } from './challenges.js';
import { createNoise, createGame, result, starsOf, ICE } from './play.js';
import { createGuide, itemFor } from './guide.js';
import { createRide } from './driver.js';
import { PLANS, SOLUTIONS, planDoc } from './plans.js';
import { stringRoute } from './physics.js';
import { mirror } from './look.js';
import { soft, rod, once } from './shapes.js';
import { createTouch, forTouch, buttonsOf } from './touch.js';
import { createDust, GRASS } from './dust.js';
import { Rod } from './rods.js';

const LS = 'robotbuilder.world.v1';
const BODY = { r: 4.6, h: 27, eye: 24 }; // the player, in mm: about three holes tall
const COLOR_NAME = { '#c9ced6': 'grigio', '#d8342c': 'rosso', '#f2b51c': 'giallo', '#2a6fdb': 'blu', '#3c9a4a': 'verde', '#ee7a1a': 'arancio', '#8a4fd0': 'viola', '#2b2f36': 'nero' };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const short = (a) => Math.atan2(Math.sin(a), Math.cos(a)); // an angle, the short way round

// ------------------------------------------------------------------ things you can hold
const block = (color) => ({ key: 'block:' + color, tool: 'block', color, name: `Blocco ${COLOR_NAME[color] || ''}`.trim(), tip: 'Clic lo posa, tenendo premuto lo allunghi', act: 'posa, tieni premuto per allungare' });
const pin = (type, tip, act) => ({ key: 'pin:' + type, tool: 'pin', pinType: type, name: PIN_LABEL[type], tip, act });
const servo = (m) => ({ key: 'servo:' + m, tool: 'servo', model: m, name: motorName({ model: m }), tip: SERVO_MODELS[m].spin ? 'Gira senza fermarsi: mettici una ruota sull\'albero' : 'Va a un angolo e ci resta. Clic a terra o su un pezzo lo monta, R e T lo girano', act: 'monta' });
const rim = (n) => ({ key: 'rim:' + n, tool: 'block', rim: n, name: 'Ruota ' + WHEELS[n], tip: 'Sull\'albero di un motore gira con lui, su un foro gira libera. Tieni premuto e tira per farla più grande', act: 'posa, tieni premuto per ingrandirla' });
const gear = (n) => ({ key: 'gear:' + n, tool: 'block', rim: n, gear: true, name: 'Ingranaggio ' + GEARS[n], tip: 'Vicino a un altro prende da solo la misura che ingrana. Uno piccolo che ne muove uno grande dà più forza, al contrario più velocità', act: 'posa, tieni premuto per ingrandirlo' });
const pulley = ([r, t]) => ({ key: 'pulley:' + r, tool: 'pulley', r, name: 'Puleggia ' + t, tip: 'Clic su un foro, un albero o una ruota. Tieni premuto e guarda in su per ingrandirla', act: 'monta su un foro' });
const toy = (k) => ({ key: 'toy:' + k, tool: 'block', toy: k, name: TOYS[k].name, tip: 'Resta libera: nella prova la puoi spingere, alzare o buttare giù', act: 'posa' });
const magnet = { key: 'magnet', tool: 'block', toy: 'magnet', name: 'Calamita', tip: 'Nella prova V la accende e la spegne: attira casse, palle e birilli e li tiene', act: 'attacca' };
const ramp = { key: 'ramp', tool: 'block', toy: 'ramp', name: 'Rampa', tip: 'Sale nella direzione in cui guardi. Con F cambi lunghezza e altezza', act: 'posa, sale davanti a te' };
const CATALOG = [
  ['Blocchi', BLOCK_COLORS.map(block)],
  ['Travi e perni', [
    { key: 'beam', tool: 'beam', name: 'Trave', tip: 'Clic dove inizia, clic dove finisce. Resta fissata', act: 'comincia da qui' },
    pin('hinge', 'Clic su un foro: da lì il pezzo può girare', 'rendi girevole questo foro'), pin('weld', 'Clic su un foro: i pezzi restano bloccati', 'blocca questo foro'), pin('servo', 'Clic su un foro: un motore generico', 'metti un motore in questo foro')]],
  ['Ruote', Object.keys(WHEELS).map(Number).map(rim)],
  ['Ingranaggi', Object.keys(GEARS).map(Number).map(gear)],
  ['Motori', [...Object.keys(SERVO_MODELS).map(servo), { key: 'winch', tool: 'winch', name: 'Verricello', tip: 'Su un pezzo o su un motore. Poi il filo: tira quello che ci leghi, o fa girare una puleggia', act: 'monta' }, magnet]],
  ['Fili, molle e pulegge', [
    { key: 'string', tool: 'string', kind: 'string', name: 'Filo', tip: 'Clic sui punti in ordine, F per finire. Se torni sulla prima puleggia si chiude a cinghia', act: 'comincia da qui' },
    { key: 'elastic', tool: 'string', kind: 'elastic', name: 'Elastico', tip: 'Clic sui punti in ordine, F per finire', act: 'comincia da qui' },
    { key: 'spring', tool: 'string', kind: 'spring', name: 'Molla', tip: 'Clic su un punto, clic su un altro. Spinge se la schiacci, tira se la allunghi', act: 'comincia da qui' },
    { key: 'piston', tool: 'string', kind: 'piston', name: 'Pistone', tip: 'Clic su un punto, clic su un altro. Nella prova un tasto lo allunga e uno lo accorcia', act: 'comincia da qui' }, ...PULLEY_SIZES.map(pulley)]],
  ['Parco giochi', [...Object.keys(TOYS).map(toy), ramp]],
];
// the hand is always there, in the last place of the bar
const HAND = 9, ITEMS = new Map([...CATALOG.flatMap(([, l]) => l), { key: 'hand', tool: 'select', name: 'Mano', act: 'prendi' }].map((i) => [i.key, i]));
const OLD_BAR = ['block:#c9ced6', 'block:#d8342c', 'beam', 'pin:hinge', 'servo:SG90', 'servo:MG996R', 'pulley:6', 'string', 'hand'];
const DEFAULT_BAR = ['block:#c9ced6', 'block:#d8342c', 'beam', 'pin:hinge', 'servo:SG90', 'servo:N20', 'rim:5', 'string', 'magnet', 'hand'];

export function createWorld(api) {
  const { S, view, $ } = api;
  const canvas = view.renderer.domElement;
  const root = $('world');
  const saved = (() => { try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { return {}; } })();
  if (saved.bar?.join() === OLD_BAR.join()) saved.bar = null; // never touched: the new one has wheels
  const bar = DEFAULT_BAR.map((k, i) => (i !== HAND && saved.bar?.[i] !== 'hand' && ITEMS.has(saved.bar?.[i]) ? saved.bar[i] : k));
  const opt = { sens: saved.sens > 0 ? saved.sens : 1, sound: saved.sound !== false, look: ['alta', 'media', 'bassa'].includes(saved.look) ? saved.look : 'auto', quests: saved.quests >= 5 ? 99 : saved.quests ?? 0, guided: !!saved.guided };
  const save = () => { try { localStorage.setItem(LS, JSON.stringify({ bar, ...opt })); } catch { /* storage blocked */ } };

  const w = {
    on: false, state: 'menu', slot: 0, last: 0, step: null, motor: 0, free: false,
    pos: new THREE.Vector3(0, -170, FLOOR.z), vel: new THREE.Vector3(), yaw: 0, pitch: 0, eye: BODY.eye,
    ground: false, fly: false, sprint: false, keys: new Set(), bob: 0, dip: 0, walked: 0,
  };
  let env = null, aim = null, lastAim = null, lastSpace = 0, lastW = 0, press = null, breaking = 0, ghostT = 0, swing = 0, placed = 0, turned = false, spunOne = false, ownUnlock = false;
  let spin = null, spun = null, newFrom = 0; // R held down; the piece being turned where it stands; first id of what is being placed
  const cues = createCues();
  const shift = () => w.turbo || w.keys.has('ShiftLeft') || w.keys.has('ShiftRight');
  // Where you point: the middle of the view, or the finger that is touching something.
  let finger = null;
  const cx = () => (finger ? finger.x : view.size.w / 2), cy = () => (finger ? finger.y : view.size.h / 2);
  const say = (t) => (w.touch ? forTouch(t) : t);
  const growing = () => S.stringDraft?.grow; // a string that goes on from one of its ends: until it is done you hold the cord
  const item = () => ITEMS.get(w.step) || (growing() && ITEMS.get(S.stringDraft.kind)) || ITEMS.get(bar[w.slot]); // while a guide is open: what the next piece needs
  const running = () => S.mode === 'run';
  const handy = () => !w.step && w.slot === HAND && !growing(); // the bare hand: it takes, and never breaks anything
  const place = () => (w.slot === HAND ? w.last : w.slot); // where a new item goes in the bar: not over the hand

  // ---------------------------------------------------------------- sounds, made on the spot
  let ac = null;
  const noise = createNoise(() => ac);
  let grit = null, out = null;
  // tones: [from Hz, to Hz, seconds, loudness, wave]; hits: [loudness, seconds, low-pass Hz], a dab of noise
  const TONES = {
    place: [[190, 95, 0.09, 0.2, 'triangle']], pick: [[520, 760, 0.07, 0.05, 'sine']], pop: [[300, 900, 0.1, 0.08, 'sine']], done: [[660, 990, 0.24, 0.07, 'triangle']],
    stick: [[240, 130, 0.1, 0.2, 'triangle'], [620, 930, 0.12, 0.05, 'sine']], turn: [[380, 460, 0.045, 0.07, 'triangle']], clunk: [[170, 110, 0.07, 0.16, 'square'], [120, 80, 0.12, 0.14, 'triangle']], ice: [[1500, 2300, 0.2, 0.05, 'sine']],
    slow: [[520, 170, 0.3, 0.07, 'sine']], fast: [[170, 520, 0.2, 0.07, 'sine']], no: [[170, 120, 0.11, 0.12, 'triangle']], undo: [[540, 300, 0.09, 0.07, 'sine']], click: [[640, 560, 0.035, 0.05, 'triangle']],
    break: [[150, 60, 0.12, 0.14, 'triangle']], step: [], land: [[95, 55, 0.09, 0.16, 'sine']],
  };
  const HITS = { place: [0.3, 0.05, 2600], stick: [0.3, 0.05, 2600], break: [0.42, 0.13, 1500], step: [0.05, 0.07, 900], land: [0.16, 0.11, 700] };
  function sound(kind, late = 0, note = 0) {
    if (!opt.sound) return;
    try {
      ac ||= new AudioContext();
      if (ac.state === 'suspended') ac.resume();
      if (!out) { out = ac.createDynamicsCompressor(); out.connect(ac.destination); }
      // the same noise twice is never quite the same
      const t = ac.currentTime + late, vary = note ? 1 : 0.94 + Math.random() * 0.12;
      for (const [f0, f1, dur, vol, type] of note ? [[note, note * 1.005, 0.32, 0.09, 'triangle']] : TONES[kind] || TONES.no) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f0 * vary, t); o.frequency.exponentialRampToValueAtTime(f1 * vary, t + dur);
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + dur);
      }
      if (!note && HITS[kind]) {
        if (!grit) { grit = ac.createBuffer(1, ac.sampleRate * 0.2, ac.sampleRate); const d = grit.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
        const [vol, dur, cut] = HITS[kind], b = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
        b.buffer = grit; b.playbackRate.value = vary; f.type = 'lowpass'; f.frequency.value = cut * vary;
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
        b.connect(f); f.connect(g); g.connect(out); b.start(t, Math.random() * 0.05, dur);
      }
    } catch { /* no audio here */ }
  }

  // ---------------------------------------------------------------- crumbs, dust and sparks
  const dust = createDust({ S, view }), burst = dust.burst;

  // ---------------------------------------------------------------- challenges
  const game = createGame({ S, view, panel: $('wQuest'), moveSet: api.moveSet, say: (t) => say(t), onWin() {
    [660, 880, 990, 1320].forEach((f, i) => sound('note', i * 0.13, f));
    const at = view.camera.position.clone().addScaledVector(aimVec(), 60);
    for (const c of ['#ffd24a', '#e0453a', '#3d8bff', '#46c26a', '#ffffff']) burst(at, c, 16);
  }, onGate() { sound('note', 0, 880); sound('note', 0.1, 1175); } });
  const guide = createGuide({ S, view, pushUndo: api.pushUndo, commit: api.commit });
  const ride = createRide({ S, view, moveSet: api.moveSet });
  const garage = createGarage(api.store);
  // pieces that belong to a challenge stay as they are
  function locked(o) {
    if (!o?.fixed) return false;
    api.toast('Questo fa parte della sfida: costruisci la tua macchina attorno.');
    sound('no');
    return true;
  }

  // outline of the cell or the piece you are looking at
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x101216, transparent: true, opacity: 0.85 }));
  outline.raycast = () => {};
  outline.visible = false;
  // with the bare hand: a white frame around the whole piece it would take, seen through the others
  const frame = new THREE.LineSegments(outline.geometry, new THREE.LineBasicMaterial({ color: new THREE.Color(1.6, 1.6, 1.6), transparent: true, opacity: 0.95, depthTest: false }));
  frame.raycast = () => {}; frame.visible = false; frame.renderOrder = 9;
  function frameOn(o) {
    if (isBeam(o)) {
      const v = (q) => new THREE.Vector3(q.x, q.y, q.z), a = v(holeWorld(o, 0)), b = v(holeWorld({ ...o, holes: 2 }, 1)), n = new THREE.Vector3(...NVEC[fam(o)]), d = b.sub(a).normalize();
      frame.position.copy(a).addScaledVector(d, ((o.holes - 1) * P) / 2);
      frame.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(d, n.clone().cross(d), n));
      frame.scale.set(o.holes * P + 0.6, P + 0.6, P + 0.6);
    } else {
      const b = solidBox(o);
      frame.position.set(...b.min.map((v, k) => (v + b.max[k]) / 2)); frame.quaternion.identity(); frame.scale.set(...b.min.map((v, k) => b.max[k] - v + 0.6));
    }
  }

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
    const std = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.36 });
    let size = 10;
    if (it.toy) {
      const p = it.toy === 'magnet' ? magnetPart([0, 0, 0]) : it.toy === 'ramp' ? rampPart([0, 0, 0], [8, 6, 4], [1, 0, 0]) : toyPart(it.toy, [0, 0, 0]), q = view.partMesh(p).g;
      q.position.set(...p.s.map((v) => (-(v - 1) * P) / 2)); g.add(q); size = Math.max(...p.s) * P * (it.toy === 'ramp' ? 1.35 : 1.25);
    } else if (it.gear) { g.add(view.gearMeshes(it.rim, 1, gearAt('y', 0, 0, 0, it.rim).color).g); size = it.rim * P * 1.2; }
    else if (it.rim) { g.add(view.rimMeshes(it.rim, 1, wheelAt('y', 0, 0, 0, it.rim).color).g); size = it.rim * P * 1.2; }
    else if (it.tool === 'block') {
      g.add(new THREE.Mesh(view.blockGeometry([1, 1, 1]), view.blockMaterial(it.color))); size = 9.5;
    } else if (it.tool === 'beam') {
      const m = new THREE.Mesh(view.beamGeometry(4), std(BEAM_COLORS[0])); m.position.x = -12; g.add(m); size = 23;
    } else if (it.tool === 'servo') {
      const sm = view.servoMeshes({ type: 'servo', model: it.model, x: 0, z: 0, layer: 0, angle: 0 });
      g.add(sm.body, sm.horn); size = servoSpec(it).body[0] * 1.3; sm.body.parent.children.forEach((c) => { c.position.y -= servoSpec(it).body[2] / 2; });
    } else if (it.tool === 'pulley' || it.tool === 'winch') { const r = it.r || 8; g.add(view.wheelMesh({ id: -1, r }, it.tool)); size = r * 2.7; }
    else if (it.tool === 'pin') { g.add(view.pinMesh({ id: -1, type: it.pinType }, 15).g); size = it.pinType === 'servo' ? 22 : 15; }
    else if (RODS[it.kind]) { const r = new Rod(g, it.kind); r.lay([-13, 0, 0], [13, 0, 0], it.kind === 'piston' ? 20 : 26); size = 26; }
    else if (it.tool === 'string') {
      const pts = [], el = it.kind === 'elastic';
      for (let i = 0; i <= 120; i++) { const t = i / 120, a = t * Math.PI * (el ? 16 : 10); pts.push(el ? new THREE.Vector3(Math.cos(a) * 2.4, Math.sin(a) * 2.4, (t - 0.5) * 17) : new THREE.Vector3(Math.cos(a) * 6.2, (t - 0.5) * 8, Math.sin(a) * 6.2)); }
      g.add(new THREE.Mesh(once(`coil ${el}`, () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 260, el ? 0.55 : 0.75, 6)), std(el ? '#2f9e44' : '#e8590c')));
      if (!el) g.add(new THREE.Mesh(rod(5.4, 5.4, 11, 20), std('#d9b98a')));
      size = 17;
    } else { // the hand: a work glove
      const add = (w, d, h, x, z, color = '#f2b51c', lean = 0) => { const m = new THREE.Mesh(soft(w, d, h, 0.7), std(color)); m.position.set(x, 0, z); m.rotation.y = lean; g.add(m); };
      add(13, 5.4, 12, 0, 0); add(10.6, 6.2, 5, 0, -8, '#2b2f36');
      [8, 10, 9.4, 7].forEach((h, i) => add(2.9, 4.6, h, -4.95 + i * 3.3, 5.6 + h / 2));
      add(3.2, 4.6, 9.5, -8.3, 1.6, '#f2b51c', -0.6);
      size = 24;
    }
    g.userData.size = size;
    return g;
  }
  // The box around a model once it is turned by `turn`, from its actual corners.
  function spread(m, turn = new THREE.Matrix4()) {
    const b = new THREE.Box3(), v = new THREE.Vector3(), M = new THREE.Matrix4();
    m.updateMatrixWorld(true);
    m.traverse((q) => {
      const a = q.isMesh && !q.isInstancedMesh && q.visible && q.geometry.attributes.position;
      if (!a) return;
      M.multiplyMatrices(turn, q.matrixWorld);
      for (let i = 0, d = Math.max(1, Math.floor(a.count / 1500)); i < a.count; i += d) b.expandByPoint(v.fromBufferAttribute(a, i).applyMatrix4(M));
    });
    return b;
  }
  const lights = (day) => { const h = new THREE.HemisphereLight(day ? 0xb9d6ff : 0xffffff, day ? 0x8b9466 : 0x8890a0, day ? 1.5 : 2.4), d = new THREE.DirectionalLight(day ? 0xffe6bf : 0xffffff, day ? 2.6 : 1.8); h.position.set(0, 0, 1); d.position.set(-2, -3, 4); return [h, d]; };
  const icons = new Map();
  function makeIcons() {
    if (icons.size) return;
    const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    r.setSize(96, 96);
    const sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-0.62, 0.62, 0.62, -0.62, -20, 20);
    sc.add(...lights()); sc.environment = mirror(r); sc.environmentIntensity = 0.4;
    cam.up.set(0, 0, 1); cam.position.set(-0.75, -1, 0.72); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
    for (const it of ITEMS.values()) {
      const m = itemModel(it), g = new THREE.Group(), view2 = new THREE.Matrix4().extractRotation(cam.matrixWorldInverse);
      if (it.tool === 'beam') m.rotation.y = -0.35;
      // as large as fits its square, measured on the model as the camera sees it
      const b = spread(m, view2), k = (0.56 * (it.rim ? 0.62 + it.rim * 0.055 : 1)) / Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * 2;
      m.position.sub(b.getCenter(new THREE.Vector3()).applyMatrix4(view2.clone().invert()));
      g.add(m); g.scale.setScalar(k);
      sc.add(g); r.render(sc, cam); sc.remove(g);
      icons.set(it.key, r.domElement.toDataURL());
    }
    r.dispose(); r.forceContextLoss();
  }
  // the hand has a scene of its own, drawn last so it never sinks into a wall
  const hand = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(50, 1, 0.1, 100), held: null, key: '', up: 1, sx: 0, sy: 0 };
  hand.scene.add(...lights(true));
  hand.camera.up.set(0, 0, 1); hand.camera.lookAt(0, 1, 0);
  function holdItem() {
    if (hand.held) hand.scene.remove(hand.held);
    hand.held = null;
    if (running()) return;
    const it = item(), m = itemModel(it), g = new THREE.Group(), n = new THREE.Group(), b = spread(m), s = b.getSize(new THREE.Vector3());
    m.position.sub(b.getCenter(new THREE.Vector3()));
    n.add(m); n.scale.setScalar(2.1 / Math.max(s.length() * 0.75, s.x, s.z));
    n.rotation.z = -0.5;
    g.add(n); hand.scene.add(g); hand.held = g;
    if (hand.key !== it.key) { hand.key = it.key; hand.up = 0; }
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
        if (still && p.ramp) { for (const b of rampSteps(p)) if (near(b)) out.push(b); continue; }
        const far = isBeam(p) ? p.holes * P : isBlock(p) ? Math.hypot(...p.s) * P : 60;
        if (o.position.distanceTo(w.pos) > far + 60) continue;
        if (still) { const b = solidBox(p), d = [o.position.x - p.c[0], o.position.y - p.c[1], o.position.z - p.c[2]]; out.push({ min: b.min.map((v, k) => v + d[k]), max: b.max.map((v, k) => v + d[k]) }); continue; }
        const cells = [];
        if (isBeam(p)) for (let i = 0; i < p.holes; i++) cells.push([i * P, 0, 0]);
        else if (isBlock(p)) for (let i = 0; i < p.s[0]; i++) for (let j = 0; j < p.s[1]; j++) for (let k = 0; k < p.s[2]; k++) cells.push([i * P, j * P, k * P]);
        else { const h = servoSpec(p)?.body || [22, 12, 22]; for (let k = 1; k * P < h[2] + P; k++) cells.push([0, k * P, 0]); }
        for (const c of cells) { const b = cell(new THREE.Vector3(...c).applyQuaternion(o.quaternion).add(o.position), 3.6); if (near(b)) out.push(b); }
      } else if (isBeam(p)) { for (let i = 0; i < p.holes; i++) { const b = cell(holeWorld(p, i), 3.6); if (near(b)) out.push(b); } }
      else if (p.ramp) { for (const b of rampSteps(p)) if (near(b)) out.push(b); }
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
    const K = w.keys, f = touch.stick.y + (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0), r = touch.stick.x + (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0);
    if (f <= 0) w.sprint = false;
    if (touch.stick.far) w.sprint = true;
    const sneak = K.has('ShiftLeft') || K.has('ShiftRight');
    const speed = w.fly ? (w.sprint ? 330 : 165) : (w.sprint ? 150 : sneak ? 34 : 88);
    const L = Math.max(1, Math.hypot(f, r)), s = Math.sin(w.yaw), c = Math.cos(w.yaw);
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
    const d = w.vel.z * dt, fall = w.vel.z, air = !w.ground;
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
        if (air && fall < -70) { w.dip = Math.min(5, -fall * 0.022); sound('land'); dust.puff({ x: p.x, y: p.y, z: p.z }, { n: Math.min(16, Math.round(-fall / 14)), out: 34, up: 12, spread: 7, color: GRASS }); }
        if (w.fly && sneak) w.fly = false;
      } else p.z -= d;
      w.vel.z = 0;
    } else if (!free) p.z = Math.max(p.z, floorZ(p));
    p.x = clamp(p.x, WORLD_EDGE.x0, WORLD_EDGE.x1); p.y = clamp(p.y, WORLD_EDGE.y0, WORLD_EDGE.y1); p.z = Math.min(p.z, 620);
    const run = Math.hypot(p.x - was.x, p.y - was.y);
    w.walked += run;
    if (w.ground) { const b = w.bob; w.bob += run * 0.075; if (!sneak && Math.floor(b / Math.PI) !== Math.floor(w.bob / Math.PI)) { sound('step'); if (w.sprint && p.z < floorZ(p) + 0.5) dust.puff({ x: p.x, y: p.y, z: p.z }, { n: 3, out: 14, up: 14, size: 1, color: GRASS }); } }
    else w.bob += (Math.round(w.bob / Math.PI) * Math.PI - w.bob) * (1 - Math.exp(-dt * 8));
    w.dip *= Math.exp(-dt * 11);
    // the eye glides over steps instead of jerking
    w.eye += (p.z - was.z > 0 && p.z - was.z < P + 1 && w.ground ? -(p.z - was.z) : 0);
    w.eye += (BODY.eye - (sneak && !w.fly ? 4 : 0) - w.eye) * (1 - Math.exp(-dt * 13));
  }
  function placeCamera() {
    const cam = view.camera, cp = Math.cos(w.pitch), b = Math.sin(w.bob) * 0.5 - w.dip;
    cam.position.set(w.pos.x, w.pos.y, w.pos.z + w.eye + b);
    cam.lookAt(cam.position.x + Math.sin(w.yaw) * cp, cam.position.y + Math.cos(w.yaw) * cp, cam.position.z + Math.sin(w.pitch));
    cam.updateMatrixWorld();
  }
  // In front of the model, at a distance that shows it whole, looking at it.
  function goHome(box) {
    const h = game.now?.home, b = box?.min ? box : docBounds(S.doc);
    if (h && !box?.min) { w.vel.set(0, 0, 0); w.fly = false; w.pos.set(...h.from, FLOOR.z); w.pos.z = Math.max(FLOOR.z, floorZ(w.pos)); unstick(); face(h.look); return; }
    // an empty meadow: near enough to see what you are about to place, looking at the grass
    if (!b) { w.pos.set(0, -190, FLOOR.z); w.vel.set(0, 0, 0); w.fly = false; face([0, -92, FLOOR.z]); return; }
    const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
    const size = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2], game.now ? 170 : 60);
    w.pos.set(clamp(c[0] - size * 0.35, WORLD_EDGE.x0 + 20, WORLD_EDGE.x1 - 20), Math.max(b.min[1] - size * 0.85 - 25, WORLD_EDGE.y0 + 20), FLOOR.z);
    w.vel.set(0, 0, 0); w.fly = false;
    w.pos.z = Math.max(FLOOR.z, floorZ(w.pos));
    unstick();
    face(c);
  }
  function face(c) {
    const dx = c[0] - w.pos.x, dy = c[1] - w.pos.y, dz = c[2] - w.pos.z - BODY.eye;
    w.yaw = Math.atan2(dx, dy); w.pitch = clamp(Math.atan2(dz, Math.hypot(dx, dy)), -1, 1);
  }

  // ---------------------------------------------------------------- aiming
  function lookAt(x = cx(), y = cy()) {
    let hit = view.pickObject(x, y, handy() && !running());
    if (!running()) { // looking through a hole of a beam still means that beam
      const h = api.hoverTarget(x, y, { shafts: false }), eye = view.camera.position;
      if (h?.t === 'hole' && h.i >= 0 && hit?.id !== h.part.id) {
        const q = holeWorld(h.part, h.i), v = new THREE.Vector3(q.x, q.y, q.z), s = view.project(q);
        if ((!hit?.point || hit.point.distanceTo(eye) > v.distanceTo(eye) + P * 0.3) && Math.hypot(s.x - x, s.y - y) < (2.6 * view.size.h) / (1.45 * v.distanceTo(eye)) + 6) hit = { id: h.part.id, kind: 'part', point: v };
      }
    }
    if (!hit) return null;
    let f = findById(S.doc, hit.id);
    if (!f) return null;
    if (f.coll === 'pins' && !running() && item().tool !== 'pin') { // the pin in the middle of a wheel or of a gear means that wheel
      const m = pinMembers(S.doc, f.obj).find((q) => q.part?.wheel);
      if (m) { hit = { ...hit, id: m.part.id, kind: 'part' }; f = { obj: m.part, coll: 'parts' }; }
    }
    const o = f.obj;
    let name = o.name;
    if (!name) name = f.coll === 'parts' ? partLabel(o) : f.coll === 'pins' ? PIN_LABEL[o.type] : f.coll === 'pulleys' ? `Puleggia Ø ${o.r * 2}` : f.coll === 'winches' ? 'Verricello' : stringLabel(o);
    const a = { ...hit, coll: f.coll, obj: o, name };
    if (f.coll === 'parts' && isBlock(o) && !onePiece(o) && !o.fixed && hit.point && !running()) {
      const s = view.pickSurface(x, y);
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
    if (guide.open) return; // half a machine in the air is how it is meant to be
    const walk = (n, to) => { to.push(n.id); n.children.forEach((q) => walk(q, to)); return to; }, rolls = new Set(S.doc.parts.filter((p) => p.wheel && !p.gear).map((p) => p.id));
    // what stands on wheels does not fall
    for (const n of sceneTree(S.doc).loose) { const l = walk(n, []); if (!l.some((id) => rolls.has(id))) l.forEach((id) => loose.add(id)); }
  }
  function showAim() {
    const label = (t, cls = '') => { const el = $('wAim'); t = say(t); if (el.textContent !== t) el.textContent = t; el.className = 'waim ' + cls; };
    frame.visible = false;
    if (ride.on) { aim = null; label(''); drawTip(); return; }
    if (S.nodeDrag) { // a point of a string follows your eyes, once you look somewhere else
      const d = S.nodeDrag;
      aim = null; outline.visible = patch.visible = false; api.setHover(null);
      if (!d.moved && strayed(d) > 0.03) d.moved = true;
      api.updateNodeDrag(cx(), cy());
      label(d.text, d.bad ? 'bad' : d.warn ? 'warn' : d.cand ? 'ok' : '');
      drawTip();
      return;
    }
    if (spin && performance.now() - spin.t > 160) label(turning() || ready() || rimFree() ? 'Muovi il mouse: di lato gira, su e giù ribalta' : 'Guarda un pezzo per girarlo');
    if (S.carry) {
      const c = S.carry, to = c.link?.to;
      aim = null; outline.visible = patch.visible = false;
      cues.shadow(docBounds({ parts: c.parts, pulleys: c.wheels, winches: [] })); cues.stick(c.bad ? null : c.link);
      if (!spin) {
        if (c.bad) label(c.kind === 'wheel' && !c.socket ? 'Serve un foro libero' : 'Qui non ci sta', 'bad');
        else if (!to) label('In aria: nella prova cadrà', 'warn');
        else if (c.main.toy && !c.whole) label('Poggia qui, senza attaccarsi', 'ok');
        else if (c.rolls && to !== 'G') label('Poggia qui, sulle sue ruote', 'ok');
        else label(to === 'G' ? (c.whole || c.link.how === 'stand' || c.main.glue === false ? 'Poggia a terra' : 'Si fissa a terra') : c.link.how === 'shaft' ? 'Girerà col motore' : `Si attacca: ${(to.name || partLabel(to)).toLowerCase()}`, 'ok');
      }
      drawTip();
      return;
    }
    cues.shadow(null); cues.stick(null);
    aim = target();
    // the hand means the whole piece, and it does not have to be dead on it
    if (!aim && handy() && !running()) { const q = pickNear(), f = q && findById(S.doc, q.id); if (f) aim = { ...q, coll: f.coll, obj: f.obj, name: f.obj.name || partLabel(f.obj) }; }
    if (aim?.cell && handy()) delete aim.cell;
    { const on = handy() && !running() && aim?.coll === 'strings'; if (on || S.strand) api.aimStrand(on ? aim.id : null, aim?.point); }
    outline.visible = !!aim?.cell && !S.rimDraft;
    frame.visible = handy() && !running() && aim?.coll === 'parts' && !aim.obj.fixed;
    if (frame.visible) frameOn(aim.obj);
    if (aim?.cell) { outline.position.set(...aim.cell.map((v, k) => aim.obj.c[k] + v * P)); outline.scale.setScalar(P + 0.25); }
    if (!running()) api.setHover(aim && !aim.cell ? aim.id : null);
    if (aim && !running() && (aim.id !== looseFor || performance.now() - looseT > 800)) { looseFor = aim.id; looseT = performance.now(); findLoose(); }
    const falls = aim && !running() && loose.has(aim.id) && !aim.obj.toy;
    const here = w.step && guideAim();
    if (here) label(item().tool === 'string' ? 'Clic per legarlo qui' : 'Clic per posarlo qui', 'ok');
    else if (!spin && S.strand) label(`${aim.name} · ${S.strand.plus ? 'un punto nuovo qui' : `${S.strand.end ? 'un capo' : `punto ${S.strand.i + 1}`}${S.strand.off ? ', non tocca la puleggia' : ''}`}`, S.strand.off ? 'warn' : '');
    else if (!spin) label(aim && !S.rimDraft && !(S.hover && S.tool === 'string' && !running()) ? aim.name + (falls ? ' · non attaccato, cadrà' : aim.obj.fixed ? ' · fa parte della sfida' : running() && iced.has(aim.id) ? ' · fermo a mezz\'aria' : '') : '', falls ? 'warn' : '');
    // the cells of the ground around where you are aiming
    const g = !running() && !w.step && item().tool !== 'select' && !S.draw ? view.pickSurface(cx(), cy()) : null;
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
    if (it.tool === 'string' && half && !S.stringDraft) { if (half.undo === S.undo && half.d.anchors.every(api.anchorPos) && !RODS[it.kind]) S.stringDraft = half.d; half = null; }
    if (it.tool === 'string' && S.stringDraft) S.stringDraft.kind = it.kind;
    S.toy = it.toy || null; S.rim = it.rim || null; S.gear = !!it.gear;
    if (w.step) { S.toy = S.rim = null; api.setTool('select', true); return; } // the hologram shows where it goes
    api.setTool(it.tool);
    if (it.tool === 'block' && it.color) S.blockColor = it.color;
    if (it.tool === 'pin') S.pinType = it.pinType;
    if (it.tool === 'servo') S.servoModel = it.model;
    if (it.tool === 'pulley') S.pulleyR = it.r;
    if (it.tool === 'string') S.stringKind = it.kind;
  }
  // Changing tool half way: with two points it is already a string, with one it waits for you to come back.
  const goesOn = (it) => it?.tool === 'string' && !growing() && !RODS[it.kind] === !RODS[S.stringDraft?.kind]; // the same line, with another thing
  let half = null; // `undo` tells one project from another
  function leaveString() {
    const d = S.stringDraft;
    if (!d) return;
    if (d.grow) { api.finishString(true); api.select(null); return; }
    if (RODS[d.kind]) { S.stringDraft = null; api.updateNodes(); api.clearGhost(); return; }
    const tied = d.anchors.findLastIndex((a) => !passing(a)) - d.anchors.findIndex((a) => !passing(a)) + 1, n = count(), one = !d.anchors.some((a) => !passing(a));
    if (tied > 1 && !one) { newFrom = S.doc.nextId; api.finishString(true); if (count() !== n) afterBuild(n); else api.select(null); api.toast(`Filo teso tra ${tied} punti. Z lo toglie.`); }
    else { half = { d, undo: S.undo }; S.stringDraft = null; api.updateNodes(); api.clearGhost(); if (d.anchors.length) api.toast('Il filo ti aspetta: riprendi il Filo e continua da dove eri.'); }
  }
  const count = () => S.doc.parts.length + S.doc.pins.length + S.doc.pulleys.length + S.doc.winches.length + S.doc.strings.length;
  function afterBuild(n) {
    const more = count() - n;
    if (more > 0) { placed += more; swing = 1; sound('place'); popNew(); unstick(); }
    api.select(null);
  }
  function popNew() {
    for (const l of [S.doc.parts, S.doc.pins, S.doc.pulleys, S.doc.winches]) for (const o of l) if (o.id >= newFrom) { view.pop(o.id); if (l === S.doc.parts) dust.settle(docBounds({ parts: [o], pulleys: [], winches: [] }), o.color); }
    newFrom = S.doc.nextId;
  }
  const aimVec = () => (finger ? new THREE.Vector3((cx() / view.size.w) * 2 - 1, 1 - (cy() / view.size.h) * 2, 0.5).unproject(view.camera).sub(view.camera.position).normalize()
    : new THREE.Vector3(Math.sin(w.yaw) * Math.cos(w.pitch), Math.cos(w.yaw) * Math.cos(w.pitch), Math.sin(w.pitch)));
  // The same as two angles, and how far it has turned since a gesture began.
  const gaze = () => { if (!finger) return { yaw: w.yaw, pitch: w.pitch }; const v = aimVec(); return { yaw: Math.atan2(v.x, v.y), pitch: Math.asin(v.z) }; };
  const strayed = (from) => { const g = gaze(); return Math.hypot(short(g.yaw - from.yaw), g.pitch - from.pitch); };

  // When the button really moved, not when a slow frame lets us hear of it: a quick click must stay a click.
  let when = 0;
  function useDown() {
    if (running()) { if (S.drag) { letGo(); return; } grab(); return; }
    if (S.nodeDrag) { press = null; tieNode(); return; }
    if (S.carry) { press = null; dropIt(); return; }
    if (guide.target && (w.step || guideAim())) { press = null; if (guideAim()) placeNext(); else { sound('no'); api.toast('Il prossimo pezzo va sulla sagoma azzurra: guardala e clicca.'); } return; }
    const it = item(), n = count(), x = cx(), y = cy();
    newFrom = S.doc.nextId; spun = null;
    press = { t: when, ...gaze(), n };
    if (it.toy) {
      press = null;
      const c = api.blockCellAt(x, y);
      if (!c) nothingHere();
      else if (api.placeToy(x, y)) {
        if (it.toy === 'magnet') { holdToBeam(c.onto, c.c); if (!told.magnet) { told.magnet = true; api.toast('Nella prova V accende la calamita: attira le cose sciolte qui vicino e le tiene finché non premi di nuovo.'); } }
        afterBuild(n);
      }
    } else if (it.rim || it.tool === 'pulley') {
      if (!api.startRim(x, y)) { press = null; nothingHere(); }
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
      const pts = S.stringDraft?.anchors.length || 0, grown = growing(), undos = S.undo.length;
      api.updateGhost(x, y);
      const socket = S.hover;
      if (it.tool === 'string' && !RODS[it.kind] && !socket && !S.stringDraft && aim?.coll === 'strings') { // on the end of a string: carry on with that one
        api.aimStrand(aim.id, aim.point);
        if (S.strand?.end && extend()) { press = null; return; }
        api.aimStrand(null);
      }
      api.onClick(x, y);
      if (grown && !S.stringDraft) { grew(S.undo.length !== undos); return; }
      if (it.tool === 'string') {
        if (S.stringDraft && S.stringDraft.anchors.length > pts) sound('pick');
        else if (!S.stringDraft && count() === n && !pts) nothingHere();
        if (count() !== n) { useItem(); afterBuild(n); strung(); } else if (S.tool !== 'string') { useItem(); api.select(null); }
      } else { if (!socket) nothingHere(); afterBuild(n); }
    }
    drawTip();
  }
  // ---- building with a guide: is the crosshair on the hologram (or near enough)?
  function guideAim() {
    const t = guide.target;
    if (!t) return false;
    const eye = view.camera.position, d = new THREE.Vector3(...t.at).sub(eye), far = d.length();
    // generous while you follow the guide, exact if you have picked up something else
    return far < t.r || d.angleTo(aimVec()) < Math.atan(t.r / far) * (w.step ? 1.25 : 0.7) + (w.step ? 0.1 : 0);
  }
  const SCALE = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760];
  function placeNext() {
    newFrom = S.doc.nextId;
    const r = guide.place();
    if (!r) return;
    if (r.knot) { sound('stick'); burst({ x: r.at[0], y: r.at[1], z: r.at[2] }, '#7fd0ff', 6); swing = 1; drawTip(); return; }
    placed++; swing = 1;
    sound('place'); sound('note', 0.04, SCALE[Math.min(SCALE.length - 1, r.i)]);
    burst({ x: r.at[0], y: r.at[1], z: r.at[2] }, '#7fd0ff', 8);
    if (guide.open) view.showRoute(null);
    popNew(); unstick(); api.select(null); looseFor = null;
    if (r.moved) api.toast('Ho tolto un tuo pezzo che stava in mezzo. Z lo riporta.');
    if (r.last) { [784, 988, 1175].forEach((f, i) => sound('note', 0.12 + i * 0.1, f)); }
  }
  function openGuide(id) {
    if (running()) toggleRun();
    while (stepBack()) { /* drop what was half drawn */ }
    let at = [0, 0, 0];
    if (!id.startsWith('sfida:')) {
      if (game.now) api.newProject();
      if (S.doc.parts.length) { at = guide.spot(id, w.pos.x + Math.sin(w.yaw) * 130, w.pos.y + Math.cos(w.yaw) * 130); if (!at) { api.newProject(); at = [0, 0, 0]; } }
    }
    guide.begin(id, at);
    opt.guided = true; save();
    Object.assign(did, { step: 0, i: null, end: 0 });
    goHome(guide.bounds(true));
    { // a little to one side, so the machine shows its shape
      const b = guide.bounds(true), c = b.min.map((v, k) => (v + b.max[k]) / 2), r = Math.max(70, Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 1.05);
      w.pos.set(clamp(c[0] - r * 0.62, WORLD_EDGE.x0 + 20, WORLD_EDGE.x1 - 20), Math.max(c[1] - r * 0.86, WORLD_EDGE.y0 + 20), FLOOR.z);
      w.pos.z = Math.max(FLOOR.z, floorZ(w.pos)); unstick(); face(c);
    }
  }
  // A machine that does what the challenge asks. Yours is only put aside: Z brings it back.
  function showSolution() {
    const c = game.now;
    if (!c || !SOLUTIONS[c.id]) return;
    if (running()) toggleRun();
    const own = S.doc.parts.some((p) => !p.fixed);
    if (own) {
      api.pushUndo();
      const d = S.doc;
      d.parts = d.parts.filter((p) => p.fixed); d.pins = []; d.glue = []; d.pulleys = []; d.winches = []; d.strings = [];
      api.commit();
    }
    openGuide('sfida:' + c.id);
    api.toast(own ? 'Ho messo da parte la tua macchina, Z la riporta. Segui le sagome azzurre.' : 'Segui le sagome azzurre: è una macchina che ci riesce.');
  }
  function closeGuide() { guide.end(); w.step = null; did.i = null; game.redraw(); $('wQuest').dataset.i = ''; useItem(); holdItem(); drawBar(); drawTip(); }
  // What you have done with the machine since the test began, for the last steps of a guide.
  const did = { step: 0, i: null, end: 0, driven: 0, thrown: 0, lift: 0, dropped: false, motors: new Set() };
  function guideCtx() {
    if (running()) for (const p of S.doc.parts) if (p.toy === 'ball') { const o = view.objects.get(p.id)?.group; if (o) did.thrown = Math.max(did.thrown, Math.hypot(o.position.x - p.c[0], o.position.y - p.c[1])); }
    const held = running() ? S.sim.holding() : [];
    for (const id of held) { const p = S.doc.parts.find((q) => q.id === id), o = view.objects.get(id)?.group; if (o) did.lift = Math.max(did.lift, o.position.z - p.c[2]); }
    if (!running() || held.length) did.dropped = false; else if (did.lift > 5) did.dropped = true;
    // and with the crate, whatever lifts it: how high it is now, how far from where it was, put down again
    let up = 0, away = 0, fell = false;
    if (running()) for (const p of S.doc.parts) if (p.toy === 'crate') { const o = view.objects.get(p.id)?.group; if (o) { up = Math.max(up, o.position.z - p.c[2]); fell ||= o.position.z - p.c[2] < -30; away = Math.max(away, Math.hypot(o.position.x - p.c[0], o.position.y - p.c[1])); } }
    did.high = Math.max(did.high || 0, up);
    return { up, away, fell, landed: did.high > 30 && up < 2.5 && away > 60, running: running(), riding: ride.on, driven: did.driven, thrown: did.thrown, moved: did.motors.size, holding: held.length, lift: did.lift, dropped: did.dropped };
  }
  let guideHtml = '';
  function tickGuide(now, challenge) {
    const s = guide.tick(now, !running() && w.state === 'play') || guide.state(), el = $('wQuest');
    arrow(w.state === 'play' ? guide.target : null);
    if (!s) { guideHtml = ''; did.i = null; if (w.step) { w.step = null; useItem(); holdItem(); drawBar(); drawTip(); } return false; }
    const own = s.have.filter((p, k) => p && (s.parts[k].coll === 'winches' || s.parts[k].kind === 'piston' || (!s.parts[k].coll && isServo(p)))), all = api.motors();
    const pull = all.find((m) => m.kind === 'magnet' && s.have.some((p) => p?.id === m.id));
    const told1 = (t) => t.replace('{m}', letter(pull?.keys[0]) || 'il suo tasto').replace(/\{(\d)([+-])\}/g, (_, n, d) => letter(all.find((m) => m.id === own[n - 1]?.id)?.keys[d === '+' ? 0 : 1]) || 'il suo tasto');
    if (!running() && s.i !== did.i) { did.i = s.i; w.step = s.next ? itemFor(s.next) : null; if (w.step && !ITEMS.has(w.step)) w.step = bar[0]; useItem(); holdItem(); drawBar(); drawTip(); }
    if (s.knots && !running() && w.step) { if (now - ropeT > 33) { ropeT = now; const r = guide.rope(); if (r?.kind) view.showRod(r.kind, r.pts, r.feet.map((at) => ({ at })), true); else view.showRoute(r, '#ff7a35', true); } } else if (ropeT) { ropeT = 0; view.showRoute(null); }
    if (challenge && running()) { game.hint = s.next ? '' : told1(s.plan.how); guideHtml = ''; return false; }
    let body;
    if (s.next) body = `<b>${s.plan.name}<em>${s.i + 1} di ${s.total}</em></b><span>${s.note}</span><i class="wprog"><u style="width:${(s.i / s.total) * 100}%"></u></i><small>Clicca sulla ${s.next.anchors ? 'pallina' : 'sagoma'} azzurra. H chiude la guida.</small>`;
    else if (s.plan.how) body = `<b>Pronta!</b><span>${told1(s.plan.how)}</span><small>Poi prova a farne una tua, migliore. H chiude la guida.</small>`;
    else {
      const steps = s.plan.then;
      while (did.step < steps.length && steps[did.step][1](guideCtx())) { did.step++; sound('done'); if (did.step === steps.length) { did.end = now + 9000; [660, 880, 990, 1320].forEach((f, i) => sound('note', i * 0.13, f)); const at = view.camera.position.clone().addScaledVector(aimVec(), 60); for (const c of ['#ffd24a', '#e0453a', '#3d8bff', '#46c26a']) burst(at, c, 14); } }
      if (did.step < steps.length) body = `<b>${s.plan.name}<em>${did.step + 1} di ${steps.length}</em></b><span>${told1(steps[did.step][0])}</span>`;
      else if (now < did.end || !did.end) body = `<b class="won">L'hai fatta tu!</b><span>${s.plan.after}</span>`;
      else { closeGuide(); return false; }
    }
    body = say(body);
    if (body !== guideHtml || el.dataset.i !== 'g') { guideHtml = body; el.innerHTML = body; el.dataset.i = 'g'; game.redraw(); }
    el.hidden = false;
    return true;
  }
  let ropeT = 0;
  // The way to the hologram when it is out of sight.
  function arrow(t) {
    const el = $('wArrow'), cam = view.camera;
    if (!t) { el.hidden = true; return; }
    const v = new THREE.Vector3(...t.at).applyMatrix4(cam.matrixWorldInverse), k = Math.tan((view.persp.fov * Math.PI) / 360), x = v.x / (-v.z * k * view.persp.aspect), y = v.y / (-v.z * k);
    el.hidden = v.z < 0 && Math.abs(x) < 0.9 && Math.abs(y) < 0.88;
    if (el.hidden) return;
    const a = Math.atan2(v.y, v.x), R = Math.min(view.size.w, view.size.h) * 0.36;
    el.style.transform = `translate(${cx() + Math.cos(a) * R}px, ${cy() - Math.sin(a) * R}px) translate(-50%, -50%) rotate(${-a}rad)`;
  }

  // Letting go of a wheel: the size you pulled it to stays in the bar, the other three will be the same.
  function leaveRim(n) {
    const r = api.placeRim();
    if (!r) { sound('no'); return; }
    if (item().tool === 'pulley') { if (r.size !== item().r) { bar[w.slot] = 'pulley:' + r.size; save(); useItem(); holdItem(); drawBar(); } afterBuild(n); return; }
    if (r.size !== S.rim) { bar[w.slot] = (S.gear ? 'gear:' : 'rim:') + r.size; save(); useItem(); holdItem(); drawBar(); }
    afterBuild(n);
    if (r.on !== 'floor' || r.meshed) sound('stick');
    if (S.gear) { if (!told.gear) { told.gear = true; api.toast(r.meshed ? 'Ingranano: quando uno gira, gira anche l\'altro, al contrario.' : 'Mettine un altro accanto, bordo contro bordo: prende da solo la misura giusta.'); } } else if (!told.rim) { told.rim = true; api.toast(r.on === 'shaft' ? 'La ruota gira col motore. Quando la macchina è pronta: P, poi E per salire e guidare.' : r.on === 'hole' ? 'Qui la ruota gira libera. Su un motore N20 o TT invece spinge.' : 'Ruota posata sul prato: per montarla guarda l\'albero di un motore o un foro.'); }
  }
  // How far you have looked away since you pressed, in sizes: up or to a side makes it bigger, down smaller.
  function rimSteps() {
    const at = gaze(), far = S.rimDraft.far, dx = Math.abs(short(at.yaw - press.yaw)) * far, dy = (at.pitch - press.pitch) * far, g = Math.hypot(dx, Math.max(dy, 0)) + Math.min(dy, 0);
    return Math.sign(g) * Math.floor((Math.abs(g) + 2) / 10);
  }

  // ---- the hand on a string: a click takes the point, it follows your eyes, a click ties it there
  function takeNode() {
    if (!S.strand) api.aimStrand(aim.id, aim.point);
    if (!api.takeNode()) return false;
    Object.assign(S.nodeDrag, gaze());
    outline.visible = frame.visible = false; api.setHover(null); spun = null;
    sound('pick'); drawTip();
    return true;
  }
  function tieNode() {
    const d = S.nodeDrag;
    if (d.moved) api.updateNodeDrag(cx(), cy());
    if (d.now?.wrap) { if (api.wrapEnd(cx(), cy())) { sound('pick'); holdItem(); drawTip(); } return; }
    if (d.bad || (d.moved && d.now?.loose)) { sound('no'); return; } // it says why under the crosshair
    const gone = d.now?.gone, at = d.now?.way.pts, done = api.endNode();
    if (done && !gone && at) { const p = api.anchorPos(d.cand[d.now.at]); if (p) burst(p, '#63e06a', 7); }
    sound(done ? (gone ? 'pop' : 'stick') : 'pop'); if (done) swing = 1;
    api.select(null); useItem(); drawTip();
  }
  // On from an end that stays where it is: the one in your hand, the one you look at, or the one tied
  // where the string you hold would begin. False if there is none.
  function extend() {
    if (api.canTurn()) { api.turnDraft(); sound('pick'); drawTip(); return true; }
    const d = S.nodeDrag, t = d?.end ? { id: d.sid, i: d.i } : d ? null : S.strand?.end ? S.strand : item()?.tool === 'string' && !RODS[item().kind] && !S.stringDraft && !w.step ? api.endHere() : null;
    if (!t || RODS[S.doc.strings.find((s) => s.id === t.id)?.kind]) return false;
    if (!api.growString(t.id, t.i, true)) { sound('no'); api.toast('Da questo capo tira il verricello: allunga il filo dall\'altro capo.'); return true; }
    outline.visible = frame.visible = false; api.setHover(null); spun = null;
    sound('pick'); holdItem(); drawTip();
    return true;
  }
  // The end is tied, or put back where it was.
  function grew(changed) {
    press = null; api.select(null); useItem(); holdItem();
    sound(changed ? 'stick' : 'pop'); if (changed) swing = 1;
    drawTip();
  }
  const strung = () => {
    const { kind } = item();
    const s = S.doc.strings[S.doc.strings.length - 1];
    if (s?.loop) { sound('stick'); api.toast(api.beltTalk(s)); return; }
    if (!RODS[kind]) { api.toast('Filo teso. Clic su un altro punto per cominciarne uno nuovo.'); return; }
    sound('stick');
    if (told[kind]) return;
    told[kind] = true;
    api.toast(kind === 'spring' ? 'Molla montata: vuole restare lunga così. Con F la fai più dura o più morbida.' : `Pistone montato. Nella prova ${api.motors().find((m) => m.kind === 'piston')?.keys.map(letter).join(' lo allunga e ')} lo accorcia.`);
  };
  function nothingHere() { sound('no'); api.toast(aim?.coll === 'parts' && isServo(aim.obj) && (item().tool === 'pulley' || item().tool === 'winch' || item().rim || item().tool === 'beam') ? 'L\'albero di questo motore è già occupato.' : aim ? 'Qui non c\'è un foro libero: spostati un po\' o guarda un\'altra faccia.' : 'Si costruisce sul prato e sui pezzi già posati, le colline sono solo da esplorare. Premi C per tornare.'); }
  // Carrying: a click takes, another leaves. Holding the button down and letting go works too.
  function take3d({ copy = false, whole = shift() } = {}) {
    if (aim?.coll === 'strings' && !copy && !whole) { leaveString(); return takeNode(); }
    const at = aim && aim.coll !== 'strings' && aim.coll !== 'pins' ? aim : pickNear();
    if (!at) { api.toast(aim ? (aim.coll === 'strings' ? 'Un filo segue i pezzi a cui è legato: copia o sposta quelli.' : 'Un perno non si sposta da solo: prendi il pezzo, oppure premi F per cambiarlo.') : 'Guarda un pezzo e clicca per prenderlo.'); return false; }
    if (locked(findById(S.doc, at.id)?.obj)) return false;
    leaveString();
    while (stepBack()) { /* drop what was half drawn */ }
    outline.visible = frame.visible = false; api.setHover(null);
    leant = copy ? null : api.leaning();
    if (!api.carry.start(at.id, { whole, copy, point: at.point || null, eye: copy ? null : finger?.tap ? [view.size.w / 2, view.size.h / 2] : [cx(), cy()] })) return false;
    spun = null; api.updateGhost(cx(), cy());
    if (S.carry.freed && at.point) { burst(at.point, '#63e06a', 7); sound('pop'); } else sound('pick');
    drawTip();
    return true;
  }
  let leant = null; // which strings leaned on which pulleys before the piece was taken
  function dropIt() {
    api.carry.update(cx(), cy());
    const servo = S.carry.kind === 'servo' && S.carry.socket ? S.carry.main.angle : null;
    const r = api.carry.drop();
    if (!r) { sound('no'); return; }
    api.refit(leant); leant = null;
    if (r.back) { sound('place'); cues.clear(); api.select(null); useItem(); drawTip(); return; }
    if (r.link?.p) { burst({ x: r.link.p[0], y: r.link.p[1], z: r.link.p[2] }, '#63e06a', 9); sound('stick'); } else sound('place');
    for (const id of r.ids) if (r.ids.length < 12) view.pop(id);
    if (servo !== null && item().tool === 'servo') S.servoAngle = servo; // the next one starts the same way round
    swing = 1; cues.clear(); unstick(); api.select(null); useItem(); looseFor = null; drawTip();
  }
  function letGo() { S.drag = null; S.sim?.clearForces(); press = null; rope.visible = false; drawTip(); }
  function useUp() {
    if (S.drag && (!press || when - press.t > 260)) { letGo(); return; } // a short click keeps hold of it
    if (S.drag) return;
    if (S.nodeDrag) { if (press && when - press.t > 260 && S.nodeDrag.moved) tieNode(); press = null; return; }
    if (S.carry) { if (press && when - press.t > 260 && strayed(press) > 0.05) dropIt(); press = null; return; }
    if (!press) return;
    const pr = press, held = when - pr.t > 260 && strayed(pr) > 0.05;
    press = null;
    if (running()) return;
    if (S.rimDraft) leaveRim(pr.n);
    else if (S.blockDraft) { const near = S.blockDraft.a; api.placeBlock(); if (count() > pr.n) holdToBeam(pr.onto, near); afterBuild(pr.n); }
    else if (S.draw && !pr.second && held) { // pressed on a hole, looked elsewhere, let go: the beam goes from one to the other
      api.updateGhost(cx(), cy()); api.onClick(cx(), cy());
      S.draw = null; afterBuild(pr.n);
    } else if (S.stringDraft && held) { // the same with a string: from the point you pressed to the one you let go on
      api.updateGhost(cx(), cy());
      if (api.newPoint()) { const pts = S.stringDraft.anchors.length, grown = growing(); api.onClick(cx(), cy()); if (grown && !S.stringDraft) { grew(true); return; } if (!S.stringDraft) { useItem(); afterBuild(pr.n); strung(); } else if (S.stringDraft.anchors.length > pts) sound('pick'); }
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
    if (w.step && guide.untie()) sound('pop');
    else if (S.nodeDrag) { api.endNode(false); press = null; useItem(); sound('pop'); }
    else if (S.carry) { api.carry.cancel(); cues.clear(); press = null; useItem(); sound('pop'); }
    else if (S.blockDraft || S.rimDraft) { S.blockDraft = S.rimDraft = null; press = null; }
    else if (S.draw) S.draw = null;
    else if (S.stringDraft) { const grown = growing(); api.undoPoint(); if (!S.stringDraft?.anchors.length) S.stringDraft = null; if (grown && !S.stringDraft) { useItem(); holdItem(); sound('pop'); } api.updateNodes(); }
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
  function undo(forward = false) {
    if (running()) return;
    const was = JSON.stringify(S.doc);
    if (forward) api.redo(); else api.undo();
    sound(JSON.stringify(S.doc) === was ? 'no' : 'undo'); useItem();
  }
  function pickItem() {
    if (!aim || running()) return;
    const o = aim.obj;
    const key = aim.coll === 'parts' ? (o.toy ? 'toy:' + o.toy : o.magnet ? 'magnet' : o.ramp ? 'ramp' : o.gear ? 'gear:' + Math.max(...o.s) : o.wheel ? 'rim:' + Math.max(...o.s) : isBlock(o) ? 'block:' + o.color : isServo(o) ? 'servo:' + o.model : 'beam') : aim.coll === 'pins' ? 'pin:' + o.type : aim.coll === 'pulleys' ? 'pulley:' + o.r : aim.coll === 'winches' ? 'winch' : o.kind;
    if (!ITEMS.has(key)) return;
    const i = bar.indexOf(key);
    if (i >= 0) setSlot(i); else { bar[place()] = key; save(); setSlot(place()); }
    sound('pick');
  }
  // ---- turning. how: 'yaw' round on the spot, 'tilt' over, 'roll' like a steering wheel, always
  // as seen from where you stand. What you hold turns in your hand, what you look at where it is.
  const extent = (parts) => { const b = docBounds({ parts, pulleys: [], winches: [] }); return b && { at: [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2), r: clamp(Math.hypot(...b.max.map((v, k) => v - b.min[k])) * 0.56, 9, 70) }; };
  const tiltAxis = () => (Math.abs(Math.cos(w.yaw)) >= Math.abs(Math.sin(w.yaw)) ? 0 : 1);
  // A piece you are about to place that has a front: R and T turn that one, not what is behind it.
  function ready() {
    const it = item();
    if (S.carry || w.step || running()) return null;
    if (it.tool === 'servo') return S.hover ? { part: () => api.servoCandidate(S.hover) } : null;
    // looking at one like it, you mean that one
    if (stillOn() || !(it.toy === 'skittle' ? !aim : (it.toy === 'ramp' || it.toy === 'magnet') && !aim?.obj[it.toy])) return null;
    const c = api.blockCellAt(cx(), cy());
    return c && { part: () => api.pieceAt(c), point: new THREE.Vector3(...c.c) };
  }
  const rimFree = () => !S.carry && !w.step && !!item().rim && !aim && S.hover?.t === 'floor' && !stillOn();
  function turning() { // what R and T act on now
    if (S.carry) return S.carry.parts;
    if (ready() || rimFree()) return null;
    const p = stillOn() || S.doc.parts.find((q) => aim?.coll === 'parts' && q.id === aim.id);
    return p ? [p] : null;
  }
  function turn(how, dir = 1) {
    if (!running() && (S.nodeDrag?.rod || S.strand?.rod || RODS[S.stringDraft?.kind])) return; // it is straight, however you turn it
    if (!running() && (S.nodeDrag || S.stringDraft || S.strand)) { // on a string: the other way round the pulley
      const off = !S.nodeDrag && !S.stringDraft && S.strand.pulley;
      if (api.flipNode()) { sound('turn'); if (off) useItem(); } else if (!S.stringDraft) api.toast('Un filo si gira solo attorno a una puleggia: guarda quel punto e premi R.');
      drawTip();
      return;
    }
    if (running() || S.draw || S.blockDraft || S.rimDraft) return;
    if (rimFree()) { // the wheel you are about to put on the grass: R turns it round, T lays it down and up again
      S.rimLay = how === 'yaw' ? (S.rimLay === 0 ? 1 : 0) : S.rimLay === 2 ? 0 : 2;
      api.updateGhost(cx(), cy());
      const { w: r } = api.rimCandidate(S.hover), e = extent([r]);
      if (!spin) cues.flash(how === 'yaw' ? 2 : tiltAxis(), e.at, e.r);
      sound('turn'); drawTip();
      return;
    }
    const q = ready();
    if (q) { // from now on you hold a real one
      const p = q.part();
      if (!api.carry.fresh(p, q.point)) return;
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
      if (!p) { api.toast(aim && aim.coll !== 'parts' ? 'Questo segue il pezzo su cui è montato: gira quello.' : 'Guarda un pezzo per girarlo, oppure prendilo con la mano (0).'); return; }
      if (locked(p)) return;
      const was = api.leaning(), r = api.carry.spin(p.id, how, dir);
      if (!r) { sound('no'); return; }
      api.refit(was);
      spun = { id: p.id, yaw: w.yaw, pitch: w.pitch, pos: w.pos.clone() };
      if (!spin) { const e = extent(S.doc.parts.filter((q) => q.id === p.id)); cues.flash(r.k, e.at, e.r); }
      if (r.free) api.toast('Girato così non tocca più niente: prendilo con la mano (0) e appoggialo dove vuoi.');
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
      // a string left round its pulleys can only be a belt, and it is wanted now
      if (half && !S.stringDraft && half.undo === S.undo && half.d.anchors.every(api.anchorPos)) { S.stringDraft = half.d; if (!api.ringable()) S.stringDraft = null; }
      if (api.ringable()) { newFrom = S.doc.nextId; api.finishString(); half = null; api.select(null); }
      leaveString();
      while (stepBack()) { /* drop what was half drawn */ }
      if (!S.doc.parts.length) { api.toast('Costruisci qualcosa, poi premi P per provarlo.'); return; }
      outline.visible = frame.visible = patch.visible = false; api.setHover(null); cues.clear(); view.settle(); spun = null;
      if (!begin()) return;
      w.motor = clamp(w.motor, 0, Math.max(0, api.motors().length - 1));
    }
    sound('pop'); modeChanged();
  }
  // Every test starts from the machine as you built it, motors at rest.
  function begin() {
    for (const m of api.motors()) if (m.get()) m.set(clamp(0, m.lo, m.hi));
    api.startSim();
    if (!running()) return false;
    game.start(); told.still = false;
    Object.assign(did, { driven: 0, thrown: 0, lift: 0, high: 0, dropped: false }); did.motors.clear();
    return true;
  }
  // Once more from the start, without going back to building.
  function retry() {
    const r = ride.on ? { id: ride.info.id, look: ride.info.look, inside: ride.inside } : null;
    if (S.drag) letGo();
    ride.stop(); for (const id of iced) view.setHighlight(id, false);
    iced.clear(); snapped.clear();
    api.stopSim();
    if (!begin()) { modeChanged(); return; }
    modeChanged(); wasRun = true;
    sound('pop');
    if (r) { view.applySimPose(S.sim); climb(r.id, r.look); if (r.inside !== ride.inside) ride.swap(); }
  }

  // ---------------------------------------------------------------- on board
  let from = null, idle = 0, warned = false;
  function board() {
    if (ride.on) { getOff(); return; }
    const hit = pickNear(), aimed = hit && hit.point.distanceTo(view.camera.position) < 420 ? hit.id : undefined;
    const why = aimed === undefined ? 'none' : ride.refuse(aimed), id = why ? ride.nearest(w.pos, 170) : aimed;
    if (id === undefined) { api.toast({ none: 'Guarda la tua macchina e premi E per salirci.', toy: 'Qui non ci si sale: guarda un pezzo della tua macchina.', ground: 'Questo pezzo è fissato a terra: sali su una parte che si muove.' }[why]); return; }
    const a = aimVec();
    from = { pos: w.pos.clone(), yaw: w.yaw, pitch: w.pitch };
    if (S.drag) letGo();
    if (climb(id, [a.x, a.y, 0])) { sound('note', 0, 520); sound('note', 0.08, 780); }
  }
  // From behind you look a little down; with a magnet further down, to see what is under it.
  const seatPitch = () => (ride.inside ? -0.15 : motors.some((m) => m.kind === 'magnet' && ride.info.set.has(m.id)) ? -0.62 : -0.34);
  function climb(id, look) {
    if (!ride.start(id, look)) return false;
    ride.info.look = look;
    w.yaw = ride.info.yaw ?? w.yaw; w.pitch = seatPitch(); w.sprint = false; idle = 9; warned = false;
    root.dataset.ride = '1'; drawBar(); drawTip();
    if (!ride.info.wheels.size) api.toast('Sei a bordo. Con W A S D guidi solo se ci sono ruote montate su motori N20 o TT.');
    return true;
  }
  // stopped: the test is over and the machine is back where it was built, and so are you.
  function getOff(stopped = false) {
    const r = ride.stop();
    delete root.dataset.ride;
    if (!r) return;
    if (!stopped) for (const m of motors) if (r.wheels.has(m.id)) m.set(0);
    w.vel.set(0, 0, 0);
    if (stopped && from) { w.pos.copy(from.pos); w.yaw = from.yaw; w.pitch = from.pitch; }
    else { const d = r.size * 0.35 + 14; w.pos.set(r.at[0] + r.fwd[1] * d, r.at[1] - r.fwd[0] * d, FLOOR.z); w.pos.z = Math.max(FLOOR.z, floorZ(w.pos)); unstick(); face(r.at); }
    if (!stopped) { sound('note', 0, 780); sound('note', 0.08, 520); drawBar(); drawTip(); }
  }
  function rideTick(dt) {
    const r = ride.info, K = w.keys, was = r.driven;
    if (!ride.feel(dt)) { getOff(); return; }
    did.driven += r.driven - was;
    w.pos.set(...r.at);
    // the view turns with the machine, and drifts back behind it when you leave the mouse alone
    w.yaw += r.spin; idle += dt;
    if (idle > 1.1 && r.yaw !== undefined) { const k = 1 - Math.exp(-dt * (r.speed > 15 ? 2.2 : 0.8)), a = r.yaw - w.yaw; w.yaw += Math.atan2(Math.sin(a), Math.cos(a)) * k; w.pitch += (seatPitch() - w.pitch) * k; }
    if (r.over > 1.2 && !warned) { warned = true; api.toast('Ti sei ribaltato! Invio per ricominciare da capo.'); }
    if (S.paused) return;
    const go = touch.stick.y + (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0), side = touch.stick.x + (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0);
    for (const { id, v } of ride.pedals(go, side, shift())) { const m = motors.find((q) => q.id === id); if (m && Math.abs(m.get() - v) > 0.5) m.set(v); }
    if (go || side) turned = true;
  }
  function modeChanged() {
    press = null; breaking = 0;
    motors = running() ? api.motors() : [];
    root.toggleAttribute('data-run', running());
    gripped = 0;
    for (const m of motors) if (m.kind === 'magnet') view.setMagnet(m.id, !!m.get());
    if (!running()) { for (const p of S.doc.parts) if (p.magnet) view.setMagnet(p.id, false); if (ride.on) getOff(true); did.i = null; game.stop(); setSlow(false); snapped.clear(); for (const id of iced) view.setHighlight(id, false); iced.clear(); useItem(); unstick(); }
    holdItem(); drawBar(); drawTip();
  }
  // The piece at the crosshair or just beside it: a thin beam is hard to hit dead on.
  const SLACK = [[0, 0], [16, 0], [-16, 0], [0, 16], [0, -16], [34, 0], [-34, 0], [0, 34], [0, -34]];
  function pickNear() {
    for (const [dx, dy] of SLACK) { const h = view.pickObject(cx() + dx, cy() + dy); if (h?.kind === 'part' && h.point) return h; }
    return null;
  }
  // In a test: the piece you look at, or a pulley that turns by itself (its body is named after it, "w12").
  function pickBody() {
    const h = view.pickObject(cx(), cy());
    return h?.kind === 'pulley' && h.point && S.sim.bodyId['w' + h.id] !== undefined ? { ...h, id: 'w' + h.id } : pickNear();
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
  function mates(id) { const M = S.sim.model.body_weldid, of = (q) => M[S.sim.bodyId[q]], b = of(id); return [...S.doc.parts.filter((p) => of(p.id) === b), ...S.doc.pulleys.filter((p) => of('w' + p.id) === b)].map((p) => p.id); }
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
    const hit = pickBody();
    if (!hit) return;
    thaw(hit.id);
    if (S.sim.model.body_weldid[S.sim.bodyId[hit.id]] === 0) { api.toast('Questo pezzo è fissato a terra. Prendi una parte che si muove.'); return; }
    const pose = S.sim.bodyPose(hit.id);
    if (!pose) return;
    const q = new THREE.Quaternion(pose.quat[1], pose.quat[2], pose.quat[3], pose.quat[0]), pm = hit.point.clone().multiplyScalar(0.001);
    S.drag = { partId: hit.id, local: pm.clone().sub(new THREE.Vector3(...pose.pos)).applyQuaternion(q.invert()), target: pm.clone() };
    press = { t: when, dist: hit.point.distanceTo(view.camera.position) };
    sound('pick'); drawTip();
  }
  // Every motor has two keys of its own: hold one and it turns, more than one motor at a time.
  // With Shift it goes as fast as it can. "Scatta": all the way at once, and back when you let go.
  let motors = [];
  const snapped = new Set(), byKey = (c) => motors.find((m) => m.keys.includes(c)), letter = (k) => (k || '').replace('Key', '');
  const held = (m) => (w.keys.has(m.keys[0]) ? 1 : 0) - (w.keys.has(m.keys[1]) ? 1 : 0);
  // The motor travels at the speed you asked for, evenly, instead of jumping a little every frame.
  function pace(m, rate) { if (rate) S.sim.pace[m.id] = m.kind === 'servo' ? (rate * Math.PI) / 180 : rate / 1000; else delete S.sim.pace[m.id]; }
  // A winch with nothing left to pull stops by itself: what hangs is up, or the machine is all closed.
  function wind(m, step) {
    const now = m.get(), top = m.kind === 'winch' && step > 0 ? Math.min(m.hi, S.sim.reach(m.id) + Math.min(step, 4)) : m.hi, to = clamp(now + step, m.lo, Math.max(m.lo, top));
    const full = m.kind === 'winch' && step > 0 && to < now + step * 0.5;
    if (full && !m.full) { sound('clunk'); if (S.sim.stuck(m.id)) { m.still = true; if (!told.still) { told.still = true; api.toast('Il verricello tira, ma i due capi sono fissi e non può muoversi niente. Per liberare un blocco torna a costruire, guardalo, premi F e togli "Si incolla a ciò che tocca".'); } } }
    m.full = full;
    m.set(to);
  }
  function push(m, d, rate, dt) { pace(m, rate * 1.1); wind(m, d * rate * dt * S.speed); }
  function drive(dt) {
    for (const m of motors) {
      if (m.kind === 'magnet') continue; // on and off, see flip
      if (ride.on && ride.info.wheels.has(m.id)) continue; // these follow W A S D
      const d = held(m);
      if (!d && !snapped.has(m.id)) continue;
      if (d) did.motors.add(m.id);
      if (S.seq) api.stopSeq();
      if (m.spin) { m.set(d * (shift() ? 100 : 60)); if (d) snapped.add(m.id); else snapped.delete(m.id); }
      else if (m.snap && m.kind === 'winch' && d > 0) { pace(m, 0); wind(m, 400 * dt * S.speed); snapped.add(m.id); }
      else if (m.snap) { pace(m, 0); m.set(d ? (d > 0 ? m.hi : m.lo) : clamp(0, m.lo, m.hi)); if (d) snapped.add(m.id); else snapped.delete(m.id); }
      else push(m, d, m.kind === 'servo' ? (shift() ? 620 : 130) : shift() ? 120 : 45, dt);
      if (d) { turned = true; w.motor = motors.indexOf(m); }
    }
  }
  // A magnet: one press on, one press off.
  function flip(m, on = !m.get()) {
    if (!!m.get() === on) return;
    m.set(on ? 1 : 0); view.setMagnet(m.id, on);
    sound('note', 0, on ? 196 : 147); sound('note', 0.05, on ? 294 : 98);
    turned = true; w.motor = motors.indexOf(m); drawMotors();
  }
  let gripped = 0;
  function tickMagnets() {
    if (!motors.some((m) => m.kind === 'magnet')) return;
    const n = S.sim.holding().length;
    if (n > gripped) { sound('stick'); for (const id of S.sim.holding()) { const g = view.objects.get(+id)?.group; if (g) dust.spark(g.position, 12, false); } }
    gripped = n;
  }
  function turnMotor(dir, amount, dt = 0) {
    const m = motors[w.motor], k = m?.spin ? 2 : m?.kind === 'servo' ? 1 : 0.4;
    if (!m) return;
    if (S.seq) api.stopSeq();
    if (m.kind === 'magnet') { flip(m, dir > 0); return; }
    if (dt) push(m, dir, amount * k, dt);
    else { pace(m, 0); wind(m, dir * amount * k); }
    turned = true;
    drawMotors();
  }

  // ---------------------------------------------------------------- interface
  function setSlot(i) {
    if (!goesOn(ITEMS.get(bar[(i + bar.length) % bar.length]))) leaveString();
    if (S.carry || S.nodeDrag) stepBack();
    w.step = null;
    if (w.slot !== HAND) w.last = w.slot;
    w.slot = (i + bar.length) % bar.length;
    press = null; S.rimLay = item()?.gear ? 2 : 0; // a gear lies flat on the grass until you turn it
    useItem(); holdItem(); drawBar(); drawTip();
  }
  // Q: the hand, and back to what you had.
  function toggleHand() {
    if (!handy()) { setSlot(HAND); return; }
    setSlot(w.last);
    if (guide.open) did.i = null; // the next piece of the guide
  }
  function drawBar() {
    const el = $('wBar');
    el.classList.toggle('motors', running());
    if (running()) {
      el.innerHTML = '';
      const list = barMotors();
      for (const m of list) { const d = document.createElement('div'); d.className = 'wm'; d.innerHTML = `<b></b><span></span><i><u></u></i><small>${m.keys.map((k) => (k ? `<kbd data-k="${k}">${letter(k)}</kbd>` : '')).join('')}${m.snap ? 'scatta' : ''}</small>`; d.querySelector('b').textContent = m.name; el.appendChild(d); }
      if (!list.length && !ride.on && !S.doc.strings.length && !S.doc.parts.some((p) => p.toy)) el.innerHTML = '<div class="wm none">Nessun motore: monta un servo e metti una trave sul suo albero</div>';
      drawMotors(); return;
    }
    el.innerHTML = (w.step ? `<div class="ws step on"><img alt="" src="${icons.get(w.step)}"></div>` : '') + bar.map((k, i) => `<div data-code="slot${i}" class="ws${i === w.slot && !w.step ? ' on' : ''}${i === HAND ? ' palm' : ''}"><img alt="" src="${icons.get(k)}"><kbd>${(i + 1) % 10}</kbd></div>`).join('');
  }
  // on board, the wheel motors answer to W A S D and need no box of their own
  const barMotors = () => motors.filter((m) => !(ride.on && ride.info.wheels.has(m.id)));
  function drawMotors() {
    const list = barMotors();
    [...$('wBar').querySelectorAll('.wm:not(.none)')].forEach((d, i) => {
      const m = list[i];
      if (!m) return;
      d.classList.toggle('on', m === motors[w.motor]);
      d.querySelectorAll('kbd').forEach((k) => k.classList.toggle('on', w.keys.has(k.dataset.k)));
      { const el = d.querySelector('span'), full = !!m.full && m.get() > m.lo; el.textContent = full ? (m.still ? 'non cede' : 'fine corsa') : m.text(); el.className = full ? 'full' : ''; }
      const z = (v) => ((v - m.lo) / (m.hi - m.lo || 1)) * 100, a = z(clamp(0, m.lo, m.hi)), b = z(m.get());
      Object.assign(d.querySelector('u').style, { left: `${Math.min(a, b)}%`, width: `${Math.max(2, Math.abs(b - a))}%` });
    });
  }
  // What you can do right now, as keys to press: only the ones that make sense here.
  const MOUSE = (part) => `<svg viewBox="0 0 16 22" aria-hidden="true"><rect x="1" y="1" width="14" height="20" rx="7"/>${{ L: '<path d="M8 1v8H1V8a7 7 0 0 1 7-7z"/>', D: '<path d="M8 1v8h7V8a7 7 0 0 0-7-7z"/>', W: '<rect class="on" x="6" y="4" width="4" height="7" rx="2"/>' }[part]}</svg>`;
  const pulls = () => motors.filter((m) => m.kind === 'magnet' && m.keys.length).slice(0, 1).map((m) => [letter(m.keys[0]), m.get() ? 'spegni la calamita' : 'accendi la calamita']);
  function prompts() {
    const it = item();
    if (ride.on) {
      return ['Al volante', [...(ride.info.wheels.size ? [['W A S D', 'guida']] : []), ...pulls(), ['E', 'scendi'], ['P', 'torna a costruire']]];
    }
    if (running()) {
      if (S.drag) return ['Lo tieni', [['L', 'lascia'], ['D', 'congelalo lì'], ['W', 'avvicina o allontana'], ['P', 'torna a costruire']]];
      const up = aim?.coll === 'parts' && !ride.refuse(aim.id), rolls = motors.some((m) => m.spin);
      const ks = motors.filter((m) => m.kind !== 'magnet' && (!m.spin || !rolls)).slice(0, up || rolls ? 2 : 3).map((m) => m.keys.filter(Boolean).map(letter).join(' ')).filter(Boolean);
      return [S.speed < 1 ? 'Prova al rallentatore' : 'Prova in corso', [
        ...(up || rolls ? [['E', rolls ? 'sali e guida' : 'sali']] : []), ...pulls(), ...ks.map((k, i) => [k, i === ks.length - 1 ? (motors.length > 1 ? 'muovi i motori' : 'muovi il motore') : '']),
        ...(game.running || !aim ? [] : [['L', 'afferra'], ['D', iced.has(aim.id) ? 'libera' : 'congela']]), ['P', 'torna a costruire']]];
    }
    const c = S.carry;
    if (c) {
      const name = c.kind === 'group' && c.whole ? 'Tutta la macchina' : c.main.name || (c.parts.includes(c.main) ? partLabel(c.main) : 'fmax' in c.main ? 'Verricello' : 'Puleggia');
      return [name, [['L', 'lascia qui'], ...(c.kind === 'wheel' ? [] : [['R', 'gira'], ['T', 'ribalta'], ['W', c.kind === 'beam' ? 'inclina di poco' : 'ruota di lato'], ['R + mouse', 'giralo come vuoi']]), ['D', 'annulla']]];
    }
    if (S.nodeDrag?.rod) { const d = S.nodeDrag, s = S.doc.strings.find((q) => q.id === d.sid); return [`Un capo ${s.kind === 'spring' ? 'della molla' : 'del pistone'}`, [...(!d.moved ? [['L', 'guarda dove deve arrivare e clicca']] : d.bad ? [] : [['L', d.now?.loose ? 'guarda un pezzo o il prato' : d.now?.idle ? 'lascialo com\'era' : 'mettilo qui']]), ['D', 'annulla']]]; }
    if (S.nodeDrag) { const d = S.nodeDrag; const loop = !!S.doc.strings.find((s) => s.id === d.sid)?.loop; return [loop ? 'Cinghia' : d.plus ? 'Un punto nuovo' : `Punto ${d.i + 1} del filo`, [...(!d.moved ? [['L', loop ? 'guarda un\'altra puleggia e clicca' : 'guarda dove deve passare e clicca']] : d.bad ? [] : [['L', d.now?.loose ? 'guarda un pezzo o il prato' : d.now?.idle ? 'lascialo com\'era' : d.now?.gone ? (loop ? 'toglila da qui' : 'toglilo dal filo') : d.now?.gap ? 'passa tra le due pulegge' : d.now?.wrap ? 'gira attorno alla puleggia' : d.end ? 'legalo qui' : 'passa da qui']]), ...(d.end && S.doc.strings.find((s) => s.id === d.sid)?.anchors[d.i]?.t !== 'winch' ? [['T', 'tienilo dov\'era e allunga']] : []), ...(d.pulley ? [['R', 'dall\'altra parte']] : []), ['D', 'annulla']]]; }
    if (S.draw) return [it.name, [['L', 'finisce qui'], ['Shift', 'angoli più fini'], ['D', 'annulla']]];
    if (S.stringDraft && RODS[S.stringDraft.kind]) return [it.name, [['L', S.hover ? 'finisce qui' : 'guarda dove deve arrivare'], ['D', 'annulla']]];
    if (S.stringDraft) {
      const l = S.stringDraft.anchors, n = l.length, g = growing(), round = passing(l[n - 1]), here = S.hover, more = !g || n > g.base;
      return [g ? (g.once ? `Un capo del ${it.name.toLowerCase()}` : `Allunghi il ${it.name.toLowerCase()}`) : `${it.name}, ${n} ${n === 1 ? 'punto' : 'punti'}`, [['L', api.closing() ? 'chiudi la cinghia' : n && (!here || (round && !api.newPoint())) ? 'guarda dove deve arrivare' : here?.t === 'gap' && n ? 'passa tra le due pulegge' : here?.t === 'pulley' && n ? 'gira attorno alla puleggia' : g?.once ? 'legalo qui' : n && l.every(passing) ? 'lega qui un capo' : n ? 'passa anche di qui' : 'comincia da qui'], ...(more && !round && n > 1 ? [['F', 'finisci']] : api.ringable() ? [['F', 'chiudi la cinghia']] : []), ...(l.slice(-2).some((a) => a.t === 'pulley') ? [['R', 'puleggia dall\'altra parte']] : []), ...(api.canTurn() ? [['T', 'passa all\'altro capo']] : []), ['D', more && n > 1 ? 'togli l\'ultimo punto' : 'annulla']]];
    }
    if (S.rimDraft && it.tool === 'pulley') return [`Puleggia Ø ${S.rimDraft.size * 2}`, [['L', 'tieni premuto e guarda in su per ingrandirla, in giù per rimpicciolirla'], ['D', 'annulla']]];
    if (S.rimDraft && S.gear) return [`Ingranaggio ${GEARS[S.rimDraft.size]}`, [['L', 'tieni premuto e guarda in su per ingrandirlo, in giù per rimpicciolirlo'], ['D', 'annulla']]];
    if (S.rimDraft) return [`Ruota ${WHEELS[S.rimDraft.size]}`, [['L', 'tieni premuto e guarda in su per ingrandirla, in giù per rimpicciolirla'], ['D', 'annulla']]];
    if (S.blockDraft) return [it.name, [['L', 'tieni premuto e guarda più in là per allungarlo'], ['D', 'annulla']]];
    if (w.step) return [it.name, [['L', it.tool === 'string' ? 'legalo sulla pallina azzurra' : 'posalo sulla sagoma'], ...(placed < 3 ? [['W A S D', 'cammina'], ['Spazio', 'salta']] : []), ['Z', 'annulla'], ['H', 'chiudi la guida']]];
    if (S.strand?.rod && aim) return [aim.name, [['L', 'sposta questo capo'], ['F', 'impostazioni']]];
    if (S.strand && aim) { const t = S.strand; return [`${aim.name}, ${t.plus ? 'punto nuovo' : `punto ${t.i + 1}`}`, [['L', t.loop ? 'portala su un\'altra puleggia' : t.plus ? 'fallo passare da un\'altra parte' : 'spostalo'], ...(t.plus || t.winch ? [] : [['D', t.end ? 'allungalo' : t.loop ? 'toglila da qui' : 'toglilo']]), ...(t.pulley ? [['R', t.loop ? 'incrocia la cinghia' : 'dall\'altra parte']] : []), ['F', 'impostazioni']]]; }
    const part = aim?.coll === 'parts', list = [];
    if (it.tool === 'string' && !RODS[it.kind] && api.endHere()) return [it.name, [['L', 'comincia da qui'], ['T', 'allunga quello che finisce qui'], ...(part && !aim.obj.fixed ? [['F', 'impostazioni'], ['D', 'rompi']] : [])]];
    if (aim?.obj.fixed) return [it.name, it.tool === 'select' ? [] : [['L', it.act]]];
    if (it.tool !== 'select' || aim) list.push(['L', it.gear ? (S.hover?.t === 'shaft' ? 'monta sull\'albero, tieni premuto per ingrandirlo' : S.hover?.t === 'hole' ? 'monta, tieni premuto per ingrandirlo' : it.act) : it.rim && S.hover?.t === 'shaft' ? 'monta sull\'albero, tieni premuto per ingrandirla' : (it.rim || it.tool === 'pulley') && S.hover?.t === 'hole' ? (it.tool === 'pulley' && S.hover.part?.wheel ? 'monta al centro: girano insieme' : 'monta, tieni premuto per ingrandirla') : it.tool === 'winch' && S.hover?.t === 'shaft' ? 'monta sull\'albero: lo fa girare il motore' : it.tool === 'pulley' && S.hover?.t === 'shaft' ? 'monta sull\'albero, tieni premuto per ingrandirla' : it.act]);
    if (handy()) {
      if (part) list.push(['D', 'prendi tutta la macchina'], ['R', 'gira'], ['T', 'ribalta'], ['F', 'impostazioni'], ['K', 'metti nel garage']);
      else if (aim) list.push(['F', 'impostazioni']);
      return [it.name, list.length ? list : [['L', 'guarda un pezzo e prendilo'], ['Q', 'torna a costruire']]];
    }
    if (it.tool === 'servo' && S.hover) list.push(['R', 'giralo'], ['T', 'ribaltalo'], ...(aim ? [['D', 'rompi']] : []));
    else if (rimFree()) list.push(['R', 'gira'], ['T', S.rimLay === 2 ? 'raddrizza' : 'sdraia']);
    else if (ready()) list.push(['R', 'gira'], ['T', 'ribalta'], ...(aim ? [['D', 'rompi']] : []));
    else if (part && (it.rim || it.tool === 'pulley' || it.tool === 'winch')) { const of = isServo(aim.obj) ? 'il motore' : isBeam(aim.obj) ? 'la trave' : aim.obj.gear ? 'l\'ingranaggio' : aim.obj.wheel ? 'la ruota' : 'il blocco'; list.push(['Q', 'mano'], ['R', `gira ${of}`], ['T', `ribalta ${of}`], ['F', 'impostazioni'], ['D', 'rompi']); }
    else if (part) list.push(['Q', 'mano'], ['R', 'gira'], ['T', 'ribalta'], ['F', 'impostazioni'], ['D', 'rompi']);
    else if (aim) list.push(['F', 'impostazioni'], ['D', 'rompi']);
    return [it.name, list];
  }
  // The other keys are always there, out of the way, in the top right corner.
  const corner = () => (ride.on ? [['Shift', 'veloce'], ['C', ride.inside ? 'da fuori' : 'da dentro'], ['X', S.speed < 1 ? 'normale' : 'rallenta'], ['Invio', 'ricomincia'], ['Esc', 'menu']]
    : running() ? [['Shift', 'veloce'], ['X', S.speed < 1 ? 'normale' : 'rallenta'], ['Invio', 'ricomincia'], ['Esc', 'menu']]
      : [['E', 'pezzi e garage'], ['P', 'prova'], ['V', 'copia'], ['Z', 'annulla'], ['Esc', 'menu']]);
  // with the fingers: fewer, and as buttons
  const cornerTouch = () => (running() || ride.on ? corner().filter(([k]) => k !== 'C' || ride.on)
    : [['E', 'pezzi e garage'], ['P', 'prova'], ['Z', 'annulla'], ...(game.now && !guide.open ? [['H', 'soluzione']] : []), ...(Math.hypot(w.pos.x, w.pos.y) > 700 ? [['C', 'torna']] : []), ['Esc', 'menu']]);
  let tipNow = '', cornerNow = '';
  function drawTip() {
    const keys = w.touch ? buttonsOf(cornerTouch()) : corner().map(([k, t]) => `<span><b>${k}</b>${t}</span>`).join('');
    if (keys !== cornerNow) $('wKeys').innerHTML = cornerNow = keys;
    const [name, list] = prompts(), key = JSON.stringify([name, list]);
    if (w.touch) $('wKeys').querySelector('[data-code=turbo]')?.classList.toggle('on', !!w.turbo);
    if (key === tipNow) return;
    tipNow = key;
    $('wName').textContent = name;
    if (w.touch) { $('wJump').textContent = ride.on ? 'Clacson' : 'Salta'; // what a tap does in words, everything else as buttons
      const tap = !running() && !S.carry && list.find(([k]) => k === 'L');
      $('wTip').innerHTML = (tap ? '<span class="wtap"></span>' : '') + `<div class="wdo">${buttonsOf([...list.filter(([k]) => k !== 'Q'), ...(!running() && !S.carry && !S.stringDraft && aim?.coll === 'parts' && !handy() && !aim.obj.fixed && list.some(([k]) => k === 'R') ? [['V', 'copia']] : [])], !!(S.carry || S.drag || S.nodeDrag))}</div>`;
      if (tap) $('wTip').firstChild.textContent = say(`Un tocco: ${tap[1]}`);
      return;
    }
    $('wTip').innerHTML = list.map(([k]) => `<span>${k.length === 1 && 'LDW'.includes(k) ? MOUSE(k) : k.split(' ').map((q) => (q === '+' ? '+' : `<kbd>${q}</kbd>`)).join('')}<i></i></span>`).join('');
    [...$('wTip').querySelectorAll('i')].forEach((el, i) => { el.textContent = list[i][1]; });
  }

  // First steps, one at a time, ticked off by doing them.
  const QUESTS = [
    ['Cammina con W A S D e guardati attorno col mouse', () => w.walked > 60],
    ['Posa tre blocchi sul prato col tasto sinistro (il destro li rompe)', () => placed >= 3],
    ['Guarda un blocco e premi R per girarlo, T per ribaltarlo. Con la mano (tasto 0 oppure Q) lo prendi e lo sposti', () => spunOne],
    ['Prendi il servo (tasto 5) e montalo su un blocco', () => S.doc.parts.some(isServo)],
    ['Prendi la trave (tasto 3): clic sull\'albero del servo, clic dove finisce', () => S.doc.parts.some((p) => isServo(p) && shaftMembers(S.doc, p).length)],
    ['Premi P, poi tieni premuto R o F: il servo muove la trave', () => running() && turned],
  ];
  let questT = 0;
  function tickQuests(now) {
    const challenge = game.tick(now);
    if (tickGuide(now, challenge) || challenge) return;
    const el = $('wQuest');
    if (opt.quests >= QUESTS.length || opt.quests < 0) { if (!questT || now > questT) el.hidden = true; return; }
    el.hidden = false;
    if (QUESTS[opt.quests][1]()) { opt.quests++; save(); sound('done'); if (opt.quests >= QUESTS.length) { questT = now + 7000; el.innerHTML = '<b>La tua prima macchina!</b><span></span>'; el.lastChild.textContent = say('P torna a costruire, E mostra tutti i pezzi. Nel menu (Esc) trovi le macchine da costruire insieme e le sfide.'); return; } }
    const t = `Primi passi ${opt.quests + 1} di ${QUESTS.length}`;
    if (el.dataset.i !== String(opt.quests)) { el.dataset.i = opt.quests; el.innerHTML = `<b>${t}</b><span></span><small>${say('H per nasconderli')}</small>`; el.querySelector('span').textContent = say(QUESTS[opt.quests][0]); }
  }

  function setState(s) {
    if (s !== 'play' && w.state === 'play') { touch.cancel(); $('toast').hidden = true; }
    w.state = s; if (s !== 'play') $('wArrow').hidden = true;
    root.dataset.state = s;
    $('wMenu').hidden = s !== 'menu'; $('wInv').hidden = s !== 'inv'; $('wEdit').hidden = s !== 'edit'; $('wChal').hidden = s !== 'chal'; $('wPlans').hidden = s !== 'plans'; $('wHelp').hidden = s !== 'help';
    spin = null; cues.clear();
    { // the settings take one side of the screen: what you were looking at moves to the middle of the rest
      const { w: W, h: H } = view.size, b = s === 'edit' && $('wEdit').getBoundingClientRect(), low = b && b.width > W * 0.9; // on a phone held upright they come from below
      if (low) view.persp.setViewOffset(W, H, 0, b.height / 2, W, H); else if (b) view.persp.setViewOffset(W, H, b.width / 2, 0, W, H); else view.persp.clearViewOffset();
    }
    if (s !== 'play') { frame.visible = false; if (S.carry || S.nodeDrag) stepBack(); if (S.strand) api.aimStrand(null); if (S.drag) letGo(); w.keys.clear(); breaking = 0; S.blockDraft = S.rimDraft = null; when = performance.now(); useUp(); }
    if (s === 'menu') drawMenu();
  }
  // Right after Esc the browser refuses the mouse for about a second: that is not a real refusal, so ask again.
  let escaped = -1e9, locking = 0;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function lock() {
    if (w.touch) { w.free = false; return; } // a finger needs no lock
    const turn = ++locking, patient = performance.now() - escaped < 2000;
    w.free = false;
    for (;;) {
      try {
        await canvas.requestPointerLock();
        // older browsers return nothing: the outcome arrives with the event
        if (!document.pointerLockElement) await pause(150);
      } catch { /* refused */ }
      if (w.state !== 'play') { unlock(); return; }
      if (turn !== locking) return;
      if (document.pointerLockElement || !patient || performance.now() - escaped > 2800) break;
      await pause(150);
      if (turn !== locking || w.state !== 'play') return;
    }
    if (!document.pointerLockElement) { w.free = true; api.toast('Il browser non blocca il mouse: trascina per guardarti attorno, clic breve per posare, destro per rompere.'); }
  }
  function play() { setState('play'); if (!running()) useItem(); drawBar(); drawTip(); lock(); }
  function unlock() { if (document.pointerLockElement) { ownUnlock = true; document.exitPointerLock(); } }
  document.addEventListener('pointerlockchange', () => {
    if (!w.on || document.pointerLockElement) return;
    if (ownUnlock) { ownUnlock = false; return; }
    escaped = performance.now();
    if (w.state === 'play') setState('menu');
  });

  root.addEventListener('pointerdown', (e) => { if (e.button === 0 && e.target.closest('button, summary, input[type=checkbox]')) sound('click'); });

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
    if (S.stringDraft) { const d = S.stringDraft, i = bar.indexOf(d.kind); S.stringDraft = null; if (i >= 0) w.slot = i; else bar[w.slot = place()] = d.kind; api.select(null); play(); S.stringDraft = d; holdItem(); drawTip(); }
    else if (S.selected === null) closeEdit();
  }));

  function openInv() {
    if (running()) return;
    if (S.carry) stepBack();
    setState('inv'); unlock();
    const el = $('wItems'), tell = (t = 'Un clic e ce l\'hai in mano. Con un numero da 1 a 9, mentre ci sei sopra, va in quel posto della barra.') => { $('wInvTip').textContent = say(t); };
    el.innerHTML = ''; tell();
    for (const [title, list] of CATALOG) {
      const sec = document.createElement('section');
      sec.innerHTML = `<h3>${title}</h3><div></div>`;
      for (const it of list) {
        const b = document.createElement('button');
        b.dataset.key = it.key;
        b.onpointerenter = b.onfocus = () => tell(`${it.name}: ${it.tip[0].toLowerCase()}${it.tip.slice(1)}`); b.onpointerleave = b.onblur = () => tell();
        b.innerHTML = `<img alt="" src="${icons.get(it.key)}"><span>${it.name}</span>`;
        b.onclick = () => { take(it.key, place()); play(); };
        sec.lastChild.appendChild(b);
      }
      el.appendChild(sec);
    }
    const sec = document.createElement('section');
    sec.innerHTML = '<h3>Macchine pronte</h3><div class="pf"></div>';
    for (const pf of api.PREFABS) {
      const b = document.createElement('button');
      b.innerHTML = '<span></span><small></small>'; b.children[0].textContent = pf.name; b.children[1].textContent = pf.sub;
      b.onclick = () => inHand(pf.make());
      sec.lastChild.appendChild(b);
    }
    el.appendChild(sec);
    drawGarage();
    garage.sync().then((more) => { if (more && w.state === 'inv') drawGarage(); }).catch(() => { /* offline: what is in this browser */ });
  }

  // ---------------------------------------------------------------- the garage
  // The machine you mean: the one you look at, else the nearest of those you have built.
  function mine() {
    const own = (p) => p && !p.fixed && !p.toy && !p.ramp, hit = aim?.coll === 'parts' && own(aim.obj) ? aim.obj : null;
    let best = hit;
    if (!best) for (let list = S.doc.parts.filter(own), i = 0, d = Infinity; i < list.length; i++) { const b = docBounds({ parts: [list[i]], pulleys: [], winches: [] }), q = Math.hypot((b.min[0] + b.max[0]) / 2 - w.pos.x, (b.min[1] + b.max[1]) / 2 - w.pos.y); if (q < d) { d = q; best = list[i]; } }
    if (!best) return null;
    const ids = api.moveSet(best.id, true).filter((o) => !o.fixed && !o.ramp).map((o) => o.id);
    return ids.length ? extract(S.doc, ids) : null;
  }
  function stow() {
    const doc = mine();
    if (!doc) { api.toast('Qui non c\'è ancora una tua macchina da mettere nel garage.'); return null; }
    if (doc.parts.length < 2) { api.toast('Un pezzo solo lo trovi già tra i pezzi: guarda una macchina intera.'); return null; }
    const plan = PLANS.find((p) => S.doc.settings?.guide?.id === p.id && S.doc.settings.guide.built), { m, isNew } = garage.add(doc, plan && !garage.items().some((q) => q.name === plan.name) ? plan.name : '');
    if (!m) { api.toast('Il garage è pieno: togli una macchina che non usi più.'); return null; }
    sound(isNew ? 'done' : 'pick');
    api.toast(isNew ? `"${m.name}" è nel garage. La ritrovi con E, in ogni prato e in ogni sfida.` : `Questa macchina è già nel garage: è "${m.name}".`);
    return m;
  }
  // Out of the garage into your hand: a click leaves it where you look.
  function inHand(doc) {
    play();
    placeCamera();
    if (!api.hold(doc)) return;
    api.updateGhost(cx(), cy()); api.carry.update(cx(), cy());
    holdItem(); sound('pick'); drawTip();
  }
  function drawGarage() {
    const el = $('wItems'), list = garage.items(), here = mine();
    el.querySelector('.wgar')?.remove();
    const sec = document.createElement('section');
    sec.className = 'wgar';
    sec.innerHTML = '<h3>Il mio garage</h3><div></div>';
    if (here && here.parts.length > 1) {
      const b = document.createElement('button');
      b.className = 'add'; b.innerHTML = '<b>+</b><span>Metti nel garage la tua macchina</span>';
      b.onclick = () => { if (stow()) drawGarage(); };
      sec.lastChild.appendChild(b);
    } else if (!list.length) sec.lastChild.outerHTML = '' + `<p>${say('Qui tieni le tue macchine: costruiscine una, guardala e premi K. Poi la richiami da qui in ogni prato e in ogni sfida.')}</p>`;
    const pic = pictures(view, list.map((m) => ({ key: m.id, parts: m.doc.parts, pulleys: m.doc.pulleys, winches: m.doc.winches, ropes: (m.doc.strings || []).filter((s) => !RODS[s.kind]).map((s) => (s.loop ? api.beltRoute(m.doc, s) : stringRoute(m.doc, s.anchors))).filter(Boolean), doc: m.doc.strings && m.doc })));
    for (const m of list) {
      const d = document.createElement('div');
      d.className = 'wcar';
      d.innerHTML = `<button class="pick"><img alt="" src="${pic.get(m.id)}"></button><input maxlength="40" aria-label="Nome della macchina"><button class="del" title="Togli dal garage" aria-label="Togli dal garage">×</button>`;
      const [pick, name, del] = d.children;
      pick.title = 'Prendila in mano'; pick.setAttribute('aria-label', `Prendi ${m.name}`);
      name.value = m.name;
      name.onchange = () => { name.value = garage.rename(m.id, name.value) || m.name; };
      name.onkeydown = (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); name.blur(); } };
      pick.onclick = () => inHand(m.doc);
      // one click takes it away, the same spot brings it back
      del.onclick = () => {
        garage.remove(m.id);
        d.innerHTML = '<span>Tolta dal garage</span><button>Rimettila</button>'; d.classList.add('gone');
        d.lastChild.onclick = () => { garage.restore(m); drawGarage(); };
      };
      sec.lastChild.appendChild(d);
    }
    el.prepend(sec);
  }
  function openChallenges() {
    setState('chal'); unlock();
    const el = $('wCards'), cur = game.now;
    el.innerHTML = '';
    const pic = pictures(view, CHALLENGES.map((c) => ({ key: 'sfida:' + c.id, parts: challengeDoc(c).parts, zone: c.zone })));
    for (const c of CHALLENGES) {
      const b = document.createElement('button'), rec = game.best[c.id];
      b.dataset.id = c.id;
      b.innerHTML = `<img alt="" src="${pic.get('sfida:' + c.id)}"><b></b><em></em><span></span><small></small>`;
      b.children[1].textContent = c.name; b.children[2].textContent = c.level; b.children[3].textContent = c.goal;
      b.children[4].textContent = [rec === undefined ? 'Ancora da vincere' : `${starsOf(c, rec)} record ${result(c, rec)}`, cur === c ? 'è quella aperta: riprendi' : ''].filter(Boolean).join(' · ');
      b.classList.toggle('won', rec !== undefined);
      b.onclick = () => { if (cur !== c) beginChallenge(c); play(); };
      el.appendChild(b);
    }
    $('wAgain').hidden = !cur;
  }
  function beginChallenge(c) {
    game.forget();
    api.challenge(c, (yours) => { goHome(); if (yours) api.toast('Ecco la macchina che avevi lasciato qui. Per ripartire da zero: Esc, Sfide, "Ricomincia da capo".'); });
    goHome();
  }
  function take(key, i) { if (!goesOn(ITEMS.get(key))) leaveString(); w.step = null; bar[i] = key; save(); w.slot = i; S.rimLay = ITEMS.get(key).gear ? 2 : 0; useItem(); holdItem(); drawBar(); drawTip(); sound('pick'); }

  // ---------------------------------------------------------------- mouse and keyboard
  let dragLook = null;
  function look(dx, dy) {
    if (Math.abs(dx) > 400 || Math.abs(dy) > 400) return; // a known browser hiccup
    if (dx || dy) idle = 0;
    const k = 0.0021 * opt.sens;
    w.yaw += dx * k;
    w.pitch = clamp(w.pitch - dy * k, -1.55, 1.55);
  }
  function button(b, isDown, t = performance.now()) {
    when = t;
    if (ride.on) return; // both hands on the wheel
    if (b === 0) (isDown ? useDown : useUp)();
    else if (b === 1) { if (isDown) pickItem(); }
    else if (b === 2) { if (!isDown) { breaking = 0; if (S.carry && press?.right) useUp(); return; } if (running()) { const id = S.drag ? S.drag.partId : pickBody()?.id; if (S.drag) letGo(); if (id !== undefined) freeze(id); return; } if (stepBack()) return; if (S.strand?.rod) return; if (S.strand?.end && extend()) return; if (S.strand && !S.strand.plus && !S.strand.end) { const i = S.strand.i; api.select(aim.id); api.removeNode(i); api.select(null); sound('pop'); return; } if (handy()) { press = { t: when, yaw: w.yaw, pitch: w.pitch, right: true }; if (!take3d({ whole: true })) press = null; return; } breakIt(); breaking = performance.now() + 380; }
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (w.on && w.state === 'edit') { // the numbers of a string: drag one to move it, right click takes it away
      const nd = api.pickNode(e.offsetX, e.offsetY);
      if (nd && e.button === 2 && !nd.plus) api.removeNode(nd.i);
      if (nd && e.button === 0) { S.nodeDrag = { sid: S.selected, i: nd.i, plus: nd.plus, x: e.offsetX, y: e.offsetY, moved: false, cand: null }; canvas.setPointerCapture(e.pointerId); }
      if (nd) return;
    }
    if (w.on && w.state === 'edit' && e.button === 0) { const hit = lookAt(e.offsetX, e.offsetY); if (hit) api.select(hit.id); else closeEdit(); return; }
    if (!w.on || w.state !== 'play' || e.pointerType === 'touch') return;
    if (w.free) { dragLook = { b: e.button, moved: 0 }; canvas.setPointerCapture(e.pointerId); return; }
    if (!document.pointerLockElement) lock();
  });
  canvas.addEventListener('pointermove', (e) => { if (!w.on || w.state !== 'edit') return; if (S.nodeDrag) api.updateNodeDrag(e.offsetX, e.offsetY); canvas.style.cursor = S.nodeDrag ? 'grabbing' : api.pickNode(e.offsetX, e.offsetY) ? 'grab' : ''; });
  canvas.addEventListener('pointerup', () => { if (w.on && w.state === 'edit' && S.nodeDrag) api.endNodeDrag(); });
  // mousedown, not pointerdown: a second button pressed while the first is held only shows up here
  canvas.addEventListener('mousedown', (e) => { if (!w.on || w.state !== 'play' || w.free) return; e.preventDefault(); if (document.pointerLockElement) button(e.button, true, e.timeStamp); });
  document.addEventListener('mouseup', (e) => {
    if (!w.on || w.state !== 'play' || w.touch) return;
    if (w.free) { if (dragLook && dragLook.moved < 5) { button(dragLook.b, true); button(dragLook.b, false); } dragLook = null; return; }
    button(e.button, false, e.timeStamp);
  });
  document.addEventListener('mousemove', (e) => {
    if (!w.on || w.state !== 'play' || w.touch) return;
    if (spin) { spinBy(e.movementX, e.movementY); return; }
    if (w.free) { if (dragLook) { dragLook.moved += Math.abs(e.movementX) + Math.abs(e.movementY); if (dragLook.moved >= 5) look(-e.movementX * 1.4, -e.movementY * 1.4); } return; }
    if (document.pointerLockElement) look(e.movementX, e.movementY);
  });
  canvas.addEventListener('wheel', (e) => {
    if (!w.on || w.state !== 'play') return;
    e.preventDefault();
    const d = Math.sign(e.deltaY || e.deltaX); // with Shift some systems scroll sideways
    if (!d) return;
    if (ride.on) ride.zoom(d);
    else if (running()) { if (S.drag && press) press.dist = clamp(press.dist - d * 8, 25, 400); else turnMotor(-d, 5); }
    else if (S.carry) turn('roll', d);
    else if (!S.blockDraft && !S.rimDraft && !S.nodeDrag) setSlot(w.slot + d);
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
    if (['chal', 'plans', 'help'].includes(w.state) && c === 'Escape') { setState('menu'); return; }
    if (w.state !== 'play') return;
    if (c === 'Escape') { setState('menu'); unlock(); return; } // most browsers keep it for themselves while the mouse is locked
    if (e.ctrlKey || e.metaKey) { if (c === 'KeyZ' || c === 'KeyY') { e.preventDefault(); undo(c === 'KeyY' || e.shiftKey); } return; }
    if (['Space', 'Tab', 'Quote', 'Slash', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'].includes(c)) e.preventDefault();
    if (running() && byKey(c)) { const m = byKey(c); if (m.kind === 'magnet') { if (!e.repeat && !S.paused) flip(m); } else w.keys.add(c); return; }
    if (!e.repeat) {
      const now = performance.now();
      if (ride.on && (c === 'Space' || c === 'KeyC')) { if (c === 'KeyC') { ride.swap(); w.pitch = seatPitch(); drawTip(); } else { sound('note', 0, 392); sound('note', 0, 494); } return; } // the horn
      if (c === 'Space') { if (now - lastSpace < 300) { w.fly = !w.fly; w.vel.z = 0; lastSpace = 0; api.toast(w.fly ? 'Voli: Spazio sale, Shift scende. Due colpi di Spazio per tornare a terra.' : 'Di nuovo a terra.'); } else lastSpace = now; }
      if (c === 'KeyW' && !ride.on) { if (now - lastW < 280) w.sprint = true; lastW = now; }
      if (/^(Digit|Numpad)[0-9]$/.test(c)) { const i = (+c.at(-1) + 9) % 10; if (!running()) setSlot(i); else if (i < motors.length) { w.motor = i; drawMotors(); } }
      else if (c === 'KeyE') (running() ? board : openInv)();
      else if (c === 'Enter' && running()) retry();
      else if (c === 'KeyP') toggleRun();
      else if (c === 'KeyX' && running()) setSlow(S.speed === 1);
      else if (c === 'KeyR' && !running()) { spin = { x: 0, y: 0, used: false, t: now, dir: e.shiftKey ? -1 : 1 } }
      else if (c === 'KeyT' && !running()) { if (!extend()) turn('tilt', e.shiftKey ? -1 : 1); }
      else if (S.carry && c.startsWith('Arrow')) { turn(c === 'ArrowLeft' || c === 'ArrowRight' ? 'yaw' : 'tilt', c === 'ArrowRight' || c === 'ArrowUp' ? 1 : -1); return; }
      else if ((c === 'KeyF' || c === 'Enter') && S.stringDraft) { const n = count(), grown = growing(), ok = api.finishString(); if (grown && !S.stringDraft) { grew(ok); return; } useItem(); if (count() !== n) { afterBuild(n); strung(); } drawTip(); }
      else if (c === 'KeyF' && !ride.on && !S.nodeDrag) openEdit();
      else if (c === 'KeyG' && !running()) { if (S.nodeDrag) tieNode(); else if (S.carry) dropIt(); else take3d(); }
      else if (c === 'KeyQ' && !running() && !S.carry && !S.nodeDrag) toggleHand();
      else if (c === 'KeyV' && !running() && !S.carry && !S.nodeDrag) take3d({ copy: true });
      else if (c === 'KeyZ' && !running()) { if (!stepBack()) undo(); }
      else if (c === 'KeyK' && !running() && !S.carry && !S.nodeDrag) stow();
      else if (c === 'KeyC') goHome();
      else if (c === 'KeyM') { opt.sound = !opt.sound; save(); api.toast(opt.sound ? 'Suoni accesi.' : 'Suoni spenti.'); }
      else if (c === 'KeyH' && guide.open && !(running() && game.now)) { closeGuide(); api.toast('Guida chiusa. La ritrovi nel menu, in "Costruisci con me".'); }
      else if (c === 'KeyH' && game.now) showSolution();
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
  // nobody is looking: the motors stop humming until you come back
  document.addEventListener('visibilitychange', () => { if (!ac) return; if (document.hidden) ac.suspend(); else if (w.on) ac.resume(); });

  // ---------------------------------------------------------------- fingers
  // A button does exactly what its key does.
  const send = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, cancelable: true }));
  const touch = createTouch({
    canvas, root, stick: $('wStick'), active: () => w.on && w.state === 'play',
    on: {
      press(code) {
        if (code === 'left' || code === 'right') button(code === 'left' ? 0 : 2, true);
        else if (code === 'wheel') turn('roll', 1);
        else if (code.startsWith('slot')) setSlot(+code.slice(4));
        else if (code === 'turbo') { w.turbo = !w.turbo; drawTip(); }
        else send('keydown', code);
      },
      release(code) { if (code === 'left' || code === 'right') button(code === 'left' ? 0 : 2, false); else if (/^[A-Z]/.test(code)) send('keyup', code); },
      look(dx, dy) { if (spin) spinBy(dx * 1.6, dy * 1.6); else look(dx * 2.5, dy * 2.5); },
      still() { idle = 0; },
      tap(x, y) {
        if (ride.on) return;
        if (S.carry || S.drag) { button(0, true); button(0, false); return; } // what you hold is in the middle: it stays there
        finger = { x, y, tap: true };
        showAim();
        if (running()) { if (aim && !told.pull) { told.pull = true; api.toast('Tieni premuto un pezzo e trascina il dito per tirarlo.'); } } else { button(0, true); button(0, false); }
        finger = null; showAim();
      },
      hold(x, y) {
        if (ride.on) return;
        finger = { x, y };
        showAim();
        if (aim || !running()) { navigator.vibrate?.(12); button(0, true, performance.now() - 400); }
      },
      move(x, y) { if (finger) { finger.x = x; finger.y = y; } },
      drop() {
        if (!finger) return;
        const far = press && strayed(press) > 0.05;
        button(0, false);
        if (S.carry && !far) stepBack(); // held and let go on the spot: nothing happened
        finger = null; showAim();
      },
      mode(on) { if (on !== !!w.touch) setTouch(on); },
    },
  });
  function setTouch(on) {
    w.touch = on; w.turbo = false; w.free = false;
    root.toggleAttribute('data-touch', on);
    tipNow = cornerNow = guideHtml = ''; $('wQuest').dataset.i = ''; game.redraw();
    $('wInvClose').textContent = on ? 'Torna a costruire' : 'Torna a costruire (E)'; $('wEditClose').textContent = on ? 'Chiudi' : 'Chiudi (F)';
    $('wChalP').textContent = say($('wChalP').dataset.t ||= $('wChalP').textContent); $('wEdHint').textContent = say($('wEdHint').dataset.t ||= $('wEdHint').textContent);
    $('wKeysBtn').textContent = on ? 'Come si gioca' : 'Tutti i tasti'; $('wHelpT').textContent = $('wKeysBtn').textContent;
    if (w.on) { drawBar(); drawTip(); }
  }

  // ---------------------------------------------------------------- menu
  // The first thing to do is always the big green button.
  const fresh = () => !opt.guided && opt.quests < 1 && !S.doc.parts.length && w.walked < 1;
  function drawMenu() {
    const first = fresh(), wins = CHALLENGES.filter((c) => game.best[c.id] !== undefined).length;
    $('wPlay').innerHTML = first ? '<b>Costruisci la tua prima macchina</b><small>Dieci pezzi, uno alla volta. Poi ci sali e la guidi</small>' : `<b>${w.walked > 0 ? 'Riprendi' : 'Entra nel mondo'}</b>`;
    $('wSfideN').textContent = wins ? `${wins} di ${CHALLENGES.length} vinte` : `${CHALLENGES.length} missioni da vincere`;
    $('wPlansN').textContent = 'Macchinina, gru, camion, catapulta';
  }
  function openPlans() {
    setState('plans'); unlock();
    const el = $('wPlanCards');
    el.innerHTML = '';
    const pic = pictures(view, PLANS.map((p) => { const { doc } = planDoc(p); return { key: 'guida:' + p.id, doc, parts: doc.parts.filter((q) => q.toy !== 'crate' || doc.strings.length), pulleys: doc.pulleys, winches: doc.winches, ropes: doc.strings.filter((s) => !RODS[s.kind]).map((s) => (s.loop ? api.beltRoute(doc, s) : stringRoute(doc, s.anchors))).filter(Boolean) }; }));
    for (const p of PLANS) {
      const b = document.createElement('button');
      b.dataset.id = p.id;
      b.innerHTML = `<img alt="" src="${pic.get('guida:' + p.id)}"><b></b><em></em><span></span><small></small>`;
      b.children[1].textContent = p.name; b.children[2].textContent = p.level; b.children[3].textContent = p.sub; b.children[4].textContent = `${p.parts.length} pezzi`;
      b.onclick = () => { openGuide(p.id); play(); };
      el.appendChild(b);
    }
  }
  $('wPlay').onclick = () => { if (fresh()) openGuide('auto'); play(); };
  $('wCostruisci').onclick = openPlans;
  $('wPlansClose').onclick = () => setState('menu');
  $('wNew').onclick = () => { api.newProject(); goHome(); play(); };
  $('wParco').onclick = () => { api.newProject(park(), 'Parco giochi'); opt.guided = true; save(); w.pos.set(-128, -700, groundAt(-128, -700)); w.vel.set(0, 0, 0); w.fly = false; unstick(); face([-20, -330, 0]); play(); api.toast('La gru è pronta: P per accenderla, E per salire, W A S D per guidare e V per la calamita.'); };
  $('wLoad').onclick = api.openProjects;
  $('wSfide').onclick = openChallenges;
  $('wKeysBtn').onclick = () => setState('help');
  $('wHelpClose').onclick = $('wChalClose').onclick = () => setState('menu');
  $('wAgain').onclick = () => { game.forget(); api.restart(challengeDoc(game.now)); goHome(); play(); api.toast('Si riparte da zero. Z ti ridà la macchina di prima.'); };
  $('wCad').onclick = () => leave();
  $('wInvClose').onclick = play;
  document.querySelectorAll('#wMenu [data-ex]').forEach((b) => (b.onclick = () => { api.example(+b.dataset.ex); goHome(); play(); }));
  view.setQuality(opt.look);
  $('wLook').value = opt.look;
  $('wLook').onchange = (e) => { opt.look = e.target.value; save(); view.setQuality(opt.look); };
  $('wSens').value = opt.sens;
  $('wSens').oninput = (e) => { opt.sens = +e.target.value; save(); };

  function enter(menu = false) {
    if (w.on) return;
    if (w.touch === undefined) setTouch(matchMedia('(hover: none) and (pointer: coarse)').matches);
    if (running()) api.stopSim();
    api.cancelDrafts(); api.select(null);
    if (view.schema) api.toggleSchema();
    makeIcons();
    env ||= buildScenery(view.renderer);
    view.onRestored = () => { env.shade(); view.shadeLand(); };
    w.on = true; S.world = w;
    $('app').classList.add('inworld'); root.hidden = false;
    view.setFirstPerson(true); view.setLevel(view.pace?.level || 0);
    view.resize();
    view.scene.add(env.root, outline, frame, patch, rope, dust.root, cues.root, game.root, guide.root, ride.doll);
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
    env.root.removeFromParent(); outline.removeFromParent(); frame.removeFromParent(); patch.removeFromParent(); rope.removeFromParent(); cues.root.removeFromParent(); game.root.removeFromParent(); guide.root.removeFromParent(); ride.doll.removeFromParent(); S.toy = null; S.rim = null; w.step = null; did.i = null; $('wArrow').hidden = true; noise.tick(null, [], false, 1);
    document.querySelector('.tabpane[data-pane="props"]').appendChild($('inspSec')); dust.root.removeFromParent();
    view.hand = null;
    view.setFirstPerson(false); view.setLevel(view.pace?.level || 0);
    root.hidden = true; $('app').classList.remove('inworld');
    view.resize();
    canvas.style.cursor = '';
    try { localStorage.setItem('robotbuilder.mode', 'cad'); } catch { /* ignore */ }
    api.left();
  }

  let wasRun = false, motorT = 0;
  let lastTick = 0, mown = -1, mownT = 0;
  function tick(dt, now) {
    if (running() !== wasRun) { wasRun = running(); modeChanged(); }
    if (w.state === 'play') {
      // real time in small steps, so a slow computer walks as fast as a quick one
      const real = Math.min(0.3, (now - lastTick) / 1000), n = Math.max(1, Math.ceil(real / 0.025));
      if (ride.on) rideTick(dt); else for (let i = 0; i < n; i++) movePlayer(real / n);
      if (breaking && now > breaking) { breakIt(); breaking = now + 240; }
      if (running() && !S.paused) drive(dt);
    }
    lastTick = now;
    if (ride.on) ride.camera(view.camera, w); else placeCamera();
    env.tick(now, view.camera.position);
    if (mown !== view.edition && now - mownT > 120) { mown = view.edition; mownT = now; env.mow(S.doc.parts.map((p) => docBounds({ parts: [p], pulleys: [], winches: [] }))); }
    // the light follows you, on a coarse grid so shadows do not shimmer
    const gx = Math.round(w.pos.x / 40) * 40, gy = Math.round(w.pos.y / 40) * 40;
    view.shine(gx, gy);
    view.ends = !running() && w.state === 'play' && handy();
    view.peek = !running() && w.state === 'play' && (item().tool === 'string' || !!S.nodeDrag || !!S.strand);
    if (w.state === 'play' && now - ghostT > 33) {
      ghostT = now;
      showAim();
      if (running()) { if (S.drag && press) { S.drag.target.copy(view.camera.position).addScaledVector(aimVec(), press.dist).multiplyScalar(0.001); if (S.drag.target.z < FLOOR.z / 1000) S.drag.target.z = FLOOR.z / 1000; } }
      else if (S.nodeDrag) { /* showAim has done it */ }
      else if (S.carry) api.carry.update(cx(), cy());
      else if (S.rimDraft) { if (press && now - press.t > 160) api.pullRim(rimSteps()); }
      else if (S.blockDraft) { if (press && now - press.t > 160) api.dragBlock(cx(), cy()); }
      else if (S.tool !== 'select') { if (guide.target && guideAim()) api.clearGhost(); else api.updateGhost(cx(), cy()); }
    }
    if (running()) tickMagnets();
    noise.tick(running() ? S.sim : null, running() ? S.doc.parts.filter((p) => p.toy) : [], opt.sound && w.state === 'play' && !S.paused, S.speed);
    if (running() && now - motorT > 60) { motorT = now; drawMotors(); }
    rope.visible = !!(S.drag?.point && running());
    if (rope.visible) { const a = rope.geometry.attributes.position, p = S.drag.point, q = S.drag.target; a.setXYZ(0, p.x * 1000, p.y * 1000, p.z * 1000); a.setXYZ(1, q.x * 1000, q.y * 1000, q.z * 1000); a.needsUpdate = true; }
    // while R is held the two rings show what the mouse will do
    if (spin && now - spin.t > 160) { const p = turning(), q = p && extent(p); if (q) cues.hold(q.at, q.r, tiltAxis()); }
    cues.tick(dt, now, view.camera.position);
    if (!running()) view.tickMotion(dt);
    // running widens the view a little
    const fov = (view.persp.aspect < 1 ? 88 : 72) + (ride.on ? clamp(ride.info.speed / 260, 0, 1) * 12 : 0) + (w.sprint && Math.hypot(w.vel.x, w.vel.y) > 60 ? 7 : 0);
    if (Math.abs(view.persp.fov - fov) > 0.05) { view.persp.fov += (fov - view.persp.fov) * (1 - Math.exp(-dt * 9)); view.persp.updateProjectionMatrix(); }
    tickQuests(now);
    dust.tick(dt, view.camera.position, now);
    swing = Math.max(0, swing - dt * 5);
    if (hand.held) {
      const a = Math.sin(swing * Math.PI), asp = view.persp.aspect;
      if (hand.camera.aspect !== asp) { hand.camera.aspect = asp; hand.camera.updateProjectionMatrix(); }
      // it lags a little behind the eyes, swings with the steps and rises when you change it
      const soft = 1 - Math.exp(-dt * 12);
      hand.sx += (clamp(short(w.yaw - (hand.yaw ?? w.yaw)) * 9, -0.9, 0.9) - hand.sx) * soft; hand.sy += (clamp((w.pitch - (hand.pitch ?? w.pitch)) * 9, -0.7, 0.7) - hand.sy) * soft;
      hand.yaw = w.yaw; hand.pitch = w.pitch;
      hand.up = Math.min(1, hand.up + dt * 6);
      const x = 5.13 * asp * (asp > 1.6 ? 0.78 : 0.82), down = (1 - hand.up) ** 2 * 3.4, stride = w.ground && !w.fly ? Math.min(1, Math.hypot(w.vel.x, w.vel.y) / 88) : 0;
      hand.held.visible = w.state === 'play' && !S.carry && !ride.on && !(w.touch && asp < 1);
      hand.held.position.set(x - a * 1.6 - hand.sx + Math.cos(w.bob * 0.5) * 0.16 * stride, 11 + a * 1.6, -3.35 + a * 0.6 - hand.sy - down + Math.abs(Math.sin(w.bob * 0.5)) * 0.2 * stride);
      hand.held.rotation.x = -a * 0.7;
    }
  }
  return Object.assign(w, { enter, leave, tick, goHome, respawn: goHome, setSlot, take, toggleRun, play, button, look, turn, bar, guide, ride });
}
