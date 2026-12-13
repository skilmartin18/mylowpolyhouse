import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Vector3 } from 'three';
import { createProperty } from '../../viewer/src/scene/model.js';
import {
  SURFACE_TEXTURES,
  addCameraToLayout,
  addLightToLayout,
  addModelToLayout,
  addOpeningToWall,
  addOutbuildingToLayout,
  addRoomLabelToLayout,
  addSlabToLayout,
  addSurfaceToLayout,
  addWallToLayout,
  autoGenerateRoofFromWalls,
  computeOpeningOnWall,
  createDefaultLayout,
  defaultCameras,
  getDefaultCamera,
  getLayoutCameras,
  createHistory,
  createScratchLayout,
  findNearestWall,
  findOpeningAtPoint,
  loadEditorLayout,
  moveLightInLayout,
  moveModelInLayout,
  moveOpeningInLayout,
  moveOutbuildingInLayout,
  moveSurfaceInLayout,
  moveWallInLayout,
  removeCameraFromLayout,
  removeElementFromLayout,
  removeOpeningFromLayout,
  resizeOutbuildingInLayout,
  saveEditorLayout,
  setDefaultCameraInLayout,
  snapFloorPoint,
  surfaceMaterial,
  updateCameraInLayout,
  updateLightInLayout,
  updateModelInLayout,
  updateOpeningInLayout,
  updateOutbuildingInLayout,
  updateRoofInLayout,
  updateRoomLabel,
  updateSlabInLayout,
  updateSurfaceTexture,
  updateWallInLayout,
  validateLayout,
} from '../../viewer/src/editor/editor-state.js';
import { modelCatalog } from '../../viewer/src/models/model-catalog.js';
import { createFlatLotConfig, parseAsciiGrid, parseCsvElevation, parseElevationFile } from '../../viewer/src/scene/terrain-custom.js';
import { deleteProject, listProjects, saveProject } from '../../viewer/src/projects/projects.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
}

test('editor layout loads default model when empty and round-trips through localStorage', () => {
  const storage = memoryStorage();
  const initial = loadEditorLayout(storage);
  assert.equal(initial.fromStorage, false);
  assert.equal(initial.layout.scratch, false);
  assert.deepEqual(initial.layout, createDefaultLayout());
  assert.ok(initial.layout.walls.length > 0);
  assert.ok(initial.layout.rooms.length > 0);
  assert.ok(initial.layout.surfaces.length > 0);

  const scratch = createScratchLayout();
  assert.equal(scratch.scratch, true);
  assert.equal(scratch.walls.length, 0);
  assert.equal(scratch.rooms.length, 0);
  assert.equal(scratch.surfaces.length, 0);

  saveEditorLayout(storage, scratch);
  const reloaded = loadEditorLayout(storage);
  assert.equal(reloaded.fromStorage, true);
  assert.equal(reloaded.layout.scratch, true);
  assert.deepEqual(reloaded.layout.walls, []);
});

test('wall placement snaps to existing bottom endpoints and builds walls starting at floorElevation', () => {
  let layout = createScratchLayout();
  const first = addWallToLayout(layout, { a: [0, 0], b: [4, 0], exterior: true });
  assert.equal(first.error, undefined);
  layout = first.layout;

  const snapped = snapFloorPoint([4.12, 0.08], layout.walls);
  assert.equal(snapped.snapped, 'endpoint');
  assert.deepEqual(snapped.point, [4, 0]);

  const second = addWallToLayout(layout, { a: snapped.point, b: [4, 3], exterior: false });
  assert.equal(second.error, undefined);
  layout = second.layout;

  const property = createProperty(layout);
  assert.ok(property.wallObjects.length >= 2);
  assert.ok(property.wallObjects.every(obj => typeof obj.userData.wallId === 'string'));

  // Verify wall base sits at floorElevation (bottom of wall) and extrudes upward.
  const partitionMesh = property.wallObjects.find(obj => obj.userData.wallId === second.wall.id);
  assert.ok(partitionMesh);
  const bounds = new Box3().setFromObject(partitionMesh);
  assert.ok(Math.abs(bounds.min.y - property.floorElevation) < 1e-4);
  assert.ok(Math.abs(bounds.max.y - (property.floorElevation + property.wallHeight)) < 1e-4);
});

