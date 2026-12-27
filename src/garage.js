// The garage: your own machines, kept from one meadow to the next. They are saved like the
// projects (in the browser at once, on the server too when there is one) and come out into your hand.
const LS = 'robotbuilder.garage.v1', MAX = 40;
const read = () => { try { const l = JSON.parse(localStorage.getItem(LS) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };

export function createGarage(getStore) {
  let list = read(), synced = false;
  const items = () => list.filter((m) => !m.gone).sort((a, b) => b.made - a.made);
  // of two copies of a machine the newer one counts; a removed one stays as a mark, so it does not come back
  const join = (a, b) => { const by = new Map(); for (const m of [...a, ...b]) if (!by.has(m.id) || by.get(m.id).at < m.at) by.set(m.id, m); return [...by.values()]; };
  const local = () => { try { localStorage.setItem(LS, JSON.stringify(list)); } catch { /* storage blocked */ } };
  // What the server holds is always read before it is written over: another computer may have added machines.
  async function meet(store) {
    if (synced) return;
    list = join(list, await store.loadGarage()); synced = true; local();
  }
  let queue = Promise.resolve();
  function keep() {
    local();
    const store = getStore();
    if (store?.saveGarage) queue = queue.then(() => meet(store)).then(() => store.saveGarage(list)).catch(() => { synced = false; });
  }
  return {
    items,
    // What was saved from another computer. True if something new came in.
    async sync() {
      const store = getStore();
      if (synced || !store?.loadGarage) return false;
      const mark = () => JSON.stringify(items().map((m) => [m.id, m.at])), was = mark(), mine = list.length;
      await meet(store);
      if (mine) keep();
      return mark() !== was;
    },
    // Returns {m, isNew}: the same machine is not kept twice.
    add(doc, name = '') {
      const key = JSON.stringify([doc.parts, doc.pins, doc.glue, doc.strings, doc.pulleys, doc.winches]), old = items().find((m) => JSON.stringify([m.doc.parts, m.doc.pins, m.doc.glue, m.doc.strings, m.doc.pulleys, m.doc.winches]) === key);
      if (old) return { m: old, isNew: false };
      if (items().length >= MAX) return { m: null, isNew: false };
      let n = items().length + 1;
      while (items().some((m) => m.name === `Macchina ${n}`)) n++;
      const now = Date.now(), m = { id: 'g' + now.toString(36) + Math.random().toString(36).slice(2, 5), name: name || `Macchina ${n}`, doc, made: now, at: now };
      list.push(m); keep();
      return { m, isNew: true };
    },
    rename(id, name) { const m = list.find((q) => q.id === id); if (m && name.trim() && m.name !== name.trim()) { m.name = name.trim().slice(0, 40); m.at = Date.now(); keep(); } return m?.name; },
    remove(id) { const i = list.findIndex((q) => q.id === id); if (i >= 0) { list[i] = { id, gone: true, at: Date.now(), made: 0 }; keep(); } },
    restore(m) { const i = list.findIndex((q) => q.id === m.id); list[i < 0 ? list.length : i] = { ...m, at: Date.now() }; keep(); },
  };
}
