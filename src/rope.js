// The body of a string: where it runs when there are things in the way.
//
// MuJoCo pulls strings but lets them pass through everything. Here each free stretch of a string (a
// leg, between two points or pulleys) is followed step by step:
//  - pulled tight, it is a line that bends over whatever it meets. Every bend is a `via`, a point on
//    the surface of a piece; the simulation (physics.js) puts a site of the real string there, so the
//    pull reaches the piece by itself, as strong as the string is tight;
//  - loose, it is a chain of beads that falls, drags along the ground and lies on things.
// Everything is in metres. Pieces are simple solids in their own frame; `space` holds, for each body,
// position (3 numbers) and rotation matrix (9), laid out as in MuJoCo.
import { P, BEAM_W, HOLE_R, isBeam, isServo, servoLocalBox, wheelAxis, rampCorners, partPose, holeWorld, wheelWorld, anchorPos, fam, famDir, NVEC, FLOOR } from './model.js';

export const THICK = 0.0006;   // half the thickness of a string
const SHY = 0.00006;           // a string that merely skims a face does not touch it
const GRIP = 0.3;              // friction, sideways only: along its own length a string slides
const CAP = 0.0005;            // how far a bend slides in one go
const DETOUR = 0.006;          // a string runs into things little by little: a bend that costs more is a mistake
const STEP = 0.0008;           // how far a loose end of a detour is drawn in at a time
const BEAD = 0.0038, MAX_BEADS = 100;
const BEND = 0.3;              // a cord does not fold in two: how hard it resists
const GROUND = FLOOR.z / 1000;

// ------------------------------------------------------------------ solids
// kinds: 0 box (half sizes h), 1 round (radius r, half length h[0], along axis k), 2 ball (radius r),
// 3 convex outline in the plane u, v (corners in order), half width h[0] along axis k
const convex = (q) => (q.reduce((A, a, i) => { const b = q[(i + 1) % q.length]; return A + a[0] * b[1] - a[1] * b[0]; }, 0) < 0 ? q.reverse() : q); // corners in order, the inside on the left
export function solidsOf(part) {
  const m = (v) => v / 1000, s = (o) => ({ part: part.id, beam: isBeam(part), ...o });
  const done = (list) => list.map((o, i) => { o.key = `${part.id}/${i}`; o.bound = o.kind === 0 ? Math.hypot(...o.h) : o.kind === 1 ? Math.hypot(o.r, o.h[0]) : o.kind === 2 ? o.r : Math.max(...o.out.map((q) => Math.hypot(q[0], q[1], o.h[0]))); return o; });
  if (isServo(part)) { const b = servoLocalBox(part); return done([s({ kind: 0, c: b.c.map(m), h: b.h.map(m) })]); }
  if (isBeam(part)) { // with its round ends
    const L = (part.holes - 1) * P, r = BEAM_W / 2 + 0.3, out = [];
    for (const [x, from] of [[L / 2, 0], [-L / 2, Math.PI]]) for (let i = -2; i <= 2; i++) { const f = from + (i * Math.PI) / 4; out.push([m(r * Math.sin(f)), m(x + r * Math.cos(f))]); }
    return done([s({ kind: 3, k: 1, c: [m(L / 2), 0, 0], out: convex(out), h: [m(BEAM_W / 2)], holes: part.holes })]);
  }
  const c = part.s.map((n) => m(((n - 1) * P) / 2)), h = part.s.map((n) => m((n * P) / 2 - 0.05));
  if (part.toy === 'ball') return done([s({ kind: 2, c, r: h[0] })]);
  if (part.toy === 'skittle') return done([s({ kind: 1, k: 2, c: [0.004, 0.004, 0.00505], r: 0.0062, h: [0.009] }), s({ kind: 1, k: 2, c: [0.004, 0.004, 0.021], r: 0.0042, h: [0.007] })]);
  if (part.wheel) return done([s({ kind: 1, k: wheelAxis(part), c, r: Math.max(...h), h: [0.0036] })]);
  if (part.ramp) {
    const k = 3 - part.ramp.rise.findIndex(Boolean) - part.ramp.top.findIndex(Boolean), u = (k + 1) % 3, v = (k + 2) % 3;
    const q = rampCorners(part).filter((_, i) => i % 2 === 0).map((e) => [m(e[u]), m(e[v])]);
    const mid = [0, 1].map((i) => (q[0][i] + q[1][i] + q[2][i]) / 3), out = q.map((e) => [e[0] - mid[0], e[1] - mid[1]]);
    const cc = [0, 0, 0]; cc[k] = c[k]; cc[u] = mid[0]; cc[v] = mid[1];
    return done([s({ kind: 3, k, c: cc, out: convex(out), h: [h[k]] })]);
  }
  return done([s({ kind: 0, c, h })]);
}

