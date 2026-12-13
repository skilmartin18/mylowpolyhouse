import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createProjectRepository } from '../../server/project-repository.js';
import { createDemoProject } from '../../viewer/src/projects/demo.js';
import { migrateProject, validateProject } from '../../shared/project-document.js';
import { migrateHouseElevation, validateStaticGeometry } from '../../shared/static-geometry.js';
import { validateLayout } from '../../viewer/src/editor/editor-state.js';
import { captureStaticGeometry } from '../../viewer/src/scene/portable-geometry.js';
import { createProperty } from '../../viewer/src/scene/model.js';
import { exportProjectPackage, importProjectPackage } from '../../viewer/src/projects/project-package.js';
import { exportPortableProject, importPortableProject } from '../../viewer/src/projects/projects.js';

function syntheticGeometry() {
  const structure = new T.Group(), roof = new T.Group(), furniture = new T.Group();
  structure.position.set(40, 8, -30);
  structure.rotation.y = .4;
  structure.scale.set(2, 1, 3);
  const texture = new T.DataTexture(new Uint8Array([255, 180, 80, 255]), 1, 1);
  texture.wrapS = T.RepeatWrapping;
  texture.needsUpdate = true;
  const post = new T.Mesh(new T.BoxGeometry(1, 2, 1),
    new T.MeshStandardMaterial({ color: 0x336699, map: texture, opacity: .6, transparent: true, side: T.DoubleSide }));
  post.name = 'Synthetic post';
  structure.add(post);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 2, 0, 0, 1, 1, 3], 3));
  geometry.computeVertexNormals();
  const panel = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: 0xff6633 }));
  panel.name = 'Synthetic asymmetric roof';
  roof.add(panel);
  roof.position.set(40, 12, -30);
  roof.visible = false;
  const chair = new T.Mesh(new T.BoxGeometry(.5, 1, .5), new T.MeshStandardMaterial());
  chair.name = 'Synthetic chair';
  furniture.add(chair);
  furniture.position.set(41, 8, -31);
  for (const group of [structure, roof, furniture]) group.updateMatrixWorld(true);
  return { value: captureStaticGeometry([structure], [roof], [furniture]), post, panel, chair };
}

const apis = [
  ['UI', exportPortableProject, importPortableProject],
  ['document', exportProjectPackage, pack => importProjectPackage(pack, { api: { create: async doc => doc } })],
];

for (const [name, , importPack] of apis) {
  test(`${name} recovers missing elevation in early private backups from the original floor slab`, async () => {
    const document = createDemoProject();
    document.layout.staticGeometry = syntheticGeometry().value;
    document.layout.slabs = [{ id: 'portable-house-floor', name: 'House floor', finish: 'floor',
      points: [[0, 0], [4, 0], [4, 3], [0, 3]], elevation: 4.16, thickness: .145 }];
    document.layout.walls = [{ id: 'original-wall', a: [0, 0], b: [4, 0], exterior: true,
      baseY: null, height: 2.7, openings: [] }];
    const before = structuredClone(document);
    const restored = await importPack({ format: 'mylowpolyhouse-project', version: 1, project: document, assets: [] });
    assert.ok(Math.abs(restored.layout.houseElevation - 4) < 1e-10);
    assert.ok(Math.abs(migrateProject(document).layout.houseElevation - 4) < 1e-10);
    assert.ok(Math.abs(validateLayout(document.layout).houseElevation - 4) < 1e-10);
    const model = createProperty(document.layout);
    assert.ok(Math.abs(model.housePad - 4) < 1e-10);
    const wall = model.wallObjects.reduce((box, mesh) => box.union(new T.Box3().setFromObject(mesh)), new T.Box3());
    assert.ok(Math.abs(wall.max.y - 6.86) < 1e-6);
    assert.deepEqual(document, before);
    const exported = await exportPortableProject(restored);
    assert.equal(exported.project.layout.houseElevation, restored.layout.houseElevation);
    document.layout.houseElevation = 9;
    assert.equal(migrateHouseElevation(document.layout).houseElevation, 9);
    delete document.layout.houseElevation;
    delete document.layout.staticGeometry;
    assert.equal(migrateHouseElevation(document.layout).houseElevation, undefined);
  });
}

test('ambiguous or invalid legacy portable house floors fail rather than guessing an elevation', () => {
  const layout = createDemoProject().layout;
  layout.staticGeometry = syntheticGeometry().value;
  const floor = { id: 'portable-house-floor', name: 'House floor', finish: 'floor',
    elevation: 4.16, thickness: .145 };
  layout.slabs = [floor, { ...floor, id: 'portable-house-floor-copy' }];
  assert.throws(() => migrateHouseElevation(layout), /Cannot recover portable house elevation/);
  layout.slabs = [{ ...floor, thickness: 0 }];
  assert.throws(() => migrateHouseElevation(layout), /Cannot recover portable house elevation/);
});

