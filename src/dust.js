// Small things that fly about: crumbs, grass and dust under feet and wheels, sparks, the trail of a
// fast ball, and specks of pollen hanging in the sunlight.
import { THREE } from './scene.js';
import { P, FLOOR } from './model.js';
import { groundAt } from './terrain.js';

const MAX = 320, SPARKS = 140, MOTES = 44, r = () => Math.random() - 0.5;
export const GRASS = ['#6b9f3d', '#7fb44b', '#8d6a49'], EARTH = ['#c9b48c', '#b9a27a', '#a8b57c'];

export function createDust({ S, view }) {
  const root = new THREE.Group(), box = new THREE.BoxGeometry(1, 1, 1), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), Z = new THREE.Vector3(), E = new THREE.Euler();
  const make = (mat, n) => { const m = new THREE.InstancedMesh(box, mat, n); m.count = 0; m.frustumCulled = false; m.raycast = () => {}; m.setColorAt(0, new THREE.Color(1, 1, 1)); root.add(m); return m; };
  const crumbs = make(new THREE.MeshLambertMaterial(), MAX), glow = make(new THREE.MeshBasicMaterial(), SPARKS), motes = make(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false }), MOTES);
  const bits = [], sparks = [], specks = [], last = new Map();
  const add = (list, max, b) => { if (list.length >= max) list.shift(); b.t = b.life; b.spin = [r() * 9, r() * 9]; list.push(b); };
  const pick = (c) => new THREE.Color(Array.isArray(c) ? c[Math.floor(Math.random() * c.length)] : c);
  const api = {
    root,
    // a piece breaking up, confetti
    burst(p, color, n = 16) {
      for (let i = 0; i < n; i++) add(bits, MAX, { p: new THREE.Vector3(p.x + r() * 6, p.y + r() * 6, p.z + r() * 6), v: new THREE.Vector3(r() * 80, r() * 80, 25 + Math.random() * 55), g: 260, size: 0.9 + Math.random(), life: 0.7 + Math.random() * 0.6, c: pick(color) });
    },
    // dust kicked up from the ground: spread sideways, rising slowly
    puff(p, { n = 6, color = EARTH, out = 26, up = 16, size = 1.3, dir = null, spread = 4 } = {}) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, k = out * (0.5 + Math.random() * 0.7);
        add(bits, MAX, { p: new THREE.Vector3(p.x + r() * spread, p.y + r() * spread, p.z + 0.6), v: new THREE.Vector3(Math.cos(a) * k + (dir ? dir.x : 0), Math.sin(a) * k + (dir ? dir.y : 0), up * (0.4 + Math.random())), g: 46, drag: 3.2, size: size * (0.6 + Math.random() * 0.8), life: 0.45 + Math.random() * 0.45, c: pick(color) });
      }
    },
    // hot = orange, otherwise blue
    spark(p, n = 10, hot = true) {
      for (let i = 0; i < n; i++) add(sparks, SPARKS, { p: new THREE.Vector3(p.x, p.y, p.z), v: new THREE.Vector3(r() * 190, r() * 190, 20 + Math.random() * 110), g: 330, size: 0.55 + Math.random() * 0.4, life: 0.25 + Math.random() * 0.4, c: hot ? new THREE.Color(7, 3.2, 0.7) : new THREE.Color(0.9, 3.4, 6.5) });
    },
    // the box of a piece that has just landed on something: a ring of dust along its foot
    settle(b, color) {
      const low = b.min[2] < FLOOR.z + 1, w = b.max[0] - b.min[0], d = b.max[1] - b.min[1], n = Math.min(22, 8 + Math.round((w + d) / 12));
      for (let i = 0; i < n; i++) {
        const t = Math.random() * 2 * (w + d), x = t < w ? t : t < w + d ? w : t < 2 * w + d ? 2 * w + d - t : 0, y = t < w ? 0 : t < w + d ? t - w : t < 2 * w + d ? d : 2 * (w + d) - t;
        const out = new THREE.Vector3(x - w / 2, y - d / 2, 0).normalize().multiplyScalar(20 + Math.random() * 16);
        api.puff({ x: b.min[0] + x, y: b.min[1] + y, z: b.min[2] }, { n: 1, dir: out, out: 6, up: 9, size: 1.05, spread: 1, color: low ? [...GRASS, ...EARTH] : color || EARTH });
      }
    },
    tick(dt, eye, now) {
      if (S.sim && S.mode === 'run' && !S.paused && S.world?.state === 'play') follow(dt * (S.speed || 1)); else last.clear();
      for (const [list, mesh, hot] of [[bits, crumbs, false], [sparks, glow, true]]) {
        for (let i = list.length - 1; i >= 0; i--) {
          const b = list[i];
          if ((b.life -= dt) <= 0) { list.splice(i, 1); continue; }
          b.v.z -= b.g * dt;
          if (b.drag) { const k = Math.exp(-b.drag * dt); b.v.x *= k; b.v.y *= k; }
          b.p.addScaledVector(b.v, dt);
          const low = groundAt(b.p.x, b.p.y) + b.size / 2;
          if (b.p.z < low && b.p.z > low - 6) { b.p.z = low; b.v.z = Math.abs(b.v.z) * 0.32; b.v.x *= 0.55; b.v.y *= 0.55; }
        }
        list.forEach((b, i) => {
          const s = b.size * Math.min(1, (b.life / b.t) * 2.4);
          if (hot) mesh.setMatrixAt(i, M.compose(b.p, Q.setFromUnitVectors(Z.set(0, 0, 1), V.copy(b.v).normalize()), V.set(s * 0.5, s * 0.5, s * 0.5 + b.v.length() * 0.016)));
          else mesh.setMatrixAt(i, M.compose(b.p, Q.setFromEuler(E.set(b.spin[0] * b.life, b.spin[1] * b.life, 0)), V.set(s, s, s)));
          mesh.setColorAt(i, b.c);
        });
        mesh.count = list.length; mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
      }
      // pollen: always the same few specks around you, wrapped so that they never run out
      const W = 220, t = now / 1000, c = new THREE.Color(1.5, 1.35, 0.8);
      if (!specks.length) for (let i = 0; i < MOTES; i++) { specks.push([Math.random() * W, Math.random() * W, Math.random() * 34, Math.random() * 6]); motes.setColorAt(i, c); }
      specks.forEach(([x, y, z, a], i) => {
        const wrap = (v, o) => o + ((((v - o + W / 2) % W) + W) % W) - W / 2, s = 0.26 * (0.5 + 0.5 * Math.sin(t * 1.3 + a * 5));
        motes.setMatrixAt(i, M.makeScale(s, s, s).setPosition(wrap(x + t * 5 + Math.sin(t * 0.7 + a) * 6, eye.x), wrap(y + Math.cos(t * 0.5 + a) * 8, eye.y), groundAt(eye.x, eye.y) + 4 + z + Math.sin(t * 0.4 + a) * 5));
      });
      motes.count = MOTES; motes.instanceMatrix.needsUpdate = true;
    },
  };

  // During a test: what rolls on the grass, what hits hard, what flies.
  function follow(dt) {
    if (dt <= 0) return;
    for (const p of S.doc.parts) {
      if ((!p.wheel || p.gear) && !p.toy) continue;
      const g = view.objects.get(p.id)?.group;
      if (!g) continue;
      const at = new THREE.Vector3(...p.s.map((v) => ((v - 1) * P) / 2)).applyQuaternion(g.quaternion).add(g.position), a = last.get(p.id);
      const v = a ? at.clone().sub(a.at).divideScalar(dt) : new THREE.Vector3(), speed = Math.hypot(v.x, v.y), size = Math.max(...p.s) * P / 2, low = at.z - size - groundAt(at.x, at.y) < 1.6;
      last.set(p.id, { at, v, rest: Math.max(0, (a?.rest || 0) - dt) });
      if (!a) continue;
      const foot = { x: at.x, y: at.y, z: groundAt(at.x, at.y) };
      if (p.wheel) {
        if (low && speed > 45 && Math.random() < dt * Math.min(46, speed * 0.17)) api.puff({ x: foot.x - (v.x / speed) * size * 0.4, y: foot.y - (v.y / speed) * size * 0.4, z: foot.z }, { n: 1, dir: { x: -v.x * 0.12, y: -v.y * 0.12 }, out: 9, up: 26, size: 1.9, color: [...EARTH, ...GRASS] });
        continue;
      }
      const jolt = Math.hypot(v.x - a.v.x, v.y - a.v.y, v.z - a.v.z);
      if (jolt > 230 && !last.get(p.id).rest) {
        last.get(p.id).rest = 0.12;
        const k = Math.min(1, jolt / 900);
        if (low) api.puff(foot, { n: 4 + Math.round(k * 10), out: 26 + k * 40, up: 14 + k * 20, spread: size * 1.6, color: [...EARTH, ...GRASS] });
        if (p.toy === 'heavy') api.spark(at, 5 + Math.round(k * 12)); else if (!low) api.burst(at, p.color, 2 + Math.round(k * 5));
      }
      if (p.toy === 'ball' && v.length() > 420 && Math.random() < dt * 45) add(bits, MAX, { p: at.clone(), v: v.clone().multiplyScalar(0.08), g: 0, drag: 2, size: 2.4, life: 0.4, c: new THREE.Color('#ffffff') });
    }
  }
  return api;
}
