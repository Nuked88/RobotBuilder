// Machines to build together, one piece at a time: a hologram shows what comes next and where.
// {1+} in a text is the key that moves the first motor forward, {1-} back.
// Each plan lists its pieces in building order; pins and glue join in as soon as both ends exist.
import { emptyDoc, wheelAt, magnetPart, toyPart } from './model.js';

const block = (c, s, color) => ({ type: 'block', c, s, color });
const beam = (o) => ({ type: 'beam', color: '#d8342c', ...o });
const servo = (o) => ({ type: 'servo', model: 'SG90', angle: 0, ...o });
const weld = (n, x, z, lo) => ({ n, x, z, lo, hi: lo + 1, type: 'weld' });
const V = (o) => ({ n: 'z', ...o }); // shaft or holes facing up
const say = (o, note) => ({ ...o, note });
// Things that are not parts say which list they live in. The points of a string name the pieces of the
// plan by their place in it (`of`), and each has its own note: you tie them one click at a time.
const winch = (o) => ({ coll: 'winches', r: 8, fmax: 10, ...o });
const pulley = (o) => ({ coll: 'pulleys', r: 6, ...o });
export const listOf = (p) => p.coll || 'parts';
export const tied = (anchors, ids) => anchors.map(({ of, note, ...a }) => ({ ...a, [a.t === 'winch' || a.t === 'pulley' ? 'id' : 'part']: ids[of] }));
// The machine all built, as a design of its own. ids: what each piece of the plan became.
export function planDoc(plan) {
  const doc = emptyDoc(), ids = [];
  for (const { note, coll, ...p } of plan.parts) { ids.push(doc.nextId); doc[coll || 'parts'].push({ id: doc.nextId++, ...p, ...(p.anchors ? { anchors: tied(p.anchors, ids) } : {}) }); }
  for (const p of plan.pins || []) doc.pins.push({ id: doc.nextId++, ...p });
  for (const [a, b] of plan.glue || []) doc.glue.push([ids[a], ids[b]]);
  return { doc, ids };
}

// A little car with four driven wheels, its nose towards +y. (x, y): where its middle goes.
export function car(x = 0, y = 0) {
  const wheel = (s, dy) => wheelAt('x', y + dy, 24, x / 8 + s * 5, 5);
  const motor = (s, dy) => servo({ model: 'N20', n: 'x', x: y + dy, z: 24, layer: x / 8 + s * 5, ...(s < 0 ? { dir: -1 } : {}) });
  return [
    say(block([x - 8, y - 32, 24], [3, 9, 1], '#d8342c'), 'Il telaio: tutto il resto si attacca qui.'),
    say(motor(-1, -32), 'Un motore che gira senza fine. Ne servono quattro.'),
    motor(1, -32), motor(-1, 32), motor(1, 32),
    say(wheel(-1, -32), 'La ruota va sull\'albero del motore: girerà con lui.'),
    wheel(1, -32), wheel(-1, 32), wheel(1, 32),
    say(block([x - 8, y - 32, 32], [3, 3, 1], '#f2b51c'), 'Per finire, il sedile.'),
  ];
}

// The same car with a crane: an arm on a servo, and at its tip a magnet that hangs just above a crate.
const arm = (x, y) => [
  say(block([x - 8, y + 8, 32], [3, 2, 1], '#2b2f36'), 'Una base per il braccio, davanti al sedile.'),
  say(servo({ n: 'x', x: y + 16, z: 48, layer: x / 8 - 2, dir: -1 }), 'Il servo che alza e abbassa il braccio.'),
  say(beam({ n: 'x', x: y + 16, z: 48, layer: x / 8 - 2, angle: 0, holes: 8 }), 'Il braccio, lungo quanto basta per superare le ruote.'),
  say(block([x - 8, y + 72, 48], [3, 1, 1], '#f2b51c'), 'Una traversa in punta, così la calamita sta al centro.'),
  say(magnetPart([x - 8, y + 64, 40]), 'E la calamita, appesa sotto.'),
];
export const crane = (x = 0, y = 0) => [...car(x, y), ...arm(x, y)];
const CRANE_GLUE = [[10, 11], [12, 13]];
// The same car with a wide bumper.
const bumper = (x, y) => [say(block([x - 8, y + 40, 24], [3, 3, 1], '#2b2f36'), 'Un muso più lungo, che superi le ruote.'), say(block([x - 40, y + 64, 24], [11, 1, 1], '#f2b51c'), 'E un paraurti largo quanto la macchina.')];

