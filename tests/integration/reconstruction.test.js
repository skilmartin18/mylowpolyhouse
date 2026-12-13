import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Scene } from 'three';
import { createProperty } from '../../viewer/src/scene/model.js';
import {
  addCameraToLayout, addLightToLayout, addModelToLayout, addOpeningToWall,
  addOutbuildingToLayout, addRoomLabelToLayout, addSlabToLayout, addSurfaceToLayout,
  addWallToLayout, autoGenerateRoofFromWalls, createHistory, createScratchLayout,
  loadEditorLayout, moveModelInLayout, resizeOutbuildingInLayout, saveEditorLayout,
  updateModelInLayout, updateRoofInLayout, validateLayout,
} from '../../viewer/src/editor/editor-state.js';
import { createFlatLotConfig } from '../../viewer/src/scene/terrain-custom.js';
import { exportPortableProject, importPortableProject, listProjects, saveProject } from '../../viewer/src/projects/projects.js';
import { createUnderlayController } from '../../viewer/src/editor/underlay.js';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function mutate(result) {
  assert.equal(result.error, undefined);
  assert.ok(result.layout);
  return result.layout;
}

function addBuilding(layout, groupId, x, z, width = 6, depth = 4) {
  const corners = [[x, z], [x + width, z], [x + width, z + depth], [x, z + depth]];
  for (let i = 0; i < corners.length; i++) {
    layout = mutate(addWallToLayout(layout, {
      a: corners[i], b: corners[(i + 1) % corners.length],
      exterior: true, groupId, baseY: 0.6, height: 2.8,
    }));
  }
  return layout;
}

function scratchFixture() {
  let layout = createScratchLayout(createFlatLotConfig({ width: 40, depth: 40, slopePercent: 2 }));
  layout = addBuilding(layout, 'home', -6, -5);
  layout = addBuilding(layout, 'garage', 8, 8, 4, 3);
  layout = mutate(addOpeningToWall(layout, layout.walls[0].id, {
    id: 'fixture-window', start: 0.2, end: 0.45, sill: 0.8, head: 2, kind: 'window',
  }));
  layout = mutate(addRoomLabelToLayout(layout, { name: 'Living room', at: [-3, -3] }));
  layout = mutate(addSurfaceToLayout(layout, {
    kind: 'paving', name: 'Patio', points: [[-6, 0], [0, 0], [0, 3], [-6, 3]],
  }));
  layout = mutate(addSlabToLayout(layout, {
    name: 'Home floor', finish: 'floor', elevation: 0.6, thickness: 0.2,
    points: [[-6, -5], [0, -5], [0, -1], [-6, -1]],
  }));
  layout = mutate(addOutbuildingToLayout(layout, {
    name: 'Scratch workshop', center: [-10, 8], width: 4, depth: 3, height: 2.4,
  }));
  layout = mutate(addLightToLayout(layout, {
    name: 'Workshop light', at: [-10, 8], y: 2.2,
    parentKind: 'outbuilding', parentName: 'Scratch workshop', mode: 'on',
  }));
  layout = mutate(addLightToLayout(layout, { name: 'Patio light', at: [-2, 1], kind: 'floodlight' }));
  layout = mutate(addModelToLayout(layout, { kind: 'delica', x: 3, z: 3, surfaceOffset: 0.27, seed: 7 }));
  layout = mutate(addModelToLayout(layout, { kind: 'sofa', x: -3, z: -3, surfaceOffset: 0.2, seed: 8 }));
  layout = mutate(addModelToLayout(layout, { kind: 'bush', x: 7, z: -7, seed: 42 }));
  layout = mutate(autoGenerateRoofFromWalls(layout, { groupId: 'home', style: 'hip', ridgeAxis: 'x' }));
  layout = mutate(autoGenerateRoofFromWalls(layout, { groupId: 'garage', style: 'gable', ridgeAxis: 'z' }));
  layout = mutate(addCameraToLayout(layout, {
    name: 'Scratch view', position: [20, 20, 20], target: [0, 0, 0],
  }));
  layout.atmosphere.hour = 17;
  layout.underlay = {
    visible: true, opacity: 0.45, width: 30, x: 2, z: -1, y: 0.2,
    rotation: 0.1, filename: 'trace.png', assetId: 'fixture-image',
    assetUrl: '/api/assets/fixture-image', calibration: { points: [[0, 0], [3, 0]], realMetres: 6 },
  };
  layout.assets = [{ id: 'fixture-image', mimeType: 'image/png', url: '/api/assets/fixture-image' }];
  layout.integrationConfig = { provider: 'bridge', entityIds: ['light.workshop'] };
  return layout;
}

