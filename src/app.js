import './style.css';
import { createCarry } from './carry.js';
import { createWorld } from './world.js';
import { challengeDoc } from './challenges.js';
import { View, THREE, stringColor } from './scene.js';
import { ViewCube } from './viewcube.js';
import { initPhysics, simulate, stringRoute } from './physics.js';
import { struck } from './rope.js';
import { fingerDemo, fingerBeltDemo, armDemo } from './demo.js';
import { pictures } from './pictures.js';
import { forTouch } from './touch.js';
import { openStore, createSaver, lastProjectId, setLastProjectId, saveFile } from './storage.js';
import { servoParams, drumParams } from './mjcf.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { merge, withDependents, boundsOf, cloneItems, xfShift, xfMirrorX, sceneTree, rotateItems, bom, bomCsv, interferences } from './ops.js';
import {
  P, BEAM_W, LAYER, rad, emptyDoc, holePos, holeAt, holeIndexAt, layerBehind, pinAt, pinMembers, findById, prune, BEAM_COLORS, BLOCK_COLORS, PIN_LABEL,
  STRING_LABEL, stringLabel, RODS, isRod, FLOOR, wallToStand, EPS, guidePos, anchorPos, mountOf, fam, NVEC, toWorld, toFam, footOf, famQuat, isBeam, isBlock, isServo, holeWorld,
  guideWorld, wheelWorld, worldToLocal, partPose, SERVO_MODELS, servoSpec, PULLEY_SIZES, winchForce, solidBox, digs, boxesOverlap, glueLinks, stuckPairs,
  shaftMembers, shiftItem, partLabel, docBounds, toySize, toyPart, magnetPart, rampPart, smooth, onePiece, WHEELS, GEARS, gearAt, gearHoles, gearPhases, meshing, rimSize, beltOf, beltRoute, axleOf, drumOf, wheelOf, onRing, wheelAt, wheelAxis, hubOf, isSpin, motorName, GUIDE_OFF, GUIDE_R, HOLE_R, gapOf, passing,
} from './model.js';

const $ = (id) => document.getElementById(id);
const fmt = (x, d = 1) => x.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });

// ------------------------------------------------------------------ state
const S = {
  hand: 'move', // what the hand shows on a selection: move arrows or turning rings
  doc: emptyDoc(),
  projectId: null,
  projectName: 'Progetto senza nome',
  undo: [], redo: [],
  tool: 'block',
  pinType: 'hinge',
  stringKind: 'string',
  layerMode: 'auto',
  blockColor: BLOCK_COLORS[0],
  servoModel: 'SG90',
  servoAngle: 0,
  pulleyR: 6,
  tab: 'controls', peak: {}, rot: null, box: null, clip: [],
  tour: null,          // guided tutorial: {i, doneAt, was}
  nodeSel: null, nodeHot: null, nodeDrag: null, strand: null, // string path editing
  typed: { v: '', a: '', f: 0 }, // dimension being typed: value, angle, active field
  join: null,          // join tool: {id, i} the beam hole that will be moved
  draw: null,          // beam being drawn: {n, start:{x,z,base}, layer, sgn}
  blockDraft: null,    // block being stretched: {a, b, normal}
  rim: null, gear: false, rimLay: 0, // the wheel to place, cells across; on the grass 0 rolls away from you, 1 across, 2 lies flat
  rimDraft: null,      // wheel being stretched: {h, base, want, size, tight}
  stringDraft: null,   // {kind, anchors}
  hover: null,
  selected: null,      // id of the piece shown in the panel
  multi: [],           // ids when more than one piece is selected
  hidden: new Set(),   // pieces hidden from view (not saved)
  measure: null,       // tape measure: {a, b}
  showCom: false,
  seq: null,           // pose sequence being played: {i, t}
  mode: 'edit',        // 'edit' | 'run'
  paused: false,
  speed: 1,
  sim: null,
  preview: null,       // Sim compiled for the edit pose (string paths, warnings)
  controls: { winch: {}, servo: {} },
  drag: null,
  dirty: false,
};

function cannotStart(msg) { $('loading').classList.add('err'); $('loading').querySelector('span').textContent = msg; }
const view = (() => {
  try { return new View($('viewport')); } catch (e) { cannotStart('Il browser non riesce a disegnare in 3D. Attiva l\'accelerazione hardware nelle sue impostazioni, oppure prova con Chrome, Edge o Firefox.'); throw e; }
})();
const cube = new ViewCube($('navcube'), view);
$('navcube').prepend(cube.renderer.domElement);
let store = null;

// ------------------------------------------------------------------ hint strip
const HINTS = {
  select: '<b>Clicca</b> un pezzo, <b>Shift+clic</b> ne aggiunge, <b>Shift+trascina</b> nel vuoto fa un riquadro, <b>doppio clic</b> prende il gruppo. <b>Frecce</b> spostano, <b>Q</b> passa da Sposta a Ruota (anelli da tirare), oppure <b>Shift+tasto destro</b> trascinato accanto a una freccia, <b>piastrine</b> allungano: mentre tiri puoi scrivere il numero. <b>R</b> ruota, <b>H</b> nasconde, <b>Ctrl+C/V</b> copia.',
  measure: 'Clicca due punti per misurare la distanza: si aggancia ai fori. <b>Esc</b> toglie la misura.',
  block: '<b>Clicca una faccia</b> (il terreno o un altro pezzo) per appoggiarci un blocco. <b>Trascina</b> per farne uno lungo o una piastra. <b>Clic destro</b> lo toglie. I blocchi che si toccano restano incollati.',
  block1: 'Rilascia per posare il blocco, oppure <b>scrivi la lunghezza in fori</b> e premi <b>Invio</b>. <b>Esc</b> annulla.',
  beam0: 'Clicca un <b>foro</b> dove inizia la trave: di una trave o di un blocco, oppure un punto del terreno. La trave si stende sul piano della faccia che clicchi.',
  beam1: 'Muovi il mouse e clicca dove finisce, oppure <b>scrivi i fori</b>, <b>Tab</b> per l\'angolo e <b>Invio</b>. Ogni nuova trave nasce <b>imperniata</b> al foro di partenza. <b>Esc</b> per finire.',
  join0: '<b>Unisci</b>: clicca il foro della trave che vuoi spostare.',
  join1: 'Ora clicca il foro di destinazione (il terreno, un altro pezzo, l\'albero di un servo): la trave ci va da sola e viene imperniata. <b>Esc</b> annulla.',
  pin: 'Clicca un foro per metterci un perno: unisce il pezzo con quello che c\'è dietro. Clicca un perno esistente per <b>cambiarne il tipo</b>.',
  servo: 'Clicca un foro per montarci il <b>servo</b>: l\'albero esce verso di te. <b>R</b> gira il corpo. Poi appoggia una trave o un blocco sull\'albero: è quello che il servo fa girare.',
  pulley: 'Clicca un foro per montarci una <b>puleggia</b>: il filo ci gira attorno e cambia direzione.',
  string0: 'Clicca il punto di partenza del filo: un <b>verricello</b> (filo motorizzato), un foro o una puleggia. Per un <b>anellino</b> punta <b>di fianco alla trave</b>: si aggancia da solo.',
  string1: 'Clicca in ordine i punti da cui passa: fori, <b>anellini</b> (punta di fianco alla trave), pulegge (dal <b>lato</b> in cui vuoi il filo). I numeri mostrano il percorso. <b>Backspace</b> toglie l\'ultimo punto, doppio clic o <b>Invio</b> chiude, <b>Esc</b> annulla.',
  winch: 'Clicca un foro per montare un <b>verricello</b>: poi partici con un filo e lo comandi con lo slider.',
  erase: 'Clicca quello che vuoi togliere.',
  reroute: 'Rifai il percorso: clicca di nuovo, in ordine, tutti i punti da cui passa il filo (verricello, fori, <b>anellini</b>, pulegge). <b>Esc</b> lascia il percorso di prima.',
  run: 'Simulazione in corso: usa gli <b>slider</b> a destra o <b>trascina</b> i pezzi. Premi ■ per tornare a costruire.',
};
function updateHint() {
  let k = S.tool;
  if (S.mode === 'run') k = 'run';
  else if (S.tool === 'beam') k = S.draw ? 'beam1' : 'beam0';
  else if (S.tool === 'block') k = S.blockDraft ? 'block1' : 'block';
  else if (S.tool === 'join') k = S.join ? 'join1' : 'join0';
  else if (S.tool === 'string') k = S.stringDraft?.replaceId != null && !S.stringDraft.anchors.length ? 'reroute' : S.stringDraft ? 'string1' : 'string0';
  $('hint').innerHTML = HINTS[k] || '';
}

let toastT = 0;
function toast(msg) {
  if (S.world?.touch) msg = forTouch(msg);
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = ''; // comes in again even if one was there
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), Math.max(2600, 1400 + msg.length * 55)); // long enough to be read
}

// ------------------------------------------------------------------ undo / commit
function snapshot() { return JSON.stringify(S.doc); }
function pushUndo() { S.undo.push(snapshot()); if (S.undo.length > 150) S.undo.shift(); S.redo = []; }
function commit() {
  const belts = S.doc.strings.filter((s) => s.loop).map((s) => [s, new Set(s.anchors.map((a) => a.id))]);
  prune(S.doc);
  if (belts.some(([s, on]) => !S.doc.strings.includes(s) && [...S.doc.pulleys, ...S.doc.winches].filter((w) => on.has(w.id)).length > 1)) toast('La cinghia è uscita: le sue pulegge non girano più nello stesso verso.');
  S.multi = S.multi.filter((id) => findById(S.doc, id));
  if (S.multi.length < 2) { S.selected = S.multi[0] ?? S.selected; S.multi = []; }
  if (S.selected !== null && !findById(S.doc, S.selected)) S.selected = S.multi[0] ?? null;
  view.rebuild(S.doc);
  applyHidden();
  for (const id of selIds()) view.setHighlight(id, true, 0x3a6fd8);
  updateGizmo();
  schedulePreview();
  renderPanel();
  markDirty();
  refreshUndoButtons();
}
function undo() {
  if (S.mode === 'run' || !S.undo.length) return;
  S.redo.push(snapshot());
  S.doc = JSON.parse(S.undo.pop());
  cancelDrafts();
  commit();
}
function redo() {
  if (S.mode === 'run' || !S.redo.length) return;
  S.undo.push(snapshot());
  S.doc = JSON.parse(S.redo.pop());
  cancelDrafts();
  commit();
}
function refreshUndoButtons() {
  $('btnUndo').disabled = !S.undo.length || S.mode === 'run';
  $('btnRedo').disabled = !S.redo.length || S.mode === 'run';
}

// ------------------------------------------------------------------ saving
// S.dirty: there are changes not yet handed to the saver. From there on they are its business:
// it holds on to every project until it is written, even after another one was opened.
let saveT = 0, saveTold = false;
const savedText = () => (store?.remote ? 'Salvato sul server' : 'Salvato qui');
const saver = createSaver((state, times, e) => {
  $('saveState').textContent = state === 'busy' ? 'Salvo…' : state === 'failed' ? 'Non salvato, riprovo' : S.dirty ? 'Modifiche non salvate' : savedText();
  if (state === 'failed' && times === 2) { saveTold = true; toast(e?.code === 'full' ? 'Questo browser non ha più spazio: elimina qualche progetto, o esporta questo in un file.' : 'La rete non risponde. Il tuo lavoro è al sicuro in questo browser, lo mando al server appena torna.'); }
  if (state === 'saved' && saveTold) { saveTold = false; toast('Di nuovo tutto salvato.'); }
});
function markDirty() {
  S.dirty = true;
  $('saveState').textContent = 'Modifiche non salvate';
  clearTimeout(saveT);
  saveT = setTimeout(saveNow, 1200);
}
function saveNow() {
  clearTimeout(saveT);
  if (!store || !S.dirty) return;
  if (!S.projectId) S.projectId = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  S.dirty = false;
  setLastProjectId(S.projectId);
  // a copy of its own: the design goes on changing while it travels. A piece still in your hand is where you took it.
  const doc = S.carry && S.undo.length ? S.undo[S.undo.length - 1] : JSON.stringify(S.doc);
  saver.put(store.keep(S.projectId, S.projectName, { ...JSON.parse(doc), controls: JSON.parse(JSON.stringify(S.controls)) }));
}

function loadProject(p) {
  stopSim();
  saveNow();
  S.projectId = p.id;
  S.projectName = p.name || 'Progetto senza nome';
  $('projName').value = S.projectName;
  S.doc = migrate(p.doc);
  S.controls = p.doc.controls || { winch: {}, servo: {} };
  delete S.doc.controls;
  S.undo = []; S.redo = [];
  S.selected = null; S.multi = []; S.hidden.clear(); S.measure = null; S.seq = null;
  drawMeasure(); applyHidden();
  cancelDrafts();
  view.rebuild(S.doc);
  resetView(false);
  if (S.world) S.world.respawn();
  if (S.doc.parts.length) { setTool('select', true); updateHint(); }
  schedulePreview();
  renderPanel();
  refreshUndoButtons();
  setLastProjectId(p.id);
  $('chkGravity').checked = S.doc.settings?.gravity !== false;
  $('saveState').textContent = savedText();
}

// Flat upright designs open from the front, anything built in space from three quarters.
const isFlat = (doc) => doc.parts.some(isBeam) && doc.parts.every((p) => (isBeam(p) && fam(p) === 'y') || (isBlock(p) && p.s[1] === 1));
function resetView(animate) {
  if (S.doc.parts.length && isFlat(S.doc)) view.frontView(animate); else view.isoView(animate);
}

function migrate(doc) {
  const d = { ...emptyDoc(), ...JSON.parse(JSON.stringify(doc)) };
  d.settings = { gravity: true, ...(doc.settings || {}) };
  return wallToStand(d);
}

// It is saved from the first change on: a meadow nobody touched leaves nothing behind in the list.
function newProject(doc = emptyDoc(), name = 'Progetto senza nome', id = null) {
  stopSim();
  saveNow();
  S.projectId = id;
  S.projectName = name;
  $('projName').value = name;
  S.doc = migrate(doc);
  S.controls = { winch: {}, servo: {} };
  S.undo = []; S.redo = [];
  S.selected = null; S.multi = []; S.hidden.clear(); S.measure = null; S.seq = null;
  drawMeasure(); applyHidden();
  cancelDrafts();
  view.rebuild(S.doc);
  resetView(S.doc.parts.length > 0);
  if (S.doc.parts.length) { setTool('select', true); updateHint(); }
  schedulePreview();
  renderPanel();
  refreshUndoButtons();
  $('chkGravity').checked = S.doc.settings.gravity !== false;
  $('saveState').textContent = '';
}
// One project for each challenge: opened again, it gives back the machine you left there.
function openChallenge(c, back) {
  const id = 'sfida-' + c.id;
  newProject(challengeDoc(c), 'Sfida: ' + c.name, id);
  const doc = S.doc, still = () => S.doc === doc && S.mode === 'edit' && !S.undo.length;
  store?.load(id).then((p) => {
    if (!p || p.doc.settings?.challenge !== c.id || !still()) return;
    // what the challenge needs must still be there
    const has = (l, q) => l.filter((o) => o.role === q.role && !!o.fixed === !!q.fixed && o.toy === q.toy).length;
    if (doc.parts.some((q) => (q.role || q.fixed) && has(p.doc.parts, q) < has(doc.parts, q))) return;
    loadProject(p);
    back(S.doc.parts.some((q) => !q.fixed));
  }, () => { if (S.doc === doc && S.projectId === id) S.projectId = null; }); // what is there cannot be seen: leave it alone
}
// From scratch, in the same project. Ctrl+Z gives the machine back.
function restart(doc) {
  stopSim(); cancelDrafts();
  pushUndo();
  S.doc = migrate(doc); S.controls = { winch: {}, servo: {} };
  commit();
}

// ------------------------------------------------------------------ physics preview in edit mode
let prevT = 0;
function schedulePreview() {
  clearTimeout(prevT);
  prevT = setTimeout(runPreview, S.world && !S.doc.strings.length ? 400 : 60); // in the world pieces come fast: wait for a pause
}
function runPreview() {
  if (S.mode === 'run') return;
  S.preview?.dispose();
  S.preview = null;
  if (S.world && !S.doc.strings.length) return; // only strings are drawn from the physics, the rest is for the project view
  let warnings = [];
  try {
    if (S.doc.parts.length || S.doc.strings.length) {
      S.preview = simulate(S.doc);
      warnings = S.preview.warnings;
    }
  } catch (e) {
    warnings = [{ level: 'error', text: 'Il modello non si compila: ' + String(e.message || e).replace(/^MuJoCo Error:\s*/, '').split('\n')[0] }];
  }
  S.warnings = [...warnings, ...interferences(S.doc)];
  S.mass = S.preview ? S.preview.massProps().mass : 0;
  for (const l of document.querySelectorAll('[data-len]')) if (S.preview) l.querySelector('.num').textContent = `${fmt(S.preview.tendonLength(+l.dataset.len) * 1000, 1)} mm`;
  drawStrings();
  renderWarnings();
  renderControls();
  renderModel();
  renderSeq();
  updateCom();
}

// strings that jumped to the other side of a pulley during the run make everything shake
function reportSnaps() {
  S.snapsShown = S.sim.snaps.size;
  const extra = [...S.sim.snaps].map((sid) => {
    const s = S.doc.strings.find((x) => String(x.id) === String(sid));
    return { level: 'warn', text: `${s ? stringName(s) : 'Un filo'} scatta dall'altra parte di una puleggia quando il giunto si piega: per questo trema. Di solito succede se è legato troppo vicino alla ruota (a un solo foro): legalo un foro più in là.`, ids: s ? [s.id] : [] };
  });
  S.warnings = [...S.sim.warnings, ...extra];
  renderWarnings();
  toast(S.world ? 'Il filo è saltato dall\'altra parte di una puleggia. Torna a costruire (P), prendilo con la mano e legalo un po\' più lontano dalla ruota.' : 'Un filo scatta su una puleggia: guarda «Da controllare»');
}

let nodeLabels = [], nodeList = [], nodesReady = false;
function drawStrings() {
  const sim = S.mode === 'run' ? S.sim : S.preview;
  const paths = new Map(), tensions = {};
  if (sim) {
    for (const s of S.doc.strings) {
      const p = sim.tendonPath(s.id);
      if (p) { const mm = p.map((q) => q.map((v) => v * 1000)); mm.wraps = p.wraps; mm.over = p.over.map((g) => sim.pulleyOf(g)); mm.loose = p.loose; if (p.round) { mm.slip = p.slip * 1000; mm.round = p.round * 1000; } paths.set(s.id, mm); }
      if (S.mode === 'run') { const T = sim.tension(s.id), was = (sim.shown ||= {})[s.id] ?? T; tensions[s.id] = sim.shown[s.id] = was + (T - was) * 0.3; } // steadier than the eye would see it
      const w = s.anchors.find((a) => a.t === 'winch');
      const wo = w && S.doc.winches.find((x) => x.id === w.id);
      s.fmaxRef = wo ? winchForce(wo) : 3;
    }
  }
  view.syncStrings(paths, tensions, S.mode === 'run' ? sim : null);
  if (S.mode === 'edit' && nodesReady) updateNodes();
  return { paths, tensions };
}

// ------------------------------------------------------------------ simulation
function startSim() {
  if (S.mode === 'run') { S.paused = !S.paused; syncRunUI(); return; }
  cancelDrafts();
  try {
    S.sim = simulate(S.doc);
  } catch (e) {
    toast('Non riesco a simulare: ' + String(e.message || e).split('\n')[0]);
    return;
  }
  S.sim.setControls(S.controls);
  S.mode = 'run';
  S.paused = false;
  S.warnings = S.sim.warnings;
  S.snapsShown = 0;
  S.peak = {};
  if (S.tab !== 'controls') setTab('controls');
  renderWarnings();
  syncRunUI();
  renderPanel();
  updateGizmo();
}
function stopSim() {
  if (S.mode !== 'run') return;
  S.seq = null;
  S.sim?.dispose();
  S.sim = null;
  S.mode = 'edit';
  S.drag = null;
  view.resetPose();
  view.setLabels([]);
  syncRunUI();
  schedulePreview();
  renderPanel();
}
function syncRunUI() {
  const run = S.mode === 'run';
  const b = $('btnPlay');
  b.classList.toggle('running', run && !S.paused);
  b.querySelector('span').textContent = !run ? 'Simula' : S.paused ? 'Riprendi' : 'Pausa';
  b.querySelector('svg').innerHTML = run && !S.paused ? '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>' : '<path d="M7 4v16l13-8z"/>';
  $('btnStop').disabled = !run;
  $('runinfo').hidden = !run;
  $('runinfo').classList.toggle('paused', S.paused);
  $('btnPause').textContent = S.paused ? 'Riprendi' : 'Pausa';
  document.querySelectorAll('.tools button').forEach((t) => (t.disabled = run && t.dataset.tool !== 'select'));
  if (run) setTool('select', true);
  refreshUndoButtons();
  updateHint();
  renderSubtools();
}

// mouse drag ("hand of god") during the simulation
function dragForce(sim) {
  const d = S.drag;
  if (!d) return;
  const pose = sim.bodyPose(d.partId);
  if (!pose) return;
  const q = new THREE.Quaternion(pose.quat[1], pose.quat[2], pose.quat[3], pose.quat[0]);
  const p = d.local.clone().applyQuaternion(q).add(new THREE.Vector3(...pose.pos));
  // as strong as the whole mechanism needs, but never so much that a light piece starts to shake
  const M = sim.model, b = sim.bodyId[d.partId], dt = M.opt.timestep, m = M.body_subtreemass[M.body_rootid[b]] || 0.01, mb = M.body_mass[b] || 0.001;
  const k = Math.max(4, Math.min(m * 700, (0.02 * mb) / (dt * dt))), c = Math.max(0.05, Math.min(1.4 * Math.sqrt(k * m), (0.15 * mb) / dt)); // N/m, N*s/m
  const v = d.prev ? p.clone().sub(d.prev).divideScalar(sim.model.opt.timestep) : new THREE.Vector3();
  d.prev = p.clone();
  const F = d.target.clone().sub(p).multiplyScalar(k).clampLength(0, Math.max(1, m * 60)).sub(v.multiplyScalar(c));
  sim.applyForce(d.partId, [p.x, p.y, p.z], [F.x, F.y, F.z]);
  d.point = p;
}

// ------------------------------------------------------------------ hover targets
const snapP = (v) => Math.round(v / P) * P;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const famTag = (o, n) => { if (n !== 'y') o.n = n; return o; };

// Centre of the visible face of a hole: its lattice point pushed half a beam towards the eye side.
function facePoint(n, x, z, layer, sgn, extra = 0) {
  const w = toWorld(n, x, z, layer), N = NVEC[n], k = sgn * (BEAM_W / 2 + extra);
  return { x: w.x + N[0] * k, y: w.y + N[1] * k, z: w.z + N[2] * k };
}

// Finds the "socket" under the cursor: a hole of a beam, a cell face of a block, a point of the
// ground, and (for strings) wheels and eyelets. A socket says which family it belongs
// to (n), where it is in that family (x, z, layer) and which side you are looking at it from (sgn):
// new pieces go on layer + sgn. Only what is actually visible counts, like pointing at it.
// In the world, with a string in hand: what you get of a beam is what you look at on the beam itself, from
// any side and any distance. The holes for the middle of it, the eyelets for its edges, its sides and the
// air just beside them. `score` is 0 on the beam, else how far beside it you are looking (mm).
function beamSpot(part, surf) {
  const n = fam(part), a = rad(part.angle), c = Math.cos(a), s = Math.sin(a), H = BEAM_W / 2, end = (part.holes - 1) * P;
  const own = (p) => { const q = toFam(n, p), dx = q.x - part.x, dz = q.z - part.z; return [dx * c + dz * s, dz * c - dx * s, (q.layer - part.layer) * P]; };
  const o = surf.ray.origin, O = own(o), E = own({ x: o.x + surf.ray.direction.x, y: o.y + surf.ray.direction.y, z: o.z + surf.ray.direction.z }), D = E.map((v, k) => v - O[k]);
  let t0 = 0, t1 = Infinity, face = -1; // where the look goes into the beam, and through which face
  [[-H, end + H], [-H, H], [-H, H]].forEach(([lo, hi], k) => {
    const v = Math.abs(D[k]) < 1e-9 ? 1e-9 : D[k], q = [(lo - O[k]) / v, (hi - O[k]) / v].sort((x, y) => x - y);
    if (q[0] > t0) { t0 = q[0]; face = k; }
    t1 = Math.min(t1, q[1]);
  });
  const hit = face >= 0 && t0 < t1;
  let ring = null;
  for (let i = 0; i < part.holes; i++) for (const side of [1, -1]) {
    const v = [i * P - O[0], side * GUIDE_OFF - O[1], -O[2]], t = v[0] * D[0] + v[1] * D[1] + v[2] * D[2], d = Math.hypot(v[0] - t * D[0], v[1] - t * D[1], v[2] - t * D[2]);
    if (t > 1 && (!ring || d < ring.d - 0.2 || (d < ring.d + 0.2 && t < ring.t))) ring = { i, side, t, d };
  }
  const guide = (i, side, score, depth) => { const q = guidePos(part, i, side); return { t: 'guide', part, i, side, n, x: q.x, z: q.z, layer: part.layer, sgn: view.facing(n, holeWorld(part, i)), score, depth, d: score }; };
  if (ring && ring.d < 2.1 && ring.t < (hit ? t0 + 1 : Infinity) && ring.t < surf.distance + 2.5) return guide(ring.i, ring.side, 0, ring.t);
  if (hit && t0 < surf.distance + 3) {
    const at = O.map((v, k) => v + D[k] * t0), i = clamp(Math.round(at[0] / P), 0, part.holes - 1);
    if (face === 1 || Math.abs(at[1]) > HOLE_R) return guide(i, Math.sign(at[1]) || 1, 0, t0);
    const h = holePos(part, i);
    return { t: 'hole', part, i, n, x: h.x, z: h.z, layer: part.layer, sgn: face === 2 ? Math.sign(at[2]) : view.facing(n, holeWorld(part, i)), score: 0, depth: t0, d: 0 };
  }
  // beside it: farther away the same angle is worth more millimetres
  if (!ring || ring.t > surf.distance + 6) return null;
  const room = surf.id !== undefined && surf.id !== part.id ? 2.6 : Math.hypot(clamp(ring.t * 0.045, 2.6, 7), P / 2);
  return ring.d < room ? guide(ring.i, ring.side, ring.d, ring.t) : null;
}

// How big a millimetre is on the screen there, facing you.
function pxPerMm(p) { const u = new THREE.Vector3(0, 1, 0).applyQuaternion(view.camera.quaternion), a = view.project(p), b = view.project({ x: p.x + u.x * 5, y: p.y + u.y * 5, z: p.z + u.z * 5 }); return Math.hypot(a.x - b.x, a.y - b.y) / 5; }
// The free place on the shaft of a motor. If something is on it already a pulley goes in front of that,
// the rest has no room there: null.
function onShaft(servo, hub) {
  const n = fam(servo), dir = servo.dir || 1, at = { n, x: servo.x, z: servo.z, sgn: dir, d: 0 }, off = (o) => view.skip?.has(o.id);
  for (let L = servo.layer, under = null, k = 0; k < 4; k++, L += dir) {
    const h = holeAt(S.doc, n, servo.x, servo.z, L), part = h?.kind === 'part' && !off(h.part) ? h.part : null;
    if (!part && ![...S.doc.pulleys, ...S.doc.winches].some((w) => fam(w) === n && w.layer === L && Math.hypot(w.x - servo.x, w.z - servo.z) < 0.5 && !off(w))) return under ? { t: 'hole', part: under.part, i: under.i, layer: L - dir, ...at } : k < 2 ? { t: 'shaft', servo, layer: L - dir, ...at } : null;
    if (!hub) return null;
    under = part ? h : null;
  }
  return null;
}

