import assert from 'node:assert/strict';
import test from 'node:test';
import {
  convertWeatherUnit, createWeatherProvider, entityMap, normalizeForecast,
  normalizeWeather, supportedForecastTypes, weatherNumber,
} from '../../viewer/src/ha/weather-provider.js';
import { weatherDateLabel, weatherStatusLabel } from '../../viewer/src/widgets/weather-widget.js';

const now = Date.parse('2026-10-04T03:00:00Z');
const weather = (id = 'weather.local', attrs = {}, state = 'cloudy') => ({
  entity_id: id, state, last_updated: '2026-10-04T02:55:00Z',
  attributes: { friendly_name: 'Local station', temperature: 0, temperature_unit: '°C', supported_features: 7, ...attrs },
});
const flush = () => new Promise(resolve => setImmediate(resolve));

test('weather normalization has no implicit integration joins; zero and unavailable are distinct', () => {
  const entities = [weather(), { entity_id: 'sensor.openweathermap_humidity', state: '70' }];
  const model = normalizeWeather(entities, { entityId: 'weather.local' }, { now });
  assert.equal(model.metrics.temperature.value, 0);
  assert.equal(model.metrics.humidity.value, null);
  assert.equal(model.available, true);
  assert.equal(normalizeWeather([], {}, { now }).condition, null);
  assert.equal(normalizeWeather([weather('weather.local', {}, 'unavailable')], { entityId: 'weather.local' }, { now }).metrics.temperature.value, null);
  for (const value of ['', ' ', null, undefined, 'unknown', 'unavailable', NaN, Infinity, false]) assert.equal(weatherNumber(value), null);
  assert.equal(weatherNumber('0'), 0);
  assert.equal(entityMap(new Map([['weather.local', entities[0]]]))['weather.local'], entities[0]);
});

test('explicit supplemental sources retain their own units and timestamps without incompatible mixing', () => {
  const model = normalizeWeather({
    'weather.local': weather(),
    'sensor.feels': { state: '32', attributes: { unit_of_measurement: '°F' }, last_updated: '2026-10-04T02:50:00Z' },
    'sensor.rain': { state: '0', attributes: { unit_of_measurement: 'in/h' } },
  }, { entityId: 'weather.local', supplemental: { apparentTemperature: 'sensor.feels', rainIntensity: { entityId: 'sensor.rain' } } }, { now });
  assert.equal(model.metrics.apparentTemperature.value, 32);
  assert.equal(model.metrics.apparentTemperature.unit, '°F');
  assert.equal(model.metrics.apparentTemperature.sourceId, 'sensor.feels');
  assert.equal(model.metrics.apparentTemperature.observedAt, '2026-10-04T02:50:00.000Z');
  assert.equal(model.metrics.rainIntensity.value, 0);
  assert.equal(model.metrics.rainIntensity.unit, 'in/h');
});

test('conversions reject incompatible dimensions and preserve valid zero', () => {
  assert.equal(convertWeatherUnit(32, '°F', '°C'), 0);
  assert.equal(convertWeatherUnit(0, '°C', '°F'), 32);
  assert.equal(convertWeatherUnit(1, 'in', 'mm'), 25.4);
  assert.equal(convertWeatherUnit(36, 'km/h', 'm/s'), 10);
  assert.equal(convertWeatherUnit(101325, 'Pa', 'hPa'), 1013.25);
  assert.equal(convertWeatherUnit(null, '°C', '°F'), null);
  assert.throws(() => convertWeatherUnit(1, 'mm', '°C'), RangeError);
});

test('forecast capabilities, ISO instants, zero precipitation and day/night survive re-normalization', () => {
  assert.deepEqual(supportedForecastTypes(weather()), ['daily', 'hourly', 'twice_daily']);
  assert.deepEqual(supportedForecastTypes(weather('weather.local', { supported_features: 0 })), []);
  const rows = normalizeForecast({ forecast: [
    { datetime: 'invalid' },
    { datetime: '2026-10-04T13:30:00+10:30', temperature: 0, precipitation: 0, precipitation_probability: 0, is_daytime: false },
  ] }, { type: 'twice_daily', units: { temperature: '°C' } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].datetime, '2026-10-04T03:00:00.000Z');
  const again = normalizeForecast(rows, { type: 'twice_daily' });
  assert.equal(again[0].isDaytime, false);
  assert.equal(again[0].precipitationProbability, 0);
  assert.equal(again[0].units.temperature, '°C');
  assert.throws(() => normalizeForecast([], { type: 'weekly' }), RangeError);
});

