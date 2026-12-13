import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { bushScaleForDrag, canPlantBush, groundBush, loadBushes, makeBush, makePlant, saveBushes } from '../../viewer/src/models/bushes.js';
import { plantTypes } from '../../viewer/src/models/native-plants.js';
import { createScratchLayout } from '../../viewer/src/editor/editor-state.js';
import { createFlatLotConfig } from '../../viewer/src/scene/terrain-custom.js';

test('bush placement accepts finite generic ground and respects supplied lot and building geometry', () => {
  const layout = createScratchLayout(createFlatLotConfig({ width: 20, depth: 20 }));
  layout.slabs.push({ id: 'floor', points: [[-2,-2],[2,-2],[2,2],[-2,2]] });
  layout.outbuildings.push({ id: 'shed', boundsWorld: [4,4,7,7] });
  assert.ok(canPlantBush(7,-7,layout));
  assert.ok(!canPlantBush(0,0,layout));
  assert.ok(!canPlantBush(5,5,layout));
  assert.ok(!canPlantBush(20,0,layout));
  assert.ok(!canPlantBush(2,0,layout));
  assert.ok(canPlantBush(10,-10,layout));
  layout.outbuildings[0].deck = [[4,7],[7,7],[7,9],[4,9]];
  assert.ok(!canPlantBush(5,8,layout));
  layout.outbuildings = [];
  assert.ok(canPlantBush(5,5,layout));
  assert.ok(canPlantBush(100,100));
  assert.ok(!canPlantBush(NaN, 0));
  assert.ok(!canPlantBush(0, Infinity));
  assert.ok(!canPlantBush('2', 0));
});

test('legacy saved plants keep finite positions without applying any current or implicit property bounds', () => {
  const positions = [[-500,700],[250,-300],[0,0]];
  const storage = { getItem: () => JSON.stringify(positions) };
  assert.deepEqual(loadBushes(storage), positions.map(([x,z],seed) => ({ x,z,seed,scale: 1 })));
  assert.throws(() => loadBushes({ getItem: () => '[{"x":null,"z":0,"seed":1,"scale":1}]' }), /Invalid saved bush/);
});

test('custom bushes round-trip through browser storage at their chosen coordinates', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.deepEqual(loadBushes(storage), []);
  const [x, z] = [3, 5];
  const entry = { x, z, seed: 42, scale: 2.4 };
  saveBushes(storage, [[x, z]]);
  assert.deepEqual(loadBushes(storage), [{ x, z, seed: 0, scale: 1 }]);
  saveBushes(storage, [entry]);
  assert.deepEqual(loadBushes(storage), [entry]);
  const bush = makeBush(loadBushes(storage)[0], 1.25);
  assert.deepEqual(bush.position.toArray(), [x, 1.25, z]);
  assert.deepEqual(bush.scale.toArray(), [2.4, 2.4, 2.4]);
  assert.ok(bush.children.length > 0);
  const profile = object => object.children.map(leaf =>
    [...leaf.position, ...leaf.scale, leaf.rotation.y, leaf.material.color.getHex()]);
  assert.deepEqual(profile(bush), profile(makeBush(entry, 1.25)));
  assert.notDeepEqual(profile(bush), profile(makeBush({ ...entry, seed: 123 }, 1.25)));
  saveBushes(storage, []);
  assert.deepEqual(loadBushes(storage), []);
});

test('drag distance increases bush size with a small click dead zone and a maximum', () => {
  assert.equal(bushScaleForDrag(0, .05), 1);
  assert.equal(bushScaleForDrag(4, .05), 1);
  assert.equal(bushScaleForDrag(24, .05), 2);
  assert.equal(bushScaleForDrag(44, .05), 3);
  assert.equal(bushScaleForDrag(200, .05), 4);
});

test('plant types persist alongside legacy shrubs and produce distinct batched models', () => {
  const [x, z] = [3, 5];
  const entries = plantTypes.filter(({ id }) => id !== 'bush' && id !== 'flowering-bush')
    .map(({ id: species }) => ({ x, z, seed: 42, scale: 1, species }));
  let saved;
  const storage = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
  saveBushes(storage, [[x, z], ...entries]);
  assert.deepEqual(loadBushes(storage), [{ x, z, seed: 0, scale: 1 }, ...entries]);

  const profile = model => model.children.map(mesh => [...mesh.instanceMatrix.array, ...mesh.instanceColor.array]);
  const models = entries.map(entry => makePlant(entry, .25));
  assert.equal(new Set(models.map(model => model.name)).size, entries.length);
  for (const [i, model] of models.entries()) {
    assert.ok(model.children.length <= 3 && model.children.every(mesh => mesh.isInstancedMesh && mesh.count > 0));
    const height = new Box3().setFromObject(model).getSize(new Vector3()).y;
    const isTallTree = ['gum', 'sheoak', 'classic-tree'].includes(entries[i].species);
    assert.ok(height > (isTallTree ? 4.5 : .6), `${model.name} should have a visible model`);
    assert.deepEqual(profile(model), profile(makePlant(entries[i], .25)));
    assert.notDeepEqual(profile(model), profile(makePlant({ ...entries[i], seed: 31 }, .25)));
  }
});

