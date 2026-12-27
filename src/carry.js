// Picking a piece up, turning it and putting it down, the way building games with physics do it.
// It follows where you look and lies against whatever is there; one click takes it, one leaves
// it, and it sticks to what it touches: with a pin where two holes line up, with glue elsewhere.
// Taking it does not move it: it stays where it is until you look elsewhere, and then goes from
// there, held by the spot it rested on, which slides under the crosshair as you go.
// Until you turn it, a beam, a servo or a wheel turns by itself to fit the hole you point at.
// Once you have turned it, it stays the way you want it and sticks however it lies.
import {
  P, FLOOR, AXIS_INDEX, fam, isBeam, isBlock, isServo, toWorld, NVEC, SERVO_MODELS, servoSpec, holePos, holeWorld, holeIndexAt, holeAt, shiftItem,
  docBounds, solidBox, digs, cellBox, boxesOverlap, pinMembers, shaftMembers, glueLinks, contact, wheelWorld, rad, wheelAt, mountOf,
} from './model.js';
import { carriedBy, cloneItems, merge, rotateItems, withDependents, xfShift } from './ops.js';

const r6 = (v) => Math.round(v * 1e6) / 1e6 || 0;
const snapP = (v) => Math.round(v / P) * P;
const xyz = (p) => [p.x, p.y, p.z];
const tag = (o, n) => { if (n === 'y') delete o.n; else o.n = n; };
const COLLS = ['parts', 'pins', 'pulleys', 'winches'];
// where to look for room when a piece is turned on the spot: the nearest places first, then higher up
const NEARBY = (() => {
  const out = [];
  for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) for (let z = -3; z <= 3; z++) out.push([x, y, z]);
  for (let z = 4; z <= 24; z++) out.push([0, 0, z]);
  return out.map((d) => ({ d: d.map((v) => v * P), far: Math.hypot(...d) })).sort((a, b) => a.far - b.far);
})();

