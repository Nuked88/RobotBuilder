// Playing with your fingers. A stick to walk or drive, a finger dragged on the view to look
// around, a tap where you want to act, a finger held down and dragged to stretch, carry or pull.
// Every other thing a key does becomes a button, and only the ones useful right now are there.

const RULES = [
  [/Cammina con W A S D e guardati attorno col mouse/, 'Cammina con la levetta e trascina il dito per guardarti attorno'],
  [/Posa tre blocchi sul prato col tasto sinistro \(il destro li rompe\)/, 'Posa tre blocchi: tocca il prato. Se tieni premuto e trascini, si allungano'],
  [/Guarda un blocco e premi R per girarlo.*$/, 'Metti il mirino su un blocco e giralo con i bottoni. Con la mano, in fondo alla barra, tienilo premuto e spostalo'],
  [/Prendi il servo \(tasto 5\) e montalo su un blocco/, 'Tocca il servo nella barra, poi un blocco: si monta lì'],
  [/Prendi la trave \(tasto 3\): clic sull'albero del servo, clic dove finisce/, 'Tocca la trave nella barra, poi l\'albero del servo, poi dove finisce'],
  [/La gru è pronta: .*$/, 'La gru è pronta: tocca Prova, poi Sali. La guidi con la levetta.'],
  [/Ti sei ribaltato! .*$/, 'Ti sei ribaltato! Tocca Ricomincia.'],
  [/P torna a costruire, E mostra tutti i pezzi\. Nel menu \(Esc\)/, 'Con Costruisci torni a montare, con Pezzi li vedi tutti. Nel menu'],
  [/Sei a bordo\. Con W A S D guidi/, 'Sei a bordo. Con la levetta guidi'],
  [/Un clic e ce l'hai in mano\. .*$/, 'Tocca un pezzo e ce l\'hai in mano.'],
  [/Il prossimo pezzo va sulla sagoma azzurra: guardala e clicca\./, 'Il prossimo pezzo va sulla sagoma azzurra: toccala.'],
  [/Guarda un pezzo e clicca per prenderlo\./, 'Tocca un pezzo per prenderlo.'],
  [/Guarda un pezzo e premi F per le sue impostazioni\./, 'Metti il mirino su un pezzo e tocca Impostazioni.'],
  [/ti blocchi, H ti mostra una soluzione/, 'ti blocchi, tocca Soluzione'],
  [/costruiscine una, guardala e premi K/, 'costruiscine una, mettile sopra il mirino e tocca Garage'],
  [/Nella prova V (la )?accende/, 'Nella prova il suo bottone $1accende'],
  [/tieni premuto Shift e premi (\S+?):/i, 'accendi Turbo e tocca $1:'], [/poi Shift e (\S+) insieme/, 'poi accendi Turbo e tieni premuto $1'], [/Tieni Shift insieme al tasto del motore/, 'Accendi Turbo mentre tieni premuto il motore'],
  [/con Shift e W/, 'col Turbo'], [/Con Shift/, 'Con Turbo'], [/E Shift dà/, 'E Turbo dà'], [/con un tasto/, 'con un tocco'],
  [/[Pp]remi P ed E\. Con W vai/, 'Tocca Prova, poi Sali. Con la levetta vai'], [/con S torni/, 'poi torni'], [/poi W: /, 'poi avanti: '],
  [/([Gg])uida con W A S D/, '$1uida con la levetta'], [/e premi E per salire/, 'e tocca Sali'], [/sali con E/, 'tocca Sali'],
  [/è pronta: P, poi E per salire e guidare/, 'è pronta: Prova, poi Sali e guidi'], [/ con la mano \(0\)/, ' con la mano'],
  [/P per cambiare/, 'Costruisci per cambiare'], [/P per provarla\. H se vuoi vedere una macchina che ci riesce\./, 'Tocca Prova per vedere come va, o Soluzione se vuoi un aiuto.'],
  [/ ?H (chiude la guida|per nasconderli)\.?/, ''],
  [/Invio per/, 'Ricomincia per'], [/ \(Esc\)/, ''], [/Esc, Sfide/, 'Menu, Sfide'], [/Con K la metti nel garage/, 'Con Garage la tieni da parte'],
  [/\bZ (lo|la|ti)\b/, 'Annulla $1'], [/Premi C per tornare\./, 'Tocca Torna.'], [/guarda quel punto e premi R/, 'mettici il mirino e tocca Gira'],
  [/premi F per cambiarlo/, 'tocca Impostazioni per cambiarlo'], [/ e F per finire|, F per finire/, ', poi Finisci'], [/, R e T lo girano/, ''], [/o T per ribaltarlo/, 'o Ribalta'],
  [/Muovi il mouse: di lato gira, su e giù ribalta/, 'Trascina: di lato gira, su e giù ribalta'],
  [/Premi P/, 'Tocca Prova'], [/premi P/, 'tocca Prova'],
  [/Un tocco: (ora )?guarda un'altra puleggia e clicca/, 'Tocca un\'altra puleggia'], [/Un tocco: (ora )?guarda dove deve (arrivare|passare)( e clicca)?/, 'Tocca dove deve $2'], [/guarda in su per ingrandir/, 'trascina in su per ingrandir'], [/, clic su un altro\./, ', poi un altro.'],
  [/Nella prova \w lo allunga e \w lo accorcia/, 'Nella prova i suoi due bottoni lo allungano e lo accorciano'], [/Con F la fai/, 'Con Impostazioni la fai'],
  [/Torna a costruire con P, guarda (.*?) e premi F/, 'Tocca Costruisci, metti il mirino su $1 e tocca Impostazioni'],
  [/Clicca sulla/, 'Tocca la'], [/Clicca/, 'Tocca'], [/clicca/, 'tocca'], [/Clic per/, 'Tocca per'], [/Clic su/, 'Tocca'], [/tre clic/, 'tre tocchi'], [/Clic/, 'Un tocco'], [/clic/, 'tocco'],
];
export const forTouch = (t) => RULES.reduce((s, [a, b]) => s.replace(a, b), t);

