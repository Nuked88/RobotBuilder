// Challenges: a small scene with something to move and a goal. You build a machine around it and
// only the machine counts, not your hands. Pure data and rules, no drawing: the world asks `check`
// a few times a second while the test runs.
import { emptyDoc, FLOOR, P, TOYS, partPose, qRot, vadd } from './model.js';

const toy = (kind, x, y, z, more = {}) => { const t = TOYS[kind]; return { type: 'block', toy: kind, c: [x, y, z], s: [t.n, t.n, t.n], color: t.color, mass: t.mass, glue: false, fixed: true, ...more }; };
const wall = (name, c, s, color = '#f4f6f8') => ({ type: 'block', name, c, s, color, fixed: true });

export const CHALLENGES = [
  {
    id: 'torre', name: 'Butta giù la torre', level: 'Facile',
    goal: 'Fai crollare la torre di cassette.',
    tip: 'Un servo con una trave lunga sull\'albero basta: mettilo di fianco e colpisci in basso.',
    parts: () => [0, 1, 2, 3, 4].map((i) => toy('box', 0, 0, 8 + i * 16, { role: i === 4 ? 'top' : '' })),
    check: ({ at }) => { const z = at('top').now[2], p = Math.min(1, Math.max(0, (76 - z) / 44)); return { p, done: p >= 1, text: 'La cassetta in cima deve finire quasi a terra' }; },
  },
  {
    id: 'gol', name: 'Fai gol', level: 'Facile',
    goal: 'Manda la palla in porta con un colpo della tua macchina.',
    tip: 'Tieni Shift insieme al tasto del motore: va alla massima velocità.',
    parts: () => [toy('ball', 0, 0, 8, { role: 'ball' }), wall('Porta', [120, -40, 8], [1, 1, 6]), wall('Porta', [120, 56, 8], [1, 1, 6]), wall('Porta', [120, -32, 48], [1, 11, 1]), wall('Porta', [152, -40, 8], [1, 13, 5], '#aeb8c4')],
    zone: { min: [125, -35, FLOOR.z], max: [147, 51, 43] },
    check: ({ at, zone }) => { const b = at('ball').now, inside = b.every((v, k) => v > zone.min[k] - 4 && v < zone.max[k] + 4); return { p: Math.min(1, Math.max(0, (b[0] - 8) / 120)), done: inside, text: 'La palla deve entrare tutta in porta' }; },
  },
  {
    id: 'alza', name: 'Alza la cassa', level: 'Media',
    goal: 'Porta la cassa sopra la linea verde e tienila su per 2 secondi.',
    tip: 'Puoi fissare una trave alla cassa: ha dei fori su ogni faccia.',
    parts: () => [toy('crate', 0, 0, 8, { role: 'crate' })],
    zone: { min: [-60, -60, 70], max: [76, 76, 71.5], line: true }, hold: 2,
    check: ({ at }) => { const z = at('crate').now[2] - 12; return { p: Math.min(1, Math.max(0, (z - 4) / 66)), done: z > 70, text: 'La cassa deve superare la linea' }; },
  },
  {
    id: 'tavolo', name: 'Sul tavolo', level: 'Difficile',
    goal: 'Posa la cassa sul tavolo e lasciala lì per 2 secondi.',
    tip: 'Serve un braccio che alza e uno che gira: guarda l\'esempio del braccio.',
    parts: () => [toy('crate', 0, 0, 8, { role: 'crate' }), wall('Tavolo', [72, 72, 8], [7, 7, 4], '#c99a5b')],
    zone: { min: [68, 68, 36], max: [124, 124, 66] }, hold: 2,
    check: ({ at, zone }) => { const b = at('crate').now, inside = b.every((v, k) => v > zone.min[k] && v < zone.max[k]), d = Math.hypot(b[0] - 96, b[1] - 96, b[2] - 48); return { p: inside ? 1 : Math.min(0.95, Math.max(0, 1 - d / 125)), done: inside, text: 'La cassa deve stare sopra il tavolo' }; },
  },
  {
    id: 'lancio', name: 'Lancio lungo', level: 'Record',
    goal: 'Manda la palla lontano, verso il prato libero. Ti bastano 25 cm per vincere, poi conta il record.',
    tip: 'Più la trave è lunga, più la punta è veloce. E Shift dà tutta la potenza.',
    parts: () => [toy('ball', 0, -400, 8, { role: 'ball' })],
    zone: { ring: 250, at: [8, -392] }, score: 'cm',
    check: ({ at }) => { const { now, start } = at('ball'), d = Math.hypot(now[0] - start[0], now[1] - start[1]); return { p: Math.min(1, d / 250), done: d >= 250, score: Math.round(d) / 10, text: `${(Math.round(d) / 10).toString().replace('.', ',')} cm` }; },
  },
];
export const challengeById = (id) => CHALLENGES.find((c) => c.id === id) || null;

export function challengeDoc(c) {
  const d = emptyDoc();
  for (const p of c.parts()) d.parts.push({ id: d.nextId++, ...p });
  d.settings.challenge = c.id;
  return d;
}

// Keeps the score of one attempt. pose(id) gives {pos (m), quat} of a piece in the simulation.
export function attempt(c, doc) {
  const of = (role) => doc.parts.find((p) => p.role === role), mid = (p) => p.s.map((n) => ((n - 1) * P) / 2);
  const start = new Map();
  let since = null, won = null, best = 0;
  for (const p of doc.parts) if (p.role) start.set(p.role, vadd(partPose(p).pos, mid(p)));
  return {
    get won() { return won; },
    tick(time, pose) {
      const at = (role) => { const p = of(role), q = pose(p.id); return { start: start.get(role), now: vadd(q.pos.map((v) => v * 1000), qRot(q.quat, mid(p))) }; };
      const r = c.check({ at, zone: c.zone });
      if (r.score !== undefined) { best = Math.max(best, r.score); r.score = best; }
      since = r.done ? since ?? time : null;
      r.held = since === null ? 0 : time - since;
      r.first = won === null && since !== null && r.held >= (c.hold || 0);
      if (r.first) won = time;
      r.won = won !== null;
      return r;
    },
  };
}
