import assert from 'node:assert/strict';
import test from 'node:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, OrthographicCamera } from 'three';
import { createEntityLabels, entityLabelPosition } from '../../viewer/src/ha/entity-labels.js';

class Element {
  constructor(tagName, doc) {
    this.tagName = tagName;
    this.ownerDocument = doc;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.style = {};
    this.events = {};
    this.clientWidth = 640;
    this.clientHeight = 480;
    this.offsetWidth = 110;
    this.offsetHeight = 26;
    const classes = new Set();
    this.classList = { add: name => classes.add(name), remove: name => classes.delete(name) };
  }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, fn) { this.events[type] = fn; }
  focus() {}
  getBoundingClientRect() { return { left: parseFloat(this.style.left), bottom: parseFloat(this.style.top) }; }
  dispatch(type, data = {}) {
    const event = { pointerId: 1, button: 0, clientX: 300, clientY: 200,
      stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...data };
    this.events[type]?.(event);
    return event;
  }
}

function fixture() {
  const doc = {};
  doc.createElement = doc.createElementNS = (...args) => new Element(args.at(-1), doc);
  const container = new Element('div', doc);
  const object = new Group();
  const geometry = new BoxGeometry(1, 1, 1), material = new MeshBasicMaterial();
  object.add(new Mesh(geometry, material));
  const root = new Group();
  root.add(object);
  const model = { modelEntriesMap: new Map([['plug', { object }]]) };
  const camera = new OrthographicCamera(-5, 5, 5, -5, .1, 100);
  camera.position.set(0, 10, 10);
  camera.lookAt(0, 0, 0);
  let project = { bindings: [
    { id: 'labelled', entityId: 'switch.plug', target: { kind: 'model', objectId: 'plug' }, label: 'PC power' },
    { id: 'blank', entityId: 'sensor.power', target: { kind: 'model', objectId: 'plug' }, label: '  ' },
    { id: 'room', entityId: 'sensor.temp', target: { kind: 'room', objectId: 'room' }, label: 'Room' },
    { id: 'deleted', entityId: 'switch.other', target: { kind: 'model', objectId: 'deleted' }, label: 'Other' },
  ] };
  const moves = [], inspections = [], errors = [];
  let states = { 'switch.plug': { state: 'on', attributes: {} } }, connected = true;
  let editing = false, fail = false, renders = 0;
  const labels = createEntityLabels({
    container, camera, model, getProject: () => project, canMove: () => editing,
    getStates: () => states, isConnected: () => connected,
    onMove: (id, labelOffset) => {
      if (fail) throw new Error('Save failed');
      moves.push({ id, labelOffset });
      project.bindings = project.bindings.map(binding => binding.id === id ? { ...binding, labelOffset } : binding);
    },
    onInspect: data => inspections.push(data), onError: error => errors.push(error.message), onRender: () => renders++,
  });
  labels.sync();
  const buttons = () => labels.element.children.filter(child => child.tagName === 'button');
  const button = buttons()[0], stems = labels.element.children[1];
  return {
    labels, container, root, object, camera, moves, inspections, errors, button, buttons, stems,
    get project() { return project; }, set project(value) { project = value; },
    set states(value) { states = value; labels.refreshStates(); labels.update(); },
    set connected(value) { connected = value; labels.refreshStates(); labels.update(); },
    get renders() { return renders; },
    edit(value = true) { editing = value; labels.update(); }, fail() { fail = true; },
    dispose() { labels.dispose(); geometry.dispose(); material.dispose(); },
  };
}

test('only explicitly labelled model associations get separate, clickable lollipops', t => {
  const f = fixture();
  t.after(() => f.dispose());
  assert.equal(f.buttons().length, 1);
  assert.equal(f.labels.element.attributes['aria-label'], 'Entity labels');
  assert.equal(f.button.textContent, 'PC power');
  f.button.dispatch('click');
  assert.equal(f.inspections[0].bindingId, 'labelled');
  assert.equal(f.inspections[0].entityId, 'switch.plug');
  assert.deepEqual(f.inspections[0].target, { kind: 'model', objectId: 'plug' });
  f.button.dispatch('pointerdown');
  f.button.dispatch('pointermove', { clientX: 330 });
  f.button.dispatch('pointerup');
  assert.equal(f.moves.length, 0);
  f.project.bindings.push({
    id: 'second', entityId: 'sensor.power', target: { kind: 'model', objectId: 'plug' }, label: '<Power>',
  });
  f.labels.sync();
  assert.equal(f.buttons().length, 2);
  assert.equal(f.buttons()[1].textContent, '<Power>');
  assert.notEqual(f.buttons()[1].style.top, f.button.style.top);
  f.buttons()[1].dispatch('click');
  assert.equal(f.inspections.at(-1).bindingId, 'second');
});