// How far a point (in the piece's frame) is from the surface, negative inside; the way out goes in N
// and N[3] says how sharply the surface bends there (1/radius, for something THICK away from it).
const N = [0, 0, 0, 0], E = [0, 0, 0];
function near(s, x, y, z) {
  const c = s.c;
  E[0] = x - c[0]; E[1] = y - c[1]; E[2] = z - c[2];
  N[0] = N[1] = N[2] = N[3] = 0;
  if (s.kind === 2) { const d = Math.sqrt(E[0] * E[0] + E[1] * E[1] + E[2] * E[2]) || 1e-9; N[0] = E[0] / d; N[1] = E[1] / d; N[2] = E[2] / d; N[3] = 1 / s.r; return d - s.r; }
  if (s.kind === 0) {
    let out = 0, best = -Infinity, k = 0, sum = 0;
    for (let i = 0; i < 3; i++) { const q = Math.abs(E[i]) - s.h[i]; if (q > 0) { out++; sum += q * q; N[i] = E[i] < 0 ? -q : q; } if (q > best) { best = q; k = i; } }
    if (!out) { N[k] = E[k] < 0 ? -1 : 1; return best; }
    const d = Math.sqrt(sum); N[0] /= d; N[1] /= d; N[2] /= d; if (out > 1) N[3] = 1 / THICK;
    return d;
  }
  // an outline drawn along an axis
  const k = s.k, u = (k + 1) % 3, v = (k + 2) % 3, pu = E[u], pv = E[v], dw = Math.abs(E[k]) - s.h[0], sw = E[k] < 0 ? -1 : 1;
  let d2, nu, nv, bend = 0;
  if (s.kind === 1) { const r = Math.sqrt(pu * pu + pv * pv) || 1e-9; d2 = r - s.r; nu = pu / r; nv = pv / r; bend = 1 / s.r; }
  else {
    d2 = -Infinity;
    let on = Infinity, cu = 0, cv = 0;
    for (let i = 0, n = s.out.length; i < n; i++) {
      const a = s.out[i], b = s.out[(i + 1) % n], eu = b[0] - a[0], ev = b[1] - a[1], L = Math.sqrt(eu * eu + ev * ev), e = ((pu - a[0]) * ev - (pv - a[1]) * eu) / L;
      if (e > d2) { d2 = e; nu = ev / L; nv = -eu / L; }
      const t = Math.max(0, Math.min(1, ((pu - a[0]) * eu + (pv - a[1]) * ev) / (L * L))), qu = pu - a[0] - eu * t, qv = pv - a[1] - ev * t, q = Math.sqrt(qu * qu + qv * qv);
      if (q < on) { on = q; cu = qu; cv = qv; }
    }
    if (d2 > 0) { if (on > d2 * 1.001) bend = 1 / THICK; d2 = on; nu = cu / (on || 1e-9); nv = cv / (on || 1e-9); }
  }
  if (d2 > 0 && dw > 0) { const d = Math.sqrt(d2 * d2 + dw * dw); N[u] = (nu * d2) / d; N[v] = (nv * d2) / d; N[k] = (sw * dw) / d; N[3] = 1 / THICK; return d; }
  if (d2 > dw) { N[u] = nu; N[v] = nv; N[3] = bend; return d2; }
  N[k] = sw; return dw;
}

// The bit of the segment a-b (piece's frame) that is inside, as two fractions in HIT. False if none.
const HIT = [0, 0];
let t0 = 0, t1 = 1;
function slab(x, v, h) { // |x + v t| < h
  if (v < 1e-12 && v > -1e-12) return x < h && x > -h;
  let q0 = (-h - x) / v, q1 = (h - x) / v; if (q0 > q1) { const t = q0; q0 = q1; q1 = t; }
  if (q0 > t0) t0 = q0; if (q1 < t1) t1 = q1;
  return t0 < t1;
}
function disc(A, B, C) { // A t^2 + 2 B t + C < 0
  if (A < 1e-16) return C < 0;
  const D = B * B - A * C; if (D <= 0) return false;
  const q = Math.sqrt(D); t0 = Math.max(t0, (-B - q) / A); t1 = Math.min(t1, (-B + q) / A);
  return t0 < t1;
}
const F = [0, 0, 0];
function cross(s, a, b) {
  t0 = 0; t1 = 1;
  for (let i = 0; i < 3; i++) { E[i] = a[i] - s.c[i]; F[i] = b[i] - a[i]; }
  let ok;
  if (s.kind === 0) ok = slab(E[0], F[0], s.h[0] - SHY) && slab(E[1], F[1], s.h[1] - SHY) && slab(E[2], F[2], s.h[2] - SHY);
  else if (s.kind === 2) { const r = s.r - SHY; ok = disc(F[0] * F[0] + F[1] * F[1] + F[2] * F[2], E[0] * F[0] + E[1] * F[1] + E[2] * F[2], E[0] * E[0] + E[1] * E[1] + E[2] * E[2] - r * r); }
  else {
    const k = s.k, u = (k + 1) % 3, v = (k + 2) % 3, pu = E[u], pv = E[v], du = F[u], dv = F[v];
    ok = slab(E[k], F[k], s.h[0] - SHY);
    if (ok && s.kind === 1) { const r = s.r - SHY; ok = disc(du * du + dv * dv, pu * du + pv * dv, pu * pu + pv * pv - r * r); }
    else if (ok) for (let i = 0, n = s.out.length; i < n && ok; i++) {
      const e = s.out[i], f = s.out[(i + 1) % n], eu = f[0] - e[0], ev = f[1] - e[1], L = Math.hypot(eu, ev);
      const x = ((pu - e[0]) * ev - (pv - e[1]) * eu) / L + SHY, w = (du * ev - dv * eu) / L; // x + w t < 0
      if (Math.abs(w) < 1e-12) ok = x < 0; else { const t = -x / w; if (w > 0) t1 = Math.min(t1, t); else t0 = Math.max(t0, t); ok = t0 < t1; }
    }
  }
  if (!ok || t1 - t0 < 1e-9) return false;
  HIT[0] = t0; HIT[1] = t1;
  return true;
}

