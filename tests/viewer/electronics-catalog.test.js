import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { MODEL_CATEGORIES, buildCatalogModel, getModelMeta, modelCatalog, positionCatalogModel } from '../../viewer/src/models/model-catalog.js';
import {
  addModelToLayout, createScratchLayout, moveModelInLayout, updateModelInLayout, validateLayout,
} from '../../viewer/src/editor/editor-state.js';
import { createProperty } from '../../viewer/src/scene/model.js';
import { migrateProject } from '../../shared/project-document.js';
import { addBinding, applyBindingEffects, getTargetBindings, restoreBindingEffects } from '../../viewer/src/ha/binding-engine.js';

const kinds = [
  'av-unit', 'hifi-system', 'floor-speaker', 'bookshelf-speaker', 'pc-desk',
  'server-rack', '3d-printer', 'smart-socket', 'smart-plug',
];

test('hi-fi, 3D printer and pump have recognisable, floor-grounded geometry at sensible catalog sizes', () => {
  for (const [kind, category, parts] of [
    ['hifi-system', 'Electronics', ['Amplifier', 'Amplifier volume knob', 'Network / CD player', 'Turntable platter', 'Left hi-fi speaker', 'Right hi-fi speaker']],
    ['3d-printer', 'Electronics', ['Printer frame upright', 'Heated print bed', 'Extruder carriage', 'Printer nozzle', 'Printed part layer', 'Filament spool', 'Printer control screen']],
    ['water-pump', 'Garden & yard', ['Pump motor housing', 'Centrifugal pump casing', 'Pump inlet pipe', 'Pump outlet pipe', 'Pump pressure gauge', 'Pump pressure controller']],
  ]) {
    const meta = getModelMeta(kind);
    assert.equal(meta.id, kind);
    assert.equal(modelCatalog.filter(model => model.id === kind).length, 1);
    assert.equal(meta.category, category);
    assert.equal(meta.scalable && meta.rotatable, true);
    const entry = { id: kind, kind, x: 0, z: 0, scale: 1 };
    const ground = (x, z) => 4 + x * 0.1 + z * 0.2;
    const object = buildCatalogModel(entry, ground, 7);
    for (const name of parts) assert.ok(object.getObjectByName(name), `${kind}: ${name}`);
    const baseY = meta.indoor ? 7 : 4;
    const bounds = new Box3().setFromObject(object);
    const size = bounds.getSize(new Vector3());
    assert.ok(Math.abs(bounds.min.y - baseY) < 1e-8, `${kind} rests on its base`);
    assert.ok(size.x > 0.4 && size.x <= meta.dragWidth + 0.01);
    assert.ok(size.y > 0.4 && size.y < 1.1);
    assert.ok(size.z > 0.25 && size.z < 0.7);
    const meshes = object.getObjectsByProperty('isMesh', true);
    assert.ok(meshes.length > 15 && meshes.length < 150);
    for (const mesh of meshes) {
      assert.equal(mesh.castShadow && mesh.receiveShadow, true);
      assert.ok(mesh.scale.toArray().every(value => Number.isFinite(value) && value > 0));
    }
    positionCatalogModel(object, entry, 2, 3, ground, 7);
    assert.deepEqual(object.position.toArray(), [2, meta.indoor ? 7 : ground(2, 3), 3]);
  }
});

test('water pump supports editable transforms, central entity bindings and activity indicators', () => {
  let result = addModelToLayout(createScratchLayout(), { kind: 'water-pump', x: 2, z: 3 });
  const id = result.model.id;
  result = updateModelInLayout(result.layout, id, { scale: 1.5, rotation: Math.PI / 2, surfaceOffset: 0.2 });
  assert.equal(result.error, undefined);
  const project = addBinding(migrateProject(result.layout), {
    id: 'pump-binding', target: { kind: 'model', objectId: id }, entityId: 'switch.pump',
    label: 'Water pump', labelOffset: [20, -40], roles: ['status', 'control', 'visual'],
  });
  const restored = migrateProject(JSON.parse(JSON.stringify(project)));
  const property = createProperty(restored.layout);
  const object = property.modelEntriesMap.get(id).object;
  assert.equal(object.rotation.y, Math.PI / 2);
  assert.equal(object.scale.x, 1.5);
  assert.equal(object.position.y, property.siteGround(2, 3) + 0.2);
  object.traverse(child => assert.equal(child.userData.modelId, id));
  assert.equal(property.moveModelObject(id, 4, 5), true);
  assert.deepEqual(object.position.toArray(), [4, property.siteGround(4, 5) + 0.2, 5]);
  applyBindingEffects({ model: property, layout: restored.layout, bindings: restored.bindings,
    states: { 'switch.pump': { state: 'on' } } });
  assert.equal(property.updateModelActivity(1.2), true);
  assert.ok(property.root.getObjectByName(`Entity halo ${id}`).visible);
  assert.deepEqual(restored.bindings[0].labelOffset, [20, -40]);
  restoreBindingEffects(property);
  assert.equal(property.updateModelActivity(0.1), false);
});