// opts.motor: for what goes on a shaft, looking at any part of the motor is enough ('front': at the face
// the shaft comes out of).
function hoverTarget(sx, sy, opts = {}) {
  const doc = S.doc;
  const surf = view.pickSurface(sx, sy);
  const o = surf.ray.origin, dr = surf.ray.direction;
  const depthOf = (p) => (p.x - o.x) * dr.x + (p.y - o.y) * dr.y + (p.z - o.z) * dr.z;
  const famOk = (n) => !opts.fam || opts.fam === n;

  let wheel = null;
  if (opts.wheels) {
    for (const [list, t] of [[doc.winches, 'winch'], [doc.pulleys, 'pulley']]) {
      for (const w of list) {
        const n = fam(w), cw = wheelWorld(w);
        if (depthOf(cw) < 1 || depthOf(cw) > surf.distance + w.r + 6) continue;
        const c = view.project(cw);
        const e1 = view.project(toWorld(n, w.x + w.r, w.z, w.layer)), e2 = view.project(toWorld(n, w.x, w.z + w.r, w.layer));
        const rpx = Math.max(Math.hypot(e1.x - c.x, e1.y - c.y), Math.hypot(e2.x - c.x, e2.y - c.y));
        const d = Math.hypot(sx - c.x, sy - c.y);
        if (d < Math.max(rpx * 1.08 + 2, S.world ? 13 : 0) && (!wheel || d < wheel.d)) {
          const fp = view.famPoint(sx, sy, n, w.layer);
          let sxv = 1, szv = 0;
          if (fp) { const L = Math.hypot(fp.x - w.x, fp.z - w.z) || 1; sxv = (fp.x - w.x) / L; szv = (fp.z - w.z) / L; }
          wheel = { t, id: w.id, n, x: w.x, z: w.z, layer: w.layer, sgn: w.dir || 1, d, sx: sxv, sz: szv, depth: depthOf(cw) };
        }
      }
    }
  }

  // the space between two pulleys that face each other: a string can go through it. With something close
  // behind it that would do as well, only if it is narrow.
  let gap = null;
  if (opts.wheels) doc.pulleys.forEach((a, i) => doc.pulleys.slice(i + 1).forEach((b) => {
    const g = gapOf(doc, { id: a.id, id2: b.id }), room = g && g.hi - g.lo;
    if (!g || room > 80 || (gap && gap.room <= room)) return;
    const m = toWorld(g.n, a.x + g.u[0] * g.mid, a.z + g.u[1] * g.mid, a.layer), deep = depthOf(m), fp = view.famPoint(sx, sy, g.n, a.layer);
    if (!fp || deep < 1 || deep > surf.distance + 6 || (room > 2.6 * P && surf.point && surf.distance < deep + 20)) return;
    const c = view.project(m), e = view.project(toWorld(g.n, a.x + g.u[0] * (g.mid + 10), a.z + g.u[1] * (g.mid + 10), a.layer)), e2 = view.project(toWorld(g.n, a.x + g.u[0] * g.mid - g.u[1] * 10, a.z + g.u[1] * g.mid + g.u[0] * 10, a.layer));
    const px = Math.max(Math.hypot(e.x - c.x, e.y - c.y), Math.hypot(e2.x - c.x, e2.y - c.y), 1) / 10, less = Math.min(a.r, b.r);
    const du = Math.abs((fp.x - a.x) * g.u[0] + (fp.z - a.z) * g.u[1] - g.mid), dv = Math.abs((fp.z - a.z) * g.u[0] - (fp.x - a.x) * g.u[1]);
    if (du > Math.max(room / 2, Math.min(9 / px, room / 2 + less * 0.4)) || dv > Math.max(less * 0.75, Math.min(10 / px, less * 1.2))) return;
    if (wheel && wheel.id !== a.id && wheel.id !== b.id) return; // another one stands in it
    gap = { t: 'gap', id: a.id, id2: b.id, n: g.n, x: a.x + g.u[0] * g.mid, z: a.z + g.u[1] * g.mid, layer: a.layer, sgn: view.facing(g.n, m), d: 0, depth: deep, room };
  }));

  let best = null;
  const consider = (cand, p, lim, bonus = 0) => {
    const s = view.project(p);
    let d = Math.hypot(sx - s.x, sy - s.y);
    if (d >= lim) return;
    const rd = d;
    d = Math.max(0, d - bonus);
    const depth = depthOf(p);
    if (depth < 1 || depth > surf.distance + 6) return; // behind the eye, or hidden behind something
    if (!best || d < best.d - 3 || (Math.abs(d - best.d) <= 3 && depth < best.depth)) best = { ...cand, d, rd, depth };
  };
  for (const part of doc.parts) {
    if (S.hidden.has(part.id) || view.skip?.has(part.id)) continue;
    if (isBeam(part)) {
      const n = fam(part);
      if (!famOk(n)) continue;
      if (opts.guides && S.world) {
        const q = beamSpot(part, surf);
        if (q && (!best || q.score < best.score - 0.05 || (q.score < best.score + 0.05 && q.depth < best.depth))) best = q;
        continue;
      }
      const sgn = view.facing(n, holeWorld(part, 0));
      if (opts.guides) {
        // the strip along each edge of a beam belongs to its eyelets: point beside the beam, not at
        // the tiny ring, and the nearest eyelet on that side is taken
        const fp = view.famPoint(sx, sy, n, part.layer + sgn * 0.45);
        // not when another piece is what you are really pointing at
        const other = surf.id !== undefined && surf.id !== part.id && doc.parts.some((q) => q.id === surf.id);
        if (fp && !other) {
          const a = rad(part.angle), dx = fp.x - part.x, dz = fp.z - part.z;
          const u = dx * Math.cos(a) + dz * Math.sin(a), v = -dx * Math.sin(a) + dz * Math.cos(a);
          if (Math.abs(v) > 2.4 && Math.abs(v) < 8.5 && u > -P / 2 && u < (part.holes - 0.5) * P) {
            const i = clamp(Math.round(u / P), 0, part.holes - 1), side = Math.sign(v);
            const q = guidePos(part, i, side);
            consider({ t: 'guide', part, i, side, n, x: q.x, z: q.z, layer: part.layer, sgn, zone: true }, facePoint(n, q.x, q.z, part.layer, sgn), 40, 40);
          }
        }
      }
      for (let i = 0; i < part.holes; i++) {
        const h = holePos(part, i);
        consider({ t: 'hole', part, i, n, x: h.x, z: h.z, layer: part.layer, sgn }, facePoint(n, h.x, h.z, part.layer, sgn), 13);
        if (opts.guides) for (const side of [1, -1]) {
          const q = guidePos(part, i, side);
          consider({ t: 'guide', part, i, side, n, x: q.x, z: q.z, layer: part.layer, sgn }, facePoint(n, q.x, q.z, part.layer, sgn), 9);
        }
      }
    } else if (isServo(part) && opts.shafts !== false) {
      const n = fam(part), dir = part.dir || 1;
      if (!famOk(n)) continue;
      const p = facePoint(n, part.x, part.z, part.layer, dir), q = opts.hub ? onShaft(part, true) : { t: 'shaft', servo: part, n, x: part.x, z: part.z, layer: part.layer - dir, sgn: dir };
      // with only grass or sky around it the shaft catches you from further off
      if (q) consider(q, p, opts.motor && surf.id === undefined ? clamp(9 * pxPerMm(p), 12, 60) : 12);
    }
  }
  if (opts.motor && surf.id !== undefined && !(best && best.depth < surf.distance - 1)) {
    const m = doc.parts.find((p) => p.id === surf.id && isServo(p)), N = m && NVEC[fam(m)], nr = surf.normal;
    const q = m && famOk(fam(m)) && (opts.motor !== 'front' || (nr.x * N[0] + nr.y * N[1] + nr.z * N[2]) * (m.dir || 1) > 0.7) && onShaft(m, opts.hub);
    if (q) return q;
  }
  // the side of a beam, where there are no holes: things are glued there
  if (opts.sides && surf.point && (!best || best.part?.id === surf.id)) { const q = sideSocket(surf); if (q && famOk(q.n)) return q; }
  if (gap && !(best && (S.world ? best.depth < gap.depth - 2 : best.rd < 5))) return gap;
  if (wheel && best && opts.guides && S.world) return best.score < 2 && best.depth < wheel.depth - 2 ? best : wheel; // whichever is in front
  // a wheel wins unless the cursor sits right on a hole
  if (wheel && !(best && best.rd < 5 && best.d < wheel.d)) return wheel;
  if (best) return best;
  if (!surf.point) return null;

  const pt = surf.point, nr = surf.normal;
  if (surf.surface === 'floor') {
    if (nr.z < 0.5 || !famOk('z')) return null;
    return { t: 'floor', n: 'z', x: clamp(snapP(pt.x), FLOOR.x0, FLOOR.x1), z: clamp(snapP(pt.y), FLOOR.y0, FLOOR.y1), layer: 0, sgn: 1, d: 0 };
  }
  const pinned = opts.hub && doc.pins.find((p) => p.id === surf.id), part = doc.parts.find((p) => p.id === surf.id) || (pinned && pinMembers(doc, pinned).find((m) => m.part?.wheel)?.part);
  if (part?.wheel && !part.gear && opts.hub) { // on a wheel a pulley goes in the middle, and turns with it
    const n = 'xyz'[wheelAxis(part)], q = hubOf(part), f = toFam(n, { x: q[0], y: q[1], z: q[2] });
    return famOk(n) ? { t: 'hole', part, i: -1, n, x: f.x, z: f.z, layer: Math.round(f.layer), sgn: view.facing(n, { x: q[0], y: q[1], z: q[2] }), d: 0, cell: q } : null;
  }
  if (part && opts.spots && (smooth(part) || isServo(part))) return { t: 'spot', part, p: [pt.x + nr.x * 0.3, pt.y + nr.y * 0.3, pt.z + nr.z * 0.3], nr: [nr.x, nr.y, nr.z], d: 0 }; // a string can be stuck anywhere
  if (!part || smooth(part)) return null; // nothing holds on a ball
  if (isBlock(part)) {
    // the cell face you point at: a hole along the axis of that face
    const a = [Math.abs(nr.x), Math.abs(nr.y), Math.abs(nr.z)];
    const k = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2;
    const n = 'xyz'[k];
    if (!famOk(n)) return null;
    const side = Math.sign([nr.x, nr.y, nr.z][k]) || 1;
    if (part.gear && k === wheelAxis(part)) { // its holes start from the hub, not from a corner
      const q = gearHoles(part).reduce((a, b) => (Math.hypot(b[0] - pt.x, b[1] - pt.y, b[2] - pt.z) < Math.hypot(a[0] - pt.x, a[1] - pt.y, a[2] - pt.z) - 0.01 ? b : a)), f = toFam(n, { x: q[0], y: q[1], z: q[2] });
      return { t: 'hole', part, i: -1, n, x: f.x, z: f.z, layer: Math.round(f.layer), sgn: side * NVEC[n][k], d: 0, cell: q };
    }
    if (part.gear) return null; // nothing holds on the teeth
    const p = [pt.x, pt.y, pt.z];
    const cell = p.map((v, j) => part.c[j] + clamp(Math.round((v - (j === k ? side * P / 2 : 0) - part.c[j]) / P), 0, part.s[j] - 1) * P);
    const f = toFam(n, { x: cell[0], y: cell[1], z: cell[2] });
    return { t: 'hole', part, i: -1, n, x: f.x, z: f.z, layer: Math.round(f.layer), sgn: side * NVEC[n][k], d: 0, cell };
  }
  if (isBeam(part) && famOk(fam(part))) {
    // pointing at a beam between two holes: take the nearer one
    const n = fam(part), f = toFam(n, pt), a = rad(part.angle);
    const i = clamp(Math.round(((f.x - part.x) * Math.cos(a) + (f.z - part.z) * Math.sin(a)) / P), 0, part.holes - 1);
    const h = holePos(part, i);
    return { t: 'hole', part, i, n, x: h.x, z: h.z, layer: part.layer, sgn: view.facing(n, pt), d: 0 };
  }
  return null;
}

// The spot of a beam's side (or end) you point at, as a socket facing out of it; null for faces with
// holes and for beams lying askew, whose sides are not on the lattice.
function sideSocket(surf) {
  const part = S.doc.parts.find((p) => p.id === surf.id);
  if (!part || !isBeam(part)) return null;
  // by where the point is, not by its normal: the eyelets along the edge count as the side too
  const own = fam(part), q = toFam(own, surf.point), a = rad(part.angle), c = Math.cos(a), sn = Math.sin(a), dx = q.x - part.x, dz = q.z - part.z;
  const u = dx * c + dz * sn, v = dz * c - dx * sn, end = Math.max(-u, u - (part.holes - 1) * P), long = Math.abs(v) < 3.3;
  if (Math.abs(q.layer - part.layer) * P > 3.3 || (long && end < 3.3)) return null;
  const out = long ? [Math.sign(u) * c, Math.sign(u) * sn] : [-Math.sign(v) * sn, Math.sign(v) * c];
  const w0 = toWorld(own, 0, 0, 0), w1 = toWorld(own, out[0], out[1], 0), m = [w1.x - w0.x, w1.y - w0.y, w1.z - w0.z], k = m.findIndex((x) => Math.abs(x) > 0.98);
  if (k < 0) return null;
  const n = 'xyz'[k], i = clamp(Math.round(u / P), 0, part.holes - 1);
  const f = toFam(n, holeWorld(part, i)), on = (v, s) => Math.abs(v / s - Math.round(v / s)) * s < EPS;
  if (!on(f.x, P) || !on(f.z, P) || !on(f.layer, 1)) return null;
  return { t: 'side', part, i, n, x: snapP(f.x), z: snapP(f.z), layer: Math.round(f.layer), sgn: Math.sign(m[k]) * NVEC[n][k], d: 0 };
}

// ------------------------------------------------------------------ ghost graphics
const ghost = new THREE.Group();
view.scene.add(ghost);
const ringGeo = new THREE.TorusGeometry(HOLE(), 0.55, 8, 28);
ringGeo.rotateX(Math.PI / 2);
function HOLE() { return 3.6; }
const ringMat = new THREE.MeshBasicMaterial({ color: 0xf2b51c, depthTest: false, transparent: true });
const ghostBeamMat = new THREE.MeshStandardMaterial({ color: 0xf2b51c, transparent: true, opacity: 0.55, depthWrite: false });
const ghostBadMat = new THREE.MeshStandardMaterial({ color: 0xff3b30, transparent: true, opacity: 0.45, depthWrite: false });
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitEdges = new THREE.LineSegments(new THREE.EdgesGeometry(unitBox), new THREE.LineBasicMaterial({ color: 0x231a00, transparent: true, opacity: 0.6 }));
const wheelGeo = new Map();
const servoGhosts = new Map();
const setQ = (obj, q) => obj.quaternion.set(q[1], q[2], q[3], q[0]);

let ghostLabels = [];
function clearGhost() { ghost.clear(); ghostLabels = []; view.showRoute(null); }
// Ring round a socket, lying on the face you are looking at.
function ring(h, scale = 1) {
  const m = new THREE.Mesh(ringGeo, ringMat);
  const p = facePoint(h.n, h.x, h.z, h.layer, h.sgn, 0.4);
  m.position.set(p.x, p.y, p.z);
  setQ(m, famQuat(h.n));
  m.scale.setScalar(scale);
  m.renderOrder = 10;
  ghost.add(m);
}

// Faint rings on every eyelet of a beam, so you see where a string can be threaded.
const ringDimMat = new THREE.MeshBasicMaterial({ color: 0xf2b51c, depthTest: false, transparent: true, opacity: 0.45 });
const eyeGeo = new THREE.TorusGeometry(GUIDE_R + 0.15, 0.62, 8, 24), eyeBigGeo = new THREE.TorusGeometry(GUIDE_R + 0.7, 0.62, 8, 28); // around the eyelet itself, as it stands
for (const g of [eyeGeo, eyeBigGeo]) g.rotateY(Math.PI / 2);
function ringEyelet(part, i, side, on) {
  const m = new THREE.Mesh(on ? eyeBigGeo : eyeGeo, on ? ringMat : ringDimMat), p = guideWorld(part, i, side);
  m.position.set(p.x, p.y, p.z);
  setQ(m, famQuat(fam(part), part.angle));
  m.renderOrder = on ? 11 : 10;
  ghost.add(m);
}
function showEyelets(h) {
  const part = h?.part;
  if (!part || !isBeam(part)) return;
  for (let i = 0; i < part.holes; i++) for (const side of [1, -1]) {
    if (h.t === 'guide' && h.i === i && h.side === side) continue;
    ringEyelet(part, i, side, false);
  }
}

// Box of cells from a to b (lattice points, any order): {c: first cell, s: size in cells}.
function cellBox(a, b) {
  const c = a.map((v, k) => Math.min(v, b[k]));
  return { c, s: a.map((v, k) => Math.round(Math.abs(v - b[k]) / P) + 1) };
}
// Is there already a solid piece where this one would go?
function blocked(part, exceptId = null, rises = false) {
  const box = solidBox(part);
  if (!rises && box.min[2] < FLOOR.z - digs(part)) return true;
  return S.doc.parts.some((p) => p.id !== exceptId && !isBeam(p) && boxesOverlap(box, solidBox(p)));
}
// The cell a new block would take when you point at a face.
function blockCellAt(sx, sy) {
  const s = view.pickSurface(sx, sy);
  // aiming into a hole of a beam means the face around it, not the inside of the hole or what is behind
  const h = hoverTarget(sx, sy, { shafts: false });
  if (h?.t === 'hole' && h.i >= 0) {
    const fp = view.famPoint(sx, sy, h.n, h.layer + h.sgn * 0.45), w = toWorld(h.n, h.x, h.z, h.layer + h.sgn), c = [w.x, w.y, w.z], g = c.map(snapP);
    if (fp && Math.hypot(fp.x - h.x, fp.z - h.z) < 2.8 && g.every((v, k) => Math.abs(v - c[k]) < EPS) && g[2] >= P) return { c: g, normal: NVEC[h.n].map((v) => v * h.sgn), onto: h.part.id };
  }
  if (!s.point) return null;
  const a = [Math.abs(s.normal.x), Math.abs(s.normal.y), Math.abs(s.normal.z)];
  const k = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2;
  const normal = [0, 0, 0];
  normal[k] = Math.sign([s.normal.x, s.normal.y, s.normal.z][k]) || 1;
  const p = [s.point.x, s.point.y, s.point.z].map((v, j) => snapP(v + normal[j] * P / 2));
  p[2] = Math.max(P, p[2]);
  return { c: p, normal, onto: s.id ?? null };
}
function ghostBlock(box, shape = null) {
  const bad = blocked({ type: 'block', ...box });
  if (shape) { // not a box: its own outline
    const m = new THREE.Mesh(shape, bad ? ghostBadMat : ghostBeamMat), e = new THREE.LineSegments(shape.userData.edges, unitEdges.material);
    m.position.set(...box.c); e.position.copy(m.position); ghost.add(m, e);
    return !bad;
  }
  const m = new THREE.Mesh(unitBox, bad ? ghostBadMat : ghostBeamMat);
  m.scale.set(box.s[0] * P, box.s[1] * P, box.s[2] * P);
  m.position.set(box.c[0] + (box.s[0] - 1) * P / 2, box.c[1] + (box.s[1] - 1) * P / 2, box.c[2] + (box.s[2] - 1) * P / 2);
  const e = unitEdges.clone();
  e.scale.copy(m.scale); e.position.copy(m.position);
  ghost.add(m, e);
  if (!S.toy && box.s.some((v) => v > 1)) ghostLabels.push({ text: `${box.s[0]}×${box.s[1]}×${box.s[2]}`, pos: [m.position.x, m.position.y, m.position.z + box.s[2] * P / 2 + 3], cls: 'ghost' });
  return !bad;
}

// The servo that clicking this socket would mount: case on the face, shaft pointing out.
function servoCandidate(h) {
  const sp = SERVO_MODELS[S.servoModel];
  const s = famTag({ type: 'servo', model: S.servoModel, x: h.x, z: h.z, layer: h.layer + h.sgn * (sp.layers + 1), angle: S.servoAngle }, h.n);
  if (h.sgn < 0) s.dir = -1;
  return s;
}
const rimGhosts = new Map();
function ghostRim({ w, bad }, note = '') {
  const n = rimSize(w), k = wheelAxis(w), key = `${n}${k}${bad}${!!w.gear}`;
  if (!rimGhosts.has(key)) {
    const { g } = w.gear ? view.gearMeshes(n, k, w.color) : view.rimMeshes(n, k, bad ? '#ff3b30' : '#f2b51c');
    g.traverse((m) => { if (m.isMesh) { m.material.transparent = true; m.material.opacity = 0.6; m.material.depthWrite = false; if (bad) m.material.color.set(0xff3b30); } });
    rimGhosts.set(key, g);
  }
  const g = rimGhosts.get(key), d = bad ? 0 : liftFor(w);
  g.position.set(...hubOf(w));
  ghost.add(g);
  if (w.gear) { // the teeth where they will be, and what it will turn
    const near = S.doc.parts.filter((p) => p.gear && meshing(p, w));
    g.children[0].rotation.y = near.length ? -gearPhases({ parts: [...S.doc.parts, { ...w, id: 'new' }] }).get('new') : 0;
    if (near.length && !bad) note = [note, 'ingrana'].filter(Boolean).join(' · ');
  }
  if (d || note) ghostLabels.push({ text: [note, d ? 'la macchina si alza sulle ruote' : ''].filter(Boolean).join(' · '), pos: hubOf(w).map((v, i) => v + (i === 2 ? n * 4 + 4 : 0)), cls: 'ghost' });
}
function ghostServo(cand) {
  // a wheel motor too low for the ground lifts its machine, as the wheels will
  const up = isSpin(cand) && S.hover?.part && liftFor(cand), bad = blocked(cand, null, !!up);
  if (up && !bad) ghostLabels.push({ text: 'la macchina si alza', pos: partPose(cand).pos.map((v, i) => v + (i === 2 ? 16 : 0)), cls: 'ghost' });
  const key = cand.model + (bad ? '!' : '');
  let g = servoGhosts.get(key);
  if (!g) {
    const sm = view.servoMeshes(cand);
    g = new THREE.Group();
    g.add(sm.body, sm.horn);
    g.traverse((m) => {
      if (!m.isMesh) return;
      m.material = m.material.clone();
      m.material.transparent = true; m.material.opacity = 0.62; m.material.depthWrite = false;
      if (bad) m.material.color.set(0xff3b30);
    });
    servoGhosts.set(key, g);
  }
  const pose = partPose(cand);
  g.position.set(...pose.pos);
  setQ(g, pose.quat);
  ghost.add(g);
  return !bad;
}

function updateGhost(sx, sy) {
  clearGhost();
  ghostLabels = [];
  if (S.mode === 'run' || S.carry) return;
  const tool = S.tool;
  if (tool === 'block') {
    if (S.blockDraft) { S.blockDraft.ok = ghostBlock(cellBox(S.blockDraft.a, S.blockDraft.b)); return; }
    if (S.rimDraft) {
      const d = S.rimDraft, c = rimFit();
      ghostRim(c, rims()[d.size] + (d.tight ? ', di più qui non ci sta' : ''));
      if (d.h.t !== 'floor') ring(d.h);
      return;
    }
    if (S.rim) {
      const h = hoverTarget(sx, sy, { motor: true }), c = h && h.t !== 'side' && rimCandidate(h);
      S.hover = h;
      if (c) { ghostRim(c, S.gear ? GEARS[rimSize(c.w)] : ''); if (h.t !== 'floor') ring(h); }
      return;
    }
    const c = blockCellAt(sx, sy);
    S.hoverCell = c;
    if (c && S.toy) { const p = pieceAt(c); ghostBlock(p, p.ramp && view.rampGeometry(p)); } else if (c) ghostBlock(cellBox(c.c, c.c));
  } else if (tool === 'beam') {
    if (!S.draw) {
      const h = hoverTarget(sx, sy, { sides: !!S.world, motor: true });
      S.hover = h;
      if (h) ring(h);
    } else {
      const end = beamEndFor(sx, sy);
      S.draw.end = end;
      if (end) {
        const { n, layer, start } = S.draw;
        const len = end.n * P;
        const mesh = new THREE.Mesh(view.beamGeometry(end.n + 1), ghostBeamMat);
        const w = toWorld(n, start.x, start.z, layer);
        mesh.position.set(w.x, w.y, w.z);
        setQ(mesh, famQuat(n, end.angle));
        ghost.add(mesh);
        ring({ n, x: end.x, z: end.z, layer, sgn: S.draw.sgn }, end.snapped ? 1.2 : 0.9);
        const a = ((end.angle % 360) + 360) % 360;
        const mid = facePoint(n, start.x + (len / 2) * Math.cos(rad(end.angle)), start.z + (len / 2) * Math.sin(rad(end.angle)), layer, S.draw.sgn, 3);
        ghostLabels.push({ text: `${end.n + 1} fori · ${fmt(a > 180 ? a - 360 : a, 0)}°${end.snapped ? ' · aggancio' : ''}`, pos: [mid.x, mid.y, mid.z], cls: 'ghost' });
      }
    }
  } else if (tool === 'pin' || tool === 'pulley' || tool === 'winch') {
    const h = S.rimDraft?.h || hoverTarget(sx, sy, tool !== 'pin' ? { hub: true, motor: true } : { shafts: false });
    S.hover = h;
    if (h) {
      ring(h);
      if (tool !== 'pin') {
        const r = tool === 'winch' ? 8 : S.rimDraft?.size || S.pulleyR;
        if (!wheelGeo.has(r)) wheelGeo.set(r, new THREE.CylinderGeometry(r, r, BEAM_W - 1, 28));
        const c = tool === 'winch' ? new THREE.Mesh(wheelGeo.get(r), ghostBeamMat) : view.wheelMesh({ id: -1, r }, 'pulley');
        if (tool !== 'winch') c.traverse((m) => { if (m.isMesh) { m.material = ghostBeamMat; m.castShadow = false; } });
        const w = toWorld(h.n, h.x, h.z, h.layer + h.sgn);
        c.position.set(w.x, w.y, w.z);
        setQ(c, famQuat(h.n));
        ghost.add(c);
        if (S.rimDraft) ghostLabels.push({ text: PULLEYS[r], pos: [w.x, w.y, w.z + r + 5], cls: 'ghost' });
      } else {
        const ex = pinAt(S.doc, h.n, h.x, h.z, h.layer);
        const p = facePoint(h.n, h.x, h.z, h.layer, h.sgn, 5);
        if (ex) ghostLabels.push({ text: `${PIN_LABEL[ex.type]} → ${PIN_LABEL[S.world ? S.pinType : nextPinType(ex.type)]}`, pos: [p.x, p.y, p.z], cls: 'ghost' });
      }
    }
  } else if (tool === 'servo') {
    const h = hoverTarget(sx, sy, { shafts: false, sides: !!S.world });
    S.hover = h;
    S.servoCand = null;
    if (h) {
      const cand = servoCandidate(h);
      ring(h);
      if (ghostServo(cand)) S.servoCand = cand;
      const sp = SERVO_MODELS[cand.model], top = toWorld(cand.n || 'y', cand.x, cand.z, cand.layer + (cand.dir || 1));
      if (!S.world) ghostLabels.push({ text: `${sp.name} · ${fmt(sp.kgcm, 1)} kg·cm`, pos: [top.x, top.y, top.z], cls: 'ghost' });
    }
  } else if (tool === 'string') {
    const d = S.stringDraft, kind = d?.kind || S.stringKind, h = hoverTarget(sx, sy, reachOf(kind)), drawn = d?.anchors || [], last = drawn[drawn.length - 1];
    S.hover = h;
    const a = targetToAnchor(h, kind), p = a && anchorPos(S.doc, a), again = p && sameAnchor(a, last);
    if (p) { ringTarget(h, p); ghostLabels.push({ text: stringClickText(a), pos: [p.x, p.y, p.z + 5], cls: 'ghost' }); }
    const ring = closes(a) && beltFrom(drawn);
    if (ring) { // back to the first pulley: the belt as it will be
      d.way = { list: ring, pts: beltRoute(S.doc, { anchors: ring }).pts };
      view.showRoute(d.way.pts, stringColor({ strings: [...S.doc.strings, 'new'] }, 'new'));
      if (S.world) updateNodes();
    } else if (drawn.length) {
      const run = p && !again ? threading(last, a) : [], list = [...drawn, ...run], loose = !p && !!S.world;
      if (run.length > 1) { ghostLabels[ghostLabels.length - 1].text = `${drawn.length + run.length} · passa in ${run.length} anellini`; for (const g of run) ringEyelet(S.doc.parts.find((q) => q.id === g.part), g.i, g.side, true); }
      const way = wayOf(fitSides(loose ? [...list, loosePoint(sx, sy)] : list), d.kind, d.grow?.touch);
      if (isRod(kind)) { showRod(kind, way, !p || again); d.way = way; return; }
      const old = S.doc.strings.find((s) => s.id === d.replaceId) || 'new';
      view.showRoute(way.pts, stringColor({ strings: [...S.doc.strings, 'new'] }, old), loose);
      d.way = way;
      if (p && !again && throughSolid(way)) Object.assign(ghostLabels[ghostLabels.length - 1], { cls: 'warn', text: `${drawn.length + 1} · passa attraverso un pezzo` });
      if (S.world) updateNodes();
    }
  } else if (tool === 'join') {
    const h = hoverTarget(sx, sy, { shafts: !!S.join });
    S.hover = null;
    if (!S.join) {
      if (h && h.t === 'hole' && h.part && isBeam(h.part) && h.i >= 0) { S.hover = h; ring(h); }
    } else if (h && h.part?.id !== S.join.id) {
      const part = S.doc.parts.find((p) => p.id === S.join.id);
      if (part) {
        S.hover = h;
        ring(h, 1.2);
        const r = joinResult(part, S.join.i, h);
        const mesh = new THREE.Mesh(view.beamGeometry(part.holes), ghostBeamMat);
        const w = toWorld(r.n, r.x, r.z, r.layer);
        mesh.position.set(w.x, w.y, w.z);
        setQ(mesh, famQuat(r.n, part.angle));
        ghost.add(mesh);
      }
    }
  } else if (tool === 'measure') {
    const q = measurePoint(sx, sy);
    if (q?.h) ring(q.h, q.h.t === 'guide' ? 0.6 : 1);
    if (S.measure && !S.measure.b) { drawMeasure(q?.p); if (S.measure.label) ghostLabels.push(S.measure.label); }
  } else if (tool === 'erase' || tool === 'select') {
    const hit = view.pickObject(sx, sy);
    setHover(hit?.id ?? null);
  }
}

let hoverId = null;
function setHover(id) {
  if (hoverId === id) return;
  if (hoverId !== null && !selIds().includes(hoverId)) view.setHighlight(hoverId, false);
  hoverId = id;
  if (id !== null && !selIds().includes(id)) view.setHighlight(id, true, S.tool === 'erase' ? 0xff3b30 : 0x888888);
}

// What you type wins over where the mouse is: holes for the length, degrees for the angle.
function beamEndFor(sx, sy) {
  const r = beamEndRaw(sx, sy), t = S.typed;
  if (!r || (!t.v && !/\d/.test(t.a))) return r;
  const st = S.draw.start;
  const k = t.v ? clamp(+t.v - 1, 1, 24) : r.n, angle = /\d/.test(t.a) ? +t.a : r.angle;
  const x = st.x + k * P * Math.cos(rad(angle)), z = st.z + k * P * Math.sin(rad(angle));
  if (Math.abs(x - r.x) < EPS && Math.abs(z - r.z) < EPS) return r;
  const L = S.draw.layer - S.draw.sgn, hp = holeAt(S.doc, S.draw.n, x, z, L);
  return { x, z, n: k, angle, snapped: hp && hp.kind === 'part' ? { layer: L } : null };
}
function beamEndRaw(sx, sy) {
  const st = S.draw.start, n = S.draw.n;
  const wp = view.famPoint(sx, sy, n, S.draw.layer);
  if (!wp) return null;
  // snap to an existing hole at a whole number of pitches from the start
  const h = hoverTarget(sx, sy, { fam: n, shafts: false });
  if (h && !(Math.abs(h.x - st.x) < EPS && Math.abs(h.z - st.z) < EPS)) {
    const dist = Math.hypot(h.x - st.x, h.z - st.z);
    const k = Math.round(dist / P);
    if (k >= 1 && k <= 24 && Math.abs(dist - k * P) < 0.35) {
      return { x: h.x, z: h.z, n: k, angle: (Math.atan2(h.z - st.z, h.x - st.x) * 180) / Math.PI, snapped: h.t === 'hole' ? h : null };
    }
  }
  const dx = wp.x - st.x, dz = wp.z - st.z;
  const k = Math.max(1, Math.min(24, Math.round(Math.hypot(dx, dz) / P)));
  // in the world beams go straight or at 45° unless you hold Shift, so they do not end up askew
  const step = S.world && !S.world.keys.has('ShiftLeft') && !S.world.keys.has('ShiftRight') ? 45 : 15;
  const angle = Math.round((Math.atan2(dz, dx) * 180) / Math.PI / step) * step;
  return { x: st.x + k * P * Math.cos(rad(angle)), z: st.z + k * P * Math.sin(rad(angle)), n: k, angle, snapped: null };
}

// What a string can be tied to, and what a rod can be bolted on.
const reachOf = (kind) => (isRod(kind) ? { shafts: false, spots: true } : { wheels: true, guides: true, shafts: false, spots: true });
// The spring or the piston you are about to place, faint while its other end is not on anything.
function showRod(kind, way, loose) { view.showRod(kind, way.pts, way.list.map((a) => footOf(S.doc, a)), loose); }
function targetToAnchor(h, kind) {
  if (!h) return null;
  if (h.t === 'spot') return { t: 'pt', part: h.part.id, p: worldToLocal(h.part, { x: h.p[0] + h.nr[0] * (isRod(kind) ? 3 : 0), y: h.p[1] + h.nr[1] * (isRod(kind) ? 3 : 0), z: h.p[2] + h.nr[2] * (isRod(kind) ? 3 : 0) }).map((v) => +v.toFixed(3)) };
  if (isRod(kind)) { // out of the face, so it clears the piece as it swings
    if (h.t === 'floor') return { t: 'world', p: [h.x, h.z, FLOOR.z + P / 2] };
    return h.t === 'hole' ? { t: 'pt', part: h.part.id, p: worldToLocal(h.part, facePoint(h.n, h.x, h.z, h.layer, h.sgn, P / 2)).map((v) => +v.toFixed(3)) } : null;
  }
  if (h.t === 'hole' && h.i >= 0) return { t: 'hole', part: h.part.id, i: h.i };
  if (h.t === 'hole') return { t: 'pt', part: h.part.id, p: worldToLocal(h.part, facePoint(h.n, h.x, h.z, h.layer, h.sgn, P / 2 - BEAM_W / 2)).map((v) => +v.toFixed(3)) };
  if (h.t === 'guide') return { t: 'guide', part: h.part.id, i: h.i, side: h.side };
  if (h.t === 'floor') return { t: 'world', p: [h.x, h.z, FLOOR.z] };
  if (h.t === 'pulley') return { t: 'pulley', id: h.id, sx: h.sx, sz: h.sz };
  if (h.t === 'gap') return { t: 'gap', id: h.id, id2: h.id2 };
  if (h.t === 'winch') return { t: 'winch', id: h.id };
  return null;
}