// A tipper: the car, longer, with a bed that turns on a pin at the back and a piston under it.
const tipper = () => {
  const wheel = (s, y) => wheelAt('x', y, 24, s * 5, 5), motor = (s, y) => servo({ model: 'N20', n: 'x', x: y, z: 24, layer: s * 5, ...(s < 0 ? { dir: -1 } : {}) });
  return [
    say(block([-8, -40, 24], [3, 11, 1], '#2a6fdb'), 'Il telaio, più lungo di quello della macchinina.'),
    say(motor(-1, -32), 'Quattro motori che girano senza fine.'), motor(1, -32), motor(-1, 32), motor(1, 32),
    say(wheel(-1, -32), 'E quattro ruote sui loro alberi.'), wheel(1, -32), wheel(-1, 32), wheel(1, 32),
    say(block([-8, 24, 32], [3, 3, 3], '#2a6fdb'), 'La cabina, davanti.'),
    say(block([0, -40, 32], [1, 1, 3], '#2b2f36'), 'Un sostegno dietro: lì in cima il cassone farà perno.'),
    say(beam({ n: 'x', x: -40, z: 48, layer: 1, angle: 0, holes: 7 }), 'Due travi, tenute al sostegno da un perno liscio: possono girare.'),
    beam({ n: 'x', x: -40, z: 48, layer: -1, angle: 0, holes: 7 }),
    say(block([-24, -32, 56], [7, 6, 1], '#f2b51c'), 'Il fondo del cassone, appoggiato sulle travi.'),
    say(block([-24, -32, 64], [1, 6, 2], '#f2b51c'), 'Le sponde. Dietro resta aperto.'), block([24, -32, 64], [1, 6, 2], '#f2b51c'), block([-16, 8, 64], [5, 1, 2], '#f2b51c'),
    {
      coll: 'strings', kind: 'piston', anchors: [
        { t: 'pt', of: 0, p: [8, 56, 8], note: 'Il pistone, due clic. Il primo sul telaio, dietro la cabina.' },
        { t: 'pt', of: 13, p: [24, 16, -8], note: 'Il secondo sotto il cassone: allungandosi lo spinge in su.' },
      ],
    },
    say(toyPart('crate', [-8, -24, 64]), 'E una cassa da scaricare.'),
  ];
};