test('doorway placement cuts an unobstructed opening in a wall and prevents overlap', () => {
  let layout = createScratchLayout();
  const added = addWallToLayout(layout, { a: [0, 0], b: [4, 0], exterior: false });
  layout = added.layout;
  const wall = added.wall;

  const nearest = findNearestWall(layout.walls, [2, 0.12], 0.5);
  assert.ok(nearest && nearest.wall.id === wall.id);
  assert.ok(Math.abs(nearest.t - 0.5) < 1e-6);

  const computed = computeOpeningOnWall(wall, nearest.t, { kind: 'door', width: 0.9 });
  assert.equal(computed.error, undefined);
  const withDoor = addOpeningToWall(layout, wall.id, computed.opening);
  assert.equal(withDoor.error, undefined);
  layout = withDoor.layout;

  const property = createProperty(layout);
  const solids = property.wallObjects.map(mesh => new Box3().setFromObject(mesh));
  // Doorway center at x=2, z=0 should be open at 1.0m above floor and solid at 2.3m (lintel).
  assert.ok(!solids.some(box => box.containsPoint(new Vector3(2, property.floorElevation + 1.0, 0))));
  assert.ok(solids.some(box => box.containsPoint(new Vector3(2, property.floorElevation + 2.3, 0))));

  // Adding a second doorway on a very short wall should fail cleanly.
  const tiny = addWallToLayout(layout, { a: [0, 2], b: [0.4, 2], exterior: false });
  const tooSmall = computeOpeningOnWall(tiny.wall, 0.5, { kind: 'door', width: 0.9 });
  assert.ok(tooSmall.error);
});

test('room labels can be added, renamed, moved, and removed', () => {
  let layout = createDefaultLayout();
  const room = layout.rooms[0];

  const renamed = updateRoomLabel(layout, room.id, { name: 'Sunroom' });
  assert.equal(renamed.error, undefined);
  assert.equal(renamed.room.name, 'Sunroom');
  layout = renamed.layout;

  const moved = updateRoomLabel(layout, room.id, { at: [1.5, -2.25] });
  assert.equal(moved.error, undefined);
  assert.deepEqual(moved.room.at, [1.5, -2.25]);
  layout = moved.layout;

  const added = addRoomLabelToLayout(layout, { name: 'Studio', at: [3, 4] });
  assert.equal(added.error, undefined);
  assert.equal(added.layout.rooms.length, layout.rooms.length + 1);

  const removed = removeElementFromLayout(added.layout, { type: 'room', id: added.room.id });
  assert.equal(removed.error, undefined);
  assert.equal(removed.layout.rooms.length, layout.rooms.length);
});

test('unified Add surface menu chooses from surface textures draped on terrain', () => {
  const ids = SURFACE_TEXTURES.map(t => t.id);
  assert.ok(ids.includes('paving') && ids.includes('lawn') && ids.includes('planting') && ids.includes('paver') && ids.includes('wood'));
  assert.equal(surfaceMaterial('path'), 'paving');
  assert.equal(surfaceMaterial('grass'), 'lawn');
  assert.equal(surfaceMaterial('mulch'), 'planting');

  let layout = createScratchLayout();
  const quad = [[0, 0], [3, 0], [3, 2], [0, 2]];
  for (const kind of ['paving', 'lawn', 'planting', 'wood']) {
    const res = addSurfaceToLayout(layout, { kind, points: quad });
    assert.equal(res.error, undefined);
    layout = res.layout;
  }
  assert.equal(layout.surfaces.length, 4);

  const property = createProperty(layout);
  assert.equal(property.surfaceObjects.length, 4);
  assert.deepEqual(property.surfaceObjects.map(o => o.userData.surfaceKind), ['paving', 'lawn', 'planting', 'wood']);
});

