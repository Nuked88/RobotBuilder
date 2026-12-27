// Document model and geometry helpers.
// Editor units are millimetres. World axes follow MuJoCo: x right, z up, y away from the viewer.
//
// Everything sits on a cubic lattice with an 8 mm pitch. A flat piece (beam, pin, pulley, winch,
// servo) belongs to a "family" n: the axis its holes run along.
//   n = 'y' (default): stands upright, holes point at the viewer
//   n = 'z': lies flat like on a table, holes point up
//   n = 'x': stands sideways, holes point right
// Inside its family a piece is described exactly as on a drawing: (x, z) in the plane, `layer`
// along the hole axis, `angle` in the plane. toWorld() turns that into world millimetres, so the
// whole planar logic (holes, pins, eyelets) is shared by the three families.
// Blocks are plain boxes of lattice cells with a hole through every cell along all three axes:
// they are what joins one family to another.

import { beltSenses, beltPath } from './belt.js';

export const P = 8;            // hole pitch (mm)
export const LAYER = 8;        // layer pitch (mm)
export const BEAM_W = 7.2;     // beam width and thickness (mm)
export const HOLE_R = 2.4;     // hole radius (mm)
export const FLOOR = { z: 4, x0: -440, x1: 440, y0: -600, y1: 280 }; // the ground: height, and the flat part to build on
const BOARD = { x0: -160, x1: 160, z0: 8, z1: 240 }; // the pegboard wall old designs hung from (see wallToStand)
export const EPS = 0.6;        // mm tolerance for "same hole"
export const GUIDE_R = 1.5;    // eyelet (cable guide) ring radius (mm)
export const GUIDE_OFF = BEAM_W / 2 + GUIDE_R - 0.2; // eyelet centre from the beam axis (mm)

export const PIN_TYPES = ['hinge', 'weld', 'servo'];
export const PIN_LABEL = { hinge: 'Perno liscio', weld: 'Perno a croce', servo: 'Perno motore' };
export const STRING_LABEL = { string: 'Filo', elastic: 'Elastico', spring: 'Molla', piston: 'Pistone' };
export const stringLabel = (s) => (s.loop ? 'Cinghia' : STRING_LABEL[s.kind]);
// Two kinds of string are not strings at all: they run straight between two points, and push as well as pull.
// A piston goes from `min` to `max` times the length it was built with.
export const RODS = { spring: { color: '#d8342c', stiffness: 150 }, piston: { color: '#f2b51c', force: 12, min: 0.65, max: 1.6, speed: 300 } };
export const isRod = (s) => !!RODS[s?.kind ?? s];
export const BEAM_COLORS = ['#d8342c', '#f2b51c', '#2a6fdb', '#3c9a4a', '#ee7a1a', '#8a4fd0', '#2b2f36'];
export const BLOCK_COLORS = ['#c9ced6', ...BEAM_COLORS];

// ---------------------------------------------------------------- standard parts
// Hobby servos, with the figures printed on their datasheets. body = [length, width, height] of
// the case (mm), shaft = distance of the output shaft from the end of the case along its length,
// torque in N*m (1 kg*cm = 0.0981 N*m), speed in degrees per second, mass in kg.
// `layers` is how many lattice layers the case takes under the horn.
const KGCM = 0.0980665;
export const SERVO_MODELS = {
  SG90: { name: 'SG90', kind: 'Micro, ingranaggi in plastica', body: [22.5, 12, 22.5], shaft: 5.3, layers: 3, torque: 1.8 * KGCM, kgcm: 1.8, speed: 600, range: 180, mass: 0.009, volt: '4,8 V', color: '#2f6fe0', top: '#2a5fc4' },
  MG90S: { name: 'MG90S', kind: 'Micro, ingranaggi in metallo', body: [22.8, 12.2, 22.5], shaft: 5.4, layers: 3, torque: 2.2 * KGCM, kgcm: 2.2, speed: 600, range: 180, mass: 0.0134, volt: '6 V', color: '#31343a', top: '#c9a23a' },
  MG996R: { name: 'MG996R', kind: 'Standard, ingranaggi in metallo', body: [40.7, 19.7, 38.5], shaft: 10.2, layers: 5, torque: 11 * KGCM, kgcm: 11, speed: 430, range: 180, mass: 0.055, volt: '6 V', color: '#24272c', top: '#3a3e45' },
  DS3218: { name: 'DS3218', kind: 'Standard digitale, 20 kg', body: [40, 20, 38.5], shaft: 10, layers: 5, torque: 20 * KGCM, kgcm: 20, speed: 375, range: 270, mass: 0.06, volt: '6,8 V', color: '#1d1f23', top: '#b3261e' },
  DS3235: { name: 'DS3235', kind: 'Standard digitale, 35 kg', body: [40, 20, 38.5], shaft: 10, layers: 5, torque: 35 * KGCM, kgcm: 35, speed: 460, range: 270, mass: 0.06, volt: '7,4 V', color: '#1d1f23', top: '#d98a14' },
  // gearmotors that go round and round, for wheels: `rpm` instead of a speed and a travel
  N20: { name: 'N20', kind: 'Motoriduttore piccolo 100:1, gira senza fine', spin: true, body: [12, 10, 25], shaft: 6, layers: 3, torque: 0.74 * KGCM, kgcm: 0.74, rpm: 130, mass: 0.0095, volt: '6 V', color: '#c9a23a', top: '#8d9299' },
  TT: { name: 'TT', kind: 'Motoriduttore giallo 1:48 dei kit di robotica, gira senza fine', spin: true, body: [70, 22, 18], shaft: 11, layers: 3, torque: 0.8 * KGCM, kgcm: 0.8, rpm: 200, mass: 0.0306, volt: '6 V', color: '#f0b51e', top: '#e8e2cf' },
};
export const SERVO_GAP = 1.5; // clearance between the top of the case and the horn layer (mm)
export const isSpin = (o) => !!servoSpec(o)?.spin; // a motor without end stops
export const motorName = (o) => (isSpin(o) ? 'Motore ' : 'Servo ') + o.model;
export const servoSpec = (o) => (o && o.model && SERVO_MODELS[o.model]) || null;
// Pulley sizes offered in the library (radius, mm).
export const PULLEY_SIZES = [[4, 'Ø 8'], [6, 'Ø 12'], [10, 'Ø 20'], [16, 'Ø 32'], [24, 'Ø 48']];