test('daily highs/lows use provider daily forecast in configured timezone, never hourly extremes', () => {
  const model = normalizeWeather([weather()], { entityId: 'weather.local', timeZone: 'Australia/Adelaide' }, { now,
    forecasts: {
      hourly: [{ datetime: '2026-10-04T03:00:00Z', temperature: 99 }],
      daily: [
        { datetime: '2026-10-03T14:30:00Z', temperature: 10, templow: 0 },
        { datetime: '2026-10-04T13:30:00Z', temperature: 20, templow: 4 },
      ],
    },
  });
  assert.equal(model.high, 10);
  assert.equal(model.low, 0);
  const hourlyOnly = normalizeWeather([weather()], { entityId: 'weather.local' }, { now, forecasts: { hourly: [{ datetime: '2026-10-04T03:00:00Z', temperature: 99 }] } });
  assert.equal(hourlyOnly.high, null);
  assert.match(weatherDateLabel('2026-10-04T13:30:00Z', { timeZone: 'Australia/Adelaide', locale: 'en-AU' }), /5/);
  assert.equal(weatherStatusLabel({ entityId: 'weather.local', available: false }), 'Weather unavailable');
});

test('source changes clear old forecasts and cancel delayed subscriptions; dispose ignores late data', async () => {
  const subscriptions = [], updates = [], stopped = [];
  let release;
  const provider = {
    getEntities: async () => ({ 'weather.local': weather(), 'weather.next': weather('weather.next', { supported_features: 0, temperature: 12 }) }),
    subscribeEntities(ids, listener) { subscriptions.push({ ids, listener }); return () => stopped.push(ids[0]); },
    subscribeForecast(id, type, listener) {
      listener({ forecast: [{ datetime: '2026-10-04T03:00:00Z', temperature: 8, is_daytime: false }] });
      if (type === 'daily') return new Promise(resolve => { release = () => resolve(() => stopped.push(type)); });
      return () => stopped.push(type);
    },
  };
  const controller = createWeatherProvider({ provider, config: { entityId: 'weather.local' }, now: () => now, onUpdate: model => updates.push(model) });
  await controller.start();
  await flush();
  assert.equal(updates.at(-1).forecasts.daily.length, 1);
  assert.equal(updates.at(-1).forecasts.twice_daily[0].isDaytime, false);
  await controller.update({ config: { entityId: 'weather.next' } });
  release();
  await flush();
  assert.equal(updates.at(-1).entityId, 'weather.next');
  assert.equal(updates.at(-1).forecasts.daily.length, 0);
  assert.equal(updates.at(-1).metrics.temperature.value, 12);
  assert.ok(stopped.includes('daily'));
  controller.dispose();
  const count = updates.length;
  subscriptions[0].listener({ 'weather.local': weather() });
  assert.equal(updates.length, count);
});

test('legacy forecast action fallback uses only explicitly configured weather source', async () => {
  const calls = [], updates = [];
  const provider = {
    getEntities: () => [weather('weather.local', { supported_features: 1 })],
    subscribeEntities: () => () => {},
    callService(command) {
      calls.push(command);
      return { response: { 'weather.local': { forecast: [{ datetime: '2026-10-04T03:00:00Z', temperature: 0 }] } } };
    },
  };
  const controller = createWeatherProvider({ provider, config: { entityId: 'weather.local' }, now: () => now, onUpdate: model => updates.push(model) });
  await controller.start();
  await flush();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { domain: 'weather', service: 'get_forecasts', serviceData: { entity_id: 'weather.local', type: 'daily' }, returnResponse: true });
  assert.equal(updates.at(-1).forecasts.daily[0].temperature, 0);
  controller.dispose();
});