function ringTarget(h, p) {
  if (h.t === 'gap') for (const w of S.doc.pulleys.filter((e) => e.id === h.id || e.id === h.id2)) ring({ ...h, x: w.x, z: w.z }, (w.r + 1.5) / HOLE());
  else if (h.t === 'pulley' || h.t === 'winch') {
    const w = (h.t === 'pulley' ? S.doc.pulleys : S.doc.winches).find((e) => e.id === h.id);
    ring({ ...h, sgn: view.facing(h.n, p) }, (w.r + 1.5) / HOLE());
  } else if (h.t === 'spot') {
    const m = new THREE.Mesh(ringGeo, ringMat);
    m.position.set(...h.p); m.scale.setScalar(0.6); m.renderOrder = 10;
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...h.nr)); ghost.add(m);
  } else { if (h.t === 'guide') ringEyelet(h.part, h.i, h.side, true); else ring(h); showEyelets(h); }
}
// ---- the way a string really runs through some points, pulleys included, as the physics sees it.
const pointAnchor = (p) => ({ t: 'world', p: [p.x, p.y, p.z] });
// Where you are looking, for the end of a string that is not tied yet.
function loosePoint(sx, sy) {
  const s = view.pickSurface(sx, sy), far = 110;
  return pointAnchor(s.point && s.distance < far * 3 ? s.point : s.ray.at(far, new THREE.Vector3()));
}
const ways = new Map();
function wayOf(list, kind, touch = true, loop = false) {
  if (loop) return { list, pts: beltRoute(S.doc, { anchors: list })?.pts || [], on: new Set(list.map((a) => a.id)) };
  const key = view.edition + kind + touch + JSON.stringify(list), known = ways.get(key);
  if (known) return known;
  if (ways.size > 30) ways.clear();
  const at = (a) => anchorPos(S.doc, a), last = list.length - 1;
  // no string can end on a pulley or between two: until it goes on, it stops there
  const full = list.map((a, i) => ((i === last || !i) && passing(a) && at(a) ? pointAnchor(at(a)) : a));
  const real = isRod(kind) ? null : stringRoute(S.doc, full, kind, touch);
  const way = { list, pts: real || full.map(at).filter(Boolean).map((p) => [p.x, p.y, p.z]), on: real ? real.on : null };
  ways.set(key, way);
  return way;
}
// A string goes round what it finds in its way. Where it cannot, or was told not to, it runs through: say
// so before the click. Only solid pieces the string is not tied to.
function throughSolid(way) {
  const own = new Set(way.list.map((a) => a.part));
  return (way.through ??= struck(S.doc.parts.filter((p) => !own.has(p.id)), way.pts));
}
// On a joint the side of a pulley is a choice (it says which way the joint bends): there we keep the
// one you point at. Everywhere else the string simply goes round it.
const onJoint = (w) => S.doc.pins.some((q) => q.type !== 'weld' && fam(q) === fam(w) && Math.abs(q.x - w.x) < EPS && Math.abs(q.z - w.z) < EPS) || S.doc.parts.some((q) => isServo(q) && fam(q) === fam(w) && Math.abs(q.x - w.x) < EPS && Math.abs(q.z - w.z) < EPS);
// Gives each pulley of the list (or only those in `which`) the side on which the string leans on it.
function fitSides(list, which = null) {
  if (!S.world) return list;
  const out = list.slice(), wheel = (a) => S.doc.pulleys.find((e) => e.id === a.id);
  const at = (a) => (a?.t === 'pulley' ? wheel(a) && wheelWorld(wheel(a)) : a && anchorPos(S.doc, a));
  out.forEach((a, i) => {
    const w = a.t === 'pulley' && (!which || which.includes(i)) && wheel(a), A = at(out[i - 1]), B = at(out[i + 1]);
    if (!w || a.keep || onJoint(w) || !A || !B) return;
    // before or after going between this one and another, it comes round from the side it does not leave to
    for (const [k, far] of [[i + 1, out[i + 2]], [i - 1, out[i - 2]]]) {
      const by = out[k], g = by.t === 'gap' && (by.id === w.id || by.id2 === w.id) && gapOf(S.doc, by), F = g && at(far);
      if (!F) continue;
      const m = toFam(fam(w), at(by)), f = toFam(fam(w), F), s = -Math.sign((f.z - m.z) * g.u[0] - (f.x - m.x) * g.u[1]);
      if (s) { out[i] = { ...a, sx: -g.u[1] * s, sz: g.u[0] * s }; return; }
    }
    // from the straight line between the points before and after it, towards the pulley and past it
    const n = fam(w), p = toFam(n, A), q = toFam(n, B), vx = q.x - p.x, vz = q.z - p.z, L2 = vx * vx + vz * vz;
    const t = L2 > 0.01 ? clamp(((w.x - p.x) * vx + (w.z - p.z) * vz) / L2, 0, 1) : 0, dx = w.x - p.x - vx * t, dz = w.z - p.z - vz * t, d = Math.hypot(dx, dz);
    if (d > 0.3) out[i] = { ...a, sx: dx / d, sz: dz / d };
  });
  return out;
}

// ------------------------------------------------------------------ actions
const nextPinType = (t) => ({ hinge: 'weld', weld: 'servo', servo: 'hinge' }[t]);
const layerColor = (L) => BEAM_COLORS[(((L - 1) % BEAM_COLORS.length) + BEAM_COLORS.length) % BEAM_COLORS.length];

function ensurePin(n, x, z, lo, hi, type = 'hinge') {
  const ex = S.doc.pins.find((p) => fam(p) === n && Math.abs(p.x - x) < EPS && Math.abs(p.z - z) < EPS && p.hi >= lo - 1 && p.lo <= hi + 1);
  if (ex) { ex.lo = Math.min(ex.lo, lo); ex.hi = Math.max(ex.hi, hi); return ex; }
  const pin = famTag({ id: S.doc.nextId++, x, z, lo, hi, type }, n);
  S.doc.pins.push(pin);
  return pin;
}

function clickBeam() {
  if (!S.draw) {
    const h = S.hover;
    if (!h) return;
    const layer = h.layer + h.sgn;
    S.draw = { n: h.n, start: { x: h.x, z: h.z, base: h.layer, shaft: h.t === 'shaft', side: h.t === 'side' ? h.part.id : null }, layer, sgn: h.sgn };
    updateHint();
    return;
  }
  const end = S.draw.end;
  if (!end) return;
  pushUndo();
  const { start: st, n, layer, sgn } = S.draw;
  const part = famTag({ id: S.doc.nextId++, type: 'beam', x: st.x, z: st.z, angle: +end.angle.toFixed(4), holes: end.n + 1, layer, color: layerColor(layer) }, n);
  S.doc.parts.push(part);
  // in the world what you place stays put, until you swap the pin for one that turns
  // pin at the start: joins the new beam to whatever it was started from (a servo shaft needs none)
  const base = st.side && S.doc.parts.find((p) => p.id === st.side);
  if (base) carry.stick(part, base, toWorld(n, st.x, st.z, layer));
  else if (!st.shaft && layer !== st.base) ensurePin(n, st.x, st.z, Math.min(st.base, layer), Math.max(st.base, layer), S.world ? 'weld' : 'hinge');
  // pin at the end if it landed on another piece's hole
  if (end.snapped && end.snapped.layer !== layer) ensurePin(n, end.x, end.z, Math.min(end.snapped.layer, layer), Math.max(end.snapped.layer, layer), S.world ? 'weld' : 'hinge');
  commit();
  // keep drawing: the next beam starts from this one's end, one layer forward
  S.draw = { n, start: { x: end.x, z: end.z, base: layer }, layer: layer + sgn, sgn };
  if (end.snapped) S.draw = null; // closed a loop: stop chaining
  typedReset();
  updateHint();
}

function clickPin() {
  const h = S.hover;
  if (!h) return;
  if (S.world && pinAt(S.doc, h.n, h.x, h.z, h.layer)?.type === S.pinType) { toast(`Qui c'è già un ${PIN_LABEL[S.pinType].toLowerCase()}.`); return; }
  pushUndo();
  const ex = pinAt(S.doc, h.n, h.x, h.z, h.layer);
  if (ex) {
    ex.type = S.world ? S.pinType : nextPinType(ex.type);
    toast(PIN_LABEL[ex.type]);
  } else {
    let a = h.layer, b = h.layer + h.sgn; // nothing behind: the pin sticks out, ready for the next piece
    if (h.t !== 'floor') {
      const behind = layerBehind(S.doc, h.n, h.x, h.z, h.layer, h.sgn, h.part);
      if (behind !== null) b = behind;
    }
    S.doc.pins.push(famTag({ id: S.doc.nextId++, x: h.x, z: h.z, lo: Math.min(a, b), hi: Math.max(a, b), type: S.pinType }, h.n));
  }
  commit();
}

// Join, like the joint of a CAD: pick a hole of a beam, then the hole it must sit on. The beam
// goes there by itself (changing plane if it has to) and a free pin holds the two together.
function joinResult(part, i, h) {
  const a = rad(part.angle);
  return { n: h.n, layer: h.layer + h.sgn, x: h.x - i * P * Math.cos(a), z: h.z - i * P * Math.sin(a) };
}
function clickJoin() {
  const h = S.hover;
  if (!h) { if (!S.join) toast('Parti da un foro di una trave: è il pezzo che si sposta.'); return; }
  if (!S.join) { S.join = { id: h.part.id, i: h.i }; view.setHighlight(h.part.id, true, 0x3a6fd8); updateHint(); return; }
  const part = S.doc.parts.find((p) => p.id === S.join.id);
  if (!part) { S.join = null; updateHint(); return; }
  const r = joinResult(part, S.join.i, h);
  pushUndo();
  const held = S.doc.pins.filter((pin) => pinMembers(S.doc, pin).some((m) => m.kind === 'part' && m.part === part));
  const items = moveSet(part.id, false);
  if (fam(part) === r.n) {
    const a = toWorld(r.n, part.x, part.z, part.layer), b = toWorld(r.n, r.x, r.z, r.layer);
    for (const o of items) shiftItem(o, [b.x - a.x, b.y - a.y, b.z - a.z]);
  } else {
    // another plane: the beam is laid on it, its wheels follow hole by hole, its own pins are left behind
    const ang = rad(part.angle);
    for (const o of items) {
      if (o === part) continue;
      if (o.lo !== undefined) { S.doc.pins.splice(S.doc.pins.indexOf(o), 1); continue; }
      const j = holeIndexAt(part, o.x, o.z), dl = o.layer - part.layer;
      o.x = r.x + j * P * Math.cos(ang); o.z = r.z + j * P * Math.sin(ang); o.layer = r.layer + dl;
      if (r.n === 'y') delete o.n; else o.n = r.n;
    }
    part.x = r.x; part.z = r.z; part.layer = r.layer;
    if (r.n === 'y') delete part.n; else part.n = r.n;
  }
  // pins the beam has come off, and that now hold nothing, go away
  for (const pin of held) if (S.doc.pins.includes(pin) && pinMembers(S.doc, pin).length < 2) S.doc.pins.splice(S.doc.pins.indexOf(pin), 1);
  if (h.t !== 'shaft') ensurePin(r.n, h.x, h.z, Math.min(h.layer, r.layer), Math.max(h.layer, r.layer), 'hinge');
  S.join = null;
  commit();
  updateHint();
  toast(h.t === 'shaft' ? 'Montata sull\'albero: gira col servo.' : 'Unita con un perno libero. Con l\'attrezzo Perno un clic lo blocca o lo motorizza.');
}

function clickWheel(kind) {
  const h = S.hover;
  if (!h) return;
  pushUndo();
  const item = famTag({ id: S.doc.nextId++, x: h.x, z: h.z, layer: h.layer + h.sgn, r: kind === 'winch' ? 8 : S.pulleyR }, h.n);
  if (h.sgn < 0) item.dir = -1;
  if (kind === 'winch') { item.fmax = 10; S.doc.winches.push(item); } else S.doc.pulleys.push(item);
  commit();
  if (kind === 'winch') toast(drumOf(S.doc, item) === 'shaft' ? 'Tamburo sull\'albero: lo fa girare il motore. Ora scegli Filo e parti da qui.' : 'Verricello montato. Ora scegli Filo e parti da qui, oppure fanne una cinghia con una puleggia.');
}

function clickServo() {
  const cand = S.servoCand;
  if (!cand) { if (S.hover) toast('Qui non ci sta: tocca terra o un altro pezzo. Prova un foro più in alto, o T per ribaltarlo.'); return; }
  pushUndo();
  const s = { id: S.doc.nextId++, ...cand };
  S.doc.parts.push(s);
  if (S.hover?.t === 'side') carry.stick(s, S.hover.part);
  const up = isSpin(s) && S.hover?.part ? liftOnWheels(s) : true;
  if (!up) { S.doc = JSON.parse(S.undo.pop()); commit(); toast('Qui il motore tocca terra, e questa macchina è attaccata a un pezzo della sfida: non può alzarsi.'); return; }
  commit();
  if (up.d) view.glideFrom(up.ids, [0, 0, up.d]);
  toast(isSpin(s) ? `Motore ${s.model} montato. Ora metti una ruota sul suo albero.` : `${s.model} montato. Appoggia una trave o un blocco sul suo albero.`);
}

// The special piece in your hand (S.toy) where you point: centred on the cell, resting on the face.
// A magnet lies flat on it, a ramp starts there and climbs away from you.
function pieceAt({ c, normal }) {
  const e = view.camera.matrixWorld.elements, away = Math.abs(e[8]) > Math.abs(e[9]) ? 0 : 1, up = -Math.sign(e[8 + away]) || 1;
  const s = S.toy === 'magnet' ? normal.map((v) => (v ? 1 : 3)) : S.toy === 'ramp' ? [13, 13, 3] : toySize(S.toy);
  if (S.toy === 'ramp') s[away] = 14;
  const a = c.map((v, k) => (normal[k] ? (normal[k] > 0 ? v : v - (s[k] - 1) * P) : S.toy === 'ramp' && k === away ? (up > 0 ? v : v - (s[k] - 1) * P) : v - Math.floor((s[k] - 1) / 2) * P));
  a[2] = Math.max(P, a[2]);
  return S.toy === 'magnet' ? magnetPart(a, s) : S.toy === 'ramp' ? rampPart(a, s, [0, 1, 2].map((k) => (k === away ? up : 0))) : toyPart(S.toy, a);
}
function placeToy(sx, sy) {
  const h = blockCellAt(sx, sy);
  if (!h) return false;
  const p = pieceAt(h);
  if (blocked(p)) { toast('Lì c\'è già un altro pezzo.'); return false; }
  pushUndo();
  S.doc.parts.push({ id: S.doc.nextId++, ...p });
  commit();
  return true;
}

// ---- wheels: on the shaft of a motor they turn with it, on a plain hole they run free on a pin
// The way its axle points on the grass, as seen from where you stand.
function rimFacing() {
  const e = view.camera.matrixWorld.elements, across = Math.abs(e[0]) > Math.abs(e[1]);
  return S.rimLay === 2 ? 'z' : across === (S.rimLay === 0) ? 'x' : 'y';
}
const PULLEYS = Object.fromEntries(PULLEY_SIZES);
const rims = () => (S.tool === 'pulley' ? PULLEYS : S.gear ? GEARS : WHEELS);
const rimSizes = () => Object.keys(rims()).map(Number);
// Two gears may stand closer than their boxes, as long as their teeth do not run into each other.
const apart = (a, b) => a.gear && b.gear && wheelAxis(a) === wheelAxis(b) && Math.hypot(...hubOf(a).map((v, k) => v - hubOf(b)[k])) > ((rimSize(a) + rimSize(b)) * P) / 2 - 0.7;
// Beside another gear, the size that meshes with it, if yours does not.
function meshSize(h) {
  if (S.gear) for (const n of [S.rim, ...rimSizes().filter((q) => q !== S.rim)]) { const c = rimCandidate(h, n); if (!c.bad && S.doc.parts.some((p) => p.gear && meshing(p, c.w))) return n; }
  return S.rim;
}
function rimCandidate(h, size = meshSize(h)) {
  const make = (n, x, z, L) => (S.gear ? gearAt : wheelAt)(n, x, z, L, size), clash = (w) => { const b = solidBox(w); return (w.gear && b.min[2] < FLOOR.z - 1) || S.doc.parts.some((p) => !isBeam(p) && !apart(w, p) && boxesOverlap(b, solidBox(p))); };
  if (h.t === 'floor' && S.gear) { // on the grass a gear lies flat and turns on a pin; standing up it is just resting there
    const n = h.facing || rimFacing(), z = n === 'z' ? P : Math.ceil((size + 1) / 2) * P, f = toFam(n, { x: h.x, y: h.z, z });
    const w = make(n, f.x, f.z, Math.round(f.layer));
    return { w, bad: clash(w), pin: n === 'z' ? { n, x: h.x, z: h.z, lo: 0, hi: 1 } : null };
  }
  if (h.t === 'floor') { // standing on the grass, ready to roll away from you, unless you turned it
    const n = h.facing || rimFacing(), z = n === 'z' ? P : ((size + 1) / 2) * P, f = toFam(n, { x: h.x, y: h.z, z });
    const w = make(n, f.x, f.z, Math.round(f.layer));
    return { w, bad: clash(w) };
  }
  const L = h.layer + h.sgn;
  let w = make(h.n, h.x, h.z, L);
  if (h.t === 'shaft' && clash(w)) w = make(h.n, h.x, h.z, L + h.sgn); // a little further out on the shaft
  return { w, bad: clash(w), pin: h.t === 'hole' ? { n: h.n, x: h.x, z: h.z, lo: Math.min(h.layer, L), hi: Math.max(h.layer, L) } : null };
}
// How far a machine must go up for this wheel not to sink into the ground (mm).
const liftFor = (w) => { const d = FLOOR.z - solidBox(w).min[2]; return d > digs(w) ? Math.ceil((d - 0.5) / P) * P : 0; };
// Raise the machine a wheel belongs to until it stands on the ground: it was built sitting on the
// grass, now it stands on its wheels. False if it cannot move.
function liftOnWheels(w) {
  const d = liftFor(w);
  if (!d) return true;
  const doc = S.doc, items = moveSet(w.id, true), ids = new Set(items.map((o) => o.id));
  if (items.some((o) => o.fixed)) return false;
  const boards = doc.pins.filter((p) => ids.has(p.id) && pinMembers(doc, p).some((m) => m.kind === 'board'));
  for (const o of items) shiftItem(o, [0, 0, d]);
  doc.pins = doc.pins.filter((p) => !boards.includes(p) || pinMembers(doc, p).length > 1);
  return { d, ids };
}
// Pressed: from now on the wheel stays there and only its size changes, until you let go.
function startRim(sx, sy) {
  if (S.tool === 'pulley') { // the same for a pulley, whose sizes are radii
    const h = hoverTarget(sx, sy, { hub: true, motor: true }), r = S.pulleyR, c = h && toWorld(h.n, h.x, h.z, h.layer);
    if (!h) return false;
    S.rimDraft = { h, base: r, want: r, size: r, far: clamp(view.camera.position.distanceTo(new THREE.Vector3(c.x, c.y, c.z)), 60, 200) };
    updateGhost(sx, sy);
    return true;
  }
  const h = hoverTarget(sx, sy, { motor: true });
  if (!h || h.t === 'side') return false;
  const base = meshSize(h);
  S.rimDraft = { h: { ...h, facing: rimFacing() }, base, want: base, size: base, tight: false, far: clamp(view.camera.position.distanceTo(new THREE.Vector3(...hubOf(rimCandidate(h).w))), 60, 200) };
  updateGhost(sx, sy);
  return true;
}
// `steps` sizes bigger (or smaller) than it was.
function pullRim(steps) {
  const all = rimSizes(), d = S.rimDraft;
  d.want = S.tool === 'pulley' ? (d.size = all[clamp(all.indexOf(d.base) + steps, 0, all.length - 1)]) : clamp(d.base + 2 * steps, all[0], all[all.length - 1]);
  updateGhost();
}
// As big as you pull it, or as big as there is room for.
function rimFit() {
  const d = S.rimDraft;
  let n = d.want, c = rimCandidate(d.h, n);
  if (n !== d.base) while (c.bad && n > rimSizes()[0]) c = rimCandidate(d.h, n -= 2);
  d.size = n; d.tight = n < d.want;
  return c;
}
function placeRim() {
  if (S.tool === 'pulley') {
    const { h, size } = S.rimDraft;
    S.rimDraft = null; S.pulleyR = size; S.hover = h;
    clickWheel('pulley');
    return { up: 0, on: h.t, size };
  }
  const { h } = S.rimDraft, c = rimFit(), { size } = S.rimDraft, meshed = S.gear && S.doc.parts.some((p) => p.gear && meshing(p, c.w));
  S.rimDraft = null;
  if (c.bad) { toast(S.gear ? 'Qui l\'ingranaggio tocca un altro pezzo: provane uno più piccolo o un altro foro.' : 'Qui la ruota tocca un altro pezzo: provane una più piccola o un altro punto.'); return false; }
  pushUndo();
  const w = { id: S.doc.nextId++, ...c.w };
  S.doc.parts.push(w);
  if (c.pin) ensurePin(c.pin.n, c.pin.x, c.pin.z, c.pin.lo, c.pin.hi, 'hinge');
  const up = liftOnWheels(w);
  if (!up) { S.doc = JSON.parse(S.undo.pop()); commit(); toast('Questa macchina è attaccata a un pezzo della sfida e non può alzarsi sulle ruote.'); return false; }
  commit();
  if (up.d) view.glideFrom(up.ids, [0, 0, up.d]);
  return { up: up.d || 0, on: h.t, size, meshed };
}

function placeBlock() {
  const d = S.blockDraft;
  S.blockDraft = null;
  updateHint();
  if (!d) return;
  const box = cellBox(d.a, d.b);
  if (blocked({ type: 'block', ...box })) { toast('Lì c\'è già un altro pezzo.'); return; }
  pushUndo();
  S.doc.parts.push({ id: S.doc.nextId++, type: 'block', c: box.c, s: box.s, color: S.blockColor });
  commit();
}

function clickString(dbl) { clickStringRaw(dbl); updateNodes(); }
function clickStringRaw(dbl) {
  const h = S.hover;
  const a = targetToAnchor(h, S.stringDraft?.kind || S.stringKind);
  if (!S.stringDraft) {
    if (!a) return;
    S.stringDraft = { kind: S.stringKind, anchors: [a] };
    updateHint();
    return;
  }
  const list = S.stringDraft.anchors;
  if (closes(a)) { if (!closeBelt()) toast('Una cinghia passa solo tra pulegge girate nello stesso verso: girane una e riprova.'); return; }
  const last = list[list.length - 1];
  const again = a && sameAnchor(a, last);
  if (again && a.t === 'pulley') { if (S.world) flipSide(list, list.length - 1); else list[list.length - 1] = a; return; } // clicked the same pulley: just change side
  if (again && a.t === 'gap') return;
  if (again && (S.world || isRod(S.stringDraft.kind)) && list.length < 2) return; // a double click on the start is no string
  // Begun on a pulley: the first place it is tied to is one end, and from the pulley it goes on to the other.
  const lead = !!a && !passing(a) && list.length > 0 && list.every(passing);
  if (performance.now() - S.stringDraft.turned < 450 && sameAnchor(a, list[0])) return; // the second half of a double click there
  if (a && !again) { (S.stringDraft.steps ||= []).push(list.slice()); list.push(...threading(last, a)); }
  if (lead) { turnDraft(); return; }
  S.stringDraft.anchors = fitSides(list);
  const finish = dbl || again || (a && a.t === 'winch' && list.length > 1) || (a && !passing(a) && S.stringDraft.grow?.once) || (isRod(S.stringDraft.kind) && list.length > 1);
  if (finish) finishString();
  updateHint();
}
// Round some pulleys and back to the first: a string closed in a ring, a belt.
// The drum of a winch does as a pulley, and drives it. Drawn from a pulley to a winch the string has turned
// about, and it is closed where it began: `from`.
const closes = (a) => {
  const d = S.stringDraft, l = d?.anchors || [];
  if (!d || !onRing(a) || d.grow || isRod(d.kind) || l.length < 2 || !l.every((x) => passing(x) || onRing(x))) return false;
  return (sameAnchor(a, l[0]) || (d.from === a.id && l[0].t === 'winch')) && l.some((x) => onRing(x) && x.id !== a.id);
};
// The points of the belt through these pulleys, or null if there can be none.
function beltFrom(list) {
  const out = list.filter(onRing).map(({ t, id, sx, sz, flip }) => ({ t, id, sx, sz, ...(flip && { flip }) })).filter((a, i, l) => !i || a.id !== l[i - 1].id);
  while (out.length > 1 && out[0].id === out[out.length - 1].id) out.pop();
  return list.every((a) => passing(a) || onRing(a)) && beltOf(S.doc, { anchors: out }) ? out : null;
}
function closeBelt() {
  const d = S.stringDraft, anchors = d && !d.grow && beltFrom(d.anchors);
  if (!anchors) return false;
  S.stringDraft = null;
  pushUndo();
  const old = d.replaceId != null && S.doc.strings.find((x) => x.id === d.replaceId), s = old || { id: S.doc.nextId++, kind: d.kind };
  s.loop = true; s.anchors = anchors;
  if (s.kind === 'elastic') { s.stiffness ??= 60; s.pretension ??= 3; }
  if (!old) S.doc.strings.push(s);
  S.selected = s.id; S.multi = [];
  commit();
  setTool('select');
  toast(beltTalk(s));
  return true;
}
// What a belt does as it is now: if nothing drives it, how to have it driven.
function beltTalk(s) {
  if (s.anchors.some((a) => a.t === 'winch' && drumOf(S.doc, wheelOf(S.doc, a.id)) === 'free')) return 'Cinghia chiusa: nella prova il verricello la fa girare, e con lei le altre pulegge.';
  const on = s.anchors.map((a) => axleOf(S.doc, wheelOf(S.doc, a.id)));
  if (on.some((o) => o.servo || [...o.wheels, ...o.parts].some((p) => S.doc.parts.some((m) => isServo(m) && shaftMembers(S.doc, m).includes(p))))) return 'Cinghia chiusa: nella prova il motore la fa girare, e con lei le altre pulegge.';
  return 'Cinghia chiusa: se una puleggia gira, girano tutte. Per farla andare: una puleggia sull\'albero di un motore, oppure un verricello al posto di una puleggia.';
}
// From one eyelet of a beam to another on the same side, the string goes through all those in between.
function threading(last, a) {
  if (last?.t !== 'guide' || a?.t !== 'guide' || last.part !== a.part || last.side !== a.side) return [a];
  const out = [], way = Math.sign(a.i - last.i);
  for (let i = last.i + way; way && i !== a.i; i += way) out.push({ ...a, i });
  return [...out, a];
}
// The string being drawn goes on from its other end.
function turnDraft() {
  const d = S.stringDraft, home = d.anchors[0];
  if (home.t === 'pulley' && d.anchors[d.anchors.length - 1].t === 'winch') d.from = home.id; else delete d.from;
  d.anchors = fitSides([...d.anchors].reverse());
  d.turned = performance.now();
  if (S.world) toast(d.from !== undefined ? 'Ora guarda dove deve arrivare il filo, o clicca di nuovo la puleggia per farne una cinghia.' : 'Un capo è legato. Ora l\'altro: guarda dove deve arrivare e clicca.');
  updateHint(); updateNodes();
}
// Can it be told to? What a winch pulls starts at its drum, so not from there.
const canTurn = () => { const d = S.stringDraft; return !!d?.turned && d.anchors.length > 1 && !d.anchors.every(passing) && d.anchors[0].t !== 'winch'; };
// Takes back the last click, with all the eyelets it went through.
function undoPoint() {
  const d = S.stringDraft, n = d.anchors.length;
  if (d.grow && n <= d.grow.base) { S.stringDraft = null; return; } // nothing added yet: the string stays as it was
  d.anchors = d.steps?.pop() || d.anchors.slice(0, -1);
}
// A string goes on from one of its ends: it goes back to being drawn, laid out so that the end you hold
// comes last. With `keep` that end stays tied where it is and the string runs on from there; without, it
// is untied and moves (`once`: the next place it is tied to is its new end).
function growString(id, i, keep) {
  const s = S.doc.strings.find((x) => x.id === id), last = s ? s.anchors.length - 1 : -1;
  if (last < 1 || s.loop || (i !== 0 && i !== last)) return false;
  const list = i ? s.anchors.slice() : [...s.anchors].reverse();
  if (keep && list[last].t === 'winch') return false; // what a winch pulls starts at its drum
  if (!keep) list.pop();
  endNode(false); S.strand = null;
  setTool('string', true);
  S.stringDraft = { kind: s.kind, anchors: list, replaceId: id, grow: { back: !i, once: !keep, base: list.length, touch: s.touch } };
  updateNodes();
  return true;
}
// The end in your hand meets a pulley: it goes round it and stays in your hand.
function wrapEnd(sx, sy) { const d = S.nodeDrag; if (!growString(d.sid, d.i, false)) return false; onClick(sx, sy); return true; }
// The end of a string tied where you are looking with the string tool, if there is one: {id, i}.
function endHere() {
  const a = targetToAnchor(S.hover);
  for (const s of a ? S.doc.strings.filter((q) => !isRod(q) && !q.loop) : []) for (const i of [s.anchors.length - 1, 0]) if (a.t !== 'winch' && sameAnchor(s.anchors[i], a)) return { id: s.id, i };
  return null;
}
// Are you looking at somewhere the string has not just been?
const newPoint = () => { const l = S.stringDraft?.anchors, a = targetToAnchor(S.hover, S.stringDraft?.kind); return !!a && !!l && !sameAnchor(a, l[l.length - 1]); };
function sameAnchor(a, b) {
  if (!a || !b || a.t !== b.t) return false;
  if (a.t === 'hole') return a.part === b.part && a.i === b.i;
  if (a.t === 'guide') return a.part === b.part && a.i === b.i && a.side === b.side;
  if (a.t === 'pt') return a.part === b.part && a.p.every((v, k) => Math.abs(v - b.p[k]) < 0.5);
  if (a.t === 'world') return a.p.every((v, k) => Math.abs(v - b.p[k]) < 0.5);
  if (a.t === 'gap') return (a.id === b.id && a.id2 === b.id2) || (a.id === b.id2 && a.id2 === b.id);
  return a.id === b.id;
}
function finishString(leaving = false) {
  const d = S.stringDraft;
  const by = d?.anchors[d.anchors.length - 1];
  if (!leaving && d?.anchors.length > 1 && passing(by) && d.anchors.every((a) => passing(a) || onRing(a)) && closeBelt()) return true;
  if (!leaving && S.world && passing(by)) { toast(`Il filo è ${by.t === 'gap' ? 'tra le due pulegge' : 'attorno alla puleggia'}: ora guarda dove deve arrivare e clicca.`); return; }
  if (!leaving && d?.anchors.length > 1 && passing(d.anchors[0]) && !passing(by)) { turnDraft(); return; } // the end left on the pulley is still to be tied
  S.stringDraft = null;
  if (!d) return;
  while (d.anchors.length && passing(d.anchors[d.anchors.length - 1])) d.anchors.pop();
  while (d.anchors.length && passing(d.anchors[0])) d.anchors.shift();
  if (d.grow) {
    const old = d.anchors.length > d.grow.base && S.doc.strings.find((x) => x.id === d.replaceId);
    if (old) { pushUndo(); d.anchors = fitSides(d.anchors); old.anchors = d.grow.back ? d.anchors.reverse() : d.anchors; S.selected = old.id; S.multi = []; commit(); }
    setTool('select'); updateNodes();
    return !!old;
  }
  if (d.anchors.length < 2) { toast('Un filo ha bisogno di almeno due punti.'); updateHint(); return; }
  d.anchors = fitSides(d.anchors);
  pushUndo();
  const old = d.replaceId != null ? S.doc.strings.find((x) => x.id === d.replaceId) : null;
  if (old) { old.anchors = d.anchors; delete old.loop; S.selected = old.id; commit(); setTool('select'); return; }
  const s = { id: S.doc.nextId++, kind: d.kind, anchors: d.anchors };
  if (d.kind === 'elastic') { s.stiffness = 60; s.pretension = 3; }
  if (d.kind === 'spring') s.stiffness = RODS.spring.stiffness;
  S.doc.strings.push(s);
  S.selected = s.id; S.multi = [];
  commit();
  // back to the hand with the new string selected: its numbered points are there to be adjusted
  setTool('select');
  toast(isRod(s) ? `${STRING_LABEL[s.kind]} montat${s.kind === 'spring' ? 'a' : 'o'}. Trascina un capo per spostarlo.` : 'Filo creato. Trascina i numeri per correggere il percorso, F per un altro filo.');
}