test('all requested electronics are catalog models with editable transforms and stable entity associations', () => {
  assert.ok(MODEL_CATEGORIES.includes('Electronics'));
  let layout = createScratchLayout();
  for (const [index, kind] of kinds.entries()) {
    const meta = getModelMeta(kind);
    assert.equal(meta.id, kind);
    assert.equal(modelCatalog.filter(model => model.id === kind).length, 1);
    assert.equal(meta.category, 'Electronics');
    let result = addModelToLayout(layout, { kind, x: index * 3, z: 0 });
    assert.equal(result.error, undefined);
    const id = result.model.id;
    if (kind === 'smart-socket') assert.equal(result.model.surfaceOffset, 0.3);
    result = updateModelInLayout(result.layout, id, { rotation: Math.PI / 3, scale: 1.2, surfaceOffset: index / 10 });
    assert.equal(result.error, undefined);
    result = moveModelInLayout(result.layout, id, index * 3, 5);
    assert.equal(result.error, undefined);
    layout = result.layout;
  }
  let project = migrateProject(layout);
  for (const entry of layout.models) {
    project = addBinding(project, {
      id: `binding-${entry.kind}`, target: { kind: 'model', objectId: entry.id },
      entityId: entry.kind === 'av-unit' ? 'media_player.av_unit' : `switch.${entry.kind.replaceAll('-', '_')}`,
      roles: ['status', 'control', 'visual'],
    });
  }
  const restored = migrateProject(JSON.parse(JSON.stringify(project)));
  const normalized = validateLayout(restored.layout);
  const property = createProperty(normalized);
  assert.equal(property.modelEntriesMap.size, kinds.length);
  for (const [index, entry] of normalized.models.entries()) {
    assert.equal(entry.kind, kinds[index]);
    const { object } = property.modelEntriesMap.get(entry.id);
    assert.equal(object.name, entry.name);
    assert.deepEqual(object.position.toArray(), [index * 3, property.floorElevation + index / 10, 5]);
    assert.equal(object.rotation.y, Math.PI / 3);
    assert.equal(object.scale.x, 1.2);
    const bounds = new Box3().setFromObject(object);
    assert.ok(bounds.getSize(new Vector3()).toArray().every(value => Number.isFinite(value) && value > 0));
    object.traverse(child => assert.equal(child.userData.modelId, entry.id));
    assert.equal(getTargetBindings(restored, { kind: 'model', objectId: entry.id }).length, 1);
    assert.ok(property.moveModelObject(entry.id, 4, 6));
    assert.deepEqual(object.position.toArray(), [4, property.floorElevation + index / 10, 6]);
  }
});

test('entity effects on one smart socket do not change another instance sharing its materials', () => {
  let result = addModelToLayout(createScratchLayout(), { kind: 'smart-socket', x: 0, z: 0 });
  const first = result.model.id;
  result = addModelToLayout(result.layout, { kind: 'smart-socket', x: 2, z: 0 });
  const second = result.model.id;
  const property = createProperty(result.layout);
  const firstMesh = property.modelEntriesMap.get(first).object.getObjectsByProperty('isMesh', true)[0];
  const secondMesh = property.modelEntriesMap.get(second).object.getObjectsByProperty('isMesh', true)[0];
  const originalFirst = firstMesh.material;
  const originalSecond = secondMesh.material;
  applyBindingEffects({
    model: property, layout: result.layout,
    bindings: [{
      id: 'socket-effect', target: { kind: 'model', objectId: first }, entityId: 'switch.socket',
      roles: ['visual'], effects: [{ type: 'emissive', color: 0xff0000 }],
    }],
    states: { 'switch.socket': { state: 'on', attributes: {} } },
  });
  assert.notEqual(firstMesh.material, originalFirst);
  assert.equal(firstMesh.material.emissive.getHex(), 0xff0000);
  assert.equal(secondMesh.material, originalSecond);
  restoreBindingEffects(property);
  assert.equal(firstMesh.material, originalFirst);
});

