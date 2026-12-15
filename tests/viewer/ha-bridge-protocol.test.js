import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { envelope } from '../../viewer/src/ha/bridge-protocol.js';
import { createBridgeProvider } from '../../viewer/src/ha/provider.js';

const source = await readFile(new URL('../../homeassistant/house-model-bridge-card.js', import.meta.url), 'utf8');

function fixture(config = {}) {
  const registry = new Map();
  const resizeFrames = new Map();
  const resizeObservers = [];
  const disconnectTimers = new Map();
  let timerSequence = 0;
  let resizeSequence = 0;
  const win = Object.assign(new EventTarget(), {
    location: { origin: 'https://ha.example' }, customCards: [], innerHeight: 900, innerWidth: 1200,
    visualViewport: Object.assign(new EventTarget(), { height: 900, offsetTop: 0 }),
    requestAnimationFrame(callback) { resizeFrames.set(++resizeSequence, callback); return resizeSequence; },
    cancelAnimationFrame(id) { resizeFrames.delete(id); },
    setInterval() { return 1; }, clearInterval() {},
  });
  class ResizeObserver {
    constructor(callback) { this.callback = callback; resizeObservers.push(this); }
    observe(target) { this.target = target; }
    disconnect() { this.target = null; }
  }
  class Element extends EventTarget {
    constructor() { super(); this.style = {}; this.children = []; }
    attachShadow() {
      this.shadowRoot = {
        children: [],
        replaceChildren: (...children) => { this.shadowRoot.children = children; },
      };
    }
    append(...children) {
      for (const child of children) {
        child.parentNode?.removeChild?.(child);
        child.parentNode = this;
        if (!this.children.includes(child)) this.children.push(child);
      }
    }
    removeChild(child) {
      this.children = this.children.filter(item => item !== child);
      child.parentNode = null;
    }
    remove() { this.parentNode?.removeChild?.(this); }
    contains(child) { return this.children.includes(child) || this.children.some(item => item.contains?.(child)); }
    get isConnected() {
      for (let node = this; node; node = node.parentNode) if (node === body) return true;
      return false;
    }
    setAttribute() {}
    removeAttribute() {}
    getBoundingClientRect() { return { top: this.top ?? 56 }; }
  }
  const body = new Element();
  class CustomEvent extends Event {
    constructor(type, options = {}) { super(type, options); this.detail = options.detail; }
  }
  const context = vm.createContext({ HTMLElement: Element, Event, CustomEvent, URL, URLSearchParams, TextEncoder,
    console, setTimeout(callback) { disconnectTimers.set(++timerSequence, callback); return timerSequence; },
    clearTimeout(id) { disconnectTimers.delete(id); }, ResizeObserver, window: win,
    document: { body, createElement: () => new Element() },
    customElements: { get: id => registry.get(id), define: (id, value) => {
      assert.ok(![...registry.values()].includes(value), 'Distinct element constructors'); registry.set(id, value);
    } } });
  vm.runInContext(source, context);
  const Card = registry.get('mylowpolyhouse-bridge-card');
  const card = new Card();
  card.setConfig({ site_url: 'https://site.example', ...config });
  const messages = [];
  const frame = { postMessage: (message, origin) => messages.push({ message, origin }) };
  card._iframe = { contentWindow: frame };
  card._hass = { states: { 'light.test': { entity_id: 'light.test', state: 'on' } }, connection: { connected: true } };
  function send(type, payload = {}, id = String(messages.length + 1), overrides = {}) {
    card._handleMessage({ source: frame, origin: 'https://site.example',
      data: envelope('session', type, id, payload), ...overrides });
  }
  function resize() {
    const callbacks = [...resizeFrames.values()];
    resizeFrames.clear();
    for (const callback of callbacks) callback();
  }
  return { card, registry, messages, send, frame, Card, win, body, resize, resizeFrames, resizeObservers,
    disconnect() { for (const callback of disconnectTimers.values()) callback(); disconnectTimers.clear(); } };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('unchanged viewer URLs reuse iframe and session; URL changes replace them', () => {
  const f = fixture({ height: '540px' });
  f.card._render();
  const frame = f.card._iframe;
  f.card._session = 'existing-session';
  f.card.setConfig({ site_url: 'https://site.example', height: '600px', title: 'Updated house' });
  f.card._render();
  assert.equal(f.card._iframe, frame);
  assert.equal(f.card._session, 'existing-session');
  assert.equal(frame.style.height, '600px');
  assert.equal(frame.title, 'Updated house');
  assert.deepEqual(f.card.shadowRoot.children[0].children, [], 'the persistent portal must remain outside the card shadow root');
  f.card.setConfig({ site_url: 'https://site.example/?project=other', height: '600px' });
  f.card._render();
  assert.notEqual(f.card._iframe, frame);
  assert.equal(f.card._session, null);
  assert.equal(f.card._iframe.src, f.card._buildEmbedUrl());
});

test('brief detach preserves session and long detach cleans subscriptions then signals reconnect', async () => {
  const f = fixture({ height: '540px' });
  f.card._render();
  const iframe = f.card._iframe;
  const messages = [];
  iframe.contentWindow = { postMessage: message => messages.push(message) };
  f.card._session = 'retained-session';
  f.card._highestRequestId = 10;
  let stopped = 0;
  f.card._subscriptions.set('subscription', { active: true, stop: () => { stopped++; } });
  f.card.disconnectedCallback();
  f.card.connectedCallback();
  f.disconnect();
  assert.equal(f.card._iframe, iframe);
  assert.equal(stopped, 0);
  assert.equal(f.card._session, 'retained-session');
  f.card.disconnectedCallback();
  f.disconnect();
  await flush();
  assert.equal(stopped, 1);
  assert.equal(f.card._subscriptions.size, 0);
  f.card.connectedCallback();
  assert.equal(f.card._iframe, iframe);
  assert.equal(f.card._highestRequestId, 10);
  assert.ok(messages.some(message => message.payload.reconnect === true));
  f.card._resetSession();
});

test('a replacement card adopts the parked iframe and resumes its bridge session', () => {
  const f = fixture({ height: '540px' });
  f.card._render();
  const iframe = f.card._iframe;
  const messages = [];
  iframe.contentWindow = { postMessage: message => messages.push(message) };
  f.card._session = 'retained-session';
  f.card._highestRequestId = 10;
  f.card._completedRequests.add('7');
  f.card.disconnectedCallback();

  const replacement = new f.Card();
  replacement.setConfig({ site_url: 'https://site.example', height: '540px' });
  replacement.connectedCallback();

  assert.equal(replacement._iframe, iframe);
  assert.equal(replacement._session, 'retained-session');
  assert.equal(replacement._highestRequestId, 10);
  assert.equal(replacement._completedRequests.has('7'), true);
  assert.ok(messages.some(message => message.payload.suspended === true));
  assert.ok(messages.some(message => message.payload.reconnect === true && message.payload.resumed === true));
  f.disconnect();
});

test('bridge auto height fills the viewport below its actual top and tracks layout and viewport changes', () => {
  const f = fixture();
  assert.equal(f.Card.getStubConfig().height, 'auto');
  assert.equal(f.card._config.height, 'auto');
  f.card._render();
  f.resize();
  const iframe = f.card._iframe;
  const portal = f.body.children.at(-1);
  assert.equal(f.card.style.display, 'block');
  assert.equal(f.card.shadowRoot.children[0].style.border, '0');
  assert.equal(iframe.style.display, 'block');
  assert.equal(iframe.style.height, '100%');
  assert.equal(portal.style.height, '844px');
  f.win.innerHeight = f.win.visualViewport.height = 1200;
  f.win.dispatchEvent(new Event('resize'));
  f.win.dispatchEvent(new Event('resize'));
  assert.equal(f.resizeFrames.size, 1);
  f.resize();
  assert.equal(portal.style.height, '1144px');
  f.card.top = 112;
  f.resizeObservers.at(-1).callback();
  f.resize();
  assert.equal(portal.style.height, '1088px');
  f.win.visualViewport.height = 700;
  f.win.visualViewport.dispatchEvent(new Event('resize'));
  f.resize();
  assert.equal(portal.style.height, '588px');
  f.win.visualViewport = undefined;
  f.card.top = 0;
  f.win.dispatchEvent(new Event('resize'));
  f.resize();
  assert.equal(portal.style.height, '1200px');
  f.card.disconnectedCallback();
});

test('retained iframe provider restores entity subscriptions after a long detach', async () => {
  const f = fixture({ height: '540px' });
  f.card._render();
  const iframe = f.card._iframe;
  const win = new EventTarget();
  const frame = {};
  const parent = { postMessage: data => f.card._handleMessage({ source: frame, origin: 'https://site.example', data }) };
  frame.postMessage = data => {
    const event = new Event('message');
    Object.assign(event, { data, origin: 'https://ha.example', source: parent });
    win.dispatchEvent(event);
  };
  iframe.contentWindow = frame;
  const provider = createBridgeProvider({ windowRef: win, parentWindow: parent,
    parentOrigin: 'https://ha.example', allowedParentOrigins: ['https://ha.example'], sessionId: 'retained' });
  const snapshots = [];
  const lifecycle = [];
  const stopLifecycle = provider.subscribeLifecycle(state => lifecycle.push(state));
  try {
    const stop = await provider.subscribeEntities(['light.test'], state => snapshots.push(state));
    assert.equal(snapshots.at(-1)['light.test'].state, 'on');
    f.card.disconnectedCallback();
    f.disconnect();
    assert.equal(f.card._subscriptions.size, 0);
    f.card._hass.states['light.test'].state = 'off';
    assert.equal(lifecycle.at(-1).suspended, true);
    f.card.connectedCallback();
    await flush();
    assert.equal(lifecycle.at(-1).suspended, false);
    assert.equal(f.card._iframe, iframe);
    assert.equal(f.card._subscriptions.size, 1);
    assert.equal(snapshots.at(-1)['light.test'].state, 'off');
    f.card._hass.states['light.test'].state = 'on';
    f.card._pushState();
    assert.equal(snapshots.at(-1)['light.test'].state, 'on');
    await stop();
  } finally {
    stopLifecycle();
    await provider.dispose();
    f.card.disconnectedCallback();
    f.disconnect();
    f.card._resetSession();
  }
});

test('bridge preserves explicit heights and removes portal positioning work on disconnect', () => {
  const f = fixture({ height: '540px' });
  f.card._render();
  f.resize();
  assert.equal(f.body.children.at(-1).style.height, '540px');
  assert.equal(f.resizeObservers.at(-1).target, f.card);
  f.card.setConfig({ site_url: 'https://site.example', height: 'auto' });
  f.card._render();
  f.resize();
  const autoObserver = f.resizeObservers.at(-1);
  assert.equal(autoObserver.target, f.card);
  f.card.setConfig({ site_url: 'https://site.example', height: 'calc(100vh - 64px)' });
  f.card._render();
  f.resize();
  assert.equal(autoObserver.target, null);
  assert.equal(f.body.children.at(-1).style.height, 'calc(100vh - 64px)');
  f.card.disconnectedCallback();
  assert.equal(f.resizeObservers.at(-1).target, null);
  assert.equal(f.resizeFrames.size, 0);
  f.win.dispatchEvent(new Event('resize'));
  f.win.visualViewport.dispatchEvent(new Event('resize'));
  assert.equal(f.resizeFrames.size, 0);
});

test('real bridge and provider connect without a referrer and page large UTF-8 inventories within each message limit', async () => {
  const f = fixture();
  f.card._hass.states = Object.fromEntries(Array.from({ length: 2000 }, (_, index) => {
    const id = `sensor.fixture_${String(index).padStart(4, '0')}`;
    return [id, { entity_id: id, state: String(index),
      attributes: { friendly_name: `Meter ${index}`, note: '\u2600'.repeat(400) } }];
  }));
  assert.ok(Buffer.byteLength(JSON.stringify(f.card._hass.states)) > 1024 * 1024);
  const win = new EventTarget();
  win.document = { referrer: '' };
  win.location = new URL(f.card._buildEmbedUrl());
  const parent = { postMessage: message => f.card._handleMessage({
    source: f.frame, origin: 'https://site.example', data: message,
  }) };
  f.frame.postMessage = (message, origin) => {
    f.messages.push({ message, origin });
    const event = new Event('message');
    Object.assign(event, { data: message, origin: 'https://ha.example', source: parent });
    win.dispatchEvent(event);
  };
  const provider = createBridgeProvider({ windowRef: win, parentWindow: parent, sessionId: 'session',
    fetchImpl: async () => ({ ok: true, json: async () => ({ allowedParentOrigins: ['https://ha.example'] }) }) });
  try {
    const entities = await provider.getEntities();
    assert.equal(Object.keys(entities).length, 2000);
    assert.equal(entities['sensor.fixture_1999'].state, '1999');
    const pages = f.messages.filter(item => Object.hasOwn(item.message.payload.result ?? {}, 'nextCursor'));
    assert.ok(pages.length > 1);
    assert.ok(f.messages.every(item => Buffer.byteLength(JSON.stringify(item.message)) < 1024 * 1024));
    assert.equal((await provider.getConnectionStatus()).connected, true);
    const beforeScoped = f.messages.length;
    const scoped = await provider.getEntities({ ids: ['sensor.fixture_0123'] });
    assert.deepEqual(Object.keys(scoped), ['sensor.fixture_0123']);
    assert.equal(f.messages.length, beforeScoped + 1);
    assert.equal(f.messages.at(-1).message.payload.result.nextCursor, null);
    f.card._hass.states['sensor.fixture_0123'].state = 'updated';
    const refreshed = await provider.getEntities({ ids: ['sensor.fixture_0123', 'sensor.missing'] });
    assert.deepEqual(Object.keys(refreshed), ['sensor.fixture_0123']);
    assert.equal(refreshed['sensor.fixture_0123'].state, 'updated');
    assert.deepEqual(await provider.getEntities({ ids: [] }), {});
    assert.deepEqual(Object.keys(f.messages.at(-1).message.payload.result.entities), []);
    const filtered = await provider.getEntities({ domains: ['sensor'], search: 'Meter 19' });
    const expected = Object.keys(f.card._hass.states).filter(id =>
      f.card._hass.states[id].attributes.friendly_name.includes('Meter 19'));
    assert.deepEqual(Object.keys(filtered), expected);
  } finally { await provider.dispose(); f.card._resetSession(); }
});

test('bridge reports a single oversized inventory entity without breaking subsequent requests', async () => {
  const f = fixture();
  f.card._hass.states['sensor.huge'] = {
    entity_id: 'sensor.huge', state: '1', attributes: { note: 'x'.repeat(1024 * 1024) },
  };
  f.send('hello', {}, '1');
  await flush();
  f.send('entities', { paginated: true, filter: { ids: ['sensor.huge'] } }, '2');
  await flush();
  assert.equal(f.messages.find(item => item.message.requestId === '2').message.payload.error.code, 'MESSAGE_TOO_LARGE');
  f.send('entities', { paginated: true, filter: { ids: ['light.test'] } }, '3');
  await flush();
  const result = f.messages.find(item => item.message.requestId === '3').message.payload.result;
  assert.deepEqual(Object.keys(result.entities), ['light.test']);
  assert.equal(result.nextCursor, null);
  assert.ok(f.messages.every(item => Buffer.byteLength(JSON.stringify(item.message)) < 1024 * 1024));
  f.card._resetSession();
});

test('branded and legacy card register distinct constructors; config has no credential or wildcard URL', () => {
  const f = fixture();
  assert.notEqual(f.registry.get('house-model-bridge-card'), f.Card);
  const url = new URL(f.card._buildEmbedUrl());
  assert.equal(url.searchParams.get('parent_origin'), 'https://ha.example');
  assert.throws(() => f.card.setConfig({ site_url: 'javascript:alert(1)' }), /HTTP/);
  assert.throws(() => f.card.setConfig({ site_url: 'https://fixture:fixture@site.example' }), /credentials/);
});

test('card rejects wrong frame/origin/version/session, replayed requests and read-only services', async () => {
  const f = fixture({ allow_edit: true });
  let calls = 0;
  f.card._hass.callService = async () => { calls++; };
  f.send('hello', {}, '1', { origin: 'https://wrong.example' });
  f.send('hello', {}, '1', { source: {} });
  f.send('hello', {}, '1', { data: { ...envelope('session', 'hello', '1'), version: 2 } });
  await flush(); assert.equal(f.messages.length, 0);
  f.send('hello', {}, '1'); await flush();
  assert.equal(f.messages[0].message.payload.result.allowEdit, true);
  assert.equal(f.messages[0].message.payload.result.capabilities.services, false);
  f.send('callService', { domain: 'light', service: 'turn_on' }, '2');
  f.send('callService', { domain: 'light', service: 'turn_on' }, '2');
  f.send('callService', { domain: 'light', service: 'turn_on' }, '3',
    { data: envelope('old-session', 'callService', '3', { domain: 'light', service: 'turn_on' }) });
  await flush();
  assert.equal(calls, 0);
  assert.equal(f.messages[1].message.payload.error.code, 'READ_ONLY');
  assert.ok(f.messages.every(message => message.origin === 'https://site.example'));
});

test('bridge handshake exposes HA timezone and locale without connection credentials', async () => {
  const f = fixture();
  f.card._hass.config = { time_zone: 'Australia/Adelaide' };
  f.card._hass.locale = { language: 'en-AU' };
  f.send('hello', {}, '1');
  await flush();
  const context = f.messages[0].message.payload.result.context;
  assert.equal(context.timeZone, 'Australia/Adelaide');
  assert.equal(context.locale, 'en-AU');
  assert.deepEqual(Object.keys(context).sort(), ['locale', 'timeZone']);
});

test('card uses current hass for commands, native more-info and forecast subscription cleanup', async () => {
  const f = fixture({ allow_controls: true });
  const calls = [];
  let stopCount = 0;
  f.card._hass.callService = async (...args) => { calls.push(args); throw Object.assign(new Error('Denied'), { code: 'unauthorized' }); };
  f.card._hass.connection.subscribeMessage = async (listener, command) => {
    listener({ forecast: [{ temperature: 22 }] }); calls.push(command); return () => stopCount++;
  };
  let moreInfo;
  f.card.addEventListener('hass-more-info', event => { moreInfo = event.detail; });
  f.send('hello', {}, '1'); await flush();
  f.send('callService', { domain: 'light', service: 'turn_on', serviceData: { entity_id: 'light.test' } }, '2');
  f.send('moreInfo', { id: 'light.test' }, '3');
  f.send('subscribeForecast', { subscriptionId: 'forecast', id: 'weather.home', type: 'daily' }, '4');
  await flush();
  assert.equal(calls[0][0], 'light');
  assert.equal(f.messages.find(item => item.message.requestId === '2').message.payload.error.code, 'unauthorized');
  assert.equal(moreInfo.entityId, 'light.test');
  assert.equal(f.messages.find(item => item.message.payload.data?.forecast).message.payload.data.forecast[0].temperature, 22);
  f.card._resetSession();
  await flush(); assert.equal(stopCount, 1);
  const before = f.messages.length;
  f.send('status', {}, '5'); await flush(); assert.equal(f.messages.length, before);
});

test('card entity snapshots clear disconnected or missing IDs, and stale async replies cannot cross reload', async () => {
  const f = fixture();
  f.send('hello', {}, '1'); await flush();
  f.send('subscribeEntities', { ids: ['light.test', 'light.missing'], subscriptionId: 'entities' }, '2');
  await flush();
  let event = f.messages.find(item => item.message.payload.subscriptionId === 'entities').message;
  assert.equal(event.payload.data['light.missing'], null);
  f.card._hass.connection.connected = false; f.card._pushState();
  event = f.messages.at(-1).message;
  assert.equal(event.payload.data['light.test'], null);
  f.card._hass.connection.connected = true;
  let resolve;
  f.card._hass.callWS = () => new Promise(done => { resolve = done; });
  f.send('energyPreferences', {}, '3'); await flush();
  f.card._resetSession(); resolve({ energy_sources: [] }); await flush();
  assert.ok(!f.messages.some(item => item.message.requestId === '3'));
});

test('handshake before iframe load survives; a new document session retires old subscriptions', async () => {
  const f = fixture();
  f.card._render();
  f.card._iframe.contentWindow = f.frame;
  f.send('hello', {}, '1'); await flush();
  f.card._iframe.dispatchEvent(new Event('load'));
  f.send('subscribeEntities', { ids: ['light.test'], subscriptionId: 'old' }, '2'); await flush();
  assert.equal(f.card._subscriptions.size, 1);
  f.send('hello', {}, '1', { data: envelope('new-document', 'hello', '1') }); await flush();
  assert.equal(f.card._session, 'new-document');
  assert.equal(f.card._subscriptions.size, 0);
  const count = f.messages.length;
  f.send('moreInfo', { id: 'light.test' }, '3'); await flush();
  assert.equal(f.messages.length, count);
});

test('replayed service cannot run again after acknowledgement cache eviction', async () => {
  const f = fixture({ allow_controls: true });
  let calls = 0;
  f.card._hass.callService = async () => { calls++; };
  f.send('hello', {}, '1'); await flush();
  f.send('callService', { domain: 'light', service: 'turn_on' }, '2'); await flush();
  for (let id = 3; id < 270; id++) { f.send('status', {}, String(id)); await flush(); }
  f.send('callService', { domain: 'light', service: 'turn_on' }, '2'); await flush();
  assert.equal(calls, 1);
});

test('card deduplicates allowed services, acknowledges replay and serves recorder and registry metadata', async () => {
  const f = fixture({ allow_controls: true, allow_edit: true });
  let serviceCalls = 0;
  f.card._hass.callService = async () => { serviceCalls++; };
  const commands = [];
  f.card._hass.callWS = async command => {
    commands.push(command);
    if (command.type === 'config/entity_registry/list') return [{ entity_id: 'light.test', device_id: 'device1' }];
    if (command.type === 'config/device_registry/list') return [{ id: 'device1', area_id: 'area1' }];
    if (command.type === 'config/area_registry/list') return [{ area_id: 'area1', name: 'Kitchen' }];
    if (command.type === 'get_services') return { light: { turn_on: {} } };
    return { 'sensor.energy': [{ sum: 0 }] };
  };
  f.send('hello', {}, '1'); await flush();
  assert.equal(f.messages[0].message.payload.result.capabilities.allowEdit, true);
  f.send('callService', { domain: 'light', service: 'turn_on' }, '2');
  f.send('callService', { domain: 'light', service: 'turn_on' }, '2');
  await flush();
  assert.equal(serviceCalls, 1);
  assert.equal(f.messages.filter(item => item.message.requestId === '2').length, 2);
  f.send('metadata', { id: 'light.test' }, '3');
  f.send('statistics', { statistic_ids: ['sensor.energy'], start_time: '2026-01-01T00:00:00Z',
    end_time: '2026-01-02T00:00:00Z', period: 'hour', types: ['sum'] }, '4');
  await flush();
  assert.equal(f.messages.find(item => item.message.requestId === '3').message.payload.result.area.name, 'Kitchen');
  assert.equal(commands.find(item => item.type === 'recorder/statistics_during_period').types[0], 'sum');
  f.send('dispose', {}, '5'); await flush();
  assert.equal(f.messages.find(item => item.message.requestId === '5').message.payload.result.ok, true);
  assert.equal(f.card._session, null);
});