export function createCarry({ S, view, hoverTarget, moveSet, moveItems, ensurePin, pushUndo, commit, toast, liftOnWheels }) {
  let C = null;
  const keep = () => { C.orig = C.items.map((o) => JSON.stringify(o)); };
  const restore = () => C.items.forEach((o, k) => { for (const q of Object.keys(o)) delete o[q]; Object.assign(o, JSON.parse(C.orig[k])); });
  // the room everything held takes, in whole cells
  function boundsNow() {
    const b = docBounds({ parts: C.parts, pulleys: C.wheels, winches: [] });
    for (const p of C.parts) if (isServo(p)) { const c = cellBox(p); b.min = b.min.map((v, k) => Math.min(v, c.min[k])); b.max = b.max.map((v, k) => Math.max(v, c.max[k])); }
    return b;
  }
  const holds = (pin, a, b) => { const m = pinMembers(S.doc, pin); return m.some((q) => q.part === a) && m.some((q) => (b ? q.part === b : q.kind === 'board')); };

  // id: what you point at. whole: with everything attached to it. copy: a duplicate, the original stays.
  function start(id, { whole = false, copy = false, point = null, undo = true, all = null, eye = null } = {}) {
    const f = COLLS.map((k) => S.doc[k].find((o) => o.id === id)).find(Boolean);
    if (!f || S.doc.pins.includes(f)) return false;
    if (f.fixed || (whole && S.doc.parts.includes(f) && moveSet(id, true).some((o) => o.fixed))) { toast(f.fixed ? 'Questo fa parte della sfida, resta dov\'è.' : 'La macchina è attaccata a un pezzo della sfida, che non si sposta: prendi i pezzi uno alla volta.'); return false; }
    if (undo) pushUndo();
    const doc = S.doc, isPart = doc.parts.includes(f);
    // a servo comes with what turns on its shaft
    let items = all || (whole && isPart) ? all || moveSet(id, true) : moveItems(isServo(f) ? [id, ...carriedBy(doc, f)] : [id]);
    let main = f;
    const inner = (pin) => pinMembers(doc, pin).filter((m) => m.kind === 'part' && items.includes(m.part)).length > 1;
    if (!whole) items = items.filter((o) => o.lo === undefined || inner(o));
    if (copy) {
      const first = doc.nextId, ids = items.filter((o) => o.lo === undefined).map((o) => o.id), at = ids.indexOf(id);
      const pins = withDependents(doc, ids).pins.map((p) => whole || inner(p));
      const made = cloneItems(doc, ids, xfShift([0, 0, 0]));
      const drop = new Set(doc.pins.filter((o) => o.id >= first).filter((o, i) => !pins[i]));
      doc.pins = doc.pins.filter((o) => !drop.has(o));
      items = COLLS.flatMap((k) => doc[k].filter((o) => o.id >= first));
      // copies come out in document order, kind by kind, like the originals
      const order = COLLS.filter((k) => k !== 'pins').flatMap((k) => doc[k].filter((o) => ids.includes(o.id) && o.id < first)).map((o) => o.id);
      main = items.find((o) => o.id === made[at < 0 ? 0 : order.indexOf(id)]) || items[0];
    }
    const set = new Set(items), ids = new Set(items.map((o) => o.id));
    const kind = !doc.parts.includes(main) ? 'wheel' : whole && items.filter((o) => doc.parts.includes(o)).length > 1 ? 'group' : isBeam(main) ? 'beam' : isServo(main) ? 'servo' : main.wheel ? 'rim' : 'group';
    C = {
      main, items, ids, kind, copy, whole, own: false, bad: false, link: null, key: '', socket: null, onto: null, spun: null,
      rolls: whole && items.some((o) => o.wheel && !o.gear), // it has to be free to drive away
      parts: items.filter((o) => doc.parts.includes(o)), wheels: items.filter((o) => doc.pulleys.includes(o) || doc.winches.includes(o)),
      held: copy ? [] : doc.pins.filter((p) => !set.has(p) && pinMembers(doc, p).some((m) => m.part && ids.has(m.part.id))),
      dist: point ? point.distanceTo(view.camera.position) : 90, freed: false,
    };
    const tied = eye && !whole && kind !== 'wheel' ? ties(main) : [];
    keep();
    C.freed = !copy && (C.held.some((p) => pinMembers(doc, p).length > 1) || (doc.glue || []).some(([a, b]) => ids.has(a) !== ids.has(b)));
    doc.glue = (doc.glue || []).filter(([a, b]) => ids.has(a) === ids.has(b)); // it comes off
    // the spot you hold it by: a hole, a cell, or the centre
    const near = (list) => list.reduce((a, b) => (point && Math.hypot(b.x - point.x, b.y - point.y, b.z - point.z) < Math.hypot(a.x - point.x, a.y - point.y, a.z - point.z) ? b : a));
    if (isBeam(main) && kind !== 'wheel') { const l = Array.from({ length: main.holes }, (_, i) => ({ ...holeWorld(main, i), i })); C.a0 = near(l); C.gi = C.a0.i; }
    else if (isBlock(main)) C.a0 = point ? Object.fromEntries(['x', 'y', 'z'].map((q, k) => [q, main.c[k] + Math.min(main.s[k] - 1, Math.max(0, Math.round((point[q] - main.c[k]) / P))) * P])) : { x: main.c[0], y: main.c[1], z: main.c[2] };
    else C.a0 = holdPoint();
    if (kind !== 'beam') C.a0 = { x: snapP(C.a0.x), y: snapP(C.a0.y), z: snapP(C.a0.z) };
    C.shift = [0, 0, 0];
    if (eye) C.grip = gripOn(tied, eye);
    C.wheelHole = kind === 'beam' ? C.wheels.map((w) => holeIndexAt(main, w.x, w.z)) : [];
    S.carry = C; view.skip = ids;
    if (C.grip) C.grip.behind = view.pickSurface(...eye).id;
    view.setGlide(ids);
    paint();
    return true;
  }
  // What it rests on, and where that is on the screen compared to the crosshair (eye = [x, y]).
  // {to, k, sgn, face: the side it lies against, dx, dy, from: the view when you took it}
  function gripOn(tied, eye) {
    const o = C.main, a = xyz(C.a0), far = (t) => Math.hypot(t.at.x - a[0], t.at.y - a[1], t.at.z - a[2]);
    const mine = C.kind === 'beam' || C.kind === 'rim' ? [o] : C.parts, down = C.kind !== 'wheel' && mine.some((p) => contact(p, 'G'));
    const tie = tied.filter((t) => t.to !== 'G' && t.at && !C.ids.has(t.to.id)).sort((p, q) => (p.how === 'touch') - (q.how === 'touch') || far(p) - far(q))[0];
    const g = { to: 'G', k: 2, sgn: 1, face: FLOOR.z, gone: 0, still: true, from: viewNow(), eye };
    let t = [a[0], a[1], FLOOR.z];
    if (C.kind === 'wheel') t = xyz(wheelWorld(o));
    else if (tie && (!down || tie.how !== 'touch')) {
      const c = contact(o, tie.to), at = xyz(tie.at);
      if (C.kind === 'beam') { // by the hole that holds it
        const l = Array.from({ length: o.holes }, (_, i) => ({ ...holeWorld(o, i), i }));
        C.a0 = l.reduce((p, q) => (Math.hypot(q.x - at[0], q.y - at[1], q.z - at[2]) < Math.hypot(p.x - at[0], p.y - at[1], p.z - at[2]) - 0.01 ? q : p)); C.gi = C.a0.i;
      } else if (c && isBlock(o) && C.kind !== 'rim') { // by a cell that lies against the other piece
        const b = cellBox(tie.to), goal = isBeam(tie.to) ? c.p : a.map((q, i) => Math.min(b.max[i] - P / 2, Math.max(b.min[i] + P / 2, q)));
        const w = a.map((q, i) => (i === c.k ? q : o.c[i] + Math.min(o.s[i] - 1, Math.max(0, Math.round((goal[i] - o.c[i]) / P))) * P));
        C.a0 = { x: w[0], y: w[1], z: w[2] };
      }
      t = xyz(C.a0);
      Object.assign(g, { to: tie.to, k: -1 });
      if (c) { Object.assign(g, { k: c.k, sgn: Math.sign(t[c.k] - c.p[c.k]) || 1, face: c.p[c.k] }); if (tie.how !== 'shaft') t[c.k] = c.p[c.k]; }
    }
    const s = view.project({ x: t[0], y: t[1], z: t[2] });
    g.dx = s.x - eye[0]; g.dy = s.y - eye[1];
    if (![g.dx, g.dy].every(Number.isFinite) || Math.hypot(g.dx, g.dy) > view.size.h) g.dx = g.dy = 0;
    g.fade = 0.3 + Math.hypot(g.dx, g.dy) / view.size.h;
    return g;
  }
  function viewNow() { const e = view.camera.matrixWorld.elements; return [-e[8], -e[9], -e[10], e[12], e[13], e[14]]; }
  // How far you have turned or walked since you took it, never less than before.
  // With a finger it is the finger that moves, across a view that stands still.
  function stray(g, sx, sy) {
    const v = viewNow(), q = g.from, turned = Math.acos(Math.min(1, v[0] * q[0] + v[1] * q[1] + v[2] * q[2])), walked = Math.hypot(v[3] - q[3], v[4] - q[4], v[5] - q[5]);
    const slid = (Math.hypot(sx - g.eye[0], sy - g.eye[1]) / view.size.h) * 1.2;
    g.gone = Math.max(g.gone, turned + walked / 220 + slid);
    if (g.gone > 0.03) g.still = false;
    return g.still ? 1 : Math.max(0, 1 - (g.gone - 0.03) / g.fade);
  }

  // A piece that was not there yet, straight into your hand.
  function fresh(part, point = null) {
    pushUndo();
    part.id = S.doc.nextId++;
    S.doc.parts.push(part);
    view.rebuild(S.doc);
    return start(part.id, { undo: false, point });
  }

  // A whole machine from the garage: you hold it by the middle of its underside. False if it is empty.
  function hold(sub) {
    if (!sub?.parts?.length) return false;
    pushUndo();
    const all = merge(S.doc, sub, [500 * P, 0, 0]); // far from everything, so it does not stick to anything yet
    view.rebuild(S.doc);
    start(all[0].id, { all, whole: true, undo: false });
    const b = boundsNow();
    if (C.kind === 'group') C.a0 = { x: snapP((b.min[0] + b.max[0]) / 2), y: snapP((b.min[1] + b.max[1]) / 2), z: snapP(b.min[2] + P / 2) };
    C.dist = Math.max(90, Math.hypot(...b.max.map((v, k) => v - b.min[k])) * 1.1);
    return true;
  }

  // Where the spot you hold it by is now.
  function holdPoint() {
    const o = C.main;
    if (C.kind === 'beam') return holeWorld(o, C.gi);
    if (C.kind === 'servo') return toWorld(fam(o), o.x, o.z, o.layer);
    if (C.kind === 'wheel') return wheelWorld(o);
    if (!C.a0) return toWorld(fam(o), o.x, o.z, o.layer);
    return { x: C.a0.x + C.shift[0], y: C.a0.y + C.shift[1], z: C.a0.z + C.shift[2] };
  }
  function paint() { for (const id of C.ids) view.setHighlight(id, true, C.bad ? 0xe0301e : 0x5c6068); }

  // Lay a single beam, servo or wheel on a socket.
  function seat(h) {
    const o = C.main, L = h.layer + h.sgn;
    if (C.kind === 'wheel') { tag(o, h.n); o.x = h.x; o.z = h.z; o.layer = L; if (h.sgn < 0) o.dir = -1; else delete o.dir; return; }
    if (C.kind === 'servo') {
      const layer = h.layer + h.sgn * ((servoSpec(o) || SERVO_MODELS.SG90).layers + 1);
      if (C.parts.length > 1) { // with something on its shaft: everything turns together
        const fits = () => fam(o) === h.n && (o.dir || 1) === h.sgn, c = xyz(C.a0);
        for (const [k, deg] of [[0, 0], [2, 90], [2, -90], [2, 180], [0, 90], [0, -90], [0, 180], [1, 90], [1, -90], [1, 180]]) { restore(); if (deg) rotateItems(S.doc, C.items, k, deg, c); if (fits()) break; }
        const to = xyz(toWorld(h.n, h.x, h.z, layer)), at = xyz(toWorld(fam(o), o.x, o.z, o.layer)), hit = scan();
        for (const q of C.items) shiftItem(q, to.map((v, i) => v - at[i]));
        // whatever is on the shaft must clear what is around: a quarter further round if it does not
        for (let i = 0; i < 4 && hit(); i++) rotateItems(S.doc, C.items, AXIS_INDEX[h.n], 90, to);
        return;
      }
      tag(o, h.n); o.x = h.x; o.z = h.z; o.layer = layer;
      if (h.sgn < 0) o.dir = -1; else delete o.dir;
      return;
    }
    if (C.kind === 'rim') { // the hub on the shaft, or on a plain hole
      const size = Math.max(...o.s), to = (l) => { const w = wheelAt(h.n, h.x, h.z, l, size); o.c = w.c; o.s = w.s; };
      to(L);
      if (h.t === 'shaft') { const b = solidBox(o); if (S.doc.parts.some((p) => !C.ids.has(p.id) && !isBeam(p) && boxesOverlap(b, solidBox(p)))) to(L + h.sgn); }
      return;
    }
    tag(o, h.n); o.layer = L;
    o.x = r6(h.x - C.gi * P * Math.cos(rad(o.angle))); o.z = r6(h.z - C.gi * P * Math.sin(rad(o.angle)));
    C.wheels.forEach((w, k) => { const q = holePos(o, Math.max(0, C.wheelHole[k])); tag(w, h.n); w.x = q.x; w.z = q.z; w.layer = L + h.sgn; if (h.sgn < 0) w.dir = -1; else delete w.dir; });
  }
  // Does it go on this socket the way it is turned now? Another piece turns it to fit, unless you
  // have turned it yourself; the ground never does: what stands stays standing.
  function seats(h) {
    if (!h || C.kind === 'group') return false;
    if (C.kind === 'rim') return h.t === 'shaft' || h.t === 'hole';
    if (C.kind === 'wheel' || (!C.own && h.t !== 'floor')) return true;
    return h.n === fam(C.main) && (C.kind === 'beam' || h.sgn === (C.main.dir || 1));
  }

  function update(sx, sy) {
    if (!C) return;
    const g = C.grip, near = g ? stray(g, sx, sy) : 0;
    if (g?.still) { stay(g); return; }
    // how far your arm goes, along the ground: a little further to put it on a piece
    const e = view.camera.position, reach = Math.max(170, C.dist * 1.25, e.z * 2), away = (p) => Math.hypot(p.x - e.x, p.y - e.y);
    if (near) {
      const x = sx + g.dx * near, y = sy + g.dy * near, r = view.pickSurface(sx, sy), q = r.point && away(r.point) < reach * 1.4 ? r.id : undefined;
      // point at a piece and it goes right there; what was behind it all along does not count, and
      // on the piece it rests on it just slides along
      if (q !== undefined && (q === g.to.id ? view.pickSurface(x, y).id !== q : q !== g.behind)) C.grip = null;
      else { sx = x; sy = y; }
    }
    let s = view.pickSurface(sx, sy);
    let h = hoverTarget(sx, sy, { ...(C.kind === 'wheel' ? S.doc.pulleys.includes(C.main) ? { hub: true, motor: true } : { shafts: false } : C.kind === 'servo' ? { shafts: false } : { motor: C.kind === 'rim' || (C.kind === 'beam' && 'front') }), sides: C.kind !== 'wheel' && C.kind !== 'rim' });
    const piece = h ? h.t !== 'floor' : s.id !== undefined, at = h && piece ? toWorld(h.n, h.x, h.z, h.layer) : s.point;
    if (at ? away(at) > reach * (piece ? 1.4 : 1) : s.ray.direction.z < 0.14) { // too far, or just above the meadow: on the grass, no further than your arm
      const q = s.ray.direction, k = reach / (Math.hypot(q.x, q.y) || 1), p = { x: Math.min(FLOOR.x1, Math.max(FLOOR.x0, snapP(e.x + q.x * k))), y: Math.min(FLOOR.y1, Math.max(FLOOR.y0, snapP(e.y + q.y * k))), z: FLOOR.z };
      s = { ray: s.ray, distance: reach, point: p, normal: { x: 0, y: 0, z: 1 } };
      h = { t: 'floor', n: 'z', x: p.x, z: p.y, layer: 0, sgn: 1, d: 0 };
    }
    const key = JSON.stringify([h && [h.n, h.x, h.z, h.layer, h.sgn, h.t], h && !C.own ? 0 : s.point ? [snapP(s.point.x), snapP(s.point.y), snapP(s.point.z), s.id, Math.round(s.normal.x), Math.round(s.normal.y), Math.round(s.normal.z)] : [s.ray.direction, s.ray.origin].flatMap((v) => v.toArray().map((q) => Math.round(q * 40)))]);
    if (key === C.key) return;
    C.moved = true;
    C.key = key; C.socket = null; C.onto = h ? h.part || h.servo || null : S.doc.parts.find((p) => p.id === s.id) || null;
    restore();
    C.shift = [0, 0, 0];
    if (seats(h)) { C.socket = h; seat(h); } else {
      let t, k = -1, sgn = 1, face = 0;
      // the face around the socket, unless you point at the side of that same piece
      const n = s.point && xyz(s.normal), m = n && n.map(Math.abs), side = n && h && C.own && C.onto && s.id === C.onto.id && m[AXIS_INDEX[h.n]] < 0.7;
      if (h && !side) {
        t = toWorld(h.n, h.x, h.z, h.layer); k = AXIS_INDEX[h.n]; sgn = h.sgn * NVEC[h.n][k];
        face = xyz(t)[k] + sgn * P / 2;
      } else if (s.point) {
        t = s.point; k = m.indexOf(Math.max(...m)); sgn = Math.sign(n[k]) || 1; face = xyz(t)[k];
      } else t = s.ray.origin.clone().addScaledVector(s.ray.direction, Math.min(200, Math.max(40, C.dist)));
      const b = boundsNow(), a0 = xyz(C.a0), exact = C.kind === 'beam';
      const d = xyz(t).map((v, i) => {
        if (i === k) { const q = face - (sgn > 0 ? b.min[i] : b.max[i]); return exact ? q : snapP(q); }
        return exact ? snapP(v) - a0[i] : snapP(v - a0[i]);
      });
      if (b.min[2] + d[2] < FLOOR.z - 0.5) d[2] = exact ? FLOOR.z - b.min[2] : snapP(FLOOR.z - b.min[2]);
      for (const o of C.items) shiftItem(o, d);
      C.shift = d;
    }
    makeRoom();
    show();
  }
  // Taken and not moved yet: it stays put, and if you turn it, it keeps lying on the same side.
  function stay(g) {
    if (C.key === 'here') return;
    C.key = 'here'; C.socket = null; C.onto = g.to === 'G' ? null : g.to;
    if (C.moved) {
      restore();
      const b = boundsNow(), d = [0, 0, 0];
      if (g.k >= 0) { const q = g.face - (g.sgn > 0 ? b.min[g.k] : b.max[g.k]); d[g.k] = C.kind === 'beam' ? q : snapP(q); }
      for (const o of C.items) shiftItem(o, d);
      C.shift = d;
      makeRoom();
    }
    show(!C.moved); // it was fine there before you touched it
  }
  function show(fine = false) {
    assess(fine);
    view.rebuild(S.doc);
    if (C.spun) { view.glideTurn(C.parts.map((p) => p.id), ...C.spun, xyz(holdPoint())); C.spun = null; }
    paint();
  }

  // Something in the way: over to the nearest place with room, best if it still touches what you
  // point at. Solid things push each other aside, they do not say no.
  function makeRoom() {
    const hit = scan();
    if (C.kind === 'wheel' || C.socket?.t === 'shaft' || (C.kind === 'rim' && C.socket) || !hit()) return;
    const onto = C.onto && !C.ids.has(C.onto.id) ? C.onto : null, big = C.parts.length > 8;
    let at = [0, 0, 0], best = null;
    for (const { d, far } of NEARBY) {
      if (best && far >= best.cost) break;
      if (big && (d[0] || d[1])) continue;
      if (onto && far > 4) break; // too far from where you point
      const step = d.map((v, i) => v - at[i]);
      for (const q of C.items) shiftItem(q, step);
      at = d;
      if (hit()) continue;
      const cost = far + (onto && !contact(C.main, onto) ? 3 : 0);
      if (!best || cost < best.cost) best = { d, cost };
    }
    const d = best ? best.d : [0, 0, 0];
    for (const q of C.items) shiftItem(q, d.map((v, i) => v - at[i]));
    C.shift = C.shift.map((v, i) => v + d[i]);
  }

  // Does it fit here, and what will it stick to? C.link = {a, to, how, p, k}
  function assess(fine = false) {
    const h = C.socket;
    C.bad = !fine && (scan(C.kind === 'rim' && !!h)() || (C.kind === 'wheel' && !h));
    C.link = null;
    if (C.bad) return;
    if (C.kind === 'wheel') { C.link = h?.t === 'shaft' ? { how: 'shaft', to: h.servo } : { how: 'mount', to: (h || mountOf(S.doc, C.main)).part || 'G' }; return; }
    if (C.kind === 'servo' && shaftMembers(S.doc, C.main).some((p) => !C.ids.has(p.id))) { C.link = { how: 'shaft', to: shaftMembers(S.doc, C.main).find((p) => !C.ids.has(p.id)) }; return; }
    if (h?.t === 'shaft') { C.link = { how: 'shaft', to: h.servo }; return; }
    if (h && C.kind === 'rim') { C.link = { how: 'axle', to: h.part }; return; }
    const mine = C.kind === 'servo' ? [C.main] : C.parts, others = S.doc.parts.filter((p) => !C.ids.has(p.id));
    const find = (to) => { for (const a of mine) { const c = contact(a, to); if (c) return { a, to, how: 'touch', ...c }; } return null; };
    if (C.onto && !C.ids.has(C.onto.id)) C.link = find(C.onto);
    C.link ||= find('G');
    if (!C.link) for (const o of others) if ((C.link = find(o))) break;
    if (!C.link && C.parts.some((p) => contact(p, 'G'))) C.link = { how: 'stand', to: 'G' }; // a motor on its own wheel
  }

  // Everything that is not in your hand, ready to be asked "is what I hold inside something?"
  function scan(sinks = false) { // sinks: a wheel may go below the ground, the machine will rise
    const others = S.doc.parts.filter((p) => !C.ids.has(p.id)), boxes = others.filter((p) => !isBeam(p)).map(solidBox);
    const holes = others.filter(isBeam).flatMap((q) => Array.from({ length: q.holes }, (_, i) => holeWorld(q, i)));
    const inBox = (w, b) => ['x', 'y', 'z'].every((q, k) => w[q] > b.min[k] + 0.5 && w[q] < b.max[k] - 0.5);
    const close = (q, w) => Math.abs(q.x - w.x) < 5.6 && Math.abs(q.y - w.y) < 5.6 && Math.abs(q.z - w.z) < 5.6 && Math.hypot(q.x - w.x, q.y - w.y, q.z - w.z) < 5.6;
    return () => C.parts.some((p) => {
      if (isBeam(p)) {
        for (let i = 0; i < p.holes; i++) { const w = holeWorld(p, i); if (w.z < FLOOR.z || boxes.some((b) => inBox(w, b)) || holes.some((q) => close(q, w))) return true; }
        return false;
      }
      const b = solidBox(p);
      return (!sinks && b.min[2] < FLOOR.z - digs(p)) || boxes.some((q) => boxesOverlap(b, q)) || holes.some((w) => inBox(w, b));
    });
  }

  // The world axis closest to what a turn means from where you stand, and how far to go about it.
  // yaw: round on the spot. tilt: over, away from you. roll: like a steering wheel; for a beam in
  // its own plane, and then in small steps.
  function axisFor(how, dir) {
    const e = view.camera.matrixWorld.elements, right = [e[0], e[1], e[2]], fwd = [-e[8], -e[9], -e[10]];
    if (how === 'yaw') return [2, 90 * dir];
    const k = Math.abs(right[0]) >= Math.abs(right[1]) ? 0 : 1;
    if (how === 'tilt') return [k, -90 * dir * (Math.sign(right[k]) || 1)];
    if (C.kind === 'beam') { const q = AXIS_INDEX[fam(C.main)]; return [q, 15 * dir * (Math.sign(fwd[q]) || 1)]; }
    return [1 - k, 90 * dir * (Math.sign(fwd[1 - k]) || 1)];
  }
  // Turn what you hold. Returns the axis it went round, or null.
  function turn(how, dir = 1) {
    if (!C) return null;
    if (C.kind === 'wheel') { toast('Una puleggia si mette da sola nel verso del foro che guardi.'); return null; }
    const [k, deg] = axisFor(how, dir), at = holdPoint();
    keep(); // from the way it lies now
    C.a0 = { ...at }; C.shift = [0, 0, 0];
    if (!rotateItems(S.doc, C.items, k, deg, xyz(at))) { restore(); C.key = ''; return null; }
    keep();
    C.moved = true;
    if (how !== 'roll' || C.kind !== 'beam') C.own = true;
    C.spun = [k, deg]; C.key = '';
    return k;
  }

  // ---- turning a piece where it stands, without taking it
  // What a piece is attached to: [{to: part | 'G', how: 'pin' | 'shaft' | 'touch', type, at}]
  function ties(o) {
    const doc = S.doc, out = [];
    for (const pin of doc.pins) {
      const m = pinMembers(doc, pin);
      if (m.some((q) => q.part === o)) for (const q of m) if (q.part !== o) out.push({ to: q.kind === 'part' ? q.part : 'G', how: 'pin', type: pin.type, pin, at: toWorld(fam(pin), pin.x, pin.z, isBeam(o) ? o.layer : pin.lo) });
    }
    for (const s of doc.parts) if (isServo(s) && s !== o && shaftMembers(doc, s).includes(o)) out.push({ to: s, how: 'shaft', at: toWorld(fam(s), s.x, s.z, isBeam(o) ? o.layer : s.layer) });
    for (const [a, b] of glueLinks(doc)) {
      if (a !== o.id && b !== o.id) continue;
      const to = a === o.id ? b : a, part = to === 'G' ? 'G' : doc.parts.find((p) => p.id === to), c = contact(o, part);
      if (!out.some((t) => t.to === part)) out.push({ to: part, how: 'touch', at: c && { x: c.p[0], y: c.p[1], z: c.p[2] } });
    }
    return out;
  }
  function spin(id, how, dir, { whole = false } = {}) {
    const o = S.doc.parts.find((p) => p.id === id);
    if (!o) return null;
    const tied = ties(o);
    if (!start(id, { whole })) return null;
    // it turns about what holds it, or about its middle
    if (whole && C.kind === 'group') { const b = boundsNow(); C.a0 = { x: snapP((b.min[0] + b.max[0]) / 2), y: snapP((b.min[1] + b.max[1]) / 2), z: snapP(b.min[2] + P / 2) }; }
    else if (isBeam(o)) {
      const t = tied.find((q) => q.how === 'shaft') || tied.find((q) => q.how === 'pin') || tied.find((q) => q.at), mid = holeWorld(o, Math.floor((o.holes - 1) / 2));
      let best = mid;
      if (t) for (let i = 0, d = Infinity; i < o.holes; i++) { const w = holeWorld(o, i), e = Math.hypot(w.x - t.at.x, w.y - t.at.y, w.z - t.at.z); if (e < d - 0.01) { d = e; best = w; } }
      C.a0 = best;
    } else if (isBlock(o)) C.a0 = { x: o.c[0] + Math.floor((o.s[0] - 1) / 2) * P, y: o.c[1] + Math.floor((o.s[1] - 1) / 2) * P, z: o.c[2] + Math.floor((o.s[2] - 1) / 2) * P };
    const [k, deg] = axisFor(how, dir), c = xyz(C.a0);
    const fail = (why) => { cancel(); toast(why); return null; };
    if (!rotateItems(S.doc, C.items, k, deg, c)) return fail('Questo pezzo si gira solo a quarti di giro.');
    keep();
    // the nearest place with room for it, best if still against what held it
    const doc = S.doc, still = (t) => (t.how === 'shaft' ? shaftMembers(doc, t.to).includes(o) : (t.how === 'pin' && holds(t.pin, o, t.to === 'G' ? null : t.to)) || !!contact(o, t.to));
    const hit = scan();
    let at = [0, 0, 0], best = null;
    for (const { d, far } of NEARBY) {
      if (best && far >= best.cost) break;
      const step = d.map((v, i) => v - at[i]);
      for (const q of C.items) shiftItem(q, step);
      at = d;
      if (hit()) continue;
      const cost = far + (tied.length && !tied.some(still) ? 4 : 0);
      if (!best || cost < best.cost) best = { d, cost };
    }
    if (!best) return fail('Qui non c\'è spazio per girarlo. Prendilo con G, giralo e mettilo dove vuoi.');
    restore();
    for (const q of C.items) shiftItem(q, best.d);
    if (!whole) for (const t of tied) if (t.how !== 'shaft') stick(o, t.to, t.at, t.type);
    dropPins();
    const ids = C.parts.map((p) => p.id);
    finish(); commit();
    view.glideTurn(ids, k, deg, c.map((v, i) => v + best.d[i]));
    return { id, k, at: c.map((v, i) => v + best.d[i]), free: tied.length > 0 && !tied.some(still) };
  }

  // A pin through the first hole two pieces share, nearest to a point. True if they are held now.
  function pinTogether(a, b, near, type = 'weld') {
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
    ensurePin(best.n, best.x, best.z, best.lo, best.hi, type);
    return true;
  }
  // Hold two pieces together (b can be 'G', the ground): a pin if holes line up, else glue where
  // they touch. False if they do not touch at all.
  function stick(a, b, near, type = 'weld') {
    if (b === 'G') { if (S.doc.pins.some((p) => holds(p, a, null))) return true; } else if (pinTogether(a, b, near, type)) return true;
    if (!contact(a, b)) return false;
    if (!glueLinks(S.doc).some(([p, q]) => (p === a.id && q === (b.id ?? b)) || (q === a.id && p === b.id))) (S.doc.glue ||= []).push([a.id, b.id ?? b]);
    return true;
  }
  // pins it has come off, and that now hold nothing, go away
  function dropPins() {
    const loose = new Set(C.held.filter((p) => pinMembers(S.doc, p).length < 2));
    S.doc.pins = S.doc.pins.filter((p) => !loose.has(p));
  }

  // Leave it here. False if it cannot stay (and you keep holding it).
  function drop() {
    if (!C) return false;
    if (C.grip?.still && !C.moved) { const ids = [...C.ids]; cancel(); return { ids, link: null, back: true }; } // nothing changed: just as it was
    if (C.bad) { toast(C.kind === 'wheel' ? 'Va montata su un foro: guarda un foro libero.' : 'Qui non ci sta: c\'è già un altro pezzo.'); return false; }
    const { socket: h, kind, main, link } = C;
    const out = { ids: [...C.ids], link };
    if (link?.how === 'touch' && !C.rolls) {
      if (link.to !== 'G') stick(link.a, link.to, h ? toWorld(h.n, h.x, h.z, h.layer) : { x: link.p[0], y: link.p[1], z: link.p[2] });
      else if (h?.t === 'floor' && kind === 'beam' && main.layer === 1) { if (!S.doc.pins.some((p) => holds(p, main, null))) { const q = holePos(main, C.gi); ensurePin('z', q.x, q.z, 0, 1, 'weld'); } }
      else if (!C.whole) stick(link.a, 'G');
    }
    if (link?.how === 'axle') ensurePin(h.n, h.x, h.z, Math.min(h.layer, h.layer + h.sgn), Math.max(h.layer, h.layer + h.sgn), 'hinge');
    dropPins();
    const up = kind === 'rim' && h ? liftOnWheels(main) : true;
    if (!up) toast('Questa macchina è attaccata a un pezzo della sfida e non può alzarsi sulle ruote.');
    finish();
    commit();
    if (up.d) view.glideFrom(up.ids, [0, 0, up.d]);
    return out;
  }
  function finish() { for (const id of C.ids) view.setHighlight(id, false); C = null; S.carry = null; view.skip = null; view.setGlide(null); }
  function cancel() {
    if (!C) return false;
    finish();
    S.doc = JSON.parse(S.undo.pop());
    commit();
    return true;
  }
  return { start, fresh, hold, update, turn, spin, drop, cancel, stick };
}