// ------------------------------------------------------------------ edges
// A tight string touches a box only along its edges. Each is a line a little off the piece: from o, along
// d, for `len`; n points out. A round piece has a rim at either end, given by its side (-1, 1).
function edgesOf(s) {
  if (s.edges) return s.edges;
  const out = [], unit = (v) => { const L = Math.hypot(...v); return v.map((x) => x / L); };
  const add = (o, d, len, n) => out.push({ o: o.map((v, i) => v + s.c[i] + n[i] * THICK), d, len, n });
  const at = (...on) => { const v = [0, 0, 0]; for (const [k, x] of on) v[k] += x; return v; };
  if (s.kind === 0) for (let k = 0; k < 3; k++) { const u = (k + 1) % 3, v = (k + 2) % 3; for (const a of [-1, 1]) for (const b of [-1, 1]) add(at([k, -s.h[k]], [u, a * s.h[u]], [v, b * s.h[v]]), at([k, 1]), 2 * s.h[k], unit(at([u, a], [v, b]))); }
  if (s.kind === 3) {
    const k = s.k, u = (k + 1) % 3, v = (k + 2) % 3, many = s.out.length, side = s.out.map((a, i) => { const b = s.out[(i + 1) % many]; return unit([b[1] - a[1], a[0] - b[0]]); });
    for (let i = 0; i < many; i++) {
      const a = s.out[i], b = s.out[(i + 1) % many], m = side[i], w = side[(i + many - 1) % many];
      add(at([k, -s.h[0]], [u, a[0]], [v, a[1]]), at([k, 1]), 2 * s.h[0], unit(at([u, m[0] + w[0]], [v, m[1] + w[1]])));
      for (const e of [-1, 1]) add(at([k, e * s.h[0]], [u, a[0]], [v, a[1]]), unit(at([u, b[0] - a[0]], [v, b[1] - a[1]])), Math.hypot(b[0] - a[0], b[1] - a[1]), unit(at([u, m[0]], [v, m[1]], [k, e])));
    }
  }
  return (s.edges = out);
}
const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Where on an edge the way from p to q is shortest.
function bestOn(e, p, q) {
  const a = minus(p, e.o), b = minus(q, e.o), ta = dot(a, e.d), tb = dot(b, e.d), da = Math.sqrt(Math.max(0, dot(a, a) - ta * ta)), db = Math.sqrt(Math.max(0, dot(b, b) - tb * tb));
  return da + db > 1e-9 ? (ta * db + tb * da) / (da + db) : (ta + tb) / 2;
}
const edgeAt = (e, t) => [e.o[0] + e.d[0] * t, e.o[1] + e.d[1] * t, e.o[2] + e.d[2] * t];
const RIM = THICK * Math.SQRT1_2;
function rimAt(s, side, f) { const l = [0, 0, 0], k = s.k; l[(k + 1) % 3] = s.c[(k + 1) % 3] + (s.r + RIM) * Math.cos(f); l[(k + 2) % 3] = s.c[(k + 2) % 3] + (s.r + RIM) * Math.sin(f); l[k] = s.c[k] + side * (s.h[0] + RIM); return l; }
// The bend that keeps a string from going through a piece, between p and q, by the shortest way:
// { l, e, t } on an edge, { l, rim, t } on a rim, { l } on a curved side. Call it after cross(); before,
// after: the bends next to it, or null.
function bendOn(s, p, q, before, after) {
  const in0 = HIT[0], in1 = HIT[1], go = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t], m = go((in0 + in1) / 2), [x, y, z] = m;
  const not = [before, after].map((n) => (n?.s === s ? n.e : undefined));
  let best = null;
  const offer = (l, more) => { const L = dist(p, l) + dist(l, q); if (!best || L < best.L - 1e-9) best = { L, l, ...more }; };
  if (s.kind === 0 || s.kind === 3) {
    edgesOf(s).forEach((e, i) => { if (!not.includes(i)) { const t = Math.max(0, Math.min(e.len, bestOn(e, p, q))); offer(edgeAt(e, t), { e: i, t }); } });
    return best;
  }
  if (s.kind === 2) { const d = THICK - near(s, x, y, z); return { l: [x + N[0] * d, y + N[1] * d, z + N[2] * d] }; }
  const k = s.k, u = (k + 1) % 3, v = (k + 2) % 3, pu = m[u] - s.c[u], pv = m[v] - s.c[v], r = Math.hypot(pu, pv) || 1e-9, l = [...m];
  l[u] = s.c[u] + (pu / r) * (s.r + THICK); l[v] = s.c[v] + (pv / r) * (s.r + THICK);
  if (s.groove) { l[k] = s.c[k]; return { l }; }
  offer(l, {});
  for (const side of [-1, 1]) {
    // the string is already on this rim: it leaves it (or comes to it) on the other side
    const on = [before, after].map((n) => n?.s === s && n.rim === side), far = on[0] ? go(in1) : go(in0);
    if (on[0] || on[1]) { const f = Math.atan2(far[v] - s.c[v], far[u] - s.c[u]), l = rimAt(s, side, f); if (dist(l, on[0] ? p : q) > 0.0005) offer(l, { rim: side, t: f }); continue; }
    let f = Math.atan2(pv, pu);
    for (let w = 0.4; w > 0.002; w *= 0.6) for (const g of [f - w, f + w]) { const A = rimAt(s, side, g), B = rimAt(s, side, f); if (dist(p, A) + dist(A, q) < dist(p, B) + dist(B, q)) f = g; }
    offer(rimAt(s, side, f), { rim: side, t: f });
  }
  return best;
}

// ------------------------------------------------------------------ in the design (mm)
// Solid pieces that a line through these points would go through, and the pieces close to it.
function still(part) { const ps = partPose(part), [w, x, y, z] = ps.quat; return { pos: ps.pos.map((v) => v / 1000), mat: [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)] }; }
function* pairs(parts, line, more) {
  const pts = line.map((p) => p.map((v) => v / 1000)), a = [0, 0, 0], b = [0, 0, 0];
  for (const part of parts) {
    const S = still(part);
    for (const s of solidsOf(part)) for (let i = 0; i + 1 < pts.length; i++) {
      toLocal(S, 0, pts[i], a); toLocal(S, 0, pts[i + 1], b);
      const d = b.map((v, k) => v - a[k]), L = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1e-12, t = Math.max(0, Math.min(1, d.reduce((m, v, k) => m + v * (s.c[k] - a[k]), 0) / L));
      if (Math.hypot(...d.map((v, k) => a[k] + v * t - s.c[k])) < s.bound + more) yield { part, s, a, b, L: Math.sqrt(L) };
    }
  }
}
export function struck(parts, line) { for (const q of pairs(parts, line, 0)) if (cross(q.s, q.a, q.b) && (HIT[1] - HIT[0]) * q.L > 0.0002 && !threads(q.s, q.a, q.b)) return true; return false; }
// Does the line a-b (piece's frame) go through a beam by one of its holes?
function threads(s, a, b) {
  if (!s.beam) return false;
  const d = b[1] - a[1], h = s.h[0]; if (Math.abs(d) < h) return false;
  const at = [-h, h].map((y) => { const t = Math.max(0, Math.min(1, (y - a[1]) / d)); return [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t]; });
  const i = Math.round((at[0][0] + at[1][0]) / 2 / (P / 1000));
  return i >= 0 && i < s.holes && at.every((q) => Math.hypot(q[0] - (i * P) / 1000, q[1]) < (HOLE_R - 0.2) / 1000);
}