for (const [name, exportPack, importPack] of apis) {
  test(`${name} preserves user-added hi-fi, server and PC models with their placements`, async () => {
    const document = createDemoProject();
    document.layout.models = ['hifi-system', 'server-rack', 'pc-desk'].map((kind, i) => ({
      id: `user-electronics-${i}`, kind, name: `User ${kind}`,
      x: i * 3, z: -2, rotation: i * .5, scale: 1, seed: i + 1, surfaceOffset: i * .2,
    }));
    document.layout = validateLayout(document.layout);
    const before = structuredClone(document);
    const restored = await importPack(JSON.stringify(await exportPack(document)));
    assert.deepEqual(restored.layout.models, document.layout.models);
    const model = createProperty(restored.layout);
    for (const entry of document.layout.models) {
      const rendered = model.modelEntriesMap.get(entry.id);
      assert.ok(rendered, entry.kind);
      assert.equal(rendered.entry.kind, entry.kind);
      assert.equal(rendered.object.position.x, entry.x);
      assert.equal(rendered.object.position.z, entry.z);
    }
    assert.deepEqual(document, before);
    assert.deepEqual((await exportPack(restored)).project.layout.models, document.layout.models);
  });

  test(`${name} imports, renders and re-exports generic static meshes without recentering, scaling or duplicates`, async () => {
    const { value, post, panel, chair } = syntheticGeometry();
    const document = createDemoProject();
    document.layout.staticGeometry = value;
    document.layout.slabs.push({ id: 'synthetic-floor', name: 'Synthetic floor',
      points: [[40, -30], [42, -30], [41, -28]], elevation: 8.2, thickness: .15, finish: 'floor' });
    validateProject(document);
    assert.deepEqual(validateLayout(document.layout).staticGeometry, value);
    const before = structuredClone(document);
    const pack = await exportPack(document);
    const restoredDocument = await importPack(JSON.stringify(pack));
    const model = createProperty(restoredDocument.layout);
    model.root.updateMatrixWorld(true);
    for (const source of [post, panel, chair]) {
      const mesh = model.root.getObjectByName(source.name);
      assert.ok(mesh);
      assert.deepEqual([...mesh.geometry.attributes.position.array], [...source.geometry.attributes.position.array]);
      assert.deepEqual(mesh.matrixWorld.elements, source.matrixWorld.elements);
      assert.equal(mesh.material.color.getHex(), source.material.color.getHex());
      assert.equal(mesh.material.opacity, source.material.opacity);
      assert.equal(mesh.material.side, source.material.side);
      if (source.material.map) {
        assert.deepEqual(mesh.material.map.image.data, source.material.map.image.data);
        assert.equal(mesh.material.map.wrapS, source.material.map.wrapS);
      }
    }
    model.setRoofsVisible(false);
    assert.equal(model.roofObjects.at(-1).visible, false);
    assert.equal(model.root.getObjectByName(post.name).parent.visible, true);
    model.setRoofsVisible(true);
    assert.equal(model.roofObjects.at(-1).visible, true);
    assert.ok(model.slabObjects.some(mesh => mesh.userData.slabId === 'synthetic-floor'));
    const reexport = await exportPack(restoredDocument);
    assert.deepEqual(reexport.project.layout.staticGeometry, value);
    assert.deepEqual(reexport.project.layout.slabs, document.layout.slabs);
    assert.deepEqual(document, before);
    let count = 0;
    model.root.traverse(mesh => { if ([post.name, panel.name, chair.name].includes(mesh.name)) count++; });
    assert.equal(count, 3);
  });
}

test('invalid static geometry is rejected before import side effects by shared and UI validators', async () => {
  const { value } = syntheticGeometry();
  const invalid = [
    packet => { packet.version = 2; },
    packet => { packet.scene.object.children[0].matrix[0] = Infinity; },
    packet => { packet.scene.object.children[0].type = 'SpotLight'; },
    packet => { packet.scene.object.children[0].geometry = 'missing'; },
    packet => { packet.scene.object.children[0].userData.portableLayer = 'unknown'; },
    packet => { packet.scene.geometries[0].data.attributes.position.array[0] = NaN; },
    packet => { packet.scene.images[0].url = 'https://example.invalid/image.png'; },
    packet => { packet.scene.images[0].url.data = []; },
    packet => { packet.scene.object.matrix[12] = 10; },
    packet => { packet.scene.textures[0].repeat = ['bad', 1]; },
  ];
  for (const corrupt of invalid) {
    const packet = structuredClone(value);
    corrupt(packet);
    assert.throws(() => validateStaticGeometry(packet), /static geometry/);
    const document = createDemoProject();
    document.layout.staticGeometry = packet;
    assert.throws(() => validateProject(document), /static geometry|finite/);
    assert.throws(() => validateLayout(document.layout), /static geometry/);
    let calls = 0;
    const pack = { format: 'mylowpolyhouse-project', version: 1, project: document, assets: [] };
    await assert.rejects(importPortableProject(pack, { uploadAsset: () => calls++ }), /static geometry/);
    await assert.rejects(importProjectPackage(pack, { api: { create: () => calls++, uploadAsset: () => calls++ } }),
      /static geometry|finite/);
    assert.equal(calls, 0);
  }
});

