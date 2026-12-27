// MuJoCo (WebAssembly) wrapper: compile the document, step it, read results back.
import loadMujoco from '@mujoco/mujoco';
import { buildMJCF } from './mjcf.js';
import { qMul, qRot, RODS, beltOf, partPose, NVEC, fam, wheelOf } from './model.js';
import { beltPath } from './belt.js';
import { Strands } from './strands.js';
import { struck, around, passages } from './rope.js';

let mj = null;
export async function initPhysics() {
  if (!mj) mj = await loadMujoco();
  return mj;
}

// The way round a pulley between two points of it (m): what goes between them, ends left out.
function arc(data, g, a, p) {
  const X = data.geom_xmat, C = data.geom_xpos, c = [C[3 * g], C[3 * g + 1], C[3 * g + 2]], ax = [X[9 * g + 2], X[9 * g + 5], X[9 * g + 8]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ra = [a[0] - c[0], a[1] - c[1], a[2] - c[2]], rp = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  const ha = dot(ra, ax), hp = dot(rp, ax);
  const e1 = [ra[0] - ha * ax[0], ra[1] - ha * ax[1], ra[2] - ha * ax[2]];
  const r = Math.hypot(...e1) || 1e-9;
  e1[0] /= r; e1[1] /= r; e1[2] /= r;
  const e2 = [ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0]];
  const d = Math.atan2(dot(rp, e2), dot(rp, e1)); // signed angle from a to p, the short way round
  const steps = Math.max(2, Math.ceil(Math.abs(d) / 0.2)), out = [];
  for (let s = 1; s < steps; s++) {
    const ang = (d * s) / steps, h = ha + ((hp - ha) * s) / steps, cs = Math.cos(ang) * r, sn = Math.sin(ang) * r;
    out.push([c[0] + cs * e1[0] + sn * e2[0] + h * ax[0], c[1] + cs * e1[1] + sn * e2[1] + h * ax[1], c[2] + cs * e1[2] + sn * e2[2] + h * ax[2]]);
  }
  return out;
}
function round(pts, bend, g) { pts.over.push(g); pts.wraps.push(pts.length + Math.floor((bend.length + 1) / 2) - 1); pts.push(...bend); }

// The bends of a string over the pulleys it goes between are a few points of their rims: here it follows them.
function overRims(pts, data, geoms, model) {
  if (!geoms.length) return pts;
  const X = data.geom_xmat, C = data.geom_xpos, R = geoms.map((g) => model.geom_size[3 * g]), out = [];
  const on = (p, i) => { const g = geoms[i], e = [0, 1, 2].map((k) => p[k] - C[3 * g + k]), h = e[0] * X[9 * g + 2] + e[1] * X[9 * g + 5] + e[2] * X[9 * g + 8]; return Math.abs(h) < 0.0004 && Math.abs(Math.sqrt(Math.max(0, e[0] * e[0] + e[1] * e[1] + e[2] * e[2] - h * h)) - R[i]) < 0.00015; };
  out.wraps = []; out.over = [];
  let j = 0, run = null;
  pts.forEach((p, i) => {
    const last = out[out.length - 1], k = last ? geoms.findIndex((_, m) => on(last, m) && on(p, m)) : -1;
    if (run && run.g !== geoms[k]) { out.over.push(run.g); out.wraps.push(Math.floor((run.from + out.length - 1) / 2)); run = null; }
    if (k >= 0) { run ||= { g: geoms[k], from: out.length - 1 }; out.push(...arc(data, geoms[k], last, p)); }
    if (pts.wraps[j] === i) { out.wraps.push(out.length); out.over.push(pts.over[j]); j++; }
    out.push(p);
  });
  if (run) { out.over.push(run.g); out.wraps.push(Math.floor((run.from + out.length - 1) / 2)); }
  return out;
}

function tendonLine(data, t) {
  const adr = data.ten_wrapadr[t], num = data.ten_wrapnum[t];
  const xp = data.wrap_xpos, obj = data.wrap_obj;
  const pts = [];
  pts.wraps = []; // index of the middle of each arc around a pulley
  pts.over = []; // and which pulley (geom) each one goes round
  for (let k = 0; k < num; k++) {
    const i = adr + k;
    const p = [xp[3 * i], xp[3 * i + 1], xp[3 * i + 2]], last = pts[pts.length - 1];
    const o = obj[i];
    if (o >= 0 && k > 0 && obj[i - 1] === o) round(pts, arc(data, o, last, p), o); // second tangent point on a pulley
    else if (last && Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) + Math.abs(p[2] - last[2]) < 1e-7) continue; // a spare point
    pts.push(p);
  }
  return pts;
}

