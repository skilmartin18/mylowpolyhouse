import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three';
import { createUnderlayController } from '../../viewer/src/editor/underlay.js';
import { importCustomGlbFile, loadHostedCustomAsset, migrateCustomAssets, readCustomAsset } from '../../viewer/src/projects/custom-assets.js';
import { buildCatalogModel } from '../../viewer/src/models/model-catalog.js';
import { addModelToLayout, createScratchLayout, validateLayout } from '../../viewer/src/editor/editor-state.js';
import { exportPortableProject, importPortableProject } from '../../viewer/src/projects/projects.js';
import { migrateProject, validateProject } from '../../shared/project-document.js';

function installImage(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  globalThis.Image = class {
    width = 400;
    height = 200;
    set src(value) { queueMicrotask(() => value === '/missing' ? this.onerror() : this.onload()); }
  };
  t.after(() => previous ? Object.defineProperty(globalThis, 'Image', previous) : delete globalThis.Image);
}

function fixtureGlb() {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: vertices.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: vertices.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
  });
  const length = Math.ceil(json.length / 4) * 4;
  const buffer = new ArrayBuffer(28 + length + vertices.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, buffer.byteLength, true);
  view.setUint32(12, length, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(buffer, 20).set(new TextEncoder().encode(json.padEnd(length, ' ')));
  view.setUint32(20 + length, vertices.byteLength, true);
  view.setUint32(24 + length, 0x004e4942, true);
  new Uint8Array(buffer, 28 + length).set(new Uint8Array(vertices.buffer));
  return buffer;
}

test('underlay hosted image and calibration restore per project with independent state snapshots', async t => {
  installImage(t);
  const scene = new Scene();
  const controller = createUnderlayController(scene, 0.2, { resolveAsset: id => `/assets/${id}` });
  await controller.setState({ assetId: 'plan-1', filename: 'plan.png', visible: true, width: 40, x: 3, z: -2, rotation: 0.5 });
  controller.calibrateTwoPoints([0, 0], [4, 0], 8);
  const snapshot = controller.getState();
  assert.equal(snapshot.width, 80);
  assert.deepEqual(snapshot.calibration, { points: [[0, 0], [4, 0]], realMetres: 8 });
  snapshot.calibration.points[0][0] = 123;
  assert.equal(controller.getState().calibration.points[0][0], 0);
  const second = createUnderlayController(new Scene(), 0.2, { resolveAsset: id => `/assets/${id}` });
  await second.setState(controller.getState());
  assert.deepEqual(second.getState(), controller.getState());
  assert.equal(second.hasImage, true);
  const plane = scene.getObjectByName('Reference underlay').children[0];
  assert.deepEqual(plane.position.toArray(), [3, 0.2, -2]);
  assert.deepEqual(plane.scale.toArray(), [80, 40, 1]);
  await second.setState(null);
  assert.equal(second.hasImage, false);
  assert.equal(second.getState().assetId, null);
});

test('underlay upload hooks preserve bytes and failed project images do not corrupt the current image', async t => {
  installImage(t);
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const file = new File([bytes], 'reference.png', { type: 'image/png' });
  const controller = createUnderlayController(new Scene(), 0.2, {
    uploadAsset: async uploaded => {
      assert.deepEqual(new Uint8Array(await uploaded.arrayBuffer()), bytes);
      return { id: 'hosted-plan', url: '/assets/plan' };
    },
  });
  await controller.loadImageFile(file);
  assert.equal(controller.getState().assetId, 'hosted-plan');
  const saved = controller.getState();
  await assert.rejects(controller.setState({ ...saved, assetUrl: '/missing' }), /Re-upload/);
  assert.deepEqual(controller.getState(), saved);
  await assert.rejects(createUnderlayController(new Scene()).setState({ assetId: 'missing' }), /missing.*Re-upload/);
  await assert.rejects(controller.loadImageFile(new File(['x'], 'bad.svg', { type: 'image/svg+xml' })), /PNG/);
  await assert.rejects(controller.setState({ width: NaN }), /width/);
});

