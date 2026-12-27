// What pushes and pulls between two points: a spring over its damper, and a telescopic piston.
import * as THREE from 'three';
import { once, rod } from './shapes.js';
import { RODS, isRod, anchorPos, footOf, localToWorld } from './model.js';

const UP = new THREE.Vector3(0, 1, 0), TURN = 2.5; // mm between two turns of a spring at rest
const std = (color, roughness, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
// n turns, as long as the spring is at rest, its axis along y from 0.
const helix = (n) => once(`helix ${n}`, () => {
  const pts = [], R = 2.75;
  for (let i = 0; i <= n * 14; i++) { const a = (i / 14) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * R, (i / 14) * TURN, Math.sin(a) * R)); }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 14, 0.5, 6);
});

export class Rod {
  constructor(parent, kind, ghost = null) {
    this.kind = kind;
    const g = (this.group = new THREE.Group()), steel = ghost || std('#c3cad3', 0.2, 0.95), dark = ghost || std('#3d434c', 0.45, 0.3);
    this.main = ghost || std(RODS[kind].color, 0.32, kind === 'spring' ? 0.25 : 0.05);
    const cyl = (m, n = 20) => { const q = new THREE.Mesh(rod(1, 1, 1, n), m); g.add(q); return q; };
    this.stages = kind === 'piston' ? [[cyl(this.main, 28), 3], [cyl(steel), 2.15], [cyl(steel), 1.4]] : [[cyl(dark), 1.6], [cyl(steel), 0.85]];
    if (kind === 'piston') this.collar = cyl(dark, 28);
    else { this.coil = new THREE.Mesh(helix(8), this.main); this.cups = [cyl(dark), cyl(dark)]; g.add(this.coil); }
    this.eyes = [0, 1].map(() => { const e = new THREE.Mesh(once('rod eye', () => new THREE.SphereGeometry(1, 18, 12)), steel); e.scale.setScalar(2.1); g.add(e); return e; });
    this.feet = [0, 1].map(() => cyl(dark));
    g.traverse((m) => { if (m.isMesh) { m.castShadow = !ghost; m.receiveShadow = !ghost; m.raycast = () => {}; } });
    parent.add(g);
  }
  set visible(on) { this.group.visible = on; }
  get visible() { return this.group.visible; }
  glow(on) { this.main.emissive.set(on ? 0x4a4a4a : 0x000000); }
  // From a to b (mm); L0 is how far apart they were when it was built, feet where each end is bolted on.
  lay(a, b, L0, feet = []) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), L = d.length() || 0.01;
    d.divideScalar(L);
    const put = (m, r, from, to) => { m.scale.set(r, Math.max(0.01, to - from), r); m.position.copy(A).addScaledVector(d, (from + to) / 2); m.quaternion.setFromUnitVectors(UP, d); };
    if (this.kind === 'piston') {
      const s = L0 * 0.58, out = Math.max(0, L - L0 * 0.6);
      put(this.stages[0][0], 3, 0.6, L0 * 0.6); put(this.collar, 3.35, L0 * 0.6 - 2.2, L0 * 0.6);
      put(this.stages[1][0], 2.15, out / 2, Math.min(L - 1, out / 2 + s)); put(this.stages[2][0], 1.4, L - s, L);
    } else {
      put(this.stages[0][0], 1.6, 0, Math.min(L0 * 0.55, L)); put(this.stages[1][0], 0.85, Math.max(0, Math.min(L0 * 0.5, L - L0 * 0.55)), L);
      const n = Math.max(3, Math.round((L0 - 5) / TURN)), room = Math.max(1, L - 5);
      if (this.turns !== n) { this.turns = n; this.coil.geometry = helix(n); }
      this.coil.scale.set(1, room / (n * TURN), 1); this.coil.position.copy(A).addScaledVector(d, 2.5); this.coil.quaternion.setFromUnitVectors(UP, d);
      put(this.cups[0], 3.4, 1.6, 2.6); put(this.cups[1], 3.4, L - 2.6, L - 1.6);
    }
    this.eyes[0].position.copy(A); this.eyes[1].position.copy(A).addScaledVector(d, L);
    this.feet.forEach((m, i) => {
      m.visible = !!feet[i];
      if (!feet[i]) return;
      const f = new THREE.Vector3(...feet[i]), e = this.eyes[i].position, v = e.clone().sub(f), l = v.length() || 0.01;
      m.scale.set(1.5, l, 1.5); m.position.copy(f).addScaledVector(v, 0.5); m.quaternion.setFromUnitVectors(UP, v.divideScalar(l));
    });
  }
  remove() { this.group.removeFromParent(); }
}
// One end to the other as designed: {kind, pts, feet} in mm.
export function rodAt(doc, { kind, anchors }) {
  const at = (p) => [p.x, p.y, p.z], ends = anchors.map((a) => anchorPos(doc, a));
  if (!ends.every(Boolean)) return null;
  return { kind, pts: ends.map(at), feet: anchors.map((a) => { const f = footOf(doc, a); return f?.part ? at(localToWorld(doc.parts.find((p) => p.id === f.part), f.at)) : f?.at; }) };
}
// The springs and pistons of a design, drawn as they stand in it.
export const drawRods = (doc, parent) => { for (const s of doc.strings.filter(isRod)) { const r = rodAt(doc, s); if (r) new Rod(parent, r.kind).lay(...r.pts, Math.hypot(...r.pts[0].map((v, k) => v - r.pts[1][k])), r.feet); } };
