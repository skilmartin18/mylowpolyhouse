import assert from 'node:assert/strict';
import test from 'node:test';
import { getCameraSpan } from '../../viewer/src/scene/camera-framing.js';

test('portrait framing keeps at least the camera minimum width despite saved desktop zoom', () => {
  const view = { width: 26.5, height: 52, zoom: 1.427 };
  const aspect = 390 / 844;
  const span = getCameraSpan(view, aspect);
  assert.ok(Math.abs(2 * span * aspect / view.zoom - view.width) < 1e-10);
  assert.deepEqual(view, { width: 26.5, height: 52, zoom: 1.427 });
});

test('desktop and landscape framing preserve existing saved-camera behavior', () => {
  for (const aspect of [1, 1366 / 768, 844 / 390]) {
    for (const zoom of [0.7, 1, 2.5]) {
      const view = { width: 25, height: 23, zoom };
      assert.equal(getCameraSpan(view, aspect), Math.max(view.height, view.width / aspect) / 2);
    }
  }
});

test('portrait zoom-out and old cameras without a saved zoom remain unchanged', () => {
  for (const view of [{ width: 25, height: 23 }, { width: 25, height: 23, zoom: 0.6 }]) {
    assert.equal(getCameraSpan(view, 0.5), 25);
  }
});
