import test from 'node:test';
import assert from 'node:assert/strict';
import { createEntityTimeseriesHistory, numericEntityValue, renderEntityTimeseries } from '../../viewer/src/ha/entity-timeseries.js';

const entity = (state, unit = 'W', last_updated) => ({ state, attributes: { unit_of_measurement: unit }, last_updated });

test('numeric states must be strictly finite numbers, not truthy or unit-bearing values', () => {
  for (const [state, expected] of [['0', 0], [0, 0], ['-2.5', -2.5], [' +.5 ', 0.5], ['1e3', 1000], [12, 12]]) {
    assert.equal(numericEntityValue(entity(state)), expected);
  }
  for (const state of ['', ' ', true, false, null, undefined, [], {}, 'unknown', 'unavailable', '12 W', '1,200', 'Infinity', Infinity, NaN, '0xff', '1e999']) {
    assert.equal(numericEntityValue(entity(state)), null, String(state));
  }
  assert.equal(numericEntityValue(null), null);
});

test('history bounds samples and age, deduplicates timestamps, rejects stale updates and resets unit scales', () => {
  let time = 0;
  const history = createEntityTimeseriesHistory({ now: () => time });
  for (let i = 0; i < 800; i++) {
    time += 1000;
    history.observe('sensor.power', entity(String(i), 'W', new Date(time).toISOString()));
  }
  assert.equal(history.read('sensor.power').samples.length, 720);
  history.observe('sensor.power', entity('799', 'W', new Date(time).toISOString()));
  history.observe('sensor.power', entity('900', 'W', new Date(time - 1000).toISOString()));
  assert.equal(history.read('sensor.power').samples.length, 720);
  assert.equal(history.read('sensor.power').samples.at(-1).value, 799);
  history.observe('sensor.power', null);
  history.observe('sensor.power', entity('799', 'W', new Date(time).toISOString()));
  assert.equal(history.read('sensor.power').samples.at(-1).value, 799);
  time += 1000;
  history.observe('sensor.power', entity('0.8', 'kW', new Date(time).toISOString()));
  assert.deepEqual(history.read('sensor.power'), { unit: 'kW', samples: [{ time, value: 0.8 }] });
  time += 3600001;
  assert.equal(history.read('sensor.power').samples.length, 0);
  history.retain([]);
  assert.equal(history.read('sensor.power').unit, '');
  history.observe('sensor.power', entity('1'));
  history.clear();
  assert.deepEqual(history.read('sensor.power'), { unit: '', samples: [] });
});

test('undated identical values do not grow history and read results cannot mutate history', () => {
  const history = createEntityTimeseriesHistory({ now: () => 123 });
  for (let i = 0; i < 1000; i++) history.observe('sensor.power', entity('0'));
  assert.equal(history.read('sensor.power').samples.length, 1);
  history.read('sensor.power').samples[0].value = 100;
  assert.equal(history.read('sensor.power').samples[0].value, 0);
});

test('constant readings plot repeated live observations without duplicating rapid callbacks or cached timestamps', () => {
  let time = 0;
  const history = createEntityTimeseriesHistory({ now: () => time });
  const reading = entity('0', 'W', new Date(0).toISOString());
  history.observe('sensor.power', reading);
  time = 100;
  history.observe('sensor.power', reading);
  assert.equal(history.read('sensor.power').samples.length, 1);
  time = 5000;
  history.observe('sensor.power', reading);
  assert.deepEqual(history.read('sensor.power').samples, [{ time: 0, value: 0 }, { time: 5000, value: 0 }]);
  time = 3605001;
  history.observe('sensor.power', reading);
  assert.deepEqual(history.read('sensor.power').samples, [{ time, value: 0 }]);
});

class Node {
  constructor(tagName) { this.tagName = tagName; this.children = []; this.attributes = {}; this.style = {}; }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return [this.text ?? '', ...this.children.map(child => child.textContent)].join(' '); }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
}