// A string tied in the hole of a beam comes out of it at the front or at the back, and one that only goes
// through goes in on one side and out on the other: whichever way is shorter and free. For each point of
// the string, null or the places (mm) it passes, one or two, in order.
export const MOUTH = BEAM_W / 2 + THICK * 1000 + 0.2;
export function passages(doc, anchors) {
  const byId = new Map(doc.parts.map((p) => [p.id, p])), wheel = new Map([...doc.pulleys, ...doc.winches].map((w) => [w.id, w])), arr = (p) => [p.x, p.y, p.z];
  const beam = (a) => { const p = a.t === 'hole' && byId.get(a.part); return p && isBeam(p) ? p : null; };
  if (!anchors.some(beam)) return anchors.map(() => null);
  const solids = doc.parts.flatMap((part) => { const S = still(part); return solidsOf(part).map((s) => { const c = toWorld(S, 0, s.c, [0, 0, 0]); return { S, s, c }; }); });
  const hits = (p, q) => { // how many pieces are in the way
    const P0 = p.map((v) => v / 1000), Q0 = q.map((v) => v / 1000), d = Q0.map((v, k) => v - P0[k]), L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1e-12, a = [0, 0, 0], b = [0, 0, 0];
    let n = 0;
    for (const { S, s, c } of solids) {
      const t = Math.max(0, Math.min(1, ((c[0] - P0[0]) * d[0] + (c[1] - P0[1]) * d[1] + (c[2] - P0[2]) * d[2]) / L2));
      if (Math.hypot(P0[0] + d[0] * t - c[0], P0[1] + d[1] * t - c[1], P0[2] + d[2] * t - c[2]) > s.bound) continue;
      toLocal(S, 0, P0, a); toLocal(S, 0, Q0, b);
      if (cross(s, a, b) && (HIT[1] - HIT[0]) * Math.sqrt(L2) > 0.0002 && !threads(s, a, b)) n++;
    }
    return n;
  };
  const within = (p) => { const w = p.map((v) => v / 1000), l = [0, 0, 0]; return solids.some(({ S, s }) => near(s, ...toLocal(S, 0, w, l)) < 0); };
  // the ways to pass each point
  const ways = anchors.map((a, k) => {
    const part = beam(a);
    if (!part) {
      const w = a.t === 'pulley' ? wheel.get(a.id) : null, at = w ? arr(wheelWorld(w)).map((v, i) => v + famDir(fam(w), a.sx, a.sz)[i] * w.r) : anchorPos(doc, a) && arr(anchorPos(doc, a));
      return at ? [{ in: at, out: at, via: null, more: 0 }] : null;
    }
    const c = arr(holeWorld(part, a.i)), N = NVEC[fam(part)], free = [1, -1].filter((s) => !within(c.map((v, i) => v + N[i] * s * P))), at = (s) => c.map((v, i) => v + N[i] * s * MOUTH);
    if (!free.length) return [{ in: c, out: c, via: null, more: 0 }];
    const once = free.map((s) => ({ in: at(s), out: at(s), via: [at(s)], more: k && k < anchors.length - 1 ? 6 : 0 }));
    if (!k || k === anchors.length - 1 || free.length < 2) return once;
    return [...[1, -1].map((s) => ({ in: at(s), out: at(-s), via: [at(s), at(-s)], more: 0 })), ...once];
  });
  // the shortest of them all, going round a piece counted as a few millimetres more
  let best = null;
  const trail = [];
  ways.forEach((list, k) => {
    if (!list) { trail.push(null); return; }
    const now = list.map((w) => {
      if (!best) return { cost: w.more, from: -1 };
      let m = null; best.list.forEach((b, j) => { const cost = best.at[j].cost + w.more + Math.hypot(...b.out.map((v, i) => v - w.in[i])) + 12 * hits(b.out, w.in); if (!m || cost < m.cost - 1e-6) m = { cost, from: j }; });
      return m;
    });
    best = { list, at: now }; trail.push(best);
  });
  const out = anchors.map(() => null);
  let j = best ? best.at.reduce((m, q, i) => (q.cost < best.at[m].cost - 1e-6 ? i : m), 0) : -1;
  for (let k = trail.length - 1; k >= 0 && j >= 0; k--) if (trail[k]) { out[k] = trail[k].list[j].via; j = trail[k].at[j].from; }
  return out;
}
export function around(parts, line, mm) { const out = new Set(); for (const q of pairs(parts, line, mm / 1000)) out.add(q.part); return [...out]; }

// ------------------------------------------------------------------ frames
const toLocal = (S, f, w, o) => {
  const X = S.pos, M = S.mat, a = w[0] - X[3 * f], b = w[1] - X[3 * f + 1], c = w[2] - X[3 * f + 2], m = 9 * f;
  o[0] = M[m] * a + M[m + 3] * b + M[m + 6] * c; o[1] = M[m + 1] * a + M[m + 4] * b + M[m + 7] * c; o[2] = M[m + 2] * a + M[m + 5] * b + M[m + 8] * c;
  return o;
};
const toWorld = (S, f, l, o) => {
  const X = S.pos, M = S.mat, m = 9 * f;
  for (let r = 0; r < 3; r++) o[r] = X[3 * f + r] + M[m + 3 * r] * l[0] + M[m + 3 * r + 1] * l[1] + M[m + 3 * r + 2] * l[2];
  return o;
};
const dist = (a, b) => { const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return Math.sqrt(x * x + y * y + z * z); };
const TA = [0, 0, 0], TB = [0, 0, 0], TC = [0, 0, 0];