test('walls, doorways, and surfaces can be selected, moved, re-textured, and deleted', () => {
  let layout = createScratchLayout();
  const addedWall = addWallToLayout(layout, { a: [0, 0], b: [6, 0], exterior: false });
  layout = addedWall.layout;
  const wallId = addedWall.wall.id;

  // Move wall endpoints
  const movedWall = moveWallInLayout(layout, wallId, { a: [1, 1], b: [7, 1] });
  assert.equal(movedWall.error, undefined);
  assert.deepEqual(movedWall.wall.a, [1, 1]);
  assert.deepEqual(movedWall.wall.b, [7, 1]);
  layout = movedWall.layout;

  // Add doorway, find it on the floor plane, slide it along the wall, then remove it
  const opening = computeOpeningOnWall(layout.walls[0], 0.3, { kind: 'door', width: 0.9 }).opening;
  layout = addOpeningToWall(layout, wallId, opening).layout;
  const found = findOpeningAtPoint(layout.walls, [1 + 6 * 0.3, 1.05], 0.4);
  assert.ok(found && found.opening.id === opening.id);

  const slid = moveOpeningInLayout(layout, wallId, opening.id, 0.75);
  assert.equal(slid.error, undefined);
  const newMid = (slid.opening.start + slid.opening.end) / 2;
  assert.ok(Math.abs(newMid - 0.75) < 0.02);
  layout = slid.layout;

  const removedOp = removeOpeningFromLayout(layout, wallId, opening.id);
  assert.equal(removedOp.error, undefined);
  assert.equal(removedOp.wall.openings.length, 0);

  // Move and re-texture surface
  const addedSurf = addSurfaceToLayout(layout, { kind: 'lawn', points: [[0, 0], [2, 0], [2, 2], [0, 2]] });
  layout = addedSurf.layout;
  const movedSurf = moveSurfaceInLayout(layout, addedSurf.surface.id, 3, -1);
  assert.equal(movedSurf.error, undefined);
  assert.deepEqual(movedSurf.surface.points[0], [3, -1]);
  const retextured = updateSurfaceTexture(movedSurf.layout, addedSurf.surface.id, 'paver');
  assert.equal(retextured.surface.kind, 'paver');
});

test('synthetic outbuildings and internal partitions are editable, movable, resizable, and removable', () => {
  let layout = addOutbuildingToLayout(createScratchLayout(), { name: 'Test workshop', center: [-5,-5], width: 4, depth: 3 }).layout;
  layout = addOutbuildingToLayout(layout, { name: 'Test studio', center: [4,5], width: 4, depth: 3 }).layout;
  const partition = addWallToLayout(layout, { a: [2,5], b: [6,5], height: 2.4 });
  layout = partition.layout;
  layout.walls.at(-1).outbuildingName = 'Test studio';
  layout = addOpeningToWall(layout, partition.wall.id, {
    id: 'studio-door', start: 0.3, end: 0.55, sill: 0, head: 2, kind: 'door',
  }).layout;

  const workshop = layout.outbuildings[0];
  const moved = moveOutbuildingInLayout(layout, workshop.id, 1.5, -0.5);
  assert.equal(moved.error, undefined);
  assert.ok(Math.abs(moved.outbuilding.boundsWorld[0] - (workshop.boundsWorld[0] + 1.5)) < 1e-6);
  layout = moved.layout;

  const resized = resizeOutbuildingInLayout(layout, workshop.id, [
    moved.outbuilding.boundsWorld[0],
    moved.outbuilding.boundsWorld[1],
    moved.outbuilding.boundsWorld[2] + 1.0,
    moved.outbuilding.boundsWorld[3] + 0.5,
  ]);
  assert.equal(resized.error, undefined);
  layout = resized.layout;

  const added = addOutbuildingToLayout(layout, { name: 'Tool shed', center: [0, -10] });
  assert.equal(added.error, undefined);
  layout = added.layout;

  const property = createProperty(layout);
  assert.ok(property.outbuildingObjects.some(o => o.userData.outbuildingId === workshop.id));
  assert.ok(property.outbuildingObjects.some(o => o.userData.outbuildingId === added.outbuilding.id));

  const shedWall = layout.walls.find(w => w.outbuildingName === 'Test studio');
  assert.ok(shedWall && shedWall.openings.length === 1);
  assert.ok(property.wallObjects.some(o => o.userData.wallId === shedWall.id));
  const slidDoor = moveOpeningInLayout(layout, shedWall.id, shedWall.openings[0].id, 0.35);
  assert.equal(slidDoor.error, undefined);
  const movedWall = moveWallInLayout(slidDoor.layout, shedWall.id, {
    a: [shedWall.a[0], shedWall.a[1] + 0.5],
    b: [shedWall.b[0], shedWall.b[1] + 0.5],
  });
  assert.equal(movedWall.error, undefined);

  const removed = removeElementFromLayout(layout, { type: 'outbuilding', id: added.outbuilding.id });
  assert.equal(removed.error, undefined);
  assert.equal(removed.layout.outbuildings.length, 2);
});

