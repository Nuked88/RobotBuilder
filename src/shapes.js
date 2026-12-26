// Shapes and surfaces shared by the pieces: boxes with softened edges, and textures that have relief.
import * as THREE from 'three';

// A box whose edges catch the light: flat faces, and between them narrow strips whose normals turn
// from one face to the next. uv in cells of `cell` mm, or 0..1 over each face. The plain box it
// stands for is in userData.hit: that is what the mouse aims at, so a face is always a flat face.
export function softBox(w, d, h, c = 0.5, cell = 0) {
  const H = [w / 2, d / 2, h / 2], I = H.map((v) => v - c), pos = [], nor = [], uv = [], idx = [];
  const point = (p, a, s) => { // on the face across axis a, on side s
    const [i, j] = a === 2 ? [0, 1] : [1 - a, 2], n = [0, 0, 0];
    n[a] = s; pos.push(...p); nor.push(...n);
    uv.push(cell ? (p[i] + H[i]) / cell : (p[i] + H[i]) / (2 * H[i]), cell ? (p[j] + H[j]) / cell : (p[j] + H[j]) / (2 * H[j]));
    return pos.length / 3 - 1;
  };
  const tri = (q) => { // wound so that it faces outwards
    const v = q.map((k) => pos.slice(k * 3, k * 3 + 3)), e = [0, 1, 2].map((k) => v[1][k] - v[0][k]), f = [0, 1, 2].map((k) => v[2][k] - v[0][k]);
    const out = (e[1] * f[2] - e[2] * f[1]) * v[0][0] + (e[2] * f[0] - e[0] * f[2]) * v[0][1] + (e[0] * f[1] - e[1] * f[0]) * v[0][2];
    idx.push(...(out > 0 ? q : [q[0], q[2], q[1]]));
  };
  const on = (a, s, t) => { const p = I.map((v, k) => v * t[k]); p[a] = H[a] * s; return point(p, a, s); };
  for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
    const [b, e] = [(a + 1) % 3, (a + 2) % 3], t = (x, y) => { const q = [0, 0, 0]; q[a] = s; q[b] = x; q[e] = y; return q; };
    const k = [on(a, s, t(-1, -1)), on(a, s, t(1, -1)), on(a, s, t(1, 1)), on(a, s, t(-1, 1))];
    tri([k[0], k[1], k[2]]); tri([k[0], k[2], k[3]]);
    for (const r of [1, -1]) { // the strip to the face across b, on side r
      const m = [on(a, s, t(r, -1)), on(a, s, t(r, 1)), on(b, r, t(r, 1)), on(b, r, t(r, -1))];
      tri([m[0], m[1], m[2]]); tri([m[0], m[2], m[3]]);
    }
  }
  for (const x of [1, -1]) for (const y of [1, -1]) for (const z of [1, -1]) tri([0, 1, 2].map((a) => on(a, [x, y, z][a], [x, y, z])));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.userData.hit = new THREE.BoxGeometry(w, d, h);
  return g;
}
// Pieces are drawn again at every change, their shapes are made only once: each is kept here and
// shared by everything that looks the same. Never change one of these in place.
const made = new Map();
export function once(key, make) { let g = made.get(key); if (!g) made.set(key, (g = make())); return g; }
export const soft = (w, d, h, c = 0.5) => once(`soft ${w} ${d} ${h} ${c}`, () => softBox(w, d, h, c));
export const box = (w, d, h) => once(`box ${w} ${d} ${h}`, () => new THREE.BoxGeometry(w, d, h));
export const rod = (a, b, h, n) => once(`rod ${a} ${b} ${h} ${n}`, () => new THREE.CylinderGeometry(a, b, h, n));

export function moved(g, x, y, z) { g.translate(x, y, z); g.userData.hit?.translate(x, y, z); return g; }

// A mesh aimed at through the plain box of its geometry.
export class Solid extends THREE.Mesh {
  raycast(rc, hits) {
    const g = this.geometry;
    this.geometry = g.userData.hit || g;
    super.raycast(rc, hits);
    this.geometry = g;
  }
}

export function canvas(size, paint, height = size) {
  const c = document.createElement('canvas');
  c.width = size; c.height = height;
  paint(c.getContext('2d'), size, height);
  return c;
}
export function texture(c, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// From a picture of heights (white is up) to the directions the surface faces.
export function relief(c, strength = 2) {
  const w = c.width, h = c.height, src = c.getContext('2d').getImageData(0, 0, w, h).data, at = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  return texture(canvas(w, (g) => {
    const out = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength, l = Math.hypot(dx, dy, 1), k = (y * w + x) * 4;
      out.data[k] = (dx / l) * 127.5 + 127.5; out.data[k + 1] = (dy / l) * 127.5 + 127.5; out.data[k + 2] = (1 / l) * 127.5 + 127.5; out.data[k + 3] = 255;
    }
    g.putImageData(out, 0, 0);
  }, h), { srgb: false });
}
