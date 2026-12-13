import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { createHaWebSocketRoutes } from '../../server/ha-websocket.js';

async function invoke(handler, path, { method = 'GET', body, authorized = true } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.method = method;
  req.url = path;
  req.authorized = authorized;
  const res = {
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(raw) { this.data = JSON.parse(raw); },
  };
  const handled = await handler(req, res, new URL(path, 'http://fixture.example'));
  return { handled, ...res };
}

test('HA route handler is opt-in, authorizes every route, and reports unconfigured state', async () => {
  let reads = 0;
  const handler = createHaWebSocketRoutes({
    readConfig: async () => { reads++; return null; },
    isAuthorized: req => req.authorized,
  });
  assert.equal((await invoke(handler, '/api/layout')).handled, false);
  for (const path of ['/api/ha/status', '/api/ha/connection', '/api/ha/ws', '/api/ha/metadata?id=light.test', '/api/ha/forecast']) {
    const response = await invoke(handler, path, { authorized: false });
    assert.equal(response.status, 401);
  }
  assert.equal(reads, 0);
  const status = await invoke(handler, '/api/ha/status');
  assert.equal(status.status, 200);
  assert.equal(status.data.connected, false);
  assert.ok(Object.values(status.data.capabilities).every(value => value === false));
  assert.equal((await invoke(handler, '/api/ha/ws', { method: 'POST', body: {} })).status, 503);
  handler.dispose();
});

test('HA routes return correlated WS results, bound bodies and rotate private configuration', async () => {
  let config = { url: 'https://ha.example', token: 'fixture-only-one' };
  const clients = [];
  const handler = createHaWebSocketRoutes({
    readConfig: async () => config,
    isAuthorized: req => req.authorized,
    clientFactory: options => {
      const client = {
        options, stopped: false,
        dispose() { this.stopped = true; },
        async getConnectionStatus() { return { connected: true }; },
        async getEntityMetadata(id) { return { entity_id: id, services: { turn_on: {} } }; },
        async getForecast(id, type) { return { forecast: [{ datetime: '2026-01-01', entity: id, type }] }; },
        async request(command) {
          if (command.type !== 'energy/get_prefs') throw Object.assign(new Error('Unsupported command'), { code: 'UNSUPPORTED' });
          return { energy_sources: [] };
        },
      };
      clients.push(client);
      return client;
    },
  });
  assert.equal((await invoke(handler, '/api/ha/status')).data.connected, true);
  const result = await invoke(handler, '/api/ha/ws', { method: 'POST', body: { type: 'energy/get_prefs' } });
  assert.deepEqual(result.data, { result: { energy_sources: [] } });
  assert.ok(!JSON.stringify(result.data).includes('fixture-only'));
  assert.equal((await invoke(handler, '/api/ha/metadata?id=light.test')).data.entity_id, 'light.test');
  assert.equal((await invoke(handler, '/api/ha/forecast?entity=weather.home&type=daily')).data.result.forecast[0].type, 'daily');
  assert.equal((await invoke(handler, '/api/ha/ws', { method: 'POST', body: '{' })).status, 400);
  assert.equal((await invoke(handler, '/api/ha/ws', { method: 'POST', body: 'x'.repeat(65537) })).status, 413);
  assert.equal((await invoke(handler, '/api/ha/ws', { method: 'POST', body: { type: 'call_service' } })).status, 400);
  assert.equal((await invoke(handler, '/api/ha/ws')).status, 405);
  config = { ...config, token: 'fixture-only-two' };
  await invoke(handler, '/api/ha/status');
  assert.equal(clients.length, 2);
  assert.equal(clients[0].stopped, true);
  config = null;
  await invoke(handler, '/api/ha/status');
  assert.equal(clients[1].stopped, true);
  handler.dispose();
});