// A string tied in the hole of a beam is seen going into it: the middle of the hole at either end.
function capped(pts, data, heads) {
  const at = (s) => [data.site_xpos[3 * s], data.site_xpos[3 * s + 1], data.site_xpos[3 * s + 2]];
  if (heads?.[0] >= 0) { pts.unshift(at(heads[0])); pts.wraps = pts.wraps.map((i) => i + 1); }
  if (heads?.[1] >= 0) pts.push(at(heads[1]));
  return pts;
}
const headIds = (model, info) => info.heads?.map((n) => (n ? mj.mj_name2id(model, mj.mjtObj.mjOBJ_SITE.value, n) : -1));

// Where a string through these anchors really runs in the design, before there is one: points in mm,
// and in `on` the pulleys it leans on. Only the pieces it touches are compiled, so it is quick.
export function stringRoute(doc, anchors, kind = 'string', touch = true) {
  if (!mj || anchors.length < 2) return null;
  const has = (k) => new Set(anchors.map((a) => a[k])), parts = has('part'), ids = has('id'), near = has('id2');
  const small = { ...doc, pins: [], glue: [], pulleys: doc.pulleys.filter((w) => ids.has(w.id) || near.has(w.id)), winches: doc.winches.filter((w) => ids.has(w.id)), strings: [{ id: 0, kind, anchors, touch }] }, mouths = new Map([[0, passages(doc, anchors)]]);
  let out = null;
  try {
    for (let n = 0; n < 4; n++) {
      small.parts = doc.parts.filter((p) => parts.has(p.id));
      const next = routeIn(small, mouths);
      if (!next) return out;
      out = next;
      // something else in the way: once more, with that and what stands around it
      const rest = doc.parts.filter((p) => !parts.has(p.id));
      if (!touch || !struck(rest, out)) break;
      for (const p of around(rest, out, 45)) parts.add(p.id);
    }
  } catch { /* what we have */ }
  return out;
}
function routeIn(doc, mouths) {
  let m = null, d = null;
  try {
    const { xml, meta } = buildMJCF(doc, { mouths });
    if (!meta.strings[0]) return null;
    m = mj.MjModel.from_xml_string(xml); d = new mj.MjData(m);
    const own = new Strands(mj, doc, meta);
    if (own.any) { own.bind(m, d); own.lay(); } else mj.mj_forward(m, d);
    const line = capped(overRims(tendonLine(d, mj.mj_name2id(m, mj.mjtObj.mjOBJ_TENDON.value, meta.strings[0].tendon)), d, own.rims(0), m), d, headIds(m, meta.strings[0])), out = line.map((p) => p.map((v) => v * 1000));
    out.on = new Set(doc.pulleys.filter((w) => line.over.includes(mj.mj_name2id(m, mj.mjtObj.mjOBJ_GEOM.value, `pul${w.id}`))).map((w) => w.id));
    return out;
  } finally { d?.delete(); m?.delete(); }
}

// Ready to run. Things that lie still are put to sleep to save work, and not everything can be there with
// them: should that be the trouble, it runs with everything awake. A test must always start.
export function simulate(doc) {
  try { return new Sim(doc); } catch (e) {
    if (!doc.parts.some((p) => p.toy)) throw e;
    console.warn('Sonno spento:', e);
    return new Sim(doc, { awake: true });
  }
}

