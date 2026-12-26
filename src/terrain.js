// The shape of the land: a wide flat meadow with blocky hills around it. Pure numbers, shared by
// what is drawn (scenery.js), by the player and by the physics.
import { FLOOR, P } from './model.js';

export const T = 16; // side of a terrain block (mm): two holes
export const X0 = -1284, Y0 = -1444, // so that a building block covers exactly a quarter of a grass block
  NX = 160, NY = 160;
const FLAT = { x0: FLOOR.x0 - P, x1: FLOOR.x1 + P, y0: FLOOR.y0 - P, y1: FLOOR.y1 + P };

export const hash = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
export function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = (t) => t * t * (3 - 2 * t);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * s(u) + (c - a) * s(v) + (a - b - c + d) * s(u) * s(v);
}
export const cx = (i) => X0 + (i + 0.5) * T, cy = (j) => Y0 + (j + 0.5) * T;
export const onFlat = (x, y, m = 0) => x > FLAT.x0 - m && x < FLAT.x1 + m && y > FLAT.y0 - m && y < FLAT.y1 + m;
// A lake beyond the far side of the meadow, one block deep: below 1 is water.
export const lake = (x, y) => Math.hypot((x + 190) / 300, (y - 505) / 150) + (noise(x / 80 + 3, y / 80 + 11) - 0.5) * 0.34;
export const WATER = FLOOR.z - 3.2; // the surface
// Height of a column in blocks above the meadow: hills further away.
function steps(i, j) {
  if (i < 0 || j < 0 || i >= NX || j >= NY) return 0;
  const x = cx(i), y = cy(j);
  const out = Math.hypot(Math.max(FLAT.x0 - x, x - FLAT.x1, 0), Math.max(FLAT.y0 - y, y - FLAT.y1, 0));
  const k = Math.min(1, Math.max(0, (out - 40) / 300)), hill = Math.floor(k * (noise(x / 210 + 40, y / 210 + 7) * 13 + noise(x / 70, y / 70) * 3)), l = lake(x, y);
  return l < 1 ? -1 : l < 1.14 ? 0 : Math.min(hill, Math.floor((l - 1.14) * 9)); // a beach, then the hills rise again
}
export const H = new Int16Array(NX * NY);
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) H[j * NX + i] = steps(i, j);
export function groundAt(x, y) {
  const i = Math.floor((x - X0) / T), j = Math.floor((y - Y0) / T);
  return FLOOR.z + (i < 0 || j < 0 || i >= NX || j >= NY ? 0 : H[j * NX + i] * T);
}
export const WORLD_EDGE = { x0: X0 + 60, x1: X0 + NX * T - 60, y0: Y0 + 60, y1: Y0 + NY * T - 60 };

// The hills nearest to the meadow as few boxes as possible, [centre, half size] in mm: what a ball
// or a crate finds when it leaves the grass.
let boxes = null;
export function hillBoxes() {
  if (boxes) return boxes;
  boxes = [];
  const near = 240, i0 = Math.floor((FLAT.x0 - near - X0) / T), i1 = Math.ceil((FLAT.x1 + near - X0) / T), j0 = Math.floor((FLAT.y0 - near - Y0) / T), j1 = Math.ceil((FLAT.y1 + near - Y0) / T);
  const seen = new Set(), h = (i, j) => (seen.has(j * NX + i) ? 0 : H[j * NX + i]);
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    const t = h(i, j);
    if (t <= 0) continue;
    let a = 1, b = 1;
    while (i + a < i1 && h(i + a, j) === t) a++;
    grow: while (j + b < j1) { for (let k = 0; k < a; k++) if (h(i + k, j + b) !== t) break grow; b++; }
    for (let q = 0; q < b; q++) for (let k = 0; k < a; k++) seen.add((j + q) * NX + i + k);
    boxes.push([[X0 + (i + a / 2) * T, Y0 + (j + b / 2) * T, FLOOR.z + (t * T) / 2], [(a * T) / 2, (b * T) / 2, (t * T) / 2]]);
  }
  return boxes;
}
