import assert from 'node:assert/strict';
import test from 'node:test';
import { createBridgeProvider, createServerProvider } from '../../viewer/src/ha/provider.js';
import { createEntityStore } from '../../viewer/src/ha/entity-store.js';
import { envelope, exactOrigin, isEnvelope } from '../../viewer/src/ha/bridge-protocol.js';

function bridgeFixture(timeout = 50) {
  const win = new EventTarget();
  const sent = [];
  const parent = { postMessage: (message, origin) => sent.push({ message, origin }) };
  const provider = createBridgeProvider({ parentOrigin: 'https://ha.example', windowRef: win,
    allowedParentOrigins: ['https://ha.example'],
    parentWindow: parent, sessionId: 'test-session', requestTimeoutMs: timeout });
  function receive(message, origin = 'https://ha.example', source = parent) {
    const event = new Event('message');
    Object.assign(event, { data: message, origin, source }); win.dispatchEvent(event);
  }
  function reply(index, result, error) {
    const request = sent[index].message;
    receive(envelope(request.sessionId, 'result', request.requestId, error ? { error } : { result }));
  }
  return { provider, sent, receive, reply, parent };
}

test('HTTP bridge startup creates a secure session without native randomUUID', async t => {
  const crypto = globalThis.crypto;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true, value: { getRandomValues: bytes => crypto.getRandomValues(bytes) },
  });
  t.after(() => Object.defineProperty(globalThis, 'crypto', descriptor));
  const win = new EventTarget();
  const sent = [];
  const parent = { postMessage: (message, origin) => sent.push({ message, origin }) };
  const provider = createBridgeProvider({
    parentOrigin: 'http://ha.example:8123', allowedParentOrigins: ['http://ha.example:8123'],
    windowRef: win, parentWindow: parent,
  });
  t.after(() => provider.dispose());
  const hello = sent[0].message;
  assert.match(hello.sessionId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const event = new Event('message');
  Object.assign(event, {
    source: parent, origin: 'http://ha.example:8123',
    data: envelope(hello.sessionId, 'result', hello.requestId, { result: { capabilities: { entities: true } } }),
  });
  win.dispatchEvent(event);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(provider.capabilities.entities, true);
});

test('bridge validates exact origins, source, version, session and request correlation', async () => {
  assert.throws(() => exactOrigin('*'), /URL|origin/);
  assert.throws(() => exactOrigin('https://ha.example/path'), /origin/);
  assert.equal(isEnvelope({}), false);
  const f = bridgeFixture();
  const hello = f.sent[0].message;
  const response = envelope(hello.sessionId, 'result', hello.requestId, { result: { capabilities: { entities: true } } });
  f.receive(response, 'https://wrong.example');
  f.receive(response, 'https://ha.example', {});
  f.receive({ ...response, version: 2 });
  f.receive({ ...response, sessionId: 'old-session' });
  assert.equal(f.provider.capabilities.entities, false);
  f.reply(0, { capabilities: { entities: true } });
  const entities = f.provider.getEntities();
  await new Promise(resolve => setImmediate(resolve));
  f.reply(1, { 'light.test': { entity_id: 'light.test', state: 'on' } });
  assert.equal((await entities)['light.test'].state, 'on');
  assert.ok(f.sent.every(item => item.origin === 'https://ha.example'));
  f.provider.dispose();
});

test('bridge rejects inventory cursors that repeat instead of looping forever', async () => {
  const f = bridgeFixture();
  f.reply(0, { capabilities: { entities: true } });
  try {
    const result = f.provider.getEntities();
    await new Promise(resolve => setImmediate(resolve));
    f.reply(1, { entities: { 'sensor.first': { state: '1' } }, nextCursor: 'sensor.first' });
    await new Promise(resolve => setImmediate(resolve));
    f.reply(2, { entities: { 'sensor.first': { state: '2' } }, nextCursor: 'sensor.first' });
    await assert.rejects(result, { code: 'INVALID_PAGE' });
  } finally { await f.provider.dispose(); }
});

