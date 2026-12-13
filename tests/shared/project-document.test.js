import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultLayout, setDefaultCameraInLayout } from '../../viewer/src/editor/editor-state.js';
import { DEFAULT_PRESENTATION, getProjectPresentation, legacyPublishedLayout, migrateProject, validateProject } from '../../shared/project-document.js';
import { exportProjectPackage, importProjectPackage } from '../../viewer/src/projects/project-package.js';
import { createHash } from 'node:crypto';

const empty = () => ({ version: 1, walls: [], rooms: [], surfaces: [] });

test('default camera pose survives migration, publication layout and portable backups', async () => {
  const layout = createDefaultLayout();
  const selected = layout.cameras[2].id;
  const next = setDefaultCameraInLayout(layout, selected, { position: [-5, 17, -23], target: [1, 0, -9], zoom: 1.3 }).layout;
  const project = migrateProject(next);
  assert.equal(validateProject(project).layout.defaultCameraId, selected);
  assert.equal(migrateProject(project).layout.defaultCameraId, selected);
  assert.equal(legacyPublishedLayout(project).defaultCameraId, selected);
  const backup = await exportProjectPackage(project);
  const restored = await importProjectPackage(backup, { api: { create: async document => document } });
  assert.equal(restored.layout.defaultCameraId, selected);
  assert.deepEqual(restored.layout.cameras, project.layout.cameras);
  for (const defaultCameraId of ['missing', '', null, 1]) {
    assert.throws(() => validateProject({ ...project, layout: { ...project.layout, defaultCameraId } }), /default camera/);
  }
  assert.equal(validateProject(migrateProject(empty())).layout.defaultCameraId, undefined);
});

test('entity label offsets survive validation, migration and portable backups', async () => {
  const project = migrateProject(createDefaultLayout());
  project.bindings.push({
    id: 'entity-label', target: { kind: 'model', objectId: project.layout.models[0].id },
    entityId: 'switch.plug', label: 'PC power', labelOffset: [84.25, -62.5], roles: ['status'],
  });
  validateProject(project);
  assert.deepEqual(migrateProject(project).bindings[0].labelOffset, [84.25, -62.5]);
  const backup = await exportProjectPackage(project);
  const restored = await importProjectPackage(backup, { api: { create: async document => document } });
  assert.deepEqual(restored.bindings[0].labelOffset, [84.25, -62.5]);
  for (const labelOffset of [null, 8, [], [1], [1, 2, 3], ['1', 2], [NaN, 0], [Infinity, 0]]) {
    const invalid = structuredClone(project);
    invalid.bindings[0].labelOffset = labelOffset;
    assert.throws(() => validateProject(invalid), /label offset|finite/);
  }
});

test('time-series associations survive project validation, migration and portable backups', async () => {
  const project = migrateProject(createDefaultLayout());
  project.bindings.push({
    id: 'numeric-history', target: { kind: 'model', objectId: project.layout.models[0].id },
    entityId: 'sensor.power', roles: ['status', 'timeseries'], primary: true, effects: [],
  });
  validateProject(project);
  assert.deepEqual(migrateProject(project).bindings[0].roles, ['status', 'timeseries']);
  const backup = await exportProjectPackage(project);
  const restored = await importProjectPackage(backup, { api: { create: async document => document } });
  assert.deepEqual(restored.bindings[0].roles, ['status', 'timeseries']);
});
test('presentation defaults preserve existing projects and optional custom display settings travel in portable projects', async () => {
  const original = migrateProject(empty());
  assert.equal(Object.hasOwn(original, 'presentation'), false);
  const defaults = getProjectPresentation(original);
  assert.deepEqual(defaults, DEFAULT_PRESENTATION);
  defaults.title = 'Local change';
  assert.equal(DEFAULT_PRESENTATION.title, 'mylowpolyhouse');
  const presentation = { title: '<My home>', description: '', showWeather: false, showElectricity: true };
  const custom = { ...original, presentation };
  assert.equal(validateProject(custom), custom);
  assert.deepEqual(migrateProject(custom).presentation, presentation);
  assert.deepEqual(migrateProject({ layout: empty(), presentation }).presentation, presentation);
  const exported = await exportProjectPackage(custom);
  const imported = await importProjectPackage(exported, { api: { create: async document => document } });
  assert.deepEqual(imported.presentation, presentation);
  assert.deepEqual(getProjectPresentation({ presentation: { title: '' } }), { ...DEFAULT_PRESENTATION, title: '' });
});