test('provider errors are visible without turning unavailable into sunny', async () => {
  const updates = [];
  const controller = createWeatherProvider({
    provider: { getEntities() { throw new Error('Permission denied'); } },
    config: { entityId: 'weather.local' }, onUpdate: model => updates.push(model),
  });
  await controller.start();
  assert.equal(updates.at(-1).condition, null);
  assert.equal(updates.at(-1).connected, false);
  assert.match(updates.at(-1).error, /Permission denied/);
  controller.dispose();
});

test('polling does not renew the observation timestamp, and unavailable daily extremes stay unavailable', () => {
  const model = normalizeWeather([weather()], { entityId: 'weather.local' }, {
    now: now + 3600000, receivedAt: now + 3600000,
  });
  assert.equal(model.stale, true);
  assert.equal(model.observedAt, '2026-10-04T02:55:00.000Z');
  const unavailable = normalizeWeather([weather('weather.local', {}, 'unavailable')], { entityId: 'weather.local' }, {
    now, forecasts: { daily: [{ datetime: '2026-10-04T03:00:00Z', temperature: 10 }] },
  });
  assert.equal(unavailable.high, null);
});

for (const synchronous of [false, true]) test(`unsupported ${synchronous ? 'sync' : 'async'} forecast subscription gets one action fallback`, async () => {
  let calls = 0;
  const updates = [];
  const controller = createWeatherProvider({
    provider: {
      getEntities: () => [weather('weather.local', { supported_features: 1 })],
      subscribeEntities: () => () => {},
      subscribeForecast() {
        const error = Object.assign(new Error('Unsupported'), { code: 'UNSUPPORTED' });
        if (synchronous) throw error;
        return Promise.reject(error);
      },
      callService() { calls++; return { 'weather.local': { forecast: [{ datetime: '2026-10-04T03:00:00Z', temperature: 0 }] } }; },
    },
    config: { entityId: 'weather.local' }, onUpdate: model => updates.push(model), now: () => now,
  });
  await controller.start();
  await flush();
  assert.equal(calls, 1);
  assert.equal(updates.at(-1).forecasts.daily[0].temperature, 0);
  controller.dispose();
});

test('capability changes cancel subscriptions that finish after a stream update', async () => {
  let pushEntities, release, stopped = 0;
  const updates = [];
  const entity = weather('weather.local', { supported_features: 1 });
  const controller = createWeatherProvider({
    provider: {
      getEntities: () => [entity],
      subscribeEntities(ids, listener) { pushEntities = listener; return () => {}; },
      subscribeForecast() { return new Promise(resolve => { release = () => resolve(() => { stopped++; }); }); },
    },
    config: { entityId: 'weather.local' }, onUpdate: model => updates.push(model), now: () => now,
  });
  await controller.start();
  await flush();
  pushEntities({ 'weather.local': weather('weather.local', { supported_features: 0 }) });
  release();
  await flush();
  assert.equal(stopped, 1);
  assert.deepEqual(updates.at(-1).supportedForecastTypes, []);
  assert.equal(updates.at(-1).forecasts.daily.length, 0);
  controller.dispose();
});

test('widget status and dates distinguish missing, stale, offline and DST repeated hours', () => {
  assert.equal(weatherStatusLabel({ available: false, connected: false }), 'Weather not linked');
  assert.match(weatherStatusLabel({ entityId: 'weather.local', available: true, connected: false }), /Disconnected/);
  assert.match(weatherStatusLabel({ entityId: 'weather.local', available: true, stale: true }), /Stale/);
  const first = weatherDateLabel('2026-11-01T05:30:00Z', { timeZone: 'America/New_York', locale: 'en-US', hourly: true });
  const second = weatherDateLabel('2026-11-01T06:30:00Z', { timeZone: 'America/New_York', locale: 'en-US', hourly: true });
  assert.match(first, /1:30/);
  assert.match(second, /1:30/);
  assert.notEqual(first, second);
  assert.equal(weatherDateLabel('bad'), 'Time unavailable');
});