function eraseAt(sx, sy, onlySolids = false) {
  const hit = view.pickObject(sx, sy);
  if (!hit) return;
  if (onlySolids) { const p = S.doc.parts.find((e) => e.id === hit.id); if (!p || isBeam(p)) return; }
  pushUndo();
  removeObject(hit.id);
  hoverId = null;
  commit();
}
function removeObject(id) {
  const f = findById(S.doc, id);
  if (!f) return;
  const doc = S.doc;
  if (f.coll === 'parts') {
    // pulleys/winches mounted on it go too
    const mounted = (it) => { const m = mountOf(doc, it); return m.kind === 'part' && m.part === f.obj; };
    doc.pulleys = doc.pulleys.filter((it) => !mounted(it));
    doc.winches = doc.winches.filter((it) => !mounted(it));
  }
  doc[f.coll] = doc[f.coll].filter((e) => e.id !== id);
}

function cancelDrafts() {
  S.draw = null;
  S.blockDraft = S.rimDraft = null;
  S.stringDraft = null;
  endNode(false); S.strand = null;
  nodeLabels = []; nodeList = [];
  clearGhost();
  updateHint();
}

// ------------------------------------------------------------------ tools
const TOOLS = ['select', 'block', 'beam', 'pin', 'servo', 'pulley', 'string', 'winch', 'erase', 'measure', 'join'];
function setTool(t, silent) {
  if (S.mode === 'run' && t !== 'select') return;
  if (S.tool === 'string' && S.stringDraft && t !== 'string') finishString(true);
  S.tool = t;
  S.draw = null;
  S.blockDraft = S.rimDraft = null;
  S.join = null;
  typedReset();
  clearGhost();
  setHover(null);
  document.querySelectorAll('.tools button').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  const vp = $('viewport');
  vp.className = 'viewport ' + (t === 'select' ? 'cursor-grab' : t === 'erase' ? 'cursor-erase' : 'cursor-cross');
  renderSubtools();
  updateGizmo();
  if (t !== 'measure' && S.measure) { S.measure = null; drawMeasure(); }
  if (!silent) updateHint();
}

function renderSubtools() {
  const el = $('subtools');
  el.innerHTML = '';
  if (S.mode === 'run') { el.hidden = true; return; }
  const label = (txt) => { const l = document.createElement('span'); l.className = 'lbl'; l.textContent = txt; el.appendChild(l); };
  const seg = (lbl, opts, cur, onPick) => {
    label(lbl);
    for (const [v, txt, sub] of opts) {
      const b = document.createElement('button');
      b.innerHTML = sub ? `<b>${txt}</b><small>${sub}</small>` : txt;
      b.className = (cur === v ? 'on' : '') + (sub ? ' card2' : '');
      b.onclick = () => { onPick(v); renderSubtools(); };
      el.appendChild(b);
    }
  };
  if (S.tool === 'select') seg('Mano', [['move', 'Sposta', 'frecce e piastrine'], ['rotate', 'Ruota', 'anelli · tasto Q']], S.hand, (v) => { S.hand = v; updateGizmo(); updateHint(); });
  else if (S.tool === 'pin') seg('Tipo', [['hinge', 'Liscio · ruota'], ['weld', 'A croce · bloccato'], ['servo', 'Motore generico']], S.pinType, (v) => (S.pinType = v));
  else if (S.tool === 'string') seg('Tipo', [['string', 'Filo · non si allunga'], ['elastic', 'Elastico · richiama'], ['spring', 'Molla · spinge e tira'], ['piston', 'Pistone · si allunga a comando']], S.stringKind, (v) => { S.stringKind = v; if (S.stringDraft) S.stringDraft.kind = v; });
  else if (S.tool === 'servo') seg('Modello', Object.values(SERVO_MODELS).map((m) => [m.name, m.name, `${fmt(m.kgcm, 1)} kg·cm · ${fmt(m.mass * 1000, 0)} g`]), S.servoModel, (v) => (S.servoModel = v));
  else if (S.tool === 'pulley') seg('Misura', PULLEY_SIZES.map(([r, t]) => [r, t + ' mm']), S.pulleyR, (v) => (S.pulleyR = v));
  else if (S.tool === 'block') {
    label('Colore');
    for (const c of BLOCK_COLORS) {
      const b = document.createElement('button');
      b.className = 'sw' + (S.blockColor === c ? ' on' : '');
      b.style.background = c;
      b.title = 'Colore dei nuovi blocchi'; b.setAttribute('aria-label', 'Colore ' + c);
      b.onclick = () => { S.blockColor = c; renderSubtools(); };
      el.appendChild(b);
    }
  }
  el.hidden = !el.children.length;
}

// ------------------------------------------------------------------ pointer input
const canvas = view.renderer.domElement;
let down = null;
canvas.addEventListener('pointerdown', (e) => {
  if (S.world) return;
  down = { x: e.offsetX, y: e.offsetY, b: e.button, t: performance.now() };
  if (e.button === 2 && e.shiftKey && S.mode === 'edit' && S.tool === 'select' && gizAxes.length) {
    // Shift + right drag: turn the selection about the arrow nearest to the mouse
    e.preventDefault();
    view.controls.enabled = false;
    startRotate({ axis: nearestAxis(e.offsetX, e.offsetY) }, e.offsetX, e.offsetY, true);
    if (S.rot) { canvas.setPointerCapture(e.pointerId); updateRotate(e.offsetX, e.offsetY); } else view.controls.enabled = true;
    return;
  }
  if (e.button !== 0) return;
  view.controls.mouseButtons.LEFT = null;
  if (S.mode === 'edit' && S.tool === 'block') {
    // press on a face: a block starts there; dragging stretches it along that face
    const c = blockCellAt(e.offsetX, e.offsetY);
    if (c) { S.blockDraft = { a: c.c, b: c.c, normal: c.normal }; canvas.setPointerCapture(e.pointerId); updateHint(); updateGhost(e.offsetX, e.offsetY); }
    return;
  }
  const nd = S.mode === 'edit' && S.tool === 'select' ? pickNode(e.offsetX, e.offsetY) : null;
  if (nd) { S.nodeDrag = { sid: S.selected, i: nd.i, plus: nd.plus, x: e.offsetX, y: e.offsetY, moved: false, cand: null }; canvas.setPointerCapture(e.pointerId); return; }
  const giz = S.mode === 'edit' && S.tool === 'select' ? pickGizmo(e.offsetX, e.offsetY) : null;
  if (giz) { startGizmo(giz, e.offsetX, e.offsetY); canvas.setPointerCapture(e.pointerId); return; }
  const hit = S.tool === 'select' ? view.pickObject(e.offsetX, e.offsetY) : null;
  if (S.mode === 'run' && hit?.kind === 'pulley' && S.sim.bodyId['w' + hit.id] !== undefined) { hit.id = 'w' + hit.id; hit.kind = 'part'; } // it turns by itself
  if (S.mode === 'run' && hit && hit.kind === 'part' && hit.point) {
    const pose = S.sim.bodyPose(hit.id);
    if (!pose) return;
    const q = new THREE.Quaternion(pose.quat[1], pose.quat[2], pose.quat[3], pose.quat[0]);
    const pm = hit.point.clone().multiplyScalar(0.001);
    const local = pm.clone().sub(new THREE.Vector3(...pose.pos)).applyQuaternion(q.invert());
    // pull in the plane that faces you, through the point you grabbed
    S.drag = { partId: hit.id, local, target: pm.clone(), normal: view.toEye(hit.point), origin: hit.point.clone() };
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  if (S.mode === 'edit' && hit && hit.kind === 'part' && hit.point) {
    startMove(hit.id, e.shiftKey, e.offsetX, e.offsetY);
    if (S.move) canvas.setPointerCapture(e.pointerId);
    return;
  }
  if (S.mode === 'edit' && S.tool === 'select' && !hit && e.shiftKey) {
    // Shift + drag on empty space: a selection rectangle
    S.box = { x0: e.offsetX, y0: e.offsetY, x1: e.offsetX, y1: e.offsetY };
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  // left drag on empty space orbits when nothing else wants it
  view.controls.mouseButtons.LEFT = S.tool === 'select' && !hit ? THREE.MOUSE.ROTATE : null;
}, { capture: true });

// ---- moving pieces in the editor: grab one and drop it on the lattice. A beam slides in its own
// plane, a block or a servo along the face you grab it by. Pins used only by what is being moved
// come along (so a beam pinned to a panel stays pinned at its new place); pins shared with other
// parts stay, so the piece comes off them. Holes dropped onto an existing pin join it.
function moveSet(partId, group) {
  const doc = S.doc;
  const ids = new Set([partId]);
  if (group) {
    // everything pinned, glued or geared to it, the fixed base excluded
    const glue = glueLinks(doc).filter(([a, b]) => a !== 'G' && b !== 'G');
    for (const s of doc.parts) if (isServo(s)) for (const m of shaftMembers(doc, s)) glue.push([s.id, m.id]);
    for (let grown = true; grown;) {
      grown = false;
      for (const pin of doc.pins) {
        const mem = pinMembers(doc, pin).filter((m) => m.kind === 'part').map((m) => m.part.id);
        if (mem.some((id) => ids.has(id)) && mem.some((id) => !ids.has(id))) { mem.forEach((id) => ids.add(id)); grown = true; }
      }
      for (const [a, b] of glue) if (ids.has(a) !== ids.has(b)) { ids.add(a); ids.add(b); grown = true; }
    }
  }
  const pins = doc.pins.filter((pin) => { const mem = pinMembers(doc, pin).filter((m) => m.kind === 'part'); return mem.length && mem.every((m) => ids.has(m.part.id)); });
  const wheels = [...doc.pulleys, ...doc.winches].filter((w) => { const m = mountOf(doc, w); return m.kind === 'part' && ids.has(m.part.id); });
  return [...doc.parts.filter((p) => ids.has(p.id)), ...pins, ...wheels];
}
const coordsOf = (o) => ({ x: o.x, z: o.z, layer: o.layer, lo: o.lo, hi: o.hi, c: o.c && [...o.c] });
function restoreCoords(o, c) { for (const k of Object.keys(c)) if (c[k] !== undefined) o[k] = Array.isArray(c[k]) ? [...c[k]] : c[k]; }

function startMove(partId, group, sx, sy) {
  const part = S.doc.parts.find((p) => p.id === partId);
  const surf = view.pickSurface(sx, sy);
  if (!part || !surf.point) return;
  // a piece of a multiple selection drags the whole selection
  const inSel = S.multi.includes(partId);
  const items = inSel ? moveItems(S.multi) : moveSet(partId, group);
  let normal = new THREE.Vector3(...NVEC[fam(part)]);
  if (!isBeam(part)) {
    const a = [Math.abs(surf.normal.x), Math.abs(surf.normal.y), Math.abs(surf.normal.z)];
    const k = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2;
    normal = new THREE.Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0);
  }
  S.move = { p0: surf.point.clone(), normal, items, orig: items.map(coordsOf), d: [0, 0, 0], undone: false, selectId: partId, keep: inSel, shift: group };
}
function updateMove(sx, sy) {
  const m = S.move;
  let d;
  if (m.axis) {
    const t = /\d/.test(S.typed.v) ? clamp(+S.typed.v, -200, 200) * P : snapP(axisParam(sx, sy, m.p0, m.axis));
    d = [m.axis.x * t, m.axis.y * t, m.axis.z * t].map((v) => Math.round(v));
  } else {
    const p = view.planeThrough(sx, sy, m.normal, m.p0);
    if (!p) return;
    d = [snapP(p.x - m.p0.x), snapP(p.y - m.p0.y), snapP(p.z - m.p0.z)];
  }
  if (d.every((v, k) => v === m.d[k])) return;
  if (!m.undone) { pushUndo(); m.undone = true; }
  m.d = d;
  m.items.forEach((o, k) => { restoreCoords(o, m.orig[k]); shiftItem(o, d); });
  view.rebuild(S.doc);
  for (const id of m.keep ? selIds() : [m.selectId]) view.setHighlight(id, true, 0x3a6fd8);
  ghostLabels = [{ text: d.map((v, k) => (v ? `${'↔⤢↕'[k]} ${Math.abs(v) / P} fori` : '')).filter(Boolean).join('  ') || '0', pos: [m.p0.x + d[0], m.p0.y + d[1], m.p0.z + d[2] + 6], cls: 'ghost' }];
  if (m.keep) updateGizmo();
  schedulePreview();
}
function endMove() {
  const m = S.move;
  S.move = null;
  ghostLabels = [];
  if (m.undone) { if (!m.keep) { S.multi = []; S.selected = m.selectId; } commit(); }
  else if (!m.axis) select(m.selectId, m.shift);
}
// Arrow keys: push the selected piece one hole along a world axis.
function nudgeSelected(d) {
  const items = moveItems(selIds());
  if (!items.length) return;
  pushUndo();
  for (const o of items) shiftItem(o, d);
  commit();
}
// R: turn the selected piece. A beam turns 15 degrees about its first hole (pins and wheels used
// only by it turn too), a servo a quarter turn about its shaft, a block swaps two of its sides.
// Lay a beam or a wheel on another plane, keeping the point it sits at.
const AXIS_LABEL = { y: 'verso di te', z: 'in alto', x: 'di lato' };
function replane(o, n2) {
  const w = toWorld(fam(o), o.x, o.z, o.layer), f = toFam(n2, w);
  o.x = Math.round(f.x * 1e6) / 1e6; o.z = Math.round(f.z * 1e6) / 1e6; o.layer = Math.round(f.layer);
  if (n2 === 'y') delete o.n; else o.n = n2;
}
function flipWheel(o) { if ((o.dir || 1) === 1) o.dir = -1; else delete o.dir; }
function rotateSelected(deg) {
  const doc = S.doc;
  const wheel = [...doc.pulleys, ...doc.winches].find((w) => w.id === S.selected);
  if (wheel) {
    // a wheel is round: turning it means pointing its axis somewhere else
    pushUndo();
    if (deg > 0) replane(wheel, { y: 'z', z: 'x', x: 'y' }[fam(wheel)]); else flipWheel(wheel);
    commit();
    toast(deg > 0 ? `Ora l'asse punta ${AXIS_LABEL[fam(wheel)]}.` : 'Capovolto: ora si monta dal lato opposto.');
    return;
  }
  const part = doc.parts.find((p) => p.id === S.selected);
  if (!part) return;
  pushUndo();
  if (isServo(part)) {
    part.angle = (((part.angle || 0) + (deg > 0 ? 90 : -90)) % 360 + 360) % 360;
  } else if (isBlock(part)) {
    part.s = deg > 0 ? [part.s[1], part.s[0], part.s[2]] : [part.s[0], part.s[2], part.s[1]];
  } else {
    const own = [
      ...doc.pins.filter((pin) => { const mem = pinMembers(doc, pin).filter((m) => m.kind === 'part'); return mem.length && mem.every((m) => m.part.id === part.id); }),
      ...[...doc.pulleys, ...doc.winches].filter((w) => { const m = mountOf(doc, w); return m.kind === 'part' && m.part.id === part.id; }),
    ].filter((o) => Math.hypot(o.x - part.x, o.z - part.z) > EPS);
    const a = rad(deg), c = Math.cos(a), sn = Math.sin(a);
    for (const o of own) {
      const dx = o.x - part.x, dz = o.z - part.z;
      o.x = Math.round((part.x + dx * c - dz * sn) * 1e6) / 1e6;
      o.z = Math.round((part.z + dx * sn + dz * c) * 1e6) / 1e6;
    }
    part.angle = ((((part.angle + deg) + 180) % 360) + 360) % 360 - 180;
  }
  commit();
}

canvas.addEventListener('pointermove', (e) => {
  if (S.world) return;
  if (S.nodeDrag) { updateNodeDrag(e.offsetX, e.offsetY); return; }
  if (S.box) { updateBox(e.offsetX, e.offsetY); return; }
  if (S.rot) { updateRotate(e.offsetX, e.offsetY); return; }
  if (S.resize) { updateResize(e.offsetX, e.offsetY); return; }
  if (S.move) { updateMove(e.offsetX, e.offsetY); return; }
  if (S.blockDraft) { dragBlock(e.offsetX, e.offsetY); return; }
  if (S.drag) {
    const wp = view.planeThrough(e.offsetX, e.offsetY, S.drag.normal, S.drag.origin);
    if (wp) S.drag.target.copy(wp.multiplyScalar(0.001));
    return;
  }
  if (down && (e.buttons & 6)) return; // orbiting / panning
  hoverGizmo(e.offsetX, e.offsetY);
  updateGhost(e.offsetX, e.offsetY);
});

function dragBlock(sx, sy) {
  const d = S.blockDraft;
  // along the face you pressed on, so that looking at it from low down does not skip cells
  const p = view.planeThrough(sx, sy, new THREE.Vector3(...d.normal), new THREE.Vector3(...d.a.map((v, k) => v - d.normal[k] * P / 2)));
  if (p) d.b = [p.x, p.y, p.z].map((v, k) => (d.normal[k] ? d.a[k] : clamp(snapP(v), d.a[k] - 39 * P, d.a[k] + 39 * P)));
  if (S.typed.v) {
    // the typed length goes along the direction you are dragging
    const ax = [0, 1, 2].filter((k) => !d.normal[k]).sort((i, j) => Math.abs(d.b[j] - d.a[j]) - Math.abs(d.b[i] - d.a[i]))[0];
    d.b[ax] = d.a[ax] + (d.b[ax] < d.a[ax] ? -1 : 1) * (clamp(+S.typed.v, 1, 40) - 1) * P;
  }
  d.b[2] = Math.max(P, d.b[2]);
  updateGhost(sx, sy);
}

canvas.addEventListener('pointerup', (e) => {
  if (S.world) return;
  if (!S.draw && !S.rot) typedReset();
  if (S.nodeDrag) { endNodeDrag(); down = null; return; }
  if (S.box) { endBox(); down = null; return; }
  if (S.rot) { endRotate(); canvas.releasePointerCapture(e.pointerId); down = null; return; }
  if (S.drag) { S.drag = null; S.sim?.clearForces(); canvas.releasePointerCapture(e.pointerId); return; }
  if (S.resize) { const r = S.resize; S.resize = null; ghostLabels = []; if (r.undone) commit(); canvas.releasePointerCapture(e.pointerId); down = null; return; }
  if (S.move) { endMove(); canvas.releasePointerCapture(e.pointerId); down = null; return; }
  if (S.blockDraft) { placeBlock(); canvas.releasePointerCapture(e.pointerId); down = null; updateGhost(e.offsetX, e.offsetY); return; }
  if (!down) return;
  const moved = Math.hypot(e.offsetX - down.x, e.offsetY - down.y) > 5;
  const b = down.b;
  down = null;
  if (moved) return;
  if (b === 2) { // right click without drag: step back, or take a block away
    const nd = S.mode === 'edit' && S.tool === 'select' ? pickNode(e.offsetX, e.offsetY) : null;
    if (nd && !nd.plus) { removeNode(nd.i); return; }
    if (S.draw) { S.draw = null; clearGhost(); updateHint(); }
    else if (S.stringDraft) finishString();
    else if (S.tool === 'block' && S.mode === 'edit') { eraseAt(e.offsetX, e.offsetY, true); updateGhost(e.offsetX, e.offsetY); }
    return;
  }
  if (b !== 0) return;
  onClick(e.offsetX, e.offsetY, e.detail >= 2, e.shiftKey);
});
canvas.addEventListener('dblclick', (e) => {
  if (S.world || S.mode !== 'edit' || S.tool !== 'select') return;
  const hit = view.pickObject(e.offsetX, e.offsetY);
  if (hit?.kind === 'part') selectMany(attachedTo(hit.id));
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerleave', () => { if (S.world) return; if (!S.draw && !S.stringDraft && !S.blockDraft) clearGhost(); setHover(null); });

function onClick(sx, sy, dbl, shift) {
  if (S.mode === 'run') return;
  updateGhost(sx, sy);
  switch (S.tool) {
    case 'beam': clickBeam(); break;
    case 'pin': clickPin(); break;
    case 'servo': clickServo(); break;
    case 'pulley': clickWheel('pulley'); break;
    case 'winch': clickWheel('winch'); break;
    case 'string': clickString(dbl); break;
    case 'erase': eraseAt(sx, sy); break;
    case 'measure': clickMeasure(sx, sy); break;
    case 'join': clickJoin(); break;
    case 'select': {
      const hit = view.pickObject(sx, sy);
      select(hit ? hit.id : null, shift);
      break;
    }
  }
  updateGhost(sx, sy);
}

// ------------------------------------------------------------------ keyboard
let lastMouse = null;
canvas.addEventListener('pointermove', (e) => { if (S.world) return; lastMouse = { x: e.offsetX, y: e.offsetY }; if (S.typed.v || S.typed.a) showTyped(); });

// ---- typed dimensions: while you draw a beam or pull an arrow, a pad or a new block, type the
// number of holes and press Enter, as in a CAD. For a beam, Tab switches to the angle.
function numCtx() {
  if (S.mode !== 'edit') return null;
  return S.rot ? 'rot' : S.resize ? 'resize' : S.move?.axis ? 'move' : S.blockDraft ? 'block' : S.draw ? 'beam' : null;
}
function showTyped() {
  const el = $('typed'), t = S.typed, ctx = numCtx();
  el.hidden = !ctx || (!t.v && !t.a && !t.f);
  if (el.hidden) return;
  const box = (v, on, unit) => `<span class="${on ? 'on' : ''}">${v || '…'}</span>${unit}`;
  el.innerHTML = (ctx === 'beam' ? box(t.v, t.f === 0, ' fori') + ' ' + box(t.a, t.f === 1, '°') : box(t.v, true, ctx === 'rot' ? '°' : ' fori')) + '<small>Invio</small>';
  const m = lastMouse || { x: 200, y: 200 };
  el.style.left = `${m.x + 18}px`; el.style.top = `${m.y + 18}px`;
}
function typedReset() { if (!S.typed.v && !S.typed.a && !S.typed.f) return; S.typed = { v: '', a: '', f: 0 }; showTyped(); }
function applyTyped() {
  showTyped();
  const m = lastMouse || (down && { x: down.x, y: down.y });
  if (!m) return;
  if (S.rot) updateRotate(m.x, m.y); else if (S.resize) updateResize(m.x, m.y); else if (S.move) updateMove(m.x, m.y); else if (S.blockDraft) dragBlock(m.x, m.y); else updateGhost(m.x, m.y);
}
function commitTyped() {
  const ctx = numCtx();
  if (ctx === 'beam') { if (lastMouse) updateGhost(lastMouse.x, lastMouse.y); clickBeam(); typedReset(); if (lastMouse) updateGhost(lastMouse.x, lastMouse.y); return; }
  typedReset();
  if (ctx === 'rot') endRotate();
  else if (ctx === 'resize') { const r = S.resize; S.resize = null; ghostLabels = []; if (r.undone) commit(); }
  else if (ctx === 'move') endMove();
  else if (ctx === 'block') { placeBlock(); if (lastMouse) updateGhost(lastMouse.x, lastMouse.y); }
  down = null;
}
// Returns true when the key was a typed dimension.
function typedKey(e, k) {
  const ctx = numCtx();
  if (!ctx) return false;
  const t = S.typed, f = ctx === 'beam' && t.f === 1 ? 'a' : 'v';
  if (/^[0-9]$/.test(k)) { if (t[f].length < 4) t[f] += k; applyTyped(); return true; }
  if (k === '-' && !t[f] && (f === 'a' || ctx === 'move' || ctx === 'rot')) { t[f] = '-'; showTyped(); return true; }
  if (k === 'backspace' && (t.v || t.a)) { t[f] = t[f].slice(0, -1); applyTyped(); return true; }
  if (k === 'tab' && ctx === 'beam') { e.preventDefault(); t.f = 1 - t.f; showTyped(); return true; }
  if (k === 'enter') { commitTyped(); return true; }
  if (k === 'escape' && (t.v || t.a || t.f)) { typedReset(); applyTyped(); return true; }
  return false;
}
const NUDGE = { arrowleft: [-P, 0, 0], arrowright: [P, 0, 0], arrowup: [0, 0, P], arrowdown: [0, 0, -P], pageup: [0, P, 0], pagedown: [0, -P, 0] };
window.addEventListener('keydown', (e) => {
  if (S.world) return; // world.js has its own keys
  if (e.target.matches('input:not([type=checkbox]), select, textarea')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'c' && S.mode === 'edit' && selIds().length) { S.clip = [...selIds()]; toast('Copiato: Ctrl+V lo incolla accanto.'); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'v' && S.mode === 'edit') {
    const ids = (S.clip || []).filter((id) => findById(S.doc, id));
    if (ids.length) { e.preventDefault(); setTool('select'); selectMany(ids); duplicateSelected(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === 'd' && S.mode === 'edit') { e.preventDefault(); duplicateSelected(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'a' && S.mode === 'edit') { e.preventDefault(); setTool('select'); selectMany([...S.doc.parts, ...S.doc.pulleys, ...S.doc.winches].filter((o) => !S.hidden.has(o.id)).map((o) => o.id)); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (typedKey(e, k)) return;
  if (k === 'tab' && S.mode === 'edit') {
    // straight to the numbers of the selected piece
    const f = $('inspector').querySelector('input[type=number]:not(:disabled)');
    if (f) { e.preventDefault(); f.focus(); f.select(); }
    return;
  }
  if (k === 'escape') {
    if (S.stringDraft) { S.stringDraft = null; clearGhost(); updateHint(); }
    else if (S.draw || S.blockDraft) { S.draw = null; S.blockDraft = null; clearGhost(); updateHint(); }
    else if (S.measure) { S.measure = null; drawMeasure(); clearGhost(); }
    else if (S.join) { view.setHighlight(S.join.id, false); S.join = null; clearGhost(); updateHint(); }
    else select(null);
    return;
  }
  if (k === 'enter' && S.stringDraft) { finishString(); return; }
  if (k === ' ') { e.preventDefault(); startSim(); return; }
  if (k === 's') { toggleSchema(); return; }
  if (k === 'backspace' && S.stringDraft) {
    // step back one point while drawing a string
    undoPoint();
    if (!S.stringDraft.anchors.length && S.stringDraft.replaceId == null) S.stringDraft = null;
    updateNodes(); updateHint();
    if (lastMouse) updateGhost(lastMouse.x, lastMouse.y);
    return;
  }
  if ((k === 'delete' || k === 'backspace') && S.mode === 'edit') { if (S.nodeSel != null && nodeString()) removeNode(S.nodeSel); else deleteSelection(); return; }
  if (k === 'q' && S.mode === 'edit' && !e.ctrlKey && !e.metaKey) { S.hand = S.hand === 'rotate' ? 'move' : 'rotate'; setTool('select'); renderSubtools(); updateGizmo(); toast(S.hand === 'rotate' ? 'Mano: Ruota. Tira un anello nel verso in cui vuoi girare.' : 'Mano: Sposta.'); return; }
  if (k === 'h' && S.mode === 'edit') { if (e.shiftKey) { S.hidden.clear(); applyHidden(); } else hideSelection(); return; }
  if (NUDGE[k] && S.mode === 'edit' && S.selected !== null) { e.preventDefault(); nudgeSelected(NUDGE[k]); return; }
  if (k === 'r' && S.mode === 'edit') {
    if (S.tool === 'servo') { S.servoAngle = (S.servoAngle + (e.shiftKey ? 270 : 90)) % 360; if (lastMouse) updateGhost(lastMouse.x, lastMouse.y); return; }
    if (S.selected !== null) { rotateSelected(e.shiftKey ? -15 : 15); return; }
  }
  if (/^[0-9]$/.test(k)) { setTool(TOOLS[(+k + 9) % 10]); return; }
  const map = { v: 'select', c: 'block', b: 'beam', p: 'pin', m: 'servo', u: 'pulley', f: 'string', w: 'winch', x: 'erase', t: 'measure', j: 'join' };
  if (map[k]) setTool(map[k]);
});

// ------------------------------------------------------------------ selection (one or many)
function selIds() { return S.multi.length ? S.multi : S.selected !== null ? [S.selected] : []; }
function showSelection() {
  for (const i of selIds()) view.setHighlight(i, true, 0x3a6fd8);
  drawStrings();
  renderLegend();
  renderInspector();
  renderTree();
  updateGizmo();
}
function select(id, add = false) {
  if (id !== S.selected) S.nodeSel = null;
  if (id !== null && S.tab !== 'tree' && S.tab !== 'props') setTab('props');
  for (const i of selIds()) view.setHighlight(i, false);
  if (add && id !== null) {
    const cur = new Set(selIds());
    if (cur.has(id)) cur.delete(id); else cur.add(id);
    const list = [...cur];
    S.selected = cur.has(id) ? id : (list[list.length - 1] ?? null);
    S.multi = list.length > 1 ? list : [];
  } else if (!(add && id === null)) { S.multi = []; S.selected = id; }
  showSelection();
}
function selectMany(ids) {
  if (ids.length && S.tab !== 'tree' && S.tab !== 'props') setTab('props');
  for (const i of selIds()) view.setHighlight(i, false);
  S.multi = ids.length > 1 ? [...ids] : [];
  S.selected = ids[0] ?? null;
  showSelection();
}
// Everything attached to a piece: what is pinned, glued or geared to it, with wheels and strings.
function attachedTo(partId) {
  const parts = moveSet(partId, true).filter((o) => S.doc.parts.includes(o)).map((p) => p.id);
  const set = withDependents(S.doc, parts);
  return [...parts, ...set.pulleys.map((w) => w.id), ...set.winches.map((w) => w.id)];
}
// What moves when the selection moves.
function moveItems(ids, group = false) {
  const set = new Set();
  for (const id of ids) {
    const f = findById(S.doc, id);
    if (!f || f.coll === 'strings') continue;
    if (f.coll === 'parts') moveSet(id, group).forEach((o) => set.add(o)); else set.add(f.obj);
  }
  // pins that only hold pieces of this selection travel with it
  for (const pin of S.doc.pins) { const mem = pinMembers(S.doc, pin).filter((m) => m.kind === 'part'); if (mem.length && mem.every((m) => set.has(m.part))) set.add(pin); }
  return [...set];
}
function selectionSet() { return withDependents(S.doc, selIds()); }
function deleteSelection() {
  const ids = selIds();
  if (!ids.length) return;
  pushUndo();
  ids.forEach(removeObject);
  S.selected = null; S.multi = [];
  commit();
}
// Copies of the selection in a row: `count` pieces in all, `step` holes apart along a world axis.
function repeatSelection(count, axis, step) {
  const set = selectionSet(), b = boundsOf(set);
  if (!b) return;
  const pitch = step > 0 ? step * P : Math.max(P, Math.ceil((b.max[axis] - b.min[axis] - 0.5) / P) * P);
  pushUndo();
  const made = [];
  for (let i = 1; i < count; i++) {
    const d = [0, 0, 0];
    d[axis] = (axis === 1 ? -1 : 1) * pitch * i; // "depth" grows towards you
    made.push(...cloneItems(S.doc, selIds(), xfShift(d)));
  }
  const keep = selIds();
  commit();
  selectMany([...keep, ...made]);
  toast(`${count - 1} ${count === 2 ? 'copia' : 'copie'} in fila, a ${pitch / P} fori di passo.`);
}
function duplicateSelected() {
  const set = selectionSet(), b = boundsOf(set);
  if (!b) return;
  pushUndo();
  const made = cloneItems(S.doc, selIds(), xfShift([Math.max(P, Math.ceil((b.max[0] - b.min[0] - 0.5) / P) * P), 0, 0]));
  commit();
  selectMany(made);
}
function mirrorSelection() {
  const set = selectionSet(), b = boundsOf(set);
  if (!b) return;
  pushUndo();
  const m = Math.ceil((b.max[0] + 0.5) / P) * P; // a lattice plane just to the right of the selection
  const made = cloneItems(S.doc, selIds(), xfMirrorX(m));
  commit();
  selectMany(made);
  toast('Copia specchiata a destra: trascinala dove serve.');
}
function hideSelection() {
  const ids = selIds().filter((id) => { const f = findById(S.doc, id); return f && f.coll !== 'strings'; });
  if (!ids.length) return;
  ids.forEach((id) => S.hidden.add(id));
  select(null);
  applyHidden();
}
function applyHidden() {
  for (const id of [...S.hidden]) if (!findById(S.doc, id)) S.hidden.delete(id);
  view.setHidden(S.hidden);
  const b = $('btnShowAll');
  b.hidden = !S.hidden.size;
  b.textContent = `Mostra tutto (${S.hidden.size} nascosti)`;
}

// ------------------------------------------------------------------ move arrows and stretch pads
// Like the triad of a CAD: a coloured arrow per axis moves the selection along it, and a single
// block also gets a pad on every face to pull it longer or push it shorter.
const gizmo = new THREE.Group();
view.scene.add(gizmo);
const AX_COL = [0xe03131, 0x2f9e44, 0x1c7ed6];
const AX_DIR = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const gizMat = AX_COL.map((c) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.95 }));
const ringGizMat = AX_COL.map((c) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.55 }));
const grabMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false });
const padMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.92 });
const yUp = new THREE.Vector3(0, 1, 0);
let gizAxes = [];
function nearestAxis(sx, sy) {
  let best = 0, bd = Infinity;
  for (const g of gizAxes) {
    const a = view.project(g.a), b = view.project(g.b);
    const vx = b.x - a.x, vy = b.y - a.y, t = clamp(((sx - a.x) * vx + (sy - a.y) * vy) / (vx * vx + vy * vy || 1), 0, 1);
    const d = Math.hypot(sx - a.x - vx * t, sy - a.y - vy * t);
    if (d < bd) { bd = d; best = g.axis; }
  }
  return best;
}
function hoverGizmo(sx, sy) {
  const g = S.mode === 'edit' && S.tool === 'select' && !S.rot ? pickGizmo(sx, sy) : null;
  ringGizMat.forEach((m, a) => { m.opacity = g && g.type === 'rot' && g.axis === a ? 1 : 0.6; });
  canvas.style.cursor = g ? (g.type === 'rot' ? 'grab' : 'pointer') : '';
}
function updateGizmo() {
  updateNodes();
  gizmo.clear();
  gizAxes = [];
  if (S.world) return;
  if (S.mode !== 'edit' || S.tool !== 'select') return;
  const ids = new Set(selIds());
  const sel = { parts: S.doc.parts.filter((p) => ids.has(p.id)), pulleys: S.doc.pulleys.filter((p) => ids.has(p.id)), winches: S.doc.winches.filter((p) => ids.has(p.id)) };
  const b = boundsOf(sel);
  if (!b) return;
  const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
  const half = [0, 1, 2].map((k) => (b.max[k] - b.min[k]) / 2);
  const k = view.camera === view.ortho ? clamp(view.orthoHalf / view.ortho.zoom / 110, 0.7, 3) : clamp(view.camera.position.distanceTo(c) / 320, 0.7, 3);
  const turning = S.hand === 'rotate';
  for (let a = 0; a < 3; a++) {
    // the depth arrow points towards you
    const dir = AX_DIR[a].clone().multiplyScalar(a === 1 ? -1 : 1);
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.8 * k, 0.8 * k, 11 * k, 10), gizMat[a]);
    shaft.position.y = 5.5 * k;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(2.4 * k, 6 * k, 14), gizMat[a]);
    tip.position.y = 14 * k;
    g.add(shaft, tip);
    g.quaternion.setFromUnitVectors(yUp, dir);
    g.position.copy(c).addScaledVector(dir, half[a] + 3.5 * k);
    g.traverse((m) => { m.renderOrder = 20; m.userData.giz = { type: 'move', dir }; });
    if (!turning) gizmo.add(g);
    gizAxes.push({ axis: a, a: g.position.clone(), b: g.position.clone().addScaledVector(dir, 17 * k) });
  }
  // rotation rings: one per axis, a quarter turn at a time (15° for flat pieces in their own plane)
  const rr = Math.max(...half) + 9 * k;
  for (let a = 0; a < 3 && turning; a++) {
    const turn = (g) => { if (a === 0) g.rotateY(Math.PI / 2); else if (a === 1) g.rotateX(Math.PI / 2); return g; };
    const vis = new THREE.Mesh(turn(new THREE.TorusGeometry(rr, 0.75 * k, 8, 72)), ringGizMat[a]);
    const grab = new THREE.Mesh(turn(new THREE.TorusGeometry(rr, 4.5 * k, 6, 48)), grabMat);
    vis.raycast = () => {};
    for (const m of [vis, grab]) { m.position.copy(c); m.renderOrder = 19; m.userData.giz = { type: 'rot', axis: a, center: c }; gizmo.add(m); }
  }
  if (!turning && sel.parts.length === 1 && ids.size === 1 && isBlock(sel.parts[0])) {
    for (let a = 0; a < 3; a++) for (const side of [1, -1]) {
      const dims = [5 * k, 5 * k, 5 * k];
      dims[a] = 1;
      const pad = new THREE.Mesh(new THREE.BoxGeometry(...dims), padMat);
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(pad.geometry), new THREE.LineBasicMaterial({ color: AX_COL[a], depthTest: false }));
      pad.add(edge);
      pad.position.copy(c).addScaledVector(AX_DIR[a], side * (half[a] + 0.6));
      pad.renderOrder = 21; edge.renderOrder = 22;
      pad.userData.giz = { type: 'size', axis: a, side, dir: AX_DIR[a].clone().multiplyScalar(side) };
      edge.raycast = () => {};
      gizmo.add(pad);
    }
  }
}
function pickGizmo(sx, sy) {
  if (!gizmo.children.length) return null;
  const hits = view.ray(sx, sy).intersectObjects(gizmo.children, true).filter((h) => h.object.userData.giz);
  let hit = hits.find((h) => h.object.userData.giz.type !== 'rot');
  let facing = 1;
  if (!hit && hits.length) {
    // rings overlap on screen: take the one that faces you most, not one seen edge-on
    const eye = view.toEye(hits[0].point), f = (h) => Math.abs(AX_DIR[h.object.userData.giz.axis].dot(eye));
    const off = (h) => { // how far from the drawn line of its ring the mouse is
      const o = h.object, q = view.planeThrough(sx, sy, AX_DIR[o.userData.giz.axis], o.position);
      return f(h) < 0.15 || !q ? 3 : Math.abs(q.distanceTo(o.position) - o.geometry.parameters.radius);
    };
    hit = hits.reduce((m, h) => (off(h) < off(m) ? h : m), hits[0]);
    facing = f(hit);
  }
  return hit ? { ...hit.object.userData.giz, point: hit.point, facing } : null;
}
// How far along the line (p0, dir) the mouse is pointing.
function axisParam(sx, sy, p0, dir) {
  const ray = view.ray(sx, sy).ray;
  const w = p0.clone().sub(ray.origin);
  const b = dir.dot(ray.direction), d = dir.dot(w), e = ray.direction.dot(w);
  const den = 1 - b * b;
  return den < 1e-4 ? 0 : (b * e - d) / den;
}
// ---- selection rectangle
function updateBox(sx, sy) {
  const b = S.box, el = $('selbox');
  b.x1 = sx; b.y1 = sy;
  el.hidden = false;
  el.style.left = `${Math.min(b.x0, b.x1)}px`; el.style.top = `${Math.min(b.y0, b.y1)}px`;
  el.style.width = `${Math.abs(b.x1 - b.x0)}px`; el.style.height = `${Math.abs(b.y1 - b.y0)}px`;
}
function endBox() {
  const b = S.box;
  S.box = null;
  $('selbox').hidden = true;
  if (Math.abs(b.x1 - b.x0) < 5 && Math.abs(b.y1 - b.y0) < 5) return;
  const inside = (w) => { const q = view.project(w); return q.x >= Math.min(b.x0, b.x1) && q.x <= Math.max(b.x0, b.x1) && q.y >= Math.min(b.y0, b.y1) && q.y <= Math.max(b.y0, b.y1); };
  const ids = new Set(selIds().filter((id) => { const f = findById(S.doc, id); return f && f.coll !== 'strings' && f.coll !== 'pins'; }));
  for (const p of S.doc.parts) {
    if (S.hidden.has(p.id)) continue;
    const bb = docBounds({ parts: [p], pulleys: [], winches: [] });
    if (bb && inside({ x: (bb.min[0] + bb.max[0]) / 2, y: (bb.min[1] + bb.max[1]) / 2, z: (bb.min[2] + bb.max[2]) / 2 })) ids.add(p.id);
  }
  for (const w of [...S.doc.pulleys, ...S.doc.winches]) if (!S.hidden.has(w.id) && inside(wheelWorld(w))) ids.add(w.id);
  selectMany([...ids]);
}
// ---- turning with the rings
function rotPivot(items) {
  const ids = selIds(), one = ids.length === 1 ? findById(S.doc, ids[0]) : null;
  if (one && one.coll === 'parts' && !isBlock(one.obj)) { const w = toWorld(fam(one.obj), one.obj.x, one.obj.z, one.obj.layer); return [w.x, w.y, w.z]; }
  if (one && (one.coll === 'pulleys' || one.coll === 'winches')) { const w = wheelWorld(one.obj); return [w.x, w.y, w.z]; }
  const b = docBounds({ parts: items.filter((o) => S.doc.parts.includes(o)), pulleys: items.filter((o) => S.doc.pulleys.includes(o)), winches: items.filter((o) => S.doc.winches.includes(o)) });
  return b ? [0, 1, 2].map((q) => snapP((b.min[q] + b.max[q]) / 2)) : [0, 0, 0];
}
function fitsWorld() {
  for (const p of S.doc.parts) {
    if (isBeam(p)) { for (const i of [0, p.holes - 1]) { const h = holeWorld(p, i); if (h.z < FLOOR.z - 0.5) return false; } }
    else if (solidBox(p).min[2] < FLOOR.z - 0.5) return false;
  }
  return true;
}
// Turning is a straight drag: pull the ring the way you want that side of the piece to go (along
// the ring, as it looks on screen). Shift + right drag has no ring under it and goes sideways.
function startRotate(g, sx, sy, byDrag = false) {
  const items = moveItems(selIds());
  if (!items.length) return;
  const flat = items.every((o) => !o.c && !isServo(o) && Math.abs(NVEC[fam(o)][g.axis]) > 0.5);
  const r = { axis: g.axis, pivot: rotPivot(items), ids: items.map((o) => o.id), snap: snapshot(), deg: 0, undone: false, step: flat ? 15 : 90, bad: false, x0: sx, y0: sy, tan: [1, 0] };
  if (!byDrag && g.point && g.center) {
    const t = AX_DIR[g.axis].clone().cross(g.point.clone().sub(g.center)).normalize();
    const a = view.project(g.point), b = view.project(g.point.clone().addScaledVector(t, 4)), L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L > 0.5) r.tan = [(b.x - a.x) / L, (b.y - a.y) / L];
    else { // that stretch of ring runs straight at you: go by which side of the centre you grabbed
      const c = view.project(g.center), ax = view.project(g.center.clone().add(AX_DIR[g.axis])), ux = ax.x - c.x, uy = ax.y - c.y, U = Math.hypot(ux, uy) || 1;
      r.tan = [ux / U, uy / U];
    }
  }
  S.rot = r;
  ringGizMat.forEach((m, a) => { m.opacity = a === r.axis ? 1 : 0.25; });
}
// After a turn, lift the pieces out of the ground if they ended inside.
function pushOut(items) {
  let minZ = Infinity;
  for (const p of items) {
    if (!S.doc.parts.includes(p)) continue;
    if (isBeam(p)) for (const i of [0, p.holes - 1]) minZ = Math.min(minZ, holeWorld(p, i).z);
    else minZ = Math.min(minZ, solidBox(p).min[2]);
  }
  const dz = minZ < FLOOR.z - 0.5 ? Math.ceil((FLOOR.z - minZ - 0.5) / P) * P : 0;
  if (dz) for (const o of items) shiftItem(o, [0, 0, dz]);
  return dz;
}
function updateRotate(sx, sy) {
  const r = S.rot;
  let deg;
  if (/\d/.test(S.typed.v)) deg = +S.typed.v;
  else {
    // 90° steps click in after a short pull, 15° steps follow the hand
    const px = (sx - r.x0) * r.tan[0] + (sy - r.y0) * r.tan[1], per = r.step === 15 ? 16 : 60;
    const n = r.step === 15 ? Math.round(px / per) : Math.sign(px) * Math.floor((Math.abs(px) + per * 0.6) / per);
    deg = n * r.step;
  }
  deg = Math.round(deg / r.step) * r.step;
  deg = ((deg + 180) % 360 + 360) % 360 - 180;
  if (deg === r.deg && !r.bad) return;
  S.doc = JSON.parse(r.snap);
  r.bad = false;
  let pushed = false;
  if (deg !== 0) {
    const items = r.ids.map((id) => findById(S.doc, id)?.obj).filter(Boolean);
    const ok = rotateItems(S.doc, items, r.axis, deg, r.pivot);
    if (ok) pushed = pushOut(items);
    if (!ok || !fitsWorld()) { S.doc = JSON.parse(r.snap); r.bad = ok ? 'Così finirebbe sotto terra' : 'Su questo asse gira solo a quarti di giro: raddrizzalo prima'; }
    else if (!r.undone) { S.undo.push(r.snap); if (S.undo.length > 150) S.undo.shift(); S.redo = []; r.undone = true; }
  }
  r.pushed = pushed;
  r.deg = r.bad ? 0 : deg;
  view.rebuild(S.doc);
  applyHidden();
  for (const id of selIds()) view.setHighlight(id, true, 0x3a6fd8);
  updateGizmo();
  ghostLabels = [{ text: r.bad ? r.bad : `${deg}°${r.pushed ? ' · alzato da terra' : ''}`, pos: [r.pivot[0], r.pivot[1], r.pivot[2] + 10], cls: r.bad ? 'warn' : 'ghost' }];
  schedulePreview();
}
function endRotate() {
  const r = S.rot;
  S.rot = null;
  view.controls.enabled = true;
  ringGizMat.forEach((m) => { m.opacity = 0.6; });
  typedReset();
  ghostLabels = [];
  if (!r.undone) return;
  if (r.deg === 0) S.undo.pop();
  commit();
}
function startGizmo(g, sx, sy) {
  if (g.type === 'rot') { startRotate(g, sx, sy); return; }
  if (g.type === 'move') {
    const items = moveItems(selIds());
    S.move = { p0: g.point.clone(), axis: g.dir, items, orig: items.map(coordsOf), d: [0, 0, 0], undone: false, selectId: S.selected, keep: true };
  } else {
    const part = S.doc.parts.find((p) => p.id === S.selected);
    S.resize = { part, axis: g.axis, side: g.side, dir: g.dir, p0: g.point.clone(), s0: [...part.s], c0: [...part.c], undone: false };
  }
}
function updateResize(sx, sy) {
  const r = S.resize, p = r.part, a = r.axis;
  const n = clamp(S.typed.v ? +S.typed.v : r.s0[a] + Math.round(axisParam(sx, sy, r.p0, r.dir) / P), 1, 40);
  if (n === p.s[a]) return;
  const was = { s: [...p.s], c: [...p.c] };
  if (!r.undone) { pushUndo(); r.undone = true; }
  p.s[a] = n;
  p.c[a] = r.side < 0 ? r.c0[a] - (n - r.s0[a]) * P : r.c0[a];
  if (blocked(p, p.id)) { p.s = was.s; p.c = was.c; return; }
  view.rebuild(S.doc);
  view.setHighlight(p.id, true, 0x3a6fd8);
  updateGizmo();
  ghostLabels = [{ text: `${p.s[0]}×${p.s[1]}×${p.s[2]} fori · ${p.s.map((v) => v * P).join('×')} mm`, pos: [p.c[0] + (p.s[0] - 1) * P / 2, p.c[1] + (p.s[1] - 1) * P / 2, p.c[2] + (p.s[2] - 0.5) * P + 4], cls: 'ghost' }];
  schedulePreview();
}

