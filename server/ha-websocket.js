const fail = (code, message) => Object.assign(new Error(message), { code });
const ALLOWED = new Set([
  'weather/subscribe_forecast', 'recorder/statistics_during_period',
  'recorder/list_statistic_ids', 'energy/get_prefs',
  'config/entity_registry/list', 'config/device_registry/list', 'config/area_registry/list',
  'get_services', 'get_states',
]);

export function createHaWebSocketClient({
  url, token, WebSocketImpl = globalThis.WebSocket,
  requestTimeoutMs = 15000, reconnectDelayMs = 500, maxReconnectDelayMs = 30000,
} = {}) {
  if (!WebSocketImpl) throw fail('UNSUPPORTED', 'This Node runtime lacks WebSocket');
  const endpoint = new URL(url);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw fail('INVALID_URL', 'HA URL must be HTTP(S) without credentials');
  }
  endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
  endpoint.pathname = `${endpoint.pathname.replace(/\/$/, '')}/api/websocket`;
  endpoint.search = ''; endpoint.hash = '';
  let socket = null;
  let connecting = null;
  let connected = false;
  let disposed = false;
  let nextId = 0;
  let reconnectTimer = null;
  let retryDelay = reconnectDelayMs;
  const pending = new Map();
  const subscriptions = new Set();
  const events = new Map();

  function rejectPending(error) {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    pending.clear();
  }
  function connect() {
    if (disposed) return Promise.reject(fail('DISPOSED', 'HA client disposed'));
    if (connected) return Promise.resolve();
    if (connecting) return connecting;
    const current = new WebSocketImpl(endpoint.href);
    socket = current;
    connecting = new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        finish(fail('TIMEOUT', 'HA authentication timed out')); current.close();
      }, requestTimeoutMs);
      function finish(error) {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (error) reject(error); else resolve();
      }
      current.addEventListener('message', event => {
        if (socket !== current || disposed) return;
        let msg;
        try { msg = JSON.parse(String(event.data)); }
        catch { finish(fail('INVALID_MESSAGE', 'HA sent invalid JSON')); current.close(); return; }
        if (msg.type === 'auth_required') current.send(JSON.stringify({ type: 'auth', access_token: token }));
        else if (msg.type === 'auth_ok') {
          connected = true; finish();
        } else if (msg.type === 'auth_invalid') {
          finish(fail('UNAUTHORIZED', 'Home Assistant authentication denied')); current.close();
        } else if (msg.type === 'result') {
          const entry = pending.get(msg.id);
          if (!entry) return;
          pending.delete(msg.id); clearTimeout(entry.timer);
          if (msg.success) entry.resolve(msg.result);
          else entry.reject(fail(msg.error?.code ?? 'HA_ERROR', msg.error?.message ?? 'HA command failed'));
        } else if (msg.type === 'event') events.get(msg.id)?.(msg.event);
      });
      current.addEventListener('error', () => {
        finish(fail('CONNECTION_ERROR', 'HA WebSocket connection failed')); current.close();
      });
      current.addEventListener('close', () => {
        if (socket !== current) return;
        connected = false; connecting = null; events.clear();
        const error = fail('DISCONNECTED', 'HA WebSocket disconnected');
        finish(error); rejectPending(error);
        for (const sub of subscriptions) {
          sub.id = null;
          sub.listener({ error: { code: error.code, message: error.message } });
        }
        if (!disposed && subscriptions.size) scheduleReconnect();
      });
    });
    const result = connecting;
    result.then(() => { if (connecting === result) connecting = null; },
      () => { if (connecting === result) connecting = null; });
    return result;
  }
  function scheduleReconnect() {
    if (reconnectTimer || disposed) return;
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      try {
        await connect();
        for (const sub of subscriptions) await startSubscription(sub);
        retryDelay = reconnectDelayMs;
      } catch (error) {
        for (const sub of subscriptions) sub.listener({ error: { code: error.code, message: error.message } });
        retryDelay = Math.min(retryDelay * 2, maxReconnectDelayMs);
        scheduleReconnect();
      }
    }, retryDelay);
  }
  async function send(command, listener) {
    await connect();
    const id = ++nextId;
    if (listener) events.set(id, listener);
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id); events.delete(id);
        if (connected && listener) {
          try { socket.send(JSON.stringify({ id: ++nextId, type: 'unsubscribe_events', subscription: id })); }
          catch (error) { reject(error); return; }
        }
        reject(fail('TIMEOUT', `HA ${command.type} timed out`));
      }, requestTimeoutMs);
      pending.set(id, { resolve, reject, timer });
      try {       try { socket.send(JSON.stringify({ ...command, id })); }
      catch (error) {
        clearTimeout(timer); pending.delete(id); events.delete(id); reject(error);
      } }
      catch (error) { clearTimeout(timer); pending.delete(id); events.delete(id); reject(error); }
    });
    try { return { id, result: await result }; }
    catch (error) { events.delete(id); throw error; }
  }
  function validate(command) {
    if (!command || !ALLOWED.has(command.type)) throw fail('UNSUPPORTED', 'HA WebSocket command is not allowed');
    if (command.type === 'weather/subscribe_forecast' &&
        (!/^weather\.[a-z0-9_]+$/.test(command.entity_id) || !['daily', 'hourly', 'twice_daily'].includes(command.forecast_type))) {
      throw fail('INVALID_FORECAST', 'Invalid weather entity or forecast type');
    }
    if (command.type === 'recorder/statistics_during_period') {
      const start = Date.parse(command.start_time);
      const end = Date.parse(command.end_time);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
          end - start > 366 * 86400000 || !Array.isArray(command.statistic_ids) ||
          !command.statistic_ids.length || command.statistic_ids.length > 100 ||
          command.statistic_ids.some(id => typeof id !== 'string' || !id || id.length > 256) ||
          !['5minute', 'hour', 'day', 'week', 'month'].includes(command.period)) {
        throw fail('INVALID_STATISTICS', 'Statistics require bounded dates, IDs, and a supported period');
      }
    }
    return command;
  }
  async function startSubscription(sub) {
    if (!sub.active || sub.id !== null) return;
    const { id } = await send(sub.command, event => { if (sub.active) sub.listener(event); });
    if (!sub.active) {
      events.delete(id);
      if (connected) await send({ type: 'unsubscribe_events', subscription: id });
    } else sub.id = id;
  }
  const client = {
    async request(command) { return (await send(validate(command))).result; },
    async subscribe(command, listener) {
      const sub = { command: validate(command), listener, id: null, active: true };
      subscriptions.add(sub);
      try { await startSubscription(sub); }
      catch (error) { subscriptions.delete(sub); throw error; }
      return async () => {
        sub.active = false; subscriptions.delete(sub);
        if (sub.id !== null) {
          events.delete(sub.id);
          if (connected) await send({ type: 'unsubscribe_events', subscription: sub.id });
        }
        if (!subscriptions.size) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      };
    },
    async getForecast(entityId, type) {
      validate({ type: 'weather/subscribe_forecast', entity_id: entityId, forecast_type: type });
      let resolveEvent;
      let rejectEvent;
      const first = new Promise((resolve, reject) => { resolveEvent = resolve; rejectEvent = reject; });
      const timer = setTimeout(() => rejectEvent(fail('TIMEOUT', 'HA forecast timed out')), requestTimeoutMs);
      let stop;
      first.catch(() => {});
      try {
        stop = await client.subscribe({ type: 'weather/subscribe_forecast', entity_id: entityId, forecast_type: type },
          event => event.error ? rejectEvent(fail(event.error.code, event.error.message)) : resolveEvent(event));
        return await first;
      } finally { clearTimeout(timer); await stop?.(); }
    },
    getStatistics(query) {
      return client.request({ ...query, type: query.type === 'recorder/list_statistic_ids' ? query.type : 'recorder/statistics_during_period' });
    },
    getEnergyPreferences: () => client.request({ type: 'energy/get_prefs' }),
    async getEntityMetadata(id) {
      if (typeof id !== 'string' || !/^[a-z_][a-z0-9_]*\.[a-z0-9_]+$/.test(id)) throw fail('INVALID_ENTITY', 'Invalid entity ID');
      const [registry, devices, areas, services, states] = await Promise.all([
        client.request({ type: 'config/entity_registry/list' }), client.request({ type: 'config/device_registry/list' }),
        client.request({ type: 'config/area_registry/list' }), client.request({ type: 'get_services' }), client.request({ type: 'get_states' }),
      ]);
      const entry = registry.find(entity => entity.entity_id === id) ?? null;
      const entity = states.find(entity => entity.entity_id === id) ?? null;
      const device = devices.find(device => device.id === entry?.device_id) ?? null;
      return { ...entity, entity, registry: entry, device,
        area: areas.find(area => area.area_id === (entry?.area_id || device?.area_id)) ?? null,
        services: services[id.split('.')[0]] ?? {}, supportedFeatures: entity?.attributes?.supported_features ?? 0 };
    },
    async getConnectionStatus() {
      await connect();
      return { connected, status: connected ? 'connected' : 'disconnected', configured: true, capabilities: {
        entities: true, metadata: true, services: true, forecast: true,
        forecasts: true, statistics: true, energyPreferences: true, moreInfo: false, allowEdit: false,
      } };
    },
    dispose() {
      disposed = true; connected = false; clearTimeout(reconnectTimer);
      subscriptions.clear(); events.clear(); rejectPending(fail('DISPOSED', 'HA client disposed')); socket?.close();
    },
  };
  return client;
}