// ------------------------------------------------------------------ a leg
// a, b: its ends in the world. via: its bends, in order, { s: solid, l: point on the piece, w: in the world }.
// skip: solids it goes through on purpose (the holes of the beams it is threaded in, the piece it is tied into).
export class Leg {
  constructor(max) { this.a = [0, 0, 0]; this.b = [0, 0, 0]; this.via = []; this.skip = new Set(); this.rims = new Set(); this.close = []; this.max = max; this.chain = null; }
  length() { let L = 0, p = this.a; for (const v of this.via) { L += dist(p, v.w); p = v.w; } return L + dist(p, this.b); }
  points() { return [this.a, ...this.via.map((v) => v.w), this.b]; }
  // Where its bends and the solids around it are now.
  place(S) { for (const v of this.via) if (v.s) toWorld(S, v.s.f, v.l, v.w); this.locate(S); }
  locate(S) { for (const s of this.close) toWorld(S, s.f, s.c, (s.w ||= [0, 0, 0])); }

  // The solids it could reach soon.
  gather(S, reach) {
    const lo = [0, 0, 0], hi = [0, 0, 0], pts = this.chain ? this.chain.box(this) : this.points();
    for (let k = 0; k < 3; k++) { lo[k] = Infinity; hi[k] = -Infinity; for (const p of pts) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; } }
    this.close = S.solids.filter((s) => {
      if (this.skip.has(s.key) || (s.groove && !this.rims.has(s.key))) return false; // of pulleys, only those it goes between
      const w = toWorld(S, s.f, s.c, TC), r = s.bound + reach;
      return w[0] > lo[0] - r && w[0] < hi[0] + r && w[1] > lo[1] - r && w[1] < hi[1] + r && w[2] > lo[2] - r && w[2] < hi[2] + r;
    });
    this.locate(S);
  }

  // Bends it over whatever its straight bits have run into.
  meet(S, from = 0, to = this.via.length) {
    let any = 0;
    for (let i = from; i <= to && this.via.length < 60; i++) {
      const p = i ? this.via[i - 1].w : this.a, q = i < this.via.length ? this.via[i].w : this.b;
      const ex = q[0] - p[0], ey = q[1] - p[1], ez = q[2] - p[2], e2 = ex * ex + ey * ey + ez * ez || 1e-18;
      for (const s of this.close) {
        const wx = s.w[0] - p[0], wy = s.w[1] - p[1], wz = s.w[2] - p[2], f = Math.max(0, Math.min(1, (wx * ex + wy * ey + wz * ez) / e2)), gx = wx - ex * f, gy = wy - ey * f, gz = wz - ez * f;
        if (gx * gx + gy * gy + gz * gz > s.bound * s.bound) continue;
        toLocal(S, s.f, p, TA); toLocal(S, s.f, q, TB);
        if (!cross(s, TA, TB) || (HIT[1] - HIT[0]) * dist(p, q) < 0.00005) continue;
        const v = bendOn(s, TA, TB, this.via[i - 1], this.via[i]);
        if (!v || dist(TA, v.l) + dist(v.l, TB) - dist(TA, TB) > DETOUR) continue;
        this.via.splice(i, 0, { ...v, s, w: toWorld(S, s.f, v.l, [0, 0, 0]) });
        any++; to++; i--; // look again at the two halves
        break;
      }
      if (any > 12) break;
    }
    return any;
  }

  // Lets every bend slide to where the string is shortest, and lets go of those it has left.
  // Returns how far the one that moved most went.
  settle(S, upto = Infinity) {
    let most = 0;
    for (let i = 0; i < this.via.length && i <= upto; i++) {
      const v = this.via[i], s = v.s;
      if (!s) continue;
      const P0 = i ? this.via[i - 1] : null, Q0 = this.via[i + 1], p = toLocal(S, s.f, P0 ? P0.w : this.a, TA), q = toLocal(S, s.f, Q0 ? Q0.w : this.b, TB), l = v.l;
      const go = v.e !== undefined ? this.alongEdge(v, P0, Q0, p, q) : v.rim ? this.alongRim(v, P0, Q0, p, q) : this.overCurve(v, P0, Q0, p, q);
      if (go < 0) { this.via.splice(i--, 1); most = CAP; continue; }
      if (go > 0) { most = Math.max(most, go); toWorld(S, s.f, l, v.w); }
    }
    return most;
  }
  // The three ways to slide. Each moves v.l and says how far; -1 means the string has left the piece.
  alongEdge(v, P0, Q0, p, q) {
    const s = v.s, e = edgesOf(s)[v.e];
    if (P0?.s === s && P0.e === v.e) return -1;
    const a = minus(p, e.o), b = minus(q, e.o), ta = dot(a, e.d), tb = dot(b, e.d);
    for (let k = 0; k < 3; k++) { a[k] -= ta * e.d[k]; b[k] -= tb * e.d[k]; }
    const da = Math.sqrt(dot(a, a)), db = Math.sqrt(dot(b, b));
    if (da + db < 1e-9) return -1;
    // seen along the edge: does the straight way pass outside of it?
    const f = da / (da + db), out = dot(a, e.n) * (1 - f) + dot(b, e.n) * f;
    if (out >= 0) return -1;
    const best = ta * (1 - f) + tb * f, La = Math.hypot(da, ta - v.t), Lb = Math.hypot(db, tb - v.t);
    let t = best;
    if (La > 1e-7 && Lb > 1e-7) {
      const pull = Math.abs((ta - v.t) / La + (tb - v.t) / Lb), press = Math.hypot(a[0] / La + b[0] / Lb, a[1] / La + b[1] / Lb, a[2] / La + b[2] / Lb), hold = GRIP * press;
      t = pull <= hold ? v.t : v.t + (best - v.t) * (1 - hold / pull);
    }
    if (t < 0 || t > e.len) { // off the end of it: over whichever edge comes next, if any
      if (!cross(s, p, q)) return -1;
      const w = bendOn(s, p, q, P0, Q0);
      if (!w) return -1;
      const far = dist(w.l, v.l); v.e = w.e; v.t = w.t; for (let k = 0; k < 3; k++) v.l[k] = w.l[k];
      return far;
    }
    const far = Math.abs(t - v.t); v.t = t;
    for (let k = 0; k < 3; k++) v.l[k] = e.o[k] + e.d[k] * t;
    return far;
  }
  alongRim(v, P0, Q0, p, q) {
    const s = v.s, k = s.k, u = (k + 1) % 3, w = (k + 2) % 3, l = v.l, a = dist(p, l), b = dist(q, l);
    if (a < 0.00002 || b < 0.00002 || (P0?.s === s && P0.rim === v.rim && a < 0.0002)) return -1;
    const c = Math.cos(v.t), n = Math.sin(v.t), du = (p[u] - l[u]) / a + (q[u] - l[u]) / b, dw = (p[w] - l[w]) / a + (q[w] - l[w]) / b, dk = (p[k] - l[k]) / a + (q[k] - l[k]) / b;
    const r = du * c + dw * n, press = -(r + v.rim * dk) * Math.SQRT1_2, pull = -du * n + dw * c;
    if (press <= 0) return -1;
    const free = Math.max(0, Math.abs(pull) - GRIP * press), R = s.r + RIM;
    if (!free) return 0;
    const go = Math.sign(pull) * Math.min(4 * CAP, free / (1 / a + 1 / b + Math.max(0, -r) / R));
    v.t += go / R; const at = rimAt(s, v.rim, v.t); for (let i = 0; i < 3; i++) l[i] = at[i];
    return Math.abs(go);
  }
  overCurve(v, P0, Q0, p, q) {
    const s = v.s, l = v.l;
    let ax = p[0] - l[0], ay = p[1] - l[1], az = p[2] - l[2], bx = q[0] - l[0], by = q[1] - l[1], bz = q[2] - l[2];
    const a = Math.hypot(ax, ay, az), b = Math.hypot(bx, by, bz), same = (n) => n?.s === s && n.rim === undefined;
    if (a < 0.00002 || b < 0.00002 || (same(P0) && a < 0.0002) || (same(Q0) && b < 0.0002 && !same(P0))) return -1;
    let d = near(s, l[0], l[1], l[2]);
    const nx = N[0], ny = N[1], nz = N[2], bend = 1 / s.r;
    if (s.kind === 1 && Math.abs(l[s.k] - s.c[s.k]) > s.h[0]) return -1; // past the end: the rim takes over
    ax /= a; ay /= a; az /= a; bx /= b; by /= b; bz /= b;
    // on to the next bend on the same piece the string follows the surface, it does not cut through
    if (same(P0)) { const f = ax * nx + ay * ny + az * nz; ax -= f * nx; ay -= f * ny; az -= f * nz; const m = Math.hypot(ax, ay, az) || 1; ax /= m; ay /= m; az /= m; }
    if (same(Q0)) { const f = bx * nx + by * ny + bz * nz; bx -= f * nx; by -= f * ny; bz -= f * nz; const m = Math.hypot(bx, by, bz) || 1; bx /= m; by /= m; bz /= m; }
    let dx = ax + bx, dy = ay + by, dz = az + bz;
    const press = -(dx * nx + dy * ny + dz * nz);
    if ((press <= 0 || a + b - dist(p, q) < 0.00001) && !cross(s, p, q)) return -1;
    dx += press * nx; dy += press * ny; dz += press * nz;
    if (press > 0) { // sideways it grips
      const ex = q[0] - p[0], ey = q[1] - p[1], ez = q[2] - p[2];
      let mx = ny * ez - nz * ey, my = nz * ex - nx * ez, mz = nx * ey - ny * ex; const m = Math.hypot(mx, my, mz);
      if (m > 1e-9) { mx /= m; my /= m; mz /= m; const t = dx * mx + dy * my + dz * mz, hold = Math.max(-GRIP * press, Math.min(GRIP * press, t)); dx -= hold * mx; dy -= hold * my; dz -= hold * mz; }
    }
    const pull = Math.hypot(dx, dy, dz);
    if (pull < 1e-7) return 0;
    const go = Math.min(CAP, pull / (1 / a + 1 / b + Math.max(0, press) * bend)) / pull;
    let x = l[0] + dx * go, y = l[1] + dy * go, z = l[2] + dz * go;
    if (s.kind === 2) { d = THICK - near(s, x, y, z); x += N[0] * d; y += N[1] * d; z += N[2] * d; } else { const o = [x, y, z], u = (s.k + 1) % 3, w = (s.k + 2) % 3, pu = o[u] - s.c[u], pw = o[w] - s.c[w], r = (s.r + THICK) / (Math.hypot(pu, pw) || 1e-9); o[u] = s.c[u] + pu * r; o[w] = s.c[w] + pw * r; [x, y, z] = o; }
    if (s.groove) { if (s.k === 0) x = s.c[0]; else if (s.k === 1) y = s.c[1]; else z = s.c[2]; }
    const far = Math.hypot(x - l[0], y - l[1], z - l[2]);
    l[0] = x; l[1] = y; l[2] = z;
    return far;
  }

  // One moment of a tight leg. Returns how much longer it got by bending, besides what the pieces moved.
  tight(S) {
    this.place(S);
    const was = this.length();
    this.meet(S); for (let n = 0; n < 3 && this.settle(S) > 1e-6; n++); if (this.via.length > this.max) this.thin();
    return this.length() - was;
  }
  // Too many bends for the sites there are: forget the slightest.
  thin() {
    while (this.via.length > this.max) {
      let k = 0, least = Infinity;
      this.via.forEach((v, i) => { const p = i ? this.via[i - 1].w : this.a, q = this.via[i + 1]?.w || this.b, extra = dist(p, v.w) + dist(v.w, q) - dist(p, q); if (extra < least) { least = extra; k = i; } });
      this.via.splice(k, 1);
    }
  }

  // Nothing within `more` of a straight bit.
  clear(p, q, more) {
    const ex = q[0] - p[0], ey = q[1] - p[1], ez = q[2] - p[2], e2 = ex * ex + ey * ey + ez * ez || 1e-18;
    for (const s of this.close) {
      const wx = s.w[0] - p[0], wy = s.w[1] - p[1], wz = s.w[2] - p[2], f = Math.max(0, Math.min(1, (wx * ex + wy * ey + wz * ez) / e2)), gx = wx - ex * f, gy = wy - ey * f, gz = wz - ez * f, r = s.bound + more;
      if (gx * gx + gy * gy + gz * gz < r * r) return false;
    }
    return true;
  }

  // A point that has got into a piece comes back to its surface.
  keepOut(S, w) {
    for (const s of this.close) {
      const x = w[0] - s.w[0], y = w[1] - s.w[1], z = w[2] - s.w[2];
      if (x * x + y * y + z * z > s.bound * s.bound) continue;
      toLocal(S, s.f, w, TC);
      const d = near(s, TC[0], TC[1], TC[2]);
      if (d >= 0) continue;
      for (let k = 0; k < 3; k++) TC[k] += N[k] * (THICK - d);
      toWorld(S, s.f, TC, w);
    }
  }

  // Pulls a loose path (points in the world, ends left out) tight, without letting it through anything.
  draw(S, pts) {
    this.via = pts.map((w) => ({ s: null, l: null, w: [...w] }));
    for (const v of this.via) this.keepOut(S, v.w);
    for (let guard = 0; guard < 6000; guard++) {
      const i = this.via.findIndex((v) => !v.s);
      if (i < 0) break;
      const v = this.via[i], p = i ? this.via[i - 1].w : this.a, q = this.via[i + 1]?.w || this.b, L2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
      const t = L2 > 1e-14 ? Math.max(0, Math.min(1, ((v.w[0] - p[0]) * (q[0] - p[0]) + (v.w[1] - p[1]) * (q[1] - p[1]) + (v.w[2] - p[2]) * (q[2] - p[2])) / L2)) : 0;
      const g = [0, 1, 2].map((k) => p[k] + (q[k] - p[k]) * t - v.w[k]), far = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
      if (far < 0.00002 || this.clear(p, q, far)) { this.via.splice(i, 1); this.meet(S, i, i); continue; }
      const go = Math.min(1, STEP / far);
      for (let k = 0; k < 3; k++) v.w[k] += g[k] * go;
      this.keepOut(S, v.w);
      this.meet(S, i, i + 1);
      if (guard % 2 === 0) this.settle(S, i + 1);
    }
    this.via = this.via.filter((v) => v.s);
    for (let n = 0, was = Infinity; n < 40; n++) { // until it gets no shorter
      for (let k = 0; k < 10; k++) { this.meet(S); if (this.settle(S) < 2e-6) break; }
      const L = this.length(); if (L > was - 0.00001) break; was = L;
    }
    this.thin();
    return this.length();
  }

  // In the design: what it is threaded through stays so, anything else in the way it goes round, by the
  // shortest side. False if there is no way round.
  route(S) {
    this.via = []; this.skip.clear();
    const inside = (s, w) => { toLocal(S, s.f, w, TA); return near(s, TA[0], TA[1], TA[2]) < -0.0003; };
    const hits = (s, p, q) => { toLocal(S, s.f, p, TA); toLocal(S, s.f, q, TB); return cross(s, TA, TB) && (HIT[1] - HIT[0]) * dist(p, q) > 0.0002; };
    for (const s of S.solids) if (s.groove) continue; else if (inside(s, this.a) || inside(s, this.b) || (s.beam && hits(s, this.a, this.b) && threads(s, toLocal(S, s.f, this.a, TA), toLocal(S, s.f, this.b, TB)))) this.skip.add(s.key);
    this.gather(S, 0.002);
    const wall = this.close.filter((s) => hits(s, this.a, this.b));
    if (!wall.length) return true;
    const { a, b } = this, L = dist(a, b) || 1e-9, e = [0, 1, 2].map((k) => (b[k] - a[k]) / L);
    let up = [-e[0] * e[2], -e[1] * e[2], 1 - e[2] * e[2]]; const m = Math.hypot(...up);
    up = m > 0.05 ? up.map((v) => v / m) : [1, 0, 0];
    const side = [e[1] * up[2] - e[2] * up[1], e[2] * up[0] - e[0] * up[2], e[0] * up[1] - e[1] * up[0]];
    let best = null;
    for (const u of [up, side, side.map((v) => -v), up.map((v) => -v)]) {
      // out as far as it takes to clear them all, across, and back
      let far = 0.004, more = true;
      for (let n = 0; n < 40 && more; n++) {
        const p = a.map((v, k) => v + u[k] * far), q = b.map((v, k) => v + u[k] * far);
        this.via = [{ w: p }, { w: q }]; this.gather(S, 0.002);
        more = this.close.some((s) => hits(s, p, q));
        if (more) far += 0.006;
      }
      if (more) continue;
      const p = a.map((v, k) => v + u[k] * far), q = b.map((v, k) => v + u[k] * far);
      if (p[2] < GROUND || q[2] < GROUND || this.close.some((s) => hits(s, a, p) || hits(s, q, b))) continue;
      this.gather(S, 0.03);
      const len = this.draw(S, [p, q]);
      if (this.via.some((v) => v.w[2] < GROUND)) continue;
      if (!best || len < best.len) best = { len, via: this.via };
    }
    this.via = best ? best.via : [];
    if (!best) for (const s of wall) this.skip.add(s.key);
    return !!best;
  }

  // The same for a stretch that begins or ends between two pulleys. `on` says how: at its a and at its b,
  // { w: the space between them, u: along it, v: across it, c: the pulley on either side, r } and the side
  // (1 or -1, along v) the string is on. From the wrong side it goes round the nearer pulley to get there.
  thread(S, a, b) {
    const rims = this.rims, round = (g, from) => {
      const d = minus(from, g.w), across = dot(d, g.v) * g.e, u = dot(d, g.u);
      const k = u < 0 ? 0 : 1, c = g.c[k], r = g.r[k] + 0.002, out = u < 0 ? -1 : 1;
      if (!c) return []; // it comes round that one already
      const m = minus(c, g.w), cu = dot(m, g.u), cv = dot(m, g.v) * g.e, t = Math.max(0, Math.min(1, (cu * u + cv * across) / (u * u + across * across || 1e-12)));
      if (across > 0.001 && Math.hypot(cu - u * t, cv - across * t) > g.r[k]) return []; // nothing in the way
      return (across < -g.r[k] / 2 ? [-45, 0, 45, 90, 135] : [45, 90, 135]).map((q) => { const f = (q * Math.PI) / 180, x = Math.cos(f) * out * r, y = Math.sin(f) * g.e * r; return c.map((m, i) => m + g.u[i] * x + g.v[i] * y); });
    };
    this.rims = new Set();
    const free = this.route(S), way = this.via.map((v) => v.w);
    this.rims = rims;
    const first = a ? round(a, way[0] || this.b).reverse() : [], last = b ? round(b, way[way.length - 1] || this.a) : [];
    this.gather(S, 0.03);
    return this.draw(S, [...first, ...way, ...last]) && free;
  }

  // ---- loose ----
  // Lets it go: `len` metres of string along the way it runs now.
  loosen(len) { this.chain = new Chain(this.points(), len); this.via = []; }
}