// ------------------------------------------------------------------ tape measure
const measureG = new THREE.Group();
view.scene.add(measureG);
const measMat = new THREE.MeshBasicMaterial({ color: 0x111418, depthTest: false });
const measLine = new THREE.LineBasicMaterial({ color: 0x111418, depthTest: false });
function measurePoint(sx, sy) {
  const h = hoverTarget(sx, sy, { shafts: false });
  if (h && h.t !== 'guide') { const p = facePoint(h.n, h.x, h.z, h.layer, h.sgn, h.i === -1 || h.t === 'floor' ? P / 2 - BEAM_W / 2 : 0); return { p: [p.x, p.y, p.z], h }; }
  const s = view.pickSurface(sx, sy);
  return s.point ? { p: [s.point.x, s.point.y, s.point.z] } : null;
}
function distText(a, b) {
  const d = a.map((v, k) => b[k] - v), L = Math.hypot(...d);
  let t = `${fmt(L, 1)} mm`;
  const holes = L / P;
  if (L > 1 && Math.abs(holes - Math.round(holes)) < 0.02) t += ` · ${Math.round(holes)} ${Math.round(holes) === 1 ? 'foro' : 'fori'}`;
  const comp = [['↔', d[0]], ['⤢', d[1]], ['↕', d[2]]].filter(([, v]) => Math.abs(v) > 0.05);
  if (comp.length > 1) t += '   ' + comp.map(([s, v]) => `${s} ${fmt(Math.abs(v), 1)}`).join('  ');
  return t;
}
function drawMeasure(live = null) {
  measureG.clear();
  const m = S.measure;
  if (!m) return;
  const pts = [m.a, m.b || live].filter(Boolean);
  for (const p of pts) { const s = new THREE.Mesh(new THREE.SphereGeometry(1.3, 12, 10), measMat); s.position.set(...p); s.renderOrder = 15; measureG.add(s); }
  if (pts.length === 2) {
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))), measLine);
    l.renderOrder = 15;
    measureG.add(l);
    m.label = { text: distText(pts[0], pts[1]), pos: pts[0].map((v, k) => (v + pts[1][k]) / 2), cls: 'measure' };
  } else m.label = null;
}
function clickMeasure(sx, sy) {
  const q = measurePoint(sx, sy);
  if (!q) return;
  if (!S.measure || S.measure.b) S.measure = { a: q.p, b: null }; else S.measure.b = q.p;
  drawMeasure();
}

// ------------------------------------------------------------------ model facts: weight, centre of mass, bill of materials
const comG = new THREE.Group();
view.scene.add(comG);
function updateCom() {
  comG.clear();
  const sim = S.mode === 'run' ? S.sim : S.preview;
  if (!S.showCom || !sim) return;
  const m = sim.massProps();
  if (!m.mass) return;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(2.6, 16, 12), new THREE.MeshBasicMaterial({ color: 0xf2b51c, depthTest: false }));
  ball.position.set(...m.com);
  ball.renderOrder = 16;
  const drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...m.com), new THREE.Vector3(m.com[0], m.com[1], FLOOR.z)]), new THREE.LineDashedMaterial({ color: 0x111418, dashSize: 2, gapSize: 2, depthTest: false }));
  drop.computeLineDistances();
  drop.renderOrder = 16;
  comG.add(ball, drop);
  S.comLabel = { text: `baricentro · ${fmt(m.mass * 1000, 1)} g`, pos: m.com, cls: 'ghost' };
}
function renderModel() {
  const doc = S.doc;
  const rows = bom(doc, (S.mode === 'run' ? S.sim : S.preview)?.lengths || {});
  $('modelSec').hidden = !rows.length;
  if (!rows.length) return;
  const n = doc.parts.length;
  const mass = S.mass ? `${fmt(S.mass * 1000, S.mass < 0.1 ? 1 : 0)} g` : '—';
  $('massInfo').innerHTML = `<span>${n} ${n === 1 ? 'pezzo' : 'pezzi'}</span><span class="num">${mass}</span>`;
  const ul = $('bom');
  ul.innerHTML = '';
  for (const r of rows) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="bq">${r.count}×</span><span class="bl"></span><span class="bn"></span>`;
    li.querySelector('.bl').textContent = r.label;
    li.querySelector('.bn').textContent = r.note || '';
    li.title = 'Clicca per selezionarli tutti';
    li.onclick = () => { if (S.mode === 'edit') setTool('select'); selectMany(r.ids); };
    ul.appendChild(li);
  }
}
function exportStl() {
  const ids = new Set(selIds());
  let parts = S.doc.parts.filter((p) => !isServo(p) && !onePiece(p) && ids.has(p.id));
  if (!parts.length) parts = S.doc.parts.filter((p) => !isServo(p) && !onePiece(p));
  if (!parts.length) { toast('Non ci sono travi o blocchi da esportare.'); return; }
  const g = new THREE.Group();
  for (const p of parts) {
    const m = new THREE.Group();
    if (isBlock(p)) m.add(new THREE.Mesh(view.blockGeometry(p.s).userData.hit));
    else m.add(new THREE.Mesh(view.beamGeometry(p.holes)), new THREE.Mesh(view.guideGeometry(p.holes)));
    view.placePart(m, p);
    g.add(m);
  }
  g.updateMatrixWorld(true);
  const data = new STLExporter().parse(g, { binary: true });
  saveFile(slug(S.projectName) + '.stl', data, 'model/stl');
  toast(`${parts.length} ${parts.length === 1 ? 'pezzo esportato' : 'pezzi esportati'} in STL (millimetri).`);
}

// ------------------------------------------------------------------ string path as numbered nodes
// A selected string shows the points it runs through as numbered nodes, in order. Drag a node onto
// another hole, eyelet or pulley to move it; drag a "+" to make the string pass somewhere new;
// right click (or Canc) takes a point away. The same numbers appear while a string is being drawn.

function anchorLabel(a) {
  const part = a.part !== undefined ? S.doc.parts.find((p) => p.id === a.part) : null;
  if (a.t === 'winch') return 'Verricello';
  if (a.t === 'pulley') { const w = S.doc.pulleys.find((e) => e.id === a.id); return `Puleggia Ø ${w ? w.r * 2 : ''}`; }
  if (a.t === 'gap') return 'Tra due pulegge';
  if (a.t === 'guide') return `Anellino · ${part ? partLabel(part).toLowerCase() : ''}, foro ${a.i + 1}`;
  if (a.t === 'hole') return `Foro ${a.i + 1} · ${part ? partLabel(part).toLowerCase() : ''}`;
  if (a.t === 'pt') return part ? partLabel(part) : 'Pezzo';
  return 'Punto del terreno';
}
function pathProblem(list) {
  if (list.length < 2) return 'Servono due punti diversi.';
  if (passing(list[0]) || passing(list[list.length - 1])) return 'Il filo non può iniziare o finire su una puleggia.';
  if (list.some((a, i) => a.t === 'winch' && i > 0 && i < list.length - 1)) return 'Il verricello può stare solo a un capo del filo.';
  if (list.some((a, i) => i > 0 && sameAnchor(a, list[i - 1]))) return 'Due punti uguali di seguito.';
  return null;
}
function nodeString() {
  if (S.mode !== 'edit') return null;
  if (S.nodeDrag?.show) return S.nodeDrag.show;
  if (S.tool === 'string' && S.stringDraft) { const d = S.stringDraft, way = S.world && d.way; return { anchors: way ? way.list.slice(0, d.anchors.length) : d.anchors, path: way ? way.pts : null, draft: true, back: d.grow?.back }; }
  if (S.strand) return S.doc.strings.find((x) => x.id === S.strand.id) || null;
  if (S.tool === 'select' && S.selected !== null && !S.multi.length) return S.doc.strings.find((x) => x.id === S.selected) || null;
  return null;
}
// Nodes sit on the string as it is really drawn. A pulley the string is not touching right now
// (it only leans on it when the joint bends) gets a dashed leader from its number to its rim.
const nodeLeaders = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0x8a94a6, dashSize: 1.6, gapSize: 1.2, depthTest: false, transparent: true }));
nodeLeaders.renderOrder = 18; nodeLeaders.frustumCulled = false; nodeLeaders.raycast = () => {};
view.scene.add(nodeLeaders);
nodesReady = true;
function onPath(path, p, from = 0) {
  let best = null, run = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k], b = path[k + 1], v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2], L = Math.sqrt(L2);
    const t = L2 ? clamp(((p.x - a[0]) * v[0] + (p.y - a[1]) * v[1] + (p.z - a[2]) * v[2]) / L2, 0, 1) : 0;
    const q = { x: a[0] + v[0] * t, y: a[1] + v[1] * t, z: a[2] + v[2] * t }, d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    if (run + L * t >= from - 0.5 && (!best || d < best.d - 0.01)) best = { q, d, s: run + L * t };
    run += L;
  }
  return best;
}
// Where each point of a string is along its path, one after the other.
function alongPath(path, raw) {
  let s = 0;
  return raw.map((p) => { const o = p && path && path.length > 1 ? onPath(path, p, s) : null; if (o) s = o.s; return o; });
}
function pathAt(path, s) {
  for (let k = 0; k + 1 < path.length; k++) {
    const a = path[k], b = path[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (s <= L || k + 2 === path.length) { const t = L ? clamp(s / L, 0, 1) : 0; return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t }; }
    s -= L;
  }
  return null;
}
function updateNodes() {
  // a string that is being drawn on is not shown twice
  const hide = S.stringDraft?.grow ? S.stringDraft.replaceId : S.nodeDrag ? view.muted : null;
  if ((view.muted ?? null) !== (hide ?? null)) { view.muted = hide; drawStrings(); return; }
  nodeLabels = []; nodeList = [];
  const lead = [];
  const done = () => { nodeLeaders.geometry.dispose(); nodeLeaders.geometry = new THREE.BufferGeometry().setFromPoints(lead); nodeLeaders.computeLineDistances(); nodeLeaders.visible = lead.length > 0; };
  const s = nodeString();
  if (!s) { S.nodeSel = null; done(); return; }
  const raw = s.anchors.map((a) => anchorPos(S.doc, a));
  const path = s.path || (!s.draft && S.mode === 'edit' ? view.stringLines.get(s.id)?.userData.pts : null);
  const on = alongPath(path, raw), hand = S.strand && !S.nodeDrag ? S.strand : null;
  const pts = raw.map((p, i) => (on[i] ? on[i].q : p));
  pts.forEach((p, i) => {
    if (!p) return;
    nodeList.push({ i, plus: false, p });
    // inside a row of eyelets the string speaks for itself
    const row = (k) => k >= 0 && k < s.anchors.length && s.anchors[k].t === 'guide' && s.anchors[k].part === s.anchors[i].part && s.anchors[k].side === s.anchors[i].side;
    if (S.world && S.mode === 'edit' && !hand && !S.nodeDrag && s.anchors?.[i]?.t === 'guide' && row(i - 1) && row(i + 1)) return;
    nodeLabels.push({ text: String(s.back ? pts.length - i : i + 1), pos: [p.x, p.y, p.z], cls: 'node' + (i === (hand ? (hand.plus ? null : hand.i) : s.hot ?? S.nodeHot ?? S.nodeSel) ? ' sel' : '') });
    if (on[i] && on[i].d > 2) lead.push(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(raw[i].x, raw[i].y, raw[i].z));
  });
  done();
  if (hand?.plus) nodeLabels.push({ text: '+', pos: hand.at, cls: 'node plus' });
  if (s.draft || hand || isRod(s)) return;
  for (let i = 0; i + (s.loop ? 0 : 1) < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (!a || !b) continue;
    const p = i + 1 === pts.length ? on[i] && on[0] && path && pathAt(path, ringMid(path, on)) || a : (on[i] && on[i + 1] && pathAt(path, (on[i].s + on[i + 1].s) / 2)) || { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
    nodeList.push({ i, plus: true, p });
    nodeLabels.push({ text: '+', pos: [p.x, p.y, p.z], cls: 'node plus' });
  }
}
// Halfway between the last point of a belt and the first, the way it goes on round.
function ringMid(path, on) { let L = 0; for (let k = 1; k < path.length; k++) L += Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1], path[k][2] - path[k - 1][2]); return ((on[on.length - 1].s + on[0].s + L) / 2) % L; }
function pickNode(sx, sy) {
  let best = null;
  for (const n of nodeList) {
    const q = view.project(n.p), d = Math.hypot(q.x - sx, q.y - sy) + (n.plus ? 3 : 0);
    if (d < 13 && (!best || d < best.d)) best = { ...n, d };
  }
  return best;
}
function removeNode(i) {
  const s = nodeString();
  if (!s || s.draft) return;
  const list = s.anchors.filter((_, k) => k !== i), bad = !s.loop && pathProblem(list);
  if (s.loop && !beltFrom(list)) { pushUndo(); S.doc.strings = S.doc.strings.filter((x) => x !== s); S.nodeSel = S.strand = null; commit(); toast('Cinghia tolta. Z la rimette.'); return; }
  if (bad) { toast(bad); return; }
  pushUndo();
  s.anchors = list;
  S.nodeSel = null;
  commit();
}
// What happens to string s if the point being moved (d.i, or a new one after it) goes to target h:
// {list, text, way}. list is null if nothing can come of it.
function nodeTo(s, d, h, sx, sy) {
  if (s.loop) return beltTo(s, d, h);
  const n = s.anchors.length, at = d.plus ? d.i + 1 : d.i, end = !d.plus && (at === 0 || at === n - 1), name = (k) => k + 1;
  const as = (list, more) => ({ list, way: wayOf(list, s.kind, s.touch), at, ...more });
  const without = d.plus ? s.anchors : s.anchors.filter((_, k) => k !== at);
  let a = targetToAnchor(h, s.kind);
  if (a && !anchorPos(S.doc, a)) a = null;
  if (a?.t === 'world' && !end) a = null; // on the grass only an end can be tied
  if (!a) {
    if (d.plus) return as(s.anchors, { text: 'Resta com\'era', idle: true });
    if (!end) return as(without, { text: 'Non passa più di qui', gone: true });
    const far = s.anchors.slice(); far[at] = loosePoint(sx, sy);
    return { list: null, way: wayOf(at ? far : far.reverse(), s.kind, s.touch), at, loose: true, text: 'Legalo a un pezzo o al prato' };
  }
  const list = d.plus ? [...s.anchors.slice(0, at), a, ...s.anchors.slice(at)] : s.anchors.map((x, k) => (k === at ? a : x));
  if (end && passing(a) && S.world) return { list: null, way: wayOf(fitSides(at ? list : list.reverse()), s.kind, s.touch), at, wrap: true, text: a.t === 'gap' ? 'Passa tra le due pulegge e prosegue' : 'Gira attorno alla puleggia e prosegue', gap: a.t === 'gap' };
  const twin = [at - 1, at + 1].find((k) => list[k] && sameAnchor(a, list[k]));
  if (twin !== undefined) { // onto its neighbour: the two become one
    const bad = pathProblem(without);
    return bad ? { list: null, way: wayOf(s.anchors, s.kind, s.touch), at, text: bad } : as(without, { text: d.plus ? 'Passa già di qui' : `Si unisce al punto ${name(d.plus || twin < at ? twin : twin - 1)}`, idle: d.plus, gone: !d.plus });
  }
  const bad = pathProblem(list);
  if (bad) return { list: null, way: wayOf(s.anchors, s.kind, s.touch), at, text: bad };
  let fit = fitSides(list, a.t === 'gap' ? [at - 1, at, at + 1] : [at]);
  if (fit[at].t === 'pulley' && d.flip) fit[at] = { ...fit[at], sx: -fit[at].sx, sz: -fit[at].sz, keep: true };
  let way = wayOf(fit, s.kind, s.touch);
  // the pulleys beside it: one it no longer leans on is taken from the other side
  if (way.on) { const near = [at - 1, at + 1].filter((k) => fit[k]?.t === 'pulley' && !way.on.has(fit[k].id)); if (near.length) { fit = fitSides(fit, near); way = wayOf(fit, s.kind, s.touch); } }
  const off = fit[at].t === 'pulley' && way.on && !way.on.has(fit[at].id), odd = !off && throughSolid(way);
  return { list: fit, way, at, text: `${name(at)} · ${anchorLabel(a)}${off ? ': da questa parte non la tocca' : odd ? ', attraverso un pezzo' : ''}`, off: off || odd };
}
// The same for a belt: it can only be led onto other pulleys, or off one of them.
function beltTo(s, d, h) {
  const n = s.anchors.length, at = d.plus ? d.i + 1 : d.i, a = targetToAnchor(h, s.kind), as = (list, more) => ({ list, way: wayOf(list, s.kind, true, true), at, ...more });
  const less = d.plus ? null : beltFrom(s.anchors.filter((_, k) => k !== at)), stay = (text) => as(s.anchors, { text, idle: true });
  if (!onRing(a)) return less ? as(less, { text: 'Non passa più di qui', gone: true }) : stay('Resta com\'era');
  if (!d.plus && a.id === s.anchors[at].id) { const l = s.anchors.map((x, k) => (k === at && d.flip ? { ...x, flip: !x.flip } : x)); return d.flip ? as(l, { text: 'Dall\'altra parte' }) : stay('Resta com\'era'); }
  const list = d.plus ? [...s.anchors.slice(0, at), a, ...s.anchors.slice(at)] : s.anchors.map((x, k) => (k === at ? a : x)), m = list.length;
  if (list[(at + 1) % m].id === a.id || list[(at + m - 1) % m].id === a.id) return less ? as(less, { text: 'Non passa più di qui', gone: true }) : stay('Passa già di qui');
  if (d.flip) list[at] = { ...a, flip: true };
  if (!beltOf(S.doc, { anchors: list })) return { list: null, way: wayOf(s.anchors, s.kind, true, true), at, text: 'Questa puleggia è girata in un altro verso' };
  return as(list, { text: `${at + 1} · ${anchorLabel(a)}` });
}
function updateNodeDrag(sx, sy) {
  const d = S.nodeDrag, s = S.doc.strings.find((x) => x.id === d.sid);
  if (!s) return;
  if (!d.hand && Math.hypot(sx - d.x, sy - d.y) > 5) d.moved = true;
  if (!d.moved) return;
  clearGhost();
  const h = hoverTarget(sx, sy, reachOf(s.kind)), r = nodeTo(s, d, h, sx, sy), a = targetToAnchor(h, s.kind), p = a && anchorPos(S.doc, a);
  Object.assign(d, { cand: r.idle ? null : r.list, text: r.text, bad: !r.list && !r.loose && !r.wrap, warn: r.gone || r.off || r.loose, now: r, pulley: r.list?.[r.at]?.t === 'pulley' && !r.gone && !r.idle });
  if (view.muted !== s.id) { view.muted = s.id; drawStrings(); }
  const pts = r.way.pts;
  if (isRod(s)) showRod(s.kind, r.way, !!r.loose); else view.showRoute(pts, stringColor(S.doc, s), !!r.loose);
  if (p && !(h.t === 'floor' && r.gone)) ringTarget(h, p);
  d.show = { anchors: r.loose || r.wrap ? s.anchors.filter((_, k) => k !== r.at) : r.list || s.anchors, path: pts, draft: true, hot: r.loose || r.gone || r.idle || r.wrap ? null : r.at };
  updateNodes();
  const q = p || anchorPos(S.doc, loosePoint(sx, sy));
  if (!d.hand) ghostLabels.push({ text: r.text, pos: [q.x, q.y, q.z + 5], cls: d.bad ? 'warn' : 'ghost' });
}
// Let the point go. With keep false everything stays as it was. True if the string changed.
function endNode(keep = true) {
  const d = S.nodeDrag, s = d && S.doc.strings.find((x) => x.id === d.sid);
  if (!d) return false;
  S.nodeDrag = null; view.muted = null;
  clearGhost();
  const done = !!(keep && s && d.moved && d.cand);
  if (done) { pushUndo(); s.anchors = d.cand; S.nodeSel = d.hand || d.now.gone ? null : d.now.at; commit(); }
  drawStrings(); updateNodes();
  return done;
}
function endNodeDrag() {
  const d = S.nodeDrag;
  if (endNode() || d.moved) return;
  if (d.plus) toast('Trascina il + su un foro, un anellino o una puleggia: il filo passerà da lì.');
  else S.nodeSel = S.nodeSel === d.i ? null : d.i;
  updateNodes();
  renderInspector();
}
// Moving pieces about can leave a pulley on the wrong side of its string. `leaning` says which strings
// lean on which pulleys now; `refit` puts back round them those that no longer do.
const leaning = () => new Map(S.doc.strings.filter((s) => !s.loop && s.anchors.some((a) => a.t === 'pulley')).map((s) => [s.id, wayOf(s.anchors, s.kind, s.touch).on]));
function refit(was) {
  let any = false;
  for (const s of S.doc.strings) {
    const on = was?.get(s.id), now = on?.size && wayOf(s.anchors, s.kind, s.touch).on;
    if (!now) continue;
    const off = s.anchors.map((a, i) => (a.t === 'pulley' && on.has(a.id) && !now.has(a.id) ? i : -1)).filter((i) => i >= 0), list = off.length ? fitSides(s.anchors, off) : null;
    if (list && off.some((i) => wayOf(list, s.kind, s.touch).on?.has(list[i].id))) { s.anchors = list; any = true; }
  }
  if (any) commit();
}
// ---- the same, in the world: the crosshair on a string means the nearest of its points, or a new one there.
function aimStrand(id, point) {
  const s = id != null && point && S.doc.strings.find((x) => x.id === id), path = s && view.stringLines.get(id)?.userData.pts, was = S.strand;
  S.strand = null;
  if (path?.length > 1) {
    const on = alongPath(path, s.anchors.map((a) => anchorPos(S.doc, a))), me = onPath(path, point), end = path.length;
    let i = 0, best = Infinity;
    on.forEach((o, k) => { if (o && Math.abs(o.s - me.s) < best) { best = Math.abs(o.s - me.s); i = k; } });
    let k = on.findIndex((o, j) => o && on[j + 1] && me.s >= o.s && me.s <= on[j + 1].s), long = k < 0 ? 0 : on[k + 1].s - on[k].s;
    if (s.loop && k < 0) { k = on.length - 1; long = 40; } // between the last and the first
    const plus = k >= 0 && end > 1 && !isRod(s) && best > Math.min(8, long * 0.35), a = s.anchors[i];
    S.strand = { id, plus, i: plus ? k : i, at: [me.q.x, me.q.y, me.q.z], loop: !!s.loop, end: !plus && !s.loop && (i === 0 || i === s.anchors.length - 1), winch: !plus && !s.loop && a.t === 'winch', rod: isRod(s), pulley: !plus && a.t === 'pulley', off: !plus && !s.loop && a.t === 'pulley' && wayOf(s.anchors, s.kind, s.touch).on?.has(a.id) === false };
  }
  if (was || S.strand) updateNodes();
}
function takeNode() { const t = S.strand; if (!t) return false; S.nodeDrag = { sid: t.id, i: t.i, plus: t.plus, end: t.end, rod: t.rod, hand: true, moved: false, cand: null, text: t.loop ? 'Guarda un\'altra puleggia e clicca' : 'Guarda dove deve passare e clicca' }; S.strand = null; S.nodeDrag.show = { anchors: S.doc.strings.find((x) => x.id === t.id).anchors, path: view.stringLines.get(t.id).userData.pts, draft: true, hot: t.plus ? null : t.i }; updateNodes(); return true; }
// The other way round a pulley: the point in your hand, the one you look at, or the last one drawn.
function flipSide(list, i) { const a = list[i]; list[i] = { ...a, sx: -a.sx, sz: -a.sz, keep: true }; }
function flipNode() {
  if (S.nodeDrag) { if (!S.nodeDrag.pulley) return false; S.nodeDrag.flip = !S.nodeDrag.flip; return true; }
  if (S.stringDraft) { const l = S.stringDraft.anchors, i = l.findLastIndex((a) => a.t === 'pulley'); if (i < 0) return false; if (S.stringDraft.way) l[i] = S.stringDraft.way.list[i]; flipSide(l, i); return true; }
  const s = S.strand?.pulley && S.doc.strings.find((x) => x.id === S.strand.id);
  if (!s) return false;
  pushUndo(); s.anchors = s.anchors.slice();
  if (s.loop) { const a = s.anchors[S.strand.i]; s.anchors[S.strand.i] = { ...a, flip: !a.flip }; } else flipSide(s.anchors, S.strand.i);
  commit();
  return true;
}
// What a click of the string tool will do, said next to the cursor.
function stringClickText(a) {
  const list = S.stringDraft?.anchors || [];
  if (isRod(S.stringDraft?.kind || S.stringKind)) return !list.length ? 'Un capo qui' : sameAnchor(a, list[0]) ? 'Ora guarda dove arriva' : 'L\'altro capo qui';
  if (!list.length) return a.t === 'winch' ? 'Parte dal verricello: filo motorizzato' : a.t === 'gap' ? '1 · comincia tra le due pulegge' : a.t === 'pulley' ? '1 · comincia dalla puleggia' : '1 · lega qui l\'inizio';
  if (!passing(a) && list.every(passing)) return 'Lega qui un capo';
  if (closes(a)) return beltFrom(list) ? 'Chiudi la cinghia' : 'Una di queste pulegge è girata in un altro verso';
  const n = list.length + 1, last = list[list.length - 1];
  if (S.stringDraft.grow?.once && !passing(a)) return 'Legalo qui';
  if (a.t === 'gap') return sameAnchor(a, last) ? 'Ora guarda dove prosegue' : `${n} · passa tra le due pulegge`;
  if (sameAnchor(a, last)) return a.t === 'pulley' ? (S.world ? 'Ora guarda dove prosegue' : 'Cambia il lato della puleggia') : S.world && n < 3 ? 'Ora guarda dove arriva' : 'Clic: il filo finisce qui';
  if (a.t === 'winch') return `${n} · finisce sul verricello`;
  if (a.t === 'pulley') return `${n} · gira attorno alla puleggia${S.world ? '' : ' da questo lato'}`;
  if (a.t === 'guide') return `${n} · passa nell'anellino`;
  if (a.t === 'world') return `${n} · legato al prato`;
  return `${n} · passa da qui${S.world ? '' : ' (doppio clic: finisce qui)'}`;
}

