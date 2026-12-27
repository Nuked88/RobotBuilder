// A string closed in a ring round two or more pulleys: a belt. Pure geometry, in whatever unit you like.
// Every pulley is {c: centre, r: radius} and the belt goes round it one way or the other: sense 1 is
// anticlockwise about the axis n, seen from where n points to.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const TURN = Math.PI * 2, part = (a) => a - Math.floor(a / TURN) * TURN;

// The plane of the pulleys: two directions square to n, and each centre as [x, y, height].
function flatten(C, n) {
  const a = Math.abs(n[0]) > 0.7 ? [0, 1, 0] : [1, 0, 0], k = dot(a, n), u = a.map((v, i) => v - k * n[i]), L = Math.hypot(...u), e1 = u.map((v) => v / L);
  const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  return { e1, e2, at: C.map((c) => { const d = c.map((v, i) => v - C[0][i]); return [dot(d, e1), dot(d, e2), dot(d, n)]; }) };
}
// Where it touches each pulley, coming and going, and how far round it goes. Null if two pulleys are too close for it.
function touches(at, R, S) {
  const N = at.length, out = at.map(() => ({}));
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, x = at[j][0] - at[i][0], y = at[j][1] - at[i][1], D = Math.hypot(x, y), b = (S[i] * R[i] - S[j] * R[j]) / (D || 1e-9);
    if (Math.abs(b) >= 1) return null;
    const c = Math.sqrt(1 - b * b), d = [(x * c - y * b) / D, (y * c + x * b) / D]; // the way the straight stretch runs
    out[i].go = [S[i] * R[i] * d[1], -S[i] * R[i] * d[0]]; out[j].come = [S[j] * R[j] * d[1], -S[j] * R[j] * d[0]];
    out[i].run = Math.hypot(D * c, at[j][2] - at[i][2]);
  }
  out.forEach((o, i) => { o.from = Math.atan2(o.come[1], o.come[0]); const a = part(S[i] * (Math.atan2(o.go[1], o.go[0]) - o.from)); o.turn = a > TURN - 1e-6 ? 0 : a; });
  return out;
}
const lengthOf = (t, R) => t.reduce((L, o, i) => L + o.run + o.turn * R[i], 0);

// Which way round each pulley a tight belt goes through them in this order: the shortest. `flips` turns
// some of them the other way, as you can cross a belt; if there is no room for that it is left as it was.
export function beltSenses(C, n, R, flips = []) {
  const { at } = flatten(C, n), N = at.length;
  let best = null;
  for (let m = 0; m < 2 ** Math.min(N, 10); m++) {
    const S = at.map((_, i) => (m & (1 << i) ? -1 : 1)), t = touches(at, R, S), L = t ? lengthOf(t, R) : Infinity;
    if (t && (!best || L < best.L - 1e-6)) best = { S, L };
  }
  if (!best) return null;
  const S = best.S.map((s, i) => (flips[i] ? -s : s));
  return flips.some(Boolean) && touches(at, R, S) ? S : best.S;
}
// The belt as it runs: closed points (the last is the first), its length, and for each pulley the index of
// the middle of its bend. It begins where it comes onto the first pulley.
export function beltPath(C, n, R, S) {
  const { e1, e2, at } = flatten(C, n), t = touches(at, R, S);
  if (!t) return null;
  const pts = [], mid = [], put = (x, y, h) => pts.push([0, 1, 2].map((k) => C[0][k] + x * e1[k] + y * e2[k] + h * n[k]));
  t.forEach((o, i) => {
    const [x, y, h] = at[i], turn = o.turn > 5.4 ? 0 : o.turn, steps = Math.max(1, Math.ceil(turn / 0.16)); // it has come off that one: straight past it
    mid.push(pts.length + Math.round(steps / 2));
    for (let k = 0; k <= steps; k++) { const a = o.from + (S[i] * turn * k) / steps; put(x + R[i] * Math.cos(a), y + R[i] * Math.sin(a), h); }
    const j = (i + 1) % t.length;
    if (S[i] !== S[j]) { const f = R[i] / (R[i] + R[j]), q = at[j]; put(x + o.go[0] + (q[0] + t[j].come[0] - x - o.go[0]) * f, y + o.go[1] + (q[1] + t[j].come[1] - y - o.go[1]) * f, h + (q[2] - h) * f + S[i] * 0.075 * Math.min(R[i], R[j])); } // where it crosses itself one stretch goes over the other
  });
  pts.push([...pts[0]]);
  return { pts, mid, length: lengthOf(t, R), come: t[0].from, e1, e2 };
}