function geometrySignature(layout) {
  const property = createProperty(layout);
  const bounds = objects => objects.map(object => {
    const box = new Box3().setFromObject(object);
    return [...box.min, ...box.max].map(value => Number(value.toFixed(6)));
  });
  return {
    walls: bounds(property.wallObjects),
    slabs: bounds(property.slabObjects),
    roofs: bounds(property.customRoofObjects),
    models: [...property.modelEntriesMap.values()].map(({ object }) => ({
      position: object.position.toArray(), quaternion: object.quaternion.toArray(),
    })),
    lights: property.lightObjects.length,
    outbuildings: bounds(property.outbuildingSlabs),
  };
}

test('mutation-built scratch fixture retains supported geometry across save, named projects, import and undo', () => {
  const fixture = scratchFixture();
  const validated = validateLayout(fixture);
  const initialGeometry = geometrySignature(fixture);
  const local = storage();
  saveEditorLayout(local, fixture);
  const restored = loadEditorLayout(local).layout;
  assert.deepEqual(geometrySignature(restored), initialGeometry);
  for (const key of ['underlay', 'assets', 'integrationConfig', 'terrainConfig']) {
    assert.deepEqual(restored[key], fixture[key]);
  }
  saveProject(local, { name: 'Reconstruction', layout: fixture });
  const imported = validateLayout(JSON.parse(JSON.stringify(listProjects(local)[0].layout)));
  assert.deepEqual(imported, validated);
  assert.deepEqual(geometrySignature(imported), initialGeometry);
  const history = createHistory(validated);
  const edited = mutate(updateRoofInLayout(history.current, history.current.roofs[0].id, {
    boundsWorld: [-7, -6, 1, 0], baseY: 4, rise: 1.7, ridgeAxis: 'z',
  }));
  history.push(edited);
  assert.deepEqual(history.undo(), validated);
  assert.deepEqual(geometrySignature(history.current), initialGeometry);
  assert.deepEqual(history.redo(), edited);
  assert.deepEqual(validateLayout(JSON.parse(JSON.stringify(history.current))).roofs, edited.roofs);
});

test('scratch outbuilding roofs follow layers after resizing and rebuilding without exposing source assemblies', () => {
  let layout = scratchFixture();
  const property = createProperty(layout);
  const roof = () => property.garden.getObjectByName('Scratch workshop roof');
  assert.equal(roof().visible, true);
  const visible = new Set();
  property.root.traverseVisible(object => visible.add(object));
  assert.equal(visible.has(property.roof), false);
  assert.equal(visible.has(property.houseFloor), false);
  assert.ok(property.garden.children.every(object =>
    object === property.referencePlants || object.userData.outbuildingId || object.userData.modelId ||
    object.userData.surfaceId || object.userData.lightId));
  property.setRoofsVisible(false);
  layout = mutate(resizeOutbuildingInLayout(layout, layout.outbuildings[0].id, [-13, 6, -7, 10]));
  property.rebuildOutbuildings(layout.outbuildings);
  assert.equal(roof().visible, false);
  property.setRoofsVisible(true);
  assert.equal(roof().visible, true);
  property.rebuildOutbuildings(validateLayout(layout).outbuildings);
  assert.equal(roof().visible, true);
});

test('roof generation isolates selected detached groups and rejects invalid bounds and ambiguous global spans', () => {
  const layout = scratchFixture();
  assert.match(autoGenerateRoofFromWalls(layout).error, /detached/i);
  const homeIds = layout.walls.filter(wall => wall.groupId === 'home').map(wall => wall.id);
  const selected = autoGenerateRoofFromWalls(layout, { wallIds: homeIds, ridgeAxis: 'z' });
  assert.equal(selected.error, undefined);
  assert.deepEqual(selected.roof.boundsWorld, [-6, -5, 0, -1]);
  assert.ok(Math.abs(selected.roof.baseY - 3.4) < 1e-9);
  assert.deepEqual(selected.roof.wallIds, homeIds);
  for (const patch of [
    { boundsWorld: [1, 1, 0, 0] }, { boundsWorld: [0, 0, 0, 4] },
    { baseY: NaN }, { rise: -1 }, { overhang: Infinity }, { ridgeAxis: 'y' },
  ]) assert.ok(updateRoofInLayout(layout, layout.roofs[0].id, patch).error);
  assert.throws(() => validateLayout({ ...layout, roofs: [{ ...layout.roofs[0], boundsWorld: [0, 0, 0, 0] }] }), /roof bounds/i);
});

test('Delica and indoor placement offsets survive mutations, movement and rebuild without cumulative drift', () => {
  const fixture = scratchFixture();
  const delica = fixture.models.find(model => model.kind === 'delica');
  let layout = mutate(updateModelInLayout(fixture, delica.id, { surfaceOffset: 0.55 }));
  layout = mutate(moveModelInLayout(layout, delica.id, 4, -4));
  const property = createProperty(layout);
  const object = property.modelEntriesMap.get(delica.id).object;
  assert.ok(Math.abs(object.position.y - property.siteGround(4, -4) - 0.55) < 1e-9);
  property.moveModelObject(delica.id, 5, -3);
  assert.ok(Math.abs(object.position.y - property.siteGround(5, -3) - 0.55) < 1e-9);
  const sofa = fixture.models.find(model => model.kind === 'sofa');
  const indoor = property.modelEntriesMap.get(sofa.id).object;
  const before = indoor.position.y;
  property.moveModelObject(sofa.id, -2, -3);
  property.moveModelObject(sofa.id, -2, -3);
  assert.equal(indoor.position.y, before);
  assert.equal(validateLayout(layout).models.find(model => model.id === delica.id).surfaceOffset, 0.55);
  assert.ok(updateModelInLayout(layout, delica.id, { surfaceOffset: NaN }).error);
});

