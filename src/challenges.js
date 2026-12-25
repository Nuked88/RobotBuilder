// Challenges: a small scene with something to move and a goal. You build a machine around it and
// only the machine counts, not your hands. Pure data and rules, no drawing: the world asks `check`
// a few times a second while the test runs.
import { emptyDoc, FLOOR, P, TOYS, partPose, qRot, vadd } from './model.js';

const toy = (kind, x, y, z, more = {}) => { const t = TOYS[kind]; return { type: 'block', toy: kind, c: [x, y, z], s: [t.n, t.n, t.n], color: t.color, mass: t.mass, glue: false, fixed: true, ...more }; };
const gate = (x, y) => [wall('Porta', [x - 96, y, 8], [1, 1, 9], '#f2b51c'), wall('Porta', [x + 96, y, 8], [1, 1, 9], '#f2b51c'), wall('Porta', [x - 88, y, 72], [23, 1, 1], '#f2b51c')];
const wall = (name, c, s, color = '#f4f6f8') => ({ type: 'block', name, c, s, color, fixed: true });

const GATES = [[0, -304], [112, -56], [-40, 192]];

export const CHALLENGES = [
  {
    id: 'torre', name: 'Butta giù la torre', level: 'Facile', stars: [3, 1.3],
    goal: 'Fai crollare la torre di cassette.',
    tip: 'Un servo con una trave lunga sull\'albero basta: mettilo di fianco e colpisci in basso.',
    parts: () => [0, 1, 2, 3, 4].map((i) => toy('box', 0, 0, 8 + i * 16, { role: i === 4 ? 'top' : '' })),
    check: ({ at }) => { const z = at('top').now[2], p = Math.min(1, Math.max(0, (76 - z) / 44)); return { p, done: p >= 1, text: 'La cassetta in cima deve finire quasi a terra' }; },
  },
  {
    id: 'gol', name: 'Fai gol', level: 'Facile', stars: [2, 1],
    goal: 'Manda la palla in porta con un colpo della tua macchina.',
    tip: 'Tieni Shift insieme al tasto del motore: va alla massima velocità.',
    parts: () => [toy('ball', 0, 0, 8, { role: 'ball' }), wall('Porta', [120, -40, 8], [1, 1, 6]), wall('Porta', [120, 56, 8], [1, 1, 6]), wall('Porta', [120, -32, 48], [1, 11, 1]), wall('Porta', [152, -40, 8], [1, 13, 5], '#aeb8c4')],
    zone: { min: [125, -35, FLOOR.z], max: [147, 51, 43] },
    check: ({ at, zone }) => { const b = at('ball').now, inside = b.every((v, k) => v > zone.min[k] - 4 && v < zone.max[k] + 4); return { p: Math.min(1, Math.max(0, (b[0] - 8) / 120)), done: inside, text: 'La palla deve entrare tutta in porta' }; },
  },
  {
    id: 'alza', name: 'Alza la cassa', level: 'Media', stars: [6, 3.5],
    goal: 'Porta la cassa sopra la linea verde e tienila su per 2 secondi.',
    tip: 'Puoi fissare una trave alla cassa: ha dei fori su ogni faccia.',
    parts: () => [toy('crate', 0, 0, 8, { role: 'crate' })],
    zone: { min: [-60, -60, 70], max: [76, 76, 71.5], line: true }, hold: 2,
    check: ({ at }) => { const z = at('crate').now[2] - 12; return { p: Math.min(1, Math.max(0, (z - 4) / 66)), done: z > 70, text: 'La cassa deve superare la linea' }; },
  },
  {
    id: 'tavolo', name: 'Sul tavolo', level: 'Difficile', stars: [12, 6],
    goal: 'Posa la cassa sul tavolo e lasciala lì per 2 secondi.',
    tip: 'Serve un braccio che alza e uno che gira: guarda l\'esempio del braccio.',
    parts: () => [toy('crate', 0, 0, 8, { role: 'crate' }), wall('Tavolo', [72, 72, 8], [7, 7, 4], '#c99a5b')],
    zone: { min: [68, 68, 36], max: [124, 124, 66] }, hold: 2,
    check: ({ at, zone }) => { const b = at('crate').now, inside = b.every((v, k) => v > zone.min[k] && v < zone.max[k]), d = Math.hypot(b[0] - 96, b[1] - 96, b[2] - 48); return { p: inside ? 1 : Math.min(0.95, Math.max(0, 1 - d / 125)), done: inside, text: 'La cassa deve stare sopra il tavolo' }; },
  },
  {
    id: 'lancio', name: 'Lancio lungo', level: 'Record', stars: [45, 70],
    goal: 'Manda la palla lontano, verso il prato libero. Ti bastano 25 cm per vincere, poi conta il record.',
    tip: 'Più la trave è lunga, più la punta è veloce. E Shift dà tutta la potenza.',
    parts: () => [toy('ball', 0, -400, 8, { role: 'ball' })],
    zone: { ring: 250, at: [8, -392] }, score: 'cm',
    check: ({ at }) => { const { now, start } = at('ball'), d = Math.hypot(now[0] - start[0], now[1] - start[1]); return { p: Math.min(1, d / 250), done: d >= 250, score: Math.round(d) / 10, text: `${(Math.round(d) / 10).toString().replace('.', ',')} cm` }; },
  },
  {
    id: 'percorso', name: 'Percorso', level: 'Alla guida', stars: [8, 4],
    goal: 'Costruisci una macchina con le ruote, sali a bordo e passa sotto le tre porte in ordine.',
    tip: 'Ti servono motori che girano di continuo (N20 o TT) e una ruota su ogni albero.',
    parts: () => GATES.flatMap(([x, y]) => gate(x, y)),
    gates: GATES, home: { from: [-60, -590], look: [0, -440, 10] }, moving: true,
    check: ({ wheels, memo, start }) => {
      if (!wheels.length) return { p: 0, done: false, text: 'Serve una macchina con le ruote' };
      memo.next ??= 0;
      const g = GATES[memo.next], through = g && wheels.some((v) => Math.abs(v[0] - g[0]) < 94 && Math.abs(v[1] - g[1]) < 14 && v[2] < 76);
      if (through) memo.next++;
      const n = memo.next, to = GATES[n], mid = [0, 1].map((k) => wheels.reduce((s, v) => s + v[k], 0) / wheels.length), from = n ? GATES[n - 1] : start;
      const p = to ? (n + Math.min(0.95, Math.max(0, 1 - Math.hypot(mid[0] - to[0], mid[1] - to[1]) / Math.hypot(from[0] - to[0], from[1] - to[1])))) / GATES.length : 1;
      return { p, done: !to, gate: n, text: to ? `Prossima porta: la ${n + 1} di ${GATES.length}` : 'Tutte e tre!' };
    },
  },
];
// One star for winning, two and three for doing it well: under so many seconds, or over so many cm.
export const starCount = (c, v) => 1 + c.stars.filter((s) => (c.score ? v >= s : v <= s)).length;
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
  const wheels = doc.parts.filter((p) => p.wheel), middle = (p, q) => vadd(q.pos.map((v) => v * 1000), qRot(q.quat, mid(p))), memo = {};
  let since = null, won = null, best = 0, off = c.moving ? null : 0, first = null; // off: when the clock starts
  for (const p of doc.parts) if (p.role) start.set(p.role, vadd(partPose(p).pos, mid(p)));
  return {
    get won() { return won; },
    clock: (time) => (won ?? (off === null ? 0 : time - off)),
    tick(time, pose) {
      const at = (role) => { const p = of(role), q = pose(p.id); return { start: start.get(role), now: middle(p, q) }; };
      const now = wheels.map((p) => middle(p, pose(p.id)));
      first ||= now;
      // where you drive, the clock starts when the machine does
      if (off === null && now.some((v, i) => Math.hypot(v[0] - first[i][0], v[1] - first[i][1]) > 12)) off = time;
      const r = c.check({ at, zone: c.zone, wheels: now, start: first[0], memo });
      if (r.score !== undefined) { best = Math.max(best, r.score); r.score = best; }
      since = r.done ? since ?? time : null;
      r.held = since === null ? 0 : time - since;
      r.first = won === null && since !== null && r.held >= (c.hold || 0);
      if (r.first) won = time - (off || 0);
      r.won = won !== null;
      return r;
    },
  };
}