test('invalid presentation values cannot enter a project', () => {
  const document = migrateProject(empty());
  for (const presentation of [
    null, [], { title: false }, { title: 'x'.repeat(201) }, { description: 'x'.repeat(1001) },
    { description: {} }, { showWeather: 'false' }, { showElectricity: 0 }, { unexpected: true },
  ]) {
    assert.throws(() => validateProject({ ...document, presentation }), /presentation/);
  }
});

test('v1 migration is pure, preserves all supported geometry/extra settings and stable target IDs', () => {
  const layout = createDefaultLayout();
  layout.underlay = { width: 42, rotation: 0.4, opacity: 0.2 };
  layout.extraEditorSetting = { enabled: true };
  layout.models[0].haEntityId = 'sensor.garden';
  delete layout.models[0].id;
  const before = structuredClone(layout);
  const migrated = migrateProject(layout);
  assert.deepEqual(layout, before);
  assert.equal(migrated.schemaVersion, 2);
  assert.deepEqual(migrated.layout.underlay, layout.underlay);
  assert.deepEqual(migrated.layout.extraEditorSetting, layout.extraEditorSetting);
  assert.equal(migrated.bindings[0].entityId, 'sensor.garden');
  assert.equal(migrated.bindings[0].target.objectId, migrated.layout.models[0].id);
  const id = migrated.layout.models[0].id;
  assert.equal(migrateProject(layout).layout.models[0].id, id);
  migrated.layout.models.reverse();
  assert.ok(migrated.layout.models.some(model => model.id === id));
  assert.deepEqual(migrateProject(migrated), migrated);
});

test('migration handles missing opening IDs and rejects ambiguous legacy name mappings', () => {
  const layout = empty();
  layout.rooms = [{ name: 'Lounge', at: [0, 0] }, { name: 'Lounge', at: [1, 0] }];
  layout.entityMappings = { Lounge: 'light.lounge' };
  assert.throws(() => migrateProject(layout), /ambiguous/);
  delete layout.entityMappings;
  layout.walls = [{ a: [0, 0], b: [1, 0], openings: [{ start: 0.2, end: 0.4, haEntityId: 'binary_sensor.door' }] }];
  const result = migrateProject(layout);
  assert.ok(result.layout.walls[0].id);
  assert.ok(result.layout.walls[0].openings[0].id);
  assert.equal(result.bindings[0].target.kind, 'opening');
});

test('invalid and future schemas, credentials, live state and unsafe keys are rejected', () => {
  const document = migrateProject(empty());
  for (const version of [3, 99, '2']) assert.throws(() => migrateProject({ ...document, schemaVersion: version }), /Unsupported/);
  assert.throws(() => migrateProject({ ...empty(), version: 3 }), /Unsupported/);
  assert.throws(() => validateProject({ ...document, projectId: '../../viewer/outside' }), /projectId/);
  assert.throws(() => validateProject({ ...document, weather: { token: 'secret' } }), /credentials/);
  assert.throws(() => validateProject({ ...document, energy: { states: {} } }), /live states/);
  assert.throws(() => validateProject(JSON.parse('{"__proto__":{}}')), /unsafe/);
  assert.throws(() => validateProject({ ...document, layout: { ...empty(), unknown: NaN } }), /finite/);
});

test('binding validation enforces stable target, unique entity pair, roles and syntax', () => {
  const document = migrateProject({ ...empty(), rooms: [{ id: 'room-a', name: 'A', at: [0, 0] }] });
  const binding = { id: 'binding-a', target: { kind: 'room', objectId: 'room-a' }, entityId: 'light.lounge', roles: ['status', 'control'] };
  document.bindings.push(binding);
  assert.equal(validateProject(document), document);
  document.bindings.push({ ...binding, id: 'binding-b' });
  assert.throws(() => validateProject(document), /Duplicate binding target/);
  document.bindings.pop();
  binding.entityId = 'not-an-entity';
  assert.throws(() => validateProject(document), /entityId/);
  binding.entityId = 'sensor.offline_allowed';
  binding.target.objectId = 'deleted';
  assert.throws(() => validateProject(document), /Missing binding target/);
});