class Chain {
  constructor(pts, len) {
    const n = Math.max(3, Math.min(MAX_BEADS, Math.ceil(len / BEAD) + 1));
    this.n = n; this.len = len; this.x = new Float64Array(3 * n); this.o = new Float64Array(3 * n);
    let total = 0; const at = [0];
    for (let i = 1; i < pts.length; i++) at.push((total += dist(pts[i - 1], pts[i])));
    for (let i = 0, k = 1; i < n; i++) {
      const t = (total * i) / (n - 1);
      while (k < pts.length - 1 && at[k] < t) k++;
      const f = at[k] > at[k - 1] ? (t - at[k - 1]) / (at[k] - at[k - 1]) : 0;
      for (let c = 0; c < 3; c++) this.x[3 * i + c] = pts[k - 1][c] + (pts[k][c] - pts[k - 1][c]) * f;
    }
    this.o.set(this.x);
  }
  at(i) { return [this.x[3 * i], this.x[3 * i + 1], this.x[3 * i + 2]]; }
  points() { return Array.from({ length: this.n }, (_, i) => this.at(i)); }
  box() { return this.points(); }
  // How much string it would take to lie as it lies now.
  taken() { const x = this.x; let L = 0; for (let i = 3; i < x.length; i += 3) L += Math.hypot(x[i] - x[i - 3], x[i + 1] - x[i - 2], x[i + 2] - x[i - 1]); return L; }
  step(S, leg, dt, g) {
    leg.locate(S);
    const { x, o, n } = this, link = this.len / (n - 1), calm = 1 - Math.min(0.5, 3 * dt), last = 3 * (n - 1);
    for (let i = 3; i < last; i += 3) for (let c = 0; c < 3; c++) {
      let v = (x[i + c] - o[i + c]) * calm; if (v > 0.006) v = 0.006; else if (v < -0.006) v = -0.006;
      o[i + c] = x[i + c]; x[i + c] += v - (c === 2 ? g * dt * dt : 0);
    }
    for (let c = 0; c < 3; c++) { x[c] = o[c] = leg.a[c]; x[last + c] = o[last + c] = leg.b[c]; }
    const w = [0, 0, 0], l = [0, 0, 0];
    for (let it = 0; it < 10; it++) {
      // to and fro, so that a tug at either end is felt along the whole of it
      for (let k = 0; k < n - 1; k++) {
        const j = it & 1 ? n - 2 - k : k, a = 3 * j, b = a + 3, dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        const wa = a === 0 ? 0 : 1, wb = b === last ? 0 : 1, f = ((d - link) / d / (wa + wb || 1)) * (d > link ? 1 : 0.15);
        if (wa) { x[a] += dx * f; x[a + 1] += dy * f; x[a + 2] += dz * f; }
        if (wb) { x[b] -= dx * f; x[b + 1] -= dy * f; x[b + 2] -= dz * f; }
      }
      if (it % 3 !== 0) continue;
      for (let a = 0; a + 6 <= last; a += 3) { // every bead keeps its distance from the next but one
        const b = a + 6, dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        if (d > 1.75 * link) continue;
        const f = ((d - 1.75 * link) / d) * BEND * 0.5;
        if (a) { x[a] += dx * f; x[a + 1] += dy * f; x[a + 2] += dz * f; }
        if (b < last) { x[b] -= dx * f; x[b + 1] -= dy * f; x[b + 2] -= dz * f; }
      }
      for (let i = 3; i < last; i += 3) {
        if (x[i + 2] < GROUND + THICK) { x[i + 2] = GROUND + THICK; if (it === 9) for (let c = 0; c < 2; c++) x[i + c] -= (x[i + c] - o[i + c]) * 0.35; }
        for (const s of leg.close) {
          const gx = x[i] - s.w[0], gy = x[i + 1] - s.w[1], gz = x[i + 2] - s.w[2], far = s.bound + THICK;
          if (gx * gx + gy * gy + gz * gz > far * far) continue;
          w[0] = x[i]; w[1] = x[i + 1]; w[2] = x[i + 2]; toLocal(S, s.f, w, l);
          const e = THICK - near(s, l[0], l[1], l[2]);
          if (e <= 0) continue;
          l[0] += N[0] * e; l[1] += N[1] * e; l[2] += N[2] * e; toWorld(S, s.f, l, w);
          x[i] = w[0]; x[i + 1] = w[1]; x[i + 2] = w[2];
          if (it === 9) for (let c = 0; c < 3; c++) o[i + c] += (x[i + c] - o[i + c]) * 0.35;
        }
      }
    }
  }
}
