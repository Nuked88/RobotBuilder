// Turns the editor document into a MuJoCo MJCF model.
//
// Parts that are rigidly joined (cross pins, blocks and servo cases glued by contact, a servo and
// what it is mounted on) form a cluster. A cluster is one moving body: its first part carries the
// joint, the others are nested inside it without joints, so every part still has a body of its own
// to read a pose from. Smooth pins and servo shafts are the hinges between clusters.
import {
  P, BEAM_W, LAYER, rad, holeWorld, guideWorld, pinMembers, mountOf, isBeam, isBlock, isServo, fam, NVEC, toWorld, famDir,
  partPose, glueLinks, shaftMembers, servoSpec, servoLocalBox, SERVO_MODELS, winchForce, wheelWorld, localToWorld, FLOOR,
  motorName, anchorPos, wheelAxis, hubOf, meshes, rimSize, rampCorners, isRod, RODS, gapOf, beltOf, axleOf, drumOf, qInv, qMul, qRot, vadd, vsub, vscale, vdot, vcross, arr,
} from './model.js';
import { hillBoxes } from './terrain.js';
import { passages } from './rope.js';

const mm = (v) => v / 1000; // mm -> m
const f = (...v) => v.map((x) => (+(+x).toFixed(6)).toString()).join(' ');
const fm = (v) => f(...v.map(mm));

export const DEFAULTS = {
  winchKp: 3000,      // N/m
  servoKp: 0.4,       // N*m/rad
  jointDamping: 1e-4, // N*m*s/rad
  armature: 2e-6,
  density: 1200,      // kg/m^3 (PLA-like)
  blockDensity: 600,  // printed blocks are mostly infill
};

const IDENT = { pos: [0, 0, 0], quat: [1, 0, 0, 0] };
const localPt = (pose, p) => qRot(qInv(pose.quat), vsub(p, pose.pos));
const localDir = (pose, d) => qRot(qInv(pose.quat), d);
const relPose = (parent, child) => ({ pos: localPt(parent, child.pos), quat: qMul(qInv(parent.quat), child.quat) });

// Torque, speed and travel of a motorised joint: a servo part, or a pin of type servo.
export function servoParams(o) {
  const sp = servoSpec(o) || (isServo(o) ? SERVO_MODELS.SG90 : null);
  const tmax = o.tmax ?? (sp ? sp.torque : 0.2);
  if (sp?.spin) return { tmax, range: null, spin: (sp.rpm * Math.PI) / 30, armature: 2e-5, travel: [-100, 100] };
  const half = sp ? sp.range / 2 : 170;
  const range = o.free ? null : (o.range || [-half, half]);
  const kp = sp ? Math.max(DEFAULTS.servoKp, tmax / 0.15) : DEFAULTS.servoKp;
  return { tmax, range, kp, speed: sp ? rad(sp.speed) : null, armature: sp ? kp / 62500 : DEFAULTS.armature, travel: sp ? [-half, half] : [-150, 150] };
}

// The drum of a winch that turns for ever: as fast as the small gearmotor, and it pulls as the winch does.
export const drumParams = (w) => ({ tmax: (winchForce(w) * w.r) / 1000, range: null, spin: (130 * Math.PI) / 30, armature: 2e-5, travel: [-100, 100] });

