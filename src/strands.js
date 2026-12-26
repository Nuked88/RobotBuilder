// Puts the bodies of the strings (rope.js) into the simulation.
//
// A tight string is MuJoCo's own: where it bends over a piece, one of its spare points (see mjcf.js) is
// moved there, onto that piece, so the pull is shared out by the solver like any other. A loose string
// pulls nothing: it is only followed bead by bead, to know where it lies when it gets tight again.
import { Leg, solidsOf } from './rope.js';

const SLACK = 0.001; // a string this much longer than its way (m) hangs loose
const EVERY = 0.001; // how often strings look around (s)
const SHORT = 0.03;  // on one piece, longer stretches than this can hang all the same
const EASE = 0.02;   // how fast a string takes back what it was lent (m/s)

export class Strands {
  constructor(mj, doc, meta) {
    this.mj = mj; this.doc = doc; this.meta = meta;
    this.ropes = Object.entries(meta.strings).filter(([, i]) => i.legs?.length).map(([sid, info]) => ({ sid, info, legs: info.legs.map((l) => new Leg(l.spare.length)), loose: false, on: '' }));
    this.solids = null;
  }
  get any() { return this.ropes.length > 0; }

  // Ties them to a compiled model (the same document always gives the same numbering).
  bind(model, data) {
    const { mj } = this, id = (type, name) => mj.mj_name2id(model, mj.mjtObj[type].value, name);
    this.M = model; this.D = data; this.V = null;
    const bodies = {}; for (const [pid, name] of Object.entries(this.meta.parts)) bodies[pid] = id('mjOBJ_BODY', name);
    const list = this.doc.parts.flatMap((p) => solidsOf(p).map((s) => ({ ...s, f: bodies[p.id] })));
    if (!this.solids) this.solids = list; else this.solids.forEach((s, i) => { s.f = list[i].f; });
    this.space = { solids: this.solids, pos: null, mat: null };
    const treeOf = (b) => model.body_treeid[b], dofs = new Map();
    this.dofsOf = (b) => {
      if (!dofs.has(b)) { const out = []; for (let k = b; k > 0; k = model.body_parentid[k]) for (let j = model.body_dofnum[k] - 1; j >= 0; j--) out.push(model.body_dofadr[k] + j); dofs.set(b, out); }
      return dofs.get(b);
    };
    const kept = new Set(); // trees that motors and strings hold on to never fall asleep
    for (let a = 0; a < model.nu; a++) if (model.actuator_trntype[a] === mj.mjtTrn.mjTRN_JOINT.value) kept.add(treeOf(model.jnt_bodyid[model.actuator_trnid[2 * a]]));
    for (const r of this.ropes) {
      const t = (r.t = id('mjOBJ_TENDON', r.info.tendon));
      model.tendon_num[t] = r.info.size; // without the branch that reaches every body
      r.act = r.info.actuator ? id('mjOBJ_ACTUATOR', r.info.actuator) : -1;
      r.kp = r.act >= 0 ? model.actuator_gainprm[(model.actuator_gainprm.length / model.nu) * r.act] : 0;
      r.kind = r.act >= 0 ? 'reel' : model.tendon_limited[t] ? 'limit' : 'spring';
      r.own = r.kind === 'limit' ? model.tendon_range[2 * t + 1] : model.tendon_lengthspring[2 * t + 1]; r.lent = 0;
      r.items = [r.info.legs[0].from, ...r.info.legs.map((l) => l.to)].map((name) => (name.startsWith('pul') ? { geom: id('mjOBJ_GEOM', name) } : { site: id('mjOBJ_SITE', name) }));
      r.ends = r.info.legs.map((l) => ({ before: l.before, home: id('mjOBJ_SITE', l.home), spare: l.spare.map((n) => id('mjOBJ_SITE', n)) }));
      r.base = r.items.map((i) => (i.geom !== undefined ? model.geom_bodyid[i.geom] : model.site_bodyid[i.site]));
      // between two rings of the same piece a string has no room to hang: that stretch goes with the piece
      r.legs.forEach((l, i) => { l.fixed = r.base[i] === r.base[i + 1] && (l.fixed ?? true); });
      r.room = (t + 1 < model.ntendon ? model.ten_J_rowadr[t + 1] : model.nJten) - model.ten_J_rowadr[t];
      r.home = r.ends.map((e) => ({ body: model.site_bodyid[e.home], pos: Array.from(model.site_pos.subarray(3 * e.home, 3 * e.home + 3)) }));
      for (const e of r.ends) for (const s of e.spare) model.site_sameframe[s] = 0;
      for (const b of r.base) kept.add(treeOf(b));
      r.on = null;
    }
    const never = mj.mjtSleepPolicy ? mj.mjtSleepPolicy.mjSLEEP_AUTO_NEVER.value : 1;
    this.awake = Array.from(model.tree_sleep_policy, (p, i) => (p === never && !kept.has(i) ? never + 1 : kept.has(i) ? never : p));
    this.never = never;
    this.count = 0; this.touched = new Set();
    this.apply(true);
  }