test('portable package validates complete content hashes before any upload/create', async () => {
  const bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const id = `sha256-${createHash('sha256').update(bytes).digest('hex')}`;
  const document = migrateProject(empty());
  document.assets = [{ id, mediaType: 'image/png', size: bytes.length }];
  const pack = await exportProjectPackage(document, { getAsset: async () => bytes });
  let uploads = 0;
  const api = { uploadAsset: async () => { uploads++; return { id }; }, create: async doc => doc };
  const imported = await importProjectPackage(pack, { api, projectId: 'copy' });
  assert.equal(imported.projectId, 'copy');
  assert.equal(uploads, 1);
  pack.assets[0].base64 = btoa('corrupt!');
  await assert.rejects(importProjectPackage(pack, { api }), /hash mismatch/);
  assert.equal(uploads, 1);
});

test('legacy published layout projects explicit primary bindings without mutating central associations', () => {
  const document = migrateProject({ ...empty(), lights: [{ id: 'fixture', at: [1, 2], haEntityId: 'light.original' }] });
  document.bindings.push({
    id: 'binding-primary', target: { kind: 'light', objectId: 'fixture' },
    entityId: 'light.primary', roles: ['status', 'light'], primary: true,
  });
  const legacy = legacyPublishedLayout(document);
  assert.equal(legacy.lights[0].haEntityId, 'light.primary');
  assert.equal(document.layout.lights[0].haEntityId, undefined);
  assert.equal(document.bindings.length, 2);
});

test('raw and wrapped v1 imports move history bindings into the central collection without data loss', () => {
  const binding = {
    id: 'binding-light', target: { kind: 'light', objectId: 'fixture' },
    entityId: 'light.lounge', roles: ['status', 'light'], primary: true,
    effects: [{ type: 'lightIntensity', priority: 1 }],
  };
  const layout = { ...empty(), lights: [{ id: 'fixture', at: [0, 0] }], bindings: [binding], extra: { retained: true } };
  const before = structuredClone(layout);
  for (const input of [layout, { layout }]) {
    const migrated = migrateProject(input);
    assert.equal(Object.hasOwn(migrated.layout, 'bindings'), false);
    assert.deepEqual(migrated.bindings[0], { label: '', ...binding });
    assert.deepEqual(migrated.layout.extra, { retained: true });
    assert.deepEqual(migrateProject(migrated), migrated);
  }
  assert.deepEqual(layout, before);
});

test('v2 history binding imports merge roles and effects while preserving central binding identity', () => {
  const document = migrateProject({ ...empty(), lights: [{ id: 'fixture', at: [0, 0] }] });
  document.bindings = [{
    id: 'central', target: { kind: 'light', objectId: 'fixture' }, entityId: 'light.lounge',
    roles: ['status'], primary: false, effects: [{ type: 'emissive', priority: 1 }],
  }];
  document.layout.bindings = [{
    id: 'history', target: { kind: 'light', objectId: 'fixture' }, entityId: 'light.lounge',
    roles: ['light'], primary: true, effects: [{ type: 'lightIntensity', priority: 2 }],
  }];
  assert.throws(() => validateProject(document), /layout.bindings/);
  const migrated = migrateProject(document);
  assert.equal(migrated.bindings.length, 1);
  assert.equal(migrated.bindings[0].id, 'central');
  assert.equal(migrated.bindings[0].primary, false);
  assert.deepEqual(migrated.bindings[0].roles, ['status', 'light']);
  assert.equal(migrated.bindings[0].effects.length, 2);
  assert.equal(Object.hasOwn(migrated.layout, 'bindings'), false);
  assert.deepEqual(migrateProject(migrated), migrated);
  assert.ok(document.layout.bindings);
  assert.throws(() => migrateProject({ ...document, layout: { ...document.layout, bindings: {} } }), /layout.bindings must be an array/);
});
