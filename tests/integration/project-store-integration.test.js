import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createAppServer } from '../../server/index.js';
import { createProjectApi } from '../../viewer/src/projects/project-api.js';
import { createProjectStore } from '../../viewer/src/projects/project-store.js';
import { migrateProject } from '../../shared/project-document.js';
import { resolveEditSession } from '../../viewer/src/app/app-shell.js';
import { createScratchLayout, getDefaultCamera, setDefaultCameraInLayout } from '../../viewer/src/editor/editor-state.js';
import { createDemoProject } from '../../viewer/src/projects/demo.js';
import { exportProjectPackage, importProjectPackage } from '../../viewer/src/projects/project-package.js';
import { createFlatLotConfig } from '../../viewer/src/scene/terrain-custom.js';
import { createTerrainOps } from '../../viewer/src/scene/terrain.js';

test('synthetic terrain backup survives server import, publication and draft reload', async t => {
  const dataDir = await mkdtemp(join(process.cwd(), '.terrain-integration-'));
  const server = createAppServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const api = createProjectApi({ baseUrl: `http://127.0.0.1:${server.address().port}` });
  const store = createProjectStore({ api });
  t.after(async () => {
    store.dispose();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const document = createDemoProject();
  document.layout.terrainConfig = createFlatLotConfig({
    width: 16, depth: 20, slopePercent: 5, label: 'Synthetic integration terrain',
  });
  document.layout.terrainConfig.pads = [{
    polygons: [[[-1, -1], [1, -1], [1, 1], [-1, 1]]],
    elevation: .6, apron: .2, blend: .8,
  }];
  const pack = await exportProjectPackage(document);
  await importProjectPackage(JSON.stringify(pack), { api, projectId: 'synthetic-terrain' });
  await store.load('synthetic-terrain');
  await store.publish();
  for (const published of [false, true]) {
    const restored = (await api.get('synthetic-terrain', { published })).document.layout.terrainConfig;
    assert.deepEqual(restored, document.layout.terrainConfig);
    const terrain = createTerrainOps(restored.grid);
    assert.equal(terrain.gradeGround(restored.pads)(0, 0), .6);
    assert.equal(terrain.groundAt(3, 4), createTerrainOps(document.layout.terrainConfig.grid).groundAt(3, 4));
  }
  const malformed = structuredClone(document);
  malformed.projectId = 'malformed-terrain';
  malformed.layout.terrainConfig.grid.rows++;
  const rejected = await fetch(`http://127.0.0.1:${server.address().port}/api/projects`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(malformed),
  });
  assert.equal(rejected.status, 400);
  await assert.rejects(api.get('malformed-terrain'), error => error.status === 404);
});

test('first-run preview performs no writes; adopting the example creates a draft, never a publication', async t => {
  const dataDir = await mkdtemp(join(process.cwd(), '.first-run-integration-'));
  const server = createAppServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const requests = [];
  const api = createProjectApi({
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    fetchImpl: (url, options) => {
      requests.push(options.method);
      return fetch(url, options);
    },
  });
  const records = new Map([['house-model.editor.v1', 'existing browser recovery']]);
  const storage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
  };
  const store = createProjectStore({ api, storage });
  const reopened = createProjectStore({ api, storage });
  t.after(async () => {
    store.dispose();
    reopened.dispose();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  assert.equal((await store.initialize()).status, 'empty');
  const preview = migrateProject({ ...createDemoProject(), projectId: 'example-preview' });
  assert.ok(preview.layout.walls.length > 0);
  assert.equal(store.document, null);
  assert.deepEqual((await api.list()).projects, []);
  assert.ok(requests.every(method => method === 'GET'));
  assert.deepEqual([...records], [['house-model.editor.v1', 'existing browser recovery']]);

  const adopted = { ...preview, projectId: 'example-copy', name: 'Example house' };
  await store.create(adopted);
  await store.flush();
  assert.equal(store.state.publishedRevision, 0);
  assert.equal(requests.filter(method => method !== 'GET').length, 1);
  assert.equal((await api.get('example-copy')).document.name, 'Example house');
  await assert.rejects(api.get('example-copy', { published: true }), error => error.status === 404);
  const restored = await reopened.initialize();
  assert.equal(restored.document.projectId, 'example-copy');
  assert.equal(restored.published, false);
  assert.equal(records.get('house-model.editor.v1'), 'existing browser recovery');

  await store.publish();
  assert.equal((await api.get('example-copy', { published: true })).document.name, 'Example house');
});

test('default camera is draft-only until publication and discard restores the published startup pose', async t => {
  const dataDir = await mkdtemp(join(process.cwd(), '.default-camera-integration-'));
  const server = createAppServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const api = createProjectApi({ baseUrl: `http://127.0.0.1:${server.address().port}` });
  const store = createProjectStore({ api, debounceMs: 60_000 });
  t.after(async () => {
    store.dispose();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  await store.create(migrateProject(createScratchLayout()));
  await resolveEditSession(store, 'publish');
  const original = getDefaultCamera(store.document.layout);
  await store.load('default');
  const selected = store.document.layout.cameras[2].id;
  const changed = setDefaultCameraInLayout(store.document.layout, selected, {
    position: [-8, 15, -25], target: [0, 0, -10], zoom: 1.8,
  }).layout;
  store.update({ ...store.document, layout: changed });
  await store.flush();
  assert.deepEqual(getDefaultCamera((await api.get('default', { published: true })).document.layout), original);
  await resolveEditSession(store, 'publish');
  assert.deepEqual(getDefaultCamera(store.document.layout), getDefaultCamera(changed));
  await store.load('default');
  store.update({ ...store.document, layout: setDefaultCameraInLayout(store.document.layout, original.id).layout });
  await resolveEditSession(store, 'discard');
  assert.deepEqual(getDefaultCamera(store.document.layout), getDefaultCamera(changed));
  await store.load('default', { published: true });
  assert.equal(store.document.layout.defaultCameraId, selected);
});

test('real store/API/server draft autosave, explicit publication and discard remain separate', async t => {
  const dataDir = await mkdtemp(join(process.cwd(), '.project-store-integration-'));
  const server = createAppServer({ dataDir, editorToken: 'test-editor-credential' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const records = new Map();
  const api = createProjectApi({ baseUrl });
  const store = createProjectStore({
    api, debounceMs: 60_000,
    storage: { getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value) },
  });

  t.after(async () => {
    store.dispose();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const document = migrateProject({ version: 1, walls: [], rooms: [], surfaces: [] });
  const presentation = { title: 'Family home', description: 'By the garden', showWeather: false, showElectricity: true };
  const weather = { entityId: 'weather.home', temperatureEntityId: 'sensor.outdoor_temperature', windEntityId: 'sensor.wind' };
  const energy = { gridEntityId: 'sensor.grid', solarEntityId: 'sensor.solar' };
  await store.create(document);
  store.update({ ...store.document, name: 'First publication', presentation, weather, energy });
  await store.flush();
  await assert.rejects(api.get('default', { published: true }), error => error.status === 404);
  await resolveEditSession(store, 'publish');
  assert.equal(store.state.published, true);
  const publishedRevision = store.state.publishedRevision;
  assert.equal((await api.get('default', { published: true })).document.name, 'First publication');
  await store.load('default');
  store.update({ ...store.document, name: 'Unpublished draft', presentation: { ...presentation, title: 'Unpublished title', showWeather: true },
    weather: { ...weather, windEntityId: '' }, energy: { ...energy, solarEntityId: '' } });
  await store.flush();
  assert.equal(store.state.publishedRevision, publishedRevision);
  assert.equal((await api.get('default', { published: true })).document.name, 'First publication');
  assert.deepEqual((await api.get('default', { published: true })).document.presentation, presentation);
  await resolveEditSession(store, 'discard');
  assert.equal(store.state.published, true);
  assert.equal(store.document.name, 'First publication');
  assert.deepEqual(store.document.presentation, presentation);
  assert.deepEqual(store.document.weather, weather);
  assert.deepEqual(store.document.energy, energy);
  assert.equal(store.state.status, 'saved');
  assert.ok([...records.values()].every(value => !value.includes('test-editor-credential')));
  const stateBeforeReload = store.document;
  await store.load('default');
  assert.deepEqual(store.document, stateBeforeReload);
  const published = await api.get('default', { published: true });
  assert.equal(published.document.name, 'First publication');
  assert.deepEqual(published.document.presentation, presentation);
  assert.deepEqual(published.document.weather, weather);
  assert.deepEqual(published.document.energy, energy);

  await store.create(migrateProject({
    version: 1, walls: [], rooms: [{ id: 'room-new', name: 'Never published', at: [0, 0] }], surfaces: [],
  }, { projectId: 'new' }));
  store.update({ ...store.document, name: 'Pending unsaved draft' });
  const discarded = await resolveEditSession(store, 'discard');
  assert.equal(discarded.publishedRevision, 0);
  assert.deepEqual(discarded.document.layout.rooms, []);
  assert.equal(discarded.document.name, 'My house');
  await assert.rejects(api.get('new', { published: true }), error => error.status === 404);
  assert.deepEqual((await api.get('new')).document, discarded.document);
});

test('monitoring saves immediately outside Edit mode without publishing or discarding geometry', async t => {
  const dataDir = await mkdtemp(join(process.cwd(), '.monitoring-store-integration-'));
  const server = createAppServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const api = createProjectApi({ baseUrl });
  const records = new Map();
  const store = createProjectStore({
    api, debounceMs: 60_000,
    storage: { getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value) },
  });
  t.after(async () => {
    store.dispose();
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  await store.create(migrateProject({ version: 1, walls: [], rooms: [], surfaces: [] }));
  await resolveEditSession(store, 'publish');
  await store.load('default');
  store.update({ ...store.document, name: 'Unpublished geometry' });
  await store.flush();
  await store.load('default', { published: true });
  const before = store.state;
  const recoveryKey = 'mylowpolyhouse.project-recovery.v2:default';
  const recovery = JSON.stringify({ ...before, document: { ...before.document, name: 'Browser recovery' }, dirty: true });
  records.set(recoveryKey, recovery);
  const weather = { entityId: 'weather.openweathermap', visibleItems: ['condition', 'humidity', 'windSpeed'] };
  const energy = { gridEntityId: 'sensor.grid', solarEntityId: 'sensor.solar' };
  await store.configureMonitoring({ weather });
  await store.configureMonitoring({ energy });
  assert.equal(store.state.published, true);
  assert.equal(store.state.dirty, false);
  assert.equal(store.state.draftRevision, before.draftRevision);
  assert.equal(store.state.publishedRevision, before.publishedRevision);
  assert.equal(records.get(recoveryKey), recovery, 'view-mode settings preserve local draft recovery');
  assert.deepEqual(store.document.weather, weather);
  assert.deepEqual(store.document.energy, energy);
  assert.equal((await api.getPublished('default')).document.name, 'My house');
  assert.equal((await api.getDraft('default')).document.name, 'Unpublished geometry');
  for (const published of [false, true]) {
    const saved = await api.load('default', { published });
    assert.deepEqual(saved.document.weather, weather);
    assert.deepEqual(saved.document.energy, energy);
  }
  await store.load('default');
  store.update({ ...store.document, name: 'Still editing', weather: {}, energy: {} });
  await store.configureMonitoring({ energy: { ...energy, solarEntityId: '' } });
  assert.equal(store.state.dirty, true);
  assert.equal(store.document.name, 'Still editing');
  await store.flush();
  assert.deepEqual((await api.getDraft('default')).document.weather, weather, 'stale draft saves cannot overwrite monitoring');
  await resolveEditSession(store, 'discard');
  assert.equal(store.document.name, 'My house');
  assert.deepEqual(store.document.weather, weather);
  assert.deepEqual(store.document.energy, { ...energy, solarEntityId: '' });
  await store.load('default');
  await resolveEditSession(store, 'publish');
  assert.deepEqual(store.document.weather, weather);
  for (const settings of [{ name: 'Not a monitoring setting' }, { energy: null }, {}, []]) {
    await assert.rejects(store.configureMonitoring(settings), error => error.status === 400);
  }
  assert.deepEqual(store.document.weather, weather);
  assert.equal((await api.getPublished('default')).document.name, 'My house');
});
