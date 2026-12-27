// The playful side of a test in the world: the noise the machine makes, pieces frozen in mid-air,
// and the goal of a challenge with its zone, its clock and the best result so far.
import { THREE } from './scene.js';
import { FLOOR } from './model.js';
import { groundAt } from './terrain.js';
import { challengeById, attempt, starCount } from './challenges.js';
import { createGhost } from './ghost.js';

const LS = 'robotbuilder.challenges';
export const ICE = 0x4ad2ff;

// ---------------------------------------------------------------- noise
// The hum follows how fast the motors turn, the thuds how hard crates and balls are hit.
export function createNoise(context) {
  let hum = null, last = new Map(), quiet = 0, noise = null;
  function start(ac) {
    const o = ac.createOscillator(), o2 = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain();
    o.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 700; g.gain.value = 0;
    o.connect(f); o2.connect(f); f.connect(g); g.connect(ac.destination); o.start(); o2.start();
    return { o, o2, f, g };
  }
  function thud(ac, hit) {
    if (!noise) { noise = ac.createBuffer(1, ac.sampleRate * 0.12, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3; }
    const t = ac.currentTime, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), v = Math.min(0.34, 0.05 + hit * 0.13);
    s.buffer = noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    f.type = 'lowpass'; f.frequency.value = 260 + Math.min(1, hit) * 900;
    g.gain.value = v;
    s.connect(f); f.connect(g); g.connect(ac.destination); s.start(t);
  }
  return {
    // sim is null when no test is running; on: sounds wanted now
    tick(sim, toys, on, speed) {
      const ac = context();
      if (!ac) return;
      let v = on && sim ? sim.motorSpeed() * speed : 0;
      if (v < 0.2) v = 0;
      if (v || hum) {
        hum ||= start(ac);
        const t = ac.currentTime, f = 70 + Math.min(26, v) * 13;
        hum.g.gain.setTargetAtTime(v ? 0.012 + Math.min(1, v / 10) * 0.022 : 0, t, 0.035);
        hum.o.frequency.setTargetAtTime(f, t, 0.03); hum.o2.frequency.setTargetAtTime(f * 1.51, t, 0.03);
      }
      if (!sim) { last.clear(); return; }
      let hit = 0;
      for (const p of toys) {
        const q = sim.bodyPose(p.id), a = last.get(p.id), t = sim.time;
        if (!q || (a && t - a.t < 0.004)) continue;
        const dt = a ? t - a.t : 1, u = a ? q.pos.map((x, k) => (x - a.pos[k]) / dt) : [0, 0, 0];
        // a sudden change of speed that is not just falling
        if (a?.u) hit = Math.max(hit, Math.min(Math.hypot(...u.map((x, k) => x - a.u[k])), Math.hypot(u[0] - a.u[0], u[1] - a.u[1], u[2] - a.u[2] + 9.81 * dt)));
        last.set(p.id, { pos: [...q.pos], t, u: a ? u : null });
      }
      const now = performance.now();
      if (on && hit > 0.16 && now > quiet) { thud(ac, hit); quiet = now + 55; }
    },
  };
}

// ---------------------------------------------------------------- the goal, drawn in the world
function drawZone(c, view) {
  const g = new THREE.Group(), z = c.zone, soft = [], add = (m) => { m.raycast = () => {}; g.add(m); return m; };
  const green = (opacity) => { const m = new THREE.MeshBasicMaterial({ color: 0x35d06f, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }); m.userData.o = opacity; soft.push(m); return m; };
  if (z?.min) {
    const s = z.max.map((v, k) => v - z.min[k]), at = z.min.map((v, k) => v + s[k] / 2), geo = new THREE.BoxGeometry(...s);
    add(new THREE.Mesh(geo, green(z.line ? 0.3 : 0.16))).position.set(...at);
    add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }))).position.set(...at);
  } else if (z?.ring) {
    // the line to beat, and a ring every 25 cm after it, with its distance on a sign
    for (let r = z.ring, i = 0; r <= 1000; r += 250, i++) {
      const m = i ? new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }) : green(0.9);
      const w = i ? 1 : 2.4, q = new THREE.RingGeometry(r - w, r + w, 160, 1, 0, Math.PI);
      add(new THREE.Mesh(q, m)).position.set(z.at[0], z.at[1], FLOOR.z + 0.5);
      for (const a of [Math.PI / 2, Math.PI / 4, (Math.PI * 3) / 4]) {
        const x = z.at[0] + Math.cos(a) * r, y = z.at[1] + Math.sin(a) * r;
        if (groundAt(x, y) > FLOOR.z) continue;
        // a sign that always faces you
        const l = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: view.labelTexture(`${r / 10} cm`), transparent: true })));
        l.scale.set(38, 12, 1); l.position.set(x, y, FLOOR.z + 12);
      }
    }
  }
  // gates: a green curtain in the next one, a number over each
  g.userData.gates = (c.gates || []).map(([x, y], i) => {
    const m = add(new THREE.Mesh(new THREE.PlaneGeometry(184, 64), green(0.34)));
    m.rotation.x = Math.PI / 2; m.position.set(x, y, FLOOR.z + 32);
    const l = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: view.labelTexture(String(i + 1)), transparent: true })));
    l.scale.set(38, 12, 1); l.position.set(x, y, 86);
    return m;
  });
  g.userData.soft = soft;
  return g;
}