// Pull of a winch: its own setting, or what the chosen servo gives on the drum.
export function winchForce(w) {
  const sp = servoSpec(w);
  return sp ? sp.torque / (w.r / 1000) : (w.fmax ?? 10);
}

export const layerY = (L) => -L * LAYER;

export function emptyDoc() {
  return { app: 'RobotBuilder', version: 2, nextId: 1, parts: [], pins: [], pulleys: [], winches: [], strings: [], glue: [], settings: { gravity: true, noWall: true } };
}

export function newId(doc) { return doc.nextId++; }

export const rad = (deg) => (deg * Math.PI) / 180;
const r6 = (v) => Math.round(v * 1e6) / 1e6;

// ---------------------------------------------------------------- families
export const FAMILIES = ['y', 'z', 'x'];
export const NVEC = { y: [0, -1, 0], z: [0, 0, 1], x: [1, 0, 0] }; // direction layers grow
const UVEC = { y: [1, 0, 0], z: [1, 0, 0], x: [0, 1, 0] };          // in-plane "x"
const VVEC = { y: [0, 0, 1], z: [0, 1, 0], x: [0, 0, 1] };          // in-plane "z"
export const AXIS_INDEX = { x: 0, y: 1, z: 2 };
export const fam = (o) => (o && o.n) || 'y';
export const isBeam = (p) => !p.type || p.type === 'beam';
export const isBlock = (p) => p.type === 'block';
export const isServo = (p) => p.type === 'servo';

// Family coordinates -> world mm.
export function toWorld(n, x, z, layer) {
  const U = UVEC[n], V = VVEC[n], N = NVEC[n], w = layer * LAYER;
  return { x: U[0] * x + V[0] * z + N[0] * w, y: U[1] * x + V[1] * z + N[1] * w, z: U[2] * x + V[2] * z + N[2] * w };
}
// World mm (point or displacement) -> family coordinates; layer comes out as a real number.
export function toFam(n, p) {
  const U = UVEC[n], V = VVEC[n], N = NVEC[n];
  return { x: U[0] * p.x + U[1] * p.y + U[2] * p.z, z: V[0] * p.x + V[1] * p.y + V[2] * p.z, layer: (N[0] * p.x + N[1] * p.y + N[2] * p.z) / LAYER };
}
// In-plane direction (dx, dz) of a family as a world vector.
export function famDir(n, dx, dz) {
  const U = UVEC[n], V = VVEC[n];
  return [U[0] * dx + V[0] * dz, U[1] * dx + V[1] * dz, U[2] * dx + V[2] * dz];
}

// ---------------------------------------------------------------- small vector / quaternion kit ([w, x, y, z])
export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vscale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const arr = (p) => [p.x, p.y, p.z];
export const qInv = (q) => [q[0], -q[1], -q[2], -q[3]];
export function qMul(a, b) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}
export function qRot(q, v) {
  const u = [q[1], q[2], q[3]], s = q[0];
  const t = vscale(vcross(u, v), 2);
  return vadd(vadd(v, vscale(t, s)), vcross(u, t));
}
// Quaternion of the rotation whose matrix has columns X, Y, Z.
export function quatFromBasis(X, Y, Z) {
  const m00 = X[0], m10 = X[1], m20 = X[2], m01 = Y[0], m11 = Y[1], m21 = Y[2], m02 = Z[0], m12 = Z[1], m22 = Z[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [s / 4, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [(m21 - m12) / s, s / 4, (m01 + m10) / s, (m02 + m20) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m02 - m20) / s, (m01 + m10) / s, s / 4, (m12 + m21) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, s / 4]; }
  return q;
}

// Orientation of a flat piece: local x along its length (angle in the family plane), local -y along
// the direction its layers grow (times dir), local z to its left. On the wall this is the plain
// "rotate about y" of a beam.
export function famQuat(n, angle = 0, dir = 1) {
  const a = rad(angle);
  const d = famDir(n, Math.cos(a), Math.sin(a));
  const N = vscale(NVEC[n], dir);
  return quatFromBasis(d, vscale(N, -1), vcross(N, d));
}

// World pose of a part: {pos: [x, y, z] mm, quat}.
export function partPose(part) {
  if (isBlock(part)) return { pos: [...part.c], quat: [1, 0, 0, 0] };
  const n = fam(part);
  return { pos: arr(toWorld(n, part.x, part.z, part.layer)), quat: famQuat(n, part.angle || 0, isServo(part) ? (part.dir || 1) : 1) };
}
export function localToWorld(part, l) {
  const ps = partPose(part);
  const p = vadd(ps.pos, qRot(ps.quat, l));
  return { x: p[0], y: p[1], z: p[2] };
}
export function worldToLocal(part, p) {
  const ps = partPose(part);
  return qRot(qInv(ps.quat), vsub(arr(p), ps.pos));
}

// ---------------------------------------------------------------- beams
// Position of hole i of a beam in its family plane.
export function holePos(part, i) {
  const a = rad(part.angle);
  return { x: r6(part.x + i * P * Math.cos(a)), z: r6(part.z + i * P * Math.sin(a)) };
}
export function holeWorld(part, i) {
  const h = holePos(part, i);
  return toWorld(fam(part), h.x, h.z, part.layer);
}