test('smart plug visual association lights its footprint without making its materials emissive', () => {
  const { layout, model: entry } = addModelToLayout(createScratchLayout(), { kind: 'smart-plug', x: 0, z: 0 });
  const property = createProperty(layout);
  const meshes = property.modelEntriesMap.get(entry.id).object.getObjectsByProperty('isMesh', true);
  const originals = meshes.map(mesh => mesh.material);
  const bindings = [{
    id: 'plug', target: { kind: 'model', objectId: entry.id }, entityId: 'switch.plug',
    roles: ['status', 'visual'], primary: true, effects: [],
  }];
  const apply = (state, connected = true) => applyBindingEffects({
    model: property, layout, bindings, states: { 'switch.plug': { state } }, connected,
  });
  apply('on');
  meshes.forEach((mesh, index) => assert.equal(mesh.material, originals[index]));
  const light = property.root.getObjectByName(`Entity halo ${entry.id}`);
  assert.ok(light.isPointLight && light.visible && light.intensity > 0);
  assert.ok(light.intensity < 14);
  const object = property.modelEntriesMap.get(entry.id).object;
  const bounds = new Box3().setFromObject(object);
  assert.ok(Math.abs(light.position.y - bounds.min.y - 0.04) < 1e-8);
  assert.equal(property.moveModelObject(entry.id, 4, 5), true);
  assert.ok(Math.abs(light.position.x - 4) < 0.1);
  assert.ok(Math.abs(light.position.z - 5) < 0.1);
  object.visible = false;
  property.syncModelActivity();
  assert.equal(light.visible, false);
  object.visible = true;
  property.syncModelActivity();
  assert.equal(light.visible, true);
  const pulse = object.children[0];
  const pulseBase = pulse.scale.x;
  for (const [state, connected] of [['off', true], ['unknown', true], ['unavailable', true], ['on', false]]) {
    apply('on');
    property.updateModelActivity(1.2);
    assert.ok(pulse.scale.x > pulseBase);
    apply(state, connected);
    meshes.forEach((mesh, index) => assert.equal(mesh.material, originals[index]));
    assert.equal(light.visible, false);
    assert.equal(light.intensity, 0);
    assert.equal(pulse.scale.x, pulseBase);
    assert.equal(property.updateModelActivity(0.1), false);
  }
  apply('on');
  restoreBindingEffects(property);
  assert.equal(light.visible, false);
});

test('active models breathe from their base without changing saved transforms, materials or other models', () => {
  let result = addModelToLayout(createScratchLayout(), { kind: 'smart-plug', x: 2, z: 3 });
  const id = result.model.id;
  result = updateModelInLayout(result.layout, id, { scale: 1.7, rotation: Math.PI / 3, surfaceOffset: 0.4 });
  result = addModelToLayout(result.layout, { kind: 'smart-plug', x: 5, z: 3 });
  const property = createProperty(result.layout);
  const object = property.modelEntriesMap.get(id).object;
  const originalBounds = new Box3().setFromObject(object);
  const originalLayout = JSON.stringify(result.layout);
  const originalPosition = object.position.toArray();
  const originalScale = object.scale.toArray();
  const originalRotation = object.rotation.toArray();
  const originalChildren = [...object.children];
  const pulse = object.children[0];
  const pulseBase = pulse.scale.x;
  const otherObject = property.modelEntriesMap.get(result.model.id).object;
  const otherScale = otherObject.children[0].scale.toArray();
  const meshes = object.getObjectsByProperty('isMesh', true);
  const materials = meshes.map(mesh => mesh.material);
  const bindings = [{
    id: 'pulse', target: { kind: 'model', objectId: id }, entityId: 'switch.plug',
    roles: ['visual'], effects: [],
  }];
  const apply = () => applyBindingEffects({
    model: property, layout: result.layout, bindings, states: { 'switch.plug': { state: 'on' } },
  });
  apply();
  const labelAnchor = property.getModelLabelAnchor(id, new Vector3()).toArray();
  assert.deepEqual(object.children, originalChildren);
  assert.equal(property.updateModelActivity(1.2), true);
  assert.equal(pulse.scale.x, pulseBase * 1.06);
  assert.deepEqual(property.getModelLabelAnchor(id, new Vector3()).toArray(), labelAnchor);
  const peakBounds = new Box3().setFromObject(object);
  assert.ok(Math.abs(peakBounds.min.y - originalBounds.min.y) < 1e-8);
  assert.ok(Math.abs(peakBounds.getSize(new Vector3()).y / originalBounds.getSize(new Vector3()).y - 1.06) < 1e-8);
  assert.deepEqual(object.position.toArray(), originalPosition);
  assert.deepEqual(object.scale.toArray(), originalScale);
  assert.deepEqual(object.rotation.toArray(), originalRotation);
  assert.equal(JSON.stringify(result.layout), originalLayout);
  meshes.forEach((mesh, index) => assert.equal(mesh.material, materials[index]));
  assert.deepEqual(otherObject.children[0].scale.toArray(), otherScale);
  const light = property.root.getObjectByName(`Entity halo ${id}`);
  const lightPosition = light.position.toArray();
  const lightDistance = light.distance;
  property.setEntityStates({});
  apply();
  assert.equal(pulse.scale.x, pulseBase * 1.06, 'polling does not restart the pulse');
  assert.deepEqual(light.position.toArray(), lightPosition);
  assert.equal(light.distance, lightDistance);
  property.updateModelActivity(1.2);
  assert.equal(pulse.scale.x, pulseBase);
  property.updateModelActivity(1.2);
  property.moveModelObject(id, 7, 8);
  assert.equal(pulse.scale.x, pulseBase * 1.06);
  assert.equal(object.position.x, 7);
  assert.equal(object.position.z, 8);
  assert.ok(Math.abs(new Box3().setFromObject(object).min.y - originalBounds.min.y) < 1e-8);
  restoreBindingEffects(property);
  assert.equal(pulse.scale.x, pulseBase);
  assert.equal(property.updateModelActivity(0.1), false);
});

