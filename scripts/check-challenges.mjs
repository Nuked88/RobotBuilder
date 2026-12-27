// Every challenge can be won, and is not won by doing nothing: a simple machine is built in each
// and driven the way a player would, with the same motors and the same rules.
import { initPhysics, Sim } from '../src/physics.js';
import { CHALLENGES, challengeDoc, attempt } from '../src/challenges.js';
import { PLANS, SOLUTIONS, planDoc } from '../src/plans.js';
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
// Where the driver looks and what the foot does, given where the machine is.
const PILOTS = {
  percorso: (c) => (at, r) => ({ to: c.gates[r?.gate || 0] || [0, 400] }),
  birilli: () => () => ({ to: [0, 600], power: 100 }),
  cima: () => (at) => ({ to: [0, 600], go: at[1] < 164 ? 1 : 0 }),
  consegna: () => { let step = 0; return (at, r, sim, id) => { // in, catch, back, let go
    if (step === 0 && at[1] > -112) step = 1;
    if (step === 1 && sim.holding(id).length) step = 2;
    if (step === 2 && at[1] < -470) step = 3;
    return { to: [0, 600], go: [1, 0, -1, 0][step], on: step === 1 || step === 2 };
  }; },
};
for (const c of CHALLENGES) {
  const { doc, m, servos } = build(c), sim = new Sim(doc), a = attempt(c, doc), now = servos.map(() => 0), rate = m.how.includes('Shift') ? 620 : 130; // degrees a second, as the keys go
  for (const id of servos) sim.pace[id] = (rate * 1.1 * Math.PI) / 180;
  let r, turn = 0;
  const pilot = m.wheels && PILOTS[c.id](c), magnet = doc.parts.find((p) => p.magnet)?.id;
  for (let t = 0; t < (m.wheels ? 25 : 12) && (!r?.won || c.score); t += 0.02) {
    if (m.wheels) { // a driver who looks where to go and steers towards it
      const st = steering(doc, (id) => sim.bodyPose(id), sim.fwd || [0, 1, 0]), at = sim.bodyPose(doc.parts.find((p) => !p.fixed).id).pos.map((v) => v * 1000);
      sim.fwd = st.fwd;
      const { to: g, go = 1, on = false, power } = pilot(at, r, sim, magnet);
      if (go > 0) {
        const to = [g[0] - at[0], g[1] - at[1]], off = Math.atan2(st.fwd[0] * to[1] - st.fwd[1] * to[0], st.fwd[0] * to[0] + st.fwd[1] * to[1]);
        turn = Math.abs(off) < 0.08 ? 0 : -Math.sign(off);
      } else turn = 0;
      sim.setControls({ servo: Object.fromEntries(mix(st, go, turn, power).map((q) => [q.id, q.v])), magnet: { [magnet]: on } });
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
  const { doc, ids: all } = planDoc(plan), ids = all.filter((id) => doc.parts.some((p) => p.id === id)), reel = doc.winches[0]?.id, piston = doc.strings.find((s) => s.kind === 'piston')?.id;
  const sim = new Sim(doc), servos = doc.parts.filter((p) => p.type === 'servo' && p.model !== 'N20'), magnet = doc.parts.find((p) => p.magnet)?.id, start = new Map(doc.parts.map((p) => [p.id, sim.bodyPose(p.id).pos])), gone = (id) => Math.hypot(...sim.bodyPose(id).pos.map((v, k) => v - start.get(id)[k])) * 1000;
  let to = 0, lift = 0, dropped = false, wound = 0, high = 0, most = 0;
  const crate = doc.parts.find((p) => p.toy === 'crate')?.id;
  for (const m of servos) sim.pace[m.id] = (plan.id === 'catapulta' ? 620 : 130) * 1.1 * Math.PI / 180;
  if (reel) sim.pace[reel] = 45 * 1.1 / 1000;
  if (piston) sim.pace[piston] = 45 * 1.1 / 1000;
  let tip = 0;
  for (let t = 0; t < (reel ? 9 : magnet ? 6 : piston ? 5 : 4); t += 0.02) {
    // with a winch: the crate goes up as far as it can, round with the crane, and down
    if (reel) { const up = t > 0.4 && t < 3, now = wound; wound = up ? Math.max(wound, Math.min(wound + 0.9, sim.reach(reel) + 0.9)) : t > 6 ? Math.max(0, wound - 0.9) : wound; if (up && wound === now) most = t; high = Math.max(high, sim.bodyPose(crate).pos[2] * 1000 - 8); }
    const held = magnet && sim.holding(magnet).length, near = magnet && gone(ids[0]) > 132; // the crane drives up to the crate, catches it, lifts it, lets go
    if (magnet ? held : sim.time > (reel ? 3 : 0.4)) to = Math.min(magnet ? 60 : 90, to + (plan.id === 'catapulta' ? 620 : 130) * 0.02);
    const st = steering(doc, (id) => sim.bodyPose(id), [0, 1, 0]);
    sim.setControls({ servo: { ...Object.fromEntries(servos.map((m) => [m.id, to])), ...Object.fromEntries(st ? mix(st, near || (piston && t > 1.2) ? 0 : 1, 0).map((q) => [q.id, q.v]) : []) }, magnet: { [magnet]: near && t < 4.5 }, winch: { [reel]: wound }, piston: { [piston]: piston && t > 2 ? Math.min(sim.lengths[piston] * 600, (t - 2) * 45) : 0 } }); // a tipper drives off, stops, tips
    sim.step(0.02);
    if (piston) tip = Math.max(tip, sim.tendonLength(piston) / sim.lengths[piston]);
    if (held) lift = Math.max(lift, sim.bodyPose(crate).pos[2] * 1000 - 8); else if (lift) dropped = true;
  }
  const base = gone(ids[0]), far = Math.max(...ids.map(gone)), ok = { auto: base > 260, camion: base > 60 && tip > 1.5 && sim.bodyPose(crate)?.pos[2] * 1000 < 20, catapulta: ids[5] && gone(ids[5]) > 90 && base < 2, braccio: far > 40 && base < 2, filo: high > 60 && most > 0 && far > 90 && base < 2 && sim.bodyPose(crate).pos[2] < 0.0095 && !sim.snaps.size, gru: lift > 22 && dropped }[plan.id];
  if (reel) console.log(`  il verricello ha alzato la cassa di ${high.toFixed(0)} mm, si è fermato da solo e l'ha posata a ${far.toFixed(0)} mm`);
  if (piston) console.log(`  il pistone si è allungato di ${tip.toFixed(2)} volte e la cassa è a ${(sim.bodyPose(crate).pos[2] * 1000).toFixed(0)} mm da terra`);
  if (magnet) console.log(`  la calamita ha alzato la cassa di ${lift.toFixed(0)} mm e ${dropped ? 'l\'ha lasciata' : 'NON l\'ha lasciata'}`);
  console.log(`guida ${plan.id}: base spostata di ${base.toFixed(1)} mm, pezzo arrivato più lontano ${far.toFixed(0)} mm ${ok ? '' : '<-- NON VA'} ${sim.warnings.map((w) => w.text).join(' ')}`);
  if (!ok) process.exitCode = 1;
  sim.dispose();
}