// Cable guide (eyelet) beside hole i, on side +1 (left of the beam direction) or -1 (right).
export function guidePos(part, i, side) {
  const h = holePos(part, i), a = rad(part.angle);
  return { x: h.x - side * GUIDE_OFF * Math.sin(a), z: h.z + side * GUIDE_OFF * Math.cos(a) };
}
export function guideWorld(part, i, side) {
  const g = guidePos(part, i, side);
  return toWorld(fam(part), g.x, g.z, part.layer);
}

export function beamEnd(part) { return holePos(part, part.holes - 1); }

const lat = (v) => Math.abs(Math.round(v / P) * P - v) < EPS;

function onGrid(x, z) {
  return lat(x) && lat(z) && x >= BOARD.x0 - EPS && x <= BOARD.x1 + EPS && z >= BOARD.z0 - EPS && z <= BOARD.z1 + EPS;
}
// Point of the ground, in the coordinates of family 'z' (x, z = world x, y).
export function onFloor(x, y) {
  return lat(x) && lat(y) && x >= FLOOR.x0 - EPS && x <= FLOOR.x1 + EPS && y >= FLOOR.y0 - EPS && y <= FLOOR.y1 + EPS;
}

const near = (a, b) => Math.abs(a.x - b.x) < EPS && Math.abs(a.z - b.z) < EPS;

// Index of the hole of a beam at (x, z) of its plane, or -1.
export function holeIndexAt(part, x, z) {
  if (!isBeam(part)) return -1;
  const a = rad(part.angle);
  const dx = x - part.x, dz = z - part.z;
  const u = dx * Math.cos(a) + dz * Math.sin(a);
  const v = -dx * Math.sin(a) + dz * Math.cos(a);
  if (Math.abs(v) > EPS) return -1;
  const i = Math.round(u / P);
  if (i < 0 || i >= part.holes || Math.abs(u - i * P) > EPS) return -1;
  return i;
}

// ---------------------------------------------------------------- blocks and other solids
// A block is {c: centre of its first cell (world mm, on the lattice), s: cells along x, y, z}.
export function blockBox(b) {
  return { min: [b.c[0] - P / 2, b.c[1] - P / 2, b.c[2] - P / 2], max: [b.c[0] + (b.s[0] - 0.5) * P, b.c[1] + (b.s[1] - 0.5) * P, b.c[2] + (b.s[2] - 0.5) * P] };
}
// Round or slanted: no holes to hold anything.
export const smooth = (p) => p.toy === 'ball' || p.toy === 'skittle' || !!p.ramp;
function blockHas(b, w) {
  if (smooth(b)) return false;
  if (b.gear) return gearHoles(b).some((h) => ['x', 'y', 'z'].every((q, k) => Math.abs(w[q] - h[k]) < EPS));
  if (b.wheel) return ['x', 'y', 'z'].every((q, k) => Math.abs(w[q] - b.c[k] - ((b.s[k] - 1) * P) / 2) < EPS); // only the hub
  const p = [w.x, w.y, w.z];
  for (let k = 0; k < 3; k++) {
    if (!lat(p[k] - b.c[k])) return false;
    const i = Math.round((p[k] - b.c[k]) / P);
    if (i < 0 || i >= b.s[k]) return false;
  }
  return true;
}

// The case of a servo in its own frame: {c: centre, h: half sizes}. The shaft is at the origin,
// the case hangs behind the horn layer (local +y).
export function servoLocalBox(servo) {
  const sp = servoSpec(servo) || SERVO_MODELS.SG90;
  const y0 = LAYER / 2 + SERVO_GAP, y1 = LAYER / 2 + sp.layers * LAYER;
  return { c: [sp.body[0] / 2 - sp.shaft, (y0 + y1) / 2, 0], h: [sp.body[0] / 2, (y1 - y0) / 2, sp.body[1] / 2] };
}
export function servoBox(servo) {
  const b = servoLocalBox(servo), ps = partPose(servo);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const p = vadd(ps.pos, qRot(ps.quat, [b.c[0] + sx * b.h[0], b.c[1] + sy * b.h[1], b.c[2] + sz * b.h[2]]));
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  }
  return { min, max };
}
// Axis-aligned box of a solid part (block or servo case), or null for beams.
// How far a piece may dig into the grass (mm): the case of a small servo beside a block lying on
// the ground is 2 mm too tall, and nobody should have to care.
export const digs = (part) => (isServo(part) ? 2.5 : 0.5);
export function solidBox(part) {
  if (isBlock(part)) return blockBox(part);
  if (isServo(part)) return servoBox(part);
  return null;
}
// The same, but a servo takes up whole cells: its case is a little smaller than the lattice, and
// the shaft has to stay on it. What is left between the case and its neighbour gets filled with glue.
export function cellBox(part) {
  const b = solidBox(part);
  if (!b || !isServo(part)) return b;
  const at = (v, f) => f((v - P / 2) / P) * P + P / 2;
  return { min: b.min.map((v) => at(v + 0.3, Math.floor)), max: b.max.map((v) => at(v - 0.3, Math.ceil)) };
}
// Do two boxes share volume (more than `slack` mm on every axis)?
export function boxesOverlap(a, b, slack = 0.5) {
  for (let k = 0; k < 3; k++) if (Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) <= slack) return false;
  return true;
}
// Do two boxes touch face to face (or overlap)?
function boxesTouch(a, b) {
  let wide = 0;
  for (let k = 0; k < 3; k++) {
    const o = Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]);
    if (o < -0.9) return false;
    if (o > 1) wide++;
  }
  return wide >= 2;
}
const WALL_BOX = { min: [BOARD.x0 - P, -4, FLOOR.z], max: [BOARD.x1 + P, 4, BOARD.z1 + P] };