  // Looking up an array of MuJoCo's makes a new view of it each time, which is slow this often: keep them
  // until its memory moves.
  look() {
    if (!this.V?.xpos.length) {
      const { M, D } = this;
      this.V = { xpos: D.xpos, xmat: D.xmat, site: D.site_xpos, wrap: D.wrap_xpos, obj: D.wrap_obj, adr: D.ten_wrapadr, geom: D.geom_xpos, len: D.ten_length, ctrl: D.ctrl, body: M.site_bodyid, local: M.site_pos };
      this.space.pos = this.V.xpos; this.space.mat = this.V.xmat;
    }
  }

  // Where every free stretch begins and ends now.
  ends(r) {
    const { site: X, wrap: W, obj: O, adr, geom: C } = this.V;
    let w = adr[r.t];
    r.arcs = [];
    r.items.forEach((it, i) => {
      const before = r.legs[i - 1], after = r.legs[i];
      let p, q;
      if (it.site !== undefined) { p = q = [X[3 * it.site], X[3 * it.site + 1], X[3 * it.site + 2]]; w++; }
      else if (O[w] === it.geom && O[w + 1] === it.geom) { p = [W[3 * w], W[3 * w + 1], W[3 * w + 2]]; q = [W[3 * w + 3], W[3 * w + 4], W[3 * w + 5]]; w += 2; r.arcs[i] = true; }
      else {
        // off the pulley: the string runs straight past it
        const c = 3 * it.geom, a = before.via.length ? before.via[before.via.length - 1].w : before.a, b = after.via.length ? after.via[0].w : ((n) => (n?.site !== undefined ? [X[3 * n.site], X[3 * n.site + 1], X[3 * n.site + 2]] : after.b))(r.items[i + 1]);
        const e = b.map((v, k) => v - a[k]), L = e[0] * e[0] + e[1] * e[1] + e[2] * e[2] || 1e-12, t = Math.max(0, Math.min(1, ((C[c] - a[0]) * e[0] + (C[c + 1] - a[1]) * e[1] + (C[c + 2] - a[2]) * e[2]) / L));
        p = q = a.map((v, k) => v + e[k] * t);
      }
      if (before) before.b = p;
      if (after) { after.a = q; w += r.ends[i].spare.length; }
    });
  }

