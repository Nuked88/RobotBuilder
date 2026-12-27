// Smoke test: runs both finger examples headless and prints joint angles and string tensions for several drum turns.
import { initPhysics, Sim } from '../src/physics.js';
import { fingerDemo, fingerBeltDemo, armDemo } from '../src/demo.js';
import { emptyDoc, toyPart, magnetPart, prune } from '../src/model.js';
await initPhysics();
for (const [name, make] of [['v1 elastici', fingerDemo], ['v2 cinghia', fingerBeltDemo]]) {
  const doc = make();
  const sim = new Sim(doc);
  if (sim.warnings.length) console.log(sim.warnings);
  const wid = doc.winches[0].id, pins = doc.pins.filter((p) => p.type === 'hinge');
  console.log('==', name);
  for (const turn of [0, 5, 10, 15, 20, 0]) {
    sim.setControls({ winch: { [wid]: turn } });
    sim.step(1.0);
    const T = doc.strings.map((s) => `${(s.name || s.id).slice(0, 14)}=${sim.tension(s.id).toFixed(2)}`).join(' ');
    console.log(`turn ${turn}mm angles ${pins.map((p) => sim.pinAngle(p.id).toFixed(1)).join('/')}  ${T}`);
  }
}

// The arm built in space: both servos must reach where they are sent, at their own speed.
{
  const doc = armDemo();
  const sim = new Sim(doc);
  if (sim.warnings.length) console.log(sim.warnings);
  const [base, shoulder] = doc.parts.filter((p) => p.type === 'servo');
  console.log('== braccio con due servo');
  for (const [a, b] of [[0, 0], [60, 0], [60, 45], [-90, -45], [0, 0]]) {
    sim.setControls({ servo: { [base.id]: a, [shoulder.id]: b } });
    sim.step(0.1);
    const early = `${sim.pinAngle(base.id).toFixed(1)}/${sim.pinAngle(shoulder.id).toFixed(1)}`;
    for (let i = 0; i < 9; i++) sim.step(0.1);
    console.log(`target ${a}/${b}  after 0.1 s ${early}  after 1 s ${sim.pinAngle(base.id).toFixed(1)}/${sim.pinAngle(shoulder.id).toFixed(1)}  torque ${(sim.servoTorque(base.id) * 100).toFixed(1)}/${(sim.servoTorque(shoulder.id) * 100).toFixed(1)} N·cm`);
  }
}

// Loose things put the engine to sleep, and not everything can be there with them: a closed belt between
// two motors must run next to a ball, and an idle motor must not hold the other back.
{
  const doc = { ...emptyDoc(), glue: [], nextId: 20 };
  doc.parts.push({ id: 1, type: 'block', c: [-48, 0, 8], s: [13, 1, 10], color: '#c9ced6' }, { id: 2, type: 'servo', model: 'N20', x: -32, z: 48, angle: 0, layer: 4 }, { id: 3, type: 'servo', model: 'N20', x: 16, z: 48, angle: 0, layer: 4 }, { id: 4, ...toyPart('ball', [0, 120, 8]) });
  doc.pulleys.push({ id: 5, x: -32, z: 48, layer: 4, r: 10 }, { id: 6, x: 16, z: 48, layer: 4, r: 10 });
  doc.strings.push({ id: 7, kind: 'string', loop: true, anchors: [{ t: 'pulley', id: 5 }, { t: 'pulley', id: 6 }] });
  const sim = new Sim(doc), turns = [0, 0];
  sim.setControls({ servo: { 2: 50 } });
  let was = [5, 6].map((id) => sim.pulleyTurn(id));
  for (let i = 0; i < 200; i++) {
    sim.step(0.01);
    const now = [5, 6].map((id) => sim.pulleyTurn(id));
    now.forEach((a, k) => { const d = a - was[k]; turns[k] += d - Math.round(d / 2 / Math.PI) * 2 * Math.PI; });
    was = now;
  }
  console.log('== cinghia tra due motori, uno solo acceso, con una palla vicino');
  console.log(`giri in 2 s ${turns.map((v) => Math.abs(v / 2 / Math.PI).toFixed(2)).join('/')} (a vuoto ${((130 / 60) * 0.5 * 2).toFixed(2)})`);
}

// A magnet takes several things, one after the other, and none of them flies away.
{
  const doc = { ...emptyDoc(), glue: [], nextId: 20 };
  doc.parts.push({ id: 1, ...magnetPart([0, 0, 4]) }, { id: 2, ...toyPart('crate', [40, 0, 8]) }, { id: 3, ...toyPart('crate', [-40, 0, 8]) }, { id: 4, ...toyPart('ball', [0, 40, 8]) });
  const sim = new Sim(doc);
  sim.setControls({ magnet: { 1: true } });
  let top = 0;
  for (let i = 0; i < 100; i++) {
    sim.step(0.01);
    for (let b = 1; b < sim.model.nbody; b++) top = Math.max(top, Math.hypot(...sim.data.cvel.subarray(6 * b + 3, 6 * b + 6)));
  }
  console.log('== calamita con tre oggetti');
  console.log(`presi ${sim.holding().length} su 3, velocità massima ${top.toFixed(2)} m/s`);
}

// A winch drives a belt for as long as you like; on the shaft of a motor its drum winds with the motor.
{
  const wall = { id: 1, type: 'block', c: [-64, 0, 8], s: [17, 1, 14], color: '#c9ced6' }, crate = { id: 2, ...toyPart('crate', [-40, -56, 8]) };
  const belt = { ...emptyDoc(), glue: [], nextId: 20, parts: [wall, crate], winches: [{ id: 3, x: -40, z: 64, layer: 1, r: 8, fmax: 10 }], pulleys: [{ id: 4, x: 24, z: 64, layer: 1, r: 10 }], strings: [{ id: 5, kind: 'string', loop: true, anchors: [{ t: 'winch', id: 3 }, { t: 'pulley', id: 4 }] }] };
  const drum = { ...emptyDoc(), glue: [], nextId: 20, parts: [wall, crate, { id: 6, type: 'servo', model: 'N20', x: -40, z: 104, angle: 0, layer: 4 }], winches: [{ id: 3, x: -40, z: 104, layer: 4, r: 8, fmax: 10 }], strings: [{ id: 5, kind: 'string', anchors: [{ t: 'winch', id: 3 }, { t: 'pt', part: 2, p: [8, 0, 20] }] }] };
  prune(belt); prune(drum);
  const a = new Sim(belt), b = new Sim(drum), rate = (id) => { const v = a.pulleyTurn(id); a.step(0.02); return Math.abs(a.pulleyTurn(id) - v) / 0.02; };
  const go = (sim, t) => { for (let i = 0; i < t * 10; i++) sim.step(0.1); };
  a.setControls({ servo: { 3: 60 } }); go(a, 3);
  console.log('== verricello che muove una cinghia, e tamburo sull\'albero di un motore');
  console.log(`dopo 3 s gira ancora: verricello ${rate(3).toFixed(1)} rad/s, puleggia ${rate(4).toFixed(1)}`);
  const z = () => (b.bodyPose(2).pos[2] * 1000).toFixed(0), row = [z()];
  for (const v of [60, 0, -60]) { b.setControls({ servo: { 6: v } }); go(b, 0.8); row.push(z()); }
  console.log(`altezza della cassa: ferma ${row[0]}, su ${row[1]}, motore spento ${row[2]}, giù ${row[3]} mm`);
}
