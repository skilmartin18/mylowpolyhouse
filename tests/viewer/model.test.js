import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, DoubleSide, Raycaster, Vector3 } from 'three';
import { createProperty, wallPieces } from '../../viewer/src/scene/model.js';
import {
  addLightToLayout, addModelToLayout, addOpeningToWall, addOutbuildingToLayout,
  addSlabToLayout, addSurfaceToLayout, addWallToLayout, autoGenerateRoofFromWalls,
  createDefaultLayout, createScratchLayout, validateLayout,
} from '../../viewer/src/editor/editor-state.js';
import { createTerrainOps, datumAhd, drapedGeometry, groundAt, groundEdge, levelBase } from '../../viewer/src/scene/terrain.js';
import { createFlatLotConfig } from '../../viewer/src/scene/terrain-custom.js';

function applied(result) {
  assert.equal(result.error, undefined);
  return result.layout;
}

function fixture() {
  let layout = createScratchLayout(createFlatLotConfig({ width: 32, depth: 32, slopePercent: 2 }));
  for (const [a, b] of [
    [[-3,-2],[3,-2]], [[3,-2],[3,2]], [[3,2],[-3,2]], [[-3,2],[-3,-2]],
  ]) layout = applied(addWallToLayout(layout, { a, b, exterior: true, baseY: 0.3, height: 2.7 }));
  layout = applied(addOpeningToWall(layout, layout.walls[0].id, {
    id: 'window', start: 0.2, end: 0.45, sill: 0.8, head: 2.1, kind: 'window',
  }));
  layout = applied(addOpeningToWall(layout, layout.walls[2].id, {
    id: 'door', start: 0.4, end: 0.6, sill: 0, head: 2.1, kind: 'door',
  }));
  layout = applied(addWallToLayout(layout, { a: [0,-2], b: [0,2], baseY: 0.3 }));
  layout = applied(addOpeningToWall(layout, layout.walls[4].id, {
    id: 'inside-door', start: 0.3, end: 0.55, sill: 0, head: 2.1, kind: 'door',
  }));
  layout = applied(autoGenerateRoofFromWalls(layout, { style: 'gable', ridgeAxis: 'x' }));
  layout = applied(addSlabToLayout(layout, {
    points: [[-3,-2],[3,-2],[3,2],[-3,2]], finish: 'floor', elevation: 0.3, thickness: 0.2,
  }));
  layout = applied(addLightToLayout(layout, {
    name: 'Room', at: [-1,0], parentKind: 'house', y: 2.8, mode: 'auto',
  }));
  layout.lights[0].isRoomLight = true;
  layout = applied(addLightToLayout(layout, { name: 'Patio', at: [3,3], kind: 'floodlight', y: 2.5, mode: 'auto' }));
  layout = applied(addSurfaceToLayout(layout, {
    kind: 'paver', name: 'Path', points: [[-4,2],[4,2],[4,4],[-4,4]],
  }));
  return layout;
}

test('opening subtraction conserves wall area at arbitrary wall heights', () => {
  for (const height of [2.4, 2.7, 3.3]) {
    const wall = { openings: [
      { start: 0.1, end: 0.3, sill: 0.7, head: 2 },
      { start: 0.5, end: 0.65, sill: 0, head: 2.1 },
    ] };
    const openArea = wall.openings.reduce((sum, op) => sum + (op.end-op.start)*(op.head-op.sill), 0);
    const solidArea = wallPieces(wall, height).reduce((sum, [a,b,bottom,top]) => {
      assert.ok(b > a && top > bottom);
      return sum + (b-a)*(top-bottom);
    }, 0);
    assert.ok(Math.abs(solidArea + openArea - height) < 1e-10);
  }
  assert.deepEqual(wallPieces({}), [[0,1,0,2.7]]);
});

test('joined wall solids do not overlap and explicit doorways remain unobstructed', () => {
  const property = createProperty(fixture());
  const solids = property.house.children.filter(obj => obj.name === 'Wall solid')
    .map(obj => new Box3().setFromObject(obj));
  assert.ok(solids.length > 5);
  for (const [i, solid] of solids.entries()) {
    for (const other of solids.slice(i+1)) {
      const overlap = solid.clone().intersect(other).getSize(new Vector3());
      assert.ok(Math.min(...overlap) < 1e-7);
    }
  }
  assert.ok(!solids.some(box => box.containsPoint(new Vector3(0,1.3,-0.3))));
  assert.ok(solids.some(box => box.containsPoint(new Vector3(0,2.7,-0.3))));
});