// ------------------------------------------------------------------ panel tabs
const TABS = ['props', 'controls', 'tree', 'lib', 'model'];
function setTab(t) {
  S.tab = t;
  document.querySelectorAll('#tabs button').forEach((b) => { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  document.querySelectorAll('#panel .tabpane').forEach((d) => (d.hidden = d.dataset.pane !== t));
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

// ------------------------------------------------------------------ library of ready-made groups
// Whole sub-assemblies dropped next to what is already there, ready to be moved, joined, mirrored.
const PREFABS = [
  { name: 'Servo con leva', sub: 'Base, un MG996R e una trave sul suo albero', make: () => tourDoc(4) },
  { name: 'Braccio a due servo', sub: 'Torretta che gira e braccio che si alza', make: armDemo },
  { name: 'Dito con elastici', sub: 'Tre falangi su un sostegno: un verricello chiude, gli elastici riaprono', make: fingerDemo },
  { name: 'Dito a cinghia', sub: 'Tre falangi accoppiate, un filo chiude e uno riapre', make: fingerBeltDemo },
];
function insertPrefab(pf) {
  if (S.mode === 'run') stopSim();
  const sub = migrate(JSON.parse(JSON.stringify(pf.make())));
  const cur = docBounds(S.doc), sb = docBounds(sub);
  // to the right of the model if there is room on the ground, else to the left
  let dx = 0, fits = true;
  if (cur && sb) {
    const right = Math.ceil((cur.max[0] - sb.min[0] + P) / P) * P, left = Math.floor((cur.min[0] - sb.max[0] - P) / P) * P;
    const ok = (d) => sb.min[0] + d >= FLOOR.x0 - P && sb.max[0] + d <= FLOOR.x1 + P;
    fits = ok(right) || ok(left);
    dx = ok(right) ? right : ok(left) ? left : 0;
  }
  pushUndo();
  const made = merge(S.doc, sub, [dx, 0, 0]).filter((o) => o.lo === undefined).map((o) => o.id);
  commit();
  setTool('select');
  selectMany(made);
  setTab('lib');
  view.isoView();
  toast(S.world ? `${pf.name} inserito accanto al modello.` : !fits ? `${pf.name} inserito sopra al modello, di fianco non c'era posto: trascinalo via.` : `${pf.name} inserito e selezionato: trascinalo dove serve.`);
}
function renderLib() {
  const el = $('lib');
  if (el.childElementCount) { el.querySelectorAll('button').forEach((b) => (b.disabled = false)); return; }
  for (const pf of PREFABS) {
    const d = document.createElement('div');
    d.className = 'libitem';
    d.innerHTML = '<div><b></b><span></span></div><button>Inserisci</button>';
    d.querySelector('b').textContent = pf.name;
    d.querySelector('span').textContent = pf.sub;
    d.querySelector('button').onclick = () => insertPrefab(pf);
    el.appendChild(d);
  }
}

// ------------------------------------------------------------------ object tree
// What hangs from what, starting from the fixed base. Redrawn whenever the model or the selection changes.
function renderTree() {
  const el = $('tree');
  if (!el || S.world) return; // not on show there
  const t = sceneTree(S.doc), sel = new Set(selIds());
  $('treeSec').hidden = !S.doc.parts.length && !S.doc.strings.length;
  el.innerHTML = '';
  const row = (n, depth) => {
    const d = document.createElement('div');
    d.className = 'trow' + (sel.has(n.id) ? ' sel' : '');
    d.style.paddingLeft = `${6 + depth * 14}px`;
    d.innerHTML = `<span class="dot ${n.kind}" style="${n.color ? `background:${n.color}` : ''}"></span><span class="tl"></span><span class="tv"></span>`;
    d.querySelector('.tl').textContent = n.label;
    d.querySelector('.tv').textContent = n.via || '';
    d.onmouseenter = () => { if (!selIds().includes(n.id)) view.setHighlight(n.id, true, 0x888888); };
    d.onmouseleave = () => { if (!selIds().includes(n.id)) view.setHighlight(n.id, false); };
    d.onclick = (e) => { if (S.mode === 'edit' && S.tool !== 'select') setTool('select'); select(n.id, e.shiftKey); };
    el.appendChild(d);
    for (const c of n.children || []) row(c, depth + 1);
  };
  const head = (text, cls, count) => { const h = document.createElement('div'); h.className = 'thead2 ' + (cls || ''); h.innerHTML = `<span></span><small>${count}</small>`; h.firstChild.textContent = text; el.appendChild(h); };
  const size = (list) => list.reduce((a, n) => a + 1 + size(n.children || []), 0);
  head('Fissati al terreno', '', size(t.fixed));
  if (!t.fixed.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = 'Niente è ancora fissato al terreno.'; el.appendChild(p); }
  t.fixed.forEach((n) => row(n, 1));
  if (t.loose.length) { head('Non fissati: cadranno', 'warn', size(t.loose)); t.loose.forEach((n) => row(n, 1)); }
  if (t.strings.length) {
    head('Fili', '', t.strings.length);
    for (const st of t.strings) row({ id: st.id, kind: 'string', label: stringName(S.doc.strings.find((x) => x.id === st.id)), via: st.via }, 1);
  }
}

// ------------------------------------------------------------------ guided tutorial
// Started on request. Each step asks for one thing, notices when it is done and moves on;
// "Fallo tu" does the step for you, so nobody gets stuck.
const TOUR_COLOR = '#2b2f36';
function tourDoc(stage) {
  const d = emptyDoc();
  const add = (p) => d.parts.push({ id: d.nextId++, ...p });
  add({ type: 'block', c: stage >= 2 ? [-24, -56, 8] : [-8, -56, 8], s: stage >= 2 ? [7, 5, 1] : [5, 5, 1], color: TOUR_COLOR });
  if (stage >= 3) add({ type: 'servo', model: 'MG996R', n: 'z', x: 8, z: -40, layer: 7, angle: 180 });
  if (stage >= 4) add({ type: 'beam', n: 'z', x: 8, z: -40, layer: 7, angle: 0, holes: 7, color: '#d8342c' });
  return d;
}
function tourSet(stage) {
  stopSim();
  pushUndo();
  S.doc = migrate(tourDoc(stage));
  S.selected = null; S.multi = [];
  cancelDrafts();
  commit();
}
const servoParts = () => S.doc.parts.filter(isServo);
const TOUR = [
  { t: 'Guardati intorno',
    h: 'Tieni premuto il <b>tasto destro</b> e muovi il mouse per girare la vista, la <b>rotella</b> avvicina, il <b>tasto centrale</b> sposta. Il cubo in alto a destra e i due pulsanti sotto riportano la vista dritta.<br>Costruiremo un piccolo braccio che gira. Premi <b>Avanti</b>.' },
  { t: '1. Posa un blocco',
    h: 'Con l\'attrezzo <b>Blocco</b> (tasto <kbd>C</kbd>) <b>clicca sul terreno</b> e, senza lasciare, <b>trascina</b> per farne una piastra. I blocchi si incollano da soli a ciò che toccano.',
    enter: () => setTool('block'), done: () => S.doc.parts.some(isBlock), auto: () => tourSet(1) },
  { t: '2. Dagli la misura giusta',
    h: 'Passa alla <b>Mano</b> (<kbd>V</kbd>) e clicca il blocco. Tira una delle <b>piastrine bianche</b> sulle facce per allargarlo, oppure mentre tiri <b>scrivi un numero</b> e premi Invio. Le <b>frecce colorate</b> invece lo spostano.',
    enter: () => { setTool('select'); S.tourRef = JSON.stringify(S.doc.parts.filter(isBlock).map((b) => b.s)); },
    done: () => JSON.stringify(S.doc.parts.filter(isBlock).map((b) => b.s)) !== S.tourRef, auto: () => tourSet(2) },
  { t: '3. Monta un servo',
    h: 'Prendi il <b>Servo</b> (<kbd>M</kbd>), scegli il modello in alto e <b>clicca un foro sopra il blocco</b>. L\'albero esce dalla faccia che clicchi, <kbd>R</kbd> gira il corpo.',
    enter: () => setTool('servo'), done: () => servoParts().length > 0, auto: () => tourSet(3) },
  { t: '4. Metti una trave sull\'albero',
    h: 'Con la <b>Trave</b> (<kbd>B</kbd>) <b>clicca l\'albero del servo</b>, poi scrivi <kbd>7</kbd> e premi <kbd>Invio</kbd>: nasce una trave da 7 fori. Tutto ciò che sta sull\'albero gira con il servo. <kbd>Esc</kbd> per smettere di disegnare.',
    enter: () => setTool('beam'), done: () => servoParts().some((sv) => shaftMembers(S.doc, sv).length > 0), auto: () => tourSet(4) },
  { t: '5. Simula',
    h: 'Premi <b>Simula</b> (o <kbd>Spazio</kbd>) e muovi lo <b>slider del servo</b> a destra. Puoi anche afferrare i pezzi col mouse. Nel pannello leggi la coppia che il servo sta facendo.',
    enter: () => setTab('controls'),
    done: () => S.mode === 'run' && Object.values(S.controls.servo).some((v) => Math.abs(v) > 5),
    auto: () => { if (!servoParts().length) tourSet(4); if (S.mode !== 'run') startSim(); const sv = servoParts()[0]; if (sv && S.mode === 'run') { S.controls.servo[sv.id] = 60; S.sim.setControls(S.controls); renderControls(); } } },
  { t: '6. Copia tutto in un colpo',
    h: 'Premi <b>■</b> per tornare a costruire. Poi <kbd>Ctrl</kbd>+<kbd>A</kbd> seleziona tutto e nella scheda <b>Pezzo</b> a destra premi <b>Specchia</b>: ottieni il braccio gemello. <b>Ripeti</b> ne fa una fila, <b>Shift+clic</b> sceglie solo alcuni pezzi.',
    enter: () => { S.tourRef = servoParts().length; },
    done: () => S.mode === 'edit' && servoParts().length > S.tourRef,
    auto: () => { stopSim(); if (!servoParts().length) tourSet(4); setTool('select'); selectMany(S.doc.parts.map((p) => p.id)); mirrorSelection(); } },
  { t: '7. Falli muovere da soli',
    enter: () => setTab('controls'),
    h: 'Nella scheda <b>Comandi</b>, riquadro <b>Sequenza di pose</b>: metti gli slider in una posizione e premi <b>Salva posa</b>, cambiali e salvane un\'altra. Con due pose compare <b>Riproduci in sequenza</b> e il robot le ripete.',
    done: () => (S.doc.poses || []).length >= 2,
    auto: () => {
      const ids = servoParts().map((p) => p.id);
      S.doc.poses = [-60, 60].map((a) => ({ winch: {}, servo: Object.fromEntries(ids.map((id, k) => [id, k % 2 ? -a : a])) }));
      markDirty(); renderSeq();
      if (S.mode !== 'run') startSim();
      if (S.mode === 'run') { S.paused = false; S.seq = { i: 0, t: 0, paused: false }; syncRunUI(); renderSeq(); }
    } },
  { t: 'Fatto! Cos\'altro c\'è',
    h: `<ul>
      <li><b>Unisci</b> <kbd>J</kbd>: foro di una trave, poi foro di destinazione, e la trave ci va da sola.</li>
      <li><b>Perno</b> <kbd>P</kbd>: unisce due pezzi su un foro. Un altro clic lo blocca o lo motorizza.</li>
      <li><b>Puleggia</b> <kbd>U</kbd>, <b>Verricello</b> <kbd>W</kbd> e <b>Filo</b> <kbd>F</kbd>: per dita e tendini. Guarda <i>Esempi, Dito con elastici</i>.</li>
      <li>Un <b>filo</b> selezionato mostra il percorso a <b>numeri</b>: trascinali per spostare un punto, trascina un <b>+</b> per aggiungerne uno, clic destro lo toglie.</li>
      <li>Schede a destra: <b>Albero</b> mostra cosa è attaccato a cosa, <b>Libreria</b> inserisce gruppi già pronti, <b>Distinta</b> conta i pezzi.</li>
      <li><b>Metro</b> <kbd>T</kbd> misura, <b>Baricentro</b> mostra dove pesa, <kbd>H</kbd> nasconde un pezzo.</li>
      <li><b>STL</b> e JSON nel menu File. Su un blocco puoi scrivere un <b>peso di prova</b>, e i servo mostrano il <b>picco di coppia</b>.</li>
      <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> annulla sempre. I progetti si salvano da soli.</li>
    </ul>Puoi riaprire questo tutorial quando vuoi dal pulsante <b>Tutorial</b> in alto.` },
];
function tourStart() {
  $('welcome').hidden = true;
  $('exMenu').hidden = true; $('fileMenu').hidden = true;
  newProject(emptyDoc(), 'Tutorial');
  view.isoView();
  tourGo(0);
}
function tourGo(i) {
  if (i < 0) return;
  if (i >= TOUR.length) { tourEnd(); return; }
  const st = TOUR[i];
  S.tour = { i, doneAt: 0, was: false };
  st.enter?.();
  S.tour.was = !!st.done?.();
  $('tour').hidden = false;
  $('tourN').textContent = `${i + 1} di ${TOUR.length}`;
  $('tourT').textContent = st.t;
  $('tourB').innerHTML = st.h;
  $('tourOk').hidden = !S.tour.was;
  $('tourBack').disabled = i === 0;
  $('tourAuto').hidden = !st.auto;
  $('tourNext').textContent = i === TOUR.length - 1 ? 'Fine' : 'Avanti';
  $('tourNext').classList.toggle('primary', !st.done || S.tour.was);
}
function tourEnd() { S.tour = null; $('tour').hidden = true; }
// Watches for the step being done, then moves on by itself.
function tourTick(now) {
  const q = S.tour, st = TOUR[q.i];
  if (!st.done || q.was) return;
  if (!q.doneAt) { if (st.done()) { q.doneAt = now; $('tourOk').hidden = false; $('tourNext').classList.add('primary'); } }
  else if (now - q.doneAt > 1400 && !S.move && !S.resize && !S.blockDraft) tourGo(q.i + 1);
}
$('btnTour').onclick = tourStart;
$('wTour').onclick = tourStart;
$('tourClose').onclick = tourEnd;
$('tourBack').onclick = () => tourGo(S.tour.i - 1);
$('tourNext').onclick = () => tourGo(S.tour.i + 1);
$('tourAuto').onclick = () => { const q = S.tour; TOUR[q.i].auto(); };

// ------------------------------------------------------------------ pose sequence
// Save the slider positions as poses; with two or more the robot plays them in a loop.
const clonePose = (c) => ({ winch: { ...c.winch }, servo: { ...c.servo }, piston: { ...c.piston }, magnet: { ...c.magnet } });
function hasMotors() { return servoList().length > 0 || S.doc.winches.length > 0; }
function renderSeq() {
  const sec = $('seqSec'), el = $('seq');
  sec.hidden = !hasMotors();
  if (sec.hidden) return;
  const poses = (S.doc.poses ||= []);
  el.innerHTML = '';
  const row = document.createElement('div');
  row.className = 'seg';
  poses.forEach((p, i) => {
    const b = document.createElement('button');
    b.className = 'pose' + (S.seq && S.seq.i === i ? ' on' : '');
    b.innerHTML = `${i + 1}<span class="x" title="Togli questa posa">×</span>`;
    b.title = 'Vai a questa posa';
    b.onclick = (e) => {
      if (e.target.classList.contains('x')) { poses.splice(i, 1); stopSeq(); markDirty(); renderSeq(); return; }
      stopSeq();
      S.controls = clonePose(p);
      if (S.mode !== 'run') startSim();
      S.sim?.setControls(S.controls); renderControls(); markDirty();
    };
    row.appendChild(b);
  });
  const add = document.createElement('button');
  add.textContent = '＋ Salva posa';
  add.title = 'Ricorda la posizione attuale degli slider';
  add.onclick = () => { poses.push(clonePose(S.controls)); markDirty(); renderSeq(); };
  row.appendChild(add);
  el.appendChild(row);
  if (poses.length >= 2) {
    const bar = document.createElement('div');
    bar.className = 'seqbar';
    const play = document.createElement('button');
    play.className = 'primary';
    const going = S.seq && !S.seq.paused;
    play.textContent = going ? '❚❚ Pausa' : S.seq ? '▶ Riprendi' : '▶ Riproduci';
    play.title = going ? 'Ferma la sequenza dove si trova' : 'Ripete le pose una dopo l\'altra';
    play.onclick = () => {
      if (S.seq) S.seq.paused = !S.seq.paused;
      else { if (S.mode !== 'run') startSim(); if (S.mode === 'run') { S.paused = false; S.seq = { i: 0, t: 0, paused: false }; syncRunUI(); } }
      renderSeq();
    };
    const stop = document.createElement('button');
    stop.textContent = '■ Stop';
    stop.title = 'Ferma la sequenza e torna alla prima posa';
    stop.disabled = !S.seq;
    stop.onclick = () => { S.seq = null; S.controls = clonePose(poses[0]); S.sim?.setControls(S.controls); renderControls(); renderSeq(); };
    bar.append(play, stop);
    el.appendChild(bar);
  } else {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Muovi gli slider: il robot si mette in posizione. Quando ti piace premi Salva posa. Con due o più pose le ripete una dopo l\'altra.';
    el.appendChild(p);
  }
}
function stopSeq() { if (S.seq) { S.seq = null; renderSeq(); } }
function stepSeq(dt) {
  const poses = S.doc.poses || [], q = S.seq;
  if (!q || poses.length < 2) { S.seq = null; return; }
  if (q.paused) return;
  const MOVE = 1.0, HOLD = 0.5;
  q.t += dt;
  const a = poses[q.i % poses.length], b = poses[(q.i + 1) % poses.length];
  const u = Math.min(1, q.t / MOVE), e = u * u * (3 - 2 * u);
  for (const k of ['winch', 'servo', 'piston']) for (const id of new Set([...Object.keys(a[k] || {}), ...Object.keys(b[k] || {})])) (S.controls[k] ||= {})[id] = (a[k]?.[id] ?? 0) + ((b[k]?.[id] ?? 0) - (a[k]?.[id] ?? 0)) * e;
  if (u >= 1) S.controls.magnet = { ...b.magnet }; // switched once the movement is over
  S.sim.setControls(S.controls);
  if (q.t > MOVE + HOLD) { q.i = (q.i + 1) % poses.length; q.t = 0; renderSeq(); }
}
// keep the sliders in step while a sequence drives them
function syncSliders() {
  for (const box of $('controls').querySelectorAll('.ctl')) {
    const r = box.querySelector('input[type=range]');
    const w = box.dataset.winch, q = box.dataset.piston, v = w ? S.controls.winch[w] ?? 0 : q ? S.controls.piston?.[q] ?? 0 : S.controls.servo[box.dataset.pin] ?? 0;
    r.value = v;
    box.querySelector('[data-v]').textContent = q ? `${v > 0 ? '+' : ''}${fmt(v, 0)} mm` : w ? `gira ${fmt(v, 0)} mm` : `${fmt(v, 0)}°`;
  }
}

// Number fields of the panel: Enter confirms and gives the keyboard back to the scene, Tab confirms
// and goes to the next field, the mouse wheel steps the value.
$('panel').addEventListener('keydown', (e) => {
  const t = e.target;
  if (!t.matches('input[type=number]') || (e.key !== 'Enter' && e.key !== 'Tab')) return;
  e.preventDefault();
  const sel = 'input[type=number]:not(:disabled)';
  const i = [...$('inspector').querySelectorAll(sel)].indexOf(t);
  t.blur(); // fires change, which may redraw the inspector
  if (e.key === 'Tab' && i >= 0) {
    const list = [...$('inspector').querySelectorAll(sel)];
    const n = list[(i + (e.shiftKey ? list.length - 1 : 1)) % list.length];
    if (n) { n.focus(); n.select(); }
  }
});
$('panel').addEventListener('wheel', (e) => {
  const t = e.target;
  if (!t.matches('input[type=number]') || t.disabled || S.mode !== 'edit') return;
  e.preventDefault();
  if (e.deltaY < 0) t.stepUp(); else t.stepDown();
  t.dispatchEvent(new Event('change', { bubbles: true }));
}, { passive: false });

// ------------------------------------------------------------------ side panel
function renderPanel() {
  renderControls(); renderSeq(); renderLegend(); renderInspector();
  if (!S.world) { renderLib(); renderTree(); renderWarnings(); renderModel(); } // not on show in the world
}

function stringName(s) {
  if (s.name) return s.name;
  if (s.loop) return `Cinghia ${S.doc.strings.filter((x) => x.loop).indexOf(s) + 1}`;
  const same = S.doc.strings.filter((x) => x.kind === s.kind && !x.loop);
  return `${STRING_LABEL[s.kind]} ${same.indexOf(s) + 1}`;
}

// One row per string: its colour in the schematic view, name, what drives it and, while simulating, its tension.
function renderLegend() {
  const ul = $('legend');
  $('legendSec').hidden = !S.doc.strings.length;
  ul.innerHTML = '';
  for (const s of S.doc.strings) {
    const li = document.createElement('li');
    li.dataset.sid = s.id;
    li.className = S.selected === s.id ? 'sel' : '';
    const onW = s.anchors[0]?.t === 'winch' || s.anchors[s.anchors.length - 1]?.t === 'winch';
    const what = s.loop ? 'chiusa ad anello' : s.kind !== 'string' ? STRING_LABEL[s.kind].toLowerCase() : onW ? (s.wind === -1 ? 'si svolge dal verricello' : 'si avvolge sul verricello') : s.stiffness ? 'cavo' : 'filo fisso';
    li.innerHTML = `<span class="sw${s.kind === 'elastic' ? ' el' : ''}" style="background:${stringColor(S.doc, s)}"></span><span class="ln"></span><span class="lt" data-t></span>`;
    li.querySelector('.ln').innerHTML = `${escapeHtml(stringName(s))} <small>${what}</small>`;
    li.onmouseenter = () => { view.hoverString = s.id; drawStrings(); };
    li.onmouseleave = () => { view.hoverString = null; drawStrings(); };
    li.onclick = () => { if (S.tool !== 'select' && S.mode === 'edit') setTool('select'); select(s.id); renderLegend(); };
    ul.appendChild(li);
  }
}

// Strings tied to a winch: [{s, wind}] where wind is +1 (winds on, pulls) or -1 (unwinds, pays out).
function winchStrings(w) {
  const out = [];
  for (const s of S.doc.strings) {
    const first = s.anchors[0], last = s.anchors[s.anchors.length - 1];
    if ((first?.t === 'winch' && first.id === w.id) || (last?.t === 'winch' && last.id === w.id)) out.push({ s, wind: s.wind === -1 ? -1 : 1 });
  }
  return out;
}

// Everything with a motor on a joint: pins of type servo and servo parts.
function servoList() {
  return [...S.doc.pins.filter((p) => p.type === 'servo'), ...S.doc.parts.filter(isServo)];
}
const kgcm = (nm) => nm / 0.0980665;
// How far a winch can reel in (mm): half a turn of the drum each way for a servo with a spool.
function winchTravel(w) {
  const sp = servoSpec(w);
  return sp ? rad(sp.range) * w.r : Infinity;
}

// Moving a slider while building starts the simulation, so you see the position you are choosing.
// The sliders are left alone meanwhile, or the one under the mouse would be torn away.
function liveStart() {
  if (S.mode === 'run') return;
  S.keepCtl = true;
  try { startSim(); } finally { S.keepCtl = false; }
  if (S.mode !== 'run') return;
  $('controls').querySelector('p.empty')?.remove();
  toast('Simulazione avviata per mostrarti la posizione. Premi ■ per tornare a costruire.');
}
// How far each motor can be sent.
function winchMax(w, list) {
  const lens = list.filter((x) => x.wind === 1).map((x) => (S.preview?.lengths?.[x.s.id] ?? S.sim?.lengths?.[x.s.id] ?? 0.1) * 1000);
  return Math.max(10, Math.floor(Math.min(winchTravel(w), Math.min(...(lens.length ? lens : [60])) * 0.8)));
}
const servoRange = (sv) => [Math.max(sv.travel[0], sv.range ? sv.range[0] : -Infinity), Math.min(sv.travel[1], sv.range ? sv.range[1] : Infinity)];
// The same motors as the sliders, for whoever drives them some other way (the world).
function motorList() {
  const out = [], put = (c, id) => (v) => { c[id] = v; S.sim?.setControls(S.controls); markDirty(); };
  let n = 0;
  for (const w of S.doc.winches) {
    const list = winchStrings(w), how = drumOf(S.doc, w), name = w.name || `Verricello${S.doc.winches.length > 1 ? ` ${++n}` : ''}`;
    if (how === 'shaft') continue; // the motor has the keys
    if (how) { const c = S.controls.servo, get = () => clamp(c[w.id] ?? 0, -100, 100); out.push({ kind: 'servo', spin: true, id: w.id, obj: w, name, lo: -100, hi: 100, get, set: put(c, w.id), text: () => `${fmt(get() || 0, 0)}%` }); continue; }
    const c = S.controls.winch, get = () => c[w.id] ?? 0;
    out.push({ kind: 'winch', id: w.id, obj: w, name, lo: 0, hi: winchMax(w, list), get, set: put(c, w.id), text: () => `${fmt(get(), 0)} mm` });
  }
  n = 0;
  let turns = 0;
  for (const o of servoList()) {
    const [lo, hi] = servoRange(servoParams(o)), c = S.controls.servo, get = () => clamp(c[o.id] ?? 0, lo, hi);
    const spin = isSpin(o);
    out.push({ kind: 'servo', spin, id: o.id, obj: o, name: o.name || (spin ? `Motore ${++turns}` : `Servo ${++n}`), lo, hi, get, set: put(c, o.id), text: () => `${fmt(get() || 0, 0)}${spin ? '%' : '°'}` });
  }
  n = 0;
  const pistons = S.doc.strings.filter((s) => s.kind === 'piston');
  for (const o of pistons) {
    const [a, b] = [0, 1].map((i) => anchorPos(S.doc, o.anchors[i])), c = (S.controls.piston ||= {}), get = () => c[o.id] ?? 0;
    if (!a || !b) continue;
    const L = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    out.push({ kind: 'piston', id: o.id, obj: o, name: o.name || `Pistone${pistons.length > 1 ? ` ${++n}` : ''}`, lo: L * (RODS.piston.min - 1), hi: L * (RODS.piston.max - 1), get, set: put(c, o.id), text: () => `${get() > 0 ? '+' : ''}${fmt(get(), 0)} mm` });
  }
  // a magnet has one key: on, off
  const own = new Set(S.doc.parts.filter((p) => p.magnet && p.keys).map((p) => p.keys[0])), spare = ['KeyV', 'KeyB', 'KeyN', 'KeyZ'].filter((k) => !own.has(k) && !out.some((m) => m.obj.keys?.includes(k)));
  const magnets = S.doc.parts.filter((p) => p.magnet).map((o, i, l) => {
    const c = (S.controls.magnet ||= {}), get = () => (c[o.id] ? 1 : 0), held = () => S.sim?.holding(o.id).length || 0;
    return { kind: 'magnet', id: o.id, obj: o, name: o.name || `Calamita${l.length > 1 ? ' ' + (i + 1) : ''}`, lo: 0, hi: 1, get, set: put(c, o.id), keys: o.keys || spare.splice(0, 1), text: () => (!get() ? 'spenta' : held() ? `tiene ${held()}` : 'accesa') };
  });
  // two keys each: the ones chosen in the settings, else the first free pair, one above the other
  const taken = new Set([...out.flatMap((m) => m.obj.keys || []), ...magnets.flatMap((m) => m.keys)]), free = KEY_PAIRS.filter((p) => !p.some((k) => taken.has(k)));
  // motors that go to an angle choose first: wheels are driven from on board
  for (const m of [...out.filter((q) => !q.spin), ...out.filter((q) => q.spin)]) { m.keys = m.obj.keys || free.shift() || []; m.snap = !!m.obj.snap; }
  return [...out, ...magnets];
}
const KEY_PAIRS = ['RF', 'TG', 'YH', 'UJ', 'IK', 'OL'].map((p) => [...p].map((k) => 'Key' + k));
const KEYS_BUSY = 'WASDQEPXC'; // moving, choosing, stopping, slowing down, going back
// The two keys that move a motor in the world, and how.
function keysProp(add, o, editable) {
  const m = motorList().find((q) => q.id === o.id);
  if (!m) return;
  const one = m.kind === 'magnet', row = add(`<div class="prop"><span>${one ? 'Tasto' : 'Tasti'} nella prova</span><span class="keys"></span></div>`).querySelector('.keys');
  (one ? ['Accendi e spegni'] : ['Avanti', 'Indietro']).forEach((what, i) => {
    const b = document.createElement('button'), name = () => (m.keys[i] || '').replace('Key', '') || 'nessuno';
    b.textContent = name(); b.title = `${what}: clicca e premi il tasto che vuoi`; b.setAttribute('aria-label', `${what}: ${name()}`); b.disabled = !editable;
    b.onclick = () => {
      b.textContent = 'premi un tasto'; b.blur();
      const done = () => { window.removeEventListener('keydown', grab, true); window.removeEventListener('pointerdown', away, true); b.textContent = name(); };
      const away = () => done();
      const grab = (e) => {
        e.preventDefault(); e.stopPropagation();
        if (e.code !== 'Escape' && (!/^Key[A-Z]$/.test(e.code) || KEYS_BUSY.includes(e.code[3]))) { toast(`Scegli una lettera, tranne ${[...KEYS_BUSY].join(' ')} che servono ad altro.`); return; }
        done();
        if (e.code === 'Escape') return;
        pushUndo();
        const keys = [...m.keys]; keys[i] = e.code; if (keys[1 - i] === e.code) keys[1 - i] = m.keys[i];
        o.keys = one ? [e.code] : [keys[0] || null, keys[1] || null];
        commit();
      };
      window.addEventListener('keydown', grab, true); window.addEventListener('pointerdown', away, true);
    };
    row.appendChild(b);
  });
  if (one) return;
  if (m.spin) { add('<p class="empty">Gira finché tieni premuto. Se sali a bordo lo guidi con W A S D, senza pensare ai tasti.</p>'); return; }
  const sn = add(`<label class="prop"><span>Scatta e torna indietro</span><input type="checkbox" ${o.snap ? 'checked' : ''} ${editable ? '' : 'disabled'}></label>`);
  sn.querySelector('input').onchange = (e) => { pushUndo(); if (e.target.checked) o.snap = true; else delete o.snap; commit(); };
  add('<p class="empty">Spuntato: premi e va subito in fondo, lasci e torna al centro, come una molla. Altrimenti si muove finché tieni premuto.</p>');
}

function renderControls() {
  if (S.keepCtl) return;
  const el = $('controls');
  el.innerHTML = '';
  const doc = S.doc;
  const items = [];
  for (const w of doc.winches) {
    const list = winchStrings(w), how = drumOf(doc, w);
    if (how === 'shaft') continue;
    items.push(how ? { kind: 'servo', o: w, drum: true } : { kind: 'winch', w, list, max: winchMax(w, list) });
  }
  for (const o of servoList()) items.push({ kind: 'servo', o });
  const all = motorList(), magnets = all.filter((m) => m.kind === 'magnet'), pistons = all.filter((m) => m.kind === 'piston');
  if (!items.length && !magnets.length && !pistons.length) {
    el.innerHTML = '<p class="empty">Qui compaiono gli slider dei motori. Monta un <b>servo</b> e appoggia una trave sul suo albero, oppure monta un <b>verricello</b> e fai partire un filo da lì.</p>';
    return;
  }
  let nw = 0, ns = 0;
  for (const it of items) {
    const box = document.createElement('div');
    box.className = 'ctl';
    if (it.kind === 'winch') {
      const id = `ctl_w${it.w.id}`;
      const v = Math.min(it.max, S.controls.winch[it.w.id] ?? 0);
      const rows = it.list.map(({ s, wind }) => `<div class="strrow" data-sid="${s.id}">
          <span class="sname"><span class="wind">${wind === 1 ? '⟲ avvolge' : '⟳ svolge'}</span> ${escapeHtml(s.name || 'Filo')}</span><span class="val" data-t>—</span>
          <div class="meter" data-m><i></i></div></div>`).join('');
      box.innerHTML = `<div class="row"><label class="name" for="${id}">Verricello ${++nw}${it.w.model ? ' · ' + it.w.model : ''}</label><span class="val" data-v>gira ${fmt(v, 0)} mm</span></div>
        <input type="range" id="${id}" min="0" max="${it.max}" step="0.5" value="${v}">
        ${rows}
        <div class="row"><span class="val muted">forza max per filo</span><span class="val">${fmt(winchForce(it.w), 0)} N</span></div>
        <div class="note" data-n hidden></div>`;
      const r = box.querySelector('input');
      r.oninput = () => { liveStart(); S.controls.winch[it.w.id] = +r.value; box.querySelector('[data-v]').textContent = `gira ${fmt(+r.value, 0)} mm`; S.sim?.setControls(S.controls); markDirty(); };
      box.dataset.winch = it.w.id;
    } else {
      const o = it.o, sv = it.drum ? drumParams(o) : servoParams(o), spin = !!sv.spin;
      const [lo, hi] = servoRange(sv);
      const id = `ctl_p${o.id}`;
      const v = clamp(S.controls.servo[o.id] ?? 0, lo, hi), unit = spin ? '%' : '°';
      box.innerHTML = `<div class="row"><label class="name" for="${id}">${it.drum ? `Verricello ${++nw}` : `${spin ? 'Motore' : 'Servo'} ${++ns}`}${o.model ? ' · ' + o.model : ''}</label><span class="val" data-v>${fmt(v, 0)}${unit}</span></div>
        <input type="range" id="${id}" min="${lo}" max="${hi}" step="1" value="${v}">
        <div class="row"><span class="val" data-t>coppia —</span><span class="val">max ${fmt(kgcm(sv.tmax), 1)} kg·cm</span></div>
        <div class="meter" data-m><i></i></div>
        <div class="row"><span class="val muted">picco in questa prova</span><span class="val" data-p>—</span></div><div class="note" data-n hidden></div>`;
      const r = box.querySelector('input');
      r.oninput = () => { liveStart(); S.controls.servo[o.id] = +r.value; box.querySelector('[data-v]').textContent = `${fmt(+r.value, 0)}${unit}`; S.sim?.setControls(S.controls); markDirty(); };
      box.onmouseenter = () => { if (S.selected !== o.id) view.setHighlight(o.id, true, 0x888888); };
      box.onmouseleave = () => { if (S.selected !== o.id) view.setHighlight(o.id, false); };
      box.dataset.pin = o.id;
      box.dataset.tmax = sv.tmax;
    }
    el.appendChild(box);
  }
  for (const m of pistons) {
    const box = document.createElement('div'), id = `ctl_s${m.id}`;
    box.className = 'ctl';
    box.innerHTML = `<div class="row"><label class="name" for="${id}">${escapeHtml(m.name)}</label><span class="val" data-v>${m.text()}</span></div><input type="range" id="${id}" min="${m.lo}" max="${m.hi}" step="0.5" value="${m.get()}"><div class="row"><span class="val" data-t>—</span></div>`;
    box.dataset.piston = m.id;
    const r = box.querySelector('input');
    r.oninput = () => { liveStart(); m.set(+r.value); box.querySelector('[data-v]').textContent = m.text(); };
    el.appendChild(box);
  }
  for (const m of magnets) {
    const l = document.createElement('label'), c = document.createElement('input');
    l.className = 'prop'; c.type = 'checkbox'; c.checked = !!m.get();
    l.innerHTML = '<span></span>'; l.firstChild.textContent = `${m.name} accesa`; l.append(c);
    c.onchange = () => { const on = c.checked; liveStart(); m.set(on ? 1 : 0); };
    el.appendChild(l);
  }
  if (S.mode !== 'run') {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = 'Premi Simula per vedere le forze.';
    el.appendChild(p);
  }
}

function updateLiveReadouts() {
  const sim = S.sim;
  if (!sim) return;
  for (const li of $('legend').querySelectorAll('li')) li.querySelector('[data-t]').textContent = fmt(sim.tension(+li.dataset.sid), 2) + ' N';
  for (const box of $('controls').querySelectorAll('.ctl')) {
    let note = '';
    if (box.dataset.piston) { box.querySelector('[data-t]').textContent = `spinge o tira ${fmt(sim.tension(+box.dataset.piston), 2)} N`; continue; }
    if (box.dataset.winch) {
      const w = S.doc.winches.find((x) => x.id === +box.dataset.winch);
      const max = w ? winchForce(w) : 10;
      for (const row of box.querySelectorAll('.strrow')) {
        const sid = +row.dataset.sid;
        const s = S.doc.strings.find((x) => x.id === sid);
        const T = sim.tension(sid);
        row.querySelector('[data-t]').textContent = `${fmt(T, 2)} N`;
        const m = row.querySelector('[data-m]');
        m.querySelector('i').style.width = Math.min(100, (T / max) * 100) + '%';
        m.classList.toggle('hot', T >= max * 0.98);
        if (T >= max * 0.98) note = 'Il motore è al limite: non ce la fa a tirare di più.';
        else if (!note && T < 0.005 && s?.wind !== -1 && (S.controls.winch[w.id] ?? 0) > 0) note = `${s?.name || 'Il filo'} è lasco: non sta tirando niente.`;
      }
    } else {
      const pid = +box.dataset.pin;
      const val = Math.abs(sim.servoTorque(pid)), max = +box.dataset.tmax || 0.2;
      box.querySelector('[data-t]').textContent = `coppia ${fmt(kgcm(val), 2)} kg·cm`;
      const pk = (S.peak[pid] = Math.max(S.peak[pid] || 0, val));
      const pe = box.querySelector('[data-p]');
      if (pe) { pe.textContent = `${fmt(Math.min(100, (pk / max) * 100), 0)}% del massimo`; pe.classList.toggle('hot', pk >= max * 0.98); }
      const m = box.querySelector('[data-m]');
      m.querySelector('i').style.width = Math.min(100, (val / max) * 100) + '%';
      m.classList.toggle('hot', val >= max * 0.98);
      if (val >= max * 0.98) note = 'Il servo è al limite di coppia: il carico è troppo per questo modello.';
    }
    const n = box.querySelector('[data-n]');
    n.hidden = !note;
    n.textContent = note;
  }
}

const FAM_LABEL = { y: 'In piedi (fori davanti)', z: 'In piano (fori in su)', x: 'Di taglio (fori di lato)' };

function renderInspector() {
  const el = $('inspector');
  const f = S.selected !== null ? findById(S.doc, S.selected) : null;
  el.innerHTML = '';
  if (!f) {
    $('inspTitle').textContent = 'Selezione';
    el.innerHTML = '<p class="empty">Con la <b>Mano</b> (V) clicca un pezzo, un perno o un filo per modificarlo.</p>';
    return;
  }
  const o = f.obj;
  const editable = S.mode === 'edit';
  const many = S.multi.length > 1;
  const add = (html) => { const d = document.createElement('div'); d.innerHTML = html; el.appendChild(d.firstElementChild); return el.lastElementChild; };
  const numProp = (label, value, min, max, step, onChange, unit = '') => {
    const id = 'in_' + label.replace(/\W+/g, '_');
    const row = add(`<div class="prop"><label for="${id}">${label}</label><span><input type="number" id="${id}" value="${value}" min="${min}" max="${max}" step="${step}" ${editable ? '' : 'disabled'}> ${unit}</span></div>`);
    row.querySelector('input').onchange = (e) => { const v = Math.min(max, Math.max(min, +e.target.value)); pushUndo(); onChange(v); commit(); };
  };
  const info = (label, value) => add(`<div class="prop"><label>${label}</label><span class="num">${value}</span></div>`);
  const segProp = (opts, cur, onPick) => {
    const seg = add('<div class="seg"></div>');
    for (const [v, txt] of opts) {
      const b = document.createElement('button');
      b.textContent = txt; b.className = cur === v ? 'on' : ''; b.disabled = !editable;
      b.onclick = () => { pushUndo(); onPick(v); commit(); };
      seg.appendChild(b);
    }
  };
  const swatches = (colors) => {
    const sw = add('<div class="swatches"></div>');
    for (const c of colors) {
      const b = document.createElement('button');
      b.style.background = c; b.className = o.color === c ? 'on' : ''; b.title = 'Colore'; b.setAttribute('aria-label', 'Colore ' + c);
      b.disabled = !editable;
      b.onclick = () => { pushUndo(); o.color = c; commit(); };
      sw.appendChild(b);
    }
  };
  const delBtn = () => {
    const b = add(`<button class="danger" ${editable ? '' : 'disabled'}>Elimina</button>`);
    b.onclick = () => { pushUndo(); removeObject(o.id); S.selected = null; commit(); };
  };
  // model picker shared by servo parts, motor pins and winches
  const modelPicker = (allowGeneric, onPick) => {
    segProp([...(allowGeneric ? [['', 'Generico']] : []), ...Object.keys(SERVO_MODELS).filter((k) => isServo(o) || !SERVO_MODELS[k].spin).map((k) => [k, k])], o.model || '', onPick);
  };
  const specSheet = (sp) => {
    add(`<p class="empty">${sp.kind}</p>`);
    info('Coppia', `${fmt(sp.kgcm, 1)} kg·cm`);
    info('Velocità', sp.spin ? `${sp.rpm} giri al minuto` : `${fmt(60 / sp.speed, 2)} s / 60°`);
    info('Corsa', sp.spin ? 'gira senza fine' : `${sp.range}°`);
    info('Peso', `${fmt(sp.mass * 1000, 0)} g`);
    info('Corpo', `${fmt(sp.body[0], 1)} × ${fmt(sp.body[1], 1)} mm`);
    info('Tensione', sp.volt);
  };

  // what a CAD calls pattern, mirror, hide: for one piece or for the whole selection
  const groupActions = () => {
    if (!many && f.coll === 'parts') {
      const nm = add(`<div class="prop"><label for="partName">Nome</label><input id="partName" value="${escapeHtml(o.name || '')}" placeholder="${escapeHtml(partLabel(o))}" style="width:150px;padding:5px 6px;border:1px solid var(--line);border-radius:6px;background:var(--raised)" ${editable ? '' : 'disabled'}></div>`);
      nm.querySelector('input').onchange = (e) => { pushUndo(); const v = e.target.value.trim().slice(0, 40); if (v) o.name = v; else delete o.name; commit(); };
    }
    add(`<h3 class="sub">${many ? 'Tutti insieme' : 'Copie'}</h3>`);
    const row = add(`<div class="pattern"><label>Ripeti <input type="number" id="patN" min="2" max="30" value="3" ${editable ? '' : 'disabled'}> volte</label>
      <label>ogni <input type="number" id="patStep" min="0" max="60" value="0" title="0 = una accanto all'altra" ${editable ? '' : 'disabled'}> fori</label></div>`);
    const seg = add('<div class="seg"></div>');
    for (const [axis, txt, tip] of [[0, '→ a destra', 'Lungo la larghezza'], [2, '↑ in alto', 'In altezza'], [1, '↙ verso di te', 'In profondità']]) {
      const b = document.createElement('button');
      b.textContent = txt; b.title = tip; b.disabled = !editable;
      b.onclick = () => repeatSelection(clamp(+row.querySelector('#patN').value || 2, 2, 30), axis, clamp(+row.querySelector('#patStep').value || 0, 0, 60));
      seg.appendChild(b);
    }
    const seg2 = add('<div class="seg"></div>');
    for (const [txt, tip, fn] of [['Specchia', 'Copia speculare, come mano destra e sinistra', mirrorSelection], ['Duplica', 'Ctrl+D', duplicateSelected], ['Nascondi', 'H · Shift+H mostra tutto', hideSelection]]) {
      const b = document.createElement('button');
      b.textContent = txt; b.title = tip; b.disabled = !editable;
      b.onclick = fn;
      seg2.appendChild(b);
    }
  };
  // glue put there by hand, where no hole lines up
  const gluedTo = () => {
    const l = stuckPairs(S.doc).filter((g) => g.a === o.id || g.b === o.id);
    if (!l.length) return;
    const names = l.map((g) => { const id = g.a === o.id ? g.b : g.a, p = S.doc.parts.find((q) => q.id === id); return p ? (p.name || partLabel(p)).toLowerCase() : 'terreno'; });
    const b = add(`<div class="prop"><span></span><button ${editable ? '' : 'disabled'}>Stacca</button></div>`);
    b.querySelector('span').textContent = 'Incollato a: ' + names.join(', ');
    b.querySelector('button').onclick = () => { pushUndo(); S.doc.glue = S.doc.glue.filter(([x, y]) => x !== o.id && y !== o.id); commit(); };
  };
  if (many) {
    const set = selectionSet(), bb = boundsOf(set);
    $('inspTitle').textContent = `${S.multi.length} pezzi selezionati`;
    if (bb) info('Ingombro', `${[0, 1, 2].map((k) => fmt(bb.max[k] - bb.min[k], 0)).join(' × ')} mm`);
    add(`<p class="empty">Con loro vengono ${set.pins.length} perni e ${set.strings.length} fili. Trascina uno dei pezzi o le frecce per spostarli tutti.</p>`);
    groupActions();
    const b = add(`<button class="danger" ${editable ? '' : 'disabled'}>Elimina tutti</button>`);
    b.onclick = deleteSelection;
    return;
  }
  if (f.coll === 'parts' && isBlock(o)) {
    $('inspTitle').textContent = onePiece(o) ? partLabel(o) : 'Blocco';
    info('Misura', `${o.s.map((n) => n * P).join(' × ')} mm`);
    const dims = ['Larghezza', 'Profondità', 'Altezza'];
    if (o.wheel) segProp(Object.entries(o.gear ? GEARS : WHEELS).map(([k, t]) => [k, t]), String(Math.max(...o.s)), (v) => { const old = [o.c, o.s], n = 'xyz'[wheelAxis(o)], hub = hubOf(o), f = toFam(n, { x: hub[0], y: hub[1], z: hub[2] }), w = wheelAt(n, f.x, f.z, Math.round(f.layer), +v); o.c = w.c; o.s = w.s; if (S.doc.parts.some((p) => p !== o && !isBeam(p) && !apart(o, p) && boxesOverlap(solidBox(o), solidBox(p))) || !liftOnWheels(o)) { [o.c, o.s] = old; toast(o.gear ? 'Un ingranaggio così grande qui non ci sta.' : 'Una ruota così grande qui non ci sta.'); } });
    else if (!o.toy && !o.magnet) dims.forEach((lbl, k) => numProp(lbl, o.s[k], 1, 40, 1, (v) => { const old = o.s[k]; o.s[k] = v; if (blocked(o, o.id)) { o.s[k] = old; toast('Non c\'è spazio per allungarlo.'); } }, 'fori'));
    const rbk = add(`<button ${editable ? '' : 'disabled'}>Ruota di 90° (R)</button>`);
    rbk.onclick = () => rotateSelected(90);
    swatches(BLOCK_COLORS);
    if (o.gear) { const l = S.doc.parts.filter((p) => p !== o && p.gear && meshing(o, p)); add(`<p class="empty">${l.length ? `Ingrana con ${l.map((p) => `quello da ${GEARS[rimSize(p)]}`).join(' e ')}.` : 'Non ingrana con nessuno: mettine un altro accanto, bordo contro bordo.'} Un piccolo che ne muove uno grande lo fa girare più piano ma con più forza. Quello che sta sullo stesso perno gira insieme a lui.</p>`); groupActions(); delBtn(); return; }
    if (o.wheel) { add('<p class="empty">Sull\'albero di un motore gira con lui. Su un foro qualsiasi gira libera, tenuta da un perno liscio.</p>'); groupActions(); delBtn(); return; }
    if (o.magnet) { add('<p class="empty">Accesa, attira e tiene le cose sciolte: casse, palle, birilli. Spenta, le lascia. Si attacca ai pezzi come un blocco.</p>'); keysProp(add, o, editable); gluedTo(); groupActions(); delBtn(); return; }
    if (o.ramp) { add('<p class="empty">Poggiata a terra resta ferma e le macchine ci salgono. Più è lunga e bassa, più è facile. Girala con R.</p>'); gluedTo(); groupActions(); delBtn(); return; }
    numProp('Peso di prova', o.mass ?? 0, 0, 5000, 10, (v) => { if (v > 0) o.mass = v; else delete o.mass; }, 'g');
    add('<p class="empty">0 = il peso vero della plastica. Scrivi i grammi per simulare un carico, per esempio l\'oggetto che il braccio deve alzare.</p>');
    const gl = add(`<label class="prop"><span>Si incolla a ciò che tocca</span><input type="checkbox" ${o.glue !== false ? 'checked' : ''} ${editable ? '' : 'disabled'}></label>`);
    gl.querySelector('input').onchange = (e) => { pushUndo(); if (e.target.checked) delete o.glue; else o.glue = false; commit(); };
    add('<p class="empty">Ha un foro su ogni faccia: ci passano perni e alberi dei servo, e i fili ci si legano. Togli la colla se deve muoversi accanto ad altri blocchi.</p>');
    gluedTo();
    groupActions();
    delBtn();
  } else if (f.coll === 'parts' && isServo(o)) {
    $('inspTitle').textContent = motorName(o);
    modelPicker(false, (v) => { const old = o.model, L = o.layer; o.layer += (o.dir || 1) * (SERVO_MODELS[v].layers - SERVO_MODELS[old].layers); o.model = v; if (blocked(o, o.id)) { o.model = old; o.layer = L; toast('Questo modello qui non ci sta.'); } });
    specSheet(SERVO_MODELS[o.model]);
    info('Montato', FAM_LABEL[fam(o)].toLowerCase());
    const drives = shaftMembers(S.doc, o);
    add(`<p class="empty">${drives.length ? `Fa girare: ${drives.map(partLabel).join(', ').toLowerCase()}.` : isSpin(o) ? 'Non muove ancora niente: metti una ruota sul suo albero.' : 'Non muove ancora niente: appoggia una trave o un blocco sul suo albero.'}</p>`);
    keysProp(add, o, editable);
    const rb = add(`<button ${editable ? '' : 'disabled'}>Gira il corpo di 90° (R)</button>`);
    rb.onclick = () => rotateSelected(90);
    if (S.mode === 'run' && S.sim) {
      const a = S.sim.pinAngle(o.id);
      if (a !== null) info('Angolo adesso', `${fmt(a, 1)}°`);
    }
    gluedTo();
    groupActions();
    delBtn();
  } else if (f.coll === 'parts') {
    $('inspTitle').textContent = 'Trave';
    info('Fori', `${o.holes} · ${fmt((o.holes - 1) * P + BEAM_W, 1)} mm`);
    numProp('Lunghezza (fori)', o.holes, 2, 25, 1, (v) => (o.holes = v));
    numProp('Angolo', +(+o.angle).toFixed(1), -180, 180, 15, (v) => (o.angle = v), '°');
    numProp('Strato', o.layer, -40, 40, 1, (v) => (o.layer = v));
    const rot = add('<div class="seg"></div>');
    for (const [txt, d] of [['↺ Ruota 15°', 15], ['↻ Ruota 15°', -15], ['Ruota 90°', 90]]) {
      const b = document.createElement('button');
      b.textContent = txt; b.title = 'R ruota, Shift+R al contrario'; b.disabled = !editable;
      b.onclick = () => rotateSelected(d);
      rot.appendChild(b);
    }
    add('<p class="empty">Piano su cui è stesa (gira attorno al primo foro):</p>');
    segProp(['y', 'z', 'x'].map((n) => [n, FAM_LABEL[n]]), fam(o), (n) => replane(o, n));
    swatches(BEAM_COLORS);
    gluedTo();
    groupActions();
    delBtn();
  } else if (f.coll === 'pins') {
    $('inspTitle').textContent = PIN_LABEL[o.type];
    segProp(['hinge', 'weld', 'servo'].map((t) => [t, PIN_LABEL[t]]), o.type, (t) => (o.type = t));
    const mem = pinMembers(S.doc, o);
    add(`<p class="empty">Unisce ${mem.length} ${mem.length === 1 ? 'pezzo' : 'pezzi'} (strati ${o.lo}–${o.hi})${mem.some((m) => m.kind === 'board') ? ', base compresa' : ''}.</p>`);
    if (o.type === 'servo') {
      keysProp(add, o, editable);
      add('<p class="empty">Motore:</p>');
      modelPicker(true, (v) => { if (v) { o.model = v; delete o.tmax; delete o.range; delete o.free; } else delete o.model; });
      const sp = servoSpec(o);
      if (sp) { info('Coppia', `${fmt(sp.kgcm, 1)} kg·cm`); info('Velocità', `${fmt(60 / sp.speed, 2)} s / 60°`); info('Corsa', `${sp.range}°`); }
    }
    if (o.type !== 'weld' && !servoSpec(o)) {
      const lim = add(`<label class="prop"><span>Giro completo libero</span><input type="checkbox" ${o.free ? 'checked' : ''} ${editable ? '' : 'disabled'}></label>`);
      lim.querySelector('input').onchange = (e) => { pushUndo(); if (e.target.checked) o.free = true; else delete o.free; commit(); };
      if (!o.free) {
        const r = o.range || [-170, 170];
        numProp('Ruota da', r[0], -180, 0, 5, (v) => (o.range = [v, (o.range || r)[1]]), '°');
        numProp('fino a', r[1], 0, 180, 5, (v) => (o.range = [(o.range || r)[0], v]), '°');
      }
    }
    if (o.type === 'servo' && !servoSpec(o)) numProp('Coppia max', +((o.tmax ?? 0.2) * 100).toFixed(1), 1, 500, 1, (v) => (o.tmax = v / 100), 'N·cm');
    if (S.mode === 'run' && S.sim) {
      const a = S.sim.pinAngle(o.id);
      if (a !== null) info('Angolo adesso', `${fmt(a, 1)}°`);
    }
    delBtn();
  } else if (f.coll === 'pulleys') {
    $('inspTitle').textContent = 'Puleggia';
    segProp(PULLEY_SIZES.map(([r, t]) => [r, t]), o.r, (v) => (o.r = v));
    numProp('Raggio', o.r, 3, 24, 1, (v) => (o.r = v), 'mm');
    add('<p class="empty">Il braccio di leva del filo attorno al perno è circa uguale al raggio: più grande, più coppia con la stessa forza.</p>');
    add('<h3 class="sub">Orientamento</h3>');
    add(`<p class="empty">Dove punta l'asse${S.world ? '' : ' (tasto <b>R</b> li scorre, <b>Shift+R</b> capovolge)'}:</p>`);
    segProp(['y', 'z', 'x'].map((n) => [n, AXIS_LABEL[n]]), fam(o), (n) => replane(o, n));
    const fb = add(`<button ${editable ? '' : 'disabled'}>Capovolgi: monta dal lato opposto</button>`);
    fb.onclick = () => { pushUndo(); flipWheel(o); commit(); };
    const mnt = mountOf(S.doc, o);
    add(`<p class="empty">${mnt.kind === 'part' ? `Montato su: ${partLabel(mnt.part).toLowerCase()}.` : mnt.kind === 'board' ? 'Montato sul terreno.' : 'Non tocca nessun foro: resta fermo nello spazio. Spostalo con le frecce su un foro.'}</p>`);
    { const x = axleOf(S.doc, o), t = x.servo || x.wheels[0];
      if (t) add(`<p class="empty">${x.servo ? 'È sull\'albero del motore: gira con lui.' : 'È in mezzo a una ruota: se una cinghia la tira, gira anche la ruota.'}</p>`);
      else if (!S.doc.strings.some((s) => s.loop && s.anchors.some((a) => a.id === o.id))) add('<p class="empty">Per farne una cinghia: con il Filo clicca questa puleggia, poi un\'altra, poi di nuovo questa.</p>'); }
    delBtn();
  } else if (f.coll === 'winches') {
    $('inspTitle').textContent = 'Verricello';
    const how = drumOf(S.doc, o);
    if (how !== 'shaft') keysProp(add, o, editable);
    if (how) add(`<p class="empty">${how === 'shaft' ? 'È sull\'albero di un motore: nella prova lo fanno girare i tasti del motore, e i fili legati qui si avvolgono e si svolgono con lui.' : winchStrings(o).length || S.doc.strings.some((s) => s.loop && s.anchors.some((a) => a.t === 'winch' && a.id === o.id)) ? 'Fa girare una cinghia: nella prova va avanti finché tieni premuto il tasto.' : 'Non ha ancora un filo e gira a vuoto. Con il Filo parti da qui: legalo a qualcosa e lo tira, oppure fallo passare da una puleggia e richiudilo qui, e la fa girare.'}</p>`);
    else { add('<p class="empty">Motore che fa girare il tamburo:</p>'); modelPicker(true, (v) => { if (v) o.model = v; else delete o.model; }); }
    numProp('Raggio del tamburo', o.r, 4, 20, 1, (v) => (o.r = v), 'mm');
    const sp = !how && servoSpec(o);
    if (sp) {
      info('Forza sul filo', `${fmt(winchForce(o), 1)} N`);
      info('Corsa del filo', `${fmt(winchTravel(o), 0)} mm`);
      info('Velocità', `${fmt(rad(sp.speed) * o.r, 0)} mm/s`);
      add(`<p class="empty">${sp.name}: ${fmt(sp.kgcm, 1)} kg·cm su un tamburo di ${o.r} mm di raggio. Tamburo più piccolo, più forza ma meno corsa.</p>`);
    } else numProp('Forza max', o.fmax ?? 10, 0.5, 200, 0.5, (v) => (o.fmax = v), 'N');
    add('<h3 class="sub">Orientamento</h3>');
    add(`<p class="empty">Dove punta l'asse${S.world ? '' : ' (tasto <b>R</b> li scorre, <b>Shift+R</b> capovolge)'}:</p>`);
    segProp(['y', 'z', 'x'].map((n) => [n, AXIS_LABEL[n]]), fam(o), (n) => replane(o, n));
    const fb = add(`<button ${editable ? '' : 'disabled'}>Capovolgi: monta dal lato opposto</button>`);
    fb.onclick = () => { pushUndo(); flipWheel(o); commit(); };
    const mnt = mountOf(S.doc, o);
    add(`<p class="empty">${mnt.kind === 'part' ? `Montato su: ${partLabel(mnt.part).toLowerCase()}.` : mnt.kind === 'board' ? 'Montato sul terreno.' : 'Non tocca nessun foro: resta fermo nello spazio. Spostalo con le frecce su un foro.'}</p>`);
    delBtn();
  } else if (f.coll === 'strings') {
    $('inspTitle').textContent = stringLabel(o);
    const nm = add(`<div class="prop"><label for="strName">Nome</label><input id="strName" value="${escapeHtml(o.name || '')}" placeholder="es. Flessore" style="width:150px;padding:5px 6px;border:1px solid var(--line);border-radius:6px;background:var(--raised)" ${editable ? '' : 'disabled'}></div>`);
    nm.querySelector('input').onchange = (e) => { pushUndo(); o.name = e.target.value.slice(0, 40); commit(); };
    if (isRod(o)) {
      if (o.kind === 'spring') {
        segProp([[40, 'Morbida'], [150, 'Media'], [600, 'Dura'], [2500, 'Durissima']], o.stiffness ?? RODS.spring.stiffness, (v) => (o.stiffness = +v));
        numProp('Rigidezza', o.stiffness ?? RODS.spring.stiffness, 5, 20000, 10, (v) => (o.stiffness = v), 'N/m');
        numProp('Spinta in più', o.pretension ?? 0, -40, 40, 1, (v) => { if (v) o.pretension = v; else delete o.pretension; }, 'mm');
        add('<p class="empty">Torna sempre alla lunghezza che aveva quando l\'hai montata: spinge se la schiacci, tira se la allunghi. Con la spinta in più vuole essere più lunga: tiene su una macchina pesante.</p>');
      } else {
        keysProp(add, o, editable);
        numProp('Forza', o.fmax ?? RODS.piston.force, 0.5, 200, 1, (v) => (o.fmax = v), 'N');
        add('<p class="empty">Nella prova si allunga fino a una volta e mezza e si accorcia di un terzo. Per alzare qualcosa mettilo tra due pezzi uniti da un perno liscio.</p>');
      }
      add(`<p class="empty">${S.world ? 'Con la mano sposti' : 'Trascina i numeri per spostare'} i due capi.</p>`);
      delBtn();
      return;
    }
    if (o.loop) {
      const crossed = o.anchors.some((a) => a.flip);
      if (o.anchors.length === 2) {
        segProp([[0, 'Dritta'], [1, 'Incrociata']], crossed ? 1 : 0, (v) => { o.anchors = o.anchors.map(({ flip, ...a }, i) => (+v && !i ? { ...a, flip: true } : a)); });
        add(`<p class="empty">${crossed ? 'Incrociata: le due pulegge girano al contrario una dell\'altra.' : 'Dritta: le due pulegge girano nello stesso verso.'}</p>`);
      }
      const on = beltOf(S.doc, o), names = on ? on.wheels.map((w) => { const x = axleOf(S.doc, w), t = x.servo || x.wheels[0] || x.parts[0], drum = S.doc.winches.includes(w); return `<li><span class="pn">${drum ? 'Verricello ' : ''}Ø ${w.r * 2}</span><span class="pl">${drum && !x.servo ? 'fa girare la cinghia' : t ? `sull'asse di: ${escapeHtml((t.name || partLabel(t)).toLowerCase())}` : 'gira libera'}</span></li>`; }) : [];
      add('<h3 class="sub">Pulegge</h3>'); add(`<ol class="path">${names.join('')}</ol>`);
      add('<p class="empty">Quando una gira, girano tutte: la più piccola fa più giri, la più grande ha più forza. Metti una puleggia sull\'albero di un motore o in mezzo a una ruota e girerà con lei.</p>');
      const w = S.mode === 'run' ? S.sim : S.preview;
      if (w) info('Lunghezza', `${fmt(w.tendonLength(o.id) * 1000, 1)} mm`).dataset.len = o.id;
      delBtn();
      return;
    }
    segProp(['string', 'elastic'].map((t) => [t, STRING_LABEL[t]]), o.kind, (t) => { o.kind = t; if (t === 'elastic') { o.stiffness ??= 60; o.pretension ??= 3; } });
    const onWinch = o.anchors[0]?.t === 'winch' || o.anchors[o.anchors.length - 1]?.t === 'winch';
    if (onWinch) {
      add('<p class="empty">Sul tamburo del verricello questo filo:</p>');
      segProp([[1, '⟲ si avvolge (tira)'], [-1, '⟳ si svolge (rilascia)']], o.wind === -1 ? -1 : 1, (v) => { if (v === -1) o.wind = -1; else delete o.wind; });
      add('<p class="empty">Due fili sullo stesso verricello, uno che si avvolge e uno che si svolge, lavorano come una cinghia: uno chiude, l\'altro riapre.</p>');
    }
    if (o.kind === 'elastic') {
      numProp('Rigidezza', o.stiffness ?? 60, 1, 5000, 5, (v) => (o.stiffness = v), 'N/m');
      numProp('Precarico', o.pretension ?? 3, 0, 50, 0.5, (v) => (o.pretension = v), 'mm');
    } else if (!onWinch) {
      numProp('Rigidezza (0 = non si allunga)', o.stiffness ?? 0, 0, 100000, 100, (v) => { if (v > 0) o.stiffness = v; else delete o.stiffness; }, 'N/m');
    }
    if (o.kind === 'string') numProp('Filo in più', o.slack ?? 0, 0, 400, 5, (v) => { if (v > 0) o.slack = v; else delete o.slack; }, 'mm');
    const tc = add(`<label class="prop"><span>Tocca le cose che incontra</span><input type="checkbox" ${o.touch !== false ? 'checked' : ''} ${editable ? '' : 'disabled'}></label>`);
    tc.querySelector('input').onchange = (e) => { pushUndo(); if (e.target.checked) delete o.touch; else o.touch = false; commit(); };
    add(`<p class="empty">${o.touch !== false ? 'Gira attorno ai pezzi, li spinge quando è teso e cade quando è molle.' : 'Passa attraverso tutto, come se le cose non ci fossero.'}</p>`);
    const sim = S.mode === 'run' ? S.sim : S.preview;
    if (sim) info('Lunghezza', `${fmt(sim.tendonLength(o.id) * 1000, 1)} mm`).dataset.len = o.id;
    if (S.mode === 'run' && S.sim) info('Tensione', `${fmt(S.sim.tension(o.id), 2)} N`);
    const count = (...t) => o.anchors.filter((a) => t.includes(a.t)).length;
    const parts = [[count('guide'), 'anellin', 'o', 'i'], [count('pulley') + 2 * count('gap'), 'puleg', 'gia', 'ge'], [count('hole', 'pt', 'world'), 'for', 'o', 'i']].filter((x) => x[0]).map(([n, w, s1, sp]) => `${n} ${w}${n === 1 ? s1 : sp}`);
    add('<h3 class="sub">Percorso</h3>');
    const ol = add('<ol class="path"></ol>');
    o.anchors.forEach((a, i) => {
      const li = document.createElement('li');
      li.className = i === S.nodeSel ? 'sel' : '';
      li.innerHTML = `<span class="pn">${i + 1}</span><span class="pl"></span><button class="px" title="Togli questo punto" ${editable ? '' : 'disabled'}>×</button>`;
      li.querySelector('.pl').textContent = anchorLabel(a);
      li.onmouseenter = () => { S.nodeHot = i; updateNodes(); };
      li.onmouseleave = () => { S.nodeHot = null; updateNodes(); };
      li.onclick = (e) => { if (e.target.classList.contains('px')) { S.nodeHot = null; removeNode(i); return; } S.nodeSel = S.nodeSel === i ? null : i; updateNodes(); renderInspector(); };
      ol.appendChild(li);
    });
    if (editable) add('<p class="empty">Nella scena: <b>trascina un numero</b> su un altro foro, anellino o puleggia per spostare quel punto. <b>Trascina un +</b> per far passare il filo da un punto nuovo. <b>Clic destro</b> su un numero lo toglie.</p>');
    const rb = add(`<button ${editable ? '' : 'disabled'}>Rifai il percorso da capo</button>`);
    rb.title = 'Riclicca i punti da cui passa: il filo tiene nome e impostazioni';
    rb.onclick = () => { setTool('string'); S.stringDraft = { kind: o.kind, anchors: [], replaceId: o.id }; updateHint(); };
    delBtn();
  }
}

function renderWarnings() {
  const list = S.warnings || [];
  $('warnSec').hidden = !list.length;
  const ul = $('warnings');
  ul.innerHTML = '';
  for (const w of list) {
    const li = document.createElement('li');
    li.className = w.level;
    li.textContent = w.text;
    const ids = (w.ids || []).filter((id) => findById(S.doc, id));
    if (ids.length) { li.classList.add('go'); li.title = 'Clicca per vedere quali pezzi'; li.onclick = () => { if (S.mode === 'edit') setTool('select'); selectMany(ids); }; }
    ul.appendChild(li);
  }
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ------------------------------------------------------------------ projects dialog
const whenSaved = (t) => {
  if (!t) return '';
  const d = new Date(t), day = (x) => new Date(x).setHours(0, 0, 0, 0), ago = Math.round((day(Date.now()) - day(t)) / 864e5), at = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  return ago === 0 ? `oggi, ${at}` : ago === 1 ? `ieri, ${at}` : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short', ...(ago > 300 ? { year: 'numeric' } : {}) });
};
let projTurn = 0;
function closeProjects() { projTurn++; $('projDialog').hidden = true; if (S.world) $('wLoad').focus(); }
async function openProjects() {
  const turn = ++projTurn, ul = $('projList'), here = () => turn === projTurn && !$('projDialog').hidden;
  saveNow();
  $('projDialog').hidden = false;
  $('projClose').focus();
  $('projWhere').textContent = store ? store.where : '';
  ul.innerHTML = '<li class="empty">Carico…</li>';
  let list = [];
  try { list = await store.list(); } catch { if (here()) ul.innerHTML = '<li class="empty">Non riesco a leggere i progetti salvati. Riprova tra poco.</li>'; return; }
  if (!here()) return;
  if (list.offline) $('projWhere').textContent = 'La rete non risponde: qui vedi solo le copie di questo browser.';
  for (const p of list) { try { p.full = migrate(p.doc()); } catch { p.full = null; } }
  const bare = list.filter((p) => p.full && !p.full.parts.length && p.id !== S.projectId), rest = list.filter((p) => !bare.includes(p));
  ul.innerHTML = '';
  if (!rest.length) ul.innerHTML = '<li class="empty">Qui non c\'è ancora niente. Quello che costruisci si salva da solo.</li>';
  const pics = [];
  for (const p of rest) {
    const li = document.createElement('li');
    li.className = 'pcard' + (p.id === S.projectId ? ' cur' : '');
    li.innerHTML = '<button class="pick"><img alt="" class="none"><span></span></button><input maxlength="60" aria-label="Nome del progetto"><button class="del" title="Elimina" aria-label="Elimina">×</button>';
    const [pick, name, del] = li.children;
    pick.setAttribute('aria-label', 'Apri ' + p.name);
    pick.lastChild.textContent = p.id === S.projectId ? 'È quello aperto' : whenSaved(p.updatedAt);
    if (p.full?.parts.length) pics.push([`progetto:${p.id}:${p.updatedAt}`, p.full, pick.firstChild]);
    name.value = p.name;
    name.onkeydown = (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); name.blur(); } };
    name.onchange = () => {
      const n = (name.value = name.value.trim() || p.name);
      if (n === p.name) return;
      p.name = n;
      if (p.id === S.projectId) { S.projectName = $('projName').value = n; markDirty(); } else saver.put(store.keep(p.id, n, p.doc()));
    };
    pick.onclick = async () => {
      if (p.id === S.projectId) { closeProjects(); S.world?.play(); return; }
      pick.lastChild.textContent = 'Apro…';
      let full = null;
      try { full = await store.load(p.id); } catch { /* no answer */ }
      if (!here()) return;
      if (!full) { pick.lastChild.textContent = 'Non riesco ad aprirlo, riprova'; return; }
      loadProject(full);
      closeProjects();
      S.world?.play();
    };
    // one click takes it away, the same spot brings it back
    del.onclick = async () => {
      const was = p.id === S.projectId, doc = p.doc();
      del.disabled = true;
      if (was) { clearTimeout(saveT); S.dirty = false; }
      try { await saver.forget(p.id); await store.remove(p.id); } catch { del.disabled = false; pick.lastChild.textContent = 'La rete non risponde, riprova'; if (was) markDirty(); return; }
      if (was) S.projectId = null;
      li.innerHTML = '<span></span><button>Rimettilo</button>'; li.classList.add('gone');
      li.firstChild.textContent = `"${p.name}" eliminato`;
      li.lastChild.onclick = () => { if (was && !S.projectId) S.projectId = p.id; saver.put(store.keep(p.id, p.name, doc)); openProjects(); };
    };
    ul.appendChild(li);
  }
  if (bare.length) {
    const li = document.createElement('li');
    li.className = 'pcard gone';
    li.innerHTML = '<span></span><button>Toglili</button>';
    li.firstChild.textContent = bare.length === 1 ? 'E un prato rimasto vuoto' : `E ${bare.length} prati rimasti vuoti`;
    if (bare.length === 1) li.lastChild.textContent = 'Toglilo';
    li.lastChild.onclick = async () => {
      li.lastChild.disabled = true;
      try { for (const p of bare) { await saver.forget(p.id); await store.remove(p.id); } li.remove(); } catch { li.firstChild.textContent = 'La rete non risponde, riprova'; li.lastChild.disabled = false; }
    };
    ul.appendChild(li);
  }
  // the pictures come a few at a time, the names are there at once
  while (pics.length) {
    await new Promise((r) => setTimeout(r, 30));
    if (!here()) return;
    const some = pics.splice(0, 4);
    let got = new Map();
    try { got = pictures(view, some.map(([key, d]) => ({ key, doc: d, parts: d.parts, pulleys: d.pulleys, winches: d.winches, ropes: d.strings.filter((s) => !isRod(s)).map((s) => (s.loop && beltRoute(d, s)?.pts) || s.anchors.map((q) => anchorPos(d, q)).filter(Boolean).map((q) => [q.x, q.y, q.z])) }))); } catch (e) { console.warn(e); } // a name is enough
    for (const [key, , img] of some) if (got.has(key)) { img.src = got.get(key); img.className = ''; }
  }
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('projDialog').hidden) { e.preventDefault(); e.stopPropagation(); closeProjects(); } }, true);
$('projDialog').addEventListener('pointerdown', (e) => { if (e.target === $('projDialog')) closeProjects(); });

// ------------------------------------------------------------------ wiring
document.querySelectorAll('.tools button').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
$('btnUndo').onclick = undo;
$('btnRedo').onclick = redo;
$('btnPlay').onclick = startSim;
$('btnStop').onclick = stopSim;
$('btnPause').onclick = () => { S.paused = !S.paused; syncRunUI(); };
$('selSpeed').onchange = (e) => (S.speed = +e.target.value);
$('btnFront').onclick = () => view.frontView();
$('btnIso').onclick = () => view.isoView();
function toggleSchema() {
  const on = !view.schema;
  view.setSchema(on);
  $('btnSchema').setAttribute('aria-pressed', String(on));
  drawStrings();
}
$('btnSchema').onclick = toggleSchema;
$('btnProj').onclick = () => {
  const ortho = view.camera !== view.ortho;
  view.setOrthographic(ortho);
  $('btnProj').textContent = ortho ? 'Ortogonale' : 'Prospettiva';
};
$('chkGravity').onchange = (e) => {
  pushUndo();
  S.doc.settings.gravity = e.target.checked;
  commit();
  if (S.mode === 'run') { stopSim(); startSim(); }
};
$('btnExample').onclick = (e) => { e.stopPropagation(); $('exMenu').hidden = !$('exMenu').hidden; $('fileMenu').hidden = true; };
$('btnEx1').onclick = () => { newProject(fingerDemo(), 'Dito con elastici'); toast('Esempio caricato: premi Simula e muovi lo slider del verricello.'); };
$('btnEx2').onclick = () => { newProject(fingerBeltDemo(), 'Dito a cinghia'); toast('Esempio caricato: premi Simula e muovi lo slider del verricello.'); };
$('btnEx3').onclick = () => { newProject(armDemo(), 'Braccio con due servo'); toast('Esempio caricato: premi Simula e muovi gli slider dei due servo.'); };
$('btnFile').onclick = (e) => { e.stopPropagation(); $('fileMenu').hidden = !$('fileMenu').hidden; $('exMenu').hidden = true; };
document.addEventListener('click', () => { $('fileMenu').hidden = true; $('exMenu').hidden = true; });
$('btnNew').onclick = () => newProject();
$('btnImport').onclick = () => $('fileInput').click();
$('fileInput').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'RobotBuilder') throw new Error('not ours');
    newProject(data.doc || data, data.name || file.name.replace(/\.json$/i, ''));
    if (data.doc?.controls || data.controls) S.controls = data.doc?.controls || data.controls;
    markDirty();
  } catch { toast('Questo file non è un progetto RobotBuilder.'); }
};
$('btnExportJson').onclick = () => {
  const data = { app: 'RobotBuilder', version: 1, name: S.projectName, doc: { ...S.doc, controls: S.controls } };
  saveFile(slug(S.projectName) + '.json', JSON.stringify(data, null, 1), 'application/json');
};
$('btnExportMjcf').onclick = () => {
  try {
    const sim = simulate(S.doc);
    const xml = sim.xml;
    sim.dispose();
    saveFile(slug(S.projectName) + '.xml', xml, 'application/xml');
  } catch (e) { toast('Il modello non si compila: ' + String(e.message || e).split('\n')[0]); }
};
$('btnExportStl').onclick = exportStl;
$('btnBomCsv').onclick = () => saveFile(slug(S.projectName) + '-distinta.csv', '\ufeff' + bomCsv(bom(S.doc, S.preview?.lengths || {})), 'text/csv');
$('btnShowAll').onclick = () => { S.hidden.clear(); applyHidden(); };
$('chkCom').onchange = (e) => { S.showCom = e.target.checked; S.comLabel = null; updateCom(); };
$('projName').onchange = (e) => { S.projectName = e.target.value.trim() || 'Progetto senza nome'; markDirty(); };
$('btnProjects').onclick = openProjects;
$('projClose').onclick = closeProjects;
$('projNew').onclick = () => { newProject(); closeProjects(); if (S.world) { S.world.goHome(); S.world.play(); } };
$('wExample').onclick = () => { $('welcome').hidden = true; newProject(fingerDemo(), 'Dito con elastici'); };
$('wExample2').onclick = () => { $('welcome').hidden = true; newProject(fingerBeltDemo(), 'Dito a cinghia'); };
$('wExample3').onclick = () => { $('welcome').hidden = true; newProject(armDemo(), 'Braccio con due servo'); };
$('wEmpty').onclick = () => { $('welcome').hidden = true; setTool('block'); };
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'robotbuilder';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : darkQuery.matches;
const applyTheme = () => view.setTheme(isDark());
darkQuery.addEventListener('change', applyTheme);
new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
applyTheme();