test('lights are editable: add, move, toggle mode/brightness, and delete', () => {
  let layout = createDefaultLayout();
  assert.ok(layout.lights.length > 0);

  const added = addLightToLayout(layout, { name: 'Patio spot', kind: 'floodlight', at: [2, -5], mode: 'on', brightness: 0.75 });
  assert.equal(added.error, undefined);
  layout = added.layout;

  const moved = moveLightInLayout(layout, added.light.id, [3.5, -4.5]);
  assert.deepEqual(moved.light.at, [3.5, -4.5]);
  layout = moved.layout;

  const updated = updateLightInLayout(layout, added.light.id, { mode: 'off' });
  assert.equal(updated.light.mode, 'off');
  layout = updated.layout;

  const property = createProperty(layout);
  assert.ok(property.lightObjects.some(o => o.userData.lightId === added.light.id));
  const builtLight = property.additionalLights.get('Patio spot');
  assert.ok(builtLight);
  // Mode 'off' keeps the light off even when atmosphere level is 1
  property.setLights(1);
  assert.equal(builtLight.light.intensity, 0);

  const removed = removeElementFromLayout(layout, { type: 'light', id: added.light.id });
  assert.equal(removed.error, undefined);
  assert.equal(removed.layout.lights.length, createDefaultLayout().lights.length);
});

test('walls placed on sloped terrain use their clicked baseY elevation', () => {
  let layout = createScratchLayout();
  const customBaseY = 1.45;
  const added = addWallToLayout(layout, { a: [0, -10], b: [3, -10], exterior: true, baseY: customBaseY });
  assert.equal(added.error, undefined);
  const property = createProperty(added.layout);
  const mesh = property.wallObjects.find(o => o.userData.wallId === added.wall.id);
  assert.ok(mesh);
  const bounds = new Box3().setFromObject(mesh);
  assert.ok(Math.abs(bounds.min.y - customBaseY) < 1e-4);
  assert.ok(Math.abs(bounds.max.y - (customBaseY + property.wallHeight)) < 1e-4);
});

