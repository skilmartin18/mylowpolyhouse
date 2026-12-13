import test from 'node:test';
import assert from 'node:assert/strict';
import { createBindingInspector } from '../../viewer/src/ha/binding-inspector.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.events = {};
    this.dataset = {};
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(node => node.textContent).join(''); }
  append(...nodes) {
    for (const node of nodes) {
      node.remove?.();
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
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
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

const find = (root, className) => (root.className ?? '').split(' ').includes(className)
  ? root : root.children?.map(child => find(child, className)).find(Boolean);

test('association inspector clears recovered live-state errors but retains mutation failures', async t => {
  const previous = globalThis.document;
  const doc = {
    createElement: tag => new Element(tag),
    createTextNode: text => ({ textContent: text }),
    getElementById: () => null,
    head: new Element('head'),
  };
  globalThis.document = doc;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  let emit;
  const target = { kind: 'model', objectId: 'lamp' };
  const project = {
    layout: { models: [{ id: 'lamp', name: 'Lamp' }] },
    bindings: [{ id: 'binding', target, entityId: 'light.lamp', roles: ['status'], primary: true }],
  };
  const container = new Element('div');
  const inspector = createBindingInspector({
    container, getProject: () => project, getTarget: () => target,
    onChange() { throw new Error('Project save failed'); },
    provider: {
      async getEntities() { throw new Error('Home Assistant is disconnected'); },
      subscribeEntities(ids, listener) { emit = listener; return () => {}; },
    },
  });
  assert.ok(container.textContent.includes('Time series'));
  const roles = find(container, 'binding-roles');
  assert.deepEqual(roles.children.map(label => label.textContent), ['status', 'control', 'visual', 'Time series']);
  t.after(() => inspector.dispose());
  await new Promise(resolve => setImmediate(resolve));
  const error = find(container, 'binding-error');
  assert.match(error.textContent, /Live state unavailable/);
  emit({ 'light.lamp': { entity_id: 'light.lamp', state: 'on', attributes: {} } });
  assert.equal(error.textContent, '');
  assert.match(find(container, 'binding-status').textContent, /on \(available\)/i);
  find(container, 'binding-clear').events.click();
  assert.equal(error.textContent, 'Project save failed');
  emit({ 'light.lamp': { state: 'off', attributes: {} } });
  assert.equal(error.textContent, 'Project save failed');
});