test('gum seeds vary the tree structure while remaining reproducible', () => {
  const entry = { x: 0, z: 0, scale: 1, species: 'gum', styled: true };
  const trees = [41, 42, 43, 44].map(seed => makePlant({ ...entry, seed }, 0));
  const sizes = trees.map(tree => new Box3().setFromObject(tree, true).getSize(new Vector3()));
  assert.ok(new Set(sizes.map(size => size.y.toFixed(2))).size >= 3);
  assert.ok(new Set(sizes.map(size => size.x.toFixed(2))).size >= 3);
  assert.deepEqual(trees[0].children[0].instanceMatrix.array,
    makePlant({ ...entry, seed: 41 }, 0).children[0].instanceMatrix.array);
});

test('both sheoak variants use gum-like low-poly foliage in different colours', () => {
  for (const styled of [false, true]) {
    const tree = makePlant({ x: 0, z: 0, seed: 42, scale: 1, species: 'sheoak', styled }, 0);
    const gum = makePlant({ x: 0, z: 0, seed: 42, scale: 1, species: 'gum', styled }, 0);
    assert.equal(tree.children.length, 2);
    const [wood, foliage] = tree.children;
    assert.ok(wood.count > 20);
    assert.ok(foliage.count > 200);
    assert.equal(foliage.geometry, gum.children[1].geometry);
    assert.notDeepEqual(foliage.instanceColor.array.slice(0, 3), gum.children[1].instanceColor.array.slice(0, 3));
  }
});

test('a saved flowering mixed shrub keeps the original foliage and adds blossoms', () => {
  const [x, z] = [3, 5];
  const entry = { x, z, seed: 42, scale: 1, species: 'flowering-bush' };
  let saved;
  const storage = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
  saveBushes(storage, [entry]);
  assert.deepEqual(loadBushes(storage), [entry]);
  const plain = makeBush({ ...entry, species: 'bush' }, 0);
  const flowering = makePlant(loadBushes(storage)[0], 0);
  const foliage = flowering.children.filter(mesh => mesh.name !== 'Blossom');
  assert.deepEqual(foliage.map(mesh => mesh.position), plain.children.map(mesh => mesh.position));
  assert.ok(flowering.children.length > foliage.length);
});

test('shrub foliage follows sloping ground when created and resized', () => {
  const ground = (x, z) => .4 + .25 * x - .15 * z;
  for (const species of ['bush', 'flowering-bush']) {
    const entry = { x: 2, z: 3, seed: 42, scale: 1, species };
    const bush = makePlant(entry, ground(entry.x, entry.z) + .022, ground);
    const foliage = bush.children.filter(child => child.name !== 'Blossom');
    const flowers = bush.children.filter(child => child.name === 'Blossom');
    const offsets = flowers.map(flower => flower.position.y - foliage[flower.userData.lobeIndex].position.y);
    for (const scale of [1, 3]) {
      bush.scale.setScalar(scale);
      groundBush(bush, ground);
      for (const leaf of foliage) {
        const x = entry.x + leaf.position.x * scale, z = entry.z + leaf.position.z * scale;
        const bottom = bush.position.y + (leaf.position.y - leaf.scale.y) * scale;
        assert.ok(Math.abs(bottom - (ground(x, z) - .04 * scale)) < 1e-10);
      }
      flowers.forEach((flower, i) => {
        assert.ok(Math.abs(flower.position.y - foliage[flower.userData.lobeIndex].position.y - offsets[i]) < 1e-10);
      });
    }
  }
});

test('monstera has an actual leaf opening where philodendron and elephant ear remain solid', () => {
  const [x, z] = [3, 5];
  const ray = new Raycaster(new Vector3(-.13, .39, 2), new Vector3(0, 0, -1));
  const surface = new MeshBasicMaterial({ side: DoubleSide });
  for (const species of ['elephant-ear', 'philodendron', 'monstera']) {
    const plant = makePlant({ x, z, seed: 42, scale: 1, species }, 0);
    const leaf = new Mesh(plant.children[1].geometry, surface);
    assert.equal(ray.intersectObject(leaf).length > 0, species !== 'monstera');
  }
  surface.dispose();
});