test('model catalog includes plants, Delica, and clothesline; models can be added, moved in place, rotated, scaled, and deleted', () => {
  const ids = modelCatalog.map(m => m.id);
  assert.ok(ids.includes('bush') && ids.includes('gum') && ids.includes('delica') && ids.includes('clothesline'));

  let layout = createDefaultLayout();
  assert.ok(layout.models.some(m => m.kind === 'sofa'));
  assert.ok(layout.models.some(m => m.kind === 'desk'));
  assert.ok(layout.models.some(m => m.kind === 'flowering-bush'));

  const addedGum = addModelToLayout(layout, { kind: 'gum', x: 1, z: -8, scale: 1.5 });
  assert.equal(addedGum.error, undefined);
  layout = addedGum.layout;

  const addedCar = addModelToLayout(layout, { kind: 'delica', x: 5, z: 10 });
  assert.equal(addedCar.error, undefined);
  layout = addedCar.layout;

  const movedGum = moveModelInLayout(layout, addedGum.model.id, 2.5, -7.5);
  assert.equal(movedGum.error, undefined);
  assert.deepEqual([movedGum.model.x, movedGum.model.z], [2.5, -7.5]);
  layout = movedGum.layout;

  const rotatedCar = updateModelInLayout(layout, addedCar.model.id, { rotation: Math.PI / 2 });
  assert.equal(rotatedCar.error, undefined);
  assert.ok(Math.abs(rotatedCar.model.rotation - Math.PI / 2) < 1e-6);
  layout = rotatedCar.layout;

  const property = createProperty(layout);
  assert.ok(property.moveModelObject(addedGum.model.id, 3.0, -7.0));
  const gumObj = property.modelEntriesMap.get(addedGum.model.id).object;
  assert.equal(gumObj.position.x, 3.0);
  assert.equal(gumObj.position.z, -7.0);

  // Moving a light in place updates its position without recreating lights
  const firstLight = layout.lights[0];
  const fixtures = firstLight.isRoomLight ? property.roomLights : property.additionalLights;
  const beforeLightObj = fixtures.get(firstLight.name).light;
  assert.ok(property.moveLightObject(firstLight.id, 4.2, -1.8));
  const afterLightObj = fixtures.get(firstLight.name).light;
  assert.equal(beforeLightObj, afterLightObj);
  assert.equal(fixtures.get(firstLight.name).group.position.x, 4.2);

  const removed = removeElementFromLayout(layout, { type: 'model', id: addedCar.model.id });
  assert.equal(removed.error, undefined);
  assert.ok(!removed.layout.models.some(m => m.id === addedCar.model.id));
});

test('custom flat/sloped lot and elevation data import (ASCII Grid & CSV) build valid 3D terrain', () => {
  const flatLot = createFlatLotConfig({ width: 16, depth: 28, slopePercent: 5, slopeAxis: 'z' });
  assert.equal(flatLot.kind, 'flat');
  assert.equal(flatLot.parcel.length, 4);
  const scratchOnFlat = createScratchLayout(flatLot);
  const property = createProperty(scratchOnFlat);
  assert.equal(property.terrain.name, 'Custom terrain');
  // Rear (-z) should be higher than front (+z) with +5% slope
  assert.ok(property.siteGround(0, -10) > property.siteGround(0, 10) + 0.5);

  const asc = [
    'ncols 4',
    'nrows 4',
    'xllcorner 0',
    'yllcorner 0',
    'cellsize 2',
    'NODATA_value -9999',
    '100 100.5 101 101.5',
    '100 100.5 101 101.5',
    '99.5 100 100.5 101',
    '99 99.5 100 100.5',
  ].join('\n');
  const importedAsc = parseAsciiGrid(asc, 'test-dem');
  assert.equal(importedAsc.kind, 'imported');
  assert.equal(importedAsc.grid.columns, 4);
  assert.equal(importedAsc.grid.rows, 4);

  const csvPoints = 'x,z,elevation\n0,0,10\n10,0,10\n0,10,12\n10,10,12\n5,5,11';
  const importedCsv = parseCsvElevation(csvPoints, 'survey');
  assert.equal(importedCsv.kind, 'imported');
  assert.ok(importedCsv.grid.columns >= 4);

  const viaDispatch = parseElevationFile('site.asc', asc);
  assert.equal(viaDispatch.kind, 'imported');
});

