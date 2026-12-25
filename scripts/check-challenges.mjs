// Every challenge can be won, and is not won by doing nothing: a simple machine is built in each
// and driven the way a player would, with the same motors and the same rules.
import { initPhysics, Sim } from '../src/physics.js';
import { CHALLENGES, challengeDoc, attempt } from '../src/challenges.js';
await initPhysics();

const Z = (o) => ({ n: 'z', ...o });
const servo = (o) => ({ type: 'servo', model: 'SG90', angle: 0, ...o });
const beam = (o) => ({ type: 'beam', angle: 0, color: '#d8342c', ...o });
const block = (c, s) => ({ type: 'block', c, s, color: '#2a6fdb' });
const weld = (n, x, z, lo) => ({ n, x, z, lo, hi: lo + 1, type: 'weld' });
// a mallet swinging flat around (8, y): the beam passes over the ball, two blocks under its tip hit it
const mallet = (reach) => ({
  parts: [servo(Z({ x: 8, z: 8 - reach * 8, layer: 4 })), beam(Z({ x: 8, z: 8 - reach * 8, layer: 4, angle: 180, holes: reach + 1 })), block([8 - reach * 8, 8 - reach * 8, 16], [1, 1, 2])],
  pins: [weld('z', 8 - reach * 8, 8 - reach * 8, 3)], drive: [[0.3, [90]]],
});

// parts, pins and glue to add, then where each servo is sent and when (seconds, degrees)
const MACHINES = {
  torre: { parts: [servo(Z({ x: -40, z: 8, layer: 4 })), beam(Z({ x: -40, z: 8, layer: 4, angle: -90, holes: 8 }))], drive: [[0.2, [-90]]] },
  gol: mallet(7),
  // a lever with a level shaft in front of the crate, pinned to its face
  alza: { parts: [servo({ x: 88, z: 16, layer: 1 }), beam({ x: 88, z: 16, layer: 1, angle: 180, holes: 10 })], pins: [weld('y', 16, 16, 0)], glue: [[0, 'G']], drive: [[0.3, [90]]] },
  // a turret that turns, an arm that lifts, and a beam hanging down to the crate
  tavolo: {
    parts: [servo(Z({ model: 'MG996R', x: 8, z: 96, layer: 6 })), block([8, 96, 48], [2, 1, 1]), servo({ n: 'x', x: 96, z: 56, layer: 4 }), beam({ n: 'x', x: 96, z: 56, layer: 4, angle: 180, holes: 12 }), beam({ n: 'x', x: 8, z: 56, layer: 3, angle: -90, holes: 6 })],
    pins: [weld('x', 8, 56, 3), weld('x', 8, 16, 2)], drive: [[0.3, [0, 50]], [1, [90, 50]], [2, [90, 21]]],
  },
  lancio: {
    parts: [servo(Z({ x: -104, z: -392, layer: 4 })), beam(Z({ x: -104, z: -392, layer: 4, angle: -90, holes: 15 })), block([-104, -504, 16], [1, 1, 2])],
    pins: [weld('z', -104, -504, 3)], drive: [[0.3, [90]]],
  },
};

for (const c of CHALLENGES) {
  const still = challengeDoc(c), s0 = new Sim(still), a0 = attempt(c, still);
  let r;
  for (let t = 0; t < 4; t += 0.05) { s0.step(0.05); r = a0.tick(s0.time, (id) => s0.bodyPose(id)); }
  console.log(`${c.id}: fermo ${r.won ? 'VINTA DA SOLA!' : 'non vinta'} (${(r.p * 100).toFixed(0)}%, ${r.text}) ${s0.warnings.map((w) => w.text).join(' ')}`);
  s0.dispose();
}

for (const c of CHALLENGES) {
  const m = MACHINES[c.id], got = [];
  // the shaft may be described either way round: a player just tries the other key
  for (const way of c.id === 'tavolo' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1], [-1]]) {
    const doc = challengeDoc(c), first = doc.nextId, sim0 = { s: [] };
    for (const p of m.parts) { const o = { id: doc.nextId++, ...p }; doc.parts.push(o); if (o.type === 'servo') sim0.s.push(o.id); }
    for (const p of m.pins || []) doc.pins.push({ id: doc.nextId++, ...p });
    for (const [a, b] of m.glue || []) doc.glue.push([first + a, b]);
    const sim = new Sim(doc), a = attempt(c, doc);
    let r;
    for (let t = 0; t < 7; t += 0.02) {
      for (const [when, to] of m.drive) if (sim.time >= when) sim.setControls({ servo: Object.fromEntries(sim0.s.map((id, i) => [id, to[i] * way[i]])) });
      sim.step(0.02); r = a.tick(sim.time, (id) => sim.bodyPose(id));
    }
    got.push(r.won ? `vinta in ${a.won.toFixed(2)} s${r.score ? `, ${r.score} cm` : ''}` : `no (${(r.p * 100).toFixed(0)}%)`);
    if (!got[1] && sim.warnings.length) console.log('  avvisi:', sim.warnings.map((w) => w.text).join(' '));
    sim.dispose();
  }
  console.log(`${c.id}: ${got.join(' | ')}${got.some((g) => g.startsWith('vinta')) ? '' : '  <-- NESSUNA'}`);
}