export class Sim {
  constructor(doc, opts = {}) {
    this.doc = doc;
    // pass 1: measure the rest length of every string in the design pose
    const first = buildMJCF(doc, opts);
    const m1 = mj.MjModel.from_xml_string(first.xml);
    const d1 = new mj.MjData(m1);
    this.strands = new Strands(mj, doc, first.meta);
    if (this.strands.any) { this.strands.bind(m1, d1); this.strands.lay(); } else mj.mj_forward(m1, d1);
    const lengths = {};
    for (const [sid, info] of Object.entries(first.meta.strings)) {
      const id = mj.mj_name2id(m1, mj.mjtObj.mjOBJ_TENDON.value, info.tendon);
      const s = doc.strings.find((q) => String(q.id) === sid);
      if (id >= 0) lengths[sid] = d1.ten_length[id] + (s.kind === 'string' ? (s.slack || 0) / 1000 : 0); // more string than it takes to get there
    }
    d1.delete(); m1.delete();
    // pass 2: the real model, with rope lengths and spring rest lengths baked in
    const built = buildMJCF(doc, { ...opts, lengths });
    this.xml = built.xml;
    this.meta = built.meta;
    this.warnings = built.warnings;
    this.lengths = lengths;
    this.model = mj.MjModel.from_xml_string(built.xml);
    this.data = new mj.MjData(this.model);
    if (this.strands.any) this.strands.bind(this.model, this.data);
    const id = (type, name) => mj.mj_name2id(this.model, mj.mjtObj[type].value, name);
    this.bodyId = {};
    for (const [pid, name] of Object.entries(this.meta.parts)) this.bodyId[pid] = id('mjOBJ_BODY', name);
    this.headId = {}; for (const [sid, info] of Object.entries(this.meta.strings)) this.headId[sid] = headIds(this.model, info);
    this.tendonId = {}; this.actId = {}; this.rest = {};
    for (const [sid, info] of Object.entries(this.meta.strings)) {
      this.tendonId[sid] = id('mjOBJ_TENDON', info.tendon);
      if (info.actuator) this.actId[sid] = id('mjOBJ_ACTUATOR', info.actuator);
    }
    this.pistonId = {}; for (const [sid, p] of Object.entries(this.meta.pistons)) this.pistonId[sid] = id('mjOBJ_ACTUATOR', p.actuator);
    this.servoId = {}; this.servoDof = {};
    for (const [pinId, s] of Object.entries(this.meta.servos)) {
      this.servoId[pinId] = id('mjOBJ_ACTUATOR', s.actuator);
      const j = id('mjOBJ_JOINT', s.joint);
      this.servoDof[pinId] = this.model.jnt_dofadr[j];
    }
    this.pinJoint = {};
    for (const [pinId, names] of Object.entries(this.meta.pins)) {
      const j = id('mjOBJ_JOINT', names[0]);
      this.pinJoint[pinId] = { qpos: this.model.jnt_qposadr[j], dof: this.model.jnt_dofadr[j] };
    }
    this.magnets = Object.entries(this.meta.magnets).map(([mid, list]) => ({
      id: mid, body: this.bodyId[mid], geom: id('mjOBJ_GEOM', `geom${mid}`), half: doc.parts.find((p) => String(p.id) === mid).s.map((n) => n * 0.004), on: false,
      catches: list.map((c) => ({ toy: c.toy, eq: id('mjOBJ_EQUALITY', c.name), body: this.bodyId[c.toy], held: false, f: null })),
    })).filter((m) => m.catches.length);
    this.limitType = mj.mjtConstraint.mjCNSTR_LIMIT_TENDON.value;
    this.gentle(doc); this.fitPistons();
    // strings on a drum that something else turns: they wind in and out as it goes round
    this.drums = Object.entries(this.meta.strings).filter(([, s]) => s.drum).map(([sid, s]) => {
      const j = id('mjOBJ_JOINT', s.drum.joint), a = this.actId[sid], reel = this.reels.find((r) => r.a === a);
      return j >= 0 && { a, t: this.tendonId[sid], dof: this.model.jnt_dofadr[j], k: s.wind * s.drum.r, L0: lengths[sid] ?? 0, give: reel?.give ?? 0.003, reel, wound: 0 };
    }).filter(Boolean);
    this.time = 0;
    this.frozen = new Map(); // part id -> joints kept where they are
    this.stir = new Set(); // bodies let go of: at rest they may be asleep (see the sleep flag in mjcf.js), and must notice
    this.pace = {}; // motor id -> rad/s (servo) or m/s (winch) it must not exceed for now
    this.travel = 0; this.heard = { travel: 0, time: 0 }; // how far the motors have turned so far (rad)
    this.snaps = new Set(); // ids of strings seen jumping round a pulley
    this.setControls({}, true);
    mj.mj_forward(this.model, this.data);
  }

