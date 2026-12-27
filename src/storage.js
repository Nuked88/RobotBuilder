// Project storage: the page's server-side database when running as a claude.ai Artifact,
// otherwise this browser's localStorage. Same interface either way.

const LS_KEY = 'robotbuilder.projects.v1';
const LS_LAST = 'robotbuilder.last.v1';

function lsRead() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}') || {}; } catch { return {}; }
}
// Returns whether it was really written: a browser with no room left says no.
function lsWrite(all) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(all)); return true; } catch { return false; }
}
const byDate = (a, b) => b.updatedAt - a.updatedAt;
const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function lastProjectId() { try { return localStorage.getItem(LS_LAST); } catch { return null; } }
export function setLastProjectId(id) { try { localStorage.setItem(LS_LAST, id); } catch { /* ignore */ } }

// A store keeps projects in two steps. keep() writes the copy in this browser at once, so closing
// the page loses nothing; push() then brings what was kept to its final place.
// A copy marked `pending` holds changes that the server has not got yet.
class LocalStore {
  constructor() { this.where = 'Salvati solo in questo browser.'; this.remote = false; }
  entries() { return Object.entries(lsRead()).map(([id, p]) => ({ id, name: p.name, updatedAt: p.updatedAt || 0, pending: p.pending, doc: () => p.doc })).sort(byDate); }
  async list() { return this.entries(); }
  async load(id) { const p = lsRead()[id]; return p ? { id, name: p.name, doc: p.doc, updatedAt: p.updatedAt || 0, pending: p.pending } : null; }
  // Returns what push() needs. kept is false if the browser has no room.
  keep(id, name, doc, at = Date.now(), room = false) {
    const all = lsRead();
    all[id] = { name, doc, updatedAt: at, pending: true };
    let kept = lsWrite(all);
    // no room: the copies that are safe on the server can go, oldest first
    if (!kept && room) for (const old of Object.keys(all).filter((k) => k !== id && all[k].pending === false).sort((a, b) => all[a].updatedAt - all[b].updatedAt)) { delete all[old]; if ((kept = lsWrite(all))) break; }
    return { id, name, doc, at, kept };
  }
  async push(it) { if (!it.kept && !this.keep(it.id, it.name, it.doc, it.at).kept) throw Object.assign(new Error('no room'), { code: 'full' }); }
  safe(id, at) { const all = lsRead(); if (all[id]?.updatedAt === at) { all[id].pending = false; lsWrite(all); } }
  async remove(id) { const all = lsRead(); delete all[id]; lsWrite(all); }
}
const GARAGE = 'garage'; // the one document that is not a project

