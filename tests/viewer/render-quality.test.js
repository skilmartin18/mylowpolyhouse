import assert from 'node:assert/strict';
import test from 'node:test';
import { getRenderQuality, readLowResolution, createRenderQualitySettings } from '../../viewer/src/scene/render-quality.js';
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

test('explicit quality choice overrides mobile and desktop defaults', () => {
  assert.equal(getRenderQuality({ width: 390, lowResolution: false }).shadows, true);
  assert.equal(getRenderQuality({ width: 1440, lowResolution: true }).shadows, false);
  for (const [saved, expected] of [['true', true], ['false', false], [null, undefined], ['bad', undefined]]) {
    assert.equal(readLowResolution({ getItem: () => saved }), expected);
  }
  assert.equal(readLowResolution({ getItem() { throw new Error('Blocked'); } }), undefined);
});

test('quality toggle applies immediately and persists across reloads', () => {
  const storage = { getItem() { return this.saved; }, setItem(key, value) { this.key = key; this.saved = value; } };
  const input = {
    addEventListener(name, listener) { this.change = listener; },
    removeEventListener(name, listener) { assert.equal(this.change, listener); },
  };
  const applied = [];
  const settings = createRenderQualitySettings({ input, storage, initial: true, onChange: value => applied.push(value) });
  input.checked = false;
  input.change();
  assert.equal(storage.key, 'mylowpolyhouse.lowResolution');
  assert.equal(readLowResolution(storage), false);
  assert.deepEqual(applied, [false]);
  settings.dispose();
});