test('bridge subscribes with initial events, acknowledges unsubscribe, reports denial and timeout', async () => {
  const f = bridgeFixture();
  f.reply(0, { capabilities: { services: false } });
  const snapshots = [];
  const subscribed = f.provider.subscribeEntities(['light.test'], map => snapshots.push(map));
  await new Promise(resolve => setImmediate(resolve));
  const request = f.sent[1].message;
  f.receive(envelope('test-session', 'event', 'event-1', {
    subscriptionId: request.payload.subscriptionId, data: { 'light.test': null },
  }));
  f.reply(1, { subscriptionId: request.payload.subscriptionId });
  const stop = await subscribed;
  assert.deepEqual(snapshots, [{ 'light.test': null }]);
  const stopped = stop();
  await new Promise(resolve => setImmediate(resolve)); f.reply(2, { ok: true }); await stopped;
  const service = f.provider.callService({ domain: 'light', service: 'turn_on' });
  await new Promise(resolve => setImmediate(resolve));
  f.reply(3, null, { code: 'READ_ONLY', message: 'Disabled' });
  await assert.rejects(service, { code: 'READ_ONLY' });
  await assert.rejects(f.provider.getEnergyPreferences(), { code: 'TIMEOUT' });
  const pending = f.provider.getConnectionStatus();
  f.provider.dispose();
  await assert.rejects(pending, { code: 'DISPOSED' });
});

test('server provider keeps editor auth in headers, filters maps and clears missing entities', async () => {
  const calls = [];
  const provider = createServerProvider({ baseUrl: 'https://site.example/', editorToken: 'fixture-only',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return { ok: true, json: async () => ({ configured: true, states: {
        'light.test': { entity_id: 'light.test', state: 'on', attributes: { friendly_name: 'Desk' } },
        'sensor.test': { entity_id: 'sensor.test', state: '1' },
      } }) };
    } });
  assert.deepEqual(Object.keys(await provider.getEntities({ domains: ['light'], search: 'desk' })), ['light.test']);
  let snapshot;
  const stop = await provider.subscribeEntities(['light.test', 'light.missing'], map => { snapshot = map; });
  assert.equal(snapshot['light.missing'], null);
  assert.equal(new URL(calls.at(-1).url).searchParams.get('ids'), 'light.test,light.missing');
  await provider.getEntities({ ids: [] });
  assert.equal(new URL(calls.at(-1).url).searchParams.get('ids'), '');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer fixture-only');
  assert.ok(calls.every(call => !call.url.includes('fixture-only')));
  await assert.rejects(provider.openMoreInfo('light.test'), { code: 'UNSUPPORTED' });
  stop(); provider.dispose();
  await assert.rejects(provider.getEntities(), { code: 'DISPOSED' });
});

test('server subscriptions surface initial failure, clear state on later disconnect and recover', async () => {
  let fail = false;
  const provider = createServerProvider({ pollIntervalMs: 5, fetchImpl: async () => {
    if (fail) throw new Error('offline');
    return { ok: true, json: async () => ({ configured: true, states: { 'light.test': { state: 'on' } } }) };
  } });
  const snapshots = [];
  const stop = await provider.subscribeEntities(['light.test'], map => snapshots.push(map));
  fail = true;
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(snapshots.at(-1)['light.test'], null);
  fail = false;
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(snapshots.at(-1)['light.test'].state, 'on');
  stop();
  fail = true;
  await assert.rejects(provider.subscribeEntities(['light.test'], () => {}), /offline/);
  provider.dispose();
});

test('cached entity store exposes only active subscription demand for scoped polling', async () => {
  const store = createEntityStore();
  const first = await store.subscribeEntities(['light.test', 'sensor.power'], () => {});
  const second = await store.subscribeEntities(['sensor.power', 'weather.home'], () => {});
  assert.deepEqual(store.getSubscribedEntityIds(), ['light.test', 'sensor.power', 'weather.home']);
  await first();
  assert.deepEqual(store.getSubscribedEntityIds(), ['sensor.power', 'weather.home']);
  await second();
  assert.deepEqual(store.getSubscribedEntityIds(), []);
  await store.dispose();
});