test('windows are transparent non-shadow-casters while walls and editable roofs cast shadows', () => {
  const property = createProperty(fixture());
  const glazing = [];
  property.root.traverse(object => {
    if (object.isMesh && object.material.transparent) glazing.push(object);
  });
  assert.ok(glazing.length);
  for (const pane of glazing) assert.equal(pane.castShadow, false);
  assert.ok(property.wallObjects.some(obj => obj.castShadow));
  assert.ok(property.customRoofObjects.every(obj => obj.castShadow));
  const ray = new Raycaster(new Vector3(-1,1.5,-4), new Vector3(0,0,1));
  const hits = ray.intersectObjects(property.wallObjects);
  assert.ok(hits.some(({ object }) => object.material.transparent));
  assert.ok(!hits.some(({ object, distance }) => !object.material.transparent && distance < 3));
});

test('warm room lights remain individually addressable and validate level ranges', () => {
  const property = createProperty(fixture());
  const room = property.roomLights.get('Room');
  assert.ok(room);
  assert.equal(room.group.parent, property.house);
  assert.ok(room.light.color.r > room.light.color.g && room.light.color.g > room.light.color.b);
  assert.equal(room.light.intensity, 0);
  assert.equal(room.light.castShadow, true);
  room.setLevel(1);
  assert.equal(room.light.intensity, 14);
  assert.equal(room.bulb.material.emissiveIntensity, 2);
  property.setRoomLights(0.5);
  assert.equal(room.light.intensity, 7);
  property.setRoofsVisible(false);
  assert.equal(room.light.visible, true);
  property.setRoomLights(0);
  assert.equal(room.light.visible, false);
  for (const value of [NaN, -1, 2]) {
    assert.throws(() => room.setLevel(value), RangeError);
    assert.throws(() => property.setRoomLights(value), RangeError);
    assert.throws(() => property.setLights(value), RangeError);
  }
});

test('spotlight targets, entity levels and manual light modes are preserved across rebuilds', () => {
  const layout = fixture();
  layout.lights[0].mode = 'on';
  layout.lights[0].brightness = 0.25;
  layout.lights[1].haEntityId = 'light.synthetic_patio';
  const property = createProperty(layout);
  const room = () => property.roomLights.get('Room');
  const patio = () => property.additionalLights.get('Patio');
  assert.equal(room().light.intensity, 3.5);
  assert.equal(patio().light.isSpotLight, true);
  assert.equal(patio().light.target.position.y, -4);
  assert.equal(patio().light.penumbra, 1);
  property.setEntityStates({ 'light.synthetic_patio': { state: 'on', attributes: { brightness: 255 } } });
  assert.equal(patio().light.intensity, 120);
  property.setLights(0.5);
  assert.equal(room().light.intensity, 3.5);
  assert.equal(patio().light.intensity, 60);
  property.rebuildLights(layout.lights);
  assert.equal(room().light.intensity, 3.5);
  assert.equal(patio().light.intensity, 60);
  layout.lights[1].mode = 'off';
  property.rebuildLights(layout.lights);
  property.setLights(1);
  assert.equal(patio().light.visible, false);
});

test('one roof toggle affects custom and outbuilding roofs, never walls or lights', () => {
  const layout = applied(addOutbuildingToLayout(fixture(), { name: 'Test shed', center: [8,8] }));
  const property = createProperty(layout);
  property.setRoofsVisible(false);
  assert.ok(property.roofObjects.every(group => !group.visible));
  assert.ok(property.wallObjects.every(obj => obj.visible));
  assert.ok(property.lightObjects.every(obj => obj.visible));
  property.rebuildCustomRoofs(layout.roofs);
  property.rebuildOutbuildings(layout.outbuildings);
  assert.ok(property.roofObjects.every(group => !group.visible));
  property.setRoofsVisible(true);
  assert.equal(property.garden.getObjectByName('Test shed roof').visible, true);
  assert.ok(property.customRoofObjects.every(obj => obj.parent.visible));
});

