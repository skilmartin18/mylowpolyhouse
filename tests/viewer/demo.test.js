import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3 } from 'three';
import { createDemoLayout, createDemoProject } from '../../viewer/src/projects/demo.js';
import {
  addCameraToLayout, addLightToLayout, addModelToLayout, addOpeningToWall, addOutbuildingToLayout,
  addRoomLabelToLayout, addSlabToLayout, addSurfaceToLayout, addWallToLayout, autoGenerateRoofFromWalls,
  createDefaultLayout, createHistory, createScratchLayout, removeElementFromLayout, updateRoofInLayout, validateLayout,
} from '../../viewer/src/editor/editor-state.js';
import { modelCatalog } from '../../viewer/src/models/model-catalog.js';
import { parseJsonTerrain } from '../../viewer/src/scene/terrain-custom.js';
import { createProperty } from '../../viewer/src/scene/model.js';
import { sunTimesForDate } from '../../viewer/src/scene/weather.js';
import { migrateProject, validateProject } from '../../shared/project-document.js';
import { exportPortableProject, importPortableProject } from '../../viewer/src/projects/projects.js';
import canonicalPackage from '../../examples/demo-house.json' with { type: 'json' };

test('default layout is a fresh clone of the canonical portable synthetic project', () => {
  const project = createDemoProject();
  validateProject(project);
  assert.deepEqual(createDefaultLayout(), project.layout);
  assert.deepEqual(createDemoLayout(), project.layout);
  project.layout.walls[0].a[0] = 100;
  assert.notEqual(createDemoProject().layout.walls[0].a[0], 100);
  assert.deepEqual(project.bindings, []);
  assert.deepEqual(project.assets, []);
  assert.deepEqual(project.weather, {});
  assert.deepEqual(project.energy, {});
  assert.equal(project.layout.atmosphere.weatherEntityId, '');
  const json = JSON.stringify(project);
  assert.doesNotMatch(json, /haEntityId|latitude|longitude|datumAhd|underlay|assetUrl/);
});

test('every demo object is a supported editable primitive, not a source-only assembly', () => {
  const layout = createDemoLayout();
  const property = createProperty(layout);
  for (const [collection, objects, idKey] of [
    ['walls',property.wallObjects,'wallId'],
    ['surfaces',property.surfaceObjects,'surfaceId'],
    ['slabs',property.slabObjects,'slabId'],
    ['roofs',property.customRoofObjects,'roofId'],
    ['models',property.modelObjects,'modelId'],
    ['lights',property.lightObjects,'lightId'],
  ]) {
    const ids = new Set(layout[collection].map(entry => entry.id));
    assert.ok(objects.length >= ids.size, collection);
    for (const object of objects) assert.ok(ids.has(object.userData[idKey]), collection);
  }
  assert.ok(layout.walls.some(wall => wall.openings.length));
  assert.ok(layout.rooms.length);
  assert.equal(property.roof.children.length, 0);
  assert.equal(property.furniture.children.length, 0);
  assert.equal(property.baseGardenLabels.length, 0);
  const terrainGroup = property.terrain.parent;
  property.root.traverse(object => {
    if (!object.isMesh) return;
    if (object.parent === terrainGroup) return;
    assert.ok(object.userData.editorType, `Uneditable demo mesh: ${object.name}`);
  });
});

test('example has a concise title, three camera views and a fixed sunset start', () => {
  const project = createDemoProject();
  assert.equal(project.name, 'ExampleLowPolyHouse');
  assert.equal(project.presentation.title, 'ExampleLowPolyHouse');
  assert.equal(project.presentation.description, '');
  assert.deepEqual(project.layout.cameras.map(camera => camera.name), ['Inside', 'Exterior', 'Site']);
  const { atmosphere } = project.layout;
  assert.equal(atmosphere.timeAuto, false);
  assert.equal(atmosphere.dateAuto, false);
  assert.ok(Math.abs(atmosphere.hour - sunTimesForDate(atmosphere.date).sunset) < 1 / 60);
});