test('portable house elevation aligns native walls, floors and captured roofs on initial and live loads', async () => {
  const document = createDemoProject();
  document.layout.houseElevation = 8;
  document.layout.walls = [{ id: 'raised-wall', a: [0, 0], b: [4, 0], exterior: true,
    baseY: null, height: 2.7, openings: [] }];
  document.layout.slabs = [{ id: 'raised-floor', name: 'Raised floor',
    points: [[0, 0], [4, 0], [4, 3], [0, 3]], elevation: 8.16, thickness: .15, finish: 'floor' }];
  const roof = new T.Mesh(new T.BoxGeometry(4, .18, 3), new T.MeshStandardMaterial());
  roof.name = 'Raised roof';
  roof.position.set(2, 8.16 + 2.7 + .09, 1.5);
  roof.updateMatrixWorld(true);
  document.layout.staticGeometry = captureStaticGeometry([], [roof]);
  const restored = await importPortableProject(await exportPortableProject(document));
  assert.equal(restored.layout.houseElevation, 8);
  const model = createProperty(restored.layout);
  const wallBounds = () => model.wallObjects.reduce((box, wall) => box.union(new T.Box3().setFromObject(wall)), new T.Box3());
  assert.ok(Math.abs(wallBounds().max.y - 10.86) < 1e-6);
  const roofBounds = new T.Box3().setFromObject(model.root.getObjectByName('Raised roof'));
  assert.ok(Math.abs(roofBounds.min.y - wallBounds().max.y) < 1e-6);
  assert.equal(model.floorElevation, 8.16);
  model.setHouseElevation(3);
  model.rebuildWalls(restored.layout.walls);
  assert.ok(Math.abs(wallBounds().max.y - 5.86) < 1e-6);
  model.setHouseElevation(restored.layout.houseElevation);
  model.rebuildWalls(restored.layout.walls);
  assert.ok(Math.abs(wallBounds().max.y - roofBounds.min.y) < 1e-6);
  model.setHouseElevation(undefined);
  assert.equal(model.housePad, 0);
  for (const value of [null, '8', Infinity, NaN]) {
    const invalid = structuredClone(document);
    invalid.layout.houseElevation = value;
    assert.throws(() => validateProject(invalid), /house elevation|finite/);
    assert.throws(() => validateLayout(invalid.layout), /house elevation/);
    assert.throws(() => model.setHouseElevation(value), /house elevation/);
  }
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.match(main, /model\.setHouseElevation\(layout\.houseElevation\)/);
  const core = await readFile(new URL('../../viewer/src/scene/viewer-core.js', import.meta.url), 'utf8');
  assert.match(core, /model\.setHouseElevation\(currentLayout\.houseElevation\)/);
  assert.match(core, /model\.rebuildStaticGeometry\(currentLayout\.staticGeometry\)/);
});

test('generic static geometry survives authoritative import, publication and repository reload', async t => {
  const dataDir = resolve(`.static-geometry-test-${randomUUID()}`);
  await mkdir(dataDir);
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const document = createDemoProject();
  document.layout.staticGeometry = syntheticGeometry().value;
  const repository = createProjectRepository({ dataDir });
  const pack = await exportProjectPackage(document);
  const created = await importProjectPackage(pack, { api: { create: doc => repository.create(doc) } });
  await repository.publish(document.projectId, { draftRevision: created.draftRevision, publishedRevision: 0 });
  const loaded = await createProjectRepository({ dataDir }).get(document.projectId, { published: true });
  assert.deepEqual(loaded.document.layout.staticGeometry, document.layout.staticGeometry);
  const model = createProperty(loaded.document.layout);
  assert.ok(model.root.getObjectByName('Synthetic asymmetric roof'));
  const again = await exportPortableProject(loaded.document);
  assert.deepEqual(again.project.layout.staticGeometry, document.layout.staticGeometry);
});

test('live UI layout application replaces, removes and restores generic geometry and roof/furniture layers', async () => {
  const model = createProperty(createDemoProject().layout);
  const { value } = syntheticGeometry();
  model.setRoofsVisible(false);
  model.rebuildStaticGeometry(value);
  const installed = model.portableGeometry;
  assert.ok(model.root.getObjectByName('Synthetic post'));
  assert.ok(model.furniture.getObjectByName('Synthetic chair'));
  assert.equal(model.roofObjects.at(-1).visible, false);
  model.rebuildStaticGeometry(structuredClone(value));
  assert.equal(model.portableGeometry, installed);
  model.rebuildStaticGeometry(undefined);
  assert.equal(installed.parent, null);
  assert.equal(model.root.getObjectByName('Synthetic post'), undefined);
  assert.equal(model.furniture.children.length, 0);
  model.rebuildStaticGeometry(value);
  model.setRoofsVisible(true);
  assert.equal(model.roofObjects.at(-1).visible, true);
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.match(main, /if \(changed === 'all'\) model\.rebuildStaticGeometry\(layout\.staticGeometry\)/);
  assert.match(main, /showRoomLabels = showLabels && !roofInput\.checked/);
});