  // A winch pulls a mechanism with all it has. Something loose (a crate on a hook, or its own machine
  // along the ground) gets little more than its weight, so that jammed under a beam it stays there
  // instead of being squeezed until it flies off, and what hangs soon stops swinging.
  gentle(doc) {
    const M = this.model, g = 9.81, kp = (a) => M.actuator_gainprm[(M.actuator_gainprm.length / M.nu) * a];
    const body = (a) => (a.part !== undefined ? this.bodyId[a.part] : a.t === 'winch' ? this.bodyId[this.meta.winches[a.id]?.node] : 0) || 0;
    const root = (b) => M.body_rootid[b], free = (b) => b > 0 && M.jnt_type[M.body_jntadr[b]] === mj.mjtJoint.mjJNT_FREE.value;
    const busy = new Set([...Object.values(this.servoDof).map((d) => root(M.dof_bodyid[d])), ...doc.winches.map((w) => root(body({ t: 'winch', id: w.id })))]);
    this.reels = [];
    for (const [sid, a] of Object.entries(this.actId)) {
      const list = doc.strings.find((s) => String(s.id) === sid).anchors, info = this.meta.strings[sid], first = list[0].t === 'winch';
      const ends = [list[0], list[list.length - 1]].map((e) => root(body(e))), tied = ends[first ? 1 : 0], loose = ends[0] !== ends[1] && ends.some(free);
      let cap = -M.actuator_forcerange[2 * a];
      if (loose) {
        for (const b of ends) if (free(b)) cap = Math.min(cap, Math.max(0.25, 2 * g * M.body_subtreemass[b]));
        M.actuator_forcerange[2 * a] = -cap;
        if (free(tied) && !busy.has(tied)) {
          const d = M.jnt_dofadr[M.body_jntadr[tied]];
          for (let k = 0; k < 3; k++) { M.dof_damping[d + k] = M.body_subtreemass[tied] / 0.5; M.dof_damping[d + 3 + k] = M.body_inertia[3 * tied + k] / 0.25; }
        }
      }
      this.reels.push({ sid, a, t: this.tendonId[sid], winch: String(info.winch), wind: info.wind, give: cap / kp(a), first, stop: loose ? 0.014 : 0 });
    }
  }
  // A piston is as stiff and as strong as what it moves can bear: a single block weighs a third of a gram,
  // and full force would shoot it away in one step.
  fitPistons() {
    const M = this.model, n = M.actuator_gainprm.length / M.nu, b = M.actuator_biasprm.length / M.nu, dt = M.opt.timestep;
    for (const [sid, a] of Object.entries(this.pistonId)) {
      const m = 1 / Math.max(1e-6, M.tendon_invweight0[this.tendonId[sid]]), kp = Math.min(M.actuator_gainprm[n * a], m * (0.4 / dt) ** 2), F = Math.min(M.actuator_forcerange[2 * a + 1], m * 3000);
      M.actuator_gainprm[n * a] = kp; M.actuator_biasprm[b * a + 1] = -kp; M.actuator_biasprm[b * a + 2] = -2 * Math.sqrt(kp * m);
      M.actuator_forcerange[2 * a] = -F; M.actuator_forcerange[2 * a + 1] = F;
    }
  }
  // Is what hangs from the strings of a winch, at both ends, fixed to the ground? Then nothing can come of it.
  stuck(winchId) {
    const w = this.model.body_weldid, at = (a) => (a.t === 'winch' ? this.bodyId[this.meta.winches[a.id]?.node] : a.part !== undefined ? this.bodyId[a.part] : 0) || 0;
    const own = this.doc.strings.filter((s) => !s.loop && s.anchors.some((a) => a.t === 'winch' && String(a.id) === String(winchId)));
    return own.length > 0 && own.every((s) => s.anchors.every((a) => a.t === 'pulley' || a.t === 'gap' || w[at(a)] === 0));
  }
  // How far a winch can have turned with its strings as they are now (mm). Beyond this it would only
  // pull harder on something that does not move, or bring what hangs right up to the last pulley.
  reach(winchId) {
    let mm = Infinity;
    for (const r of this.reels) if (r.winch === String(winchId) && r.wind > 0) mm = Math.min(mm, ((this.lengths[r.sid] ?? 0) - this.data.ten_length[r.t] + Math.min(r.give, this.left(r))) * 1000);
    return mm;
  }
  // What hangs from it, how far it still is from the last pulley (m). Infinity if nothing hangs.
  left(r) {
    if (!r.stop) return Infinity;
    const legs = this.strands.legs(r.sid);
    if (legs) { const l = legs[r.first ? legs.length - 1 : 0]; return Math.hypot(...l.a.map((v, k) => v - l.b[k])) - r.stop; }
    const D = this.data, x = D.wrap_xpos, n = D.ten_wrapnum[r.t], i = D.ten_wrapadr[r.t] + (r.first ? n - 1 : 0), j = i + (r.first ? -1 : 1);
    return Math.hypot(x[3 * i] - x[3 * j], x[3 * i + 1] - x[3 * j + 1], x[3 * i + 2] - x[3 * j + 2]) - r.stop;
  }