// What a button says, from what the key next to it does.
const NAMES = {
  'torna a costruire': 'Costruisci', 'sali e guida': 'Sali', 'metti nel garage': 'Garage', 'prendi tutta la macchina': 'Prendi tutta', 'accendi la calamita': 'Calamita', 'spegni la calamita': 'Spegni calamita',
  'pezzi e garage': 'Pezzi', veloce: 'Turbo', 'chiudi la guida': 'Chiudi guida', 'toglila dal filo': 'Togli', 'ruota di lato': 'Di lato', 'inclina di poco': 'Inclina', 'finisci qui': 'Finisci', 'tienilo dov\'era e allunga': 'Allunga', allungalo: 'Allunga', 'allunga quello che finisce qui': 'Allunga filo', 'togli l\'ultimo punto': 'Togli punto', 'gira attorno alla puleggia': 'Attorno', 'passa tra le due pulegge': 'In mezzo', 'passa all\'altro capo': 'Altro capo', 'chiudi la cinghia': 'Chiudi cinghia', 'toglila da qui': 'Togli', 'incrocia la cinghia': 'Incrocia', 'puleggia dall\'altra parte': 'Altro lato', 'dall\'altra parte': 'Altro lato',
};
const CODES = { Shift: 'turbo', Spazio: 'Space', Invio: 'Enter', Esc: 'Escape', L: 'left', D: 'right', W: 'wheel' };
const up = (t) => t[0].toUpperCase() + t.slice(1);
// [[key, what it does]] as buttons. Keys that the fingers already do otherwise are left out.
export function buttonsOf(list, withTap = false) {
  return list.filter(([k, t]) => t && !/ /.test(k) && (k !== 'L' || (withTap && !/^guarda /.test(t))) && k !== 'Spazio' && (k !== 'Shift' || t === 'veloce'))
    .map(([k, t]) => `<button data-code="${CODES[k] || 'Key' + k}">${NAMES[t] || up(t.split(',')[0])}</button>`).join('');
}