export function createHaWebSocketRoutes({ readConfig, isAuthorized, WebSocketImpl = globalThis.WebSocket,
  clientFactory = options => createHaWebSocketClient(options),
} = {}) {
  if (typeof readConfig !== 'function' || typeof isAuthorized !== 'function') {
    throw new Error('HA WebSocket routes require readConfig and isAuthorized');
  }
  let client = null;
  let configKey = null;
  let disposed = false;
  async function currentClient() {
    if (disposed) throw fail('DISPOSED', 'HA routes disposed');
    const config = await readConfig();
    const key = config?.url && config?.token ? JSON.stringify([config.url, config.token]) : null;
    if (key !== configKey) {
      client?.dispose();
      client = key ? clientFactory({ url: config.url, token: config.token, WebSocketImpl }) : null;
      configKey = key;
    }
    return client;
  }
  function json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }
  async function body(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 65536) throw fail('PAYLOAD_TOO_LARGE', 'HA request exceeds 64 KB');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw fail('INVALID_JSON', 'Invalid JSON request'); }
  }
  const handle = async (req, res, url = new URL(req.url, 'http://localhost')) => {
    const path = url.pathname;
    if (!['/api/ha/status', '/api/ha/connection', '/api/ha/metadata', '/api/ha/ws', '/api/ha/forecast'].includes(path)) return false;
    if (!isAuthorized(req)) { json(res, 401, { code: 'UNAUTHORIZED', error: 'Unauthorized' }); return true; }
    if ((path === '/api/ha/ws' && req.method !== 'POST') || (path !== '/api/ha/ws' && req.method !== 'GET')) {
      json(res, 405, { code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' }); return true;
    }
    try {
      const ha = await currentClient();
      if (!ha) {
        if (path === '/api/ha/status' || path === '/api/ha/connection') {
          json(res, 200, { configured: false, connected: false, status: 'unconfigured',
            capabilities: { entities: false, metadata: false, services: false, forecast: false, forecasts: false,
              statistics: false, energyPreferences: false, moreInfo: false, allowEdit: false } });
        } else json(res, 503, { code: 'NOT_CONFIGURED', error: 'Home Assistant is not configured' });
        return true;
      }
      if (path === '/api/ha/status' || path === '/api/ha/connection') json(res, 200, await ha.getConnectionStatus());
      else if (path === '/api/ha/metadata') json(res, 200, await ha.getEntityMetadata(url.searchParams.get('id')));
      else {
        const command = path === '/api/ha/ws' ? await body(req) : {
          type: 'weather/subscribe_forecast', entity_id: url.searchParams.get('entity'), forecast_type: url.searchParams.get('type'),
        };
        const result = command?.type === 'weather/subscribe_forecast'
          ? await ha.getForecast(command.entity_id, command.forecast_type) : await ha.request(command);
        json(res, 200, { result });
      }
    } catch (error) {
      const status = error.code === 'UNAUTHORIZED' ? 403 : error.code === 'PAYLOAD_TOO_LARGE' ? 413
        : /^(INVALID_|UNSUPPORTED)/.test(error.code ?? '') ? 400 : error.code === 'TIMEOUT' ? 504 : 502;
      json(res, status, { code: error.code || 'HA_ERROR', error: error.message || 'HA request failed' });
    }
    return true;
  };
  handle.dispose = () => { disposed = true; client?.dispose(); client = null; configKey = null; };
  return handle;
}