  // controls: { winch: {winchId: mm the drum has turned}, servo: {id: deg} }
  // A string that winds on the drum gets shorter by that much, one that unwinds gets longer.
  // Motors with a known top speed (the standard servo models) travel towards the new target at
  // that speed; the others jump to it.
  setControls(c, instant = false) {
    const ctrl = this.data.ctrl;
    this.target ||= new Map();
    const set = (a, v, max, id) => {
      const speed = this.pace?.[id] ? Math.min(max || Infinity, this.pace[id]) : max;
      if (!speed || instant) { ctrl[a] = v; this.target.delete(a); } else this.target.set(a, { v, speed });
    };
    for (const [sid, a] of Object.entries(this.actId)) {
      const info = this.meta.strings[sid];
      if (info.drum) { if (instant) set(a, this.lengths[sid] ?? 0); continue; }
      const turn = (c.winch?.[info.winch] ?? 0) / 1000;
      set(a, Math.max(0, (this.lengths[sid] ?? 0) - info.wind * turn), info.speed, info.winch);
    }
    for (const [sid, a] of Object.entries(this.pistonId)) set(a, this.lengths[sid] + (c.piston?.[sid] ?? 0) / 1000, RODS.piston.speed / 1000, sid);
    for (const m of this.magnets) {
      const on = !!c.magnet?.[m.id];
      if (on === m.on) continue;
      m.on = on;
      if (!on) for (const q of m.catches) { if (q.held) this.stir.add(q.body); q.held = false; q.f = null; this.data.eq_active[q.eq] = 0; }
    }
    this.coast = [];
    for (const [pid, a] of Object.entries(this.servoId)) {
      // out of gear while another motor turns it through a belt or a gear: at a standstill it would hold it back
      if (!c.servo?.[pid] && this.meta.mates.some((l) => l.includes(pid) && l.some((q) => c.servo?.[q]))) { this.target.delete(a); this.coast.push([a, this.servoDof[pid]]); continue; }
      const w = this.meta.servos[pid].spin; // turning for ever: a speed in percent, reached in a tenth of a second
      if (w) set(a, (Math.max(-100, Math.min(100, c.servo?.[pid] ?? 0)) / 100) * w, w * 10);
      else set(a, ((c.servo?.[pid] ?? 0) * Math.PI) / 180, this.meta.servos[pid].speed, pid);
    }
  }

  // A magnet that is on pulls every loose thing nearby towards its nearest face, harder the closer
  // it is, and holds it as soon as they touch. Off, it lets go of everything.
  pullMagnets() {
    const M = this.model, D = this.data, R = 0.03;
    for (const m of this.magnets) {
      if (!m.on) continue;
      const X = D.xmat, b = m.body, c = [0, 1, 2].map((k) => m.half[k] - 0.004); // middle of the plate in its own frame
      const at = (v) => [0, 1, 2].map((r) => D.xpos[3 * b + r] + X[9 * b + 3 * r] * v[0] + X[9 * b + 3 * r + 1] * v[1] + X[9 * b + 3 * r + 2] * v[2]);
      const mid = at(c);
      for (const q of m.catches) {
        q.f = null;
        if (q.held) continue;
        const o = [0, 1, 2].map((r) => D.xipos[3 * q.body + r] - mid[r]);
        if (Math.hypot(...o) > 0.09) continue;
        let d = R;
        for (let g = M.body_geomadr[q.body], e = g + M.body_geomnum[q.body]; g < e; g++) d = Math.min(d, mj.mj_geomDistance(M, D, m.geom, g, R, null));
        if (d >= R) continue;
        if (d < 0.0006) { this.bond(m, q); continue; }
        // towards the spot of the plate nearest to its middle
        const l = [0, 1, 2].map((k) => X[9 * b + k] * o[0] + X[9 * b + 3 + k] * o[1] + X[9 * b + 6 + k] * o[2]);
        const p = at(l.map((v, k) => c[k] + Math.max(-m.half[k], Math.min(m.half[k], v)))), u = p.map((v, r) => v - D.xipos[3 * q.body + r]), L = Math.hypot(...u) || 1;
        const w = M.body_subtreemass[q.body] * (14 + 16 * (1 - d / R));
        q.f = { p, F: u.map((v) => (v / L) * w) };
      }
    }
  }
  // They stay the way they are right now, one against the other.
  bond(m, q) {
    const D = this.data, P = D.xpos, Q = D.xquat, a = m.body, b = q.body;
    const inv = [Q[4 * a], -Q[4 * a + 1], -Q[4 * a + 2], -Q[4 * a + 3]], qb = [0, 1, 2, 3].map((k) => Q[4 * b + k]);
    const rel = qRot(inv, [0, 1, 2].map((k) => P[3 * b + k] - P[3 * a + k]));
    const E = this.model.eq_data, wide = E.length / this.model.neq; // numbers kept for each bond: it changes from one MuJoCo to the next
    E.set([0, 0, 0, ...rel, ...qMul(inv, qb), 1], wide * q.eq);
    D.eq_active[q.eq] = 1; q.held = true; q.f = null;
  }
  // What a magnet is holding: ids of the pieces.
  holding(id = null) { return this.magnets.filter((m) => id === null || m.id === String(id)).flatMap((m) => m.catches.filter((q) => q.held).map((q) => q.toy)); }

