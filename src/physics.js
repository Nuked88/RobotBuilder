// MuJoCo (WebAssembly) wrapper: compile the document, step it, read results back.
import loadMujoco from '@mujoco/mujoco';
import { buildMJCF } from './mjcf.js';

let mj = null;
export async function initPhysics() {
  if (!mj) mj = await loadMujoco();
  return mj;
}

export class Sim {
  constructor(doc) {
    this.doc = doc;
    // pass 1: measure the rest length of every string in the design pose
    const first = buildMJCF(doc);
    const m1 = mj.MjModel.from_xml_string(first.xml);
    const d1 = new mj.MjData(m1);
    mj.mj_forward(m1, d1);
    const lengths = {};
    for (const [sid, info] of Object.entries(first.meta.strings)) {
      const id = mj.mj_name2id(m1, mj.mjtObj.mjOBJ_TENDON.value, info.tendon);
      if (id >= 0) lengths[sid] = d1.ten_length[id];
    }
    d1.delete(); m1.delete();
    // pass 2: the real model, with rope lengths and spring rest lengths baked in
    const built = buildMJCF(doc, { lengths });
    this.xml = built.xml;
    this.meta = built.meta;
    this.warnings = built.warnings;
    this.lengths = lengths;
    this.model = mj.MjModel.from_xml_string(built.xml);
    this.data = new mj.MjData(this.model);
    const id = (type, name) => mj.mj_name2id(this.model, mj.mjtObj[type].value, name);
    this.bodyId = {};
    for (const [pid, name] of Object.entries(this.meta.parts)) this.bodyId[pid] = id('mjOBJ_BODY', name);
    this.tendonId = {}; this.actId = {}; this.rest = {};
    for (const [sid, info] of Object.entries(this.meta.strings)) {
      this.tendonId[sid] = id('mjOBJ_TENDON', info.tendon);
      if (info.actuator) this.actId[sid] = id('mjOBJ_ACTUATOR', info.actuator);
    }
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
    this.limitType = mj.mjtConstraint.mjCNSTR_LIMIT_TENDON.value;
    this.time = 0;
    this.frozen = new Map(); // part id -> joints kept where they are
    this.pace = {}; // motor id -> rad/s (servo) or m/s (winch) it must not exceed for now
    this.travel = 0; this.heard = { travel: 0, time: 0 }; // how far the motors have turned so far (rad)
    this.snaps = new Set(); // ids of strings seen jumping round a pulley
    this.setControls({}, true);
    mj.mj_forward(this.model, this.data);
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
      const turn = (c.winch?.[info.winch] ?? 0) / 1000;
      set(a, Math.max(0, (this.lengths[sid] ?? 0) - info.wind * turn), info.speed, info.winch);
    }
    for (const [pid, a] of Object.entries(this.servoId)) {
      const w = this.meta.servos[pid].spin; // turning for ever: a speed in percent, reached in a tenth of a second
      if (w) set(a, (Math.max(-100, Math.min(100, c.servo?.[pid] ?? 0)) / 100) * w, w * 10);
      else set(a, ((c.servo?.[pid] ?? 0) * Math.PI) / 180, this.meta.servos[pid].speed, pid);
    }
  }

  step(seconds, drag) {
    const dt = this.model.opt.timestep;
    const n = Math.min(400, Math.max(1, Math.round(seconds / dt)));
    const L = this.data.ten_length, tids = Object.entries(this.tendonId).filter(([, t]) => t >= 0);
    const ctrl = this.data.ctrl, qvel = this.data.qvel, dofs = Object.values(this.servoDof), reel = new Set(Object.values(this.actId));
    for (let i = 0; i < n; i++) {
      if (drag) drag(this);
      for (const l of this.frozen.values()) for (const j of l) { this.data.qpos.set(j.q, j.qa); this.data.qvel.fill(0, j.da, j.da + j.nv); }
      for (const [a, t] of this.target) {
        const d = t.v - ctrl[a], lim = t.speed * dt, go = Math.max(-lim, Math.min(lim, d));
        ctrl[a] += go;
        if (reel.has(a)) this.travel += Math.abs(go) / 0.008;
      }
      const before = tids.map(([, t]) => L[t]);
      mj.mj_step(this.model, this.data);
      for (const d of dofs) this.travel += Math.abs(qvel[d]) * dt;
      // a string that jumps to the far side of a pulley changes length by millimetres in one
      // half-millisecond step, far faster than anything can move: remember it, the app warns
      tids.forEach(([sid, t], j) => { if (Math.abs(L[t] - before[j]) > 0.002) this.snaps.add(sid); });
    }
    this.time = this.data.time;
  }

  bodyPose(partId) {
    const b = this.bodyId[partId];
    if (b === undefined || b < 0) return null;
    const p = this.data.xpos, q = this.data.xquat;
    return { pos: [p[3 * b], p[3 * b + 1], p[3 * b + 2]], quat: [q[4 * b], q[4 * b + 1], q[4 * b + 2], q[4 * b + 3]] };
  }

  // Polyline of a string's current path (m), wrapping arcs included.
  tendonPath(sid) {
    const t = this.tendonId[sid];
    if (t === undefined || t < 0) return null;
    const adr = this.data.ten_wrapadr[t], num = this.data.ten_wrapnum[t];
    const xp = this.data.wrap_xpos, obj = this.data.wrap_obj;
    const pts = [];
    pts.wraps = []; // index of the middle of each arc around a pulley
    for (let k = 0; k < num; k++) {
      const i = adr + k;
      const p = [xp[3 * i], xp[3 * i + 1], xp[3 * i + 2]];
      const o = obj[i];
      if (o >= 0 && k > 0 && obj[i - 1] === o) {
        // second tangent point on a pulley: draw the arc around its axis
        const g = o, X = this.data.geom_xmat;
        const c = [this.data.geom_xpos[3 * g], this.data.geom_xpos[3 * g + 1], this.data.geom_xpos[3 * g + 2]];
        const ax = [X[9 * g + 2], X[9 * g + 5], X[9 * g + 8]];
        const a = pts[pts.length - 1];
        const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        const ra = [a[0] - c[0], a[1] - c[1], a[2] - c[2]], rp = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
        const ha = dot(ra, ax), hp = dot(rp, ax);
        const e1 = [ra[0] - ha * ax[0], ra[1] - ha * ax[1], ra[2] - ha * ax[2]];
        const r = Math.hypot(...e1) || 1e-9;
        e1[0] /= r; e1[1] /= r; e1[2] /= r;
        const e2 = [ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0]];
        const d = Math.atan2(dot(rp, e2), dot(rp, e1)); // signed angle from a to p, the short way round
        const steps = Math.max(2, Math.ceil(Math.abs(d) / 0.2));
        for (let s = 1; s < steps; s++) {
          const ang = (d * s) / steps, h = ha + ((hp - ha) * s) / steps, cs = Math.cos(ang) * r, sn = Math.sin(ang) * r;
          pts.push([c[0] + cs * e1[0] + sn * e2[0] + h * ax[0], c[1] + cs * e1[1] + sn * e2[1] + h * ax[1], c[2] + cs * e1[2] + sn * e2[2] + h * ax[2]]);
          if (s === Math.floor(steps / 2)) pts.wraps.push(pts.length - 1);
        }
      }
      pts.push(p);
    }
    return pts;
  }

  // Tension in newtons (>= 0).
  tension(sid) {
    const t = this.tendonId[sid];
    if (t === undefined || t < 0) return 0;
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
  thaw(partId) { const l = this.frozenWith(partId); for (const id of l) this.frozen.delete(id); return l.length > 0; }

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

  clearForces() { this.data.xfrc_applied.fill(0); }

  dispose() {
    this.data?.delete(); this.model?.delete();
    this.data = this.model = null;
  }
}
