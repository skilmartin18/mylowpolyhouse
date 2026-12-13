import assert from 'node:assert/strict';
import test from 'node:test';
import { createWeatherWidget } from '../../viewer/src/widgets/weather-widget.js';
import { currentWeather, getWeatherPanelConfig } from '../../viewer/src/ha/current-weather.js';

class Element {
  constructor(tag, ownerDocument) {
    this.tagName = tag;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.classList = { toggle: (name, value) => {
      const classes = new Set(this.className.split(' ').filter(Boolean));
      if (value) classes.add(name); else classes.delete(name);
      this.className = [...classes].join(' ');
    } };
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(node => node.textContent).join(''); }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.children = []; this.text = ''; this.scrollTop = 0; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name]; }
  addEventListener(name, handler) { (this.listeners[name] ??= []).push(handler); }
  fire(name, event = {}) { for (const handler of this.listeners[name] ?? []) handler(event); }
  querySelectorAll(selector) {
    const name = selector.slice(1);
    return this.children.flatMap(node => [
      ...(node.className.split(' ').includes(name) ? [node] : []),
      ...node.querySelectorAll(selector),
    ]);
  }
  focus() { this.ownerDocument.activeElement = this; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
}

function documentFixture(t) {
  const previous = globalThis.document;
  const doc = { createElement: tag => new Element(tag, doc) };
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  globalThis.document = doc;
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  return doc;
}

test('weather panel reads condition, temperature and wind from one weather entity', async t => {
  const doc = documentFixture(t);
  const widget = createWeatherWidget(doc.body);
  assert.match(widget.element.textContent, /Not configured/);
  let stopped = 0;
  const config = { entityId: 'weather.fixture', temperatureEntityId: 'sensor.temperature', windEntityId: 'sensor.wind' };
  const entities = {
    'weather.fixture': { state: 'partlycloudy', attributes: { temperature: 0, temperature_unit: '°C', wind_speed: 12, wind_speed_unit: 'km/h', supported_features: 7 } },
    'sensor.temperature': { state: '99', attributes: { unit_of_measurement: '°F' } },
    'sensor.wind': { state: '200', attributes: { unit_of_measurement: 'm/s' } },
  };
  let subscription;
  const provider = {
    getEntities: filter => { assert.deepEqual(filter.ids, [config.entityId]); return entities; },
    subscribeEntities: (ids, listener) => {
      assert.deepEqual(ids, [config.entityId]);
      subscription = listener;
      return () => { stopped++; };
    },
    subscribeForecast() { throw new Error('Current weather must not request forecasts'); },
    callService() { throw new Error('Current weather must not call services'); },
  };
  await widget.bind({ provider, config });
  assert.match(widget.element.textContent, /Partly cloudy/);
  assert.match(widget.element.textContent, /0 °C/);
  assert.match(widget.element.textContent, /12 km\/h/);
  widget.update({ hour: 0, haWeather: { state: 'sunny', temperature: 99 } });
  assert.match(widget.element.textContent, /0 °C/);
  assert.doesNotMatch(widget.element.textContent, /99/);
  assert.doesNotMatch(widget.element.textContent, /Expand|Collapse|forecast|humidity|12:00/i);
  assert.equal(widget.element.querySelectorAll('.mlph-weather-toggle').length, 0);
  subscription({ ...entities, 'weather.fixture': { state: 'sunny', attributes: { temperature: 0, temperature_unit: '°C' } } });
  assert.match(widget.element.textContent, /WindUnavailable/);
  assert.match(widget.element.textContent, /0 °C/);
  widget.dispose();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stopped, 1);
  assert.equal(doc.body.children.length, 0);
  assert.equal(doc.head.children.length, 0);
});

