import assert from 'node:assert/strict';
import test from 'node:test';
import { createHaWebSocketClient } from '../../server/ha-websocket.js';

class FakeSocket extends EventTarget {
  static instances = [];
  constructor(url) {
    super(); this.url = url; this.sent = []; FakeSocket.instances.push(this);
    queueMicrotask(() => this.receive({ type: 'auth_required' }));
  }
  receive(message) {
    const event = new Event('message'); event.data = JSON.stringify(message); this.dispatchEvent(event);
  }
  send(raw) {
    const message = JSON.parse(raw); this.sent.push(message);
    if (message.type === 'auth') queueMicrotask(() => this.receive({ type: 'auth_ok' }));
    else if (message.type === 'weather/subscribe_forecast') queueMicrotask(() => {
      this.receive({ type: 'event', id: message.id, event: { forecast: [{ temperature: 21 }] } });
      this.receive({ type: 'result', id: message.id, success: true, result: null });
    });
    else if (message.type !== 'never') queueMicrotask(() => this.receive({
      type: 'result', id: message.id, success: true,
      result: message.type === 'energy/get_prefs' ? { energy_sources: [] } : [],
    }));
  }
  close() { this.dispatchEvent(new Event('close')); }
}

test('hosted WebSocket authenticates server-side, correlates commands and cleans forecast subscription', async () => {
  const client = createHaWebSocketClient({ url: 'https://ha.example', token: 'fixture-only', WebSocketImpl: FakeSocket });
  assert.equal((await client.getConnectionStatus()).connected, true);
  const socket = FakeSocket.instances.at(-1);
  assert.equal(socket.url, 'wss://ha.example/api/websocket');
  assert.deepEqual(await client.getEnergyPreferences(), { energy_sources: [] });
  assert.deepEqual(await client.getForecast('weather.home', 'daily'), { forecast: [{ temperature: 21 }] });
  assert.ok(socket.sent.some(message => message.type === 'unsubscribe_events'));
  assert.ok(socket.sent.filter(message => message.type !== 'auth').every(message => !JSON.stringify(message).includes('fixture-only')));
  await assert.rejects(client.request({ type: 'call_service' }), { code: 'UNSUPPORTED' });
  await assert.rejects(client.getForecast('light.test', 'daily'), { code: 'INVALID_FORECAST' });
  await assert.rejects(client.getStatistics({ statistic_ids: ['sensor.test'] }), { code: 'INVALID_STATISTICS' });
  client.dispose();
});

test('hosted subscriptions reconnect once and unsubscribe stops updates', async () => {
  const client = createHaWebSocketClient({ url: 'http://ha.example', token: 'fixture-only', WebSocketImpl: FakeSocket,
    reconnectDelayMs: 1, requestTimeoutMs: 50 });
  const values = [];
  const stop = await client.subscribe({ type: 'weather/subscribe_forecast', entity_id: 'weather.home', forecast_type: 'hourly' },
    event => values.push(event));
  const old = FakeSocket.instances.at(-1);
  old.close();
  await new Promise(resolve => setTimeout(resolve, 15));
  const next = FakeSocket.instances.at(-1);
  assert.notEqual(next, old);
  assert.equal(next.sent.filter(message => message.type === 'weather/subscribe_forecast').length, 1);
  assert.ok(values.some(value => value.error?.code === 'DISCONNECTED'));
  await stop();
  const count = values.length;
  next.close();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(values.length, count);
  client.dispose();
});

test('hosted requests reject HA permission denial and authentication failure', async () => {
  class DeniedSocket extends FakeSocket {
    send(raw) {
      const message = JSON.parse(raw);
      if (message.type === 'auth') return super.send(raw);
      queueMicrotask(() => this.receive({ type: 'result', id: message.id, success: false,
        error: { code: 'unauthorized', message: 'Denied' } }));
    }
  }
  const client = createHaWebSocketClient({ url: 'http://ha.example', token: 'fixture-only', WebSocketImpl: DeniedSocket });
  await assert.rejects(client.getEnergyPreferences(), { code: 'unauthorized' });
  client.dispose();
  class InvalidAuth extends FakeSocket {
    send() { queueMicrotask(() => this.receive({ type: 'auth_invalid' })); }
  }
  const denied = createHaWebSocketClient({ url: 'http://ha.example', token: 'fixture-only', WebSocketImpl: InvalidAuth });
  await assert.rejects(denied.getConnectionStatus(), { code: 'UNAUTHORIZED' });
  denied.dispose();
});

test('hosted command timeout and dispose reject outstanding work without leaked subscriptions', async () => {
  class SilentSocket extends FakeSocket {
    send(raw) {
      const command = JSON.parse(raw);
      this.sent.push(command);
      if (command.type === 'auth') queueMicrotask(() => this.receive({ type: 'auth_ok' }));
    }
  }
  const client = createHaWebSocketClient({ url: 'http://ha.example', token: 'fixture-only',
    WebSocketImpl: SilentSocket, requestTimeoutMs: 10 });
  await assert.rejects(client.getEnergyPreferences(), { code: 'TIMEOUT' });
  await assert.rejects(client.getForecast('weather.home', 'daily'), { code: 'TIMEOUT' });
  const pending = client.getEnergyPreferences();
  await new Promise(resolve => setImmediate(resolve));
  client.dispose();
  await assert.rejects(pending, { code: 'DISPOSED' });
  await assert.rejects(client.getConnectionStatus(), { code: 'DISPOSED' });
});
