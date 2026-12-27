// "Build with me": the next piece of a machine glows where it goes, with the rest of the machine
// faint around it. One click puts it there. What has been built is read from the design itself,
// so undo, breaking a piece or coming back tomorrow all just work.
import { THREE } from './scene.js';
import { FLOOR, P, fam, isBeam, isServo, holeWorld, solidBox, docBounds, shiftItem, pinMembers, glueLinks, anchorPos, isRod } from './model.js';
import { PLANS, SOLUTIONS, listOf, tied } from './plans.js';
import { stringRoute } from './physics.js';
import { challengeById } from './challenges.js';
import { once } from './shapes.js';
import { Rod, rodAt } from './rods.js';

const near = (a, b) => Math.abs((a || 0) - (b || 0)) < 0.6;
const turnOf = (a) => (((a || 0) % 360) + 360) % 360;
// Everything but the strings, in a box.
const boundsOf = (items) => docBounds({ parts: items.filter((p) => !p.coll), pulleys: items.filter((p) => p.coll === 'pulleys'), winches: items.filter((p) => p.coll === 'winches') });
function same(a, b) {
  if (a.anchors) return a.kind === b.kind && a.anchors.length === b.anchors.length && a.anchors.every((x, i) => (x.id ?? x.part) !== undefined && (x.id ?? x.part) === (b.anchors[i].id ?? b.anchors[i].part));
  if (a.coll) return fam(a) === fam(b) && near(a.x, b.x) && near(a.z, b.z) && a.layer === b.layer && (a.coll === 'winches' || a.r === b.r);
  if (a.type !== b.type) return false;
  if (a.c) return !!b.c && a.c.every((v, k) => near(v, b.c[k])) && a.s.every((v, k) => v === b.s[k]) && !!a.wheel === !!b.wheel && !!a.gear === !!b.gear && a.toy === b.toy && !!a.magnet === !!b.magnet && !!a.ramp === !!b.ramp;
  return fam(a) === fam(b) && near(a.x, b.x) && near(a.z, b.z) && near(a.layer, b.layer) && near(turnOf(a.angle), turnOf(b.angle)) && a.holes === b.holes && a.model === b.model && (a.dir || 1) === (b.dir || 1);
}
const planOf = (id) => {
  if (!id) return null;
  if (!id.startsWith('sfida:')) return PLANS.find((p) => p.id === id) || null;
  const c = challengeById(id.slice(6)), s = c && SOLUTIONS[c.id];
  return s ? { id, name: 'Una soluzione', ...s, then: [] } : null;
};
// What to hold in your hand to place a piece.
export const itemFor = (p) => (p.coll === 'winches' ? 'winch' : p.coll === 'pulleys' ? 'pulley:' + p.r : p.coll === 'strings' ? p.kind : p.toy ? 'toy:' + p.toy : p.magnet ? 'magnet' : p.ramp ? 'ramp' : p.gear ? 'gear:' + Math.max(...p.s) : p.wheel ? 'rim:' + Math.max(...p.s) : p.type === 'block' ? 'block:' + p.color : isServo(p) ? 'servo:' + p.model : 'beam');