export const PLANS = [
  {
    id: 'auto', name: 'Macchinina', sub: 'Quattro ruote, e poi ci sali e guidi', level: 'Per cominciare',
    parts: car(),
    then: [
      ['Premi P per metterla in moto', (c) => c.running],
      ['Guarda la macchinina e premi E per salire', (c) => c.riding],
      ['Guida con W A S D. Con Shift vai a tutta velocità', (c) => c.driven > 260],
    ],
    after: 'Ora cambiala: ogni pezzo si toglie, si sposta e si colora. Nella sfida "Percorso" la guidi sotto tre porte, contro il tempo.',
  },
  {
    id: 'catapulta', name: 'Catapulta', sub: 'Un servo veloce, una trave lunga e una palla', level: 'Facile',
    parts: [
      say(block([0, 0, 8], [3, 3, 6], '#2b2f36'), 'Una base alta, perché la trave deve girare senza toccare terra.'),
      say(servo({ x: 8, z: 40, layer: 4 }), 'Il servo, di fianco alla base.'),
      say(beam({ x: 8, z: 40, layer: 4, angle: 180, holes: 16 }), 'Il braccio: più è lungo, più lancia forte.'),
      say(block([-120, -40, 48], [3, 3, 1], '#f2b51c'), 'Il cucchiaio, in punta.'),
      say(block([-120, -40, 56], [1, 3, 1], '#f2b51c'), 'Un bordo, così la palla non scappa indietro.'),
      say({ type: 'block', toy: 'ball', c: [-112, -40, 56], s: [3, 3, 3], color: '#e8492e', mass: 8, glue: false }, 'E la palla da lanciare.'),
    ],
    glue: [[2, 3]],
    then: [
      ['Premi P per provarla', (c) => c.running],
      ['Tieni premuto Shift e premi {1+}: fuoco!', (c) => c.thrown > 90],
    ],
    after: 'Invio per tirare di nuovo. Prova ad allungare il braccio, e poi vai alla sfida "Lancio lungo".',
  },
  {
    id: 'braccio', name: 'Braccio robot', sub: 'Uno gira, uno alza: la base di ogni robot', level: 'Facile',
    parts: [
      say(block([-24, -56, 8], [7, 5, 1], '#2b2f36'), 'Una base larga, così non si ribalta.'),
      say(servo(V({ model: 'MG996R', x: 8, z: -40, layer: 7, angle: 180 })), 'Il servo grande, che fa girare tutto.'),
      say(block([0, -40, 56], [2, 1, 2], '#f2b51c'), 'La torretta, appoggiata sul suo albero.'),
      say(servo({ n: 'x', x: -40, z: 64, layer: -4, dir: -1 }), 'Un servo piccolo di fianco, che alzerà il braccio.'),
      say(beam({ n: 'x', x: -40, z: 64, layer: -4, angle: 90, holes: 7 }), 'Il braccio.'),
    ],
    then: [
      ['Premi P per provarlo', (c) => c.running],
      ['{1+} e {1-} girano la torretta, {2+} e {2-} muovono il braccio', (c) => c.moved >= 2],
    ],
    after: 'Con una pinza in punta diventa un braccio vero. La sfida "Sul tavolo" chiede proprio questo.',
  },
  {
    id: 'filo', name: 'Gru a filo', sub: 'Un verricello, una puleggia e un filo: alzi una cassa e la sposti', level: 'Per imparare i fili',
    parts: [
      say(block([-24, -56, 8], [7, 5, 1], '#2b2f36'), 'Una base larga, così non si ribalta.'),
      say(servo(V({ model: 'MG996R', x: 8, z: -40, layer: 7, angle: 180 })), 'Il servo grande, che farà girare la gru.'),
      say(block([0, -48, 56], [3, 3, 7], '#f2b51c'), 'La torre, appoggiata sul suo albero.'),
      say(block([0, -48, 112], [12, 3, 1], '#f2b51c'), 'Il braccio, che arriva sopra la cassa.'),
      say(winch({ x: 8, z: 72, layer: 7 }), 'Il verricello: un motore che avvolge un filo.'),
      say(pulley({ x: 80, z: 112, layer: 7 }), 'Una puleggia in punta: lì il filo gira e scende.'),
      say(toyPart('crate', [80, -64, 8]), 'La cassa da alzare, proprio sotto la puleggia.'),
      {
        coll: 'strings', kind: 'string', anchors: [
          { t: 'winch', of: 4, note: 'E ora il filo, tre clic. Il primo sul verricello: è lui che lo tira.' },
          { t: 'pulley', of: 5, sx: 0, sz: 1, note: 'Il secondo sulla puleggia: il filo ci gira attorno.' },
          { t: 'pt', of: 6, p: [8, 8, 20], note: 'Il terzo sulla cassa, e il filo è teso.' },
        ],
      },
    ],
    then: [
      ['Premi P per provarla', (c) => c.running],
      ['Tieni premuto {2+}: il verricello avvolge il filo e la cassa sale', (c) => c.up > 40],
      ['Ora {1+} gira la gru, con la cassa appesa', (c) => c.up > 40 && c.away > 60],
      ['{2-} la fa scendere: posala a terra', (c) => c.landed],
    ],
    after: 'Con la mano (0) i punti del filo si spostano: aggiungi una seconda puleggia e fallo passare anche da lì.',
  },
  {
    id: 'camion', name: 'Camion ribaltabile', sub: 'Lo guidi, poi un pistone alza il cassone e scarica', level: 'Per imparare il pistone',
    parts: tipper(), glue: [[11, 13], [12, 13]], pins: [{ n: 'x', x: -40, z: 48, lo: -1, hi: 1, type: 'hinge' }],
    then: [
      ['Premi P per metterlo in moto', (c) => c.running],
      ['Guarda il camion e premi E per salire', (c) => c.riding],
      ['Tieni premuto {5+}: il pistone alza il cassone e la cassa scivola giù', (c) => c.fell],
    ],
    after: 'Torna a costruire con P, guarda il pistone e premi F: con "Scatta e torna indietro" il cassone scarica di colpo.',
  },
  {
    id: 'gru', name: 'Gru con la calamita', sub: 'La guidi, prendi una cassa, la porti dove vuoi', level: 'La più divertente',
    parts: [...crane(), say(toyPart('crate', [-8, 216, 8]), 'E una cassa da andare a prendere.')], glue: CRANE_GLUE,
    then: [
      ['Premi P per metterla in moto', (c) => c.running],
      ['Guarda la gru e premi E per salire', (c) => c.riding],
      ['Avvicinati alla cassa e premi {m}: la calamita la attira', (c) => c.holding > 0],
      ['Tieni premuto {5+} per alzarla', (c) => c.lift > 22],
      ['Portala dove vuoi, poi {m} la lascia', (c) => c.dropped],
    ],
    after: 'Con K la metti nel garage: la ritrovi in ogni prato e in ogni sfida. In "Consegna" serve proprio lei.',
  },
];