test('deleting all demo geometry never reveals fallback meshes and history restores explicit entries', () => {
  let layout = createDemoLayout();
  const history = createHistory(layout);
  for (const [type, collection] of [
    ['wall','walls'],['room','rooms'],['surface','surfaces'],['model','models'],
    ['light','lights'],['slab','slabs'],['roof','roofs'],
    ['outbuilding','outbuildings'],
  ]) {
    for (const entry of [...layout[collection]]) {
      const result = removeElementFromLayout(layout, { type, id: entry.id });
      assert.equal(result.error, undefined);
      layout = result.layout;
    }
  }
  history.push(layout);
  const property = createProperty(validateLayout(layout));
  for (const key of ['wallObjects','surfaceObjects','slabObjects','customRoofObjects','modelObjects','lightObjects','outbuildingObjects']) {
    assert.equal(property[key].length,0,key);
  }
  assert.deepEqual(history.undo(),createDemoLayout());
  assert.deepEqual(history.redo(),layout);
});

test('canonical demo survives portable export, import and legacy normalization without extra geometry', async () => {
  const project = createDemoProject();
  assert.deepEqual(await importPortableProject(canonicalPackage), { ...project, layout: validateLayout(project.layout) });
  const exported = await exportPortableProject(project);
  const restored = await importPortableProject(JSON.parse(JSON.stringify(exported)));
  validateProject(restored);
  assert.deepEqual(restored, { ...project, layout: validateLayout(project.layout) });
  const migrated = migrateProject(JSON.parse(JSON.stringify(project.layout)));
  for (const key of ['walls','rooms','surfaces','models','lights','slabs','roofs','outbuildings']) {
    assert.deepEqual(migrated.layout[key],project.layout[key]);
  }
  const normalized = validateLayout(project.layout);
  assert.equal(normalized.models.length,project.layout.models.length);
  assert.equal(normalized.slabs.length,project.layout.slabs.length);
  assert.equal(normalized.roofs.length,project.layout.roofs.length);
});

test('the showcase can be recreated through the user-facing editing operations', () => {
  const demo = createDemoLayout();
  let rebuilt = createScratchLayout(parseJsonTerrain(JSON.stringify(demo.terrainConfig)));
  const wallIds = new Map();
  function accept(result, key, source) {
    assert.equal(result.error, undefined, source.id);
    rebuilt = result.layout;
    const created = result[key];
    for (const [field, value] of Object.entries(source)) {
      if (field === 'id' || !Object.hasOwn(created, field)) continue;
      const expected = field === 'layers' ? { entityLabels: true, ...value } : value;
      if (field === 'wallIds') assert.deepEqual(new Set(created[field]), new Set(expected), `${source.id}.${field}`);
      else assert.deepEqual(created[field], expected, `${source.id}.${field}`);
    }
    return created;
  }
  for (const wall of demo.walls) {
    const { openings, ...source } = wall;
    const created = accept(addWallToLayout(rebuilt, wall), 'wall', source);
    wallIds.set(wall.id, created.id);
    for (const opening of openings) accept(addOpeningToWall(rebuilt, created.id, opening), 'wall', { id: opening.id });
    assert.deepEqual(rebuilt.walls.at(-1).openings, openings);
  }
  for (const room of demo.rooms) accept(addRoomLabelToLayout(rebuilt, room), 'room', room);
  for (const surface of demo.surfaces) accept(addSurfaceToLayout(rebuilt, surface), 'surface', surface);
  for (const slab of demo.slabs) accept(addSlabToLayout(rebuilt, slab), 'slab', slab);
  for (const building of demo.outbuildings) {
    const [x0, z0, x1, z1] = building.boundsWorld;
    accept(addOutbuildingToLayout(rebuilt, {
      ...building, center: [(x0 + x1) / 2, (z0 + z1) / 2], width: x1 - x0, depth: z1 - z0,
    }), 'outbuilding', building);
  }
  for (const light of demo.lights) accept(addLightToLayout(rebuilt, light), 'light', light);
  for (const model of demo.models) {
    assert.ok(modelCatalog.some(meta => meta.id === model.kind), model.kind);
    accept(addModelToLayout(rebuilt, model), 'model', model);
  }
  for (const roof of demo.roofs) {
    const mapped = { ...roof, wallIds: roof.wallIds.map(id => wallIds.get(id)) };
    const result = autoGenerateRoofFromWalls(rebuilt, mapped);
    assert.equal(result.error, undefined, roof.id);
    rebuilt = result.layout;
    accept(updateRoofInLayout(rebuilt, result.roof.id, mapped), 'roof', mapped);
  }
  for (const camera of demo.cameras) accept(addCameraToLayout(rebuilt, camera), 'camera', camera);
  for (const collection of ['walls', 'rooms', 'surfaces', 'slabs', 'outbuildings', 'lights', 'models', 'roofs']) {
    assert.equal(rebuilt[collection].length, demo[collection].length, collection);
  }
  assert.deepEqual(rebuilt.terrainConfig.grid.heightsCm, demo.terrainConfig.grid.heightsCm);
  validateProject(migrateProject(rebuilt));
});