test('active label theme colors override generic buttons without losing label text', t => {
  const f = fixture();
  t.after(() => f.dispose());
  const styles = f.labels.element.children[0].textContent;
  assert.match(styles, /:root\[data-theme\] \.entity-label\[data-activity="active"\] \{[^}]*background: var\(--selected,[^}]*color: var\(--selected-ink,/);
  assert.match(styles, /:root\[data-theme\] \.entity-labels-overlay g\[data-activity="active"\] \.entity-label-stem \{ stroke: var\(--selected,/);
  assert.equal(f.button.dataset.activity, 'active');
  assert.equal(f.button.textContent, 'PC power');
  f.states = { 'switch.plug': { state: 'off' } };
  assert.equal(f.button.textContent, 'PC power');
});

test('entity labels reflect live activity, grey inactive states and distinguish lost availability', t => {
  const f = fixture();
  t.after(() => f.dispose());
  assert.equal(f.button.dataset.activity, 'active');
  assert.match(f.button.attributes['aria-description'], /Active - on/);
  assert.equal(f.stems.children[0].dataset.activity, 'active');
  f.states = { 'switch.plug': { state: 'off' } };
  assert.equal(f.button.dataset.activity, 'inactive');
  assert.match(f.button.title, /Inactive - off/);
  f.button.dispatch('click');
  assert.equal(f.inspections.length, 1, 'inactive labels remain inspectable');
  for (const state of ['unavailable', 'unknown']) {
    f.states = { 'switch.plug': { state } };
    assert.equal(f.button.dataset.activity, 'unavailable');
    assert.match(f.button.attributes['aria-description'], new RegExp(state));
  }
  f.states = {};
  assert.equal(f.button.dataset.activity, 'unavailable');
  assert.match(f.button.attributes['aria-description'], /unresolved/);
  f.states = { 'switch.plug': { state: 'on' } };
  assert.equal(f.button.dataset.activity, 'active');
  f.connected = false;
  assert.equal(f.button.dataset.activity, 'unavailable');
  assert.match(f.button.attributes['aria-description'], /Disconnected/);
  f.connected = true;
  assert.equal(f.button.dataset.activity, 'active');
  assert.equal(f.moves.length, 0, 'state changes never create edits');
});

test('lollipop status uses domain-aware activity and does not treat every numerical sensor as active', t => {
  const f = fixture();
  t.after(() => f.dispose());
  for (const [entityId, state, attributes, activity] of [
    ['media_player.pc', 'playing', {}, 'active'],
    ['media_player.pc', 'paused', {}, 'inactive'],
    ['climate.study', 'heat', { hvac_action: 'heating' }, 'active'],
    ['climate.study', 'heat', { hvac_action: 'idle' }, 'inactive'],
    ['sensor.pc_power', '50.23', { unit_of_measurement: 'W' }, 'active'],
    ['sensor.pc_power', '0', { unit_of_measurement: 'W' }, 'inactive'],
    ['sensor.temperature', '23.45', { unit_of_measurement: '°C' }, 'available'],
  ]) {
    f.project.bindings[0].entityId = entityId;
    f.states = { [entityId]: { state, attributes } };
    f.labels.sync();
    assert.equal(f.button.dataset.activity, activity, `${entityId} / ${state}`);
  }
  assert.match(f.button.attributes['aria-description'], /23\.5 °C/);
});

test('lollipops track model/camera movement and layer visibility; removing labels disposes stems', t => {
  const f = fixture();
  t.after(() => f.dispose());
  const x = f.button.style.left;
  const stemX = f.stems.children[0].children[0].attributes.x1;
  f.object.position.x += 1;
  f.labels.update();
  assert.notEqual(f.button.style.left, x);
  assert.notEqual(f.stems.children[0].children[0].attributes.x1, stemX);
  const movedX = f.button.style.left;
  f.camera.position.x = 2;
  f.camera.lookAt(0, 0, 0);
  f.labels.update();
  assert.notEqual(f.button.style.left, movedX);
  f.root.visible = false;
  f.labels.update();
  assert.equal(f.button.hidden, true);
  assert.equal(f.stems.children[0].style.display, 'none');
  f.root.visible = true;
  f.labels.update();
  assert.equal(f.button.hidden, false);
  f.labels.setVisible(false);
  assert.equal(f.labels.element.hidden, true);
  f.labels.setVisible(true);
  assert.equal(f.labels.element.hidden, false);
  f.object.position.x = 100;
  f.labels.update();
  assert.equal(f.button.hidden, true);
  f.project.bindings[0].label = '';
  f.labels.sync();
  assert.equal(f.buttons().length, 0);
  assert.equal(f.stems.children.length, 0);
});

test('dragging saves the label offset once without moving its model or opening details', t => {
  const f = fixture();
  t.after(() => f.dispose());
  f.edit();
  const before = [f.button.style.left, f.button.style.top].map(parseFloat);
  const position = f.object.position.toArray();
  f.button.dispatch('pointerdown');
  f.button.dispatch('pointermove', { clientX: 340, clientY: 220 });
  assert.equal(f.moves.length, 0);
  f.button.dispatch('pointerup');
  f.button.dispatch('click');
  assert.equal(f.inspections.length, 0);
  assert.equal(f.moves.length, 1);
  assert.equal(f.moves[0].id, 'labelled');
  assert.deepEqual([f.button.style.left, f.button.style.top].map(parseFloat), [before[0] + 40, before[1] + 20]);
  assert.deepEqual(f.object.position.toArray(), position);
  f.labels.sync();
  assert.deepEqual(f.project.bindings[0].labelOffset, f.moves[0].labelOffset);
  f.button.dispatch('click');
  assert.equal(f.inspections.length, 1, 'a subsequent ordinary click still inspects');
});

test('keyboard movement is editable, precise with Shift and isolated from model shortcuts', t => {
  const f = fixture();
  t.after(() => f.dispose());
  const initialX = parseFloat(f.button.style.left);
  f.edit();
  const event = f.button.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(event.stopped && event.prevented, true);
  assert.equal(parseFloat(f.button.style.left), initialX + 10);
  f.button.dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  assert.equal(parseFloat(f.button.style.left), initialX + 9);
  f.edit(false);
  f.button.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(f.moves.length, 2);
  assert.equal(f.button.dispatch('keydown', { key: 'Delete' }).stopped, true);
});

test('cancelled drags and failed saves restore the label and report persistence errors', t => {
  const f = fixture();
  t.after(() => f.dispose());
  f.edit();
  const before = [f.button.style.left, f.button.style.top];
  for (const cancel of ['pointercancel', 'keydown', 'lostpointercapture']) {
    f.button.dispatch('pointerdown');
    f.button.dispatch('pointermove', { clientX: 340 });
    f.button.dispatch(cancel, { key: 'Escape' });
    assert.deepEqual([f.button.style.left, f.button.style.top], before);
    assert.equal(f.moves.length, 0);
  }
  f.fail();
  f.button.dispatch('pointerdown');
  f.button.dispatch('pointermove', { clientX: 340 });
  f.button.dispatch('pointerup');
  assert.deepEqual(f.errors, ['Save failed']);
  assert.deepEqual([f.button.style.left, f.button.style.top], before);
  assert.ok(f.renders > 0);
  f.labels.dispose();
  assert.equal(f.container.children.length, 0);
});

test('label positions remain within narrow viewports even with distant saved offsets', () => {
  assert.deepEqual(entityLabelPosition([100, 100], [1000, -1000], [320, 480], [110, 26]), [257, 21]);
  assert.deepEqual(entityLabelPosition([100, 100], [-1000, 1000], [320, 480], [110, 26]), [63, 459]);
  assert.deepEqual(entityLabelPosition([0, 0], [0, 0], [100, 20], [110, 26]), [50, 10]);
});
