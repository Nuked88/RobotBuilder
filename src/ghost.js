// Racing against yourself: the machine of your best run drives again beside you, see-through.
// A run is the way one piece of the chassis moved; the rest of the machine follows it rigidly.
import { THREE } from './scene.js';
import { isSpin, partPose, shaftMembers } from './model.js';

const LS = 'robotbuilder.ghosts', STEP = 0.05, LONGEST = 60;
const read = () => { try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { return {}; } };

export function createGhost({ S, view, moveSet }) {
  const root = new THREE.Group(), saved = read();
  const skin = new THREE.MeshBasicMaterial({ color: 0x9fe4ff, transparent: true, opacity: 0.3, depthWrite: false });
  let run = null, body = null, rest = null, best = null, of = null, racer = null;
  const matrix = (pos, q) => new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion(q[1], q[2], q[3], q[0]), new THREE.Vector3(1, 1, 1));
  const ghost = {
    root,
    // The machine that races: the first one with wheels on motors.
    begin(c) {
      const m = c.moving && S.doc.parts.find((p) => isSpin(p) && shaftMembers(S.doc, p).length);
      const at = m && partPose(m);
      run = m ? { id: m.id, home: [...at.pos, ...at.quat], frames: [], marks: [], parts: moveSet(m.id, true).filter((o) => S.doc.parts.includes(o)) } : null;
      racer = m ? m.id : null;
      ghost.clear();
      best = saved[c.id]; of = c.id;
      if (!best?.frames?.length) { best = null; return; }
      body = new THREE.Group();
      for (const p of best.parts) {
        const { g } = view.partMesh(p);
        g.traverse((q) => { q.raycast = () => {}; if (q.isMesh) { q.material = skin; q.castShadow = false; if (q.userData.flat) q.visible = false; } else if (q.isLine) q.visible = false; });
        view.placePart(g, p); body.add(g);
      }
      rest = matrix(best.home.slice(0, 3), best.home.slice(3)).invert();
      body.matrixAutoUpdate = false; body.visible = false;
      root.add(body);
    },
    clear() { root.clear(); body = null; },
    // t: seconds on the clock, 0 until it starts.
    tick(t, going) {
      if (run && going && S.sim && t <= LONGEST && t >= run.frames.length * STEP) {
        const q = S.sim.bodyPose(run.id), f = [...q.pos.map((v) => Math.round(v * 1e4) / 10), ...q.quat.map((v) => Math.round(v * 1000) / 1000)];
        while (run.frames.length * STEP <= t) run.frames.push(f);
      }
      if (!body) return;
      const F = best.frames, i = Math.min(F.length - 1, Math.floor(t / STEP)), j = Math.min(F.length - 1, i + 1), u = Math.min(1, t / STEP - i);
      body.visible = going && t > 0;
      if (!body.visible) return;
      const a = F[i], b = F[j], same = a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6] < 0 ? -1 : 1, m = a.map((v, k) => v + ((k > 2 ? same * b[k] : b[k]) - v) * u), l = Math.hypot(...m.slice(3)) || 1;
      body.matrix.copy(matrix(m.slice(0, 3), m.slice(3).map((v) => v / l)).multiply(rest));
      body.matrixWorldNeedsUpdate = true;
      // it fades away once it has arrived, and where it would cover your own machine
      const q = racer !== null && S.sim?.bodyPose(racer), gap = q ? Math.hypot(...q.pos.map((v, k) => v * 1000 - m[k])) : 200;
      skin.opacity = 0.34 * Math.max(0, Math.min(1, 1 - (t - (F.length - 1) * STEP) / 1.5)) * Math.max(0.12, Math.min(1, (gap - 25) / 90));
    },
    // Past a gate: seconds ahead (negative) or behind the best run, null if there is none.
    mark(t) { run?.marks.push(Math.round(t * 100) / 100); const v = best?.marks?.[run ? run.marks.length - 1 : 0]; return v === undefined ? null : t - v; },
    // The run that has just ended is the new one to beat.
    keep() {
      if (!run?.frames.length) return;
      saved[of] = { home: run.home, frames: run.frames, marks: run.marks, parts: run.parts.map((p) => JSON.parse(JSON.stringify(p))) };
      run = null;
      try { localStorage.setItem(LS, JSON.stringify(saved)); } catch { /* storage full or blocked: no ghost next time */ }
    },
  };
  return ghost;
}