// ------------------------------------------------------------------ the world: building from the inside
const EXAMPLES = [[fingerDemo, 'Dito con elastici'], [fingerBeltDemo, 'Dito a cinghia'], [armDemo, 'Braccio con due servo']];
const carry = createCarry({ S, view, hoverTarget, moveSet, moveItems, ensurePin, pushUndo, commit, toast, liftOnWheels });
const world = createWorld({
  carry, moveSet, clearGhost, store: () => store, hold: (doc) => { cancelDrafts(); return carry.hold(migrate(doc)); },
  S, view, $, toast, hoverTarget, ensurePin, setTool, setHover, select, updateGhost, onClick, blockCellAt, placeToy, pieceAt, startRim, pullRim, placeRim, rimCandidate, dragBlock, placeBlock, updateNodes,
  finishString, undoPoint, canTurn, turnDraft, closing: () => closes(targetToAnchor(S.hover, S.stringDraft?.kind)) && !!beltFrom(S.stringDraft.anchors), ringable: () => S.stringDraft?.anchors.length > 1 && !S.stringDraft.grow && !!beltFrom(S.stringDraft.anchors), beltTalk, beltRoute: (d, s) => beltRoute(d, s)?.pts, growString, wrapEnd, endHere, newPoint, leaning, refit, aimStrand, takeNode, updateNodeDrag, endNode, endNodeDrag, flipNode, pickNode, removeNode, anchorPos: (a) => anchorPos(S.doc, a), removeObject, servoCandidate, pushUndo, commit, undo, redo, startSim, stopSim, stopSeq, motors: motorList, PREFABS,
  newProject: (doc, name) => newProject(doc, name), openProjects, cancelDrafts, toggleSchema, example: (i) => newProject(EXAMPLES[i][0](), EXAMPLES[i][1]), challenge: openChallenge, restart,
  left: () => { setTool(S.doc.parts.length ? 'select' : 'block'); resetView(false); renderPanel(); schedulePreview(); if (!S.doc.parts.length) $('welcome').hidden = false; },
});
$('btnWorld').onclick = () => { $('welcome').hidden = true; if (S.tour) tourEnd(); world.enter(); };
$('wWorld').onclick = $('btnWorld').onclick;

