// Driving: what each wheel motor has to do so that the machine goes where you want. Nobody should
// have to know which motor turns which way: it is worked out from how they are mounted.
import { isSpin, shaftMembers, drives, shaftUnder, axleOf, mountOf, beltOf, pinMembers, meshes, fam, NVEC, partPose, qMul, qInv, qRot, vcross, vdot, vscale, vsub } from './model.js';

const UP = [0, 0, 1];
const flat = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l, 0]; };
// How a piece has turned since the test began.
const turned = (part, pose) => qMul(pose.quat, qInv(partPose(part).quat));

// Which way round the wheels of a motor go: 1 with it, -1 against it, as each pair of gears between them, or
// a crossed belt, turns the motion about. 0 if there are gears or belts but no wheel at the end of them.
function through(doc, m) {
  const start = shaftMembers(doc, m), pairs = meshes(doc), axles = doc.pins.filter((p) => p.type !== 'weld').map((p) => pinMembers(doc, p).map((q) => q.part).filter((p) => p?.wheel)), seen = new Map(start.map((p) => [p, 1])), queue = [...start];
  const belts = doc.strings.filter((s) => s.loop).map((s) => beltOf(doc, s)).filter(Boolean), pulleys = [...new Set(belts.flatMap((b) => b.wheels))], on = new Map(pulleys.map((w) => [w, axleOf(doc, w).wheels[0]]));
  const first = pulleys.filter((w) => shaftUnder(doc, w) === m || start.includes(mountOf(doc, w).part));
  if (!start.some((p) => p.gear) && (!first.length || start.some((p) => p.wheel))) return 1;
  for (const w of first) { seen.set(w, 1); queue.push(w); }
  while (queue.length) {
    const p = queue.shift(), s = seen.get(p);
    if (p.wheel && !p.gear) return s;
    const run = belts.flatMap((b) => { const i = b.wheels.indexOf(p); return i < 0 ? [] : b.wheels.map((w, k) => [w, s * b.S[i] * b.S[k]]); }), axle = on.get(p);
    const next = [...run, ...(axle ? [[axle, s]] : []), ...pulleys.filter((w) => on.get(w) === p).map((w) => [w, s]), ...axles.filter((l) => l.includes(p)).flat().map((q) => [q, s]), ...pairs.filter((l) => l.includes(p)).map(([a, b]) => [a === p ? b : a, -s])];
    for (const [q, v] of next) if (!seen.has(q)) { seen.set(q, v); queue.push(q); }
  }
  return 0;
}

// The wheel motors of a machine and which way each one pushes. `look` is where the driver faces:
// that way is forward. ids: the pieces of the machine. Null if nothing on it can roll.
export function steering(doc, pose, look, ids = null) {
  const list = [];
  for (const m of doc.parts) {
    if (!isSpin(m) || (ids && !ids.has(m.id)) || !drives(doc, m)) continue;
    const q = pose(m.id), axis = qRot(turned(m, q), vscale(NVEC[fam(m)], -(m.dir || 1)));
    const s = through(doc, m);
    if (Math.abs(axis[2]) > 0.7 || !s) continue; // lying on its side, or with no wheel to turn: it does not roll
    list.push({ id: m.id, roll: flat(vcross(vscale(axis, s), UP)), at: q.pos });
  }
  if (!list.length) return null;
  const line = list.reduce((a, b) => (Math.abs(vdot(b.roll, look)) > Math.abs(vdot(a.roll, look)) + 0.05 ? b : a)).roll;
  const fwd = vdot(line, look) < 0 ? vscale(line, -1) : line, right = vcross(fwd, UP);
  const mid = [0, 1, 2].map((k) => list.reduce((s, m) => s + m.at[k], 0) / list.length);
  return {
    fwd,
    wheels: list.map((m) => {
      const along = vdot(m.roll, fwd), off = vdot(vsub(m.at, mid), right) * 1000;
      return { id: m.id, sign: Math.abs(along) > 0.5 ? Math.sign(along) : 0, side: Math.abs(off) < 3 ? 0 : Math.sign(off) };
    }),
  };
}

// Percent for each motor. go: 1 forward, -1 back. turn: 1 right, -1 left. On the spot if not going.
export function mix(st, go, turn, power = 65) {
  const s = go < 0 ? -turn : turn;
  return st.wheels.map((m) => ({ id: m.id, v: m.sign * power * Math.max(-1, Math.min(1, go - m.side * s * (go ? 0.75 : 0.8))) || 0 }));
}
