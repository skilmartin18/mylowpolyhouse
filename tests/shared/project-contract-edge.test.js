import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateProject, validateProject } from '../../shared/project-document.js';

const empty = () => ({ version: 1, walls: [], rooms: [], surfaces: [] });

test('project envelope metadata cannot enter the editable document', () => {
  const document = migrateProject(empty());
  for (const key of ['draftRevision', 'publishedRevision', 'status', 'etag']) {
    assert.throws(() => validateProject({ ...document, [key]: 1 }), /outside the document/);
  }
  assert.throws(() => validateProject({ ...document, projectId: undefined }), /projectId/);
  document.layout.extra = { retained: true };
  validateProject(document);
});

test('validator checks every supported geometry boundary without losing editor extensions', () => {
  const document = migrateProject(empty());
  for (const patch of [
    { models: [{ id: 'm', kind: 'plant', x: 'bad', z: 0 }] },
    { walls: [{ id: 'w', a: [0, 0], b: [0, 0] }] },
    { rooms: [{ id: 'r', name: 'bad', at: [0] }] },
    { surfaces: [{ id: 's', points: [[0, 0]] }] },
    { roofs: [{ id: 'roof', boundsWorld: [2, 2, 1, 1] }] },
    { slabs: [{ id: 'slab', points: [[0, 0], [1, 0], [0, 1]], thickness: -1 }] },
    { cameras: [{ id: 'cam', position: [1, 2], target: [0, 0, 0] }] },
  ]) assert.throws(() => validateProject({ ...document, layout: { ...document.layout, ...patch } }), /Invalid|differ/);
  assert.throws(() => migrateProject({ ...empty(), walls: [null] }), /Invalid wall/);
  assert.throws(() => migrateProject({ ...empty(), walls: [{ openings: 'bad' }] }), /openings/);
});

test('migration handles optional undefined editor properties but rejects cycles and non-JSON data', () => {
  const input = { ...empty(), extra: { optional: undefined, kept: [0, 'yes'] } };
  const result = migrateProject(input);
  assert.deepEqual(result.layout.extra, { kept: [0, 'yes'] });
  assert.ok('optional' in input.extra);
  const cycle = {};
  cycle.self = cycle;
  assert.throws(() => migrateProject(cycle), /circular/);
  assert.throws(() => migrateProject({ ...empty(), extra: () => 1 }), /JSON/);
  assert.throws(() => migrateProject({ ...empty(), extra: Infinity }), /finite/);
  assert.throws(() => migrateProject({ ...empty(), hass: {} }), /credentials/);
});

test('legacy scoped name adapters distinguish rooms from lights without guessing duplicates', () => {
  const layout = {
    ...empty(), lights: [{ id: 'light', name: 'Same', at: [1, 1], haEntityId: 'light.kitchen' }],
    rooms: [{ id: 'room', name: 'Same', at: [1, 1] }],
  };
  const document = migrateProject({ layout, light_mapping: { Same: 'light.kitchen' }, room_sensors: { Same: 'sensor.temperature' } });
  assert.equal(document.bindings.length, 2);
  assert.equal(document.bindings.find(binding => binding.entityId === 'light.kitchen').target.kind, 'light');
  assert.equal(document.bindings.find(binding => binding.entityId === 'sensor.temperature').target.kind, 'room');
  assert.equal(layout.lights[0].haEntityId, 'light.kitchen');
  assert.throws(() => migrateProject({ layout, entityMappings: { Same: 'sensor.temperature' } }), /ambiguous/);
});
