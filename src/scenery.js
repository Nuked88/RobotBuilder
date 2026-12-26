// The landscape around the workshop in world mode: a sky, blocky hills, trees, drifting clouds.
// Machines are built on the wide flat meadow in the middle; the hills are only there to walk on.
import * as THREE from 'three';
import { FLOOR } from './model.js';
import { T, X0, Y0, NX, NY, H, cx, cy, hash, noise, onFlat, lake, WATER } from './terrain.js';
import { SUN, SKY, LAND, uni, windy, stillShadow } from './look.js';

// 16 × 16 pixel texture, drawn from a few shades at random.
function pixels(shades, paint) {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const s = (paint && paint(x, y)) || shades;
    if (s === 'hole') continue;
    g.fillStyle = s[Math.floor(hash(x * 3.7 + shades.length, y * 9.1 + x) * s.length)];
    g.fillRect(x, y, 1, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// in case the picture goes straight to the screen: the same colours the finishing passes give
const OUT = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

export const treeBoxes = []; // trunks, to bump into

export function buildScenery(renderer) {
  const root = new THREE.Group();
  const grass = ['#74a843', '#6b9f3d', '#7fb44b', '#639538', '#78ac46'], dirt = ['#8d6a49', '#7f5d3f', '#9b7753', '#73543a'];
  const mat = (map) => new THREE.MeshLambertMaterial({ map, vertexColors: true });

  // ---- trees: where they stand, before anything is drawn, because they shade what is around them
  const logs = [], leaves = [], full = new Set(), id = (i, j, k) => (k + 8) * 65536 + (j + 16) * 256 + i + 16;
  for (let j = 4; j < NY - 4; j += 5) for (let i = 4; i < NX - 4; i += 5) {
    if (hash(i * 1.7, j * 2.3) < 0.8) continue;
    const x = cx(i), y = cy(j);
    if (onFlat(x, y, 24) || lake(x, y) < 1.3) continue;
    const g = H[j * NX + i], z = FLOOR.z + g * T, h = 3 + Math.floor(hash(j, i) * 3);
    for (let k = 0; k < h; k++) logs.push([i, j, g + k]);
    treeBoxes.push({ min: [x - T / 2, y - T / 2, z], max: [x + T / 2, y + T / 2, z + h * T] });
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = 0; c < 4; c++) {
      const r = c < 2 ? 2 : 1;
      if (Math.abs(a) > r || Math.abs(b) > r || (Math.abs(a) === r && Math.abs(b) === r && hash(a + i, b + j + c) < 0.6)) continue;
      if (a === 0 && b === 0 && c < 2) continue;
      const q = [i + a, j + b, g + h - 2 + c];
      if (!full.has(id(...q))) { full.add(id(...q)); leaves.push(q); }
    }
  }
  const trunk = new Set(logs.map((q) => id(...q)));
  const solid = (i, j, k) => (i < 0 || j < 0 || i >= NX || j >= NY ? k < 0 : k < H[j * NX + i]) || full.has(id(i, j, k)) || trunk.has(id(i, j, k));
  // Corners and edges get less light from the sky: how much is told by the three cells that touch
  // a corner of a face, on the open side of it. c: the open cell; u, v: towards the corner.
  const DIM = [0.5, 0.68, 0.84, 1];
  const dim = ([i, j, k], u, v) => { const a = solid(i + u[0], j + u[1], k + u[2]), b = solid(i + v[0], j + v[1], k + v[2]); return DIM[a && b ? 0 : 3 - a - b - solid(i + u[0] + v[0], j + u[1] + v[1], k + u[2] + v[2])]; };
  const corners = (c, u, v) => { const m = (w) => w.map((q) => -q); return [dim(c, m(u), m(v)), dim(c, u, m(v)), dim(c, u, v), dim(c, m(u), v)]; };

  // ---- ground: a quad on top of every column and one on every exposed side
  const top = { p: [], n: [], uv: [], c: [], i: [] }, side = { p: [], n: [], uv: [], c: [], i: [] }, low = { p: [], n: [], uv: [], c: [], i: [] }, sand = { p: [], n: [], uv: [], c: [], i: [] };
  const UV = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const quad = (o, a, b, c, d, n, shade, occ = [1, 1, 1, 1], turn = 0) => {
    const k = o.p.length / 3;
    o.p.push(...a, ...b, ...c, ...d);
    const rgb = Array.isArray(shade) ? shade : [shade, shade, shade];
    for (let q = 0; q < 4; q++) { o.n.push(...n); o.c.push(rgb[0] * occ[q], rgb[1] * occ[q], rgb[2] * occ[q]); o.uv.push(...UV[(q + turn) % 4]); }
    // split along the diagonal that keeps the shading of the corners even
    if (occ[0] + occ[2] >= occ[1] + occ[3]) o.i.push(k, k + 1, k + 2, k, k + 2, k + 3); else o.i.push(k + 1, k + 2, k + 3, k + 1, k + 3, k);
  };
  const at = (i, j) => (i < 0 || j < 0 || i >= NX || j >= NY ? -3 : H[j * NX + i]);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const h = at(i, j), x = X0 + i * T, y = Y0 + j * T, z = FLOOR.z + h * T;
    // wide patches of lighter, drier grass, so that a large meadow is not one flat colour
    const s = 0.95 + 0.07 * hash(i, j), m = noise(x / 150 + 9, y / 150 + 31) * 0.7 + noise(x / 46, y / 46 + 12) * 0.3 - 0.5;
    const beach = lake(cx(i), cy(j)) < 1.1 + hash(i, j + 7) * 0.05;
    quad(beach ? sand : top, [x, y, z], [x + T, y, z], [x + T, y + T, z], [x, y + T, z], [0, 0, 1], [s * (1 + 0.42 * m), s * (1 + 0.16 * m), s * (1 - 0.12 * m)], corners([i, j, h], [1, 0, 0], [0, 1, 0]), Math.floor(hash(i + 3, j * 2) * 4));
    for (const [di, dj, a, b, n] of [[1, 0, [x + T, y], [x + T, y + T], [1, 0, 0]], [-1, 0, [x, y + T], [x, y], [-1, 0, 0]], [0, 1, [x + T, y + T], [x, y + T], [0, 1, 0]], [0, -1, [x, y], [x + T, y], [0, -1, 0]]]) {
      for (let q = h; q > at(i + di, j + dj); q--) {
        const z1 = FLOOR.z + q * T, z0 = z1 - T;
        quad(beach ? sand : q === h ? side : low, [...a, z0], [...b, z0], [...b, z1], [...a, z1], n, 0.9 + 0.1 * hash(i + q, j), corners([i + di, j + dj, q - 1], [-dj, di, 0], [0, 0, 1]));
      }
    }
  }
  const mesh = (o, m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(o.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(o.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(o.c, 3));
    g.setIndex(o.i);
    const r = new THREE.Mesh(g, m);
    r.receiveShadow = true;
    root.add(r);
    return r;
  };
  const ground = [mesh(top, mat(pixels(grass))),
    mesh(side, mat(pixels(dirt, (x, y) => (y < 3 + Math.floor(hash(x, 5) * 3) ? grass : null)))),
    mesh(low, mat(pixels(dirt))),
    mesh(sand, mat(pixels(['#d8c48f', '#cfb981', '#e0ce9c', '#c7b079'])))];

  // ---- trees
  const cubes = (list, map) => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(T, T, T), new THREE.MeshLambertMaterial({ map }), list.length), M = new THREE.Matrix4(), C = new THREE.Color();
    list.forEach(([i, j, h], k) => { m.setMatrixAt(k, M.makeTranslation(cx(i), cy(j), FLOOR.z + (h + 0.5) * T)); m.setColorAt(k, C.setScalar((0.86 + 0.18 * hash(k, 3)) * (full.has(id(i + 1, j, h)) ? 0.7 : 1))); });
    m.receiveShadow = true;
    root.add(m);
    return m;
  };
  const wood = cubes(logs, pixels(['#75573a', '#664a30', '#836344'], (x) => (x % 4 === 0 ? ['#513a25'] : null)));
  // a crown is a pile of cubes, but only the faces you can see are drawn
  const crown = { p: [], n: [], uv: [], c: [], i: [] }, axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  leaves.forEach(([i, j, k], q) => {
    const m = [cx(i), cy(j), FLOOR.z + (k + 0.5) * T], tone = 0.84 + 0.2 * hash(q, 3), warm = 0.9 + 0.25 * hash(i * 0.2 + 3, j * 0.2);
    for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
      const n = axes[a].map((v) => v * s), open = [i + n[0], j + n[1], k + n[2]];
      if (full.has(id(...open))) continue;
      const u = s > 0 ? axes[(a + 1) % 3] : axes[(a + 2) % 3], v = s > 0 ? axes[(a + 2) % 3] : axes[(a + 1) % 3];
      const at = (x, y) => m.map((c, e) => c + (n[e] + u[e] * x + v[e] * y) * (T / 2));
      quad(crown, at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), n, [tone * warm, tone, tone * 0.9], corners(open, u, v), Math.floor(hash(q, a + s) * 4));
    }
  });
  const leafy = pixels(['#4f8f35', '#5a9c3d', '#437f2c', '#68ab48'], (x, y) => (hash(x * 1.3 + 2, y * 2.7 + 5) < 0.2 ? 'hole' : null));
  const crowns = mesh(crown, windy(new THREE.MeshLambertMaterial({ map: leafy, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide }), { sway: 0.55, glow: 0.3 }));

  // ---- tufts and flowers, on the hills only: the meadow stays clear for building
  const plants = [[], [], []];
  for (let j = 2; j < NY - 2; j++) for (let i = 2; i < NX - 2; i++) {
    const r = hash(i * 5.3 + 1, j * 3.1 + 8), x = cx(i), y = cy(j);
    if (r > 0.075 || onFlat(x, y, 10) || lake(x, y) < 1.12) continue;
    plants[r < 0.05 ? 0 : r < 0.064 ? 1 : 2].push([x + (hash(j, i) - 0.5) * 7, y + (hash(i, j + 3) - 0.5) * 7, FLOOR.z + H[j * NX + i] * T, 0.75 + 0.5 * hash(i + 2, j)]);
  }
  const cross = new THREE.BufferGeometry(), a = 5.2;
  cross.setAttribute('position', new THREE.Float32BufferAttribute([-a, -a, 0, a, a, 0, a, a, 2 * a, -a, -a, 2 * a, -a, a, 0, a, -a, 0, a, -a, 2 * a, -a, a, 2 * a], 3));
  cross.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
  cross.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: 8 }, () => [0, 0, 1]).flat(), 3)); // lit like the ground they grow on
  cross.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const plant = (kind) => {
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const g = c.getContext('2d'), dot = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, 16 - y - h, w, h); };
    if (!kind) for (let k = 0; k < 9; k++) { const x = 1 + Math.floor(hash(k, 4) * 14), h = 5 + Math.floor(hash(k, 9) * 9); dot(x, 0, 1, h, ['#6fae45', '#5b9a38', '#82c155'][k % 3]); dot(x + (k % 2 ? 1 : -1), h - 1, 1, 2, '#82c155'); }
    else { const p = kind === 1 ? ['#ffd84a', '#e8902c'] : ['#e85a4f', '#ffd84a']; dot(8, 0, 1, 7, '#4a8f35'); dot(6, 2, 2, 1, '#4a8f35'); dot(6, 7, 5, 3, p[0]); dot(7, 6, 3, 5, p[0]); dot(8, 8, 1, 1, p[1]); }
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  // On the meadow the grass is short, in clumps, and makes room for what you build.
  const short = [[], []];
  for (let k = 0; k < 9000; k++) {
    const x = FLOOR.x0 + hash(k, 1.5) * (FLOOR.x1 - FLOOR.x0), y = FLOOR.y0 + hash(k, 2.5) * (FLOOR.y1 - FLOOR.y0), n = noise(x / 70 + 20, y / 70 + 5) * 0.7 + noise(x / 22, y / 22 + 40) * 0.3;
    if (hash(k, 3.5) < 0.012) short[1].push([x, y, FLOOR.z, 0.34 + 0.1 * hash(k, 4)]); else if (n > 0.52 && hash(k, 6.5) < (n - 0.5) * 6) short[0].push([x, y, FLOOR.z, 0.2 + 0.2 * hash(k, 4)]);
  }
  plants.push(...short);
  const lawn = [];
  plants.forEach((list, at) => {
    const kind = at > 2 ? at - 3 : at;
    const m = new THREE.InstancedMesh(cross, windy(new THREE.MeshLambertMaterial({ map: plant(kind), alphaTest: 0.5, side: THREE.DoubleSide }), { sway: 0.9, root: true, glow: 0.35 }), list.length), M = new THREE.Matrix4();
    list.forEach(([x, y, z, s], k) => m.setMatrixAt(k, M.makeScale(s, s, s).setPosition(x, y, z)));
    m.receiveShadow = true;
    root.add(m);
    if (at > 2) lawn.push({ m, list });
  });

  // ---- sky: a dome shading from the horizon up, a square sun, slabs of cloud
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { uSun: uni.uSun },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 d; ${SKY} void main(){ gl_FragColor = vec4(skyAt(normalize(d)), 1.0); ${OUT} }`,
  }));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  const sun = new THREE.Mesh(new THREE.PlaneGeometry(210, 210), new THREE.MeshBasicMaterial({ color: new THREE.Color(16, 13.4, 9.5), fog: false }));
  sun.position.copy(SUN).multiplyScalar(2750);
  sun.lookAt(0, 0, 0);
  // The clouds are one flat layer of square cells: only the outer faces are drawn, so nothing shows
  // through twice. The pattern repeats every LOOP mm, and drifting by exactly that much is invisible.
  const C = 60, LOOP = 30 * C, CZ = 640, CH = 20, S = 48, puff = { p: [], c: [], i: [] };
  const cloudy = (i, j) => { const u = ((i % 30) + 30) % 30, n = (a) => noise(a / 3.1 + 60, j / 2.3 + 80), v = u > 24 ? n(u) + (n(u - 30) - n(u)) * ((u - 24) / 6) : n(u); return v > 0.63; };
  const face = (a, b, c, d, shade) => { const k = puff.p.length / 3; puff.p.push(...a, ...b, ...c, ...d); for (let q = 0; q < 4; q++) puff.c.push(shade); puff.i.push(k, k + 1, k + 2, k, k + 2, k + 3); };
  for (let j = -S; j < S; j++) for (let i = -S - 30; i < S; i++) {
    if (!cloudy(i, j)) continue;
    const x = i * C, y = j * C, X = x + C, Y = y + C, lo = CZ, hi = CZ + CH;
    face([x, y, lo], [x, Y, lo], [X, Y, lo], [X, y, lo], 0.62);
    if (!cloudy(i, j - 1)) face([x, y, lo], [X, y, lo], [X, y, hi], [x, y, hi], 1.12);
    if (!cloudy(i, j + 1)) face([X, Y, lo], [x, Y, lo], [x, Y, hi], [X, Y, hi], 0.72);
    if (!cloudy(i - 1, j)) face([x, Y, lo], [x, y, lo], [x, y, hi], [x, Y, hi], 1.3);
    if (!cloudy(i + 1, j)) face([X, y, lo], [X, Y, lo], [X, Y, hi], [X, y, hi], 0.74);
  }
  // ---- the lake: it mirrors the sky and the dark line of the trees, sparkles towards the sun
  const wet = { p: [], l: [], i: [] };
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    if (H[j * NX + i] >= 0) continue;
    const k = wet.l.length, x = X0 + i * T, y = Y0 + j * T;
    for (const [a, b] of [[x, y], [x + T, y], [x + T, y + T], [x, y + T]]) {
      wet.p.push(a, b, WATER);
      // how far from the shore, for the foam: zero where a corner touches land
      const u = Math.round((a - X0) / T), v = Math.round((b - Y0) / T);
      wet.l.push([[u, v], [u - 1, v], [u, v - 1], [u - 1, v - 1]].some(([q, r]) => H[r * NX + q] >= 0) ? 0 : 1);
    }
    wet.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wet.p, 3)); wg.setAttribute('shore', new THREE.Float32BufferAttribute(wet.l, 1)); wg.setIndex(wet.i);
  const water = new THREE.Mesh(wg, new THREE.ShaderMaterial({
    transparent: true, uniforms: { ...uni },
    vertexShader: 'attribute float shore; varying float s; varying vec3 vLandPos; void main(){ s = shore; vLandPos = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying float s; uniform float uTime; ${LAND}
      float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
      float wave(vec2 p){ return n2(p * 0.07 + uTime * vec2(0.22, 0.13)) + 0.5 * n2(p * 0.17 - uTime * vec2(0.17, 0.31)) + 0.25 * n2(p * 0.41 + uTime * vec2(0.4, -0.3)); }
      void main(){
        vec3 v = vLandPos - cameraPosition; float len = length(v); v /= len;
        vec2 p = vLandPos.xy; float e = 0.6 + len * 0.004, w = wave(p), k = 1.5 / (1.0 + len * 0.0022);
        vec3 n = normalize(vec3((w - wave(p + vec2(e, 0.0))) / e * k, (w - wave(p + vec2(0.0, e))) / e * k, 1.0));
        vec3 r = reflect(v, n); r.z = abs(r.z);
        float f = 0.03 + 0.97 * pow(1.0 - max(dot(-v, n), 0.0), 5.0), lit = landShade(vec3(0.0, 0.0, 1.0));
        float trees = 0.13 + 0.1 * n2(vec2(atan(r.x, r.y) * 14.0, 3.0));
        vec3 mirror = mix(vec3(0.05, 0.09, 0.04), skyAt(r), smoothstep(trees - 0.05, trees + 0.05, r.z));
        vec3 deep = mix(vec3(0.09, 0.40, 0.40), vec3(0.02, 0.17, 0.27), s) * (0.55 + 0.65 * lit);
        vec3 c = mix(deep, mirror, clamp(f * 1.15, 0.0, 1.0)) + vec3(1.0, 0.86, 0.6) * pow(max(dot(r, uSun), 0.0), 420.0) * 26.0 * lit;
        // foam along the shore, in the same little squares everything else is made of
        vec2 q = floor(p) + 0.5; float foam = step(0.72 + 0.12 * sin(uTime * 0.8 + q.x * 0.05), 1.0 - s + 0.32 * n2(q * 0.21 + uTime * 0.25) - 0.16);
        c = mix(c, vec3(0.85, 0.93, 0.95) * (0.45 + 0.6 * lit), foam * 0.75);
        gl_FragColor = vec4(haze(c, vLandPos - cameraPosition), mix(0.66, 0.9, clamp(s * 0.7 + f, 0.0, 1.0)));
        ${OUT}
      }`,
  }));
  root.add(water);

  // ---- mountains on the horizon, only a backdrop
  const far = [], C1 = 88, shades = ['#6f8f55', '#7c8a6c', '#8d9196', '#f1f5fa'];
  for (let v = -32; v <= 32; v++) for (let u = -32; u <= 32; u++) {
    const x = u * C1, y = v * C1 - 160, d = Math.hypot(x, y + 160);
    if (d < 1560 || d > 2650) continue;
    const n = noise(u / 7 + 70, v / 7 + 70) * 0.72 + noise(u / 2.6 + 9, v / 2.6 + 4) * 0.28;
    far.push([x, y, Math.max(1, Math.round((Math.max(0, n - 0.22) ** 1.5 * 22 + hash(u, v) * 1.3) * Math.min(1, (d - 1400) / 700))) * 34]);
  }
  const hills = new THREE.InstancedMesh(new THREE.BoxGeometry(C1, C1, 1), new THREE.MeshLambertMaterial(), far.length), Mf = new THREE.Matrix4(), Cf = new THREE.Color();
  far.forEach(([x, y, h], k) => { hills.setMatrixAt(k, Mf.makeScale(1, 1, h + 60).setPosition(x, y, h / 2 - 30)); hills.setColorAt(k, Cf.set(shades[h > 360 ? 3 : h > 250 ? 2 : h > 160 ? 1 : 0]).multiplyScalar(0.88 + 0.16 * hash(k, 5))); });
  hills.frustumCulled = false;
  root.add(hills);

  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(puff.p, 3));
  cg.setAttribute('shade', new THREE.Float32BufferAttribute(puff.c, 1));
  cg.setIndex(puff.i);
  const clouds = new THREE.Mesh(cg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uSun: uni.uSun },
    vertexShader: 'attribute float shade; varying float s; varying vec3 w; void main(){ s = shade; w = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * vec4(w + cameraPosition, 1.0); }',
    // seen from below they are the colour of the sky they hide, and glow near the sun
    fragmentShader: `varying float s; varying vec3 w; ${SKY} void main(){ vec3 d = normalize(w); float far = length(w.xy), g = pow(max(dot(d, uSun), 0.0), 6.0);
      gl_FragColor = vec4(mix(vec3(0.62, 0.74, 0.95), vec3(1.25, 1.16, 1.04), smoothstep(0.55, 1.15, s)) * (0.95 + g * 0.9) + vec3(0.12, 0.1, 0.05), 0.92 * (1.0 - smoothstep(1000.0, 2400.0, far))); ${OUT} }`,
  }));
  clouds.frustumCulled = false;
  root.add(dome, sun, clouds);
  root.traverse((m) => { m.raycast = () => {}; });
  // what shades the land, drawn once from the sun
  const flat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const shade = () => stillShadow(renderer, [...ground.map((m) => [m, flat]), [wood, flat], [crowns, new THREE.MeshBasicMaterial({ map: leafy, alphaTest: 0.5, side: THREE.DoubleSide })]], new THREE.Vector3(X0 + (NX * T) / 2, Y0 + (NY * T) / 2, 60), 1500);
  shade();
  const gone = new THREE.Matrix4().makeScale(0, 0, 0), back = new THREE.Matrix4();
  // cut the grass where something stands: boxes of the pieces, in mm
  function mow(boxes) {
    const low = boxes.filter((b) => b && b.min[2] < FLOOR.z + 6), G = 3;
    for (const { m, list } of lawn) {
      list.forEach(([x, y, z, s], k) => m.setMatrixAt(k, low.some((b) => x > b.min[0] - G && x < b.max[0] + G && y > b.min[1] - G && y < b.max[1] + G) ? gone : back.makeScale(s, s, s).setPosition(x, y, z)));
      m.instanceMatrix.needsUpdate = true;
    }
  }
  return { root, mow, shade, tick(now, eye) { dome.position.copy(eye); sun.position.copy(SUN).multiplyScalar(2750).add(eye); uni.uTime.value = now / 1000; clouds.position.x = ((now / 1000) * 7) % LOOP; } };
}
