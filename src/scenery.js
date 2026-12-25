// The landscape around the workshop in world mode: a sky, blocky hills, trees, drifting clouds.
// It is only scenery to walk on: machines are built on the baseplate and the wall.
import * as THREE from 'three';
import { FLOOR, BOARD, P } from './model.js';

const T = 16; // side of a terrain block (mm): two holes
const X0 = -1048, Y0 = -1288, // so that columns line up with the edges of the baseplate
  NX = 130, NY = 130;
export const PLATE = { x0: FLOOR.x0 - P, x1: FLOOR.x1 + P, y0: FLOOR.y0 - P, y1: 4 };

const hash = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = (t) => t * t * (3 - 2 * t);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * s(u) + (c - a) * s(v) + (a - b - c + d) * s(u) * s(v);
}
const cx = (i) => X0 + (i + 0.5) * T, cy = (j) => Y0 + (j + 0.5) * T;
const onPlate = (x, y, m = 0) => x > PLATE.x0 - m && x < PLATE.x1 + m && y > PLATE.y0 - m && y < PLATE.y1 + m;
// Height of a column in blocks above the baseplate: flat near it, hills further away.
function steps(i, j) {
  if (i < 0 || j < 0 || i >= NX || j >= NY) return 0;
  const x = cx(i), y = cy(j);
  const out = Math.hypot(Math.max(PLATE.x0 - x, x - PLATE.x1, 0), Math.max(PLATE.y0 - y, y - PLATE.y1, 0));
  const k = Math.min(1, Math.max(0, (out - 70) / 330));
  return Math.floor(k * (noise(x / 210 + 40, y / 210 + 7) * 13 + noise(x / 70, y / 70) * 3));
}
const H = new Int16Array(NX * NY);
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) H[j * NX + i] = steps(i, j);
export function groundAt(x, y) {
  if (onPlate(x, y)) return FLOOR.z;
  const i = Math.floor((x - X0) / T), j = Math.floor((y - Y0) / T);
  return FLOOR.z + (i < 0 || j < 0 || i >= NX || j >= NY ? 0 : H[j * NX + i] * T);
}
export const WORLD_EDGE = { x0: X0 + 60, x1: X0 + NX * T - 60, y0: Y0 + 60, y1: Y0 + NY * T - 60 };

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
    for (let q = 0; q < 4; q++) { o.n.push(...n); o.c.push(shade, shade, shade); }
    o.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    o.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  const at = (i, j) => (i < 0 || j < 0 || i >= NX || j >= NY ? -3 : H[j * NX + i]);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const h = at(i, j), x = X0 + i * T, y = Y0 + j * T, z = FLOOR.z + h * T;
    if (x >= PLATE.x0 && x + T <= PLATE.x1 && y >= PLATE.y0 && y + T <= PLATE.y1) continue; // the baseplate is here
    // a column that runs partly under the plate sits a hair lower, so the two never flicker
    const zz = x < PLATE.x1 && x + T > PLATE.x0 && y < PLATE.y1 && y + T > PLATE.y0 ? z - 0.3 : z;
    quad(top, [x, y, zz], [x + T, y, zz], [x + T, y + T, zz], [x, y + T, zz], [0, 0, 1], 0.93 + 0.1 * hash(i, j));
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
  };
  mesh(top, mat(pixels(grass)));
  mesh(side, mat(pixels(dirt, (x, y) => (y < 3 + Math.floor(hash(x, 5) * 3) ? grass : null))));
  mesh(low, mat(pixels(dirt)));

  // ---- trees
  const logs = [], leaves = [];
  for (let j = 4; j < NY - 4; j += 5) for (let i = 4; i < NX - 4; i += 5) {
    if (hash(i * 1.7, j * 2.3) < 0.8) continue;
    const x = cx(i), y = cy(j);
    if (onPlate(x, y, 90)) continue;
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
  cubes(leaves, pixels(['#3f7f2d', '#4a8f35', '#357026', '#57a03f']), true);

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
  const cl = [];
  for (let a = 0; a < 46; a++) {
    const x = (hash(a, 1) - 0.5) * 3600, y = (hash(a, 2) - 0.5) * 3600;
    for (let b = 0; b < 4; b++) cl.push([x + (hash(a, b + 5) - 0.5) * 190, y + (hash(a, b + 9) - 0.5) * 120, 640, 90 + 130 * hash(b, a), 60 + 90 * hash(a, b)]);
  }
  const clouds = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 22), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.82, fog: false }), cl.length);
  const M = new THREE.Matrix4();
  cl.forEach(([x, y, z, w, d], k) => clouds.setMatrixAt(k, M.makeScale(w, d, 1).setPosition(x, y, z)));
  clouds.frustumCulled = false;
  root.add(dome, sun, clouds);
  root.traverse((m) => { m.raycast = () => {}; });
  return { root, tick(now, eye) { dome.position.copy(eye); sun.position.set(eye.x - 1050, eye.y - 1820, eye.z + 1900); clouds.position.x = ((now / 1000) * 7) % 400 - 200; } };
}

// Solid things of the landscape near a point, as boxes.
export const WALL = { min: [BOARD.x0 - P, -4, FLOOR.z - P], max: [BOARD.x1 + P, 4, BOARD.z1 + P] };
