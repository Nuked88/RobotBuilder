// On board: you sit on your machine while it runs, see it from behind and drive its wheels.
import { THREE } from './scene.js';
import { isBlock, isSpin, isServo, docBounds, partPose, shaftMembers, qMul, qInv, qRot } from './model.js';
import { steering, mix } from './ride.js';
import { groundAt } from './terrain.js';
import { softBox } from './shapes.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const near = (a) => Math.atan2(Math.sin(a), Math.cos(a)); // an angle, the short way round
const quat = (g) => [g.quaternion.w, g.quaternion.x, g.quaternion.y, g.quaternion.z];

// A little blocky driver, sitting, looking along +y.
function makeDriver() {
  const g = new THREE.Group(), box = (s, at, color) => { const m = new THREE.Mesh(softBox(...s, Math.min(0.5, Math.min(...s) * 0.2)), new THREE.MeshStandardMaterial({ color, roughness: 0.6 })); m.position.set(...at); m.castShadow = true; m.raycast = () => {}; g.add(m); return m; };
  box([7, 4.4, 8.5], [0, 0, 5.6], '#1f9d8b');
  box([3.1, 9, 3.1], [-1.9, 4.6, 1.7], '#39477a'); box([3.1, 9, 3.1], [1.9, 4.6, 1.7], '#39477a');
  box([2.4, 7, 2.4], [-4.7, 3, 7.6], '#e3ad7e'); box([2.4, 7, 2.4], [4.7, 3, 7.6], '#e3ad7e');
  const head = new THREE.Group(); head.position.set(0, 0.2, 13.3); g.add(head);
  const h = (s, at, color) => head.add(box(s, at, color));
  h([7, 7, 7], [0, 0, 0], '#e3ad7e'); h([7.5, 7.5, 2.6], [0, -0.2, 3], '#d8342c'); h([7.5, 3, 0.9], [0, 4.4, 1.9], '#d8342c'); // a cap
  h([1.3, 0.5, 1.5], [-1.7, 3.5, 0.2], '#20242b'); h([1.3, 0.5, 1.5], [1.7, 3.5, 0.2], '#20242b');
  g.userData.head = head;
  return g;
}

