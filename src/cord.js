// Strings as they look in the world: a twisted cord you can see turn, round in the light, instead of a
// line on the screen. scene.js gives it the way the string runs (mm); the bends are eased here, because no
// real string has corners.
import * as THREE from 'three';

export const CORD_R = 0.62;           // half its thickness (mm)
const SIDES = 7, LAY = 5.2;           // sides of the tube; length of one turn of the twist (mm)
const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Two dark grooves winding round it.
let twist = null;
function twistMap() {
  if (twist) return twist;
  const N = 64, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d'), d = x.createImageData(N, N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const s = Math.abs(Math.sin(Math.PI * ((2 * i) / N + j / N))), fibre = 0.5 + 0.5 * Math.sin((i * 7 + j * 11) * 0.9);
    const v = 255 * Math.min(1, 0.42 + 0.62 * s ** 0.7 - 0.06 * fibre), k = 4 * (j * N + i);
    d.data[k] = d.data[k + 1] = d.data[k + 2] = v; d.data[k + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  twist = new THREE.CanvasTexture(c); twist.wrapS = twist.wrapT = THREE.RepeatWrapping; twist.anisotropy = 4; twist.colorSpace = THREE.SRGBColorSpace;
  return twist;
}

// A path without corners. Tight: straight, and round where it bends. Loose: one flowing curve.
export function ease(pts, loose, cut = 1.1) {
  const q = [pts[0]];
  for (let i = 1; i < pts.length; i++) if (len(q[q.length - 1], pts[i]) > 0.05) q.push(pts[i]);
  if (q.length < 2) q.push(mix(pts[0], pts[0], 0).map((v, k) => v + (k === 2 ? 0.1 : 0)));
  if (loose) return flow(q);
  const out = [q[0]];
  for (let i = 1; i < q.length - 1; i++) {
    const p = q[i], a = q[i - 1], b = q[i + 1], la = len(a, p), lb = len(p, b);
    const turn = Math.acos(Math.max(-1, Math.min(1, ((p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]) + (p[2] - a[2]) * (b[2] - p[2])) / (la * lb))));
    if (turn < 0.22) { out.push(p); continue; } // already part of a curve
    const u = mix(p, a, Math.min(cut, la * 0.45) / la), v = mix(p, b, Math.min(cut, lb * 0.45) / lb), n = Math.max(2, Math.ceil(turn / 0.35));
    for (let k = 0; k <= n; k++) { const t = k / n; out.push(mix(mix(u, p, t), mix(p, v, t), t)); }
  }
  out.push(q[q.length - 1]);
  return out;
}
function flow(q) {
  const s = q.map((p, i) => (i && i < q.length - 1 ? [0, 1, 2].map((k) => 0.25 * q[i - 1][k] + 0.5 * p[k] + 0.25 * q[i + 1][k]) : p)), out = [s[0]];
  for (let i = 0; i + 1 < s.length; i++) {
    const a = s[i - 1] || s[i], b = s[i], c = s[i + 1], d = s[i + 2] || c, L = len(b, c), n = L > 6 ? 5 : L > 2 ? 3 : 2;
    for (let j = 1; j <= n; j++) { const t = j / n, t2 = t * t, t3 = t2 * t; out.push([0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3))); }
  }
  return out;
}

// An elastic: a fine spring wound along the path. The coils stay as many as they are, so they open up as it stretches.
export function coil(path, turns, r = 1.15) {
  const at = [0]; for (let i = 1; i < path.length; i++) at.push(at[i - 1] + len(path[i - 1], path[i]));
  const L = at[at.length - 1] || 1e-6, n = Math.max(8, Math.round(turns * 9)), out = [], T = [0, 0, 0], U = [0, 0, 0], W = [0, 0, 0];
  let k = 1, first = true;
  for (let i = 0; i <= n; i++) {
    const s = (L * i) / n; while (k < path.length - 1 && at[k] < s) k++;
    const a = path[k - 1], b = path[k], l = at[k] - at[k - 1] || 1e-6, p = mix(a, b, (s - at[k - 1]) / l);
    for (let c = 0; c < 3; c++) T[c] = (b[c] - a[c]) / l;
    across(T, U, W, first); first = false;
    const f = (2 * Math.PI * turns * i) / n, e = r * Math.min(1, Math.min(s, L - s) / 2.5), x = Math.cos(f) * e, y = Math.sin(f) * e;
    out.push([p[0] + U[0] * x + W[0] * y, p[1] + U[1] * x + W[1] * y, p[2] + U[2] * x + W[2] * y]);
  }
  return out;
}
// Two directions square to T, turning as little as they can from what they were.
function across(T, U, W, first) {
  if (first) { const k = Math.abs(T[2]) < 0.9 ? 2 : 0; U[0] = U[1] = U[2] = 0; U[k] = 1; }
  let d = U[0] * T[0] + U[1] * T[1] + U[2] * T[2]; for (let c = 0; c < 3; c++) U[c] -= d * T[c];
  let l = Math.hypot(U[0], U[1], U[2]);
  if (l < 1e-5) { const k = Math.abs(T[0]) < 0.6 ? 0 : 1; U[0] = U[1] = U[2] = 0; U[k] = 1; d = T[k]; for (let c = 0; c < 3; c++) U[c] -= d * T[c]; l = Math.hypot(U[0], U[1], U[2]); }
  U[0] /= l; U[1] /= l; U[2] /= l;
  W[0] = T[1] * U[2] - T[2] * U[1]; W[1] = T[2] * U[0] - T[0] * U[2]; W[2] = T[0] * U[1] - T[1] * U[0];
}