  // Hands the bends over to MuJoCo.
  apply(all = false) {
    this.look();
    const { M } = this, { body: B, local: X, site: W } = this.V;
    let changed = all;
    for (const r of this.ropes) {
      const on = [];
      r.legs.forEach((leg, i) => {
        const { before, spare, home: from } = r.ends[i], home = r.home[i], n = leg.via.length;
        spare.forEach((s, k) => {
          const j = before ? Math.min(k, n - 1) : Math.max(0, k - (spare.length - n)), v = n ? leg.via[j] : null;
          const body = v ? v.s.f : home.body, l = v ? v.l : home.pos;
          B[s] = body; X[3 * s] = l[0]; X[3 * s + 1] = l[1]; X[3 * s + 2] = l[2];
          // MuJoCo leaves the points of what does not move where they are
          for (let c = 0; c < 3; c++) W[3 * s + c] = v ? v.w[c] : W[3 * from + c];
        });
        for (const v of leg.via) if (!on.includes(v.s.f)) on.push(v.s.f);
      });
      const key = on.sort((a, b) => a - b).join();
      if (key === r.on) continue;
      r.on = key; r.bodies = on; changed = true;
      const cols = [...new Set([...r.base, ...on].flatMap((b) => this.dofsOf(b)))].sort((a, b) => a - b).slice(0, r.room), trees = [...new Set([...r.base, ...on].map((b) => M.body_treeid[b]).filter((t) => t >= 0))].sort((a, b) => a - b);
      M.ten_J_rownnz[r.t] = cols.length; M.ten_J_colind.set(cols, M.ten_J_rowadr[r.t]);
      M.tendon_treenum[r.t] = trees.length; M.tendon_treeid[2 * r.t] = trees[0] ?? -1; M.tendon_treeid[2 * r.t + 1] = trees[1] ?? -1;
    }
    if (!changed) return;
    const now = this.awake.slice(), was = this.touched; this.touched = new Set();
    for (const r of this.ropes) for (const b of r.bodies) { const t = M.body_treeid[b]; if (t >= 0) { now[t] = this.never; this.touched.add(b); } }
    M.tree_sleep_policy.set(now);
    this.fresh = [...this.touched].filter((b) => !was.has(b)); // pieces the strings have just come to
  }

  // How long the string may be before it pulls.
  rest(r) { return r.kind === 'reel' ? this.V.ctrl[r.act] : r.own; }
  // Finding its way among things that touch each other, a string can end up on a longer one all at once.
  // Nothing in the world has moved to pay for that, so it is lent the difference, and gives it back
  // slowly; otherwise it would tug out of nowhere and send light things flying.
  lend(r, more) {
    const { M } = this, was = r.lent;
    r.lent = Math.max(0, Math.min(0.05, r.lent + more));
    if (r.lent === was) return;
    if (r.kind === 'reel') M.actuator_biasprm[(M.actuator_biasprm.length / M.nu) * r.act] = r.kp * r.lent;
    else if (r.kind === 'limit') M.tendon_range[2 * r.t + 1] = r.own + r.lent;
    else M.tendon_lengthspring[2 * r.t + 1] = r.own + r.lent;
  }

  // In the design: round whatever is in the way.
  lay() {
    const { mj, M, D } = this;
    mj.mj_forward(M, D);
    this.look();
    for (const r of this.ropes) { this.ends(r); r.blocked = r.legs.filter((l) => !l.route(this.space)).length; }
    this.settle();
  }
  settle() {
    const { mj, M, D } = this;
    for (let n = 0; n < 6 && this.ropes.some((r) => r.legs.some((l) => l.via.length)); n++) {
      this.apply(); mj.mj_forward(M, D); this.look();
      for (const r of this.ropes) { this.ends(r); for (const l of r.legs) { l.gather(this.space, 0.01); for (let k = 0; k < 20; k++) l.tight(this.space); } }
    }
    this.apply(); mj.mj_forward(M, D);
  }

