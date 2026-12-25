// Every challenge can be won, and is not won by doing nothing: a simple machine is built in each
// and driven the way a player would, with the same motors and the same rules.
import { initPhysics, Sim } from '../src/physics.js';
import { CHALLENGES, challengeDoc, attempt } from '../src/challenges.js';
import { PLANS, SOLUTIONS } from '../src/plans.js';
import { emptyDoc } from '../src/model.js';
import { steering, mix } from '../src/ride.js';
await initPhysics();

for (const c of CHALLENGES) {
  const still = challengeDoc(c), s0 = new Sim(still), a0 = attempt(c, still);
  let r;
  for (let t = 0; t < 4; t += 0.05) { s0.step(0.05); r = a0.tick(s0.time, (id) => s0.bodyPose(id)); }
  console.log(`${c.id}: fermo ${r.won ? 'VINTA DA SOLA!' : 'non vinta'} (${(r.p * 100).toFixed(0)}%, ${r.text}) ${s0.warnings.map((w) => w.text).join(' ')}`);
  s0.dispose();
}

// The machines are the same ones the game shows to whoever asks how it is done.
function build(c) {
  const doc = challengeDoc(c), m = SOLUTIONS[c.id], first = doc.nextId, servos = [];
  for (const { note, ...p } of m.parts) { const o = { id: doc.nextId++, ...p }; doc.parts.push(o); if (o.type === 'servo') servos.push(o.id); }
  for (const p of m.pins || []) doc.pins.push({ id: doc.nextId++, ...p });
  for (const [a, b] of m.glue || []) doc.glue.push([first + a, b === 'G' ? 'G' : first + b]);
  return { doc, m, servos };
}
for (const c of CHALLENGES) {
  const { doc, m, servos } = build(c), sim = new Sim(doc), a = attempt(c, doc), now = servos.map(() => 0), rate = m.how.includes('Shift') ? 620 : 130; // degrees a second, as the keys go
  for (const id of servos) sim.pace[id] = (rate * 1.1 * Math.PI) / 180;
  let r, turn = 0;
  for (let t = 0; t < (m.wheels ? 25 : 12) && (!r?.won || c.score); t += 0.02) {
    if (m.wheels) { // a driver who looks at the next gate and steers towards it
      const st = steering(doc, (id) => sim.bodyPose(id), sim.fwd || [0, 1, 0]), g = c.gates[r?.gate || 0], at = sim.bodyPose(doc.parts.find((p) => !p.fixed).id).pos;
      sim.fwd = st.fwd;
      const to = [g[0] - at[0] * 1000, g[1] - at[1] * 1000], cross = st.fwd[0] * to[1] - st.fwd[1] * to[0], off = Math.atan2(cross, st.fwd[0] * to[0] + st.fwd[1] * to[1]);
      turn = Math.abs(off) < 0.08 ? 0 : -Math.sign(off);
      sim.setControls({ servo: Object.fromEntries(mix(st, 1, turn).map((q) => [q.id, q.v])) });
    } else {
      const to = [...m.drive].reverse().find(([when]) => sim.time >= when)?.[1];
      if (to) now.forEach((v, i) => { now[i] += Math.max(-rate * 0.02, Math.min(rate * 0.02, to[i] - v)); });
      sim.setControls({ servo: Object.fromEntries(servos.map((id, i) => [id, now[i]])) });
    }
    sim.step(0.02); r = a.tick(sim.time, (id) => sim.bodyPose(id));
  }
  console.log(`${c.id}: ${r.won ? `vinta in ${a.won.toFixed(2)} s${r.score ? `, ${r.score} cm` : ''}` : `NON VINTA (${(r.p * 100).toFixed(0)}%, ${r.text})`} ${sim.warnings.map((w) => w.text).join(' ')}`);
  if (!r.won) process.exitCode = 1;
  sim.dispose();
}

// The machines of "Costruisci con me" do what their last steps ask for, with the keys a player has.
for (const plan of PLANS) {
  const doc = emptyDoc(), ids = plan.parts.map(({ note, ...p }) => { doc.parts.push({ id: doc.nextId, ...p }); return doc.nextId++; });
  for (const p of plan.pins || []) doc.pins.push({ id: doc.nextId++, ...p });
  for (const [a, b] of plan.glue || []) doc.glue.push([ids[a], ids[b]]);
  const sim = new Sim(doc), servos = doc.parts.filter((p) => p.type === 'servo' && p.model !== 'N20'), start = new Map(doc.parts.map((p) => [p.id, sim.bodyPose(p.id).pos])), gone = (id) => Math.hypot(...sim.bodyPose(id).pos.map((v, k) => v - start.get(id)[k])) * 1000;
  let to = 0;
  for (const m of servos) sim.pace[m.id] = (plan.id === 'catapulta' ? 620 : 130) * 1.1 * Math.PI / 180;
  for (let t = 0; t < 4; t += 0.02) {
    if (sim.time > 0.4) to = Math.min(90, to + (plan.id === 'catapulta' ? 620 : 130) * 0.02);
    const st = steering(doc, (id) => sim.bodyPose(id), [0, 1, 0]);
    sim.setControls({ servo: { ...Object.fromEntries(servos.map((m) => [m.id, to])), ...Object.fromEntries(st ? mix(st, 1, 0).map((q) => [q.id, q.v]) : []) } });
    sim.step(0.02);
  }
  const base = gone(ids[0]), far = Math.max(...ids.map(gone)), ok = { auto: base > 260, catapulta: ids[5] && gone(ids[5]) > 90 && base < 2, braccio: far > 40 && base < 2 }[plan.id];
  console.log(`guida ${plan.id}: base spostata di ${base.toFixed(1)} mm, pezzo arrivato più lontano ${far.toFixed(0)} mm ${ok ? '' : '<-- NON VA'} ${sim.warnings.map((w) => w.text).join(' ')}`);
  if (!ok) process.exitCode = 1;
  sim.dispose();
}
