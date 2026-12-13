import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { validateProject } from '../../shared/project-document.js';

const root = new URL('../../', import.meta.url);

test('the public starter is a credential-free portable project with editable geometry', async () => {
  const example = JSON.parse(await readFile(new URL('examples/demo-house.json', root), 'utf8'));
  assert.equal(example.format, 'mylowpolyhouse-project');
  assert.equal(example.version, 1);
  validateProject(example.project);
  assert.deepEqual(example.assets, []);
  assert.deepEqual(example.project.assets, []);
  assert.deepEqual(example.project.bindings, []);
  assert.deepEqual(example.project.weather, {});
  assert.deepEqual(example.project.energy, {});
  assert.match(example.project.name, /example|demo|starter|synthetic/i);
  for (const collection of ['walls', 'rooms', 'surfaces', 'slabs', 'roofs', 'lights', 'models']) {
    assert.ok(example.project.layout[collection].length > 0, `Example includes editable ${collection}`);
  }
  assert.ok(example.project.layout.terrainConfig.grid);
});

test('frontend responsibilities are grouped and the shared contract stays renderer-independent', async () => {
  const entries = await readdir(new URL('viewer/src/', root), { withFileTypes: true });
  const allowed = new Set(['app', 'editor', 'scene', 'models', 'projects', 'ha', 'widgets', 'lib']);
  assert.ok(entries.every(entry => entry.isDirectory() && allowed.has(entry.name)));
  const contract = await readFile(new URL('shared/project-document.js', root), 'utf8');
  assert.match(contract, /import \{ normalizeTerrainConfig \} from '\.\/terrain-config\.js'/);
  const terrain = await readFile(new URL('shared/terrain-config.js', root), 'utf8');
  assert.doesNotMatch(terrain, /^\s*import\s/m);
  assert.doesNotMatch(contract + terrain, /(?:\bwindow\b|\blocalStorage\b|\bdocument\.createElement\b|\bfetch\b|from ['"].*(?:viewer|three|node:))/);
  const dockerfile = await readFile(new URL('Dockerfile', root), 'utf8');
  assert.match(dockerfile, /COPY --from=builder \/app\/shared \.\/shared/);
});

test('terrain snapshots depend only on generic terrain and no private reconstruction modules', async () => {
  for (const path of ['viewer/src/scene/default-terrain.js', 'viewer/src/scene/terrain.js',
    'viewer/src/scene/model.js', 'viewer/src/editor/editor-state.js',
    'viewer/src/projects/project-package.js', 'viewer/src/projects/projects.js']) {
    const source = await readFile(new URL(path, root), 'utf8');
    assert.doesNotMatch(source, /(?:import|export).*['"][^'"]*(?:property\.js|reference-garden\.js|terrain-grid\.json)['"]/);
  }
  const snapshot = await readFile(new URL('viewer/src/scene/default-terrain.js', root), 'utf8');
  assert.match(snapshot, /createFlatLotConfig\(\)/);
});