test('portable package restores scratch geometry, calibration and project-level bindings with new hosted asset IDs', async () => {
  const layout = scratchFixture();
  const project = {
    version: 2, name: 'Scratch reconstruction', layout,
    bindings: [{ objectId: layout.lights[0].id, entityId: 'light.workshop', role: 'light' }],
    settings: { weather: { entityId: 'weather.home' } },
  };
  const image = new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), char => char.charCodeAt(0))], { type: 'image/png' });
  const portable = await exportPortableProject(project, {
    readAsset: async id => { assert.equal(id, 'fixture-image'); return image; },
  });
  assert.equal(portable.assets.length, 1);
  const uploads = [];
  const imported = await importPortableProject(JSON.stringify(portable), {
    uploadAsset: async file => {
      uploads.push(file);
      return { id: 'hosted-new-image', url: '/api/assets/hosted-new-image' };
    },
  });
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].type, 'image/png');
  assert.deepEqual(new Uint8Array(await uploads[0].arrayBuffer()), new Uint8Array(await image.arrayBuffer()));
  assert.deepEqual(imported.bindings, project.bindings);
  assert.deepEqual(imported.settings, project.settings);
  assert.deepEqual(imported.layout.underlay.calibration, layout.underlay.calibration);
  assert.equal(imported.layout.underlay.assetId, 'hosted-new-image');
  assert.equal(imported.layout.underlay.assetUrl, '/api/assets/hosted-new-image');
  assert.equal(imported.layout.assets[0].id, 'hosted-new-image');
  assert.deepEqual(geometrySignature(imported.layout), geometrySignature(layout));
  assert.equal(project.layout.underlay.assetId, 'fixture-image');
});

test('portable import rejects missing, duplicate, malformed and oversized assets before uploading', async () => {
  const portable = await exportPortableProject({ layout: scratchFixture() }, {
    readAsset: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
  });
  let uploads = 0;
  const options = { uploadAsset: async () => { uploads++; return { id: 'new', url: '/api/assets/new' }; } };
  await assert.rejects(importPortableProject({ ...portable, assets: [] }, options), /missing asset/);
  await assert.rejects(importPortableProject({ ...portable, assets: [...portable.assets, ...portable.assets] }, options), /duplicate/);
  await assert.rejects(importPortableProject({
    ...portable, assets: [{ ...portable.assets[0], base64: 'not base64' }],
  }, options), /encoding/);
  await assert.rejects(importPortableProject(portable, { ...options, maxBytes: 2 }), /size/);
  assert.equal(uploads, 0);
});

test('underlay hosted selection and calibrated transform restore independently between projects', async t => {
  const originalImage = globalThis.Image;
  globalThis.Image = class {
    width = 400;
    height = 200;
    set src(value) {
      this.url = value;
      queueMicrotask(() => this.onload());
    }
  };
  t.after(() => {
    if (originalImage === undefined) delete globalThis.Image;
    else globalThis.Image = originalImage;
  });
  const scene = new Scene();
  const resolved = [];
  const controller = createUnderlayController(scene, 0.2, {
    resolveAsset: async id => { resolved.push(id); return `/api/assets/${id}`; },
  });
  await controller.setState(scratchFixture().underlay);
  controller.calibrateTwoPoints([0, 0], [3, 0], 6);
  controller.update({ x: 4, z: -2, rotation: 0.5, opacity: 0.7 });
  const saved = controller.getState();
  assert.equal(saved.width, 60);
  assert.equal(controller.hasImage, true);
  const copy = controller.getState();
  copy.calibration.points[0][0] = 999;
  assert.equal(controller.getState().calibration.points[0][0], 0);
  await controller.setState(null);
  assert.equal(controller.hasImage, false);
  assert.equal(controller.getState().assetId, null);
  await controller.setState(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(controller.getState(), saved);
  assert.deepEqual(resolved, ['fixture-image', 'fixture-image']);
  const mesh = scene.getObjectByName('Reference underlay').children[0];
  assert.deepEqual(mesh.position.toArray(), [4, 0.2, -2]);
  assert.deepEqual(mesh.scale.toArray(), [60, 30, 1]);
  assert.equal(mesh.material.opacity, 0.7);
  await assert.rejects(controller.setState({ ...saved, width: NaN }), /width/);
  assert.deepEqual(controller.getState(), saved);
});