export function buildMJCF(doc, opts = {}) {
  const L0 = opts.lengths || {};  // stringId -> rest length (m) from a previous compile
  const warnings = [];
  const meta = { parts: {}, strings: {}, servos: {}, pins: {}, pulleys: {}, winches: {}, magnets: {}, pistons: {} };
  const G = 'G';
  const partById = new Map(doc.parts.map((p) => [p.id, p]));
  const poses = new Map([[G, IDENT]]);
  for (const p of doc.parts) poses.set(p.id, partPose(p));
  // A pulley only guides a string, and needs no body of its own. In a belt, or on the shaft of a motor, it
  // turns for real: it is one more piece, w and its number.
  const belts = doc.strings.filter((s) => s.loop).map((s) => ({ s, ...beltOf(doc, s) })).filter((b) => b.wheels);
  const spools = new Map(), drum = new Map(doc.winches.map((w) => [w, drumOf(doc, w)]));
  for (const w of [...doc.pulleys, ...doc.winches]) if (drum.get(w) || belts.some((b) => b.wheels.includes(w)) || mountOf(doc, w).shaft) { const q = { id: `w${w.id}`, type: 'spool', w }; spools.set(w, q); poses.set(q.id, { pos: arr(wheelWorld(w)), quat: [1, 0, 0, 0] }); }
  const bits = [...doc.parts, ...spools.values()];

  // ---- rigid clusters -----------------------------------------------------
  const up = new Map([[G, G]]);
  for (const p of bits) up.set(p.id, p.id);
  const find = (a) => { while (up.get(a) !== a) { up.set(a, up.get(up.get(a))); a = up.get(a); } return a; };
  const union = (a, b) => { a = find(a); b = find(b); if (a === b) return; if (b === G) up.set(a, b); else up.set(b, a); };
  const key = (e) => (e.kind === 'board' ? G : e.part.id);
  const pinMem = new Map();
  for (const pin of doc.pins) {
    const mem = pinMembers(doc, pin);
    pinMem.set(pin, mem);
    if (mem.length < 2) warnings.push({ level: 'info', text: 'Un perno non collega niente.', ids: [pin.id] });
    else if (pin.type === 'weld') for (let k = 1; k < mem.length; k++) union(key(mem[0]), key(mem[k]));
    // a gear holds on to its axle: whatever wheels and gears share it turn together
    else { const r = mem.filter((m) => m.part?.wheel); if (r.some((m) => m.part.gear)) for (const m of r) union(r[0].part.id, m.part.id); }
  }
  for (const [a, b] of glueLinks(doc)) union(a, b);
  const driven = new Map();
  for (const s of doc.parts) {
    if (!isServo(s)) continue;
    const mem = [...shaftMembers(doc, s), ...[...spools.values()].filter((q) => { const m = mountOf(doc, q.w); return m.shaft && m.part === s; })];
    driven.set(s, mem);
    for (let k = 1; k < mem.length; k++) union(mem[0].id, mem[k].id);
    if (!mem.length) warnings.push({ level: 'info', text: isServo(s) && servoSpec(s)?.spin ? `Il motore ${s.model} non muove niente: metti una ruota sul suo albero.` : `Il servo ${s.model} non muove niente: metti una trave o un blocco sul suo albero.`, ids: [s.id] });
  }

  // what each pulley of a belt turns with: the wheel on its axle, or the piece that turns there; not one that
  // another pulley of the belt stands on, or it would hold the belt still. The others run free.
  const idle = [];
  const mountKey = (w) => { const m = mountOf(doc, w); return m.kind === 'part' ? m.part.id : G; };
  for (const [w, q] of spools) {
    if (drum.get(w) === 'free') { meta.pulleys[w.id] = { turns: null }; continue; }
    const { servo, wheels, parts } = axleOf(doc, w), others = belts.filter((b) => b.wheels.includes(w)).flatMap((b) => b.wheels.filter((o) => o !== w).map((o) => find(mountKey(o))));
    const with_ = servo || wheels[0] || parts.find((p) => find(p.id) !== find(G) && !others.includes(find(p.id)));
    if (!servo && with_) union(with_.id, q.id);
    if (!with_) idle.push(q);
    meta.pulleys[w.id] = { turns: with_ ? with_.id : null };
  }

  // everything that can move lies in upright planes
  const flat = doc.parts.every((p) => (isBeam(p) && fam(p) === 'y') || find(p.id) === find(G)) && [...spools.keys()].every((w) => fam(w) === 'y');

  // ---- hinges between clusters ---------------------------------------------
  const edges = [];
  const adj = new Map();
  const link = (a, b, joint) => {
    a = find(a); b = find(b);
    if (a === b) return false;
    const e = { a, b, joint, used: false };
    edges.push(e);
    for (const n of [a, b]) { if (!adj.has(n)) adj.set(n, []); adj.get(n).push(e); }
    return true;
  };
  for (const pin of doc.pins) {
    const mem = pinMem.get(pin);
    if (mem.length < 2 || pin.type === 'weld') continue;
    const n = fam(pin);
    let any = false;
    const met = new Set(), rolls = mem.some((m) => m.part?.wheel);
    for (let k = 1; k < mem.length; k++) {
      const c = find(key(mem[k]));
      if (met.has(c)) continue;
      met.add(c);
      any = link(key(mem[0]), key(mem[k]), { id: pin.id, kind: pin.type, obj: pin, rolls, pos: arr(toWorld(n, pin.x, pin.z, pin.lo)), axis: vscale(NVEC[n], -1), name: `pin${pin.id}_${key(mem[k])}` }) || any;
    }
    if (!any) warnings.push({ level: 'info', text: 'Un perno liscio unisce pezzi che sono già bloccati tra loro: non può girare.', ids: [pin.id] });
  }
  for (const [s, mem] of driven) {
    if (!mem.length) continue;
    const n = fam(s);
    const ok = link(s.id, mem[0].id, { id: s.id, kind: 'servo', obj: s, pos: poses.get(s.id).pos, axis: vscale(NVEC[n], -(s.dir || 1)), name: `servo${s.id}_j` });
    if (!ok) warnings.push({ level: 'warn', text: `${motorName(s)} è incollato al pezzo che dovrebbe muovere: allontanali o togli la colla dal blocco.`, ids: [s.id] });
  }

  for (const [w, q] of spools) if (drum.get(w) === 'free') link(mountKey(w), q.id, { id: w.id, kind: 'servo', obj: w, drum: true, pos: poses.get(q.id).pos, axis: vscale(NVEC[fam(w)], -(w.dir || 1)), name: `servo${w.id}_j` });
  for (const q of idle) link(mountKey(q.w), q.id, { id: q.id, kind: 'spool', obj: { free: true }, rolls: true, pos: poses.get(q.id).pos, axis: NVEC[fam(q.w)], name: `pulj${q.w.id}` });

  // ---- spanning forest, grounded first -------------------------------------
  const gc = find(G);
  const members = new Map();
  for (const p of bits) { const c = find(p.id); if (!members.has(c)) members.set(c, []); members.get(c).push(p); }
  const parent = new Map(); // cluster -> {edge, sign}
  const children = new Map();
  const visited = new Set();
  const bfs = (root) => {
    visited.add(root);
    const q = [root];
    while (q.length) {
      const n = q.shift();
      for (const e of adj.get(n) || []) {
        if (e.used) continue;
        const o = e.a === n ? e.b : e.a;
        if (visited.has(o)) continue;
        e.used = true;
        visited.add(o);
        parent.set(o, { edge: e, sign: o === e.b ? 1 : -1 });
        if (!children.has(n)) children.set(n, []);
        children.get(n).push(o);
        q.push(o);
      }
    }
  };
  bfs(gc);
  const freeRoots = [];
  for (const c of members.keys()) {
    if (visited.has(c)) continue;
    freeRoots.push(c);
    bfs(c);
  }
  // crates and balls are meant to be loose, and so is whatever stands on wheels
  const rolls = (c) => members.get(c).some((p) => p.wheel && !p.gear) || (children.get(c) || []).some(rolls);
  const adrift = freeRoots.filter((c) => !members.get(c).every((p) => p.toy || p.w) && !rolls(c));
  if (adrift.length) warnings.push({ level: 'warn', text: `${adrift.length === 1 ? 'Un pezzo non è fissato' : adrift.length + ' pezzi non sono fissati'} alla base: ${adrift.length === 1 ? 'cadrà' : 'cadranno'}.`, ids: adrift.map((c) => members.get(c)[0].id) });

  const bodyName = (id) => `part${id}`;
  const repOf = (c) => (c === gc ? G : members.get(c)[0].id);
  const clusterBody = (c) => (c === gc ? null : bodyName(repOf(c)));

  // ---- things hanging off bodies (sites, pulleys) ---------------------------
  const extras = new Map([[G, []]]);
  let reached = null; // one point on every body, for the strings that touch things
  const reachAll = () => (reached ||= [addSite(G, [0, 0, 0]), ...[...members.keys()].filter((c) => c !== gc).map((c) => addSite(repOf(c), poses.get(repOf(c)).pos)), addSite(G, [0, 0, 0])].map((n) => `<site site="${n}"/>`).join(''));
  for (const p of bits) extras.set(p.id, []);
  const mountNode = (item) => {
    const mt = mountOf(doc, item);
    return mt.kind === 'part' ? mt.part.id : G;
  };
  for (const pul of [...doc.pulleys, ...doc.winches.filter((w) => spools.has(w))]) {
    const node = spools.get(pul)?.id ?? mountNode(pul);
    meta.pulleys[pul.id] = { ...meta.pulleys[pul.id], node: mountNode(pul), body: spools.has(pul) ? bodyName(node) : null };
    const pose = poses.get(node);
    const c = localPt(pose, arr(wheelWorld(pul)));
    const ax = localDir(pose, NVEC[fam(pul)]);
    extras.get(node).push(`<geom name="pul${pul.id}" type="cylinder" size="${f(mm(pul.r), mm(BEAM_W / 2 - 0.4))}" pos="${fm(c)}" zaxis="${f(...ax)}" contype="0" conaffinity="0" mass="0.0005" rgba="0.9 0.9 0.9 1"/>`);
  }
  for (const w of doc.winches) meta.winches[w.id] = { node: mountNode(w) };

  // ---- tendons ----------------------------------------------------------
  const tendonXml = [];
  const actuatorXml = [];
  let siteN = 0;
  const addSite = (node, p) => {
    const name = `s${++siteN}`;
    extras.get(node).push(`<site name="${name}" pos="${fm(localPt(poses.get(node), Array.isArray(p) ? p : arr(p)))}" size="0.0008"/>`);
    return name;
  };
  for (const { s, wheels } of belts) { // the pull of a belt keeps its pulleys from drifting apart: see below
    const at = wheels.map((w) => addSite(mountNode(w), wheelWorld(w)));
    meta.strings[s.id] = { tendon: `str${s.id}`, legs: [], gaps: [], size: at.length + 1, kind: s.kind, winch: null, wind: 1, belt: wheels.map((w) => `pul${w.id}`), sites: [...at, at[0]] };
  }
  for (const s of doc.strings) {
    if (s.loop) continue;
    const items = [];
    const point = (node, p) => items.push({ kind: 'site', node, p, name: addSite(node, p) });
    let winch = null;
    const free = s.touch === false || isRod(s); // goes through everything
    const mouths = free ? [] : opts.mouths?.get(s.id) || passages(doc, s.anchors), heads = [null, null]; // where it goes in and out of the holes
    s.anchors.forEach((a, k) => {
      if (a.t === 'hole' || a.t === 'guide') {
        const part = partById.get(a.part);
        if (!part || !isBeam(part)) return;
        const at = a.t === 'hole' ? holeWorld(part, a.i) : guideWorld(part, a.i, a.side);
        if (mouths[k]) {
          for (const p of mouths[k]) point(part.id, p);
          if (mouths[k].length > 1) items[items.length - 2].inner = true;
          if (!k || k === s.anchors.length - 1) heads[k ? 1 : 0] = addSite(part.id, at);
        } else point(part.id, at);
      } else if (a.t === 'pt') {
        const part = partById.get(a.part);
        if (part) point(part.id, localToWorld(part, a.p));
      } else if (a.t === 'board') {
        point(G, { x: a.x, y: -BEAM_W / 2, z: a.z });
      } else if (a.t === 'world') {
        point(G, { x: a.p[0], y: a.p[1], z: a.p[2] });
      } else if (a.t === 'winch') {
        const w = doc.winches.find((e) => e.id === a.id);
        if (!w) return;
        if ((k === 0 || k === s.anchors.length - 1) && !winch) winch = w;
        point(meta.winches[w.id].node, wheelWorld(w));
      } else if (a.t === 'pulley') {
        const pul = doc.pulleys.find((e) => e.id === a.id);
        if (!pul) return;
        const node = meta.pulleys[pul.id].node;
        const c = arr(wheelWorld(pul)), side = famDir(fam(pul), a.sx, a.sz);
        const prev = items[items.length - 1];
        if (prev && prev.kind === 'geom') {
          // two pulleys in a row: put a pass-through point on their common tangent
          const d = vadd(c, vscale(prev.c, -1)), perp = (v) => { const k = vdot(v, d) / (vdot(d, d) || 1); return vadd(v, vscale(d, -k)); };
          const crossed = vdot(perp(prev.side), perp(side)) < -0.02; // from one side to the other: it goes between them, nearer to the small one
          const mid = crossed ? vadd(prev.c, vscale(d, prev.pul.r / (prev.pul.r + pul.r))) : vadd(vscale(vadd(prev.c, c), 0.5), vscale(vadd(prev.side, side), (prev.pul.r + pul.r) / 4));
          point(meta.pulleys[prev.pul.id].node, { x: mid[0], y: mid[1], z: mid[2] });
        }
        const sp = vadd(c, vscale(side, pul.r * 1.8));
        const sidesite = addSite(node, { x: sp[0], y: sp[1], z: sp[2] });
        items.push({ kind: 'geom', name: `pul${pul.id}`, pul, c, side, sidesite });
      } else if (a.t === 'gap') { // between two pulleys: a ring that slides from one to the other (see strands.js)
        const g = gapOf(doc, a);
        if (!g) return;
        point(meta.pulleys[g.p.id].node, anchorPos(doc, a));
        items[items.length - 1].gap = [`pul${g.p.id}`, `pul${g.q.id}`];
      }
    });
    const goesBy = (it) => it && (it.kind === 'geom' || it.gap);
    while (goesBy(items[0])) items.shift();
    while (goesBy(items[items.length - 1])) items.pop();
    if (items.length < 2) continue;
    const tname = `str${s.id}`;
    // A string that touches things has spare points on every free stretch, to be put where it bends over
    // something (see rope.js); until then they sit on one of its own points and count for nothing. The
    // branch at the end never pulls: it is there so that the string may come to push any body, and it is
    // cut off as soon as the model is compiled.
    const legs = [];
    let path = '';
    const xmlOf = (it) => (it.kind === 'site' ? `<site site="${it.name}"/>` : `<geom geom="${it.name}" sidesite="${it.sidesite}"/>`);
    items.forEach((it, i) => {
      path += xmlOf(it);
      const next = items[i + 1];
      if (free || !next) return;
      const home = it.kind === 'site' ? it : next, spare = Array.from({ length: it.inner ? 0 : it.gap || next.gap ? 10 : Math.max(4, Math.min(8, Math.floor(56 / items.length))) }, () => addSite(home.node, home.p));
      legs.push({ from: it.name, to: next.name, home: home.name, before: home === it, spare });
      path += spare.map((n) => `<site site="${n}"/>`).join('');
    });
    if (legs.length) path += `<pulley divisor="1000000"/>${reachAll()}`;
    const rest = L0[s.id];
    let attrs = '';
    if (s.kind === 'elastic') {
      const pre = (s.pretension ?? 4) / 1000;
      const k = s.stiffness ?? 60;
      if (rest !== undefined) attrs = ` stiffness="${f(k)}" springlength="0 ${f(Math.max(0.001, rest - pre))}"`;
    } else if (s.kind === 'spring') { // pushes as well as it pulls
      const k = s.stiffness ?? RODS.spring.stiffness;
      if (rest !== undefined) attrs = ` stiffness="${f(k)}" springlength="${f(rest + (s.pretension || 0) / 1000)}"`;
    } else if (s.kind === 'piston') {
      const F = s.fmax ?? RODS.piston.force, name = `piston${s.id}`, L = rest ?? 0.05;
      actuatorXml.push(`<position name="${name}" tendon="${tname}" kp="${DEFAULTS.winchKp}" dampratio="1" ctrlrange="${f(L * RODS.piston.min, L * RODS.piston.max)}" forcerange="${f(-F, F)}"/>`);
      meta.pistons[s.id] = { actuator: name };
    } else if (!winch && rest !== undefined) {
      // a plain string: inextensible (hard limit), or a stiff cord that stretches a little if it has a stiffness
      attrs = s.stiffness > 0 ? ` stiffness="${f(s.stiffness)}" springlength="0 ${f(rest)}"` : ` limited="true" range="0 ${f(rest)}"`;
    }
    tendonXml.push(`<spatial name="${tname}" width="0.0006" damping="${s.kind === 'spring' ? f(0.06 * Math.sqrt(s.stiffness ?? RODS.spring.stiffness)) : 0.3}"${attrs}>${path}</spatial>`);
    meta.strings[s.id] = { tendon: tname, legs, heads, gaps: items.flatMap((it, i) => (it.gap ? [{ i, of: it.gap }] : [])), size: items.length + legs.reduce((n, l) => n + l.spare.length, 0), kind: s.kind, winch: winch ? winch.id : null, wind: s.wind === -1 ? -1 : 1 };
    if (winch) {
      const fmax = winchForce(winch);
      const len = rest ?? 0.1;
      const aname = `winch${winch.id}_${s.id}`;
      actuatorXml.push(`<position name="${aname}" tendon="${tname}" kp="${DEFAULTS.winchKp}" dampratio="1" ctrlrange="0 ${f(len * 2 + 0.05)}" forcerange="${f(-fmax)} 0"/>`);
      meta.strings[s.id].actuator = aname;
      const sp = servoSpec(winch), how = drum.get(winch);
      if (how) meta.strings[s.id].drum = { joint: `servo${how === 'shaft' ? mountOf(doc, winch).part.id : winch.id}_j`, r: mm(winch.r) };
      else if (sp) meta.strings[s.id].speed = rad(sp.speed) * mm(winch.r); // m/s of string
    }
  }

  // ---- bodies -------------------------------------------------------------
  const out = [];
  const indent = (d) => '  '.repeat(d);
  const partGeom = (part) => {
    if (part.w) return ''; // a pulley: its round is among the extras
    if (isBlock(part)) {
      const h = part.s.map((n) => (n * P) / 2 - 0.05), c = part.s.map((n) => ((n - 1) * P) / 2);
      if (part.toy === 'ball') return `<geom name="geom${part.id}" type="sphere" size="${fm([h[0]])}" pos="${fm(c)}" mass="${f(part.mass / 1000)}" condim="6" friction="1 0.002 0.0003" contype="1" conaffinity="65535"/>`;
      if (part.toy === 'skittle') return `<geom name="geom${part.id}" type="cylinder" size="0.0062 0.009" pos="0.004 0.004 0.00505" mass="${f(part.mass * 0.8 / 1000)}" contype="1" conaffinity="65535"/><geom type="cylinder" size="0.0042 0.007" pos="0.004 0.004 0.021" mass="${f(part.mass * 0.2 / 1000)}" contype="1" conaffinity="65535"/>`;
      if (part.ramp) return `<geom name="geom${part.id}" type="mesh" mesh="ramp${part.id}" density="${DEFAULTS.blockDensity}" friction="1 0.005 0.0001" contype="1" conaffinity="65535"/>`;
      if (part.wheel) { const k = wheelAxis(part), r = Math.max(...h) - (part.gear ? 0.35 : 0); return `<geom name="geom${part.id}" type="cylinder" size="${fm([r, 3.6])}" pos="${fm(c)}" zaxis="${[0, 1, 2].map((i) => +(i === k)).join(' ')}" density="900" condim="4" friction="1.1 0.003 0.0001" contype="1" conaffinity="65535"/>`; }
      return `<geom name="geom${part.id}" type="box" size="${fm(h)}" pos="${fm(c)}" ${part.mass > 0 ? `mass="${f(part.mass / 1000)}"` : `density="${DEFAULTS.blockDensity}"`} contype="1" conaffinity="65535"/>`;
    }
    if (isServo(part)) {
      const b = servoLocalBox(part), sp = servoSpec(part) || SERVO_MODELS.SG90;
      return `<geom name="geom${part.id}" type="box" size="${fm(b.h)}" pos="${fm(b.c)}" mass="${f(sp.mass)}" contype="1" conaffinity="65535"/>`;
    }
    const len = (part.holes - 1) * P;
    const bit = 1 << (1 + ((((part.layer - 1) % 14) + 14) % 14));
    return `<geom name="geom${part.id}" type="box" size="${f(mm(len / 2 + BEAM_W / 2), mm(BEAM_W / 2), mm(BEAM_W / 2))}" pos="${f(mm(len / 2), 0, 0)}" density="${DEFAULTS.density}" contype="${bit}" conaffinity="${bit | 1}" rgba="0.8 0.2 0.2 1"/>`;
  };
  const openBody = (part, parentPose, depth) => {
    const r = relPose(parentPose, poses.get(part.id));
    out.push(`${indent(depth)}<body name="${bodyName(part.id)}" pos="${fm(r.pos)}" quat="${f(...r.quat)}">`);
    meta.parts[part.id] = bodyName(part.id);
  };
  const fill = (part, depth) => {
    out.push(indent(depth) + partGeom(part));
    for (const x of extras.get(part.id)) out.push(indent(depth) + x);
  };
  const emitCluster = (c, parentPose, depth) => {
    const kids = children.get(c) || [];
    if (c === gc) {
      for (const part of members.get(c) || []) { openBody(part, IDENT, depth); fill(part, depth + 1); out.push(`${indent(depth)}</body>`); }
      for (const k of kids) emitCluster(k, IDENT, depth);
      return;
    }
    const [rep, ...rest] = members.get(c);
    const pose = poses.get(rep.id);
    openBody(rep, parentPose, depth);
    const linkTo = parent.get(c);
    if (!linkTo) {
      out.push(`${indent(depth + 1)}<freejoint name="free${rep.id}"/>`);
    } else {
      const j = linkTo.edge.joint;
      const sv = j.kind === 'servo' ? (j.drum ? drumParams(j.obj) : servoParams(j.obj)) : null;
      const range = sv ? sv.range : j.obj.free || j.rolls ? null : (j.obj.range || [-170, 170]);
      const lim = range ? ` range="${f(rad(range[0] - (sv && isServo(j.obj) ? 3 : 0)), rad(range[1] + (sv && isServo(j.obj) ? 3 : 0)))}"` : '';
      out.push(`${indent(depth + 1)}<joint name="${j.name}" type="hinge" pos="${fm(localPt(pose, j.pos))}" axis="${f(...localDir(pose, vscale(j.axis, linkTo.sign)))}"${lim} damping="${DEFAULTS.jointDamping}" armature="${f(sv ? sv.armature : DEFAULTS.armature)}"${sv?.spin ? ` frictionloss="${f(sv.tmax * 0.05)}"` : ''}/>`);
      (meta.pins[j.id] ||= []).push(j.name);
      if (sv?.spin && !meta.servos[j.id]) {
        // a DC motor: full torque when stalled, none left at top speed; it brakes when it is not driven
        actuatorXml.push(`<velocity name="servo${j.id}" joint="${j.name}" kv="${f(sv.tmax / sv.spin)}" ctrlrange="${f(-sv.spin, sv.spin)}" forcerange="${f(-sv.tmax, sv.tmax)}"/>`);
        meta.servos[j.id] = { actuator: `servo${j.id}`, joint: j.name, spin: sv.spin };
      } else if (sv && !meta.servos[j.id]) {
        actuatorXml.push(`<position name="servo${j.id}" joint="${j.name}" kp="${f(sv.kp)}" dampratio="1" ctrlrange="-3.1416 3.1416" forcerange="${f(-sv.tmax, sv.tmax)}"/>`);
        meta.servos[j.id] = { actuator: `servo${j.id}`, joint: j.name, speed: sv.speed };
      }
    }
    fill(rep, depth + 1);
    for (const part of rest) { openBody(part, pose, depth + 1); fill(part, depth + 2); out.push(`${indent(depth + 1)}</body>`); }
    for (const k of kids) emitCluster(k, pose, depth + 1);
    out.push(`${indent(depth)}</body>`);
  };
  emitCluster(gc, IDENT, 2);
  for (const c of freeRoots) emitCluster(c, IDENT, 2);

  // ---- loop closures ------------------------------------------------------
  const eqXml = [];
  for (const e of edges) {
    if (e.used) continue;
    const [a, b] = e.a === gc ? [e.b, e.a] : [e.a, e.b];
    const b2 = b === gc ? '' : ` body2="${clusterBody(b)}"`;
    const pose = poses.get(repOf(a));
    // in one plane one point is enough (everything turns about the same axis); in space a hinge
    // needs two points on its axis
    const pts = flat ? [e.joint.pos] : [vadd(e.joint.pos, vscale(e.joint.axis, 4)), vadd(e.joint.pos, vscale(e.joint.axis, -4))];
    for (const p of pts) eqXml.push(`<connect body1="${clusterBody(a)}"${b2} anchor="${fm(localPt(pose, p))}"/>`);
    if (e.joint.kind === 'servo') warnings.push({ level: 'warn', text: 'Un servo chiude un anello del meccanismo e non può muoverlo: spostalo su un altro perno.', ids: [e.joint.id] });
  }

  // ---- gears: two that touch, turning on the same piece, go round together, each its own way
  const turnsOn = (g) => {
    const c = find(g.id), n = NVEC['xyz'[wheelAxis(g)]], hub = hubOf(g);
    return edges.filter((e) => e.used && (e.a === c || e.b === c) && Math.abs(Math.abs(vdot(e.joint.axis, n)) - 1) < 1e-6 && Math.hypot(...vcross(vsub(hub, e.joint.pos), n)) < 0.5).map((e) => {
      const kid = parent.get(e.b)?.edge === e ? e.b : e.a;
      return { on: e.a === c ? e.b : e.a, joint: e.joint.name, s: vdot(e.joint.axis, n) * parent.get(kid).sign * (kid === c ? 1 : -1) };
    });
  };
  const geared = new Set(), linked = []; // linked: joints that can only turn together
  let sleepy = !opts.awake && doc.parts.some((p) => p.toy);
  for (const [a, b] of meshes(doc)) {
    const A = turnsOn(a), B = turnsOn(b), p = A.find((x) => B.some((y) => y.on === x.on)), q = p && B.find((y) => y.on === p.on), k = p && [p.joint, q.joint].sort().join();
    if (!p || p.joint === q.joint || geared.has(k)) continue;
    geared.add(k); linked.push([p.joint, q.joint]);
    eqXml.push(`<joint joint1="${p.joint}" joint2="${q.joint}" polycoef="0 ${f((-rimSize(b) / rimSize(a)) * p.s * q.s)} 0 0 0"/>`);
  }

  // ---- belts: what runs over one pulley runs over the next. Each one's turning is measured from the piece
  // that keeps them at their distance, through the hinges it has on its own axis.
  for (const { s, wheels, R, S, n } of belts) {
    const info = meta.strings[s.id];
    const from = wheels.map((w) => { // cluster -> how the pulley turns as seen from there: [{joint, s}]
      const out = new Map([[find(spools.get(w).id), []]]), queue = [...out.keys()], hub = poses.get(spools.get(w).id).pos;
      while (queue.length) {
        const c = queue.shift();
        for (const e of edges) {
          const o = e.a === c ? e.b : e.b === c ? e.a : null;
          if (o === null || !e.used || out.has(o) || Math.abs(Math.abs(vdot(e.joint.axis, n)) - 1) > 1e-6 || Math.hypot(...vcross(vsub(hub, e.joint.pos), n)) > 0.5) continue;
          const kid = parent.get(e.b)?.edge === e ? e.b : e.a;
          out.set(o, [...out.get(c), { joint: e.joint.name, s: vdot(e.joint.axis, n) * parent.get(kid).sign * (kid === c ? 1 : -1) }]);
          queue.push(o);
        }
      }
      return out;
    });
    const base = [...from[0].keys()].find((c) => from.every((f) => f.has(c)));
    const chain = from.map((f, i) => (base !== undefined ? f.get(base) : f.get(find(mountKey(wheels[i]))) || []));
    for (let i = 0; i + 1 < wheels.length; i++) {
      const terms = new Map();
      for (const [k, sg] of [[i, 1], [i + 1, -1]]) for (const j of chain[k]) terms.set(j.joint, (terms.get(j.joint) || 0) + sg * S[k] * mm(R[k]) * j.s);
      const list = [...terms].filter(([, c]) => Math.abs(c) > 1e-9);
      if (!list.length) continue;
      linked.push(list.map(([j]) => j));
      if (list.length < 3) { // as with gears
        const [[a, p], [b, q] = []] = list;
        eqXml.push(`<joint joint1="${a}"${b ? ` joint2="${b}"` : ''} polycoef="0 ${b ? f(-q / p) : 0} 0 0 0"/>`);
        continue;
      }
      sleepy = false; // MuJoCo cannot put anything to sleep next to this one
      const name = `belt${s.id}_${i}`;
      tendonXml.push(`<fixed name="${name}">${list.map(([j, c]) => `<joint joint="${j}" coef="${f(c * 1000)}"/>`).join('')}</fixed>`);
      eqXml.push(`<tendon tendon1="${name}" polycoef="0 0 0 0 0"/>`);
    }
    const rest = L0[s.id];
    // pulleys on pieces that go their own way: the belt holds them together, and an elastic one pulls them
    const attrs = base !== undefined || rest === undefined ? '' : s.kind === 'elastic' ? ` damping="0.3" stiffness="${f(s.stiffness ?? 60)}" springlength="0 ${f(Math.max(0.001, rest - (s.pretension ?? 4) / 1000))}"` : ` damping="0.3" limited="true" range="0 ${f(rest + 0.0001)}"`;
    tendonXml.push(`<spatial name="${info.tendon}" width="0.0006"${attrs}>${info.sites.map((q) => `<site site="${q}"/>`).join('')}</spatial>`);
    info.held = base !== undefined;
  }

  // ---- magnets: one bond ready for every loose thing they could catch, off until they touch
  for (const m of doc.parts) {
    if (!m.magnet) continue;
    meta.magnets[m.id] = [];
    for (const t of doc.parts) {
      if (!t.toy || find(t.id) === find(m.id) || find(t.id) === gc) continue;
      const name = `mag${m.id}_${t.id}`;
      eqXml.push(`<weld name="${name}" body1="${bodyName(m.id)}" body2="${bodyName(t.id)}" active="false" solref="0.006 1" solimp="0.95 0.99 0.001"/>`);
      meta.magnets[m.id].push({ toy: t.id, name });
    }
  }

  const ramps = doc.parts.filter((p) => p.ramp);
  // motors that turn together, through belts and gears
  meta.mates = [];
  for (const l of linked) {
    const with_ = meta.mates.filter((m) => l.some((j) => m.has(j)));
    meta.mates = [...meta.mates.filter((m) => !with_.includes(m)), new Set([...l, ...with_.flatMap((m) => [...m])])];
  }
  meta.mates = meta.mates.map((m) => Object.keys(meta.servos).filter((id) => meta.servos[id].spin && m.has(meta.servos[id].joint))).filter((l) => l.length > 1);

  const g = doc.settings?.gravity === false ? '0 0 0' : '0 0 -9.81';
  // Loose things that lie still are left out of the sums until something touches them: a playground
  // full of crates costs a fifth of what it would.
  const xml = `<mujoco model="robotbuilder">
  <compiler angle="radian" autolimits="true"/>
  <option timestep="0.0005" integrator="implicitfast" gravity="${g}">${sleepy ? '<flag sleep="enable"/>' : ''}</option>
  <size memory="40M"/>
  <default>
    <joint solreflimit="0.002 1" solimplimit="0.99 0.999 0.001"/>
    <tendon solreflimit="0.002 1" solimplimit="0.99 0.999 0.001"/>
    <equality solref="0.002 1" solimp="0.99 0.999 0.001"/>
  </default>
${ramps.length ? `  <asset>\n${ramps.map((p) => `    <mesh name="ramp${p.id}" vertex="${rampCorners(p).map((v) => fm(v)).join(' ')}"/>`).join('\n')}\n  </asset>\n` : ''}  <worldbody>
    <geom name="floor" type="plane" pos="0 0 ${f(mm(FLOOR.z))}" size="1 1 0.01" contype="1" conaffinity="65535"/>
${doc.parts.some((p) => p.toy || (p.wheel && !p.gear)) ? hillBoxes().map(([c, h]) => `    <geom type="box" pos="${fm(c)}" size="${fm(h)}" contype="1" conaffinity="65535"/>`).join('\n') : ''}
${extras.get(G).map((x) => '    ' + x).join('\n')}
${out.join('\n')}
  </worldbody>
  <tendon>
    ${tendonXml.join('\n    ')}
  </tendon>
  <equality>
    ${eqXml.join('\n    ')}
  </equality>
  <actuator>
    ${actuatorXml.join('\n    ')}
  </actuator>
</mujoco>`;
  return { xml, meta, warnings };
}

export { LAYER };