// ------------------------------------------------------------------ main loop
let last = performance.now();
let labelT = 0;
// The next frame is asked for before anything else: whatever goes wrong in one, the game goes on.
function frame(now) {
  requestAnimationFrame(frame);
  try { advance(now); if (faults > 0) faults -= 0.02; } catch (e) { stumble(e); }
  try { view.render(); if (!S.world) cube.render(); } catch (e) { stumble(e); }
}
let faults = 0, told = 0;
function stumble(e) {
  if (!faults) console.error(e);
  faults++;
  try {
    if (S.mode === 'run') { stopSim(); toast('Qualcosa si è inceppato e ho fermato la prova. La tua macchina è a posto.'); return; }
    if (faults > 20 && !told) { told = 1; saveNow(); toast('Qualcosa si è inceppato. Ricarica la pagina: quello che hai costruito è salvato.'); }
    else if (faults === 3) { cancelDrafts(); view.rebuild(S.doc); }
  } catch { /* the next frame tries again */ }
}
// While a menu is open the world waits, as in any game.
const waiting = () => !!S.world && S.world.state !== 'play';
function advance(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  view.adapt(now - last, S.world?.state === 'play');
  last = now;
  if (S.tour) tourTick(now);
  if (S.mode === 'run' && S.sim) {
    if (!S.paused && !waiting()) {
      if (S.seq) stepSeq(dt * S.speed);
      S.sim.step(dt * S.speed, S.drag ? dragForce : null);
      if (S.sim.snaps.size > (S.snapsShown || 0)) reportSnaps();
    }
    view.applySimPose(S.sim);
    const { tensions } = drawStrings();
    $('simTime').textContent = fmt(S.sim.time, 2) + ' s';
    if (now - labelT > 120) {
      labelT = now;
      updateLiveReadouts();
      if (S.seq) syncSliders();
      if (S.showCom) updateCom();
      const labels = [];
      for (const s of S.doc.strings) {
        const line = view.stringLines.get(s.id);
        const pts = line?.userData.pts;
        if (!pts?.length) continue;
        const T = tensions[s.id] ?? 0;
        const motorized = s.anchors.some((a) => a.t === 'winch');
        if (isRod(s) || (!motorized && s.kind !== 'elastic' && s.id !== S.selected)) continue;
        if (S.world && T < 0.05) continue; // a loose string is there to be seen
        const mid = pts[Math.floor(pts.length / 2)];
        labels.push({ text: T < 0.005 ? 'lasco' : `${fmt(T, 2)} N`, pos: [mid[0], mid[1] - 4, mid[2]], cls: T < 0.005 ? 'slack' : T >= (s.fmaxRef ?? 10) * 0.98 ? 'warn' : '' });
      }
      if (S.drag?.point && !S.world) labels.push({ text: '✋', pos: [S.drag.target.x * 1000, S.drag.target.y * 1000, S.drag.target.z * 1000], cls: 'ghost' });
      if (S.showCom && S.comLabel) labels.push(S.comLabel);
      view.setLabels(labels);
      if (S.selected !== null) renderInspectorLive();
    }
  } else if (now - labelT > 100) {
    labelT = now;
    view.setLabels([...nodeLabels, ...ghostLabels, ...(S.measure?.b && S.measure.label ? [S.measure.label] : []), ...(S.showCom && S.comLabel ? [S.comLabel] : [])]);
  }
  if (S.world) world.tick(dt, now);
}
let inspT = 0;
function renderInspectorLive() {
  // refresh numbers without stealing focus from an input
  if (document.activeElement && $('inspector').contains(document.activeElement)) return;
  if (performance.now() - inspT < 400) return;
  inspT = performance.now();
  renderInspector();
}

// ------------------------------------------------------------------ boot
async function boot() {
  view.rebuild(S.doc);
  view.isoView(false);
  setTool('block');
  requestAnimationFrame(frame);
  try {
    await initPhysics();
  } catch (e) {
    cannotStart('Il motore fisico non si è caricato. Controlla la rete e ricarica la pagina. (' + (e.message || e) + ')');
    return;
  }
  $('loadingText').textContent = 'Apro il tuo progetto…';
  store = await openStore();
  saver.use(store);
  if (S.dirty) markDirty(); // built while everything was still loading
  let loaded = false;
  try {
    const lastId = lastProjectId();
    const list = await store.list();
    for (const it of list.behind || []) saver.put(it); // changes the server never got
    const pick = list.find((p) => p.id === lastId) || list[0];
    if (pick && !S.dirty) { const full = await store.load(pick.id); if (full) { loadProject(full); loaded = true; } }
  } catch { /* first run or offline */ }
  if (!loaded) { schedulePreview(); renderPanel(); }
  let mode = 'world';
  try { mode = localStorage.getItem('robotbuilder.mode') || 'world'; } catch { /* ignore */ }
  if (mode === 'world') world.enter(true); else if (!loaded) $('welcome').hidden = false;
  updateHint();
  // the first picture takes a moment: the curtain goes up when it is there
  requestAnimationFrame(() => requestAnimationFrame(() => $('loading').remove()));
}
boot();
window.__rb = { S, view, world, hoverTarget };

// Leaving, or just looking at something else (on a phone that may be the last we hear): save at once.
window.addEventListener('beforeunload', saveNow);
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
window.addEventListener('online', () => saver.retry());