test('outbuilding front orientations and ridge axes are driven by supplied layout', () => {
  for (const front of ['left', 'right', 'street', 'rear']) {
    let layout = createScratchLayout();
    layout = applied(addOutbuildingToLayout(layout, { name: 'Detached', center: [3,4], width: 4, depth: 3 }));
    Object.assign(layout.outbuildings[0], {
      front, ridgeAxis: 'x',
      openings: [{ name: 'Sliding door', kind: 'slider', height: 2, start: 0.25, end: 0.75 }],
    });
    const property = createProperty(validateLayout(layout));
    const building = property.garden.getObjectByName('Detached');
    assert.ok(building.getObjectByName('Sliding glass panel'));
    const ridge = building.getObjectByName('Roof ridge');
    const bounds = new Box3().setFromObject(ridge).getSize(new Vector3());
    assert.ok(bounds.x > bounds.z);
    assert.ok(property.outbuildingObjects.every(obj => obj.userData.outbuildingId === layout.outbuildings[0].id));
  }
});

test('pitched roof tiles have UVs and finite geometry for both ridge axes', () => {
  const layout = fixture();
  for (const ridgeAxis of ['x','z']) {
    layout.roofs[0].ridgeAxis = ridgeAxis;
    layout.roofs[0].material = 'houseTile';
    const property = createProperty(layout);
    const tiled = property.customRoofObjects.filter(obj => obj.name === 'Tiled house roof');
    assert.equal(tiled.length, 2);
    for (const obj of tiled) {
      assert.equal(obj.material.side, DoubleSide);
      assert.equal(obj.geometry.attributes.uv.count, obj.geometry.attributes.position.count);
      assert.ok([...obj.geometry.attributes.uv.array].every(Number.isFinite));
      assert.ok(obj.material.map && obj.material.bumpMap);
      const { uv } = obj.geometry.attributes;
      assert.ok(Math.abs(uv.getY(0)-uv.getY(1)) < 1e-5);
      assert.ok(Math.abs(uv.getX(0)-uv.getX(1)) > 1);
      assert.ok(Math.abs(uv.getY(0)-uv.getY(2)) > 1);
    }
    const { data, width } = tiled[0].material.map.image;
    const pixel = (x,y) => data[(y*width+x)*4];
    assert.ok(pixel(64,20) > pixel(0,20));
    assert.ok(pixel(64,0) < pixel(64,20));
    assert.ok(Math.abs(pixel(64,20)-pixel(64,84)) <= 8);
  }
});

test('surface textures and painted brick retain distinct reusable finishes', () => {
  const property = createProperty(fixture());
  const wall = property.wallObjects.find(obj => obj.userData.finish);
  assert.equal(wall.userData.finish, 'White painted brick');
  assert.ok(wall.material.map);
  assert.ok(property.surfaceObjects[0].material.map);
  assert.notEqual(wall.material.map, property.surfaceObjects[0].material.map);
  assert.equal(property.surfaceObjects[0].geometry.attributes.uv.count,
    property.surfaceObjects[0].geometry.attributes.position.count);
  assert.notEqual(property.slabObjects[0].material, property.surfaceObjects[0].material);
});

test('default terrain is flat and custom grids interpolate both triangular cell halves', () => {
  assert.equal(datumAhd, 0);
  for (const point of [[0,0],[-100,200],[7,-9]]) assert.equal(groundAt(...point), 0);
  const ops = createTerrainOps({ x: 0, z: 0, step: 2, columns: 2, rows: 2, heightsCm: [[0,100],[200,400]] });
  assert.equal(ops.groundAt(0.5,0.5), 0.75);
  assert.equal(ops.groundAt(1.5,1.5), 2.75);
  assert.equal(ops.groundAt(-1,-1), 0);
  assert.equal(ops.groundAt(5,5), 4);
});

