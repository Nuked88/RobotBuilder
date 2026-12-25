// Picking a piece up and putting it down: it follows where you look and lies against whatever is
// there, the way it would if you had just taken it from the shelf. One click takes it, one leaves
// it. A beam, a servo or a wheel turns by itself to fit the hole you point at; blocks and whole
// machines stand on the face you point at.
import {
  P, FLOOR, EPS, fam, isBeam, isBlock, isServo, toWorld, NVEC, SERVO_MODELS, servoSpec, holePos, holeWorld, holeIndexAt, holeAt, shiftItem, docBounds,
  solidBox, boxesOverlap, pinMembers, wheelWorld, rad,
} from './model.js';
import { cloneItems, rotateItems, xfShift } from './ops.js';

const r6 = (v) => Math.round(v * 1e6) / 1e6 || 0;
const snapP = (v) => Math.round(v / P) * P;
const tag = (o, n) => { if (n === 'y') delete o.n; else o.n = n; };
const COLLS = ['parts', 'pins', 'pulleys', 'winches'];

export function createCarry({ S, view, hoverTarget, moveSet, moveItems, ensurePin, pushUndo, commit, toast }) {
  let C = null;
  const restore = () => C.items.forEach((o, k) => { for (const q of Object.keys(o)) delete o[q]; Object.assign(o, JSON.parse(C.orig[k])); });
  const boundsNow = () => docBounds({ parts: C.parts, pulleys: C.wheels, winches: [] });
  const holds = (pin, a, b) => { const m = pinMembers(S.doc, pin); return m.some((q) => q.part === a) && m.some((q) => (b ? q.part === b : q.kind === 'board')); };

  // id: what you point at. whole: with everything attached to it. copy: a duplicate, the original stays.
  function start(id, { whole = false, copy = false, point = null } = {}) {
    const f = COLLS.map((k) => S.doc[k].find((o) => o.id === id)).find(Boolean);
    if (!f || S.doc.pins.includes(f)) return false;
    pushUndo();
    const doc = S.doc, isPart = doc.parts.includes(f);
    let items = whole && isPart ? moveSet(id, true) : moveItems([id]).filter((o) => o.lo === undefined);
    let main = f;
    if (copy) {
      const first = doc.nextId, ids = items.filter((o) => o.lo === undefined).map((o) => o.id), at = ids.indexOf(id);
      const made = cloneItems(doc, ids, xfShift([0, 0, 0]));
      items = COLLS.flatMap((k) => doc[k].filter((o) => o.id >= first));
      // copies come out in document order, kind by kind, like the originals
      const order = COLLS.filter((k) => k !== 'pins').flatMap((k) => doc[k].filter((o) => ids.includes(o.id) && o.id < first)).map((o) => o.id);
      main = items.find((o) => o.id === made[at < 0 ? 0 : order.indexOf(id)]) || items[0];
      if (!whole) { doc.pins = doc.pins.filter((o) => o.id < first); items = items.filter((o) => o.lo === undefined); }
    }
    const set = new Set(items), ids = new Set(items.map((o) => o.id));
    const kind = !doc.parts.includes(main) ? 'wheel' : whole && items.filter((o) => doc.parts.includes(o)).length > 1 ? 'group' : isBeam(main) ? 'beam' : isServo(main) ? 'servo' : 'group';
    C = {
      main, items, ids, kind, copy, whole, turn: 0, bad: false, key: '', socket: null, onto: null,
      parts: items.filter((o) => doc.parts.includes(o)), wheels: items.filter((o) => doc.pulleys.includes(o) || doc.winches.includes(o)),
      orig: items.map((o) => JSON.stringify(o)),
      held: copy ? [] : doc.pins.filter((p) => !set.has(p) && pinMembers(doc, p).some((m) => m.part && ids.has(m.part.id))),
      dist: point ? point.distanceTo(view.camera.position) : 90,
    };
    // the spot you hold it by: a hole, a cell, or the centre
    const near = (list) => list.reduce((a, b) => (point && Math.hypot(b.x - point.x, b.y - point.y, b.z - point.z) < Math.hypot(a.x - point.x, a.y - point.y, a.z - point.z) ? b : a));
    if (kind === 'wheel') C.a0 = wheelWorld(main);
    else if (isBeam(main)) { const l = Array.from({ length: main.holes }, (_, i) => ({ ...holeWorld(main, i), i })); C.a0 = near(l); C.gi = C.a0.i; }
    else if (isBlock(main)) C.a0 = point ? Object.fromEntries(['x', 'y', 'z'].map((q, k) => [q, main.c[k] + Math.min(main.s[k] - 1, Math.max(0, Math.round((point[q] - main.c[k]) / P))) * P])) : { x: main.c[0], y: main.c[1], z: main.c[2] };
    else C.a0 = toWorld(fam(main), main.x, main.z, main.layer);
    C.a0 = { x: snapP(C.a0.x), y: snapP(C.a0.y), z: snapP(C.a0.z) };
    C.b0 = boundsNow();
    C.wheelHole = kind === 'beam' ? C.wheels.map((w) => holeIndexAt(main, w.x, w.z)) : [];
    S.carry = C; view.skip = ids;
    paint();
    return true;
  }

  function paint() { for (const id of C.ids) view.setHighlight(id, true, C.bad ? 0xd8342c : 0x3a6fd8); }

  // Lay a single beam, servo or wheel on a socket.
  function seat(h) {
    const o = C.main, L = h.layer + h.sgn;
    if (C.kind === 'wheel') { tag(o, h.n); o.x = h.x; o.z = h.z; o.layer = L; if (h.sgn < 0) o.dir = -1; else delete o.dir; return; }
    if (C.kind === 'servo') {
      tag(o, h.n); o.x = h.x; o.z = h.z; o.angle = (((o.angle || 0) + C.turn) % 360 + 360) % 360;
      o.layer = h.layer + h.sgn * ((servoSpec(o) || SERVO_MODELS.SG90).layers + 1);
      if (h.sgn < 0) o.dir = -1; else delete o.dir;
      return;
    }
    tag(o, h.n); o.angle = turned(o.angle); o.layer = L;
    o.x = r6(h.x - C.gi * P * Math.cos(rad(o.angle))); o.z = r6(h.z - C.gi * P * Math.sin(rad(o.angle)));
    C.wheels.forEach((w, k) => { const q = holePos(o, Math.max(0, C.wheelHole[k])); tag(w, h.n); w.x = q.x; w.z = q.z; w.layer = L + h.sgn; if (h.sgn < 0) w.dir = -1; else delete w.dir; });
  }
  const turned = (a) => ((((+a || 0) + C.turn + 180) % 360) + 360) % 360 - 180;

  function update(sx, sy) {
    if (!C) return;
    const s = view.pickSurface(sx, sy), beam = C.kind === 'beam', free = C.kind === 'group';
    const h = hoverTarget(sx, sy, { shafts: beam || free });
    const key = JSON.stringify([h && [h.n, h.x, h.z, h.layer, h.sgn, h.t], h ? 0 : s.point ? [snapP(s.point.x), snapP(s.point.y), snapP(s.point.z), s.id] : [s.ray.direction, s.ray.origin].flatMap((v) => v.toArray().map((q) => Math.round(q * 40))), C.turn, C.rev]);
    if (key === C.key) return;
    C.key = key; C.socket = h; C.onto = h ? h.part || h.servo || null : S.doc.parts.find((p) => p.id === s.id) || null;
    restore();
    if (h && !free) seat(h);
    else {
      let t, k = -1, sgn = 1, face = 0;
      if (h) { // the face around the socket
        t = toWorld(h.n, h.x, h.z, h.layer); k = { x: 0, y: 1, z: 2 }[h.n]; sgn = h.sgn * NVEC[h.n][k];
        face = [t.x, t.y, t.z][k] + sgn * P / 2;
      } else if (s.point) {
        const n = [s.normal.x, s.normal.y, s.normal.z], a = n.map(Math.abs);
        t = s.point; k = a.indexOf(Math.max(...a)); sgn = Math.sign(n[k]) || 1; face = [t.x, t.y, t.z][k];
      } else t = s.ray.origin.clone().addScaledVector(s.ray.direction, Math.min(200, Math.max(40, C.dist)));
      if (C.kind === 'beam') { const a = C.main.angle; if (C.turn) { const q = holePos(C.main, C.gi); C.main.angle = turned(a); C.main.x = r6(q.x - C.gi * P * Math.cos(rad(C.main.angle))); C.main.z = r6(q.z - C.gi * P * Math.sin(rad(C.main.angle))); C.wheels.forEach((w, i) => { const r = holePos(C.main, Math.max(0, C.wheelHole[i])); w.x = r.x; w.z = r.z; }); } }
      if (C.kind === 'servo') C.main.angle = (((C.main.angle || 0) + C.turn) % 360 + 360) % 360;
      const b = boundsNow() || C.b0, a0 = [C.a0.x, C.a0.y, C.a0.z];
      const d = [t.x, t.y, t.z].map((v, i) => (i === k ? snapP(face - (sgn > 0 ? b.min[i] : b.max[i])) : snapP(v - a0[i])));
      if (b.min[2] + d[2] < FLOOR.z - 0.5) d[2] = snapP(FLOOR.z - b.min[2]);
      for (const o of C.items) shiftItem(o, d);
    }
    C.bad = collides() || (C.kind === 'wheel' && !h);
    view.rebuild(S.doc);
    paint();
  }

  function collides() {
    const others = S.doc.parts.filter((p) => !C.ids.has(p.id)), boxes = others.filter((p) => !isBeam(p)).map(solidBox);
    const inBox = (w, b) => ['x', 'y', 'z'].every((q, k) => w[q] > b.min[k] + 0.5 && w[q] < b.max[k] - 0.5);
    for (const p of C.parts) {
      if (isBeam(p)) {
        for (let i = 0; i < p.holes; i++) {
          const w = holeWorld(p, i);
          if (w.z < FLOOR.z || boxes.some((b) => inBox(w, b))) return true;
        }
      } else {
        const b = solidBox(p);
        if (b.min[2] < FLOOR.z - 0.5 || boxes.some((q) => boxesOverlap(b, q))) return true;
        for (const q of others) if (isBeam(q)) for (let i = 0; i < q.holes; i++) if (inBox(holeWorld(q, i), b)) return true;
      }
    }
    return false;
  }

  // Quarter turns, or eighths for a beam. tip: over sideways instead of round on the spot.
  function turn(dir, tip, fine) {
    if (!C) return;
    if (C.kind === 'beam') C.turn += dir * (fine ? 15 : 45);
    else if (C.kind === 'servo') C.turn += dir * 90;
    else if (C.kind === 'group') {
      restore();
      if (rotateItems(S.doc, C.items, tip ? 0 : 2, dir * 90, [C.a0.x, C.a0.y, C.a0.z])) { C.orig = C.items.map((o) => JSON.stringify(o)); C.b0 = boundsNow(); C.rev = (C.rev || 0) + 1; } else restore();
    }
    C.key = '';
  }

  // A pin through the first hole two pieces share, nearest to a point. True if they are held now.
  function pinTogether(a, b, near) {
    if (S.doc.pins.some((p) => holds(p, a, b))) return true;
    let best = null;
    for (const [beam, o] of [[a, b], [b, a]]) {
      if (!isBeam(beam) || isServo(o)) continue;
      const n = fam(beam);
      for (let i = 0; i < beam.holes; i++) for (const s of [-1, 1]) {
        const q = holePos(beam, i), L = beam.layer + s;
        if (holeAt({ parts: [o] }, n, q.x, q.z, L)?.part !== o) continue;
        const w = toWorld(n, q.x, q.z, L), d = near ? Math.hypot(w.x - near.x, w.y - near.y, w.z - near.z) : 0;
        if (!best || d < best.d) best = { d, n, x: q.x, z: q.z, lo: Math.min(L, beam.layer), hi: Math.max(L, beam.layer) };
      }
    }
    if (!best) return false;
    ensurePin(best.n, best.x, best.z, best.lo, best.hi, 'weld');
    return true;
  }

  // Leave it here. False if it cannot stay (and you keep holding it).
  function drop() {
    if (!C) return false;
    if (C.bad) { toast(C.kind === 'wheel' ? 'Va montata su un foro: guarda un foro libero.' : 'Qui non ci sta: c\'è già un altro pezzo.'); return false; }
    const { socket: h, onto, kind, main, parts, held } = C, doc = S.doc;
    if (onto && !C.ids.has(onto.id)) {
      const at = h ? toWorld(h.n, h.x, h.z, h.layer) : null;
      for (const p of parts) if ((isBeam(p) || isBeam(onto)) && pinTogether(p, onto, at)) break;
    } else if (h?.t === 'floor' && kind === 'beam' && !doc.pins.some((p) => holds(p, main, null))) ensurePin('z', h.x, h.z, 0, 1, 'weld');
    // pins it has come off, and that now hold nothing, go away
    const loose = new Set(held.filter((p) => pinMembers(doc, p).length < 2));
    doc.pins = doc.pins.filter((p) => !loose.has(p));
    finish();
    commit();
    return true;
  }
  function finish() { for (const id of C.ids) view.setHighlight(id, false); C = null; S.carry = null; view.skip = null; }
  function cancel() {
    if (!C) return false;
    finish();
    S.doc = JSON.parse(S.undo.pop());
    commit();
    return true;
  }
  return { start, update, turn, drop, cancel, pinTogether };
}