test('legacy custom GLB bytes migrate to hosted assets and load with the original catalog identity', async t => {
  const buffer = fixtureGlb();
  const assetId = `sha256-${'a'.repeat(64)}`;
  const restoredId = `sha256-${'b'.repeat(64)}`;
  const imported = await importCustomGlbFile(new File([buffer], 'legacy.glb', { type: 'model/gltf-binary' }));
  assert.equal(imported.asset.id, imported.id);
  assert.equal(imported.asset.size, buffer.byteLength);
  const descriptors = await migrateCustomAssets({ uploadAsset: async file => {
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array(buffer));
    return { id: assetId, url: `/api/assets/${assetId}` };
  } });
  const descriptor = descriptors.find(entry => entry.modelId === imported.id);
  assert.equal(descriptor.id, assetId);
  assert.equal(descriptor.assetId, assetId);
  assert.equal(descriptor.mediaType, 'model/gltf-binary');
  assert.deepEqual(new Uint8Array(await (await readCustomAsset(descriptor.id)).arrayBuffer()), new Uint8Array(buffer));
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, `/api/assets/${assetId}`);
    return new Response(buffer);
  });
  const hosted = await loadHostedCustomAsset(descriptor);
  assert.equal(hosted.id, imported.id);
  assert.equal(buildCatalogModel({ kind: imported.id, x: 1, z: 2, scale: 1 }, () => 0).isObject3D, true);
  const project = migrateProject(addModelToLayout(createScratchLayout(), { kind: imported.id, x: 1, z: 2 }).layout);
  project.assets = [descriptor];
  validateProject(project);
  const portable = await exportPortableProject(project, { readAsset: readCustomAsset });
  const restored = await importPortableProject(portable, {
    uploadAsset: async file => {
      assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array(buffer));
      return { id: restoredId, url: `/api/assets/${restoredId}` };
    },
  });
  validateProject(restored);
  assert.equal(restored.assets[0].modelId, imported.id);
  assert.equal(restored.assets[0].assetId, restoredId);
  assert.equal(restored.layout.models[0].kind, imported.id);
  assert.equal(restored.assets[0].id, restoredId);
  const layout = createScratchLayout();
  layout.models.push({ id: 'm', kind: 'custom-not-yet-loaded', name: 'Pending GLB', x: 1, z: 2 });
  assert.equal(validateLayout(layout).models[0].kind, 'custom-not-yet-loaded');
});

test('custom GLB import reports invalid and missing files instead of loading success-shaped placeholders', async t => {
  await assert.rejects(importCustomGlbFile(new File(['bad'], 'bad.glb')), /binary GLB/);
  await assert.rejects(readCustomAsset('missing-fixture'), /missing.*Re-import/);
  await assert.rejects(loadHostedCustomAsset({ id: 'asset-only' }), /original custom model ID/);
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }));
  await assert.rejects(loadHostedCustomAsset({ modelId: 'custom-missing', id: 'missing', url: '/missing' }), /404.*Re-upload/);
});

test('portable project validation rejects corrupt, missing and over-budget bytes before uploads', async () => {
  const project = { layout: createScratchLayout(), assets: [{ id: 'image', mediaType: 'image/png' }] };
  project.layout.underlay = { assetId: 'image', width: 37 };
  const pack = await exportPortableProject(project, { readAsset: async () => new Uint8Array([1, 2, 3]) });
  let uploaded = 0;
  const uploadAsset = async () => { uploaded++; return { id: 'hosted' }; };
  const invalid = structuredClone(pack);
  invalid.assets[0].base64 = '!bad';
  await assert.rejects(importPortableProject(invalid, { uploadAsset }), /encoding/);
  invalid.assets = [];
  await assert.rejects(importPortableProject(invalid, { uploadAsset }), /missing asset/);
  await assert.rejects(importPortableProject(pack, { uploadAsset, maxBytes: 2 }), /allowed size/);
  assert.equal(uploaded, 0);
});

test('portable import replaces asset metadata with the uploaded authoritative descriptor', async () => {
  const project = {
    layout: createScratchLayout(),
    assets: [{ id: 'legacy-id', assetId: 'legacy-id', mimeType: 'image/png', mediaType: 'image/png', size: 3 }],
  };
  const pack = await exportPortableProject(project, { readAsset: async () => new Uint8Array([1, 2, 3]) });
  const imported = await importPortableProject(pack, {
    uploadAsset: async () => ({ id: 'hosted-id', mediaType: 'image/webp', size: 2, url: '/api/assets/hosted-id' }),
  });
  assert.deepEqual(imported.assets[0], {
    id: 'hosted-id', assetId: 'hosted-id', mediaType: 'image/webp', mimeType: 'image/webp', size: 2,
    url: '/api/assets/hosted-id',
  });
});