// ---------------------------------------------------------------- challenges
const secs = (t) => `${t.toFixed(1).replace('.', ',')} s`, cm = (v) => `${String(v).replace('.', ',')} cm`;
export const starsOf = (c, v) => '★★★☆☆'.slice(3 - starCount(c, v), 6 - starCount(c, v));
export const result = (c, v) => (c.score ? cm(v) : secs(v));

export function createGame({ S, view, panel, moveSet, onWin, onGate = () => {}, say = (t) => t }) {
  const best = (() => { try { return JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch { return {}; } })();
  const root = new THREE.Group(), zone = new THREE.Group(), ghost = createGhost({ S, view, moveSet });
  root.add(zone, ghost.root);
  let shown = null, run = null, html = '', last = null;
  const ready = (c) => c.parts().every((p) => !p.role || S.doc.parts.some((q) => q.role === p.role));
  const game = {
    root, best,
    get now() { const c = challengeById(S.doc.settings?.challenge); return c && ready(c) ? c : null; },
    get running() { return !!run; },
    start() { const c = game.now; run = c ? { c, a: attempt(c, S.doc), won: null } : null; last = null; if (c) ghost.begin(c); },
    stop() { if (run?.won) last = { id: run.c.id, ...run.won }; run = null; ghost.clear(); },
    forget() { last = null; game.hint = ''; },
    hint: '', // how to drive the machine that was shown, if one was
    redraw() { html = ''; },
    // Draws the goal and keeps the score. True while a challenge is open.
    tick(now) {
      const c = game.now;
      if (shown !== (c && c.id)) { shown = c && c.id; zone.traverse((o) => { if (!o.isSprite) o.geometry?.dispose(); }); zone.clear(); if (c) zone.add(drawZone(c, view)); html = ''; }
      if (!c) { run = null; return false; }
      let done = false, body, gate = 0;
      const rec = best[c.id];
      if (run && S.sim) {
        const r = run.a.tick(S.sim.time, (id) => S.sim.bodyPose(id));
        done = r.done; gate = r.gate ?? 0;
        const clock = run.a.clock(S.sim.time);
        ghost.tick(r.won && run.end ? S.sim.time - run.end + run.a.won : clock, clock > 0);
        if (gate !== run.gate) {
          if (run.gate !== undefined) { const d = ghost.mark(clock); if (d !== null) run.split = { d, until: S.sim.time + 2.5 }; if (!r.won) onGate(); }
          run.gate = gate;
        }
        if (r.won) {
          const v = c.score ? r.score : run.won?.v ?? run.a.won, better = rec === undefined || (c.score ? v > rec : v < rec);
          run.won = { v, record: better || !!run.won?.record };
          if (better) { best[c.id] = v; try { localStorage.setItem(LS, JSON.stringify(best)); } catch { /* storage blocked */ } }
          if (r.first) { run.end = S.sim.time; if (better) ghost.keep(); onWin(c); }
          body = wonText(c, run.won) + '<small>Invio per rifarla subito, P per cambiare la macchina. Le altre sfide sono nel menu (Esc).</small>';
        } else {
          const wait = done && c.hold ? `Tienila lì ancora ${secs(Math.max(0, c.hold - r.held))}` : r.text;
          const ahead = run.split && S.sim.time < run.split.until ? `<span class="${run.split.d <= 0 ? 'won' : 'late'}">${run.split.d <= 0 ? 'In vantaggio di' : 'In ritardo di'} ${secs(Math.abs(run.split.d))} sul tuo record</span>` : '';
          body = `<b>${c.name}<em>${secs(clock)}</em></b>${ahead}<span>${wait}</span><i class="wprog"><u style="width:${Math.round(r.p * 100)}%"></u></i>${game.hint ? `<small>${game.hint}</small>` : ''}`;
        }
      } else if (last?.id === c.id) body = wonText(c, last) + '<small>Cambia la macchina e premi P per fare meglio, oppure scegli un\'altra sfida dal menu (Esc).</small>';
      else body = `<b>Sfida: ${c.name}</b><span>${c.goal}</span><small>${c.tip}</small><small>${rec === undefined ? 'P per provarla. H se vuoi vedere una macchina che ci riesce.' : `Il tuo record: ${result(c, rec)} ${starsOf(c, rec)}. ${nextStar(c, rec)}${c.moving ? ' Il fantasma azzurro è il tuo giro migliore.' : ''}`}</small>`;
      body = say(body);
      if (body !== html) { html = body; panel.innerHTML = body; panel.dataset.i = ''; }
      panel.hidden = false;
      const gates = zone.children[0]?.userData.gates || [], at = run ? gate : 0;
      gates.forEach((m, i) => { m.visible = i === at; });
      const pulse = 1 + (done ? 0.8 : 0.18) * Math.sin(now * (done ? 0.012 : 0.003));
      for (const m of zone.children[0]?.userData.soft || []) m.opacity = Math.min(1, m.userData.o * pulse * (done ? 2 : 1));
      return true;
    },
  };
  const nextStar = (c, v) => { const n = starCount(c, v); return n > 2 ? 'Tre stelle, il massimo!' : `Per ${n + 1} stelle: ${c.score ? 'almeno' : 'entro'} ${result(c, c.stars[n - 1])}.`; };
  const wonText = (c, w) => `<b class="won">Sfida vinta: ${result(c, w.v)}<em>${starsOf(c, w.v)}</em></b><span>${w.record ? 'È il tuo record.' : `Il tuo record resta ${result(c, best[c.id])}.`} ${nextStar(c, w.v)}</span>`;
  return game;
}
