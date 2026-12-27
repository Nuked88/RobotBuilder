// Small pictures of whole machines and scenes, for the cards you choose them from.
import { THREE } from './scene.js';
import { docBounds, partPose } from './model.js';
import { mirror } from './look.js';
import { drawRods } from './rods.js';

const cache = new Map();
// One small studio for all of them: opening a drawing context each time is slow, and browsers allow only a few.
let studio = null;
function open(w, h) {
  if (studio && !studio.r.getContext().isContextLost()) { studio.r.setSize(w, h); return studio; }
  const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  r.setSize(w, h);
  const sc = new THREE.Scene(), sun = new THREE.DirectionalLight(0xffffff, 1.9), sky = new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.4);
  sun.position.set(-2, -3, 4); sky.position.set(0, 0, 1);
  sc.add(sun, sky); sc.environment = mirror(r); sc.environmentIntensity = 0.4;
  return (studio = { r, sc });
}
// sets: [{key, parts, zone, pulleys, winches, ropes, doc}], ropes being points in mm; `doc` for its springs and pistons. Returns a map key -> picture. Each is drawn once and remembered.
export function pictures(view, sets, w = 240, h = 160) {
  const todo = sets.filter((s) => !cache.has(s.key));
  if (todo.length) {
    const { r, sc } = open(w, h), cam = new THREE.OrthographicCamera(-w / h, w / h, 1, -1, -50, 50);
    cam.up.set(0, 0, 1); cam.position.set(-0.8, -1, 0.75); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
    for (let { key, parts, zone, pulleys = [], winches = [], ropes = [], doc } of todo) {
      const g = new THREE.Group();
      for (const p of parts) {
        const m = view.partMesh(p);
        view.placePart(m.g, p); g.add(m.g);
        if (m.horn) { const q = partPose(p); m.horn.position.set(...q.pos); m.horn.quaternion.set(q.quat[1], q.quat[2], q.quat[3], q.quat[0]); g.add(m.horn); }
      }
      for (const [list, kind] of [[pulleys, 'pulley'], [winches, 'winch']]) for (const it of list) { const m = view.wheelMesh({ id: -1, r: it.r }, kind); view.placeWheel(m, it); g.add(m); }
      for (const pts of ropes) g.add(view.ropeMesh(pts, 1.1, new THREE.MeshStandardMaterial({ color: '#e0531f', roughness: 0.7 })));
      if (doc) drawRods(doc, g);
      const all = docBounds({ parts, pulleys, winches });
      // a line to reach is as wide as you like: here only the bit above the thing to lift
      if (zone?.line) zone = { min: [all.min[0] - 14, all.min[1] - 14, zone.min[2]], max: [all.max[0] + 14, all.max[1] + 14, zone.max[2]] };
      if (zone?.min) {
        const s = zone.max.map((v, k) => v - zone.min[k]), b = new THREE.Mesh(new THREE.BoxGeometry(...s), new THREE.MeshBasicMaterial({ color: 0x35d06f, transparent: true, opacity: 0.45, depthWrite: false }));
        b.position.set(...zone.min.map((v, k) => v + s[k] / 2)); g.add(b);
      }
      // as large as fits: measured on the corners of the box as the camera sees them
      const b = all, z = zone?.min ? zone : b, lo = b.min.map((v, k) => Math.min(v, z.min[k])), hi = b.max.map((v, k) => Math.max(v, z.max[k]));
      const pts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]).applyMatrix4(new THREE.Matrix4().extractRotation(cam.matrixWorldInverse)));
      const X = pts.map((v) => v.x), Y = pts.map((v) => v.y), mx = (Math.min(...X) + Math.max(...X)) / 2, my = (Math.min(...Y) + Math.max(...Y)) / 2;
      const k = 0.92 / Math.max((Math.max(...X) - Math.min(...X)) / 2 / (w / h), (Math.max(...Y) - Math.min(...Y)) / 2);
      const mid = new THREE.Vector3(mx, my, 0).applyMatrix4(new THREE.Matrix4().extractRotation(cam.matrixWorld));
      const root = new THREE.Group();
      g.position.copy(mid).negate(); root.add(g); root.scale.setScalar(k);
      sc.add(root); r.render(sc, cam); sc.remove(root);
      cache.set(key, r.domElement.toDataURL());
    }
  }
  return cache;
}