test('entity store normalizes availability, connection freshness, provider switching and disposal', async () => {
  let emit;
  let stopped = 0;
  const fake = { subscribeEntities: async (_ids, listener) => { emit = listener; return () => stopped++; } };
  const store = createEntityStore({ provider: fake, now: () => '2026-01-01T00:00:00Z' });
  const values = [];
  await store.subscribeEntities(['light.test'], map => values.push(map));
  emit({ 'light.test': { state: 'on', last_changed: '2020-01-01T00:00:00Z' } });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(values.at(-1)['light.test'].available, true);
  assert.equal(values.at(-1)['light.test'].receivedAt, '2026-01-01T00:00:00Z');
  store.setConnectionStatus({ connected: false });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(values.at(-1)['light.test'].state, 'on');
  assert.equal(values.at(-1)['light.test'].stale, true);
  emit({ 'light.test': { state: 'unavailable' } });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(values.at(-1)['light.test'].available, false);
  const oldEmit = emit;
  await store.setProvider(fake);
  await new Promise(resolve => setTimeout(resolve, 5));
  oldEmit({ 'light.test': { state: 'on' } });
  assert.equal(values.at(-1)['light.test'], null);
  await store.dispose();
  assert.ok(stopped >= 2);
});

test('hosted forecast, statistics and energy responses match bridge payload shapes', async () => {
  const provider = createServerProvider({ fetchImpl: async (url, options) => {
    const command = JSON.parse(options.body);
    return { ok: true, json: async () => ({ result: command.type === 'weather/subscribe_forecast'
      ? { forecast: [{ temperature: 0 }] } : command.type === 'energy/get_prefs'
        ? { energy_sources: [] } : { 'sensor.energy': [{ sum: 0 }] } }) };
  } });
  assert.deepEqual(await provider.getEnergyPreferences(), { energy_sources: [] });
  assert.deepEqual(await provider.getStatistics({ statistic_ids: ['sensor.energy'] }), { 'sensor.energy': [{ sum: 0 }] });
  let forecast;
  const stop = await provider.subscribeForecast('weather.home', 'daily', value => { forecast = value; });
  assert.equal(forecast.forecast[0].temperature, 0);
  stop();
  await provider.dispose();
  await assert.rejects(provider.getEntityMetadata('bad-id'), { code: 'INVALID_ENTITY_IDS' });
});

test('server data methods unwrap route envelopes to match bridge result shapes', async () => {
  const statistics = { 'sensor.energy': [{ start: 1767225600000, sum: 5 }] };
  const preferences = { energy_sources: [{ type: 'grid' }] };
  const provider = createServerProvider({ fetchImpl: async (_url, options) => {
    const command = JSON.parse(options.body);
    const result = command.type === 'energy/get_prefs' ? preferences
      : command.type === 'weather/subscribe_forecast' ? { forecast: [{ temperature: 0 }] } : statistics;
    return { ok: true, json: async () => ({ result }) };
  } });
  assert.deepEqual(await provider.getEnergyPreferences(), preferences);
  assert.deepEqual(await provider.getStatistics({ statistic_ids: ['sensor.energy'] }), statistics);
  let forecast;
  const stop = await provider.subscribeForecast('weather.home', 'daily', value => { forecast = value; });
  assert.deepEqual(forecast.forecast, [{ temperature: 0 }]);
  stop(); await provider.dispose();
});

