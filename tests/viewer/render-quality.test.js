import assert from 'node:assert/strict';
import test from 'node:test';
import { getRenderQuality } from '../../viewer/src/scene/render-quality.js';
import { loadSavedCustomAssets } from '../../viewer/src/projects/custom-assets.js';

test('mobile and touch devices avoid supersampling, antialiasing and shadow passes', () => {
  for (const device of [
    { width: 390, pixelRatio: 3 },
    { width: 1200, pixelRatio: 2, coarsePointer: true },
  ]) {
    assert.deepEqual(getRenderQuality(device), {
      antialias: false, pixelRatio: 1, shadows: false, shadowMapSize: 1024,
    });
  }
});

test('desktop retains antialiasing and shadows with bounded rendering cost', () => {
  assert.deepEqual(getRenderQuality({ width: 1440, pixelRatio: 2 }), {
    antialias: true, pixelRatio: 1.5, shadows: true, shadowMapSize: 1024,
  });
  assert.equal(getRenderQuality({ width: 1440 }).pixelRatio, 1);
});

test('projects without local custom models skip the asset database', async () => {
  assert.deepEqual(await loadSavedCustomAssets({ modelIds: new Set() }), []);
});