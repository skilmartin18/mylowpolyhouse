// Lightweight Home Assistant Lovelace Bridge Card for an always-hosted House & Garden 3D site.
// Zero external dependencies (~3 KB). Embeds the hosted read-only ?embed=1 viewer with full
// interactive 3D orbit, zoom, and pan, and bridges live Home Assistant entity states via postMessage.

const HA_WEATHER_MAP = {
  sunny: 'sunny',
  'clear-night': 'sunny',
  windy: 'sunny',
  partlycloudy: 'cloudy',
  cloudy: 'cloudy',
  fog: 'cloudy',
  'windy-variant': 'cloudy',
  rainy: 'light-rain',
  snowy: 'light-rain',
  'snowy-rainy': 'light-rain',
  pouring: 'heavy-rain',
  hail: 'heavy-rain',
  lightning: 'storm',
  'lightning-rainy': 'storm',
  exceptional: 'storm',
};

function mapWeather(state) {
  return HA_WEATHER_MAP[String(state ?? '').toLowerCase()] ?? 'sunny';
}

function lightLevel(entity) {
  if (!entity || String(entity.state ?? '').toLowerCase() !== 'on') return 0;
  const b = entity.attributes?.brightness;
  return Number.isFinite(b) ? Math.max(0.08, Math.min(1, b / 255)) : 1;
}

const VIEWER_PARK_TTL_MS = 10 * 60 * 1000;
const retainedViewers = new Map();
let cardSequence = 0;

function releaseRetainedViewer(url) {
  const entry = retainedViewers.get(url);
  if (!entry) return;
  retainedViewers.delete(url);
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.frame.onload = null;
  entry.host.remove();
}

function createRetainedViewer(card, url, frame) {
  releaseRetainedViewer(url);
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-1px;top:-1px;width:1px;height:1px;overflow:hidden;opacity:1;pointer-events:auto;z-index:2';
  host.append(frame);
  document.body.append(host);
  const entry = {
    frame, host, url, timer: null, card, parkedAt: Date.now(), session: card._session,
    highestRequestId: card._highestRequestId, completedRequests: new Set(card._completedRequests),
  };
  retainedViewers.set(url, entry);
  return entry;
}

function parkViewer(card, url) {
  const entry = retainedViewers.get(url);
  if (!entry || entry.frame !== card._iframe) return false;
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.card = card;
  entry.session = card._session;
  entry.highestRequestId = card._highestRequestId;
  entry.completedRequests = new Set(card._completedRequests);
  entry.parkedAt = Date.now();
  entry.host.setAttribute('aria-hidden', 'true');
  entry.host.setAttribute('inert', '');
  entry.host.style.cssText = 'position:fixed;left:-1px;top:-1px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1';
  entry.timer = setTimeout(() => {
    if (retainedViewers.get(url) !== entry) return;
    card._debug('viewer-park-expired', { retainedForMs: Date.now() - entry.parkedAt });
    releaseRetainedViewer(url);
  }, VIEWER_PARK_TTL_MS);
  card._debug('viewer-parked', { instanceId: card._instanceId });
  return true;
}

function adoptViewer(card, url) {
  const entry = retainedViewers.get(url);
  if (!entry) return null;
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.timer = null;
  entry.card = card;
  entry.host.removeAttribute('aria-hidden');
  entry.host.removeAttribute('inert');
  entry.host.style.opacity = '1';
  entry.host.style.pointerEvents = 'auto';
  entry.host.style.zIndex = '2';
  card._session = entry.session;
  card._highestRequestId = entry.highestRequestId;
  card._completedRequests = entry.completedRequests;
  card._suspended = true;
  card._debug('viewer-adopted', {
    instanceId: card._instanceId,
    retainedForMs: Date.now() - entry.parkedAt,
  });
  return entry.frame;
}

class HouseModelBridgeCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._config = {};
    this._hass = null;
    this._iframe = null;
    this._iframeReady = false;
    this._boundEntityIds = [];
    this._targetOrigin = null;
    this._onMessage = this._handleMessage.bind(this);
    this._clockTimer = null;
  }

  static getStubConfig() {
    return {
      title: 'House & Garden 3D',
      site_url: 'http://house-model.local:3000',
      default_view: 'inside',
      height: '540px',
      show_controls: true,
      interactive_lights: true,
      weather_entity: 'weather.home',
      season: 'auto',
      lights: {},
      room_sensors: {},
      graphics: {},
    };
  }

  getCardSize() {
    return 8;
  }

  setConfig(config) {
    if (!config || !config.site_url) {
      throw new Error('house-model-bridge-card requires "site_url" (e.g. http://house-model.local:3000)');
    }
    this._config = {
      title: '',
      default_view: 'inside',
      height: '540px',
      show_controls: true,
      interactive_lights: true,
      season: 'auto',
      lights: {},
      room_sensors: {},
      graphics: {},
      ...config,
    };
    const site = new URL(this._config.site_url);
    if (!['http:', 'https:'].includes(site.protocol) || site.username || site.password) {
      throw new Error('site_url must be HTTP(S) without credentials');
    }
    this._targetOrigin = site.origin;
    if (this.isConnected) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._pushState();
  }

  connectedCallback() {
    window.addEventListener('message', this._onMessage);
    this._render();
    this._clockTimer = window.setInterval(() => this._pushState(), 60000);
  }

  disconnectedCallback() {
    window.removeEventListener('message', this._onMessage);
    if (this._clockTimer) {
      window.clearInterval(this._clockTimer);
      this._clockTimer = null;
    }
  }

  _buildEmbedUrl() {
    const base = this._config.site_url.replace(/\/+$/, '');
    const params = new URLSearchParams({
      embed: '1',
      view: this._config.default_view || 'inside',
      controls: this._config.show_controls === false ? '0' : '1',
    });
    if (this._config.title) params.set('title', this._config.title);
    return `${base}/?${params.toString()}`;
  }

  _render() {
    this._iframeReady = false;
    const height = this._config.height || '540px';
    const src = this._buildEmbedUrl();
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card {
          overflow: hidden;
          border-radius: var(--ha-card-border-radius, 12px);
          background: var(--ha-card-background, var(--card-background-color, #f9f8ef));
        }
        iframe {
          display: block;
          width: 100%;
          height: ${height};
          border: 0;
          touch-action: none;
        }
      </style>
      <ha-card>
        <iframe
          src="${src}"
          title="${(this._config.title || 'House & Garden 3D').replace(/"/g, '&quot;')}"
          loading="eager"
          allow="fullscreen"
        ></iframe>
      </ha-card>
    `;
    this._iframe = this.shadowRoot.querySelector('iframe');
  }

  _handleMessage(event) {
    if (!this._iframe || event.source !== this._iframe.contentWindow || event.origin !== this._targetOrigin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ha-ready') {
      this._iframeReady = true;
      this._pushState();
    } else if (msg.type === 'ha-bound-entities' && Array.isArray(msg.entityIds)) {
      this._boundEntityIds = msg.entityIds.filter(id => typeof id === 'string' && id);
      this._pushState();
    } else if (msg.type === 'ha-call-service' && this._hass && this._config.allow_controls === true) {
      if (msg.domain && msg.service) {
        Promise.resolve(this._hass.callService(msg.domain, msg.service, msg.serviceData ?? {}))
          .catch(error => console.error('Home Assistant service failed', error));
      }
    } else if (msg.type === 'ha-toggle-light' && this._config.interactive_lights !== false && this._config.allow_controls === true) {
      const entityId = this._config.lights?.[msg.lightName];
      if (entityId && this._hass) {
        const domain = entityId.split('.')[0] || 'homeassistant';
        Promise.resolve(this._hass.callService(domain, 'toggle', { entity_id: entityId }))
          .catch(error => console.error('Home Assistant service failed', error));
      }
    }
  }
}

  // This subclass deliberately has a distinct constructor from the legacy card.
  class MyLowPolyHouseBridgeCard extends HouseModelBridgeCard {
    constructor() {
      super();
      this._session = null;
      this._retiredSessions = new Set();
      this._subscriptions = new Map();
      this._requests = new Map();
      this._highestRequestId = 0;
      this._completedRequests = new Set();
      this._epoch = 0;
      this._resizeObserver = null;
      this._resizeRequest = null;
      this._disconnectTimer = null;
      this._suspended = false;
      this._instanceId = ++cardSequence;
      this._resizeFrame = () => {
        if (this._resizeRequest !== null) return;
        this._resizeRequest = window.requestAnimationFrame(() => {
          this._resizeRequest = null;
          const entry = retainedViewers.get(this._viewerUrl);
          if (!entry || entry.card !== this) return;
          const viewport = window.visualViewport;
          const cardRect = this.getBoundingClientRect();
          const top = Math.max(0, cardRect.top ?? 0);
          const height = this._config.height === 'auto'
            ? `${Math.max(1, Math.floor((viewport ? viewport.height + viewport.offsetTop : window.innerHeight) - top))}px`
            : this._config.height;
          entry.host.style.left = `${Math.max(0, cardRect.left ?? 0)}px`;
          entry.host.style.top = `${top}px`;
          entry.host.style.width = `${Math.max(1, cardRect.width || window.innerWidth)}px`;
          entry.host.style.height = height;
          entry.host.style.overflow = 'hidden';
          entry.frame.style.width = '100%';
          entry.frame.style.height = '100%';
          this._viewerCard.style.height = height;
        });
      };
    }

    static getStubConfig() {
      return { title: 'mylowpolyhouse', site_url: 'http://house-model.local:3000',
        height: 'auto', allow_controls: false, allow_edit: false };
    }

    setConfig(config) {
      const url = new URL(config?.site_url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('mylowpolyhouse requires an HTTP(S) site_url without credentials');
      }
      super.setConfig({ ...config, height: config.height || 'auto',
        allow_controls: config.allow_controls === true, allow_edit: config.allow_edit === true });
    }

    _buildEmbedUrl() {
      const url = new URL(this._config.site_url);
      url.searchParams.set('embed', '1');
      url.searchParams.set('ha_bridge', '1');
      url.searchParams.set('parent_origin', window.location.origin);
      if (this._config.debug === true || window.__MYLOWPOLYHOUSE_DEBUG__ === true) url.searchParams.set('debug', '1');
      return url.href;
    }

    _debug(event, details = {}) {
      if (this._config.debug !== true && window.__MYLOWPOLYHOUSE_DEBUG__ !== true) return;
      const payload = { event, instanceId: this._instanceId, ...details, at: performance.now() };
      this.dispatchEvent(new CustomEvent('mylowpolyhouse-debug', { detail: payload, bubbles: true, composed: true }));
      console.debug('[mylowpolyhouse]', payload);
    }

    _render() {
      this._stopAutoSize();
      this.style.display = 'block';
      const src = this._buildEmbedUrl();
      let frame = this._iframe && this._viewerUrl === src ? this._iframe : null;
      const parkedEntry = retainedViewers.get(src);
      if (!frame || (parkedEntry?.frame === frame && parkedEntry.timer !== null)) frame = adoptViewer(this, src);
      const reused = Boolean(frame);
      if (!reused) {
        if (this._iframe && this._viewerUrl) releaseRetainedViewer(this._viewerUrl);
        this._resetSession();
        frame = document.createElement('iframe');
        frame.src = src;
        createRetainedViewer(this, src, frame);
      }
      const card = reused ? (this._viewerCard ?? document.createElement('ha-card')) : document.createElement('ha-card');
      card.style.display = 'block';
      card.style.overflow = 'hidden';
      card.style.position = 'relative';
      card.style.border = this._config.height === 'auto' ? '0' : '';
      frame.title = this._config.title || 'mylowpolyhouse';
      frame.style.display = 'block';
      frame.style.width = '100%';
      frame.style.height = this._config.height === 'auto'
        ? 'calc(100dvh - var(--header-height, 56px))' : this._config.height;
      frame.style.border = '0';
      frame.setAttribute('allow', 'fullscreen');
      frame.onload = () => this._debug('iframe-load', { reused });
      card.style.height = this._config.height;
      this.shadowRoot.replaceChildren(card);
      this._iframe = frame;
      this._viewerCard = card;
      this._viewerUrl = src;
      this._debug('render', { reused, srcChanged: !reused });
      window.addEventListener('resize', this._resizeFrame);
      window.addEventListener('scroll', this._resizeFrame, true);
      window.visualViewport?.addEventListener('resize', this._resizeFrame);
      this._resizeObserver = new ResizeObserver(this._resizeFrame);
      this._resizeObserver.observe(this);
      this._resizeFrame();
    }

    _stopAutoSize() {
      window.removeEventListener('resize', this._resizeFrame);
      window.removeEventListener('scroll', this._resizeFrame, true);
      window.visualViewport?.removeEventListener('resize', this._resizeFrame);
      this._resizeObserver?.disconnect();
      this._resizeObserver = null;
      if (this._resizeRequest !== null) window.cancelAnimationFrame(this._resizeRequest);
      this._resizeRequest = null;
    }

    _resetSession() {
      if (this._disconnectTimer !== null) clearTimeout(this._disconnectTimer);
      this._disconnectTimer = null;
      this._suspended = false;
      this._epoch++;
      if (this._session) this._retiredSessions.add(this._session);
      this._session = null;
      for (const sub of this._subscriptions.values()) {
        sub.active = false;
        if (sub.stop) Promise.resolve(sub.stop()).catch(error => this._reportError(error));
      }
      this._subscriptions.clear();
      this._requests.clear();
      this._highestRequestId = 0;
      this._completedRequests.clear();
    }

    _reportError(error) {
      this.dispatchEvent(new CustomEvent('mylowpolyhouse-error', {
        detail: { code: error.code || 'HA_ERROR', message: error.message }, bubbles: true, composed: true,
      }));
    }

    connectedCallback() {
      if (this._disconnectTimer !== null) clearTimeout(this._disconnectTimer);
      this._disconnectTimer = null;
      super.connectedCallback();
      this._debug('connected', { suspended: this._suspended });
      if (this._suspended && this._session) {
        this._suspended = false;
        this._send('event', 'reconnect', { reconnect: true, resumed: true });
      }
    }

    disconnectedCallback() {
      this._stopAutoSize();
      this._debug('disconnected', { sessionActive: Boolean(this._session) });
      if (this._session) this._send('event', 'suspend', { suspended: true });
      this._suspended = true;
      parkViewer(this, this._viewerUrl);
      super.disconnectedCallback();
      if (this._disconnectTimer !== null) clearTimeout(this._disconnectTimer);
      this._disconnectTimer = setTimeout(() => {
        this._disconnectTimer = null;
        if (this.isConnected) return;
        this._epoch++;
        for (const sub of this._subscriptions.values()) {
          sub.active = false;
          if (sub.stop) Promise.resolve(sub.stop()).catch(error => this._reportError(error));
        }
        this._subscriptions.clear();
        this._requests.clear();
      }, 250);
    }

    _status() {
      const hass = this._hass;
      const connected = Boolean(hass && hass.connection?.connected !== false);
      return {
        connected, configured: Boolean(hass), allowEdit: this._config.allow_edit === true,
        context: { timeZone: hass?.config?.time_zone, locale: hass?.locale?.language || hass?.language },
        capabilities: { entities: connected, metadata: Boolean(hass?.callWS),
          services: connected && this._config.allow_controls === true,
          forecast: Boolean(hass?.connection?.subscribeMessage), forecasts: Boolean(hass?.connection?.subscribeMessage),
          allowEdit: this._config.allow_edit === true, statistics: Boolean(hass?.callWS),
          energyPreferences: Boolean(hass?.callWS), moreInfo: connected },
      };
    }

    _send(type, requestId, payload, session = this._session) {
      if (!session || session !== this._session || !this._iframe?.contentWindow) return;
      const message = {
        protocol: 'mylowpolyhouse-ha', version: 1, sessionId: session, type, requestId, payload,
      };
      if (JSON.stringify(message).length > 1024 * 1024) {
        throw Object.assign(new Error('Bridge response exceeds size limit'), { code: 'MESSAGE_TOO_LARGE' });
      }
      this._iframe.contentWindow.postMessage(message, this._targetOrigin);
    }

    _ids(ids) {
      if (!Array.isArray(ids) || ids.length > 10000 ||
          ids.some(id => typeof id !== 'string' || !/^[a-z_][a-z0-9_]*\.[a-z0-9_]+$/.test(id))) {
        throw Object.assign(new Error('Invalid entity IDs'), { code: 'INVALID_ENTITY_IDS' });
      }
      return [...new Set(ids)];
    }

    _entities(filter = {}) {
      if (Array.isArray(filter)) filter = { ids: filter };
      if (typeof filter === 'string') filter = { search: filter };
      const ids = filter.ids ? new Set(this._ids(filter.ids)) : null;
      const domains = filter.domains ? new Set(filter.domains) : null;
      const search = String(filter.search || '').toLowerCase();
      return Object.fromEntries(Object.entries(this._hass?.states || {}).filter(([id, entity]) =>
        (!ids || ids.has(id)) && (!domains || domains.has(id.split('.')[0])) &&
        (!search || `${id} ${entity.attributes?.friendly_name || ''}`.toLowerCase().includes(search))));
    }

    _entityPage(filter, after) {
      if (after != null) this._ids([after]);
      const entities = this._entities(filter);
      const ids = Object.keys(entities).sort().filter(id => after == null || id > after);
      const entries = [];
      const encoder = new TextEncoder();
      let bytes = 0;
      for (const id of ids) {
        const entry = [id, entities[id]];
        const size = encoder.encode(JSON.stringify(entry)).byteLength + 2;
        if (entries.length && bytes + size > 512 * 1024) break;
        if (size > 768 * 1024) {
          throw Object.assign(new Error(`Entity ${id} exceeds the bridge inventory size limit`), { code: 'MESSAGE_TOO_LARGE' });
        }
        entries.push(entry);
        bytes += size;
      }
      return { entities: Object.fromEntries(entries), nextCursor: entries.length < ids.length ? entries.at(-1)[0] : null };
    }

    _pushState() {
      if (!this._subscriptions) return;
      this._send('event', 'connection', { connection: this._status() });
      for (const [subscriptionId, sub] of this._subscriptions) {
        if (sub.ids) this._send('event', subscriptionId, {
          subscriptionId, data: Object.fromEntries((sub.ids.length ? sub.ids : Object.keys(this._hass?.states ?? {})).map(id =>
            [id, this._status().connected ? this._hass?.states?.[id] ?? null : null])),
        });
      }
    }

    async _execute(type, payload) {
      if (type === 'hello' || type === 'status') return this._status();
      if (type === 'unsubscribe') {
        const sub = this._subscriptions.get(payload.subscriptionId);
        if (sub) { sub.active = false; this._subscriptions.delete(payload.subscriptionId); await sub.stop?.(); }
        return { ok: true };
      }
      if (type === 'dispose') {
        for (const sub of this._subscriptions.values()) { sub.active = false; await sub.stop?.(); }
        this._subscriptions.clear();
        return { ok: true };
      }
      if (!this._status().connected) throw Object.assign(new Error('Home Assistant disconnected'), { code: 'DISCONNECTED' });
      const hass = this._hass;
      if (type === 'entities') return payload.paginated
        ? this._entityPage(payload.filter, payload.after) : this._entities(payload.filter);
      if (type === 'subscribeEntities' || type === 'subscribeForecast') {
        const id = payload.subscriptionId;
        if (typeof id !== 'string' || !id || this._subscriptions.has(id) || this._subscriptions.size >= 256) {
          throw Object.assign(new Error('Invalid or duplicate subscription'), { code: 'INVALID_SUBSCRIPTION' });
        }
        const sub = { active: true };
        const session = this._session;
        this._subscriptions.set(id, sub);
        try {
          if (type === 'subscribeEntities') {
            sub.ids = this._ids(payload.ids); this._pushState();
          } else {
            this._ids([payload.id]);
            if (!payload.id.startsWith('weather.') || !['hourly', 'daily', 'twice_daily'].includes(payload.type)) {
              throw Object.assign(new Error('Invalid weather entity or forecast type'), { code: 'INVALID_FORECAST' });
            }
            if (!hass.connection?.subscribeMessage) throw Object.assign(new Error('Forecast subscription unavailable'), { code: 'UNSUPPORTED' });
            sub.stop = await hass.connection.subscribeMessage(event => {
              if (sub.active && session === this._session) this._send('event', id, {
                subscriptionId: id, data: { entityId: payload.id, type: payload.type,
                  forecast: event.forecast ?? [], receivedAt: new Date().toISOString(), ...(event.error ? { error: event.error } : {}) },
              });
            }, { type: 'weather/subscribe_forecast', entity_id: payload.id, forecast_type: payload.type });
            if (!sub.active || session !== this._session) await sub.stop();
          }
          return { subscriptionId: id };
        } catch (error) { this._subscriptions.delete(id); throw error; }
      }
      if (type === 'callService') {
        if (!this._config.allow_controls) throw Object.assign(new Error('Device controls are disabled'), { code: 'READ_ONLY' });
        if (!/^[a-z_][a-z0-9_]*$/.test(payload.domain ?? '') || !/^[a-z_][a-z0-9_]*$/.test(payload.service ?? '') ||
            (payload.serviceData != null && (typeof payload.serviceData !== 'object' || Array.isArray(payload.serviceData)))) {
          throw Object.assign(new Error('Invalid service command'), { code: 'INVALID_SERVICE' });
        }
        await hass.callService(payload.domain, payload.service, payload.serviceData ?? {});
        return { ok: true };
      }
      if (type === 'moreInfo') {
        const id = this._ids([payload.id])[0];
        this.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId: id }, bubbles: true, composed: true }));
        return { ok: true };
      }
      if (!hass.callWS) throw Object.assign(new Error('HA WebSocket unavailable'), { code: 'UNSUPPORTED' });
      if (type === 'metadata') {
        const id = this._ids([payload.id])[0];
        const [registry, devices, areas, services] = await Promise.all([
          hass.callWS({ type: 'config/entity_registry/list' }), hass.callWS({ type: 'config/device_registry/list' }),
          hass.callWS({ type: 'config/area_registry/list' }), hass.callWS({ type: 'get_services' }),
        ]);
        const entry = registry.find(item => item.entity_id === id) ?? null;
        const device = devices.find(item => item.id === entry?.device_id) ?? null;
        return { ...hass.states[id], entity: hass.states[id] ?? null, registry: entry, device,
          area: areas.find(item => item.area_id === (entry?.area_id || device?.area_id)) ?? null,
          services: services[id.split('.')[0]] ?? {},
          supportedFeatures: hass.states[id]?.attributes?.supported_features ?? 0 };
      }
      if (type === 'energyPreferences') return hass.callWS({ type: 'energy/get_prefs' });
      if (type === 'statistics') {
        if (payload.type === 'recorder/list_statistic_ids') {
          return hass.callWS({ type: payload.type, ...(payload.statistic_type ? { statistic_type: payload.statistic_type } : {}) });
        }
        const start = Date.parse(payload.start_time);
        const end = Date.parse(payload.end_time);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 366 * 86400000 ||
            !Array.isArray(payload.statistic_ids) || !payload.statistic_ids.length || payload.statistic_ids.length > 100 ||
            payload.statistic_ids.some(id => typeof id !== 'string' || !id || id.length > 256) ||
            !['5minute', 'hour', 'day', 'week', 'month'].includes(payload.period)) {
          throw Object.assign(new Error('Invalid bounded statistics query'), { code: 'INVALID_STATISTICS' });
        }
        return hass.callWS({ type: 'recorder/statistics_during_period', start_time: payload.start_time,
          end_time: payload.end_time, statistic_ids: payload.statistic_ids, period: payload.period,
          ...(payload.types ? { types: payload.types } : {}), ...(payload.units ? { units: payload.units } : {}) });
      }
      throw Object.assign(new Error('Unsupported bridge operation'), { code: 'UNSUPPORTED' });
    }

    _handleMessage(event) {
      const msg = event.data;
      if (!this._iframe || event.source !== this._iframe.contentWindow || event.origin !== this._targetOrigin ||
          !msg || msg.protocol !== 'mylowpolyhouse-ha' || msg.version !== 1 ||
          typeof msg.sessionId !== 'string' || !msg.sessionId || msg.sessionId.length > 128 ||
          typeof msg.requestId !== 'string' || !msg.requestId || msg.requestId.length > 128 ||
          typeof msg.type !== 'string' || !msg.payload || typeof msg.payload !== 'object' || Array.isArray(msg.payload)) return;
      try { if (JSON.stringify(msg).length > 1024 * 1024) return; } catch { return; }
      if (msg.type === 'hello') {
        if (this._retiredSessions.has(msg.sessionId)) return;
          if (this._session && this._session !== msg.sessionId) this._resetSession();
        this._session = msg.sessionId;
        const retained = retainedViewers.get(this._viewerUrl);
        if (retained?.frame === this._iframe) retained.session = msg.sessionId;
        this._debug('bridge-hello', { adopted: this._suspended });
      }
      if (this._session !== msg.sessionId) return;
      const requestNumber = Number(msg.requestId);
      if (!/^[1-9]\d*$/.test(msg.requestId) || !Number.isSafeInteger(requestNumber)) return;
      if (!this._requests.has(msg.requestId)) {
        if (requestNumber <= this._highestRequestId) return;
        this._highestRequestId = requestNumber;
      }
      while (this._completedRequests.size > 256) {
        const oldest = this._completedRequests.values().next().value;
        this._completedRequests.delete(oldest); this._requests.delete(oldest);
      }
      if (this._requests.size - this._completedRequests.size >= 128 && !this._requests.has(msg.requestId)) {
        this._send('result', msg.requestId, { error: { code: 'SESSION_LIMIT', message: 'Start a new bridge session' } });
        return;
      }
      const epoch = this._epoch;
      const session = this._session;
      if (!this._requests.has(msg.requestId)) {
        let timer;
        const operation = Promise.race([
          Promise.resolve().then(() => this._execute(msg.type, msg.payload)),
          new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Object.assign(new Error('HA request timed out'), { code: 'TIMEOUT' })), 12000);
          }),
        ]).finally(() => clearTimeout(timer)).then(result => ({ result }), error => ({ error: {
          code: error.code || 'HA_ERROR', message: error.message || 'HA request failed',
        } }));
        this._requests.set(msg.requestId, operation);
      }
      this._requests.get(msg.requestId).then(payload => {
        if (epoch !== this._epoch) return;
        this._completedRequests.add(msg.requestId);
        if (payload.error?.code === 'TIMEOUT' && msg.payload.subscriptionId) {
          const sub = this._subscriptions.get(msg.payload.subscriptionId);
          if (sub) {
            sub.active = false;
            this._subscriptions.delete(msg.payload.subscriptionId);
            if (sub.stop) Promise.resolve(sub.stop()).catch(error => this._reportError(error));
          }
        }
        try { this._send('result', msg.requestId, payload, session); }
        catch (error) { this._send('result', msg.requestId, { error: { code: error.code, message: error.message } }, session); }
        if (msg.type === 'dispose') this._resetSession();
      }).catch(error => this._reportError(error));
    }
  }

  if (typeof customElements !== 'undefined' && !customElements.get('mylowpolyhouse-bridge-card')) {
    customElements.define('mylowpolyhouse-bridge-card', MyLowPolyHouseBridgeCard);
  }

class LegacyHouseModelBridgeCard extends MyLowPolyHouseBridgeCard {
  _handleMessage(event) {
    if (event.data?.protocol !== undefined) super._handleMessage(event);
    else HouseModelBridgeCard.prototype._handleMessage.call(this, event);
  }

  _pushState() {
    super._pushState();
    if (!this._iframeReady || !this._iframe?.contentWindow) return;
    const hass = this._hass;
    const cfg = this._config;
    const now = new Date();

    const lat = Number.isFinite(cfg.latitude) ? cfg.latitude : hass?.config?.latitude;
    const lon = Number.isFinite(cfg.longitude) ? cfg.longitude : hass?.config?.longitude;
    let weather = 'sunny';
    let haWeather = null;
    const states = hass?.states ?? {};
    const weatherEntity = cfg.weather_entity
      ? states[cfg.weather_entity]
      : (states['weather.openweathermap'] ?? Object.values(states).find(s => s?.entity_id?.startsWith('weather.')));
    const numSensor = id => {
      const n = Number(states[id]?.state);
      return Number.isFinite(n) ? n : null;
    };
    const strSensor = id => {
      const s = states[id]?.state;
      return s && s !== 'unknown' && s !== 'unavailable' ? String(s) : null;
    };
    if (weatherEntity || states['sensor.openweathermap_temperature']) {
      const owmCond = weatherEntity?.state ?? strSensor('sensor.openweathermap_condition') ?? 'sunny';
      const rainIntensity = numSensor('sensor.openweathermap_rain_intensity');
      const cloudCoverage = numSensor('sensor.openweathermap_cloud_coverage');
      weather = mapWeather(owmCond);
      if (weather !== 'storm' && Number.isFinite(rainIntensity) && rainIntensity > 0) {
        weather = rainIntensity >= 4 ? 'heavy-rain' : 'light-rain';
      } else if (weather === 'sunny' && Number.isFinite(cloudCoverage) && cloudCoverage >= 55) {
        weather = 'cloudy';
      }
      const fc = Array.isArray(weatherEntity?.attributes?.forecast) ? weatherEntity.attributes.forecast : [];
      const todayFc = fc[0] ?? null;
      haWeather = {
        entityId: weatherEntity?.entity_id ?? 'weather.openweathermap',
        friendlyName: weatherEntity?.attributes?.friendly_name ?? 'OpenWeatherMap',
        state: owmCond,
        description: strSensor('sensor.openweathermap_weather'),
        temperature: numSensor('sensor.openweathermap_temperature') ?? weatherEntity?.attributes?.temperature ?? null,
        apparentTemperature: numSensor('sensor.openweathermap_apparent_temperature'),
        unit: states['sensor.openweathermap_temperature']?.attributes?.unit_of_measurement ?? weatherEntity?.attributes?.temperature_unit ?? '°C',
        humidity: numSensor('sensor.openweathermap_humidity') ?? weatherEntity?.attributes?.humidity ?? null,
        cloudCoverage,
        rainIntensity,
        minTemp: todayFc?.templow ?? null,
        maxTemp: todayFc?.temperature ?? null,
        forecast: fc.slice(0, 5),
      };
    }
    let hour = now.getHours() + now.getMinutes() / 60;
    if (cfg.time_entity && hass?.states?.[cfg.time_entity]) {
      const m = String(hass.states[cfg.time_entity].state ?? '').match(/(\d{1,2}):(\d{2})/);
      if (m) hour = Number(m[1]) + Number(m[2]) / 60;
    }
    const browserTz = -now.getTimezoneOffset() / 60;
    const tzOffsetHours = Number.isFinite(lon) && Math.abs(lon - browserTz * 15) <= 22.5 ? browserTz : undefined;

    const lights = {};
    for (const [name, entityId] of Object.entries(cfg.lights ?? {})) {
      if (entityId && hass?.states?.[entityId]) {
        lights[name] = lightLevel(hass.states[entityId]);
      }
    }

    const roomBadges = {};
    for (const [roomName, entityId] of Object.entries(cfg.room_sensors ?? {})) {
      const entity = entityId && hass?.states?.[entityId];
      if (!entity || entity.state === 'unknown' || entity.state === 'unavailable') continue;
      const unit = entity.attributes?.unit_of_measurement ?? '';
      roomBadges[roomName] = unit ? `${entity.state}${unit}` : String(entity.state);
    }

    const graphics = {};
    if (cfg.graphics?.delica_present && hass?.states?.[cfg.graphics.delica_present]) {
      const s = String(hass.states[cfg.graphics.delica_present].state ?? '').toLowerCase();
      graphics.delicaPresent = s === 'home' || s === 'on' || s === 'true';
    }

    const entityStates = {};
    const wantedIds = new Set([
      ...this._boundEntityIds,
      ...Object.values(cfg.lights ?? {}),
    ]);
    for (const entityId of wantedIds) {
      if (entityId && hass?.states?.[entityId]) {
        entityStates[entityId] = hass.states[entityId];
      }
    }

    this._iframe.contentWindow.postMessage({
      type: 'ha-state',
      atmosphere: {
        hour,
        weather,
        date: now.toISOString(),
        lat,
        lon,
        season: cfg.season ?? 'auto',
        tzOffsetHours,
      },
      lights,
      entityStates,
      haWeather,
      roomBadges,
      graphics,
    }, this._targetOrigin);
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('house-model-bridge-card')) {
  customElements.define('house-model-bridge-card', LegacyHouseModelBridgeCard);
}

if (typeof window !== 'undefined') {
  window.customCards = window.customCards || [];
  if (!window.customCards.some(c => c.type === 'mylowpolyhouse-bridge-card')) {
    window.customCards.push({ type: 'mylowpolyhouse-bridge-card', name: 'mylowpolyhouse',
      description: 'Hosted house viewer with the current Home Assistant user connection.', preview: false });
  }
  if (!window.customCards.some(c => c.type === 'house-model-bridge-card')) {
    window.customCards.push({
      type: 'house-model-bridge-card',
      name: 'House & Garden 3D (Hosted Bridge)',
      description: 'Interactive read-only 3D card linked to your hosted House & Garden site with live Home Assistant entities.',
      preview: false,
    });
  }
}