class RemoteStore {
  constructor(db, uid) {
    this.db = db; this.uid = uid; this.remote = true;
    this.where = 'Salvati sul server, legati al tuo account: li ritrovi da qualunque dispositivo.';
    this.local = new LocalStore();
    this.seen = new Map(); // when each project was last saved, by the clock of whoever saved it
  }
  col() { return this.db.collection('data/users/' + this.uid); }
  // What is on the server together with what only this browser has. `behind` are the changes the
  // server never got: the caller sends them. With no network, `offline` and the copies of this browser.
  async list() {
    let snap;
    try { snap = await withTimeout(this.col().get(), 10000); } catch { return Object.assign(this.local.entries(), { offline: true, behind: [] }); }
    const out = new Map(), behind = [];
    for (const d of snap.docs) {
      const v = d.data() || {};
      if (d.id !== GARAGE) { this.seen.set(d.id, v.updatedAt || 0); out.set(d.id, { id: d.id, name: v.name || 'Senza nome', updatedAt: v.updatedAt || 0, doc: () => JSON.parse(v.doc) }); }
    }
    for (const e of this.local.entries()) {
      const there = out.get(e.id);
      if (there ? e.pending === false || e.updatedAt <= there.updatedAt : !e.pending) continue;
      out.set(e.id, e); behind.push({ id: e.id, name: e.name, doc: e.doc(), at: e.updatedAt, kept: true });
    }
    return Object.assign([...out.values()].sort(byDate), { behind });
  }
  async load(id) {
    const mine = await this.local.load(id);
    let s;
    try { s = await withTimeout(this.col().doc(id).get(), 10000); } catch (e) { if (mine) return mine; throw e; }
    if (!s.exists) return mine;
    const d = s.data();
    if (mine && mine.pending !== false && mine.updatedAt > (d.updatedAt || 0)) return mine;
    // both changed, and the other device came last: its version opens, ours stays beside it
    if (mine?.pending && JSON.stringify(mine.doc) !== d.doc) this.local.keep(newId(), mine.name + ' (copia di questo dispositivo)', mine.doc, mine.updatedAt);
    if (mine?.pending) this.local.safe(id, mine.updatedAt);
    this.seen.set(id, d.updatedAt || 0);
    return { id, name: d.name, doc: JSON.parse(d.doc), updatedAt: d.updatedAt || 0 };
  }
  keep(id, name, doc) {
    const at = Math.max(Date.now(), (this.seen.get(id) || 0) + 1); // later than what it replaces, whatever the clocks say
    this.seen.set(id, at);
    return this.local.keep(id, name, doc, at, true);
  }
  async push(it) {
    await withTimeout(this.col().doc(it.id).set({ name: it.name, doc: JSON.stringify(it.doc), updatedAt: it.at }), 15000);
    this.local.safe(it.id, it.at);
  }
  async remove(id) { await withTimeout(this.col().doc(id).delete(), 10000); await this.local.remove(id); }
  async loadGarage() {
    const s = await withTimeout(this.col().doc(GARAGE).get(), 10000);
    return s.exists ? JSON.parse(s.data().doc) : [];
  }
  async saveGarage(list) { await withTimeout(this.col().doc(GARAGE).set({ name: 'Garage', doc: JSON.stringify(list), updatedAt: Date.now() }), 15000); }
}

// Brings kept projects to their place one at a time, always the latest version of each, and tries
// again until they get through. tell(state, times): 'busy', 'saved' or 'failed'.
export function createSaver(tell, wait = 4000) {
  const todo = new Map();
  let store = null, busy = null, timer = 0, fails = 0, now = null;
  async function work() {
    while (todo.size) {
      const [id, it] = todo.entries().next().value;
      todo.delete(id); now = id; tell('busy', fails);
      try { await store.push(it); } catch (e) {
        if (now !== id) continue; // thrown away in the meantime
        if (!todo.has(id)) todo.set(id, it); // last in the row: one that cannot be saved does not hold up the others
        fails++; tell('failed', fails, e);
        timer = setTimeout(run, Math.min(60000, wait * 2 ** (fails - 1)));
        return;
      }
      if (!todo.size) { const was = fails; fails = 0; tell('saved', was); }
    }
  }
  function run() {
    clearTimeout(timer);
    return (busy ||= work().finally(() => { busy = null; now = null; }));
  }
  return {
    get waiting() { return todo.size > 0 || !!busy; },
    use(s) { store = s; },
    put(it) { todo.delete(it.id); todo.set(it.id, it); return run(); },
    // Not to be saved any more: it is being thrown away. Waits for a save already on its way.
    async forget(id) { todo.delete(id); if (now === id) { now = null; await busy; } },
    retry() { if (todo.size) run(); },
  };
}

function withTimeout(p, ms) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
}

export async function openStore() {
  const local = new LocalStore();
  const claude = window.claude;
  if (!claude?.use) return local;
  try {
    const [db, user] = await withTimeout(Promise.all([claude.use('db'), claude.use('user')]), 8000);
    if (!db || !user) return local;
    const uid = await withTimeout(user.id(), 8000);
    if (!uid) return local;
    return new RemoteStore(db, uid);
  } catch {
    return local;
  }
}

// Offer a file to the viewer: the artifact's downloads capability, or a plain link elsewhere.
export async function saveFile(filename, text, mime) {
  const claude = window.claude;
  if (claude?.use) {
    try {
      const dl = await claude.use('downloads');
      if (dl) { await dl.save({ filename, data: new Blob([text], { type: mime }) }); return true; }
    } catch (e) {
      if (e?.code === 'declined') return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return true;
}