export function createGuide({ S, view, pushUndo, commit }) {
  const root = new THREE.Group(), cache = { key: '', doc: null };
  const now = new THREE.MeshBasicMaterial({ color: 0x0f9dff, transparent: true, opacity: 0.62, depthWrite: false, depthTest: false });
  const later = new THREE.MeshBasicMaterial({ color: 0x8fd4ff, transparent: true, opacity: 0.2, depthWrite: false });
  const line = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false });
  // the marker every game puts over the next thing to do
  const marker = new THREE.Mesh(new THREE.ConeGeometry(4.2, 8, 4), new THREE.MeshBasicMaterial({ color: 0xffd24a, depthTest: false, transparent: true }));
  marker.rotation.x = -Math.PI / 2; marker.renderOrder = 22; marker.raycast = () => {};
  let ghosts = null;
  // a string is tied one point at a time: how many of its points are done
  let knots = 0, knotsFor = -1;
  const guide = {
    root,
    get plan() { return planOf(S.doc.settings?.guide?.id); },
    get open() { return !!guide.plan; },
    // {plan, i, total, next, done}: next is the piece to place, null when they are all there
    state() {
      const g = S.doc.settings?.guide, plan = guide.plan;
      if (!plan) return null;
      const parts = plan.parts.map(({ note, ...p }) => { const o = JSON.parse(JSON.stringify(p)); if (!o.anchors) shiftItem(o, g.at || [0, 0, 0]); return o; });
      const have = [];
      for (const p of parts) { if (p.anchors) p.anchors = tied(p.anchors, have.map((q) => q?.id)); have.push(S.doc[listOf(p)].find((q) => same(p, q)) || null); }
      const i = g.built ? -1 : have.indexOf(null), next = i < 0 ? null : parts[i];
      if (knotsFor !== i || !next?.anchors) { knots = 0; knotsFor = i; }
      return { plan, parts, have, i, total: parts.length, next, knots, note: next?.anchors ? plan.parts[i].anchors[knots].note : i < 0 ? '' : [...plan.parts.slice(0, i + 1)].reverse().find((p) => p.note)?.note || '' };
    },
    begin(id, at = [0, 0, 0]) { (S.doc.settings ||= {}).guide = { id, at }; cache.key = ''; },
    end() { if (S.doc.settings) delete S.doc.settings.guide; cache.key = ''; root.clear(); ghosts = null; },
    // A clear spot for a machine, the nearest to (x, y). Null if the meadow is full.
    spot(id, x, y) {
      const b = boundsOf(planOf(id).parts), taken = S.doc.parts.map((p) => docBounds({ parts: [p], pulleys: [], winches: [] }));
      const mid = [0, 1].map((k) => (b.min[k] + b.max[k]) / 2);
      let best = null;
      for (let dx = -400; dx <= 400; dx += P * 4) for (let dy = -560; dy <= 240; dy += P * 4) {
        const lo = [b.min[0] + dx, b.min[1] + dy], hi = [b.max[0] + dx, b.max[1] + dy];
        if (lo[0] < FLOOR.x0 || hi[0] > FLOOR.x1 || lo[1] < FLOOR.y0 || hi[1] > FLOOR.y1) continue;
        const far = Math.hypot(mid[0] + dx - x, mid[1] + dy - y);
        if (best && far >= best.far) continue;
        if (taken.some((t) => t.min[0] < hi[0] + 28 && t.max[0] > lo[0] - 28 && t.min[1] < hi[1] + 28 && t.max[1] > lo[1] - 28)) continue;
        best = { far, at: [dx, dy, 0] };
      }
      return best && best.at;
    },
    // Box of the whole machine, or of the piece to place now.
    bounds(all = false) {
      const s = guide.state();
      if (!s || (!all && !s.next)) return null;
      if (!all && s.next.anchors) { const p = anchorPos(S.doc, s.next.anchors[knots]), at = [p.x, p.y, p.z]; return { min: at.map((v) => v - 7), max: at.map((v) => v + 7) }; }
      return boundsOf(all ? s.parts : [s.next]);
    },
    // Put the next piece where it goes. Returns {part, moved, last}; moved: something of yours was in the way.
    place() {
      const s = guide.state();
      if (!s?.next) return null;
      const at = ghosts?.at || [0, 0, 0];
      if (s.next.anchors && knots < s.next.anchors.length - 1) { knots++; return { knot: knots, at, i: s.i, total: s.total }; }
      pushUndo();
      if (s.next.coll) {
        const { coll, ...it } = s.next, o = { id: S.doc.nextId++, ...it }, last = !s.have.some((q, k) => !q && k !== s.i);
        S.doc[coll].push(o); knots = 0;
        if (last) S.doc.settings.guide.built = true;
        commit();
        return { part: o, at, last, i: s.i, total: s.total };
      }
      const doc = S.doc, p = s.next, cells = (o) => (isBeam(o) ? Array.from({ length: o.holes }, (_, i) => { const w = holeWorld(o, i); return { min: [w.x - 3, w.y - 3, w.z - 3], max: [w.x + 3, w.y + 3, w.z + 3] }; }) : [solidBox(o)]);
      const mine = cells(p), clash = (o) => cells(o).some((a) => mine.some((b) => a.min.every((v, k) => v < b.max[k] - 0.7 && a.max[k] > b.min[k] + 0.7)));
      const before = doc.parts.length;
      doc.parts = doc.parts.filter((o) => o.fixed || s.have.includes(o) || !clash(o));
      const moved = doc.parts.length < before, o = { id: doc.nextId++, ...p };
      doc.parts.push(o); s.have[s.i] = o;
      // pins and glue, as soon as both ends are there
      const d = S.doc.settings.guide.at || [0, 0, 0];
      for (const q of s.plan.pins || []) {
        const pin = { ...q }; shiftItem(pin, d);
        if (doc.pins.some((x) => fam(x) === fam(pin) && near(x.x, pin.x) && near(x.z, pin.z) && x.lo === pin.lo)) continue;
        if (pinMembers(doc, pin).filter((m) => m.kind === 'part').length > 1) doc.pins.push({ id: doc.nextId++, ...pin });
      }
      for (const [a, b] of s.plan.glue || []) {
        const A = s.have[a], B = b === 'G' ? { id: 'G' } : s.have[b];
        if (A && B && !glueLinks(doc).some(([x, y]) => (x === A.id && y === B.id) || (x === B.id && y === A.id))) (doc.glue ||= []).push([A.id, B.id]);
      }
      const last = !s.have.includes(null);
      if (last) doc.settings.guide.built = true;
      commit();
      return { part: o, at, moved, last, i: s.i, total: s.total };
    },
    // The last point tied comes loose. True if there was one.
    untie() { if (!knots) return false; knots--; return true; },
    // The string being tied: its points so far, then on to where you look. Null if there is none.
    rope() {
      const s = knots && guide.state();
      if (!s?.next?.anchors || !ghosts) return null;
      const cam = view.camera, aim = cam.getWorldDirection(new THREE.Vector3()).multiplyScalar(cam.position.distanceTo(new THREE.Vector3(...ghosts.at))).add(cam.position);
      const list = [...s.next.anchors.slice(0, knots), { t: 'world', p: [aim.x, aim.y, aim.z] }];
      return isRod(s.next) ? rodAt(S.doc, { kind: s.next.kind, anchors: list }) : stringRoute(S.doc, list, s.next.kind);
    },
    tick(t, visible) {
      const s = visible ? guide.state() : null;
      root.visible = !!s?.next;
      if (!s?.next) return s;
      const key = JSON.stringify([s.plan.id, S.doc.settings.guide.at, s.have.map((p) => !!p), knots]);
      if (key !== cache.key) {
        cache.key = key;
        root.clear(); root.add(marker);
        s.parts.forEach((p, k) => {
          const cur = k === s.i;
          if (s.have[k] || (p.anchors && !cur)) return; // a string shows when its turn comes
          const { g, horn } = p.anchors ? { g: knotMesh(p) } : p.coll ? { g: view.wheelMesh({ id: -1, r: p.r }, p.coll === 'winches' ? 'winch' : 'pulley') } : view.partMesh(p);
          if (horn) g.add(horn);
          g.traverse((m) => {
            m.raycast = () => {};
            if (m.isMesh) { m.material = cur ? now : later; m.castShadow = false; m.renderOrder = cur ? 19 : 5; if (m.userData.flat) m.visible = false; }
            else if (m.isLine && !m.userData.keep) m.visible = false;
          });
          if (cur && !p.anchors) { // white edges, seen through whatever is in front
            const own = []; g.traverse((m) => { if (m.isMesh && m.visible) own.push(m); });
            for (const m of own) { const e = new THREE.LineSegments(once('edges ' + m.geometry.uuid, () => new THREE.EdgesGeometry(m.geometry, 30)), line); e.raycast = () => {}; e.renderOrder = 21; m.add(e); }
          }
          if (p.coll) { if (!p.anchors) view.placeWheel(g, p); } else view.placePart(g, p);
          root.add(g);
        });
        const b = guide.bounds();
        ghosts = { at: b.min.map((v, k) => (v + b.max[k]) / 2), top: b.max[2], r: Math.hypot(...b.max.map((v, k) => v - b.min[k])) / 2 };
      }
      const w = 0.5 + 0.5 * Math.sin(t * 0.006);
      now.opacity = 0.34 + 0.28 * w; line.opacity = 0.5 + 0.5 * w;
      marker.position.set(ghosts.at[0], ghosts.at[1], ghosts.top + 9 + w * 4); marker.rotation.y = t * 0.002;
      return s;
    },
    get target() { return root.visible ? ghosts : null; },
  };
  // The rest of the string, and a ball on the point to click.
  function knotMesh(p) {
    const solid = isRod(p) && rodAt(S.doc, p), pts = (!solid && stringRoute(S.doc, p.anchors, p.kind)) || p.anchors.map((a) => anchorPos(S.doc, a)).map((q) => [q.x, q.y, q.z]);
    const g = solid ? new THREE.Group() : view.ropeMesh(pts, 0.7, now), q = anchorPos(S.doc, p.anchors[knots]), ball = new THREE.Mesh(once('knot', () => new THREE.SphereGeometry(4.6, 20, 14)), now);
    const edge = new THREE.LineSegments(once('knot edges', () => new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(5, 0), 1)), line); edge.raycast = () => {}; edge.renderOrder = 21; ball.add(edge); edge.userData.keep = true;
    if (solid) new Rod(g, p.kind, later).lay(...solid.pts, Math.hypot(...solid.pts[0].map((v, k) => v - solid.pts[1][k])), solid.feet);
    ball.position.set(q.x, q.y, q.z); g.add(ball);
    return g;
  }
  return guide;
}