// One machine that wins each challenge: what you see if you ask how it is done.
const mallet = (n) => [
  say(servo(V({ x: 8, z: 8 - n * 8, layer: 4 })), 'Il servo, di fianco alla palla.'),
  say(beam(V({ x: 8, z: 8 - n * 8, layer: 4, angle: 180, holes: n + 1 })), 'La mazza, che passa sopra la palla.'),
  say(block([8 - n * 8, 8 - n * 8, 16], [1, 1, 2], '#2a6fdb'), 'La testa della mazza, appesa in punta: è lei che colpisce.'),
];
export const SOLUTIONS = {
  torre: {
    parts: [say(servo(V({ x: -40, z: 8, layer: 4 })), 'Il servo di fianco alla torre.'), say(beam(V({ x: -40, z: 8, layer: 4, angle: -90, holes: 8 })), 'Una trave lunga sul suo albero.')],
    how: 'Premi P, poi tieni premuto {1-}: la trave spazza via la torre.', drive: [[0.2, [-90]]],
  },
  gol: { parts: mallet(7), pins: [weld('z', -48, -48, 3)], how: 'Premi P, poi Shift e {1+} insieme.', drive: [[0.3, [90]]] },
  alza: {
    parts: [say(servo({ x: 88, z: 16, layer: 1 }), 'Il servo a terra, davanti alla cassa.'), say(beam({ x: 88, z: 16, layer: 1, angle: 180, holes: 10 }), 'La leva, fissata a un foro della cassa.')],
    pins: [weld('y', 16, 16, 0)], glue: [[0, 'G']], how: 'Premi P, poi tieni premuto {1+} finché la cassa supera la linea.', drive: [[0.3, [90]]],
  },
  tavolo: {
    parts: [
      say(servo(V({ model: 'MG996R', x: 8, z: 96, layer: 6 })), 'Il servo grande, dietro la cassa: girerà tutto il braccio.'),
      say(block([8, 96, 48], [2, 1, 1], '#2a6fdb'), 'La torretta sul suo albero.'),
      say(servo({ n: 'x', x: 96, z: 56, layer: 4 }), 'Il servo piccolo, che alza.'),
      say(beam({ n: 'x', x: 96, z: 56, layer: 4, angle: 180, holes: 12 }), 'Il braccio.'),
      say(beam({ n: 'x', x: 8, z: 56, layer: 3, angle: -90, holes: 6 }), 'Una trave che scende fino alla cassa.'),
    ],
    pins: [weld('x', 8, 56, 3), weld('x', 8, 16, 2)],
    how: 'Premi P. {2+} alza la cassa, {1-} gira il braccio sopra il tavolo, {2-} la posa.', drive: [[0.3, [0, 50]], [1, [-90, 50]], [2, [-90, 21]]],
  },
  lancio: {
    parts: [
      say(servo(V({ x: 120, z: -392, layer: 4 })), 'Il servo, lontano dalla palla quanto è lunga la mazza.'),
      say(beam(V({ x: 120, z: -392, layer: 4, angle: -90, holes: 15 })), 'Una mazza lunghissima.'),
      say(block([120, -504, 16], [1, 1, 2], '#2a6fdb'), 'La testa della mazza.'),
    ],
    pins: [weld('z', 120, -504, 3)], how: 'Premi P, poi Shift e {1+} insieme.', drive: [[0.3, [90]]],
  },
  birilli: { parts: [...car(0, -120), ...bumper(0, -120)], how: 'Premi P, sali con E e vai dritto sui birilli con Shift e W.', wheels: true },
  consegna: { parts: crane(0, -200), glue: CRANE_GLUE, how: 'Premi P ed E. Con W vai fino alla cassa, {m} la prende, con S torni indietro fino al verde, {m} la lascia.', wheels: true },
  cima: { parts: car(0, -120), how: 'Premi P, sali con E, poi W: prendi la rampa dritta e lascia andare quando sei in cima.', wheels: true },
  percorso: { parts: car(0, -448), how: 'Premi P, sali con E e guida con W A S D dentro le tre porte.', wheels: true },
};