function trustedBridgeFixture(health, referrer = 'https://ha.example/lovelace/house', search = '') {
  const win = new EventTarget();
  win.document = { referrer };
  win.location = { search };
  const sent = [];
  const parent = { postMessage(message, origin) {
    sent.push({ message, origin });
    if (message.type !== 'hello' && message.type !== 'status') return;
    queueMicrotask(() => {
      const event = new Event('message');
      Object.assign(event, { source: parent, origin, data: envelope(message.sessionId, 'result', message.requestId, {
        result: { connected: true, capabilities: { entities: true, services: false, allowEdit: true } },
      }) });
      win.dispatchEvent(event);
    });
  } };
  const provider = createBridgeProvider({ windowRef: win, parentWindow: parent, sessionId: 'trusted-session',
    fetchImpl: async url => {
      assert.equal(url, '/api/health');
      return { ok: true, json: async () => health };
    } });
  return { provider, sent };
}

test('bridge derives addressing from referrer but waits for server authorization before handshake', async () => {
  const f = trustedBridgeFixture({ allowedParentOrigins: ['https://ha.example'] });
  assert.equal(f.sent.length, 0);
  const status = await f.provider.getConnectionStatus();
  assert.equal(status.allowEdit, true);
  assert.equal(status.capabilities.services, false);
  assert.equal(f.provider.capabilities.allowEdit, true);
  assert.ok(f.sent.every(message => message.origin === 'https://ha.example'));
  await f.provider.dispose();
});

test('bridge uses the card parent-origin hint when referrer policy hides the referrer', async () => {
  const f = trustedBridgeFixture({ allowedParentOrigins: ['https://ha.example'] }, '',
    '?embed=1&ha_bridge=1&parent_origin=https%3A%2F%2Fha.example');
  assert.equal(f.sent.length, 0);
  try {
    assert.equal((await f.provider.getConnectionStatus()).connected, true);
    assert.ok(f.sent.length > 0);
    assert.ok(f.sent.every(message => message.origin === 'https://ha.example'));
  } finally { await f.provider.dispose(); }
});

test('parent-origin URL hints never bypass server policy or a conflicting referrer', async () => {
  for (const [health, referrer, origin, code] of [
    [{}, '', 'https://ha.example', 'PARENT_ORIGIN_DENIED'],
    [{ allowedParentOrigins: [] }, '', 'https://ha.example', 'PARENT_ORIGIN_DENIED'],
    [{ allowedParentOrigins: ['https://ha.example'] }, '', 'https://attacker.example', 'PARENT_ORIGIN_DENIED'],
    [{ allowedParentOrigins: ['https://attacker.example'] }, 'https://ha.example/lovelace', 'https://attacker.example', 'PARENT_ORIGIN_MISMATCH'],
  ]) {
    const f = trustedBridgeFixture(health, referrer, `?parent_origin=${encodeURIComponent(origin)}`);
    try {
      await assert.rejects(f.provider.getConnectionStatus(), { code });
      assert.equal(f.sent.length, 0);
    } finally { await f.provider.dispose(); }
  }
  for (const origin of ['*', 'null', 'https://ha.example/path', 'javascript:alert(1)']) {
    assert.throws(() => trustedBridgeFixture({ allowedParentOrigins: ['https://ha.example'] }, '',
      `?parent_origin=${encodeURIComponent(origin)}`));
  }
  assert.throws(() => trustedBridgeFixture({ allowedParentOrigins: ['https://ha.example'] }, ''),
    { code: 'PARENT_ORIGIN_REQUIRED' });
});

test('referrer and arbitrary query-origin cannot authorize a bridge; missing allowlist fails closed', async () => {
  for (const health of [{}, { allowedParentOrigins: [] }, { allowedParentOrigins: ['https://trusted.example'] }]) {
    const f = trustedBridgeFixture(health);
    await assert.rejects(f.provider.getConnectionStatus(), { code: 'PARENT_ORIGIN_DENIED' });
    await f.provider.dispose();
    assert.equal(f.sent.length, 0);
  }
  assert.throws(() => createBridgeProvider({ parentOrigin: 'https://attacker.example',
    documentRef: { referrer: 'https://ha.example/lovelace' }, allowedParentOrigins: ['https://attacker.example'],
  }), { code: 'PARENT_ORIGIN_MISMATCH' });
});
