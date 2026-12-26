// The playground: a crane ready to drive and plenty of things to run into. Nothing here is a
// challenge, everything can be moved, broken and rebuilt.
import { emptyDoc, toyPart, rampPart } from './model.js';
import { crane, PLANS } from './plans.js';
import { skittles } from './challenges.js';

const block = (name, c, s, color) => ({ type: 'block', name, c, s, color });

export function park() {
  const d = emptyDoc(), add = (p) => { d.parts.push({ id: d.nextId, ...p }); return d.nextId++; };
  const mine = crane(0, -400).map(({ note, ...p }) => add(p));
  d.glue = PLANS.find((p) => p.id === 'gru').glue.map(([a, b]) => [mine[a], mine[b]]);
  // straight ahead: up, across and down the other side
  add({ name: 'Rampa', ...rampPart([-56, -240, 8], [15, 16, 3]) });
  add(block('Ponte', [-56, -112, 8], [15, 12, 3], '#c99a5b'));
  add({ name: 'Rampa', ...rampPart([-56, -16, 8], [15, 16, 3], [0, -1, 0]) });
  // right: a bowling lane
  for (const [x, y] of skittles(200, -40, 4)) add(toyPart('skittle', [x, y, 8]));
  add(toyPart('ball', [192, -240, 8]));
  // left: boxes piled up, a heavy one, and a few crates to carry around
  for (let k = 0; k < 4; k++) for (let i = 0; i < 4 - k; i++) add(toyPart('box', [-240 + i * 24 + k * 8, -80, 8 + k * 16]));
  for (const x of [-200, -160]) add(toyPart('crate', [x, -260, 8]));
  add(toyPart('heavy', [-280, -220, 8]));
  return d;
}
