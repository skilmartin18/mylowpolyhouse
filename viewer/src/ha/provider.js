import { envelope, exactOrigin, filterEntities, isEnvelope, providerError, trustedParentOrigin, validateIds, validateService } from './bridge-protocol.js';
import { normalizeEntity } from './entity-store.js';
import { createUuid } from '../lib/uuid.js';

const CAPABILITIES = {
  entities: true, metadata: true, services: true, forecast: true,
  forecasts: true, statistics: true, energyPreferences: true, moreInfo: false, allowEdit: false,
};

export function createServerProvider({
  baseUrl = '', editorToken = '', fetchImpl = globalThis.fetch,
  pollIntervalMs = 5000, forecastPollIntervalMs = 300000, requestTimeoutMs = 15000,
} = {}) {
  const controllers = new Set();
  const stops = new Set();
  let disposed = false;
  const capabilities = { ...CAPABILITIES };
  async function request(path, body) {
    if (disposed) throw providerError('DISPOSED', 'Provider disposed');
    const controller = new AbortController();
    controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, {
        method: body ? 'POST' : 'GET', signal: controller.signal,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(editorToken ? { Authorization: `Bearer ${editorToken}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data = await response.json();
      if (!response.ok || data.error) {
        throw providerError(data.code ?? `HTTP_${response.status}`, data.error?.message ?? data.error ?? 'HA request failed');
      }
      return data;
    } finally { clearTimeout(timer); controllers.delete(controller); }
  }
  function poll(load, listener, unavailable, intervalMs = pollIntervalMs) {
    let active = true;
    let timer;
    let initial = true;
    let delay = intervalMs;
    const stop = () => { active = false; clearTimeout(timer); stops.delete(stop); };
    stops.add(stop);
    async function tick() {
      try {
        const result = await load();
        delay = intervalMs;
        if (active) listener(result);
      } catch (error) {
        if (initial) { stop(); throw error; }
        delay = Math.min(delay * 2, Math.max(intervalMs, 30000));
        if (active) listener(unavailable(error));
      } finally {
        initial = false;
        if (active) timer = setTimeout(() => { void tick(); }, delay);
      }
    }
    return tick().then(() => stop);
  }
  const ws = async command => {
    const data = await request('/api/ha/ws', command);
    return Object.hasOwn(data, 'result') ? data.result : data;
  };
  return {
    capabilities,
    async getConnectionStatus() {
      const status = await request('/api/ha/status');
      for (const key of Object.keys(capabilities)) capabilities[key] = status.capabilities?.[key] === true;
      capabilities.moreInfo = false;
      return status;
    },
    async getEntities(filter = {}) {
      const ids = Array.isArray(filter) ? filter : filter.ids;
      const data = await request(`/api/ha/states${ids ? `?ids=${encodeURIComponent(validateIds(ids).join(','))}` : ''}`);
      if (data.configured === false) throw providerError('NOT_CONFIGURED', 'Home Assistant is not configured');
      return filterEntities(Object.fromEntries(Object.entries(data.states ?? data.entities ?? {})
        .map(([id, entity]) => [id, normalizeEntity(entity, id)])), filter);
    },
    async subscribeEntities(ids, listener) {
      ids = validateIds(ids);
      return poll(async () => {
        const data = await this.getEntities(ids.length ? { ids } : {});
        return ids.length ? Object.fromEntries(ids.map(id => [id, data[id] ?? null])) : data;
      }, listener, () => Object.fromEntries(ids.map(id => [id, null])));
    },
    async getEntityMetadata(id) { return request(`/api/ha/metadata?id=${encodeURIComponent(validateIds([id])[0])}`); },
    callService: async command => request('/api/ha/service', validateService(command)),
    async subscribeForecast(id, type, listener) {
      validateIds([id]);
      if (!['hourly', 'daily', 'twice_daily'].includes(type)) throw providerError('INVALID_FORECAST_TYPE', 'Unsupported forecast type');
      return poll(async () => {
        const data = await ws({ type: 'weather/subscribe_forecast', entity_id: id, forecast_type: type });
        return { entityId: id, type, forecast: data?.forecast ?? data ?? [], receivedAt: new Date().toISOString() };
      }, listener, error => ({ entityId: id, type, forecast: [], error: { code: error.code, message: error.message } }), forecastPollIntervalMs);
    },
    async getStatistics(query = {}) { return ws({ ...query, type: query.type === 'recorder/list_statistic_ids' ? query.type : 'recorder/statistics_during_period' }); },
    getEnergyPreferences: () => ws({ type: 'energy/get_prefs' }),
    async openMoreInfo() { throw providerError('UNSUPPORTED', 'Native More Info requires the Home Assistant bridge'); },
    async dispose() { disposed = true; for (const stop of [...stops]) stop(); for (const controller of controllers) controller.abort(); },
  };
}

export function createBridgeProvider({
  parentOrigin, windowRef = globalThis.window, parentWindow = windowRef?.parent,
  documentRef = windowRef?.document ?? globalThis.document,
  allowedParentOrigins, fetchImpl = globalThis.fetch, baseUrl = '',
  requestTimeoutMs = 15000, sessionId = createUuid(),
} = {}) {
  const referrer = documentRef?.referrer ?? '';
  parentOrigin ??= new URLSearchParams(windowRef?.location?.search ?? '').get('parent_origin')
    ?? (referrer ? new URL(referrer).origin : undefined);
  if (!parentOrigin) {
    throw providerError('PARENT_ORIGIN_REQUIRED', 'Use the mylowpolyhouse bridge card to provide the Home Assistant parent origin. For a plain iframe, remove ?embed=1 from the URL.');
  }
  exactOrigin(parentOrigin);
  if (allowedParentOrigins !== undefined) {
    parentOrigin = trustedParentOrigin({ parentOrigin, referrer, allowedParentOrigins });
  }
  if (!windowRef || !parentWindow || parentWindow === windowRef) throw providerError('NO_PARENT', 'Bridge requires a parent frame');
  const pending = new Map();
  const subscriptions = new Map();
  const lifecycleListeners = new Set();
  const capabilities = Object.fromEntries(Object.keys(CAPABILITIES).map(key => [key, false]));
  let sequence = 0;
  let disposed = false;
  let bridgeConnected = true;
  let parentAuthorized = allowedParentOrigins !== undefined;
  function request(type, payload = {}) {
    if (disposed) return Promise.reject(providerError('DISPOSED', 'Provider disposed'));
    const requestId = String(++sequence);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(providerError('TIMEOUT', `Bridge ${type} timed out`));
      }, requestTimeoutMs);
      pending.set(requestId, { resolve, reject, timer });
      const message = envelope(sessionId, type, requestId, payload);
      try {
        if (!isEnvelope(message)) throw providerError('INVALID_MESSAGE', 'Invalid or oversized bridge request');
        parentWindow.postMessage(message, parentOrigin);
      } catch (error) {
        clearTimeout(timer); pending.delete(requestId); reject(error);
      }
    });
  }
  function onMessage(event) {
    const msg = event.data;
    if (event.source !== parentWindow || event.origin !== parentOrigin || !isEnvelope(msg) || msg.sessionId !== sessionId) return;
    if (msg.type === 'event') {
      if (msg.payload.suspended === true) {
        for (const listener of lifecycleListeners) listener({ suspended: true });
        return;
      }
      if (msg.payload.reconnect === true && parentAuthorized && !disposed) {
        for (const listener of lifecycleListeners) listener({ suspended: false });
        ready = handshake().then(async status => {
          for (const [subscriptionId, subscription] of subscriptions) {
            if (!subscriptions.has(subscriptionId)) continue;
            await request(subscription.type, { ...subscription.payload, subscriptionId });
          }
          return status;
        });
        ready.catch(() => {});
        return;
      }
      if (msg.payload.connection?.connected === false) {
        bridgeConnected = false;
        for (const entry of subscriptions.values()) if (entry.type === 'subscribeEntities') {
          entry.listener(Object.fromEntries(entry.ids.map(id => [id, null])));
        }
      } else if (msg.payload.connection?.connected === true) bridgeConnected = true;
      const subscription = subscriptions.get(msg.payload.subscriptionId);
      if (subscription) subscription.listener(subscription.type === 'subscribeEntities'
        ? bridgeConnected ? Object.fromEntries(Object.entries(msg.payload.data ?? {}).map(([id, entity]) => [id, normalizeEntity(entity, id)])) : null
        : msg.payload.data);
      return;
    }
    if (msg.type !== 'result') return;
    const entry = pending.get(msg.requestId);
    if (!entry) return;
    clearTimeout(entry.timer); pending.delete(msg.requestId);
    if (msg.payload.error) entry.reject(providerError(msg.payload.error.code ?? 'HA_ERROR', msg.payload.error.message));
    else entry.resolve(msg.payload.result);
  }
  windowRef.addEventListener('message', onMessage);
  function handshake() {
    return request('hello').then(status => {
      for (const key of Object.keys(capabilities)) capabilities[key] = status.capabilities?.[key] === true;
      bridgeConnected = status.connected === true;
      return status;
    });
  }
  async function authorizeParent() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/health`, { signal: controller.signal });
      if (!response.ok) throw providerError('HEALTH_FAILED', `Server health returned HTTP ${response.status}`);
      const health = await response.json();
      parentOrigin = trustedParentOrigin({ parentOrigin, referrer, allowedParentOrigins: health.allowedParentOrigins });
      parentAuthorized = true;
    } finally { clearTimeout(timer); }
  }
  let ready = allowedParentOrigins === undefined ? authorizeParent().then(handshake) : handshake();
  // Public methods observe handshake failures; initialization must not cause an unhandled rejection.
  ready.catch(() => {});
  const invoke = async (type, payload) => {
    try { await ready; }
    catch (error) {
      if (!disposed && parentAuthorized && error.code === 'TIMEOUT') { ready = handshake(); ready.catch(() => {}); }
      throw error;
    }
    return request(type, payload);
  };
  async function subscribe(type, payload, listener) {
    const subscriptionId = `sub-${++sequence}`;
    subscriptions.set(subscriptionId, { type, listener, ids: payload.ids, payload });
    try { await invoke(type, { ...payload, subscriptionId }); }
    catch (error) { subscriptions.delete(subscriptionId); throw error; }
    return async () => {
      subscriptions.delete(subscriptionId);
      if (!disposed) await invoke('unsubscribe', { subscriptionId });
    };
  }
  return {
    capabilities,
    subscribeLifecycle(listener) {
      lifecycleListeners.add(listener);
      return () => lifecycleListeners.delete(listener);
    },
    async getConnectionStatus() {
      const status = await invoke('status');
      for (const key of Object.keys(capabilities)) capabilities[key] = status.capabilities?.[key] === true;
      return { ...status, allowEdit: capabilities.allowEdit };
    },
    async getEntities(filter = {}) {
      const entities = {};
      let after = null;
      do {
        const page = await invoke('entities', { filter, paginated: true, after });
        if (!Object.hasOwn(page, 'nextCursor')) {
          Object.assign(entities, page);
          break;
        }
        if (!page.entities || typeof page.entities !== 'object' || Array.isArray(page.entities)) {
          throw providerError('INVALID_PAGE', 'Bridge inventory page must contain an entity map');
        }
        Object.assign(entities, page.entities);
        const next = page.nextCursor;
        if (next !== null) {
          validateIds([next]);
          if (!Object.hasOwn(page.entities, next) || (after !== null && next <= after)) {
            throw providerError('INVALID_PAGE', 'Bridge inventory cursor did not advance');
          }
        }
        after = next;
      } while (after !== null);
      return Object.fromEntries(Object.entries(entities).map(([id, entity]) => [id, normalizeEntity(entity, id)]));
    },
    async subscribeEntities(ids, listener) {
      ids = validateIds(ids);
      return subscribe('subscribeEntities', { ids }, entities => listener(
        Object.fromEntries(ids.map(id => [id, normalizeEntity(entities?.[id], id)]))));
    },
    async getEntityMetadata(id) { return invoke('metadata', { id: validateIds([id])[0] }); },
    callService: async command => invoke('callService', validateService(command)),
    async subscribeForecast(id, type, listener) {
      if (!['daily', 'hourly', 'twice_daily'].includes(type)) throw providerError('INVALID_FORECAST_TYPE', 'Unsupported forecast type');
      return subscribe('subscribeForecast', { id: validateIds([id])[0], type }, listener);
    },
    getStatistics: query => invoke('statistics', query),
    getEnergyPreferences: () => invoke('energyPreferences'),
    async openMoreInfo(id) { return invoke('moreInfo', { id: validateIds([id])[0] }); },
    async dispose() {
      if (disposed) return;
      try { if (parentAuthorized) parentWindow.postMessage(envelope(sessionId, 'dispose', String(++sequence)), parentOrigin); }
      finally {
        disposed = true;
        for (const listener of lifecycleListeners) listener({ suspended: true });
        lifecycleListeners.clear();
        windowRef.removeEventListener('message', onMessage); subscriptions.clear();
        for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(providerError('DISPOSED', 'Provider disposed')); }
        pending.clear();
      }
    },
  };
}
