import { normalizeEntityStates } from './domain-adapters.js';

export function createEntitySource({ provider, getEntities, onChange, onError }) {
  let states = {};
  let disposed = false;
  let generation = 0;
  let loadGeneration = 0;
  let unsubscribe = null;
  let subscribedIds = [];
  let updateSequence = 0;
  const stateVersions = new Map();
  function report(error) { if (!disposed) onError(error.message ?? String(error)); }
  async function stop() {
    const previous = unsubscribe;
    unsubscribe = null;
    if (previous) {
      try { await previous(); } catch (error) {
        if (disposed) console.error('Entity subscription cleanup failed', error);
        else report(error);
      }
    }
  }
  async function refresh() {
    const current = ++loadGeneration;
    const startedAt = updateSequence;
    try {
      const next = await (getEntities?.() ?? provider?.getEntities?.() ?? {});
      if (disposed || current !== loadGeneration) return;
      const fresh = { ...normalizeEntityStates(next) };
      for (const [id, version] of stateVersions) {
        if (version > startedAt) fresh[id] = states[id];
      }
      states = fresh;
      onChange(states);
    } catch (error) {
      if (!disposed && current === loadGeneration) {
        const ids = subscribedIds.length ? subscribedIds : Object.keys(states);
        const missing = Object.fromEntries(ids.map(id => [id, null]));
        for (const id of ids) stateVersions.set(id, ++updateSequence);
        states = { ...states, ...missing };
        onChange(states, missing);
        report(error);
      }
    }
  }
  async function subscribe(ids) {
    const current = ++generation;
    subscribedIds = [...ids];
    await stop();
    if (disposed || current !== generation || !provider?.subscribeEntities || !ids.length) return;
    try {
      const off = await provider.subscribeEntities(ids, updates => {
        if (disposed || current !== generation) return;
        const snapshot = normalizeEntityStates(updates);
        const next = Object.fromEntries(ids.map(id => [id, snapshot[id] ?? null]));
        for (const id of Object.keys(next)) stateVersions.set(id, ++updateSequence);
        states = { ...states, ...next };
        onChange(states, next);
      });
      if (disposed || current !== generation) await off?.();
      else unsubscribe = off;
    } catch (error) {
      if (!disposed && current === generation) {
        const missing = Object.fromEntries(ids.map(id => [id, null]));
        for (const id of ids) stateVersions.set(id, ++updateSequence);
        states = { ...states, ...missing };
        onChange(states);
        report(error);
      } else if (disposed) console.error('Late entity subscription failed', error);
    }
  }
  return {
    getStates: () => states,
    refresh,
    subscribe,
    update(updates) {
      const next = updates == null ? Object.fromEntries(subscribedIds.map(id => [id, null])) : normalizeEntityStates(updates);
      for (const id of Object.keys(next)) stateVersions.set(id, ++updateSequence);
      states = { ...next };
      onChange(states, next);
    },
    dispose() { disposed = true; ++generation; ++loadGeneration; return stop(); },
  };
}

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  if (tag === 'button') node.type = 'button';
  return node;
}