function chartFixture(t) {
  const previous = globalThis.document;
  globalThis.document = {
    createElement: tag => new Node(tag),
    createElementNS(namespace, tag) {
      assert.equal(namespace, 'http://www.w3.org/2000/svg');
      return new Node(tag);
    },
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  let time = 1000;
  const history = createEntityTimeseriesHistory({ now: () => time++ });
  const root = new Node('section');
  return { history, root, render(state) {
    renderEntityTimeseries(root, { entityId: 'sensor.power', entity: state, history });
  } };
}

test('SVG displays accessible time/value axes and isolated zero, negative and gap samples honestly', t => {
  const { root, history, render } = chartFixture(t);
  history.observe('sensor.power', entity('0'));
  render(entity('0'));
  assert.match(root.textContent, /One numeric sample/);
  assert.match(root.textContent, /history since page opened/);
  let chart = root.children.find(child => child.tagName === 'svg');
  assert.equal(chart.attributes.role, 'img');
  assert.match(chart.attributes['aria-label'], /1 numeric samples in W/);
  assert.match(chart.textContent, /Value \(W\)/);
  assert.match(chart.textContent, /Observation time \(local\)/);
  assert.equal(chart.children.filter(child => child.tagName === 'circle').length, 1);
  history.observe('sensor.power', entity('-3'));
  history.observe('sensor.power', entity('unavailable'));
  history.observe('sensor.power', entity('2'));
  render(entity('2'));
  chart = root.children.find(child => child.tagName === 'svg');
  assert.match(chart.attributes['aria-label'], /Minimum -3; maximum 2/);
  const path = chart.children.find(child => child.tagName === 'path').attributes.d;
  assert.equal((path.match(/M/g) ?? []).length, 2);
  assert.equal((path.match(/L/g) ?? []).length, 1);
  assert.doesNotMatch(path, /NaN|Infinity/);
  assert.equal(chart.children.filter(child => child.tagName === 'circle').length, 3);
});

test('empty, unavailable and non-numeric states never invent chart values', t => {
  const { root, history, render } = chartFixture(t);
  render(entity('1'));
  assert.match(root.textContent, /Waiting for live numeric samples/);
  for (const state of [null, entity('unknown'), entity('unavailable'), entity('12 W')]) {
    history.observe('sensor.power', state);
    render(state);
    assert.equal(root.children.some(child => child.tagName === 'svg'), false);
    assert.match(root.textContent, /unavailable|not numeric/);
  }
  history.observe('sensor.power', entity('0'));
  render(entity('unavailable'));
  assert.match(root.textContent, /Entity unavailable/);
  assert.ok(root.children.some(child => child.tagName === 'svg'));
});

test('chart text rounds to one decimal while observations and SVG coordinates retain precision', t => {
  const { root, history, render } = chartFixture(t);
  for (const value of [-2.555, 0.4444, 3.456]) history.observe('sensor.power', entity(String(value)));
  render(entity('3.456'));
  const chart = root.children.find(child => child.tagName === 'svg');
  assert.match(chart.attributes['aria-label'], /Minimum -2.6; maximum 3.5/);
  assert.doesNotMatch(chart.textContent, /-2\.555|0\.4444|3\.456/);
  assert.match(chart.textContent, /0\.4 W/);
  const axisLabels = chart.children.filter(child => child.tagName === 'text').map(child => child.textContent);
  assert.ok(axisLabels.includes('3.5'));
  assert.ok(axisLabels.includes('-2.6'));
  const circles = chart.children.filter(child => child.tagName === 'circle');
  assert.notEqual(circles[1].attributes.cy, Math.round(circles[1].attributes.cy * 10) / 10);
  assert.match(chart.children.find(child => child.tagName === 'path').attributes.d, /\.\d{2}/);
  assert.deepEqual(history.read('sensor.power').samples.map(sample => sample.value), [-2.555, 0.4444, 3.456]);
});

test('extreme finite values and constant series have finite SVG geometry', t => {
  const { root, history, render } = chartFixture(t);
  for (const values of [[Number.MAX_VALUE], [-Number.MAX_VALUE], [-Number.MAX_VALUE, Number.MAX_VALUE], [0, 0]]) {
    history.clear();
    for (const value of values) history.observe('sensor.power', entity(value));
    render(entity(values.at(-1)));
    const chart = root.children.find(child => child.tagName === 'svg');
    for (const node of chart.children) {
      assert.doesNotMatch(JSON.stringify(node.attributes), /NaN|Infinity/);
    }
  }
});

test('unchanged live updates preserve chart nodes; new samples and expiry invalidate the chart', t => {
  const { root, render, history } = chartFixture(t);
  history.observe('sensor.power', entity('0'));
  render(entity('0'));
  const chart = root.children.find(child => child.tagName === 'svg');
  render(entity('0'));
  assert.equal(root.children.find(child => child.tagName === 'svg'), chart);
  history.observe('sensor.power', entity('1'));
  render(entity('1'));
  assert.notEqual(root.children.find(child => child.tagName === 'svg'), chart);
  let time = 0;
  const expiring = createEntityTimeseriesHistory({ now: () => time });
  expiring.observe('sensor.power', entity('2'));
  const paint = () => renderEntityTimeseries(root, { entityId: 'sensor.power', entity: entity('2'), history: expiring });
  paint();
  assert.ok(root.children.find(child => child.tagName === 'svg'));
  time = 3600001;
  paint();
  assert.equal(root.children.find(child => child.tagName === 'svg'), undefined);
  assert.match(root.textContent, /Waiting for live numeric samples/);
});