const HOLD = 340, SLACK = 6;
// on: {press(code), release(code), look(dx, dy), tap(x, y), hold(x, y), move(x, y), drop(), mode(touch), still()}
export function createTouch({ canvas, root, stick, on, active }) {
  const fingers = new Map(); // on the view: at most one looks or holds, the others wait
  let main = null, lever = null;
  const pos = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const state = { stick: { x: 0, y: 0, far: false }, cancel };
  function cancel() {
    if (main?.timer) clearTimeout(main.timer);
    if (main?.held) on.drop();
    main = null; fingers.clear(); lever = null; state.stick.x = state.stick.y = 0; state.stick.far = false; knob(0, 0);
  }
  function knob(x, y) { stick.firstElementChild.style.transform = `translate(${x}px, ${y}px)`; }

  // the last thing you used decides: a finger brings the buttons, a mouse sends them away
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') on.mode(true); else if (e.pointerType === 'mouse') on.mode(false); }, true);
  canvas.addEventListener('touchstart', (e) => { if (active()) e.preventDefault(); }, { passive: false }); // no made-up mouse, no zoom

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !active() || main) return;
    const [x, y] = pos(e);
    canvas.setPointerCapture(e.pointerId);
    const f = (main = { id: e.pointerId, x, y, x0: x, y0: y, looks: false, held: false, timer: 0 });
    // held still for a moment. On a slow phone moves already made may still be waiting: let them in first.
    f.timer = setTimeout(() => requestAnimationFrame(() => setTimeout(() => { if (main !== f || f.looks || !active()) return; f.held = true; on.hold(f.x, f.y); })), HOLD);
  });
  canvas.addEventListener('pointermove', (e) => {
    const f = main;
    if (!f || f.id !== e.pointerId) return;
    const [x, y] = pos(e), dx = x - f.x, dy = y - f.y;
    if (f.held) { f.x = x; f.y = y; on.move(x, y); return; }
    if (!f.looks && Math.hypot(x - f.x0, y - f.y0) > SLACK) { f.looks = true; clearTimeout(f.timer); f.x = x; f.y = y; return; }
    if (f.looks) { f.x = x; f.y = y; on.look(dx, dy); }
  });
  const lift = (e) => {
    const f = main;
    if (!f || f.id !== e.pointerId) return;
    main = null; clearTimeout(f.timer);
    if (f.held) on.drop(); else if (!f.looks && e.type === 'pointerup') on.tap(f.x0, f.y0);
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);

  // the stick: wherever the thumb lands in its corner, that is the centre
  stick.addEventListener('pointerdown', (e) => {
    if (lever) return;
    e.preventDefault(); stick.setPointerCapture(e.pointerId);
    const b = stick.getBoundingClientRect();
    lever = { id: e.pointerId, x: b.left + b.width / 2, y: b.top + b.height / 2, r: b.width * 0.36 };
    push(e);
  });
  function push(e) {
    let x = (e.clientX - lever.x) / lever.r, y = (e.clientY - lever.y) / lever.r;
    const l = Math.hypot(x, y), k = l > 1 ? 1 / l : 1;
    x *= k; y *= k;
    state.stick.far = l > 1.7 && -y > 0.7; // pushed well past the rim, forwards: run
    knob(x * lever.r, y * lever.r);
    const dead = (v) => (Math.abs(v) < 0.18 ? 0 : v);
    state.stick.x = dead(x); state.stick.y = dead(-y);
    on.still();
  }
  stick.addEventListener('pointermove', (e) => { if (lever?.id === e.pointerId) push(e); });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stick.addEventListener(t, (e) => { if (lever?.id === e.pointerId) { lever = null; state.stick.x = state.stick.y = 0; state.stick.far = false; knob(0, 0); } });

  // Buttons: down is the key going down, up is the key coming up, even if the button is redrawn meanwhile.
  const held = new Map();
  root.addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('[data-code], [data-k]');
    if (!b || e.pointerType === 'mouse' || !active()) return;
    e.preventDefault();
    b.releasePointerCapture?.(e.pointerId);
    const code = b.dataset.code || b.dataset.k;
    held.set(e.pointerId, code); on.press(code);
  });
  // what opens under the finger must not get the click that would follow
  root.addEventListener('touchstart', (e) => { if (held.size && e.cancelable) e.preventDefault(); }, { passive: false });
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => { const code = held.get(e.pointerId); if (code === undefined) return; held.delete(e.pointerId); on.release(code); });
  return state;
}