  step(seconds, drag) {
    const dt = this.model.opt.timestep;
    const n = Math.min(400, Math.max(1, Math.round(seconds / dt)));
    const L = this.data.ten_length, tids = Object.entries(this.tendonId).filter(([sid, t]) => t >= 0 && this.doc.strings.some((s) => String(s.id) === sid && !s.loop && s.anchors.some((a) => a.t === 'pulley')));
    const ctrl = this.data.ctrl, qvel = this.data.qvel, dofs = Object.values(this.servoDof), reel = new Set(Object.values(this.actId));
    for (let i = 0; i < n; i++) {
      const pull = this.magnets.some((m) => m.on);
      if (pull || this.pulled) this.data.xfrc_applied.fill(0);
      this.pulled = pull;
      if (drag) drag(this);
      if (pull) {
        if (i % 4 === 0) this.pullMagnets();
        for (const m of this.magnets) for (const q of m.catches) if (q.f) { this.push(q.body, q.f.F); this.push(m.body, q.f.F.map((v) => -v), q.f.p); }
      }
      for (const l of this.frozen.values()) for (const j of l) { this.data.qpos.set(j.q, j.qa); this.data.qvel.fill(0, j.da, j.da + j.nv); }
      for (const [a, t] of this.target) {
        const d = t.v - ctrl[a], lim = t.speed * dt, go = Math.max(-lim, Math.min(lim, d));
        ctrl[a] += go;
        if (reel.has(a)) this.travel += Math.abs(go) / 0.008;
      }
      for (const [a, d] of this.coast) ctrl[a] = qvel[d];
      // the drum slips on a string that does not give, and the motor feels the pull
      for (const d of this.drums) {
        const lead = d.give + 0.002, top = d.reel?.stop ? Math.min(lead, this.left(d.reel)) : lead;
        d.wound = Math.min(d.wound + d.k * qvel[d.dof] * dt, d.L0 - L[d.t] + top);
        ctrl[d.a] = Math.max(0, d.L0 - d.wound);
        this.data.qfrc_applied[d.dof] = 0;
      }
      for (const d of this.drums) this.data.qfrc_applied[d.dof] += d.k * this.data.actuator_force[d.a];
      for (const r of this.reels) if (r.stop && this.left(r) < 0) ctrl[r.a] = Math.max(ctrl[r.a], L[r.t] - r.give / 2); // up there: hold it, no more
      const before = tids.map(([, t]) => L[t]);
      if (this.stir.size) { // the least touch wakes them
        const X = this.data.xfrc_applied, was = [...this.stir].map((b) => [6 * b + 2, X[6 * b + 2]]);
        for (const [k, v] of was) X[k] = v - 1e-7;
        mj.mj_step(this.model, this.data);
        for (const [k, v] of was) X[k] = v;
        this.stir.clear();
      } else mj.mj_step(this.model, this.data);
      if (this.strands.any) { this.strands.update(dt); for (const b of this.strands.fresh || []) this.stir.add(b); }
      for (const d of dofs) this.travel += Math.abs(qvel[d]) * dt;
      // a string that jumps to the far side of a pulley changes length by millimetres in one
      // half-millisecond step, far faster than anything can move: remember it, the app warns
      tids.forEach(([sid, t], j) => { if (Math.abs(L[t] - before[j]) > 0.002 && !this.strands.moved(sid)) this.snaps.add(sid); });
    }
    // numbers gone mad: MuJoCo puts everything back to the start, with the motors at zero
    if (this.data.time < this.time) throw new Error('unstable simulation');
    this.time = this.data.time;
  }

  bodyPose(partId) {
    const b = this.bodyId[partId];
    if (b === undefined || b < 0) return null;
    const p = this.data.xpos, q = this.data.xquat;
    return { pos: [p[3 * b], p[3 * b + 1], p[3 * b + 2]], quat: [q[4 * b], q[4 * b + 1], q[4 * b + 2], q[4 * b + 3]] };
  }