test('pane visibility survives live updates and disconnects clear all observations', async t => {
  const doc = documentFixture(t);
  const widget = createWeatherWidget(doc.body);
  let connection;
  const entities = { 'weather.home': { state: 'rainy', attributes: { temperature: 20, temperature_unit: '°C', wind_speed: 0, wind_speed_unit: 'm/s' } } };
  await widget.bind({
    provider: {
      getEntities: () => entities,
      subscribeEntities: () => () => {},
      subscribeConnectionStatus: listener => { connection = listener; return () => {}; },
    },
    config: { entityId: 'weather.home' },
  });
  assert.match(widget.element.textContent, /20 °C/);
  widget.setVisible(false);
  assert.equal(widget.element.hidden, true);
  connection({ connected: false });
  assert.doesNotMatch(widget.element.textContent, /20 °C|rainy/);
  assert.match(widget.element.textContent, /disconnected/);
  assert.match(widget.element.textContent, /TemperatureUnavailableWindUnavailable/);
  assert.equal(widget.getModel().metrics.temperature.sourceId, 'weather.home');
  assert.equal(widget.element.hidden, true, 'live updates do not override display preferences');
  widget.setVisible(true);
  assert.equal(widget.element.hidden, false);
  widget.dispose();
});

test('weather readouts round to one decimal without reducing observation precision', async t => {
  const doc = documentFixture(t);
  const widget = createWeatherWidget(doc.body);
  t.after(() => widget.dispose());
  await widget.bind({
    provider: {
      getEntities: () => ({ 'weather.home': { state: 'sunny', attributes: {
        temperature: 21.567, temperature_unit: '°C', wind_speed: 5.678, wind_speed_unit: 'km/h',
      } } }),
      subscribeEntities: () => () => {},
    },
    config: { entityId: 'weather.home' },
  });
  assert.match(widget.element.textContent, /21.6 °C/);
  assert.match(widget.element.textContent, /5.7 km\/h/);
  assert.equal(widget.getModel().metrics.temperature.value, 21.567);
  assert.equal(widget.getModel().metrics.windSpeed.value, 5.678);
});