// What a servo drives: the parts with a hole on its shaft, in the horn layer or the one after.
export function shaftMembers(doc, servo) {
  const out = [], n = fam(servo), d = servo.dir || 1;
  for (const L of [servo.layer, servo.layer + d]) {
    const h = holeAt(doc, n, servo.x, servo.z, L);
    if (h && h.kind === 'part' && h.part.id !== servo.id && !out.includes(h.part)) out.push(h.part);
  }
  return out;
}
// Does a motor move anything at all? A pulley on its shaft counts.
export const drives = (doc, servo) => shaftMembers(doc, servo).length > 0 || [...doc.pulleys, ...doc.winches].some((w) => shaftUnder(doc, w) === servo);
// What a servo sits on: whatever has a hole right under its case, on the shaft axis.
export function servoMount(doc, servo) {
  const sp = servoSpec(servo) || SERVO_MODELS.SG90;
  return holeAt(doc, fam(servo), servo.x, servo.z, servo.layer - (servo.dir || 1) * (sp.layers + 1)) || { kind: 'world' };
}

// Where two pieces touch, whatever the way they are turned: {p: point, k: axis across the contact},
// or null. `b` can be 'G', the ground.
const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export function contact(a, b) {
  if (b !== 'G' && isBeam(b) && !isBeam(a)) return contact(b, a);
  const pts = [];
  const mean = (k) => (pts.length ? { p: [0, 1, 2].map((i) => pts.reduce((s, q) => s + q[i], 0) / pts.length), k } : null);
  const holes = (p) => Array.from({ length: p.holes }, (_, i) => arr(holeWorld(p, i)));
  const across = (v) => { const m = v.map(Math.abs); return m.indexOf(Math.max(...m)); };
  let k = 2;
  if (b === 'G') {
    if (!isBeam(a)) { const s = solidBox(a); return cellBox(a).min[2] <= FLOOR.z + 0.9 ? { p: [(s.min[0] + s.max[0]) / 2, (s.min[1] + s.max[1]) / 2, FLOOR.z], k, fill: gapBox(s, { min: [...s.min.slice(0, 2), FLOOR.z - 9], max: [...s.max.slice(0, 2), FLOOR.z] }, k) } : null; }
    for (const h of holes(a)) if (h[2] <= FLOOR.z + P / 2 + 1.2) pts.push([h[0], h[1], FLOOR.z]);
    return mean(k);
  }
  if (isBeam(b)) { // two beams: every hole of one against the line of the other
    for (const [u, v] of [[a, b], [b, a]]) {
      const p0 = arr(holeWorld(v, 0)), d = vsub(arr(holeWorld(v, v.holes - 1)), p0), L = vdot(d, d) || 1;
      for (const h of holes(u)) {
        const q = vadd(p0, vscale(d, clampTo(vdot(vsub(h, p0), d) / L, 0, 1))), w = vsub(h, q);
        if (Math.hypot(...w) <= P + 1) { pts.push(vscale(vadd(h, q), 0.5)); k = across(w); }
      }
    }
    return mean(k);
  }
  const box = cellBox(b);
  if (isBeam(a)) {
    for (const h of holes(a)) {
      const q = h.map((v, i) => clampTo(v, box.min[i], box.max[i])), w = vsub(h, q);
      if (Math.hypot(...w) <= P / 2 + 1.2) { pts.push(q); k = across(w); }
    }
    return mean(k);
  }
  const s = cellBox(a);
  if (!boxesTouch(s, box)) return null;
  const lo = s.min.map((v, i) => Math.max(v, box.min[i])), hi = s.max.map((v, i) => Math.min(v, box.max[i])), size = vsub(hi, lo);
  k = size.indexOf(Math.min(...size));
  return { p: vscale(vadd(lo, hi), 0.5), k, fill: gapBox(solidBox(a), solidBox(b), k) };
}
// What is empty between two solids facing each other across axis k, if it is more than a crack.
function gapBox(a, b, k) {
  const [u, v] = a.min[k] < b.min[k] ? [a, b] : [b, a];
  if (v.min[k] - u.max[k] < 0.8) return null;
  const min = [], max = [];
  for (let i = 0; i < 3; i++) { min[i] = i === k ? u.max[k] : Math.max(a.min[i], b.min[i]); max[i] = i === k ? v.min[k] : Math.min(a.max[i], b.max[i]); }
  return max.every((q, i) => q - min[i] > 0.5) ? { min, max } : null;
}
// Pieces glued by hand where no hole lines up (doc.glue, pairs of ids, 'G' = the ground). The glue
// holds as long as they touch, and gives way to a pin that lets them turn or to a servo shaft.
export function stuckPairs(doc) {
  if (!doc.glue?.length) return [];
  const byId = new Map(doc.parts.map((p) => [p.id, p])), key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`), free = new Set(), out = [];
  for (const pin of doc.pins) if (pin.type !== 'weld') { const m = pinMembers(doc, pin).map((q) => (q.kind === 'part' ? q.part.id : 'G')); for (const a of m) for (const b of m) free.add(key(a, b)); }
  for (const s of doc.parts) if (isServo(s)) for (const m of shaftMembers(doc, s)) free.add(key(s.id, m.id));
  for (const [a, b] of doc.glue) {
    const pa = byId.get(a), pb = b === 'G' ? 'G' : byId.get(b);
    if (!pa || !pb || free.has(key(a, b)) || pa.glue === false || pb.glue === false) continue;
    const at = contact(pa, pb);
    if (at) out.push({ a, b, ...at });
  }
  return out;
}

// Rigid joins that need no pin: solids (blocks, servo cases) stick to the solids and the
// ground they touch, and a servo to what it is mounted on. Pairs [a, b] of part ids, 'G' = fixed.
export function glueLinks(doc) {
  const out = stuckPairs(doc).map(({ a, b }) => [a, b]);
  const solids = doc.parts.filter((p) => !isBeam(p)).map((p) => ({ p, box: solidBox(p), glue: p.glue !== false }));
  for (let i = 0; i < solids.length; i++) {
    const a = solids[i];
    if (a.glue && a.box.min[2] <= FLOOR.z + 0.9) out.push([a.p.id, 'G']);
    if (isServo(a.p)) {
      const m = servoMount(doc, a.p);
      if (m.kind === 'part') out.push([a.p.id, m.part.id]);
      else if (m.kind === 'board') out.push([a.p.id, 'G']);
    }
    if (!a.glue) continue;
    for (let j = i + 1; j < solids.length; j++) {
      const b = solids[j];
      if (b.glue && boxesTouch(a.box, b.box)) out.push([a.p.id, b.p.id]);
    }
  }
  return out;
}

// ---------------------------------------------------------------- holes, pins, mounts
// What has a hole at (x, z) on layer L of family n:
// {kind:'board'} (the ground) | {kind:'part', part, i} | null. Blocks have i = -1.
export function holeAt(doc, n, x, z, L) {
  if (L === 0 && n === 'z' && onFloor(x, z)) return { kind: 'board' };
  let w = null;
  for (const part of doc.parts) {
    if (isBeam(part)) {
      if (fam(part) !== n || part.layer !== L) continue;
      const i = holeIndexAt(part, x, z);
      if (i >= 0) return { kind: 'part', part, i };
    } else if (isBlock(part)) {
      w ||= toWorld(n, x, z, L);
      if (blockHas(part, w)) return { kind: 'part', part, i: -1 };
    }
  }
  return null;
}

// Nearest layer on the far side of L (stepping by -sgn) with a hole at (x, z) that belongs to
// something other than `except`, or null.
export function layerBehind(doc, n, x, z, L, sgn = 1, except = null) {
  for (let k = 1; k <= 16; k++) {
    const h = holeAt(doc, n, x, z, L - sgn * k);
    if (h && !(h.kind === 'part' && h.part === except)) return L - sgn * k;
  }
  return null;
}

// Members joined by a pin: [{kind:'board'} | {kind:'part', part, i}] sorted by layer.
export function pinMembers(doc, pin) {
  const out = [], n = fam(pin);
  for (let L = pin.lo; L <= pin.hi; L++) {
    if (L === 0 && n === 'z' && onFloor(pin.x, pin.z)) { out.push({ kind: 'board', layer: 0 }); continue; }
    let w = null;
    for (const part of doc.parts) {
      if (isBeam(part)) {
        if (fam(part) !== n || part.layer !== L) continue;
        const i = holeIndexAt(part, pin.x, pin.z);
        if (i >= 0) out.push({ kind: 'part', part, i, layer: L });
      } else if (isBlock(part)) {
        w ||= toWorld(n, pin.x, pin.z, L);
        if (blockHas(part, w) && !out.some((m) => m.part === part)) out.push({ kind: 'part', part, i: -1, layer: L });
      }
    }
  }
  return out;
}

export function pinAt(doc, n, x, z, L) {
  return doc.pins.find((p) => fam(p) === n && near(p, { x, z }) && (L === undefined || (L >= p.lo && L <= p.hi))) || null;
}

// The thing a pulley/winch is mounted on (whatever has a hole right behind it).
export function mountOf(doc, item) {
  const h = holeAt(doc, fam(item), item.x, item.z, item.layer - (item.dir || 1));
  if (h) return h;
  const s = shaftUnder(doc, item);
  return s ? { kind: 'part', part: s, shaft: true } : { kind: 'world' };
}
// The motor whose shaft goes through this place, with nothing in between.
export const shaftUnder = (doc, item) => doc.parts.find((s) => isServo(s) && fam(s) === fam(item) && Math.abs(s.x - item.x) < EPS && Math.abs(s.z - item.z) < EPS && (item.layer === s.layer || item.layer === s.layer + (s.dir || 1)));
// A pulley or the drum of a winch, by its number.
export const wheelOf = (doc, id) => doc.pulleys.find((e) => e.id === id) || doc.winches.find((e) => e.id === id);
// How the drum of a winch goes round. null: as far as its string lets it, winding it in and letting it out.
// 'free': for as long as you like, as any motor does, because it drives a belt or has no string yet.
// 'shaft': with the motor it sits on, and so do its strings.
export function drumOf(doc, w) {
  if (mountOf(doc, w).shaft) return 'shaft';
  const own = doc.strings.filter((s) => s.anchors.some((a) => a.t === 'winch' && a.id === w.id));
  return !own.length || own.some((s) => s.loop) ? 'free' : null;
}
// What a pulley could turn with, best first: {servo} if it sits on a shaft, else the pieces on the same axle,
// wheels before the rest. What it does turn with when a belt pulls it, or nothing, is decided in mjcf.js.
export function axleOf(doc, w) {
  const m = mountOf(doc, w);
  if (m.shaft) return { servo: m.part, wheels: [], parts: [] };
  const n = fam(w), L = w.layer - (w.dir || 1), out = [];
  for (const pin of doc.pins) {
    if (pin.type === 'weld' || fam(pin) !== n || Math.abs(pin.x - w.x) > EPS || Math.abs(pin.z - w.z) > EPS || L < pin.lo || L > pin.hi) continue;
    const mem = pinMembers(doc, pin);
    if (mem.length > 1) for (const q of mem) if (q.part && !out.includes(q.part)) out.push(q.part);
  }
  if (m.part) for (const s of doc.parts) if (isServo(s) && fam(s) === n && Math.abs(s.x - w.x) < EPS && Math.abs(s.z - w.z) < EPS && shaftMembers(doc, s).includes(m.part) && !out.includes(m.part)) out.push(m.part);
  out.sort((a, b) => (b === m.part) - (a === m.part));
  return { servo: null, wheels: out.filter((p) => p.wheel), parts: out.filter((p) => !p.wheel) };
}
// Designs made when there was a pegboard wall behind everything: whatever hung from it now hangs
// from a real panel of blocks standing on the ground, in the same place, with the same holes.
export function wallToStand(doc) {
  if (doc.settings?.noWall) return doc;
  (doc.settings ||= {}).noWall = true;
  const pts = [], flatY = (o) => fam(o) === 'y';
  const add = (x, z) => { if (onGrid(x, z)) pts.push([Math.round(x / P) * P, Math.round(z / P) * P]); };
  for (const pin of doc.pins) if (flatY(pin) && pin.lo <= 0 && pin.hi >= 0) add(pin.x, pin.z);
  for (const w of [...doc.pulleys, ...doc.winches]) if (flatY(w) && w.layer - (w.dir || 1) === 0) add(w.x, w.z);
  for (const p of doc.parts) {
    if (isServo(p) && flatY(p) && p.layer - (p.dir || 1) * ((servoSpec(p) || SERVO_MODELS.SG90).layers + 1) === 0) add(p.x, p.z);
    if (isBeam(p) || p.glue === false) continue;
    const b = solidBox(p);
    if (!boxesTouch(b, WALL_BOX)) continue;
    for (const x of [b.min[0], b.max[0]]) for (const z of [b.min[2], b.max[2]]) add(Math.round((x + (x === b.min[0] ? 4 : -4)) / P) * P, Math.max(P, Math.round((z + (z === b.min[2] ? 4 : -4)) / P) * P));
  }
  for (const s of doc.strings) for (const a of s.anchors) if (a.t === 'board') add(a.x, a.z);
  if (!pts.length) return doc;
  const x0 = Math.min(...pts.map((q) => q[0])), x1 = Math.max(...pts.map((q) => q[0])), z1 = Math.max(...pts.map((q) => q[1]));
  const stand = { id: doc.nextId++, type: 'block', name: 'Sostegno', c: [x0, 0, P], s: [(x1 - x0) / P + 1, 1, z1 / P], color: BLOCK_COLORS[0] };
  doc.parts.push(stand);
  for (const s of doc.strings) s.anchors = s.anchors.map((a) => (a.t === 'board' ? { t: 'pt', part: stand.id, p: worldToLocal(stand, { x: a.x, y: -P / 2, z: a.z }).map((v) => +v.toFixed(3)) } : a));
  return doc;
}

export const wheelWorld = (w) => toWorld(fam(w), w.x, w.z, w.layer);

export function findById(doc, id) {
  for (const k of ['parts', 'pins', 'pulleys', 'winches', 'strings']) {
    const o = doc[k].find((e) => e.id === id);
    if (o) return { coll: k, obj: o };
  }
  return null;
}

// Where the end of a rod is bolted on: the nearest point of the piece it belongs to, in the frame of that
// piece, or on the ground.
export function footOf(doc, a) {
  const clip = (lo, hi) => a.p.map((v, k) => Math.min(hi[k], Math.max(lo[k], v)));
  if (a.t !== 'pt') return a.t === 'world' ? { at: [a.p[0], a.p[1], FLOOR.z] } : null;
  const p = doc.parts.find((q) => q.id === a.part), w = BEAM_W / 2;
  if (!p) return null;
  if (isBeam(p)) return { part: p.id, at: clip([-w, -w, -w], [(p.holes - 1) * P + w, w, w]) };
  if (isServo(p)) { const b = servoLocalBox(p); return { part: p.id, at: clip(b.c.map((v, k) => v - b.h[k]), b.c.map((v, k) => v + b.h[k])) }; }
  return { part: p.id, at: clip([-P / 2, -P / 2, -P / 2], p.s.map((n) => (n - 0.5) * P)) };
}
// World position (mm) of a string anchor.
export function anchorPos(doc, a) {
  if (a.t === 'hole' || a.t === 'guide' || a.t === 'pt') {
    const part = doc.parts.find((p) => p.id === a.part);
    if (!part) return null;
    if (a.t === 'pt') return localToWorld(part, a.p);
    if (!isBeam(part)) return null;
    return a.t === 'hole' ? holeWorld(part, a.i) : guideWorld(part, a.i, a.side);
  }
  if (a.t === 'board') return { x: a.x, y: -BEAM_W / 2, z: a.z };
  if (a.t === 'world') return { x: a.p[0], y: a.p[1], z: a.p[2] };
  if (a.t === 'pulley') {
    const p = doc.pulleys.find((e) => e.id === a.id);
    if (!p) return null;
    return toWorld(fam(p), p.x + a.sx * p.r, p.z + a.sz * p.r, p.layer);
  }
  if (a.t === 'winch') {
    const w = doc.winches.find((e) => e.id === a.id);
    return w ? toWorld(fam(w), w.x + (a.sx || 0) * w.r, w.z + (a.sz || 0) * w.r, w.layer) : null; // in a belt, where it bends round it
  }
  if (a.t === 'gap') { const g = gapOf(doc, a); return g && toWorld(g.n, g.p.x + g.u[0] * g.mid, g.p.z + g.u[1] * g.mid, g.p.layer); }
  return null;
}
// The space between two pulleys that face each other, for a string that goes through it: `lo` and `hi` say
// where it begins and ends (mm), from the middle of p along u, towards q. Null if there is no room.
export function gapOf(doc, { id, id2 }) {
  const p = doc.pulleys.find((e) => e.id === id), q = doc.pulleys.find((e) => e.id === id2);
  if (!p || !q || p === q || fam(p) !== fam(q) || Math.abs(p.layer - q.layer) > 0.5) return null;
  const x = q.x - p.x, z = q.z - p.z, D = Math.hypot(x, z), lo = p.r, hi = D - q.r;
  return hi - lo < 1.8 ? null : { p, q, n: fam(p), u: [x / D, z / D], D, lo, hi, mid: (lo + hi) / 2 };
}
// A string closed in a ring round its pulleys (`loop`): the pulleys, in order, with everything belt.js wants
// to know. Null if there are not two of them turning the same way.
export function beltOf(doc, s) {
  const wheels = s.anchors.map((a) => onRing(a) && wheelOf(doc, a.id));
  if (wheels.length < 2 || wheels.some((w) => !w || fam(w) !== fam(wheels[0])) || new Set(wheels).size < 2) return null;
  const C = wheels.map((w) => arr(wheelWorld(w))), R = wheels.map((w) => w.r), n = NVEC[fam(wheels[0])], S = beltSenses(C, n, R, s.anchors.map((a) => a.flip));
  return S && { wheels, C, R, n, S };
}
// Its way in the design (mm), as `pts`, and where the middle of each bend is.
export function beltRoute(doc, s) { const b = beltOf(doc, s); return b && beltPath(b.C, b.n, b.R, b.S); }
// Each point of a belt is the middle of its bend: that is where it is shown, and where you take it.
function fitBelt(doc, s) {
  const way = beltRoute(doc, s);
  if (way) s.anchors = s.anchors.map((a, i) => { const w = wheelOf(doc, a.id), q = toFam(fam(w), { x: way.pts[way.mid[i]][0], y: way.pts[way.mid[i]][1], z: way.pts[way.mid[i]][2] }), L = Math.hypot(q.x - w.x, q.z - w.z) || 1; return { ...a, sx: +((q.x - w.x) / L).toFixed(6), sz: +((q.z - w.z) / L).toFixed(6) }; });
  return !!way;
}
// What a belt can go round: pulleys, and the drums of winches, that drive it.
export const onRing = (a) => a?.t === 'pulley' || a?.t === 'winch';
// Points a string only goes by, where it cannot begin or end.
export const passing = (a) => a?.t === 'pulley' || a?.t === 'gap';

// Things to play with, not to build with: loose crates and balls (a block with `toy`).
export const TOYS = {
  crate: { name: 'Cassa', n: 3, mass: 12, color: '#b98147' },
  heavy: { name: 'Cassa pesante', n: 3, mass: 120, color: '#7d8894' },
  box: { name: 'Cassetta', n: 2, mass: 4, color: '#d9a860' },
  ball: { name: 'Palla', n: 3, mass: 8, color: '#e8492e' },
  skittle: { name: 'Birillo', n: 2, tall: 4, mass: 5, color: '#ffffff' },
};
export const toySize = (kind) => { const t = TOYS[kind]; return [t.n, t.n, t.tall || t.n]; };
export const toyPart = (kind, c, more = {}) => ({ type: 'block', toy: kind, c, s: toySize(kind), color: TOYS[kind].color, mass: TOYS[kind].mass, glue: false, ...more });

// An electromagnet: a plate that, switched on in a test, pulls loose things and holds them.
export const magnetPart = (c, s = [3, 3, 1]) => ({ type: 'block', magnet: true, c, s, color: '#c8372d', mass: 15 });
// A slope: half a box. It climbs towards `rise`, and `top` is the way its missing half was.
export const rampPart = (c, s, rise = [0, 1, 0], color = '#aeb8c4') => ({ type: 'block', ramp: { rise, top: [0, 0, 1] }, c, s, color });
// Its six corners from the middle of its first cell (mm): the four of the base, then the two of the edge up there.
export function rampCorners(p) {
  const { rise, top } = p.ramp, k = rise.findIndex(Boolean), t = top.findIndex(Boolean), w = 3 - k - t;
  const lo = () => -P / 2 + 0.05, hi = (a) => (p.s[a] - 0.5) * P - 0.05;
  const at = (r, h, side) => { const v = [0, 0, 0]; v[k] = (r ? rise[k] > 0 : rise[k] < 0) ? hi(k) : lo(k); v[t] = (h ? top[t] > 0 : top[t] < 0) ? hi(t) : lo(t); v[w] = side ? hi(w) : lo(w); return v; };
  return [at(0, 0, 0), at(0, 0, 1), at(1, 0, 0), at(1, 0, 1), at(1, 1, 0), at(1, 1, 1)];
}
// The same slope as a flight of low steps, for whoever walks on it: boxes in world mm.
export function rampSteps(p, n = 0) {
  const { rise, top } = p.ramp, b = blockBox(p), k = rise.findIndex(Boolean), t = top.findIndex(Boolean), L = b.max[k] - b.min[k], H = b.max[t] - b.min[t];
  n ||= Math.max(2, Math.ceil(Math.max(L, H) / 5));
  return Array.from({ length: n }, (_, i) => {
    const min = [...b.min], max = [...b.max], h = (H * (i + 0.5)) / n;
    if (rise[k] > 0) { min[k] = b.min[k] + (L * i) / n; max[k] = min[k] + L / n; } else { max[k] = b.max[k] - (L * i) / n; min[k] = max[k] - L / n; }
    if (top[t] > 0) max[t] = b.min[t] + h; else min[t] = b.max[t] - h;
    return { min, max };
  });
}
// Blocks that are one thing, not a pile of cells you can chip away at.
export const onePiece = (p) => !!(p.toy || p.wheel || p.magnet || p.ramp);
// Wheels that roll on the ground: a block with `wheel`, one cell thick across its axle, held by its hub.
export const WHEELS = { 3: 'Ø 24', 5: 'Ø 40', 7: 'Ø 56', 9: 'Ø 72', 11: 'Ø 88' };
export const wheelAxis = (w) => w.s.indexOf(1);
export const hubOf = (w) => w.c.map((v, k) => v + ((w.s[k] - 1) * P) / 2);
// The wheel of n cells whose hub is at (x, z) of a layer.
export function wheelAt(n, x, z, layer, size) {
  const h = arr(toWorld(n, x, z, layer)), s = [size, size, size], k = AXIS_INDEX[n];
  s[k] = 1;
  return { type: 'block', wheel: true, c: h.map((v, i) => Math.round((v - ((s[i] - 1) * P) / 2) * 1000) / 1000), s, color: '#f2b51c', glue: false };
}
// Gears are wheels with teeth, one tooth every 3.14 mm of rim, so any two of them mesh when their rims
// touch: n cells across, 8n teeth. An even n keeps that distance on the holes, whatever the two sizes.
export const GEARS = { 2: '16 denti', 4: '32 denti', 6: '48 denti', 8: '64 denti' };
export const gearAt = (n, x, z, layer, size) => ({ ...wheelAt(n, x, z, layer, size), gear: true, color: '#d9a03a' });
export const rimSize = (p) => Math.max(...p.s);
// The holes of a gear (world mm): the hub, and a cross of others around it to move something back and forth.
export function gearHoles(g) {
  const hub = hubOf(g), k = wheelAxis(g), far = rimSize(g) / 2 - 1, out = [hub];
  for (let i = 1; i <= far; i++) for (const a of [0, 1, 2]) if (a !== k) for (const d of [i, -i]) { const q = hub.slice(); q[a] += d * P; out.push(q); }
  return out;
}
// Do two gears mesh? Same plane, and as far apart as their two radii.
export function meshing(a, b) {
  const k = wheelAxis(a), u = hubOf(a), v = hubOf(b);
  return k === wheelAxis(b) && Math.abs(u[k] - v[k]) < 1 && Math.abs(Math.hypot(...vsub(u, v)) - ((rimSize(a) + rimSize(b)) * P) / 2) < 0.7;
}
export function meshes(doc) {
  const g = doc.parts.filter((p) => p.gear), out = [];
  for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if (meshing(g[i], g[j])) out.push([g[i], g[j]]);
  return out;
}
// How far each gear is turned (rad), so that the teeth of one meet the gaps of the next.
export function gearPhases(doc) {
  const out = new Map(), pairs = meshes(doc), at = (k, d) => (k === 1 ? Math.atan2(d[2], d[0]) : k === 2 ? Math.atan2(-d[1], d[0]) : Math.atan2(d[2], d[1])), part = (v) => v - Math.floor(v), T = Math.PI * 2;
  for (const g of doc.parts) {
    if (!g.gear || out.has(g.id)) continue;
    out.set(g.id, 0);
    const queue = [g];
    while (queue.length) {
      const a = queue.shift();
      for (const m of pairs) {
        const b = m[0] === a ? m[1] : m[1] === a ? m[0] : null;
        if (!b || out.has(b.id)) continue;
        const an = at(wheelAxis(a), vsub(hubOf(b), hubOf(a))), f = part(((an - out.get(a.id)) * rimSize(a) * 8) / T);
        out.set(b.id, an + Math.PI - ((0.5 - f) * T) / (rimSize(b) * 8));
        queue.push(b);
      }
    }
  }
  return out;
}
export function partLabel(part) {
  if (part.gear) return `Ingranaggio, ${GEARS[rimSize(part)] || ''}`;
  if (part.wheel) return `Ruota ${WHEELS[Math.max(...part.s)] || ''}`.trim();
  if (part.toy) return TOYS[part.toy]?.name || 'Oggetto';
  if (part.magnet) return 'Calamita';
  if (part.ramp) return 'Rampa';
  if (isBlock(part)) return `Blocco ${part.s.join('×')}`;
  if (isServo(part)) return motorName(part);
  return `Trave da ${part.holes} fori`;
}

// Move anything (part, pin, pulley, winch) by a world displacement d = [dx, dy, dz] in whole cells.
export function shiftItem(o, d) {
  if (o.c) { o.c = [o.c[0] + d[0], o.c[1] + d[1], o.c[2] + d[2]]; return; }
  const f = toFam(fam(o), { x: d[0], y: d[1], z: d[2] });
  o.x = r6(o.x + f.x); o.z = r6(o.z + f.z);
  const dl = Math.round(f.layer);
  if (o.lo !== undefined) { o.lo += dl; o.hi += dl; } else o.layer += dl;
}

// Remove everything that depended on deleted objects.
export function prune(doc) {
  const byId = new Map(doc.parts.map((p) => [p.id, p]));
  const pulIds = new Set(doc.pulleys.map((p) => p.id));
  const winIds = new Set(doc.winches.map((p) => p.id));
  for (const s of doc.strings) {
    s.anchors = s.anchors.filter((a) => {
      if (a.t === 'hole' || a.t === 'guide') { const p = byId.get(a.part); return !!p && isBeam(p) && a.i < p.holes; }
      if (a.t === 'pt') return byId.has(a.part);
      return a.t === 'board' || a.t === 'world' || (a.t === 'pulley' && pulIds.has(a.id)) || (a.t === 'gap' && !!gapOf(doc, a)) || (a.t === 'winch' && winIds.has(a.id));
    });
    if (s.loop) { // a belt has no ends: as long as two pulleys are left it holds
      s.anchors = s.anchors.filter((a, i, l) => onRing(a) && !(l.length > 1 && l[(i + 1) % l.length].id === a.id));
      if (!fitBelt(doc, s)) s.anchors = [];
      continue;
    }
    // a string cannot start or end on a pulley
    while (passing(s.anchors[0])) s.anchors.shift();
    while (passing(s.anchors[s.anchors.length - 1])) s.anchors.pop();
  }
  doc.strings = doc.strings.filter((s) => s.anchors.length >= 2);
  doc.pins = doc.pins.filter((p) => pinMembers(doc, p).length > 0);
  if (doc.glue?.length) { // only what still touches: glue does not come back when a piece returns
    const on = new Set(stuckPairs(doc).map(({ a, b }) => `${a}|${b}`));
    doc.glue = doc.glue.filter(([a, b]) => on.has(`${a}|${b}`));
  }
}

// World bounding box of the whole design: {min, max} or null when empty.
export function docBounds(doc) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const add = (p, r = 4) => { const q = arr(p); for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], q[k] - r); max[k] = Math.max(max[k], q[k] + r); } };
  for (const p of doc.parts) {
    if (isBeam(p)) { add(holeWorld(p, 0)); add(holeWorld(p, p.holes - 1)); }
    else { const b = solidBox(p); add({ x: b.min[0], y: b.min[1], z: b.min[2] }, 0); add({ x: b.max[0], y: b.max[1], z: b.max[2] }, 0); }
  }
  for (const w of [...doc.winches, ...doc.pulleys]) add(wheelWorld(w), w.r);
  return min[0] === Infinity ? null : { min, max };
}
