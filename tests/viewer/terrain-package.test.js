import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoProject } from '../../viewer/src/projects/demo.js';
import { migrateProject, validateProject } from '../../shared/project-document.js';
import { normalizeTerrainConfig } from '../../shared/terrain-config.js';
import { exportProjectPackage, importProjectPackage } from '../../viewer/src/projects/project-package.js';
import { exportPortableProject, importPortableProject } from '../../viewer/src/projects/projects.js';
import { createFlatLotConfig } from '../../viewer/src/scene/terrain-custom.js';
import { createTerrainOps } from '../../viewer/src/scene/terrain.js';
import { validateLayout } from '../../viewer/src/editor/editor-state.js';
import { createProperty } from '../../viewer/src/scene/model.js';

function syntheticTerrain() {
  return {
    kind: 'imported', label: 'Synthetic test terrain',
    grid: { x: -2, z: -2, step: 2, columns: 3, rows: 3,
      heightsCm: [[0, 20, 40], [10, 30, 50], [20, 40, 60]], datumAhd: 12, source: 'synthetic' },
    parcel: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
    context: [[-2, -2], [2, -2], [2, 2], [-2, 2]],
    pads: [{ polygons: [[[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]],
      elevation: .8, apron: .2, blend: .6 }],
    metadata: { synthetic: true },
  };
}

const apis = [
  ['document package', exportProjectPackage, pack => importProjectPackage(pack, {
    api: { create: async project => project, uploadAsset: async () => assert.fail('Unexpected upload') },
  })],
  ['portable package', exportPortableProject, pack => importPortableProject(pack)],
];

for (const [name, exportPackage, importPackage] of apis) {
  test(`${name} preserves synthetic terrain and grading across a JSON roundtrip`, async () => {
    const document = createDemoProject();
    document.layout.terrainConfig = syntheticTerrain();
    const original = structuredClone(document);
    const pack = await exportPackage(document);
    const restored = await importPackage(JSON.stringify(pack));
    assert.deepEqual(document, original);
    assert.notEqual(pack.project.layout.terrainConfig, document.layout.terrainConfig);
    assert.deepEqual(restored.layout.terrainConfig, syntheticTerrain());
    const before = createTerrainOps(document.layout.terrainConfig.grid);
    const after = createTerrainOps(restored.layout.terrainConfig.grid);
    for (const [x, z] of [[-2, -2], [0, 0], [.8, -.7], [2, 2]]) {
      assert.equal(after.groundAt(x, z), before.groundAt(x, z));
      assert.equal(after.gradeGround(restored.layout.terrainConfig.pads)(x, z),
        before.gradeGround(document.layout.terrainConfig.pads)(x, z));
    }
    const originalModel = createProperty(document.layout);
    const restoredModel = createProperty(restored.layout);
    assert.deepEqual(restoredModel.terrain.geometry.attributes.position.array,
      originalModel.terrain.geometry.attributes.position.array);
    assert.equal(restoredModel.siteGround(0, 0), .8);
  });

  test(`${name} snapshots synthetic demo and generic default terrain without mutating legacy projects`, async () => {
    const demo = createDemoProject();
    assert.deepEqual((await exportPackage(demo)).project.layout.terrainConfig, normalizeTerrainConfig(demo.layout.terrainConfig));
    for (const config of [undefined, null]) {
      const legacy = createDemoProject();
      if (config === undefined) delete legacy.layout.terrainConfig;
      else legacy.layout.terrainConfig = config;
      const exported = await exportPackage(legacy);
      assert.deepEqual(exported.project.layout.terrainConfig, createFlatLotConfig());
      assert.equal(legacy.layout.terrainConfig, config);
      const restored = await importPackage(exported);
      assert.deepEqual(restored.layout.terrainConfig, createFlatLotConfig());
      const oldPackage = { format: 'mylowpolyhouse-project', version: 1, project: legacy, assets: [] };
      assert.equal((await importPackage(oldPackage)).layout.terrainConfig ?? null, null);
    }
  });

  test(`${name} rejects malformed terrain before any authoritative writes`, async () => {
    const mutations = [
      map => { map.grid.step = 0; },
      map => { map.grid.rows = 4; },
      map => { map.grid.heightsCm[1][1] = null; },
      map => { map.grid.x = null; },
      map => { map.grid.datumAhd = null; },
      map => { map.grid = null; },
      map => { map.parcel = null; },
      map => { map.context = [[0, 0], [1, 1], [2, 2]]; },
      map => { map.pads[0].blend = 0; },
      map => { map.pads[0].polygons = []; },
      map => { map.kind = 42; },
      map => { map.label = {}; },
    ];
    for (const mutate of mutations) {
      const document = createDemoProject();
      document.layout.terrainConfig = syntheticTerrain();
      mutate(document.layout.terrainConfig);
      assert.throws(() => validateProject(document));
      assert.throws(() => validateLayout(document.layout));
      await assert.rejects(exportPackage(document));
      let writes = 0;
      const pack = { format: 'mylowpolyhouse-project', version: 1, project: document, assets: [] };
      if (name === 'document package') {
        await assert.rejects(importProjectPackage(pack, {
          api: { create: async () => { writes++; }, uploadAsset: async () => { writes++; } },
        }));
      } else await assert.rejects(importPortableProject(pack, { uploadAsset: async () => { writes++; } }));
      assert.equal(writes, 0);
    }
  });
}

test('raw legacy terrain grids normalize without losing the synthetic height map', () => {
  const map = syntheticTerrain();
  const normalized = normalizeTerrainConfig(map.grid);
  assert.deepEqual(normalized.grid, map.grid);
  assert.deepEqual(validateLayout({ ...createDemoProject().layout, terrainConfig: map.grid }).terrainConfig, normalized);
  assert.deepEqual(migrateProject(createDemoProject()).layout.terrainConfig, createDemoProject().layout.terrainConfig);
});
