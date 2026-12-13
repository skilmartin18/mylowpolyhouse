import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntityPopup } from '../../viewer/src/ha/entity-popup.js';
import { formatEntityDetails } from '../../viewer/src/ha/ha-bindings.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.events = {};
    this.dataset = {};
    this.style = {};
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(node => node.textContent).join(' '); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.text = ''; this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.events[name] = callback; }
  removeEventListener(name) { delete this.events[name]; }
  querySelector(tag) {
    for (const child of this.children) {
      if (child.tagName === tag) return child;
      const found = child.querySelector(tag);
      if (found) return found;
    }
    return null;
  }
  focus() {}
  remove() {}
}

test('standalone model details show live read-only status without unavailable native controls', async t => {
  const previous = globalThis.document;
  let popup;
  globalThis.document = {
    createElement: tag => new Element(tag), getElementById: () => ({}),
    createElementNS: (namespace, tag) => new Element(tag),
    addEventListener() {}, removeEventListener() {}, activeElement: null,
  };
  t.after(() => {
    popup?.dispose();
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  let emit;
  let fail = false;
  const target = { kind: 'model', objectId: 'socket' };
  const binding = { id: 'b', target, entityId: 'switch.socket', roles: ['status'], primary: true };
  const entity = { state: 'on', attributes: { friendly_name: 'Desk socket', power: 125, voltage: 230 } };
  const container = new Element('div');
  popup = createEntityPopup(container, {
    getProject: () => ({ layout: { models: [{ id: 'socket', name: 'Smart socket' }] }, bindings: [binding] }),
    canControl: () => false,
    provider: {
      capabilities: { moreInfo: false },
      openMoreInfo() { assert.fail('standalone must not open native controls'); },
      async getEntities() {
        if (fail) throw new Error('Connection lost');
        return { 'switch.socket': entity };
      },
      subscribeEntities(ids, listener) { emit = listener; return () => {}; },
    },
  });
  popup.show({ target, entityStates: { 'switch.socket': entity } });
  await new Promise(resolve => setImmediate(resolve));
  const root = container.children[0];
  assert.equal(root.hidden, false);
  assert.match(root.textContent, /Smart socket/);
  assert.match(root.textContent, /State on/);
  assert.match(root.textContent, /Power 125 W/);
  assert.match(root.textContent, /Voltage 230 V/);
  assert.doesNotMatch(root.textContent, /requires an embedded/);
  const native = root.children.find(node => node.tagName === 'button' && /native live controls/.test(node.textContent));
  assert.equal(native.hidden, true);
  const details = root.children.find(node => node.tagName === 'dl');
  emit({ 'switch.socket': { state: 'off', attributes: { power: 0 } } });
  assert.match(details.textContent, /State off/);
  assert.match(details.textContent, /Power 0 W/);
  fail = true;
  popup.show({ target });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(root.textContent, /Live state unavailable: Connection lost/);
  emit({ 'switch.socket': entity });
  assert.doesNotMatch(root.textContent, /Live state unavailable/);
  popup.hide();
  assert.equal(root.hidden, true);
});

test('status summaries preserve sensor units, zero values and useful media attributes', () => {
  const sensor = formatEntityDetails({ state: '0', attributes: { unit_of_measurement: 'W' } }, '', 'sensor.solar');
  assert.equal(sensor.displayState, '0 W');
  const media = formatEntityDetails({ state: 'playing', attributes: {
    media_title: 'Music', media_artist: 'Artist', source: 'PC', volume_level: 0,
  } }, '', 'media_player.av');
  assert.ok(media.rows.some(([key, value]) => key === 'Volume' && value === '0 %'));
  assert.ok(media.rows.some(([key, value]) => key === 'Source' && value === 'PC'));
  assert.ok(media.rows.some(([key, value]) => key === 'Playing' && value === 'Music'));
});

function popupFixture(t, options = {}) {
  const { host, ...popupOptions } = options;
  const previous = globalThis.document;
  globalThis.document = {
    createElement: tag => new Element(tag),
    createElementNS: (namespace, tag) => new Element(tag),
    getElementById: () => ({}),
    addEventListener() {}, removeEventListener() {}, activeElement: null,
  };
  const target = { kind: 'model', objectId: 'meter' };
  const bindings = [
    { id: 'power', target, entityId: 'sensor.power', roles: ['timeseries'], primary: true },
    { id: 'other', target, entityId: 'sensor.other', roles: ['status'] },
    { id: 'temperature', target, entityId: 'sensor.temperature', roles: ['timeseries'] },
  ];
  const project = { layout: { models: [{ id: 'meter', name: 'Meter' }] }, bindings };
  const container = new Element('div');
  container.closest = () => host ?? null;
  let time = 1000;
  const popup = createEntityPopup(container, { now: () => time++, getProject: () => project, ...popupOptions });
  t.after(() => {
    popup.dispose();
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return { popup, target, project, container, root: (host ?? container).children[0] };
}

const numericState = (state, unit = 'W', last_updated) => ({ state, attributes: { unit_of_measurement: unit }, last_updated });
const flush = () => new Promise(resolve => setImmediate(resolve));

test('opening a specific binding selects its entity before the primary and preserves fallback selection', t => {
  const { popup, target, root, project } = popupFixture(t);
  popup.show({ target, bindingId: 'temperature', entityStates: {
    'sensor.power': numericState('12'), 'sensor.temperature': numericState('21.5', '°C'),
  } });
  assert.equal(popup.entityId, 'sensor.temperature');
  assert.match(root.children.find(node => node.tagName === 'dl').textContent, /State 21.5 °C/);
  assert.equal(root.children.filter(node => node.className === 'binding-row')[2].attributes['aria-pressed'], 'true');
  popup.show({ target, bindingId: 'missing' });
  assert.equal(popup.entityId, 'sensor.power');
  popup.show({ target });
  assert.equal(popup.entityId, 'sensor.power');
  project.bindings.forEach(binding => { binding.primary = false; });
  popup.show({ target, bindingId: 'missing' });
  assert.equal(popup.entityId, 'sensor.power');
});

test('popup state summaries round to one decimal without rounding editable controls', t => {
  const { popup, target, root, project } = popupFixture(t, { canControl: () => true, onCallService() {} });
  project.bindings = [{ ...project.bindings[0], entityId: 'number.level', roles: ['status', 'control'] }];
  const state = { state: '12.345', attributes: { min: 0, max: 100, step: 0.001, unit_of_measurement: 'W' } };
  popup.show({ target, entityStates: { 'number.level': state } });
  const details = root.children.find(node => node.tagName === 'dl');
  assert.match(details.textContent, /State 12.3 W/);
  const input = root.querySelector('input');
  assert.equal(input.value, 12.345);
  assert.equal(input.step, 0.001);
  assert.equal(state.state, '12.345');
});

test('a chart popup stays inside the viewport as live content increases its height', t => {
  const host = new Element('main');
  const { popup, target, root, container } = popupFixture(t, { host });
  assert.equal(container.children.length, 0, 'details escape the model viewport stacking context');
  assert.equal(host.children[0], root);
  host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 568 });
  let height = 220;
  root.getBoundingClientRect = () => ({ width: 288, height });
  popup.show({ target, clientX: 280, clientY: 530 });
  assert.equal(root.style.left, '20px');
  assert.equal(root.style.top, '336px');
  height = 500;
  popup.updateStates({ 'sensor.power': numericState('12') });
  assert.equal(root.style.top, '56px');
  assert.equal(root.style.maxHeight, '544px');
});

test('collects only role-enabled history while closed and retains it across hide/reopen without duplicate samples', t => {
  const { popup, target, root, project } = popupFixture(t);
  const state = numericState('0', 'W', '2026-01-01T00:00:00Z');
  popup.updateStates({ 'sensor.power': state, 'sensor.other': numericState('4') });
  popup.updateStates({ 'sensor.power': state });
  popup.updateStates({ 'sensor.power': numericState('-2', 'W', '2026-01-01T00:01:00Z') });
  popup.show({ target });
  let section = root.children.find(node => node.tagName === 'section');
  assert.equal(section.hidden, false);
  assert.match(section.textContent, /2 numeric samples/);
  assert.equal(section.querySelector('svg').attributes.role, 'img');
  popup.hide();
  popup.updateStates({ 'sensor.power': numericState('3', 'W', '2026-01-01T00:02:00Z') });
  popup.show({ target });
  section = root.children.find(node => node.tagName === 'section');
  assert.match(section.textContent, /3 numeric samples/);
  const rows = root.children.filter(node => node.className === 'binding-row');
  rows[1].events.click();
  assert.equal(section.hidden, true);
  assert.equal(section.children.length, 0);
  // Enabling a role later starts collecting now; prior status-only values are not history.
  project.bindings[1].roles = ['timeseries'];
  popup.hide();
  popup.show({ target });
  root.children.filter(node => node.className === 'binding-row')[1].events.click();
  section = root.children.find(node => node.tagName === 'section');
  assert.equal(section.querySelector('svg'), null);
});

test('live subscription updates refresh the selected series after switching entities and unit changes reset scales', async t => {
  let emit;
  let unsubscribed = 0;
  const { popup, root, target } = popupFixture(t, {
    provider: {
      async getEntities() { return { 'sensor.power': numericState('0'), 'sensor.temperature': numericState('-5', 'C') }; },
      subscribeEntities(ids, callback) { emit = callback; return () => { unsubscribed++; }; },
    },
  });
  popup.show({ target });
  await flush();
  const section = root.children.find(node => node.tagName === 'section');
  assert.match(section.textContent, /One numeric sample/);
  root.children.filter(node => node.className === 'binding-row')[2].events.click();
  emit({ 'sensor.power': numericState('10'), 'sensor.temperature': numericState('-3', 'C') });
  assert.match(section.textContent, /2 numeric samples \(C\)/);
  assert.match(section.querySelector('svg').attributes['aria-label'], /sensor.temperature/);
  emit({ 'sensor.temperature': numericState('26', 'F') });
  assert.match(section.textContent, /One numeric sample/);
  assert.match(section.querySelector('svg').attributes['aria-label'], /1 numeric samples in F/);
  emit({ 'sensor.temperature': numericState('unavailable', 'F') });
  assert.match(section.textContent, /Entity unavailable/);
  popup.hide();
  await flush();
  assert.equal(unsubscribed, 1);
});

test('late refreshes and subscription callbacks from a closed selection cannot overwrite the next popup', async t => {
  const loads = [];
  const callbacks = [];
  const { popup, root, target } = popupFixture(t, {
    provider: {
      getEntities() { return new Promise((resolve, reject) => loads.push({ resolve, reject })); },
      subscribeEntities(ids, callback) { callbacks.push(callback); return () => {}; },
    },
  });
  popup.show({ target });
  await flush();
  popup.hide();
  popup.show({ target, entityStates: { 'sensor.power': numericState('2') } });
  await flush();
  loads[0].resolve({ 'sensor.power': numericState('999') });
  callbacks[0]({ 'sensor.power': numericState('888') });
  loads[1].resolve({ 'sensor.power': numericState('3') });
  await flush();
  assert.doesNotMatch(root.textContent, /999|888/);
  assert.match(root.textContent, /2 numeric samples/);
  const section = root.children.find(node => node.tagName === 'section');
  assert.match(section.querySelector('svg').attributes['aria-label'], /Minimum 2; maximum 3/);
  popup.dispose();
  popup.updateStates({ 'sensor.power': numericState('4') });
  assert.throws(() => popup.show({ target }), /disposed/);
});