export function createRide({ S, view, moveSet }) {
  const doll = makeDriver();
  let on = null, zoom = 1;
  const ride = {
    doll,
    get on() { return !!on; }, get inside() { return !!on?.inside; }, get info() { return on; },
    // Which pieces of the scene can be ridden: 'ground', 'toy', or null if all is well.
    refuse(id) {
      const p = S.doc.parts.find((q) => q.id === id);
      if (!p || p.toy) return 'toy';
      return S.sim.model.body_weldid[S.sim.bodyId[id]] === 0 && !ride.wheelsOf(id).length ? 'ground' : null;
    },
    wheelsOf(id) { const set = new Set(moveSet(id, true).map((o) => o.id)); return S.doc.parts.filter((p) => set.has(p.id) && isSpin(p) && shaftMembers(S.doc, p).length); },
    // The nearest machine with wheels around a point, for whoever is not aiming well.
    nearest(pos, max) {
      let best = null;
      for (const p of S.doc.parts) if (isSpin(p) && shaftMembers(S.doc, p).length) { const d = view.objects.get(p.id).group.position.distanceTo(pos); if (d < max && (!best || d < best.d)) best = { id: p.id, d }; }
      return best?.id;
    },
    start(id, look) {
      const doc = S.doc, weld = (q) => S.sim.model.body_weldid[S.sim.bodyId[q]], motors = ride.wheelsOf(id);
      const set = new Set(moveSet(id, true).filter((o) => doc.parts.includes(o)).map((o) => o.id));
      // you sit on what carries the motors, not on a wheel
      let body = weld(id);
      if (motors.length) { const n = new Map(); for (const m of motors) n.set(weld(m.id), (n.get(weld(m.id)) || 0) + 1); body = [...n].sort((a, b) => b[1] - a[1])[0][0]; }
      if (!body) return false;
      const mine = doc.parts.filter((p) => set.has(p.id) && weld(p.id) === body), b = docBounds({ parts: mine, pulleys: [], winches: [] }), all = docBounds({ parts: doc.parts.filter((p) => set.has(p.id)), pulleys: [], winches: [] });
      const mid = [0, 1].map((k) => (b.min[k] + b.max[k]) / 2);
      // the highest block, the most central one if there are more
      const seat = mine.filter(isBlock).map((p) => { const q = docBounds({ parts: [p], pulleys: [], winches: [] }), c = [(q.min[0] + q.max[0]) / 2, (q.min[1] + q.max[1]) / 2, q.max[2]]; return { p, c, v: c[2] - Math.hypot(c[0] - mid[0], c[1] - mid[1]) * 0.05 }; }).sort((a, c) => c.v - a.v)[0];
      // from the seat you look over whatever is bolted right next to it
      const over = mine.filter((p) => p !== seat?.p).map((p) => docBounds({ parts: [p], pulleys: [], winches: [] })).filter((q) => seat && Math.hypot(Math.max(q.min[0] - seat.c[0], 0, seat.c[0] - q.max[0]), Math.max(q.min[1] - seat.c[1], 0, seat.c[1] - q.max[1])) < 16).map((q) => q.max[2] - seat.c[2]);
      const part = seat?.p || mine.find((p) => !isServo(p)) || mine[0], spot = seat?.c || [...mid, b.max[2]], pose = partPose(part);
      on = {
        id, set, part, eye: clamp(Math.max(0, ...over) + 9, 15, 60), q0: pose.quat, off: qRot(qInv(pose.quat), spot.map((v, k) => v - pose.pos[k])), inside: on?.inside || false,
        size: clamp(Math.hypot(...all.max.map((v, k) => v - all.min[k])) * 1.0 + 38, 85, 330), wheels: new Set(motors.map((m) => m.id)), fwd: look, base: null, st: null, driven: 0, over: 0, idle: 0, speed: 0, at: null,
      };
      ride.feel(0);
      on.base = on.st ? null : { look, inv: qInv(on.turn) }; // no wheels: forward is where you were looking
      return true;
    },
    // Where the seat is now and which way it faces.
    feel(dt) {
      const g = view.objects.get(on.part.id)?.group;
      if (!g) return false;
      const q = quat(g), at = qRot(q, on.off).map((v, k) => v + g.position.getComponent(k));
      on.turn = qMul(q, qInv(on.q0));
      on.up = qRot(on.turn, [0, 0, 1]);
      on.st = steering(S.doc, (id) => S.sim.bodyPose(id), on.fwd, on.set);
      let f = on.st ? on.st.fwd : on.base ? qRot(qMul(on.turn, on.base.inv), on.base.look) : on.fwd;
      const l = Math.hypot(f[0], f[1]);
      if (l > 0.2) { const yaw = Math.atan2(f[0], f[1]); on.spin = on.yaw === undefined ? 0 : near(yaw - on.yaw); on.yaw = yaw; on.fwd = [f[0] / l, f[1] / l, 0]; } else on.spin = 0;
      if (on.at) { const d = Math.hypot(at[0] - on.at[0], at[1] - on.at[1]); if (d < 60) on.driven += d; if (dt) on.speed += (d / dt - on.speed) * (1 - Math.exp(-dt * 6)); }
      on.at = at;
      on.over = on.up[2] < 0.25 ? on.over + dt : 0;
      return true;
    },
    // What each wheel motor should do: [{id, v}] in percent.
    pedals(go, turn, fast) { return on?.st ? mix(on.st, go, turn, fast ? 100 : 60) : []; },
    zoom(d) { zoom = clamp(zoom * (d > 0 ? 1.12 : 0.89), 0.5, 2.6); },
    swap() { on.inside = !on.inside; },
    camera(cam, w) {
      const cp = Math.cos(w.pitch), aim = [Math.sin(w.yaw) * cp, Math.cos(w.yaw) * cp, Math.sin(w.pitch)];
      const eye = on.at.map((v, k) => v + on.up[k] * 15);
      if (on.inside) cam.position.set(...on.at.map((v, k) => v + on.up[k] * on.eye));
      else {
        const c = [eye[0], eye[1], eye[2] + 6], D = on.size * zoom;
        cam.position.set(...c.map((v, k) => v - aim[k] * D));
        cam.position.z = Math.max(cam.position.z, groundAt(cam.position.x, cam.position.y) + 7);
      }
      cam.lookAt(cam.position.x + aim[0], cam.position.y + aim[1], cam.position.z + aim[2]);
      cam.updateMatrixWorld();
      doll.visible = !on.inside;
      doll.position.set(...on.at);
      const m = new THREE.Matrix4(), z = new THREE.Vector3(...on.up), y = new THREE.Vector3(...on.fwd).addScaledVector(z, -z.dot(new THREE.Vector3(...on.fwd))).normalize(), x = new THREE.Vector3().crossVectors(y, z);
      doll.quaternion.setFromRotationMatrix(m.makeBasis(x, y, z));
    },
    stop() { const was = on; on = null; doll.visible = false; return was; },
  };
  doll.visible = false;
  return ride;
}