export function ensureBindingStyles() {
  if (document.getElementById('ha-binding-component-styles')) return;
  const style = element('style');
  style.id = 'ha-binding-component-styles';
  style.textContent = `
    .ha-binding-ui { --binding-ink:var(--ink,#263b2b); --binding-paper:var(--paper,#f9f8ef); --binding-rule:var(--rule,#d6dacb); color:var(--binding-ink); background:var(--binding-paper); font:13px/1.5 system-ui,sans-serif; min-width:0; }
    .ha-binding-ui button,.ha-binding-ui input,.ha-binding-ui select { font:inherit; color:inherit; padding:8px; border:1px solid var(--binding-rule); border-radius:7px; background:white; min-width:0; }
    .ha-binding-ui button { cursor:pointer; min-height:36px; }
    .ha-binding-ui button:hover:not(:disabled) { background:#e9eee2; border-color:#a1b298; }
    .ha-binding-ui :focus-visible { outline:3px solid #527aab; outline-offset:2px; }
    .ha-binding-ui button:disabled { cursor:not-allowed; opacity:.55; }
    .ha-binding-ui [hidden] { display:none!important; }
    .binding-inspector { padding:12px; margin:4px 0 12px; border:1px solid var(--binding-rule); border-radius:10px; }
    .binding-inspector-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; }
    .binding-inspector h3 { margin:0; font-size:.86rem; }
    .binding-inspector .binding-clear { padding:4px 7px; font-size:.7rem; color:var(--danger,#8d2929); }
    .ha-binding-ui .binding-context { margin:6px 0 0; color:var(--muted,#4c594a); font-size:.76rem; overflow-wrap:anywhere; }
    .ha-binding-ui .binding-hint { color:var(--muted,#4c594a); font-size:.73rem; margin:8px 0 0; }
    .ha-binding-ui .binding-rows { display:grid; gap:12px; margin-top:10px; }
    .ha-binding-ui .binding-row { min-width:0; margin:0; padding:10px; border:1px solid var(--binding-rule); border-radius:9px; background:#fff9; }
    .ha-binding-ui .binding-row legend { max-width:100%; padding:0 4px; font-size:.75rem; font-weight:650; overflow-wrap:anywhere; }
    .ha-binding-ui .binding-row > label { display:grid; gap:4px; font-size:.74rem; }
    .ha-binding-ui .binding-row > label input { width:100%; }
    .ha-binding-ui .binding-actions,.ha-binding-ui .binding-roles { display:flex; flex-wrap:wrap; gap:6px; margin:10px 0 0; }
    .ha-binding-ui .binding-actions button { padding:5px 8px; font-size:.71rem; }
    .ha-binding-ui .binding-actions button[aria-pressed="true"] { background:var(--binding-ink); color:white; }
    .ha-binding-ui .binding-roles label { display:inline-flex; align-items:center; gap:5px; padding:4px 7px; background:var(--binding-paper); border:1px solid var(--binding-rule); border-radius:6px; font-size:.7rem; }
    .ha-binding-ui .binding-roles input { width:15px; height:15px; margin:0; accent-color:var(--binding-ink); }
    .ha-binding-ui .binding-status { display:block; margin:2px 0 8px; color:var(--muted,#4c594a); font-size:.72rem; }
    .ha-binding-ui .binding-error { padding:8px; border:1px solid #dbb8ac; border-radius:7px; background:#fff1e9; color:var(--danger,#8d2929); white-space:pre-wrap; overflow-wrap:anywhere; font-size:.74rem; }
    .ha-binding-ui .binding-warning { color:#705115; font-size:.72rem; }
    .ha-binding-ui .binding-error:empty,.ha-binding-ui .binding-warning:empty { display:none; }
    .ha-binding-ui .binding-add { margin-top:12px; }
    .ha-binding-ui.entity-picker { display:flex; align-items:start; flex-wrap:wrap; gap:6px; }
    .ha-binding-ui.entity-picker > input { flex:1 1 140px; width:100%; min-width:0; }
    .ha-binding-ui .entity-picker-clear { flex:0 0 auto; }
    .ha-binding-ui .entity-candidate { flex:1 0 100%; min-width:0; padding:10px; border:1px solid var(--binding-rule); border-radius:8px; }
    .ha-binding-ui .entity-candidate pre { max-height:180px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font-size:.72rem; }
    .ha-binding-ui .entity-picker-list { flex:1 0 100%; width:100%; max-height:220px; overflow:auto; list-style:none; padding:0; margin:0; border:1px solid var(--binding-rule); border-radius:8px; }
    .ha-binding-ui .entity-picker-option button { width:100%; text-align:start; white-space:normal; overflow-wrap:anywhere; }
    .ha-binding-ui .entity-picker-option { padding:8px; cursor:pointer; }
    .ha-binding-ui .entity-picker-option.active { outline:2px solid #8bbaff; outline-offset:-2px; }
    .ha-binding-ui .entity-picker-id { display:block; font-size:12px; opacity:.8; }
    .ha-binding-ui.entity-popup { position:absolute; z-index:100; width:min(360px,90%); max-height:80%; overflow:auto; padding:14px; border:1px solid #8886; border-radius:10px; box-shadow:0 8px 30px #0007; }
    .ha-binding-ui .entity-popup-head { display:flex; justify-content:space-between; gap:8px; }
    .ha-binding-ui .entity-attrs { display:grid; grid-template-columns:auto 1fr; gap:4px 12px; }
    .ha-binding-ui .entity-attrs dd { margin:0; overflow-wrap:anywhere; }
    .ha-binding-ui .entity-control { display:flex; align-items:center; gap:6px; margin:8px 0; }
    .ha-binding-ui .entity-control input,.ha-binding-ui .entity-control select { min-width:0; flex:1; }
  `;
  document.head.append(style);
}