  // Polyline of a string's current path (m), wrapping arcs included.
  // Which pulley a geom is.
  pulleyOf(g) { return (this.pulleys ||= new Map([...this.doc.pulleys, ...this.doc.winches].map((w) => [mj.mj_name2id(this.model, mj.mjtObj.mjOBJ_GEOM.value, `pul${w.id}`), w.id]))).get(g); }
  // A belt as it runs right now (m), and in `slip` how far it has gone by where it comes onto its first pulley.
  beltNow(sid) {
    const b = ((this.belts ||= {})[sid] ??= (() => { const s = this.doc.strings.find((q) => String(q.id) === String(sid)), o = beltOf(this.doc, s); return o && { ...o, g: this.meta.strings[sid].belt.map((n) => mj.mj_name2id(this.model, mj.mjtObj.mjOBJ_GEOM.value, n)) }; })());
    if (!b) return null;
    const D = this.data, C = b.g.map((g) => Array.from(D.geom_xpos.subarray(3 * g, 3 * g + 3))), ax = (k, c) => [D.geom_xmat[9 * b.g[k] + c], D.geom_xmat[9 * b.g[k] + 3 + c], D.geom_xmat[9 * b.g[k] + 6 + c]];
    const n = ax(0, 2), way = beltPath(C, n, b.R.map((r) => r / 1000), b.S);
    if (!way) return null;
    const m = ax(0, 0), dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]; // a mark on the pulley, against where the belt arrives
    way.slip = (b.S[0] * b.R[0] * (Math.atan2(dot(m, way.e2), dot(m, way.e1)) - way.come)) / 1000; way.round = (2 * Math.PI * b.R[0]) / 1000;
    return way;
  }
  // How far a pulley that turns for real is turned about its axis, against what it is mounted on (rad), or null.
  pulleyTurn(id) {
    const info = this.meta.pulleys[id];
    if (!info?.body) return null;
    const e = ((this.spools ||= {})[id] ??= { b: this.bodyId[`w${id}`], on: info.node === 'G' ? 0 : this.bodyId[info.node] }), Q = this.data.xquat, q = (b) => [Q[4 * b], Q[4 * b + 1], Q[4 * b + 2], Q[4 * b + 3]], inv = ([w, x, y, z]) => [w, -x, -y, -z];
    if (!e.home) { const p = this.doc.parts.find((x) => x.id === info.node); e.home = p ? partPose(p).quat : [1, 0, 0, 0]; e.n = NVEC[fam(wheelOf(this.doc, +id))]; }
    const r = qMul(qMul(e.home, inv(q(e.on))), q(e.b)); // undo what the mount has done
    return 2 * Math.atan2(r[1] * e.n[0] + r[2] * e.n[1] + r[3] * e.n[2], r[0]);
  }
  tendonPath(sid) {
    const t = this.tendonId[sid];
    if (this.meta.strings[sid]?.belt) { const w = this.beltNow(sid); return w && Object.assign(w.pts, { wraps: [], over: [], slip: w.slip, round: w.round }); }
    if (t === undefined || t < 0) return null;
    const r = this.strands.lies(sid);
    if (!r) return capped(overRims(tendonLine(this.data, t), this.data, this.strands.rims(sid), this.model), this.data, this.headId[sid]);
    const pts = []; pts.wraps = []; pts.over = []; pts.loose = true;
    r.legs.forEach((l, i) => {
      const own = l.chain ? l.chain.points() : l.points();
      if (r.arcs[i]) { const g = r.items[i].geom; round(pts, arc(this.data, g, pts[pts.length - 1], own[0]), g); }
      pts.push(...(i && !r.arcs[i] ? own.slice(1) : own));
    });
    return capped(pts, this.data, this.headId[sid]);
  }

  // Tension in newtons (>= 0).
  tension(sid) {
    const t = this.tendonId[sid];
    if (t === undefined || t < 0) return 0;
    const kind = this.meta.strings[sid].kind; // a piston and a spring push as well: how hard, either way
    if (kind === 'piston') return Math.abs(this.data.actuator_force[this.pistonId[sid]] || 0);
    if (kind === 'spring') return this.model.tendon_stiffness[t] * Math.abs(this.data.ten_length[t] - this.model.tendon_lengthspring[2 * t + 1]);
    let T = 0;
    const a = this.actId[sid];
    if (a !== undefined && a >= 0) T += -this.data.actuator_force[a];
    const info = this.meta.strings[sid];
    if (info.kind === 'elastic' || this.model.tendon_stiffness[t] > 0) {
      const L = this.data.ten_length[t];
      const rest = this.model.tendon_lengthspring[2 * t + 1];
      const k = this.model.tendon_stiffness[t];
      if (L > rest) T += k * (L - rest);
    }
    const nefc = this.data.nefc;
    if (nefc > 0) {
      const ty = this.data.efc_type, id = this.data.efc_id, fo = this.data.efc_force;
      for (let i = 0; i < nefc; i++) if (ty[i] === this.limitType && id[i] === t) T += Math.abs(fo[i]);
    }
    return Math.max(0, T);
  }

  tendonLength(sid) {
    const t = this.tendonId[sid];
    if (this.meta.strings[sid]?.belt) return this.beltNow(sid)?.length || 0;
    return t >= 0 ? this.data.ten_length[t] : 0;
  }

  servoTorque(pinId) {
    const a = this.servoId[pinId];
    return a >= 0 ? this.data.actuator_force[a] : 0;
  }

  pinAngle(pinId) {
    const j = this.pinJoint[pinId];
    return j ? (this.data.qpos[j.qpos] * 180) / Math.PI : null;
  }

  // Torque the strings and motors apply at a pin (N*m).
  pinTorque(pinId) {
    const j = this.pinJoint[pinId];
    if (!j) return null;
    return this.data.qfrc_actuator[j.dof] + this.data.qfrc_passive[j.dof] + this.data.qfrc_constraint[j.dof];
  }

  // Total mass (kg) and centre of mass (mm) of everything built.
  massProps() {
    const n = this.model.nbody, bm = this.model.body_mass, xi = this.data.xipos;
    let mass = 0; const c = [0, 0, 0];
    for (let b = 1; b < n; b++) { mass += bm[b]; for (let k = 0; k < 3; k++) c[k] += bm[b] * xi[3 * b + k]; }
    return { mass, com: mass ? c.map((v) => (v / mass) * 1000) : [0, 0, 0] };
  }

  // Hold a piece still in space, wherever it is: every joint between it and the ground stops.
  // False if it cannot move anyway.
  freeze(partId) {
    const M = this.model, out = [];
    for (let b = this.bodyId[partId]; b > 0; b = M.body_parentid[b]) {
      for (let j = M.body_jntadr[b], e = j + M.body_jntnum[b]; j >= 0 && j < e; j++) {
        const free = M.jnt_type[j] === 0, qa = M.jnt_qposadr[j];
        out.push({ qa, da: M.jnt_dofadr[j], nv: free ? 6 : 1, q: Array.from(this.data.qpos.subarray(qa, qa + (free ? 7 : 1))) });
      }
    }
    if (out.length) this.frozen.set(String(partId), out);
    return out.length > 0;
  }
  // The frozen pieces that move together with this one.
  frozenWith(partId) { const w = this.model.body_weldid, b = w[this.bodyId[partId]]; return [...this.frozen.keys()].filter((id) => w[this.bodyId[id]] === b); }
  thaw(partId) { const l = this.frozenWith(partId); for (const id of l) { this.frozen.delete(id); this.stir.add(this.bodyId[id]); } return l.length > 0; }

  // How fast the motors have been turning since you last asked, all together (rad/s).
  motorSpeed() {
    const h = this.heard, dt = this.time - h.time, v = dt > 0 ? (this.travel - h.travel) / dt : 0;
    this.heard = { travel: this.travel, time: this.time };
    return v;
  }

  applyForce(partId, pointWorld, force) {
    const b = this.bodyId[partId];
    if (b === undefined || b < 0) return;
    const xi = this.data.xipos;
    const r = [pointWorld[0] - xi[3 * b], pointWorld[1] - xi[3 * b + 1], pointWorld[2] - xi[3 * b + 2]];
    const x = this.data.xfrc_applied;
    x[6 * b] = force[0]; x[6 * b + 1] = force[1]; x[6 * b + 2] = force[2];
    x[6 * b + 3] = r[1] * force[2] - r[2] * force[1];
    x[6 * b + 4] = r[2] * force[0] - r[0] * force[2];
    x[6 * b + 5] = r[0] * force[1] - r[1] * force[0];
  }

  // One more push (N) on a body, at a point or at its centre.
  push(b, F, at = null) {
    const x = this.data.xfrc_applied, xi = this.data.xipos, r = at ? [0, 1, 2].map((k) => at[k] - xi[3 * b + k]) : [0, 0, 0];
    for (let k = 0; k < 3; k++) { x[6 * b + k] += F[k]; x[6 * b + 3 + k] += r[(k + 1) % 3] * F[(k + 2) % 3] - r[(k + 2) % 3] * F[(k + 1) % 3]; }
  }

  clearForces() { this.data.xfrc_applied.fill(0); }

  dispose() {
    this.data?.delete(); this.model?.delete();
    this.data = this.model = null;
  }
}
