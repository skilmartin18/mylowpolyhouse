import { validateIds } from './bridge-protocol.js';

export function normalizeEntity(entity, id = entity?.entity_id, receivedAt = new Date().toISOString()) {
  if (!entity) return null;
  const state = String(entity.state ?? 'unknown');
  return {
    ...entity, entity_id: id, state, attributes: { ...entity.attributes },
    available: !['unknown', 'unavailable'].includes(state),
    availability: state === 'unavailable' ? 'unavailable' : state === 'unknown' ? 'unknown' : 'available',
    friendlyName: entity.attributes?.friendly_name ?? id,
    unit: entity.attributes?.unit_of_measurement ?? null,
    last_changed: entity.last_changed ?? null,
    last_updated: entity.last_updated ?? null,
    receivedAt,
  };
}

export function createEntityStore({ provider = null, now = () => new Date().toISOString(),
  schedule = callback => typeof requestAnimationFrame === 'function' ? requestAnimationFrame(callback) : setTimeout(callback, 0),
  cancel = handle => typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(handle) : clearTimeout(handle),
} = {}) {
  let entities = {};
  let connected = false;
  let disposed = false;
  let generation = 0;
  let unsubscribe = null;
  let frame = null;
  const listeners = new Set();
  const snapshot = ids => Object.fromEntries(ids.map(id => [id, entities[id] ? {
    ...entities[id], stale: !connected || entities[id].stale === true,
  } : null]));
  const notify = () => {
    if (frame !== null || disposed) return;
    frame = schedule(() => {
      frame = null;
      for (const entry of listeners) entry.listener(snapshot(entry.ids));
    });
  };
  function replace(next, status = true) {
    if (next === null) {
      connected = false;
      notify();
      return;
    }
    entities = Object.fromEntries(Object.entries(next).map(([id, entity]) =>
      [id, entity == null ? entities[id] ?? null : normalizeEntity(entity, id, now())]));
    connected = status;
    notify();
  }
  async function resubscribe() {
    const current = ++generation;
    const previous = unsubscribe;
    unsubscribe = null;
    await previous?.();
    if (current !== generation || !provider || disposed) return;
    const ids = [...new Set([...listeners].flatMap(entry => entry.ids))];
    if (!ids.length) return;
    try {
      const stop = await provider.subscribeEntities(ids, next => {
        if (current === generation && !disposed) replace(next);
      });
      if (current !== generation || disposed) await stop();
      else unsubscribe = stop;
    } catch (error) {
      if (current === generation) { connected = false; notify(); }
      throw error;
    }
  }
  return {
    getEntities: (ids = Object.keys(entities)) => snapshot(validateIds(ids)),
    getSubscribedEntityIds: () => [...new Set([...listeners].flatMap(entry => entry.ids))],
    replace,
    setConnectionStatus(status) { connected = Boolean(status.connected); notify(); },
    async subscribeEntities(ids, listener) {
      if (disposed) throw new Error('Entity store disposed');
      const entry = { ids: validateIds(ids), listener };
      listeners.add(entry);
      listener(snapshot(entry.ids));
      try { await resubscribe(); }
      catch (error) { listeners.delete(entry); throw error; }
      return async () => { listeners.delete(entry); await resubscribe(); };
    },
    async setProvider(next) {
      ++generation;
      connected = false; entities = {}; notify();
      provider = next;
      await resubscribe();
    },
    async dispose() {
      disposed = true; generation++;
      if (frame !== null) cancel(frame);
      await unsubscribe?.(); unsubscribe = null;
      connected = false; listeners.clear(); entities = {};
    },
  };
}