test('custom floor slabs, auto-generated roofs, and numeric property inspector updates work end-to-end', () => {
  let layout = createScratchLayout();
  layout = addWallToLayout(layout, { a: [0, 0], b: [6, 0], exterior: true }).layout;
  layout = addWallToLayout(layout, { a: [6, 0], b: [6, 4], exterior: true }).layout;
  layout = addWallToLayout(layout, { a: [6, 4], b: [0, 4], exterior: true }).layout;
  layout = addWallToLayout(layout, { a: [0, 4], b: [0, 0], exterior: true }).layout;

  // Update wall length & height via inspector
  const wallId = layout.walls[0].id;
  const wallRes = updateWallInLayout(layout, wallId, { length: 7, height: 3.0 });
  assert.equal(wallRes.error, undefined);
  assert.equal(wallRes.wall.height, 3.0);
  layout = wallRes.layout;

  // Add opening & update via inspector
  const op = computeOpeningOnWall(layout.walls[0], 0.5, { kind: 'door', width: 0.9 }).opening;
  layout = addOpeningToWall(layout, wallId, op).layout;
  const opRes = updateOpeningInLayout(layout, wallId, op.id, { kind: 'window', sill: 0.9, head: 2.1, width: 1.4 });
  assert.equal(opRes.error, undefined);
  assert.equal(opRes.opening.kind, 'window');
  layout = opRes.layout;

  // Add custom floor slab & update
  const slabRes = addSlabToLayout(layout, { points: [[0, 0], [6, 0], [6, 4], [0, 4]], finish: 'wood' });
  assert.equal(slabRes.error, undefined);
  layout = updateSlabInLayout(slabRes.layout, slabRes.slab.id, { elevation: 0.35, finish: 'floor' }).layout;

  // Auto-generate roof from walls & update
  const roofRes = autoGenerateRoofFromWalls(layout, { style: 'hip' });
  assert.equal(roofRes.error, undefined);
  layout = updateRoofInLayout(roofRes.layout, roofRes.roof.id, { style: 'gable', rise: 1.8 }).layout;

  const property = createProperty(layout);
  assert.equal(property.slabObjects.length, 1);
  assert.ok(property.customRoofObjects.length > 0);
});

test('expanded built-in model catalog includes indoor furniture and outdoor fixtures, and projects persist', () => {
  const ids = modelCatalog.map(m => m.id);
  for (const expected of ['bed-queen', 'sofa', 'dining-table', 'kitchen-island', 'water-tank', 'garden-bed', 'bbq']) {
    assert.ok(ids.includes(expected), `missing model ${expected}`);
  }
  let layout = createScratchLayout();
  layout = addModelToLayout(layout, { kind: 'sofa', x: 1, z: 1 }).layout;
  layout = addModelToLayout(layout, { kind: 'water-tank', x: 5, z: -4 }).layout;
  const property = createProperty(layout);
  assert.equal(property.modelObjects.length, 2);

  const storage = memoryStorage();
  const saved = saveProject(storage, { name: 'My House Plan', layout });
  assert.equal(listProjects(storage).length, 1);
  assert.equal(listProjects(storage)[0].name, 'My House Plan');
  deleteProject(storage, saved.id);
  assert.equal(listProjects(storage).length, 0);
});

test('cameras can be saved with angle/layers, renamed, and deleted while preserving at least one', () => {
  let layout = createScratchLayout();
  assert.equal(layout.cameras.length, 3);

  const added = addCameraToLayout(layout, {
    name: 'Courtyard angle',
    position: [-12, 14, -18],
    target: [0, 1, -8],
    zoom: 1.6,
    layers: { roofs: false, models: true, labels: false, entityLabels: false },
  });
  assert.equal(added.error, undefined);
  assert.equal(added.layout.cameras.length, 4);
  assert.equal(added.camera.layers.labels, false);
  assert.equal(added.camera.layers.entityLabels, false);
  assert.equal(validateLayout(added.layout).cameras.at(-1).layers.entityLabels, false);
  layout = added.layout;

  const renamed = updateCameraInLayout(layout, added.camera.id, { name: 'Patio view' });
  assert.equal(renamed.error, undefined);
  assert.equal(renamed.camera.name, 'Patio view');
  layout = renamed.layout;

  const removed = removeCameraFromLayout(layout, added.camera.id);
  assert.equal(removed.error, undefined);
  assert.equal(removed.layout.cameras.length, 3);
});

