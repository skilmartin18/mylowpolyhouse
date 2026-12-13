import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import {
  addModelToLayout, createDefaultLayout, createScratchLayout, moveModelInLayout,
  removeElementFromLayout, updateModelInLayout, validateLayout,
} from '../../viewer/src/editor/editor-state.js';
import { createProperty } from '../../viewer/src/scene/model.js';
import { SOLAR_MODELS, buildSolarModel, migrateLegacySolarModels } from '../../viewer/src/models/solar-models.js';
import { migrateProject } from '../../shared/project-document.js';
import { addBinding, getTargetBindings, resolveTarget } from '../../viewer/src/ha/binding-engine.js';

test('explicit solar arrays are editable models at supplied positions and elevations', () => {
  const layout = addModelToLayout(createScratchLayout(), { kind: 'solar-array', x: -7, z: 6, surfaceOffset: 3.4 }).layout;
  layout.roofs = [{
    id: 'synthetic-flat-roof', name: 'Flat roof', boundsWorld: [-10,1,-4,11],
    style: 'flat', baseY: 3.38, rise: 0, overhang: 0, material: 'roof',
  }];
  const arrays = layout.models.filter(model => model.kind === 'solar-array');
  assert.equal(arrays.length, 1);
  const property = createProperty(layout);
  const { object } = property.modelEntriesMap.get(arrays[0].id);
  const bounds = new Box3().setFromObject(object);
  assert.ok(Math.abs(bounds.min.y - (property.floorElevation + 3.4)) < 1e-8);
  assert.ok(Math.abs(bounds.getSize(new Vector3()).x - (4.4 - 0.035)) < 1e-8);
  assert.ok(Math.abs(bounds.getSize(new Vector3()).z - (7 - 0.035)) < 1e-8);
  assert.deepEqual([object.position.x, object.position.z], [-7,6]);
  assert.equal(object.children.filter(child => child.name === 'Solar panel frame').length, 16);
  const roof = property.customRoofObjects.find(child => child.userData.roofId === 'synthetic-flat-roof');
  const roofBounds = new Box3().setFromObject(roof);
  assert.equal(roof.material.map, null);
  for (const panel of object.children.filter(child => child.name === 'Solar panel frame')) {
    const panelBounds = new Box3().setFromObject(panel);
    assert.ok(Math.abs(roofBounds.max.y - panelBounds.min.y) < 1e-6);
    assert.ok(panelBounds.min.x >= roofBounds.min.x && panelBounds.max.x <= roofBounds.max.x);
    assert.ok(panelBounds.min.z >= roofBounds.min.z && panelBounds.max.z <= roofBounds.max.z);
    assert.equal(panel.rotation.z, 0);
  }
  object.traverse(child => assert.equal(child.userData.modelId, arrays[0].id));
  assert.equal(property.roof.getObjectByName('Solar panel'), undefined, 'no duplicate hardcoded array remains');
  property.setRoofsVisible(false);
  assert.equal(object.visible, false);
  property.setRoofsVisible(true);
  assert.equal(object.visible, true);
  object.userData.modelsVisible = false;
  property.setRoofsVisible(true);
  assert.equal(object.visible, false);
  assert.equal(createProperty(createScratchLayout()).modelEntriesMap.size, 0);
});

test('legacy solar migration is deterministic, nonmutating and does not resurrect deleted panels', () => {
  const legacy = createDefaultLayout();
  delete legacy.solarModelsMigrated;
  legacy.models = legacy.models.filter(model => model.kind !== 'solar-array');
  const before = structuredClone(legacy);
  const migrated = validateLayout(legacy);
  assert.deepEqual(legacy, before);
  assert.deepEqual(migrated.models.map(model => model.id), legacy.models.map(model => model.id));
  assert.equal(migrated.models.some(model => model.kind === 'solar-array'), false);
  assert.equal(migrateLegacySolarModels(migrated), migrated);
  assert.equal(createProperty(legacy).modelEntriesMap.size, legacy.models.length);
  const explicit = addModelToLayout(migrated, { kind: 'solar-array', x: 2, z: -4 });
  const deleted = removeElementFromLayout(explicit.layout, { type: 'model', id: explicit.model.id });
  assert.equal(deleted.error, undefined);
  const restored = validateLayout(JSON.parse(JSON.stringify(deleted.layout)));
  assert.equal(restored.models.some(model => model.kind === 'solar-array'), false);
  assert.equal(createProperty(restored).modelEntriesMap.has(explicit.model.id), false);
  const scratch = createScratchLayout();
  delete scratch.solarModelsMigrated;
  assert.deepEqual(validateLayout(scratch).models, []);
});

test('solar migration preserves explicit IDs, positions and legacy bindings without inventing models', () => {
  const layout = createScratchLayout();
  layout.scratch = false;
  delete layout.solarModelsMigrated;
  layout.models = [
    { id: 'model-solar-array-1', kind: 'desk', x: 0, z: 0 },
    { id: 'explicit-solar', kind: 'solar-panel', x: 5, z: -2, haEntityId: 'sensor.synthetic_solar' },
  ];
  layout.bindings = [{ id: 'solar-binding', target: { kind: 'model', objectId: 'explicit-solar' }, entityId: 'sensor.synthetic_solar', roles: ['status'] }];
  const before = structuredClone(layout);
  const migrated = migrateLegacySolarModels(layout);
  assert.deepEqual(migrated.models, before.models);
  assert.deepEqual(migrated.bindings, before.bindings);
  assert.deepEqual(layout, before);
  delete migrated.solarModelsMigrated;
  assert.equal(migrateLegacySolarModels(migrated).models.length, 2);
});

test('both solar models support transforms, entity associations and project round trips', () => {
  for (const meta of SOLAR_MODELS) {
    let { layout, model } = addModelToLayout(createScratchLayout(), { kind: meta.id, x: 2, z: 3 });
    assert.equal(model.kind, meta.id);
    assert.equal(model.surfaceOffset, meta.defaultSurfaceOffset);
    ({ layout } = updateModelInLayout(layout, model.id, { rotation: Math.PI / 2, scale: 1.5, surfaceOffset: 4.2 }));
    ({ layout } = moveModelInLayout(layout, model.id, -4, 8));
    const target = { kind: 'model', objectId: model.id };
    const project = addBinding(migrateProject(layout), {
      id: `binding-${meta.id}`, target, entityId: 'sensor.solar_generation',
      roles: ['status', 'energy-source'],
    });
    const restored = migrateProject(JSON.parse(JSON.stringify(project)));
    assert.equal(getTargetBindings(restored, target)[0].entityId, 'sensor.solar_generation');
    assert.equal(resolveTarget(restored, target).surfaceOffset, 4.2);
    const property = createProperty(restored.layout);
    const { object } = property.modelEntriesMap.get(model.id);
    assert.deepEqual(object.position.toArray(), [-4, property.floorElevation + 4.2, 8]);
    assert.equal(object.rotation.y, Math.PI / 2);
    assert.equal(object.scale.x, 1.5);
    assert.ok(property.moveModelObject(model.id, 9, 10));
    assert.deepEqual(object.position.toArray(), [9, property.floorElevation + 4.2, 10]);
    const bounds = new Box3().setFromObject(buildSolarModel(meta.id));
    assert.ok(bounds.getSize(new Vector3()).toArray().every(value => Number.isFinite(value) && value > 0));
  }
  assert.throws(() => buildSolarModel('missing'), /Unknown solar model/);
});
