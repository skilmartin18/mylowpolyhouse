import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeatherSettings } from '../../viewer/src/widgets/weather-settings.js';

const defaultItems = ['condition', 'temperature', 'windSpeed'];

function fixture(t, { guarded = false, onChange } = {}) {
  const previous = globalThis.document;
  const nodes = [];
  function createElement(tagName) {
    const node = {
      tagName, children: [], attributes: {}, handlers: {}, value: '', ownerDocument: doc,
      set textContent(value) { this.text = value; this.children = []; },
      get textContent() { return (this.text ?? '') + this.children.map(child => child.textContent).join(''); },
      append(...children) {
        for (const child of children) { child.remove(); child.parentNode = this; this.children.push(child); }
      },
      insertBefore(child, reference) { child.parentNode = this; this.children.splice(this.children.indexOf(reference), 0, child); },
      remove() {
        if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
        this.parentNode = null;
      },
      replaceWith(child) {
        const parent = this.parentNode, index = parent.children.indexOf(this);
        child.remove();
        parent.children.splice(index, 1, child);
        child.parentNode = parent;
      },
      setAttribute(name, value) { this.attributes[name] = value; },
      removeAttribute(name) { delete this.attributes[name]; },
      addEventListener(name, fn) { this.handlers[name] = fn; },
      removeEventListener(name) { delete this.handlers[name]; },
    };
    nodes.push(node);
    return node;
  }
  const doc = { createElement, getElementById: id => nodes.find(node => node.id === id) };
  doc.head = createElement('head');
  doc.body = createElement('body');
  globalThis.document = doc;
  t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
  let configurable = true, config = {}, changes = [];
  const view = createWeatherSettings({
    container: doc.body, provider: {}, getConfig: () => config,
    ...(guarded ? { canConfigure: () => configurable } : {}),
    onChange: async value => { await onChange?.(value); changes.push(value); config = value; view.refresh(); },
  });
  return {
    nodes, changes, view,
    input: name => nodes.find(node => node.attributes['aria-label'] === name),
    setConfigurable(value) { configurable = value; view.refresh(); },
    setConfig(value) { config = value; view.refresh(); },
    status: () => nodes.find(node => node.tagName === 'output').textContent,
    async submit() {
      nodes.find(node => node.tagName === 'form').handlers.submit({ preventDefault() {} });
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test('weather configuration has one entity input and is editable by default outside Edit mode', async t => {
  const f = fixture(t);
  const inputs = f.nodes.filter(node => node.tagName === 'input' && node.type === 'text');
  assert.equal(inputs.length, 1);
  assert.ok(inputs.every(input => !input.disabled));
  f.input('Weather entity').value = 'weather.home';
  await f.submit();
  assert.deepEqual(f.changes, [{ entityId: 'weather.home', visibleItems: defaultItems }]);
  assert.equal(f.status(), 'Weather configuration saved.');
  assert.ok(inputs.every(input => !input.disabled), 'fields are reenabled after async configuration hydration');
  f.input('Weather entity').value = '';
  await f.submit();
  assert.deepEqual(f.changes.at(-1), { entityId: '', visibleItems: defaultItems });
  f.view.dispose();
});

test('legacy supplemental references are ignored and invalid IDs cannot be applied', async t => {
  const f = fixture(t);
  f.setConfig({ entityId: 'weather.home', supplemental: { temperature: 'sensor.temp', windSpeed: 'sensor.speed', humidity: 'sensor.humidity' }, timeZone: 'UTC' });
  assert.equal(f.input('Weather entity').value, 'weather.home');
  assert.equal(f.input('Temperature entity'), undefined);
  assert.equal(f.input('Wind entity'), undefined);
  f.input('Weather entity').value = 'not a valid entity';
  await f.submit();
  assert.equal(f.changes.length, 0);
  assert.match(f.status(), /Invalid entity ID/);
  assert.equal(f.input('Weather entity').disabled, false);
  f.input('Weather entity').value = ' weather.new ';
  await f.submit();
  assert.deepEqual(f.changes, [{ entityId: 'weather.new', visibleItems: defaultItems }]);
  f.view.dispose();
});

test('configuration is disabled while unavailable and during saves, including refreshes', async t => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const f = fixture(t, { guarded: true, onChange: () => pending });
  const input = f.input('Weather entity');
  const submit = f.nodes.find(node => node.tagName === 'button' && node.type === 'submit');
  f.setConfigurable(false);
  assert.equal(input.disabled, true);
  assert.equal(submit.disabled, true);
  assert.ok(f.nodes.filter(node => node.type === 'checkbox').every(node => node.disabled));
  await f.submit();
  assert.equal(f.changes.length, 0);
  assert.match(f.status(), /temporarily unavailable/);
  f.setConfigurable(true);
  input.value = 'weather.home';
  await f.submit();
  assert.equal(input.disabled, true);
  assert.equal(submit.disabled, true);
  f.setConfigurable(false);
  assert.equal(input.value, 'weather.home', 'transition refresh preserves pending input over the old configuration');
  assert.equal(input.disabled, true);
  f.setConfigurable(true);
  assert.equal(input.value, 'weather.home');
  assert.equal(input.disabled, true, 'ending the transition does not enable fields before saving finishes');
  await f.submit();
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.changes.length, 1);
  assert.equal(input.disabled, false);
  assert.equal(submit.disabled, false);
  assert.equal(f.status(), 'Weather configuration saved.');
  f.setConfigurable(false);
  f.setConfigurable(true);
  assert.equal(input.value, 'weather.home');
  assert.equal(f.status(), 'Weather configuration saved.', 'transition refreshes preserve persistent saved feedback');
  f.view.dispose();
});

test('save failures show the error and reenable configuration', async t => {
  const f = fixture(t, { onChange: () => { throw new Error('Save failed'); } });
  f.input('Weather entity').value = 'weather.home';
  await f.submit();
  assert.equal(f.status(), 'Save failed');
  assert.equal(f.changes.length, 0);
  assert.equal(f.input('Weather entity').disabled, false);
  f.view.dispose();
});

test('weather item checkboxes restore and save chosen items, including an empty selection', async t => {
  const f = fixture(t);
  f.setConfig({ entityId: 'weather.home', visibleItems: ['humidity', 'uvIndex'] });
  assert.equal(f.input('Show humidity').checked, true);
  assert.equal(f.input('Show uv index').checked, true);
  assert.equal(f.input('Show temperature').checked, false);
  f.input('Show humidity').checked = false;
  f.input('Show wind').checked = true;
  await f.submit();
  assert.deepEqual(f.changes.at(-1), { entityId: 'weather.home', visibleItems: ['windSpeed', 'uvIndex'] });
  for (const checkbox of f.nodes.filter(node => node.type === 'checkbox')) checkbox.checked = false;
  await f.submit();
  assert.deepEqual(f.changes.at(-1), { entityId: 'weather.home', visibleItems: [] });
  f.view.refresh();
  assert.ok(f.nodes.filter(node => node.type === 'checkbox').every(node => !node.checked && !node.disabled));
  f.view.dispose();
});