test('showcase covers roof forms, multi-level decks, catalog categories and deliberate camera layers', () => {
  const layout = createDemoLayout();
  assert.deepEqual(new Set(layout.roofs.map(roof => roof.style)), new Set(['flat', 'gable', 'hip']));
  assert.ok(new Set(layout.slabs.map(slab => slab.elevation)).size >= 3);
  const categories = new Set(layout.models.map(model => modelCatalog.find(meta => meta.id === model.kind)?.category));
  for (const category of ['Furniture', 'Plants', 'Vehicles', 'Energy', 'Electronics', 'Garden & yard']) {
    assert.ok(categories.has(category), category);
  }
  assert.equal(layout.defaultCameraId, 'cam-exterior');
  assert.equal(layout.cameras.length, 3);
  assert.equal(layout.cameras.find(camera => camera.id === 'cam-inside').layers.roofs, false);
  for (const id of ['cam-exterior', 'cam-garden-site']) {
    assert.equal(layout.cameras.find(camera => camera.id === id).layers.roofs, true, id);
  }
  const { grid } = layout.terrainConfig;
  assert.equal(grid.heightsCm.length, grid.rows);
  assert.ok(grid.heightsCm.every(row => row.length === grid.columns));
  assert.ok(new Set(grid.heightsCm.flat()).size > 10);
});

test('showcase furnishings and rooftop solar sit on their intended editable floors and roof', () => {
  const layout = createDemoLayout();
  const property = createProperty(layout);
  const model = id => property.modelEntriesMap.get(id).object;
  for (const id of ['demo-retreat-sofa', 'demo-retreat-desk']) {
    const box = new Box3().setFromObject(model(id));
    assert.ok(box.min.x > 8 && box.max.x < 12, id);
    assert.ok(box.min.z > -11 && box.max.z < -7, id);
    assert.ok(box.min.y >= 0.9 - 1e-6, id);
  }
  const roof = new Box3();
  for (const object of property.customRoofObjects.filter(object => object.userData.roofId === 'demo-roof-main')) {
    roof.union(new Box3().setFromObject(object));
  }
  const solar = new Box3().setFromObject(model('demo-solar'));
  assert.ok(solar.min.x >= roof.min.x && solar.max.x <= roof.max.x);
  assert.ok(solar.min.z >= roof.min.z && solar.max.z <= roof.max.z);
  assert.ok(solar.min.y >= roof.max.y);
  assert.ok(solar.min.y - roof.max.y < 0.15);
  const bench = new Box3().setFromObject(model('demo-bench'));
  assert.ok(bench.min.y >= 0.18);
});

test('all showcase lights respond to the ordinary day/night controls without entity state', () => {
  const layout = createDemoLayout();
  assert.ok(layout.lights.every(light => light.mode === 'auto' && !light.haEntityId));
  const property = createProperty(layout);
  property.setLights(0);
  assert.ok([...property.additionalLights.values()].every(fixture => fixture.light.intensity === 0));
  property.setLights(1);
  assert.equal(property.additionalLights.size, layout.lights.length);
  assert.ok([...property.additionalLights.values()].every(fixture => fixture.light.intensity > 0));
  assert.ok([...property.additionalLights.values()].some(fixture => fixture.light.isSpotLight));
});

test('scratch and legacy missing collections contain only caller-supplied geometry on a generic flat lot', () => {
  const scratch = createScratchLayout(null);
  assert.equal(scratch.scratch,true);
  assert.ok(scratch.terrainConfig.grid.heightsCm.every(row => row.every(height => height === 0)));
  for (const key of ['walls','rooms','surfaces','models','lights','slabs','roofs','outbuildings']) assert.deepEqual(scratch[key],[]);
  const legacy = validateLayout({ version: 1, walls: [], rooms: [], surfaces: [] });
  assert.deepEqual(legacy.models,[]);
  assert.deepEqual(legacy.lights,[]);
  assert.deepEqual(legacy.outbuildings,[]);
  assert.equal(createProperty(legacy).siteGround(4,5),0);
});