test('binding unsubscribe is synchronous and cannot dispose a replacement provider', async t => {
  const doc = documentFixture(t);
  const widget = createWeatherWidget(doc.body);
  const stopped = [];
  const provider = {
    getEntities: () => [],
    subscribeEntities: ids => () => stopped.push(ids[0]),
  };
  const stopFirst = widget.bindProvider(provider, { entityId: 'weather.first' });
  await new Promise(resolve => setImmediate(resolve));
  const stopSecond = widget.bindProvider(provider, { entityId: 'weather.second' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof stopFirst, 'function');
  stopFirst();
  assert.equal(widget.getModel().entityId, 'weather.second');
  stopSecond();
  assert.match(widget.element.textContent, /Not configured/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(stopped, ['weather.first', 'weather.second']);
  widget.dispose();
});

test('weather readings use only finite weather attributes and their HA units', () => {
  const states = {
    'weather.home': { state: 'sunny', attributes: { temperature: '-2', temperature_unit: '°F', wind_speed: '0', wind_speed_unit: 'm/s', unit_of_measurement: 'ignored' } },
    'sensor.temp': { state: '70' },
    'sensor.wind': { state: '99' },
  };
  const config = { entityId: 'weather.home', temperatureEntityId: 'sensor.temp', windEntityId: 'sensor.wind' };
  const model = currentWeather(states, config);
  assert.equal(model.available, true);
  assert.equal(model.metrics.temperature.value, -2);
  assert.equal(model.metrics.temperature.unit, '°F');
  assert.equal(model.metrics.windSpeed.value, 0);
  assert.equal(model.metrics.windSpeed.unit, 'm/s');
  assert.equal(model.metrics.temperature.sourceId, 'weather.home');
  assert.equal(model.metrics.windSpeed.sourceId, 'weather.home');
  for (const value of [null, undefined, '', 'unknown', 'unavailable', Infinity, NaN, true, {}]) {
    const invalid = currentWeather({ 'weather.home': { state: 'sunny', attributes: { temperature: value, wind_speed: value } } }, config);
    assert.equal(invalid.metrics.temperature.value, null);
    assert.equal(invalid.metrics.windSpeed.value, null);
    assert.equal(invalid.metrics.temperature.unit, '');
  }
  for (const state of ['unavailable', 'unknown']) {
    const unavailable = currentWeather({ 'weather.home': { ...states['weather.home'], state } }, config);
    assert.equal(unavailable.available, false);
    assert.equal(unavailable.condition, null);
    assert.equal(unavailable.metrics.temperature.value, null);
    assert.equal(unavailable.metrics.windSpeed.value, null);
    assert.equal(unavailable.metrics.temperature.sourceId, 'weather.home');
  }
  const zero = currentWeather({ 'weather.home': { state: 'sunny', attributes: { temperature: 0, wind_speed: 0 } } }, config);
  assert.equal(zero.metrics.temperature.value, 0);
  assert.equal(zero.metrics.windSpeed.value, 0);
  assert.equal(currentWeather({}, config).metrics.windSpeed.sourceId, 'weather.home');
  assert.equal(currentWeather({}).metrics.temperature.sourceId, '');
  assert.deepEqual(getWeatherPanelConfig({ ...config, supplemental: { temperature: 'sensor.temp', windSpeed: { entityId: 'sensor.wind' } } }),
    { entityId: 'weather.home', visibleItems: ['condition', 'temperature', 'windSpeed'] });
  assert.deepEqual(getWeatherPanelConfig({ temperatureEntityId: 'sensor.old', windEntityId: 'sensor.wind' }),
    { entityId: '', visibleItems: ['condition', 'temperature', 'windSpeed'] });
});

test('initial failures are visible and subscriptions can recover without a page reload', async t => {
  const doc = documentFixture(t), widget = createWeatherWidget(doc.body);
  let listener;
  await widget.bind({
    provider: {
      getEntities() { throw new Error('Offline fixture'); },
      subscribeEntities(ids, callback) { listener = callback; return () => {}; },
    },
    config: { entityId: 'weather.home' },
  });
  assert.match(widget.element.textContent, /Offline fixture/);
  listener({ 'weather.home': { state: 'sunny', attributes: { temperature: 18, temperature_unit: '°C' } } });
  assert.match(widget.element.textContent, /18 °C/);
  assert.doesNotMatch(widget.element.textContent, /Offline fixture/);
  widget.dispose();
});

test('weather displays only selected readings with HA units and valid zero values', async t => {
  const doc = documentFixture(t), widget = createWeatherWidget(doc.body);
  const entities = { 'weather.home': { state: 'sunny', attributes: {
    temperature: 30, temperature_unit: '°C', humidity: 0, pressure: 1014, pressure_unit: 'hPa',
    wind_bearing: 'NW', uv_index: 0, wind_gust_speed: -1,
  } } };
  const provider = { getEntities: () => entities, subscribeEntities: () => () => {} };
  await widget.bind({ provider, config: { entityId: 'weather.home', visibleItems: ['humidity', 'pressure', 'windBearing', 'uvIndex'] } });
  assert.equal(widget.element.querySelectorAll('.mlph-weather-condition')[0].hidden, true);
  assert.doesNotMatch(widget.element.textContent, /Temperature|WindUnavailable|30 °C/);
  assert.match(widget.element.textContent, /Humidity0 %Pressure1,014 hPaWind directionNWUV index0/);
  await widget.bind({ provider, config: { entityId: 'weather.home', visibleItems: [] } });
  assert.equal(widget.element.querySelectorAll('.mlph-weather-metrics')[0].hidden, true);
  assert.equal(widget.element.querySelectorAll('.mlph-weather-condition')[0].hidden, true);
  assert.deepEqual(getWeatherPanelConfig({ visibleItems: ['humidity', 'bad', 'humidity'] }).visibleItems, ['humidity']);
  const unavailable = currentWeather({ 'weather.home': { state: 'unavailable', attributes: { humidity: 50 } } }, { entityId: 'weather.home' });
  assert.equal(unavailable.metrics.humidity.value, null);
  widget.dispose();
});