test('the retired built-in Site plan camera is removed without removing custom views', () => {
  const site = {
    ...defaultCameras()[0], id: 'cam-site', name: 'Site plan', position: [0, 50, 0],
  };
  const custom = { ...defaultCameras()[1], id: 'custom-site', name: 'Site plan' };
  const layout = { ...createScratchLayout(), cameras: [site, custom] };
  assert.equal(defaultCameras().some(camera => camera.id === 'cam-site'), false);
  assert.deepEqual(getLayoutCameras(layout), [custom]);
  assert.deepEqual(validateLayout(layout).cameras.map(camera => camera.id), ['custom-site']);
  assert.deepEqual(getLayoutCameras({ cameras: [site] }), defaultCameras());
  assert.deepEqual(validateLayout({ ...layout, cameras: [site] }).cameras.map(camera => camera.id), defaultCameras().map(camera => camera.id));
});

test('default camera saves the current pose without reordering views and supports undo, normalization and deletion', () => {
  const layout = createScratchLayout();
  const before = structuredClone(layout);
  const history = createHistory(layout);
  const camera = layout.cameras[2];
  const pose = { position: [-9, 15, -20], target: [2, 1, -8], zoom: 1.7,
    layers: { roofs: true, models: true, labels: false, entityLabels: true } };
  const result = setDefaultCameraInLayout(layout, camera.id, pose);
  assert.equal(result.error, undefined);
  assert.deepEqual(layout, before);
  assert.deepEqual(result.layout.cameras.map(view => view.id), layout.cameras.map(view => view.id));
  assert.equal(result.layout.defaultCameraId, camera.id);
  assert.deepEqual(getDefaultCamera(result.layout), { ...camera, ...pose, absoluteY: true });
  assert.deepEqual(getDefaultCamera(validateLayout(JSON.parse(JSON.stringify(result.layout)))), getDefaultCamera(result.layout));
  history.push(result.layout);
  assert.equal(getDefaultCamera(history.undo()).id, layout.cameras[0].id);
  assert.equal(getDefaultCamera(history.redo()).id, camera.id);
  const renamed = updateCameraInLayout(result.layout, camera.id, { name: 'Startup garden' }).layout;
  assert.equal(getDefaultCamera(renamed).name, 'Startup garden');
  const removedOther = removeCameraFromLayout(renamed, layout.cameras[1].id).layout;
  assert.equal(getDefaultCamera(removedOther).id, camera.id);
  const removedDefault = removeCameraFromLayout(removedOther, camera.id).layout;
  assert.equal(removedDefault.defaultCameraId, removedDefault.cameras[0].id);
  assert.equal(getDefaultCamera(removedDefault).id, removedDefault.cameras[0].id);
  assert.match(removeCameraFromLayout(removedDefault, removedDefault.cameras[0].id).error, /At least one/);
  assert.match(setDefaultCameraInLayout(layout, 'missing').error, /not found/);
  for (const defaultCameraId of [undefined, 'missing', 'cam-site', null, 42]) {
    const restored = validateLayout({ ...layout, defaultCameraId });
    assert.equal(getDefaultCamera(restored).id, layout.cameras[0].id);
    assert.equal(restored.defaultCameraId, layout.cameras[0].id);
  }
});

test('editor history supports undo and redo', () => {
  const initial = createScratchLayout();
  const history = createHistory(initial);
  const next = addWallToLayout(history.current, { a: [0, 0], b: [3, 0], exterior: true }).layout;
  history.push(next);
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  assert.equal(history.undo().walls.length, 0);
  assert.equal(history.canRedo, true);
  assert.equal(history.redo().walls.length, 1);
});
