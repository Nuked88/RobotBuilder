// What the world shows while you handle a piece: the ring it is turning around, the footprint of
// a piece held in the air, and the bead of glue where it is about to stick.
import { THREE } from './scene.js';
import { FLOOR } from './model.js';

const COLOR = [0x4ad2ff, 0x4ad2ff, 0xffd24a]; // over: blue, round on the spot: yellow

export function createCues() {
  const root = new THREE.Group();
  const flat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false });
  const quiet = (m) => { m.raycast = () => {}; return m; };

  // one ring per axis, open at the back, with an arrow at each end
  const torus = new THREE.TorusGeometry(1, 0.022, 8, 72, Math.PI * 1.6), cone = new THREE.ConeGeometry(0.075, 0.2, 14);
  const rings = [0, 1, 2].map((k) => {
    const g = new THREE.Group(), mat = flat(COLOR[k], 0);
    const t = quiet(new THREE.Mesh(torus, mat)); t.renderOrder = 18; g.add(t);
    for (const [a, turn] of [[0, Math.PI], [Math.PI * 1.6, 0]]) {
      const c = quiet(new THREE.Mesh(cone, mat));
      c.position.set(Math.cos(a), Math.sin(a), 0); c.rotation.z = a + turn; c.renderOrder = 18;
      g.add(c);
    }
    const spin = new THREE.Group(); // the opening faces away from you
    spin.add(g); root.add(spin); spin.visible = false;
    if (k === 0) spin.rotation.set(Math.PI / 2, Math.PI / 2, 0, 'YXZ');
    if (k === 1) spin.rotation.set(Math.PI / 2, 0, 0);
    return { spin, g, mat, a: 0, hold: false };
  });
  function show(k, at, r, hold) {
    const q = rings[k];
    q.spin.position.set(...at); q.spin.scale.setScalar(r); q.spin.visible = true; q.a = 1; q.hold = hold;
  }

  // footprint on the grass and a line down to it
  const pad = quiet(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x35c46a, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide })));
  const rim = new THREE.LineSegments(new THREE.EdgesGeometry(pad.geometry), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
  const drop = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
  quiet(rim); quiet(drop);
  root.add(pad, rim, drop);

  const bead = quiet(new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0x74f27b, transparent: true, opacity: 0.8, depthWrite: false })));
  root.add(bead);

  const api = {
    root,
    // a ring that flashes and fades
    flash: (k, at, r) => show(k, at, r, false),
    // the two rings you can turn around, for as long as you hold the key
    hold(at, r, k) { rings.forEach((q) => { q.hold = false; }); if (at) { show(2, at, r, true); show(k, at, r * 1.08, true); } },
    shadow(b) {
      const on = !!b && b.min[2] > FLOOR.z + 1;
      pad.visible = rim.visible = drop.visible = on;
      if (!on) return;
      const x = (b.min[0] + b.max[0]) / 2, y = (b.min[1] + b.max[1]) / 2;
      for (const m of [pad, rim]) { m.position.set(x, y, FLOOR.z + 0.35); m.scale.set(b.max[0] - b.min[0], b.max[1] - b.min[1], 1); }
      drop.position.set(x, y, FLOOR.z + 0.35); drop.scale.set(1, 1, b.min[2] - FLOOR.z);
    },
    stick(link) {
      bead.visible = !!link?.p;
      if (bead.visible) { bead.position.set(...link.p); bead.userData.k = link.k; }
    },
    clear() { api.shadow(null); api.stick(null); api.hold(null); },
    tick(dt, now, cam) {
      for (const [k, q] of rings.entries()) {
        if (!q.hold) q.a = Math.max(0, q.a - dt * 2.4);
        q.spin.visible = q.a > 0;
        if (!q.a) continue;
        q.mat.opacity = Math.min(1, q.a * 1.6) * 0.95;
        // turn the ring so that its opening is on the far side
        const d = q.spin.worldToLocal(cam.clone());
        q.g.rotation.z = Math.atan2(d.y, d.x) - Math.PI * 0.8;
        q.spin.userData.k = k;
      }
      if (bead.visible) { const s = 5.2 + Math.sin(now * 0.009) * 0.7; bead.scale.setScalar(s); bead.scale.setComponent(bead.userData.k, 1.9); }
    },
  };
  api.clear();
  return api;
}
