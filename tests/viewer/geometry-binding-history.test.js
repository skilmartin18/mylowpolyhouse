import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addLightToLayout, addModelToLayout, addOpeningToWall, addOutbuildingToLayout,
  addRoomLabelToLayout, addSlabToLayout, addSurfaceToLayout, addWallToLayout,
  autoGenerateRoofFromWalls, createHistory, createScratchLayout, removeCameraFromLayout,
  removeElementFromLayout, removeOpeningFromLayout, updateRoomLabel, validateLayout,
} from '../../viewer/src/editor/editor-state.js';
import { projectTargets } from '../../shared/project-document.js';

function applied(result) {
  assert.equal(result.error, undefined);
  return result.layout;
}

function fixture() {
  let layout = createScratchLayout();
  for (const [a, b] of [
    [[0, 0], [4, 0]], [[4, 0], [4, 3]], [[4, 3], [0, 3]], [[0, 3], [0, 0]],
  ]) layout = applied(addWallToLayout(layout, { a, b, exterior: true, groupId: 'home' }));
  layout = applied(addOpeningToWall(layout, layout.walls[0].id, {
    id: 'home-door', start: 0.2, end: 0.4, sill: 0, head: 2, kind: 'door',
  }));
  layout = applied(autoGenerateRoofFromWalls(layout, { groupId: 'home' }));
  layout = applied(addRoomLabelToLayout(layout, { name: 'Living', at: [2, 1] }));
  layout = applied(addSurfaceToLayout(layout, { points: [[0, 3], [4, 3], [4, 4], [0, 4]] }));
  layout = applied(addSlabToLayout(layout, { points: [[0, 0], [4, 0], [4, 3], [0, 3]] }));
  layout = applied(addModelToLayout(layout, { kind: 'sofa', x: 2, z: 1, seed: 1 }));
  layout = applied(addOutbuildingToLayout(layout, { name: 'Workshop', center: [8, 8] }));
  layout = applied(addLightToLayout(layout, {
    name: 'Workshop light', at: [8, 8], parentKind: 'outbuilding', parentName: 'Workshop',
  }));
  layout = applied(addWallToLayout(layout, { a: [7, 8], b: [9, 8] }));
  layout.walls.at(-1).outbuildingName = 'Workshop';
  layout = applied(addOpeningToWall(layout, layout.walls.at(-1).id, {
    id: 'workshop-door', start: 0.1, end: 0.5, sill: 0, head: 2, kind: 'door',
  }));
  layout.bindings = projectTargets(layout).map(({ kind, object }, index) => ({
    id: `binding-${index}`, target: { kind, objectId: object.id },
    entityId: 'light.shared', roles: ['status'], primary: false, effects: [],
  }));
  layout.bindings.push({
    id: 'already-unresolved', target: { kind: 'model', objectId: 'unresolved-before-deletion' },
    entityId: 'sensor.offline', roles: ['status'], primary: false, effects: [],
  });
  return layout;
}

function removedBindingIds(before, after) {
  const kept = new Set(after.bindings.map(binding => binding.id));
  return before.bindings.filter(binding => !kept.has(binding.id)).map(binding => binding.target);
}

test('deleting each supported target prunes only its history binding mirror and undo restores both', () => {
  for (const [type, collection] of [
    ['room', 'rooms'], ['surface', 'surfaces'], ['model', 'models'],
    ['light', 'lights'], ['slab', 'slabs'], ['roof', 'roofs'],
  ]) {
    const layout = fixture();
    const id = layout[collection][0].id;
    const before = structuredClone(layout);
    const history = createHistory(layout);
    const next = applied(removeElementFromLayout(history.current, { type, id }));
    assert.deepEqual(removedBindingIds(layout, next), [{ kind: type, objectId: id }]);
    assert.deepEqual(layout, before);
    assert.ok(next.bindings.some(binding => binding.id === 'already-unresolved'));
    history.push(next);
    assert.deepEqual(history.undo(), layout);
    assert.deepEqual(history.redo(), next);
  }
});

test('wall and individual opening deletion prune the correct typed targets without touching other associations', () => {
  const layout = fixture();
  const wallId = layout.walls[0].id;
  const opened = applied(removeOpeningFromLayout(layout, wallId, 'home-door'));
  assert.deepEqual(removedBindingIds(layout, opened), [{ kind: 'opening', objectId: 'home-door' }]);
  assert.ok(opened.bindings.some(binding => binding.target.kind === 'wall' && binding.target.objectId === wallId));
  const removed = applied(removeElementFromLayout(layout, { type: 'wall', id: wallId }));
  assert.deepEqual(removedBindingIds(layout, removed), [
    { kind: 'wall', objectId: wallId }, { kind: 'opening', objectId: 'home-door' },
  ]);
  const history = createHistory(layout);
  history.push(removed);
  assert.deepEqual(history.undo(), layout);
  assert.equal(history.current.walls[0].openings[0].id, 'home-door');
  assert.deepEqual(history.redo(), removed);
  assert.deepEqual(validateLayout(JSON.parse(JSON.stringify(opened))).bindings, opened.bindings);
});

test('outbuilding deletion atomically removes bindings for attached lights, internal walls and their openings', () => {
  const layout = fixture();
  const id = layout.outbuildings[0].id;
  const wallId = layout.walls.at(-1).id;
  const lightId = layout.lights[0].id;
  const next = applied(removeElementFromLayout(layout, { type: 'outbuilding', id }));
  assert.deepEqual(removedBindingIds(layout, next), [
    { kind: 'wall', objectId: wallId }, { kind: 'opening', objectId: 'workshop-door' },
    { kind: 'outbuilding', objectId: id }, { kind: 'light', objectId: lightId },
  ]);
  assert.equal(next.walls.length, 4);
  assert.equal(next.lights.length, 0);
  assert.equal(next.outbuildings.length, 0);
  const history = createHistory(layout);
  history.push(next);
  assert.deepEqual(history.undo(), layout);
  assert.deepEqual(history.redo(), next);
});

test('camera deletion, failed deletion and edits preserve transactional binding snapshot semantics', () => {
  const layout = fixture();
  const next = applied(removeCameraFromLayout(layout, layout.cameras[0].id));
  assert.deepEqual(removedBindingIds(layout, next), [{ kind: 'camera', objectId: layout.cameras[0].id }]);
  const validated = validateLayout(layout);
  assert.deepEqual(validated.bindings, layout.bindings);
  validated.bindings[0].roles.push('visual');
  assert.deepEqual(layout.bindings[0].roles, ['status']);
  const renamed = applied(updateRoomLabel(layout, layout.rooms[0].id, { name: 'Renamed' }));
  assert.deepEqual(renamed.bindings, layout.bindings);
  const before = structuredClone(layout);
  assert.ok(removeElementFromLayout(layout, { type: 'model', id: 'not-found' }).error);
  assert.ok(removeOpeningFromLayout(layout, layout.walls[0].id, 'not-found').error);
  assert.deepEqual(layout, before);
  const legacy = createScratchLayout();
  const legacyWithWall = applied(addWallToLayout(legacy, { a: [0, 0], b: [1, 0] }));
  const removed = applied(removeElementFromLayout(legacyWithWall, { type: 'wall', id: legacyWithWall.walls[0].id }));
  assert.equal(Object.hasOwn(removed, 'bindings'), false);
});