test('draped terrain triangles, UVs and edges follow supplied grade exactly', () => {
  const config = createFlatLotConfig({ width: 20, depth: 20, slopePercent: 7 });
  const ops = createTerrainOps(config.grid);
  const sample = ops.gradeGround([{ polygons: [[[-2,-2],[2,-2],[2,2],[-2,2]]], elevation: 0.4, apron: 0.5, blend: 3 }]);
  const geometry = ops.drapedGeometry([[-5,-5],[5,-5],[5,5],[-5,5]], 0.03, [0.4,0.8], sample);
  const { position, uv, normal } = geometry.attributes;
  assert.ok(position.count > 6);
  assert.equal(uv.count, position.count);
  for (let i=0; i<position.count; i++) {
    assert.ok(Math.abs(position.getY(i) - sample(position.getX(i),position.getZ(i)) - 0.03) < 1e-6);
    assert.ok(normal.getY(i) > 0);
  }
  const edge = ops.groundEdge([-5,-5],[5,5],sample);
  assert.ok(edge.length > 2);
  for (const [x,y,z] of edge) assert.equal(y,sample(x,z));
  assert.ok(ops.levelBase([[[-1,-1],[1,-1],[1,1],[-1,1]]],sample) >= 0.425 - 1e-8);
  geometry.dispose();
});

test('generic terrain helpers retain flat defaults and terrain reset removes custom slopes', () => {
  assert.ok(groundEdge([-1,0],[1,0]).every(([,y]) => y === 0));
  assert.equal(levelBase([[[-1,-1],[1,-1],[1,1],[-1,1]]]), 0.025);
  const geometry = drapedGeometry([[-1,-1],[1,-1],[1,1],[-1,1]],0.02);
  assert.ok([...geometry.attributes.position.array].every(Number.isFinite));
  const property = createProperty(fixture());
  assert.notEqual(property.siteGround(0,-5),property.siteGround(0,5));
  property.rebuildTerrain(null);
  assert.equal(property.siteGround(0,-5),0);
  assert.equal(property.siteGround(0,5),0);
  assert.match(property.terrainLabel,/flat/i);
});

test('default scene is a layout-only demo and an explicitly empty layout stays empty', () => {
  const demo = createDefaultLayout();
  const property = createProperty();
  assert.equal(property.modelObjects.length,demo.models.length);
  assert.equal(property.slabObjects.length,demo.slabs.length);
  assert.equal(property.baseGardenLabels.length,0);
  assert.equal(property.furniture.children.length,0);
  assert.equal(property.roof.children.length,0);
  const empty = createScratchLayout();
  empty.scratch = false;
  const blank = createProperty(empty);
  assert.equal(blank.wallObjects.length,0);
  assert.equal(blank.surfaceObjects.length,0);
  assert.equal(blank.modelObjects.length,0);
  assert.equal(blank.customRoofObjects.length,0);
  blank.setScratchMode(false);
  assert.equal(blank.houseFloor.children.length,0);
  assert.equal(blank.roof.children.length,0);
});

test('catalog vehicles settle on supplied terrain and retain reusable detailed geometry', () => {
  const layout = applied(addModelToLayout(createScratchLayout(), { kind: 'delica', x: 3, z: 4, seed: 1 }));
  const property = createProperty(layout);
  const { object } = property.modelEntriesMap.get(layout.models[0].id);
  assert.deepEqual([object.position.x,object.position.z],[3,4]);
  const bounds = new Box3().setFromObject(object);
  assert.ok(bounds.max.y > 1.5);
  assert.ok(bounds.min.y >= -0.01);
  const wheels = [];
  object.traverse(obj => { if (/tyre|tire/i.test(obj.name)) wheels.push(obj); });
  assert.equal(wheels.length,4);
  for (const wheel of object.children.filter(child => child.name.endsWith('wheel'))) {
    const contact = wheel.localToWorld(new Vector3(0,-0.36,0));
    assert.ok(Math.abs(contact.y-property.siteGround(contact.x,contact.z)-0.015) < 0.005);
  }
  const roof = object.getObjectByName('High roof');
  const rack = object.getObjectByName('Roof rack');
  assert.equal(roof.material.color.getHex(),0xffffff);
  assert.equal(object.getObjectByName('Body belt').material.color.getHex(),0xffffff);
  assert.equal(rack.parent,object);
  assert.equal(rack.position.y,roof.position.y+roof.scale.y/2);
  assert.ok(rack.getObjectByName('Rack mount'));
  assert.ok(rack.getObjectByName('Rack crossbar'));
});
