import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainOps } from '../../viewer/src/scene/terrain.js';
import { createFlatLotConfig } from '../../viewer/src/scene/terrain-custom.js';

test('constant-height terrain uses minimal triangles with correct normals and UVs', () => {
  const lot = createFlatLotConfig();
  for (const row of lot.grid.heightsCm) row.fill(150);
  const ops = createTerrainOps(lot.grid);
  const geometry = ops.drapedGeometry(lot.context, .02, [2, 3]);
  const positions = geometry.attributes.position;
  assert.equal(positions.count, 6);
  for (let index = 0; index < positions.count; index++) {
    assert.ok(Math.abs(positions.getY(index) - 1.52) < 1e-6);
    assert.ok(geometry.attributes.normal.getY(index) > .99);
    assert.ok(Math.abs(geometry.attributes.uv.getX(index) - positions.getX(index) / 2) < 1e-6);
    assert.ok(Math.abs(geometry.attributes.uv.getY(index) - positions.getZ(index) / 3) < 1e-6);
  }
  geometry.dispose();
});

test('graded flat terrain and non-flat elevations retain grid clipping', () => {
  const lot = createFlatLotConfig();
  const ops = createTerrainOps(lot.grid);
  const graded = ops.drapedGeometry(lot.context, 0, undefined, (x, z) => x * z / 100);
  assert.ok(graded.attributes.position.count > 6);
  lot.grid.heightsCm[1][1] = 100;
  const varied = createTerrainOps(lot.grid).drapedGeometry(lot.context);
  assert.ok(varied.attributes.position.count > 6);
  graded.dispose();
  varied.dispose();
});