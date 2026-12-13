import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { renderScene } from '../../viewer/src/scene/scene-renderer.js';
import { captureCanvasPng } from '../../viewer/src/projects/projects.js';

function fixture({ varyings = 32, textures = 32 } = {}) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera();
  const points = Array.from({ length: 18 }, () => new T.PointLight());
  const sun = new T.DirectionalLight();
  const spots = [new T.SpotLight(), new T.SpotLight()];
  const lights = [...points, sun, ...spots];
  for (const light of lights) { light.castShadow = true; scene.add(light); }
  const gl = { MAX_VARYING_VECTORS: 1, MAX_TEXTURE_IMAGE_UNITS: 2,
    getParameter: id => id === 1 ? varyings : textures };
  const renderer = { shadowMap: { enabled: true }, getContext: () => gl,
    render(receivedScene, receivedCamera) {
      assert.equal(receivedScene, scene);
      assert.equal(receivedCamera, camera);
    } };
  return { scene, camera, lights, points, sun, spots, renderer };
}

for (const limits of [{ varyings: 16, textures: 32 }, { varyings: 32, textures: 16 }, { varyings: 16, textures: 16 }]) {
  test(`shadow budgeting fits GPU varying/sampler limits ${limits.varyings}/${limits.textures} without removing illumination`, () => {
    const f = fixture(limits);
    f.renderer.render = () => {
      assert.equal(f.lights.filter(light => light.castShadow).length, 8);
      assert.equal(f.sun.castShadow, true);
      assert.ok(f.spots.every(light => light.castShadow));
      assert.ok(f.lights.every(light => light.visible && light.intensity === 1));
    };
    renderScene(f.renderer, f.scene, f.camera);
    assert.ok(f.lights.every(light => light.castShadow), 'Authored shadow flags must be restored after every frame');
  });
}

test('desktop GPUs retain all existing shadows', () => {
  const f = fixture();
  f.renderer.render = () => assert.ok(f.lights.every(light => light.castShadow));
  renderScene(f.renderer, f.scene, f.camera);
});

test('a device with no shadow headroom still renders every light without shadows', () => {
  const f = fixture({ varyings: 8, textures: 8 });
  f.renderer.render = () => assert.ok(f.lights.every(light => !light.castShadow && light.visible));
  renderScene(f.renderer, f.scene, f.camera);
  assert.ok(f.lights.every(light => light.castShadow));
});

test('hidden and camera-layer-excluded lights do not consume the shadow budget', () => {
  const f = fixture({ varyings: 16, textures: 16 });
  f.points.slice(5, 12).forEach(light => { light.visible = false; });
  f.points.slice(12).forEach(light => light.layers.set(1));
  f.renderer.render = () => assert.ok(f.lights.every(light => light.castShadow));
  renderScene(f.renderer, f.scene, f.camera);
});

test('shadow budgets apply to new lights without changing intentionally disabled shadows', () => {
  const f = fixture({ varyings: 16, textures: 16 });
  f.points[0].castShadow = false;
  const added = new T.PointLight();
  added.castShadow = true;
  f.scene.add(added);
  f.renderer.render = () => {
    assert.equal(f.lights.filter(light => light.castShadow).length + Number(added.castShadow), 8);
  };
  renderScene(f.renderer, f.scene, f.camera);
  assert.equal(f.points[0].castShadow, false);
  assert.equal(added.castShadow, true);
});

test('render failures propagate and restore all temporarily suppressed shadows', () => {
  const f = fixture({ varyings: 16, textures: 16 });
  f.renderer.render = () => { throw new Error('Rendering failed'); };
  assert.throws(() => renderScene(f.renderer, f.scene, f.camera), /Rendering failed/);
  assert.ok(f.lights.every(light => light.castShadow));
});

test('snapshot exports use the same GPU-safe shadow budget', () => {
  const f = fixture({ varyings: 16, textures: 16 });
  f.renderer.domElement = { toDataURL: type => { assert.equal(type, 'image/png'); return 'data:image/png;base64,test'; } };
  f.renderer.render = () => assert.equal(f.lights.filter(light => light.castShadow).length, 8);
  assert.equal(captureCanvasPng(f.renderer, f.scene, f.camera), 'data:image/png;base64,test');
});

test('manual shadow maps refresh only when the effective light selection changes', () => {
  const f = fixture({ varyings: 16, textures: 16 });
  renderScene(f.renderer, f.scene, f.camera);
  assert.equal(f.renderer.shadowMap.needsUpdate, true);
  f.renderer.shadowMap.needsUpdate = false;
  renderScene(f.renderer, f.scene, f.camera);
  assert.equal(f.renderer.shadowMap.needsUpdate, false, 'Restoring authored flags must not trigger a refresh every frame');
  f.points[0].visible = false;
  renderScene(f.renderer, f.scene, f.camera);
  assert.equal(f.renderer.shadowMap.needsUpdate, true, 'A newly admitted shadow needs its map rendered');
  f.renderer.shadowMap.needsUpdate = false;
  renderScene(f.renderer, f.scene, f.camera);
  assert.equal(f.renderer.shadowMap.needsUpdate, false);
  f.points[0].visible = true;
  renderScene(f.renderer, f.scene, f.camera);
  assert.equal(f.renderer.shadowMap.needsUpdate, true);
  assert.ok(f.lights.every(light => light.castShadow));
});