test('reduced motion, editing and hidden layers stop pulsing while visible activity lights remain steady', () => {
  const { layout, model: entry } = addModelToLayout(createScratchLayout(), { kind: 'smart-plug', x: 0, z: 0 });
  const property = createProperty(layout);
  const object = property.modelEntriesMap.get(entry.id).object;
  property.setModelActivity(entry.id, true, 0xffd670);
  const pulse = object.children[0];
  const pulseBase = pulse.scale.x;
  const light = property.root.getObjectByName(`Entity halo ${entry.id}`);
  property.updateModelActivity(1.2);
  assert.equal(property.updateModelActivity(0.1, { animate: false }), false);
  assert.equal(pulse.scale.x, pulseBase);
  assert.equal(light.visible, true);
  assert.ok(light.intensity > 0);
  assert.equal(property.updateModelActivity(1.2), true);
  assert.equal(pulse.scale.x, pulseBase * 1.06);
  property.garden.visible = false;
  property.syncModelActivity();
  assert.equal(pulse.scale.x, pulseBase);
  assert.equal(light.visible, false);
  assert.equal(property.updateModelActivity(0.1), false);
  property.garden.visible = true;
  assert.equal(property.updateModelActivity(1.2), true);
  assert.equal(light.visible, true);
  property.setModelActivity(entry.id, false);
  assert.equal(pulse.scale.x, pulseBase);
  assert.equal(property.updateModelActivity(0.1), false);
  property.setModelActivity(entry.id, true, 0xffd670);
  property.updateModelActivity(1.2);
  property.rebuildModels(layout.models);
  assert.equal(property.updateModelActivity(0.1), false);
  assert.equal(property.root.getObjectByName(`Entity halo ${entry.id}`), undefined);
  assert.notEqual(property.modelEntriesMap.get(entry.id).object, object);
});

test('moving an active bush preserves its catalog hierarchy and terrain-grounded foliage', () => {
  const { layout, model: entry } = addModelToLayout(createScratchLayout(), { kind: 'flowering-bush', x: 0, z: 0 });
  const property = createProperty(layout);
  const reference = createProperty(layout);
  const object = property.modelEntriesMap.get(entry.id).object;
  const children = [...object.children];
  property.setModelActivity(entry.id, true, 0xffd670);
  property.updateModelActivity(1.2);
  assert.deepEqual(object.children, children);
  property.moveModelObject(entry.id, 4, 5);
  reference.moveModelObject(entry.id, 4, 5);
  property.setModelActivity(entry.id, false);
  const expected = reference.modelEntriesMap.get(entry.id).object;
  assert.deepEqual(object.position.toArray(), expected.position.toArray());
  object.children.forEach((child, index) => {
    assert.deepEqual(child.position.toArray(), expected.children[index].position.toArray());
    assert.deepEqual(child.scale.toArray(), expected.children[index].scale.toArray());
  });
});