const uThin = { value: 0 }; // from far away it never gets thinner than this many mm for each mm of distance
export const setThin = (v) => { uThin.value = v; };

export class Cord {
  constructor(parent, { opacity = 1, plain = false } = {}) {
    const m = (this.material = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, map: plain ? null : twistMap() }));
    if (!plain) { m.bumpMap = twistMap(); m.bumpScale = 1.5; }
    if (opacity < 1) { m.transparent = true; m.opacity = opacity; m.depthWrite = false; }
    const lit = m.onBeforeCompile, uR = (this.uR = { value: CORD_R });
    m.onBeforeCompile = (shader, renderer) => {
      lit.call(m, shader, renderer);
      shader.uniforms.uThin = uThin; shader.uniforms.uR = uR;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uThin, uR;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed += normal * max(0.0, -(modelViewMatrix * vec4(position, 1.0)).z * uThin - uR);');
    };
    m.customProgramCacheKey = () => 'cord' + plain;
    this.room = 0;
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
    this.mesh.castShadow = opacity === 1; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; this.mesh.raycast = () => {};
    parent.add(this.mesh);
  }
  get visible() { return this.mesh.visible; }
  set visible(v) { this.mesh.visible = v; }
  remove() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.material.dispose(); }
  grow(n) {
    if (n <= this.room) return;
    const R = (this.room = Math.ceil(n * 1.4)), S = SIDES + 1, g = this.mesh.geometry;
    g.dispose(); const f = (this.mesh.geometry = new THREE.BufferGeometry());
    for (const [name, k] of [['position', 3], ['normal', 3], ['uv', 2]]) { const a = new THREE.BufferAttribute(new Float32Array(R * S * k), k); a.setUsage(THREE.DynamicDrawUsage); f.setAttribute(name, a); }
    const idx = new Uint32Array((R - 1) * SIDES * 6 + 0); let i = 0;
    for (let r = 0; r + 1 < R; r++) for (let s = 0; s < SIDES; s++) { const a = r * S + s, b = a + S; idx.set([a, a + 1, b, b, a + 1, b + 1], i); i += 6; }
    f.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  // The way it runs (mm), already eased. `from` is the length at its first point: what is painted on the
  // cord goes along with it when it slides.
  lay(path, { radius = CORD_R, from = 0 } = {}) {
    const n = path.length; this.grow(n);
    const g = this.mesh.geometry, X = g.attributes.position.array, N = g.attributes.normal.array, V = g.attributes.uv.array, T = [0, 0, 0], U = [0, 0, 0], W = [0, 0, 0];
    let s = from, o = 0, t = 0;
    for (let i = 0; i < n; i++) {
      const p = path[i], a = path[i - 1] || p, b = path[i + 1] || p, l = len(a, b) || 1e-6;
      if (i) s += len(a, p);
      for (let c = 0; c < 3; c++) T[c] = (b[c] - a[c]) / l;
      across(T, U, W, i === 0);
      for (let j = 0; j <= SIDES; j++) {
        const f = (2 * Math.PI * j) / SIDES, x = Math.cos(f), y = Math.sin(f);
        for (let c = 0; c < 3; c++) { const q = U[c] * x + W[c] * y; N[o] = q; X[o++] = p[c] + q * radius; }
        V[t++] = j / SIDES; V[t++] = s / LAY;
      }
    }
    for (const k of ['position', 'normal', 'uv']) { const a = g.attributes[k]; a.clearUpdateRanges(); a.addUpdateRange(0, n * (SIDES + 1) * a.itemSize); a.needsUpdate = true; }
    g.setDrawRange(0, (n - 1) * SIDES * 6);
    this.uR.value = radius;
  }
}
export const lengthOf = (p) => { let L = 0; for (let i = 1; i < p.length; i++) L += len(p[i - 1], p[i]); return L; };

// Where a string meets the drum of a winch: it leaves it on a tangent, after going round it a few times.
// `path` begins at the middle of the drum (c), whose axis is n; `side` says which way it is wound.
export function reelOn(path, c, n, r, side, turns) {
  let i = 1; const off = (p) => { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]], h = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]; return { d: d.map((v, k) => v - h * n[k]), h }; };
  while (i < path.length - 1 && Math.hypot(...off(path[i]).d) < r + 1.5) i++;
  const { d, h } = off(path[i]), D = Math.hypot(...d);
  if (D <= r + 0.05) return path;
  const e = d.map((v) => v / D), p = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]], a = Math.acos(r / D) * side, out = [];
  const lift = Math.max(-2, Math.min(2, h)), steps = Math.max(2, Math.round(turns * 18));
  for (let k = 0; k <= steps; k++) {
    const back = turns * (1 - k / steps), f = a + side * back * 2 * Math.PI, z = lift + (lift > 0 ? -1 : 1) * Math.min(4.2, back * 1.25);
    out.push([0, 1, 2].map((q) => c[q] + r * (Math.cos(f) * e[q] + Math.sin(f) * p[q]) + z * n[q]));
  }
  return [...out, ...path.slice(i)];
}
