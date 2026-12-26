// The landscape around the workshop in world mode: a sky, blocky hills, trees, drifting clouds.
// Machines are built on the wide flat meadow in the middle; the hills are only there to walk on.
import * as THREE from 'three';
import { FLOOR } from './model.js';
import { T, X0, Y0, NX, NY, H, cx, cy, hash, noise, onFlat, groundAt } from './terrain.js';

// 16 × 16 pixel texture, drawn from a few shades at random.
function pixels(shades, paint) {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const s = (paint && paint(x, y)) || shades;
    g.fillStyle = s[Math.floor(hash(x * 3.7 + shades.length, y * 9.1 + x) * s.length)];
    g.fillRect(x, y, 1, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const treeBoxes = []; // trunks, to bump into

export function buildScenery() {
  const root = new THREE.Group();
  const grass = ['#6fae45', '#67a53f', '#78b84c', '#62a03c'], dirt = ['#86603f', '#7a5638', '#926a47', '#6f4e33'];
  const mat = (map) => new THREE.MeshLambertMaterial({ map, vertexColors: true });

  // ---- ground: a quad on top of every column and one on every exposed side
  const top = { p: [], n: [], uv: [], c: [], i: [] }, side = { p: [], n: [], uv: [], c: [], i: [] }, low = { p: [], n: [], uv: [], c: [], i: [] };
  const quad = (o, a, b, c, d, n, shade) => {
    const k = o.p.length / 3;
    o.p.push(...a, ...b, ...c, ...d);
    const rgb = Array.isArray(shade) ? shade : [shade, shade, shade];
    for (let q = 0; q < 4; q++) { o.n.push(...n); o.c.push(...rgb); }
    o.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    o.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  const at = (i, j) => (i < 0 || j < 0 || i >= NX || j >= NY ? -3 : H[j * NX + i]);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const h = at(i, j), x = X0 + i * T, y = Y0 + j * T, z = FLOOR.z + h * T;
    // wide patches of lighter, drier grass, so that a large meadow is not one flat colour
    const s = 0.93 + 0.1 * hash(i, j), m = noise(x / 150 + 9, y / 150 + 31) * 0.7 + noise(x / 46, y / 46 + 12) * 0.3 - 0.5;
    quad(top, [x, y, z], [x + T, y, z], [x + T, y + T, z], [x, y + T, z], [0, 0, 1], [s * (1 + 0.3 * m), s * (1 + 0.14 * m), s * (1 - 0.05 * m)]);
    for (const [di, dj, a, b, n] of [[1, 0, [x + T, y], [x + T, y + T], [1, 0, 0]], [-1, 0, [x, y + T], [x, y], [-1, 0, 0]], [0, 1, [x + T, y + T], [x, y + T], [0, 1, 0]], [0, -1, [x, y], [x + T, y], [0, -1, 0]]]) {
      for (let q = h; q > at(i + di, j + dj); q--) {
        const z1 = FLOOR.z + q * T, z0 = z1 - T;
        quad(q === h ? side : low, [...a, z0], [...b, z0], [...b, z1], [...a, z1], n, 0.9 + 0.1 * hash(i + q, j));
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
  mesh(top, mat(pixels(grass)));
  mesh(side, mat(pixels(dirt, (x, y) => (y < 3 + Math.floor(hash(x, 5) * 3) ? grass : null))));
  mesh(low, mat(pixels(dirt)));

  // ---- trees
  const logs = [], leaves = [];
  for (let j = 4; j < NY - 4; j += 5) for (let i = 4; i < NX - 4; i += 5) {
    if (hash(i * 1.7, j * 2.3) < 0.8) continue;
    const x = cx(i), y = cy(j);
    if (onFlat(x, y, 24)) continue;
    const z = FLOOR.z + H[j * NX + i] * T, h = 3 + Math.floor(hash(j, i) * 3);
    for (let k = 0; k < h; k++) logs.push([x, y, z + (k + 0.5) * T]);
    treeBoxes.push({ min: [x - T / 2, y - T / 2, z], max: [x + T / 2, y + T / 2, z + h * T] });
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = 0; c < 4; c++) {
      const r = c < 2 ? 2 : 1;
      if (Math.abs(a) > r || Math.abs(b) > r || (Math.abs(a) === r && Math.abs(b) === r && hash(a + i, b + j + c) < 0.6)) continue;
      if (a === 0 && b === 0 && c < 2) continue;
      leaves.push([x + a * T, y + b * T, z + (h - 1.5 + c) * T]);
    }
  }
  const cubes = (list, map, cast) => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(T, T, T), new THREE.MeshLambertMaterial({ map }), list.length), M = new THREE.Matrix4(), C = new THREE.Color();
    list.forEach((p, k) => { m.setMatrixAt(k, M.makeTranslation(...p)); m.setColorAt(k, C.setScalar(0.86 + 0.18 * hash(k, 3))); });
    m.castShadow = cast; m.receiveShadow = true;
    root.add(m);
  };
  cubes(logs, pixels(['#6b4c2c', '#5d4126', '#785633'], (x) => (x % 4 === 0 ? ['#4d351e'] : null)), true);
  // a crown is a pile of cubes, but only the faces you can see are drawn
  const crown = { p: [], n: [], uv: [], c: [], i: [] }, full = new Set(), id = (x, y, z) => `${Math.round((2 * x) / T)},${Math.round((2 * y) / T)},${Math.round((2 * z) / T)}`;
  const cube = leaves.filter((p) => !full.has(id(...p)) && full.add(id(...p))), r = T / 2;
  cube.forEach(([x, y, z], k) => {
    const shade = 0.86 + 0.18 * hash(k, 3), open = (a, b, c) => !full.has(id(x + a * T, y + b * T, z + c * T));
    if (open(0, 0, 1)) quad(crown, [x - r, y - r, z + r], [x + r, y - r, z + r], [x + r, y + r, z + r], [x - r, y + r, z + r], [0, 0, 1], shade);
    if (open(0, 0, -1)) quad(crown, [x - r, y + r, z - r], [x + r, y + r, z - r], [x + r, y - r, z - r], [x - r, y - r, z - r], [0, 0, -1], shade);
    if (open(1, 0, 0)) quad(crown, [x + r, y - r, z - r], [x + r, y + r, z - r], [x + r, y + r, z + r], [x + r, y - r, z + r], [1, 0, 0], shade);
    if (open(-1, 0, 0)) quad(crown, [x - r, y + r, z - r], [x - r, y - r, z - r], [x - r, y - r, z + r], [x - r, y + r, z + r], [-1, 0, 0], shade);
    if (open(0, 1, 0)) quad(crown, [x + r, y + r, z - r], [x - r, y + r, z - r], [x - r, y + r, z + r], [x + r, y + r, z + r], [0, 1, 0], shade);
    if (open(0, -1, 0)) quad(crown, [x - r, y - r, z - r], [x + r, y - r, z - r], [x + r, y - r, z + r], [x - r, y - r, z + r], [0, -1, 0], shade);
  });
  mesh(crown, mat(pixels(['#3f7f2d', '#4a8f35', '#357026', '#57a03f']))).castShadow = true;

  // ---- tufts and flowers, on the hills only: the meadow stays clear for building
  const plants = [[], [], []];
  for (let j = 2; j < NY - 2; j++) for (let i = 2; i < NX - 2; i++) {
    const r = hash(i * 5.3 + 1, j * 3.1 + 8), x = cx(i), y = cy(j);
    if (r > 0.075 || onFlat(x, y, 10)) continue;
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
  plants.forEach((list, kind) => {
    const m = new THREE.InstancedMesh(cross, new THREE.MeshLambertMaterial({ map: plant(kind), alphaTest: 0.5, side: THREE.DoubleSide }), list.length), M = new THREE.Matrix4();
    list.forEach(([x, y, z, s], k) => m.setMatrixAt(k, M.makeScale(s, s, s).setPosition(x, y, z)));
    root.add(m);
  });

  // ---- sky: a dome shading from the horizon up, a square sun, slabs of cloud
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec3 d; void main(){ float t = clamp(d.z * 1.7, 0.0, 1.0); gl_FragColor = vec4(mix(vec3(0.76, 0.87, 0.97), vec3(0.36, 0.60, 0.93), pow(t, 0.7)), 1.0); }',
  }));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  const sun = new THREE.Mesh(new THREE.PlaneGeometry(230, 230), new THREE.MeshBasicMaterial({ color: 0xfff6cf, fog: false }));
  sun.position.set(-1050, -1820, 1900);
  sun.lookAt(0, 0, 0);
  // The clouds are one flat layer of square cells: only the outer faces are drawn, so nothing shows
  // through twice. The pattern repeats every LOOP mm, and drifting by exactly that much is invisible.
  const C = 60, LOOP = 30 * C, CZ = 640, CH = 20, S = 48, puff = { p: [], c: [], i: [] };
  const cloudy = (i, j) => { const u = ((i % 30) + 30) % 30, n = (a) => noise(a / 3.1 + 60, j / 2.3 + 80), v = u > 24 ? n(u) + (n(u - 30) - n(u)) * ((u - 24) / 6) : n(u); return v > 0.63; };
  const face = (a, b, c, d, shade) => { const k = puff.p.length / 3; puff.p.push(...a, ...b, ...c, ...d); for (let q = 0; q < 4; q++) puff.c.push(shade); puff.i.push(k, k + 1, k + 2, k, k + 2, k + 3); };
  for (let j = -S; j < S; j++) for (let i = -S - 30; i < S; i++) {
    if (!cloudy(i, j)) continue;
    const x = i * C, y = j * C, X = x + C, Y = y + C, lo = CZ, hi = CZ + CH;
    face([x, y, lo], [x, Y, lo], [X, Y, lo], [X, y, lo], 0.95);
    if (!cloudy(i, j - 1)) face([x, y, lo], [X, y, lo], [X, y, hi], [x, y, hi], 0.88);
    if (!cloudy(i, j + 1)) face([X, Y, lo], [x, Y, lo], [x, Y, hi], [X, Y, hi], 1);
    if (!cloudy(i - 1, j)) face([x, Y, lo], [x, y, lo], [x, y, hi], [x, Y, hi], 0.92);
    if (!cloudy(i + 1, j)) face([X, y, lo], [X, Y, lo], [X, Y, hi], [X, y, hi], 0.92);
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(puff.p, 3));
  cg.setAttribute('shade', new THREE.Float32BufferAttribute(puff.c, 1));
  cg.setIndex(puff.i);
  const clouds = new THREE.Mesh(cg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: 'attribute float shade; varying float s; varying float far; void main(){ s = shade; vec4 w = modelMatrix * vec4(position, 1.0); far = distance(w.xy, cameraPosition.xy); gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: 'varying float s; varying float far; void main(){ gl_FragColor = vec4(vec3(s, s * 0.995 + 0.005, 1.0), 0.9 * (1.0 - smoothstep(1100.0, 2500.0, far))); }',
  }));
  clouds.frustumCulled = false;
  root.add(dome, sun, clouds);
  root.traverse((m) => { m.raycast = () => {}; });
  return { root, tick(now, eye) { dome.position.copy(eye); sun.position.set(eye.x - 1050, eye.y - 1820, eye.z + 1900); clouds.position.x = ((now / 1000) * 7) % LOOP; } };
}