  // One half-millisecond step went by.
  update(dt) {
    this.fresh = null;
    if ((this.clock = (this.clock || 0) + dt) < EVERY - 1e-9) return;
    const h = this.clock; this.clock = 0;
    this.look();
    const { space } = this, wide = this.count++ % 8 === 0;
    let any = false;
    for (const r of this.ropes) {
      this.ends(r);
      if (wide) for (const l of r.legs) l.gather(space, 0.02);
      const rest = this.rest(r);
      if (!r.loose) {
        let more = -EASE * h;
        for (const l of r.legs) { if (l.close.length || l.via.length) { const d = l.tight(space); more += d; if (Math.abs(d) > 0.0002) r.quiet = this.count + 4; any = true; } }
        this.lend(r, more);
        if (this.V.len[r.t] < rest - SLACK && rest > 0.004) this.loosen(r, rest);
      } else if ((r.wait = (r.wait || 0) + h) >= 0.002 - 1e-9) { this.hang(r, rest, r.wait); r.wait = 0; any = true; }
    }
    if (any) this.apply();
  }

  loosen(r, whole) {
    const free = r.legs.filter((l) => !l.fixed || l.length() > SHORT);
    if (!free.length) return;
    r.free = free;
    const L = free.map((l) => l.length()), rest = whole - r.legs.reduce((s, l) => s + (free.includes(l) ? 0 : l.length()), 0), more = Math.max(0, rest - L.reduce((a, b) => a + b, 0)), w = L.map((v) => v * v), W = w.reduce((a, b) => a + b, 0) || 1;
    free.forEach((l, i) => l.loosen(L[i] + (more * w[i]) / W));
    r.loose = true; r.try = r.failed = 0; this.lend(r, -1); r.quiet = Infinity;
  }
  // A loose string: it falls, and slides through its rings to where it is needed. Once there is none
  // left to take, it is tight, bent over whatever it has caught.
  hang(r, whole, dt) {
    const tight = () => { for (const l of r.free) l.chain = null; r.loose = false; r.quiet = this.count + 4; };
    if (this.V.len[r.t] > whole - SLACK * 0.5) return tight(); // straight from end to end: there is nothing to go round
    const g = -this.M.opt.gravity[2], legs = r.free, rest = whole - r.legs.reduce((s, l) => s + (l.chain ? 0 : l.length()), 0), sum = (f) => legs.reduce((s, l) => s + f(l), 0);
    for (const l of legs) l.chain.step(this.space, l, dt, g);
    const short = (l) => l.chain.taken() - l.chain.len, err = legs.map(short), mean = err.reduce((a, b) => a + b, 0) / legs.length;
    legs.forEach((l, i) => { l.chain.len = Math.max(l.chain.len + 0.5 * (err[i] - mean), 0.0005); });
    const fix = rest - sum((l) => l.chain.len);
    const total = sum((l) => l.chain.len) || 1;
    for (const l of legs) l.chain.len = Math.max(0.0005, l.chain.len + (fix * l.chain.len) / total);
    const over = sum((l) => Math.max(0, short(l)));
    if (over < 0.0004 + 0.003 * rest) { r.taut = 0; return; }
    if (over < 0.0015 || over < 1.5 * r.failed) {
      if (r.try > 0) { r.try--; return; }
      if ((r.taut = (r.taut || 0) + 1) < 3) return;
    }
    // is it really tight, or only being shaken?
    for (const l of legs) { l.gather(this.space, 0.02); l.draw(this.space, l.chain.points().slice(1, -1)); }
    const L = sum((l) => l.length());
    if (L > rest - SLACK * 0.6) { tight(); this.lend(r, L - rest); return; }
    for (const l of legs) l.via = [];
    r.try = 40; r.failed = over;
  }

  // The way a loose string lies, leg by leg (m); null when it is tight.
  lies(sid) { const r = this.ropes.find((q) => q.sid === String(sid)); return r?.loose ? r : null; }
  // The free stretches of a string, null if it touches nothing by choice.
  legs(sid) { return this.ropes.find((q) => q.sid === String(sid))?.legs || null; }
  // Did its way change by itself a moment ago?
  moved(sid) { const r = this.ropes.find((q) => q.sid === String(sid)); return !!r && r.quiet >= this.count; }
  // Which bodies a string leans on.
  on(sid) { return this.ropes.find((q) => q.sid === String(sid))?.bodies || []; }
}
