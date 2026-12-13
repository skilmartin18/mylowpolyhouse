import assert from 'node:assert/strict';
import test from 'node:test';
import { createEntityPicker } from '../../viewer/src/ha/entity-picker.js';

class Element {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = {};
    this.events = {};
    this.value = '';
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(node => node.textContent).join(' '); }
  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
  }
  insertBefore(node, before) {
    node.remove();
    node.parentNode = this;
    const index = this.children.indexOf(before);
    this.children.splice(index < 0 ? this.children.length : index, 0, node);
  }
  replaceChildren(...nodes) { this.children = []; this.text = ''; this.append(...nodes); }
  replaceWith(node) {
    const parent = this.parentNode;
    parent.insertBefore(node, this);
    this.remove();
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(node => node !== this);
    this.parentNode = null;
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, callback) { this.events[name] = callback; }
  removeEventListener(name) { delete this.events[name]; }
}

function fixture(t, entities) {
  const previous = globalThis.document;
  const doc = { createElement: tag => new Element(tag, doc), getElementById: () => ({}) };
  globalThis.document = doc;
  const host = doc.createElement('div');
  const input = doc.createElement('input');
  host.append(input);
  const picker = createEntityPicker(input, { getEntities: () => entities });
  t.after(() => {
    picker.dispose();
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return { input, picker, wrapper: host.children[0] };
}

test('picker list and inspected attribute readouts round without altering catalog or input precision', async t => {
  const entity = { state: '123.456', attributes: {
    friendly_name: 'Meter', unit_of_measurement: 'W', power: 123.456,
    current: 0.12345, zero: 0, coordinates: [12.345, -4.567], note: '12.345 W',
  } };
  const before = structuredClone(entity);
  const { input, picker, wrapper } = fixture(t, { 'sensor.power': entity });
  input.events.focus();
  await new Promise(resolve => setImmediate(resolve));
  const list = wrapper.children.find(node => node.tagName === 'ul');
  assert.match(list.textContent, /Inspect Meter \(sensor.power\) - 123.5 W/);
  assert.doesNotMatch(list.textContent, /123\.456/);
  await picker.inspect('sensor.power');
  const preview = wrapper.children.find(node => node.tagName === 'section');
  const details = preview.children.find(node => node.tagName === 'pre').textContent;
  assert.match(details, /123.5 W \(available\)/);
  assert.match(details, /"power": "123.5"/);
  assert.match(details, /"current": "0.1"/);
  assert.match(details, /"zero": "0"/);
  assert.match(details, /"12.3"/);
  assert.match(details, /"-4.6"/);
  assert.match(details, /"note": "12.345 W"/);
  assert.equal(input.value, 'sensor.power');
  assert.deepEqual(entity, before);
});

test('entity picker starts on HTTP when randomUUID is unavailable', t => {
  const crypto = globalThis.crypto;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true, value: { getRandomValues: bytes => crypto.getRandomValues(bytes) },
  });
  t.after(() => Object.defineProperty(globalThis, 'crypto', descriptor));
  const { input, wrapper } = fixture(t, {});
  const list = wrapper.children.find(node => node.tagName === 'ul');
  assert.match(list.id, /^entity-list-[0-9a-f-]{36}$/);
  assert.equal(input.attributes['aria-controls'], list.id);
});

test('picker preserves unresolved, unavailable, blank and text states instead of inventing numeric values', async t => {
  const entities = Object.fromEntries([
    ['missing', undefined], ['unavailable', 'unavailable'], ['unknown', 'unknown'],
    ['blank', ''], ['text', 'idle'], ['zero', '0.000'],
  ].map(([id, state]) => [`sensor.${id}`, { state, attributes: { unit_of_measurement: 'W' } }]));
  const { input, wrapper } = fixture(t, entities);
  input.events.focus();
  await new Promise(resolve => setImmediate(resolve));
  const list = wrapper.children.find(node => node.tagName === 'ul');
  assert.match(list.textContent, /sensor.missing\) - unresolved/);
  assert.match(list.textContent, /sensor.unavailable\) - unavailable/);
  assert.match(list.textContent, /sensor.unknown\) - unknown/);
  assert.match(list.textContent, /sensor.text\) - idle W/);
  assert.match(list.textContent, /sensor.zero\) - 0 W/);
  const blank = list.children.find(node => node.textContent.includes('sensor.blank)'));
  assert.equal(blank.textContent, 'Inspect sensor.blank (sensor.blank) - ');
});
