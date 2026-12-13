import * as T from 'three';
import { createTerrainOps } from './terrain.js';
import { createFlatLotConfig } from './terrain-custom.js';
import { createDefaultLayout, surfaceTextureMeta } from '../editor/editor-state.js';
import { migrateLegacySolarModels } from '../models/solar-models.js';
import { buildCatalogModel, disposeCatalogModel, getModelMeta, positionCatalogModel } from '../models/model-catalog.js';
import { setNativePlantSeason } from '../models/native-plants.js';
import { setBushSeason } from '../models/bushes.js';
import { entityGlowColor, isEntityActive, lightLevelFromEntity } from '../ha/ha-bindings.js';
import { restoreStaticGeometry, disposeStaticGeometry } from './portable-geometry.js';
import { migrateHouseElevation } from '../../../shared/static-geometry.js';

const colors = {
  walls: 0xffffff, partitions: 0xf8f2e5, floor: 0xd5be96, foundation: 0x9b6b52,
  gutter: 0x393e3d, frame: 0x444c47, glazing: 0x7fa7ab, roof: 0x566367,
  dark: 0x50605f, door: 0x34433f,
  trim: 0xe7e6d9, solar: 0x283c55,
  road: 0x777e7b, verge: 0xa5ad7a, paving: 0xb5a798, driveway: 0xbab9af,
  planting: 0x786052, lawn: 0x81965e, base: 0xb8ab92, wood: 0x8c644b,
  metal: 0x59645f, light: 0xe5e2d4, fence: 0x737768,
};

const mats = Object.fromEntries(Object.entries(colors).map(([name, color]) => [name,
  new T.MeshStandardMaterial({ color, roughness: name === 'glazing' ? .26 : .88,
    transparent: name === 'glazing', opacity: name === 'glazing' ? .68 : 1,
    depthWrite: name !== 'glazing', side: name === 'roof' ? T.DoubleSide : T.FrontSide }),
]));

const SEASON_GROUND_COLORS = {
  summer: { lawn: 0x8e9b54, verge: 0xb3b172, planting: 0x7a6250 },
  autumn: { lawn: 0x8e8d4d, verge: 0xa89b66, planting: 0x6e5441 },
  winter: { lawn: 0x6e8c5b, verge: 0x8e9f79, planting: 0x5d4c41 },
  spring: { lawn: 0x7ea654, verge: 0x9fb973, planting: 0x765e4e },
};

export function applySeasonMaterials(season) {
  const palette = SEASON_GROUND_COLORS[season];
  if (palette) {
    mats.lawn.color.setHex(palette.lawn);
    mats.verge.color.setHex(palette.verge);
    mats.planting.color.setHex(palette.planting);
  }
  setNativePlantSeason(season);
  setBushSeason(season);
}

function courseTexture({ face, joint, bed, seam, variation = 5, stagger = true }) {
  const width = 128, height = 128, course = height / 2;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = y >= course ? 1 : 0;
    for (let x = 0; x < width; x++) {
      const u = (x + (stagger ? row * width / 2 : 0)) % width;
      const isJoint = y % course < bed || u < seam;
      const grain = (x * 73 + y * 151 + x * y * 19) % 17 / 16;
      const shade = isJoint ? joint : face - row * variation / 2 - grain * variation;
      data.set([shade, shade, shade, 255], (y * width + x) * 4);
    }
  }
  const texture = new T.DataTexture(data, width, height);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

mats.walls.map = courseTexture({ face: 251, joint: 211, bed: 6, seam: 5 });
mats.houseTile = mats.roof.clone();
{
  const width = 128, height = 128, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const course = y % 64;
    for (let x = 0; x < width; x++) {
      const profile = Math.sin(Math.PI * x / width);
      const grain = (x * 17 + y * 31 + x * y * 7) % 9;
      const shade = course < 3 ? 112 : course < 7 ? 236 : 164 + profile * 64 - grain;
      data.set([shade, shade, shade, 255], (y * width + x) * 4);
    }
  }
  const texture = new T.DataTexture(data, width, height);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  mats.houseTile.map = texture;
  mats.houseTile.bumpMap = texture;
  mats.houseTile.bumpScale = .025;
}
mats.paver = mats.paving.clone();
mats.paver.map = courseTexture({ face: 255, joint: 172, bed: 2, seam: 3, stagger: false });
mats.deckSkirt = mats.wood.clone();
mats.wood.map = courseTexture({ face: 255, joint: 136, bed: 3, seam: 1, variation: 13 });
mats.shedDeck = mats.wood.clone();
mats.shedDeck.map = courseTexture({ face: 255, joint: 136, bed: 3, seam: 0, variation: 13 });
mats.shedDeck.map.rotation = Math.PI / 2;

const cube = new T.BoxGeometry();
const gableMaterial = new T.MeshStandardMaterial({ color: colors.light, side: T.DoubleSide });
const terrainBaseMaterial = new T.MeshStandardMaterial({ color: colors.base, side: T.DoubleSide });
const floorY = .16;
const wallHeight = 2.7;
const housePad = 0;
const shedSlab = .06;

function mesh(group, geometry, material, x = 0, y = 0, z = 0) {
  const object = new T.Mesh(geometry, typeof material === 'string' ? mats[material] : material);
  object.position.set(x, y, z);
  object.castShadow = material !== 'glazing' && material !== mats.glazing;
  object.receiveShadow = true;
  group.add(object);
  return object;
}

function box(group, material, x, y, z, width, height, depth) {
  const object = mesh(group, cube, material, x, y, z);
  object.scale.set(width, height, depth);
  return object;
}

function wallSection(group, material, [ax, az], [bx, bz], base, top, depth) {
  const object = box(group, material, (ax + bx) / 2, (base + top) / 2, (az + bz) / 2,
    Math.hypot(bx - ax, bz - az), top - base, depth);
  object.rotation.y = -Math.atan2(bz - az, bx - ax);
  return object;
}

function brickWall(object) {
  const geometry = object.geometry.clone();
  const { position, normal, uv } = geometry.attributes;
  object.updateMatrix();
  const point = new T.Vector3(), tangent = new T.Vector3();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(object.matrix);
    if (normal.getY(i) !== 0) {
      uv.setXY(i, point.x / .24, point.z / .16);
    } else {
      tangent.set(Math.abs(normal.getZ(i)), 0, Math.abs(normal.getX(i))).applyQuaternion(object.quaternion);
      uv.setXY(i, point.dot(tangent) / .24, point.y / .16);
    }
  }
  object.geometry = geometry;
  object.userData.finish = 'White painted brick';
}

export function wallPieces({ openings = [] }, height = wallHeight) {
  const pieces = [];
  let cursor = 0;
  for (const { start, end, sill, head } of openings) {
    if (start > cursor) pieces.push([cursor, start, 0, height]);
    if (sill > 0) pieces.push([start, end, 0, sill]);
    if (head < height) pieces.push([start, end, head, height]);
    cursor = end;
  }
  if (cursor < 1) pieces.push([cursor, 1, 0, height]);
  return pieces;
}

function subtractSolid(solid, other) {
  const overlap = solid.clone().intersect(other);
  if (overlap.getSize(new T.Vector3()).toArray().some(length => length < 1e-8)) return [solid];

  // Peel off the non-overlapping sides, leaving only the shared volume.
  const remaining = solid.clone();
  const result = [];
  for (const axis of ['x', 'y', 'z']) {
    if (overlap.min[axis] - remaining.min[axis] > 1e-8) {
      const piece = remaining.clone();
      piece.max[axis] = remaining.min[axis] = overlap.min[axis];
      result.push(piece);
    }
    if (remaining.max[axis] - overlap.max[axis] > 1e-8) {
      const piece = remaining.clone();
      piece.min[axis] = remaining.max[axis] = overlap.max[axis];
      result.push(piece);
    }
  }
  return result;
}

function buildWall(group, wall, solids, created = null, customLocalFloorY = null, houseElevation = housePad) {
  const { a, b, exterior, openings = [] } = wall;
  const depth = exterior ? .24 : .13;
  const material = exterior ? 'walls' : 'partitions';
  const wallId = wall.id ?? null;
  const localFloorY = Number.isFinite(customLocalFloorY)
    ? customLocalFloorY
    : (Number.isFinite(wall.baseY) ? wall.baseY - houseElevation : floorY);
  const wallH = Number.isFinite(wall.height) ? wall.height : wallHeight;
  const isHouseWall = !Number.isFinite(wall.baseY) && !Number.isFinite(customLocalFloorY);
  const track = obj => {
    if (wallId) {
      obj.userData.wallId = wallId;
      obj.userData.editorType = 'wall';
    }
    if (created) created.push(obj);
    return obj;
  };
  const at = t => [T.MathUtils.lerp(a[0], b[0], t), T.MathUtils.lerp(a[1], b[1], t)];
  for (const [start, end, bottom, top] of wallPieces(wall, wallH)) {
    const [x0, z0] = at(start), [x1, z1] = at(end);
    const base = localFloorY + bottom - (exterior && isHouseWall && bottom === 0 ? .008 : 0);
    if (Math.abs(x0 - x1) > 1e-6 && Math.abs(z0 - z1) > 1e-6) {
      const section = track(wallSection(group, material, [x0, z0], [x1, z1], base, top + localFloorY, depth));
      if (exterior) brickWall(section);
      continue;
    }
    const dx = Math.abs(x0 - x1) <= 1e-6 ? depth / 2 : 0;
    const dz = Math.abs(z0 - z1) <= 1e-6 ? depth / 2 : 0;
    const solid = new T.Box3(
      new T.Vector3(Math.min(x0, x1) - dx, base, Math.min(z0, z1) - dz),
      new T.Vector3(Math.max(x0, x1) + dx, top + localFloorY, Math.max(z0, z1) + dz),
    );
    const pieces = solids.reduce((items, other) => items.flatMap(item => subtractSolid(item, other)), [solid]);
    for (const piece of pieces) {
      const center = piece.getCenter(new T.Vector3());
      const size = piece.getSize(new T.Vector3());
      const section = track(box(group, material, ...center, ...size));
      if (wall.isBackRoomPartition) {
        section.name = bottom > 0 ? 'Back room door header' : 'Back room partition';
      } else {
        section.name = 'Wall solid';
      }
      if (exterior) brickWall(section);
    }
    solids.push(...pieces);
  }
  if (exterior && isHouseWall) {
    const plinth = track(wallSection(group, 'walls', a, b, .025, floorY - .008, depth));
    brickWall(plinth);
  }
  for (const opening of openings) {
    const { id: openingId, start, end, sill, head, kind } = opening;
    if (kind === 'door' && !exterior) continue;
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const jamb = Math.min(.035 / span, (end - start) / 4);
    const glazed = kind !== 'door';
    const clearBottom = sill + (glazed ? .04 : 0), clearTop = head - .04;
    const tagOpening = obj => {
      track(obj);
      if (openingId) {
        obj.userData.openingId = openingId;
        obj.userData.editorType = 'opening';
      }
      return obj;
    };
    const frame = (s, e, low, high, width = depth - .025) =>
      tagOpening(wallSection(group, 'frame', at(s), at(e), low + localFloorY, high + localFloorY, width));
    frame(start, start + jamb, clearBottom, clearTop);
    frame(end - jamb, end, clearBottom, clearTop);
    frame(start, end, clearTop, head);
    if (glazed) {
      frame(start, end, sill, sill + .04);
      const mid = (start + end) / 2;
      const pane = (s, e) =>
        tagOpening(wallSection(group, 'glazing', at(s), at(e), clearBottom + localFloorY, clearTop + localFloorY, .025));
      if ((end - start) * span > .95) {
        frame(mid - jamb / 2, mid + jamb / 2, clearBottom, clearTop, .045);
        pane(start + jamb, mid - jamb / 2);
        pane(mid + jamb / 2, end - jamb);
      } else {
        pane(start + jamb, end - jamb);
      }
    }
  }
}

function horizontal(group, points, y, material, depth = 0, tile) {
  const shape = new T.Shape(points.map(([x, z]) => new T.Vector2(x, -z)));
  const geometry = depth ? new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false }) : new T.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  if (tile) {
    const { position, normal, uv } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const u = Math.abs(normal.getX(i)) > .5 ? position.getZ(i) : position.getX(i);
      const v = Math.abs(normal.getY(i)) > .5 ? position.getZ(i) : position.getY(i);
      uv.setXY(i, u / tile[0], v / tile[1]);
    }
  }
  return mesh(group, geometry, material, 0, y, 0);
}

function face(group, vertices, material = 'roof') {
  const positions = [];
  for (let i = 1; i < vertices.length - 1; i++) positions.push(...vertices[0], ...vertices[i], ...vertices[i + 1]);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return mesh(group, geometry, material);
}

function beam(group, a, b, width, material) {
  const start = new T.Vector3(...a);
  const end = new T.Vector3(...b);
  const direction = end.clone().sub(start);
  const center = start.addScaledVector(direction, .5);
  const object = box(group, material, ...center, width, direction.length(), width);
  object.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction.normalize());
  return object;
}

function terrainSkirt(group, points, base, top, material, ops, sample = ops.groundAt) {
  const positions = [];
  for (const [i, a] of points.entries()) {
    const edge = ops.groundEdge(a, points[(i + 1) % points.length], sample);
    for (let j = 1; j < edge.length; j++) {
      const [x0, y0, z0] = edge[j - 1], [x1, y1, z1] = edge[j];
      const p = [x0, base(y0), z0], q = [x1, base(y1), z1];
      const r = [x1, top(y1), z1], s = [x0, top(y0), z0];
      positions.push(...p, ...s, ...r, ...p, ...r, ...q);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return mesh(group, geometry, material);
}

function roofBlock(group, [x0, z0], [x1, z1], y, rise, run, ridgeAxis, tiled = false) {
  const roofMaterial = typeof tiled === 'string' ? tiled : tiled ? 'houseTile' : 'roof';
  const a = [x0, y, z0], b = [x0, y, z1], c = [x1, y, z1], d = [x1, y, z0];
  const alongX = ridgeAxis ? ridgeAxis === 'x' : x1 - x0 >= z1 - z0;
  const [e, f] = alongX
    ? [[x0 + run, y + rise, (z0 + z1) / 2], [x1 - run, y + rise, (z0 + z1) / 2]]
    : [[(x0 + x1) / 2, y + rise, z0 + run], [(x0 + x1) / 2, y + rise, z1 - run]];
  const gable = run === 0;
  const facets = alongX ? [[a, b, e], [b, c, f, e], [c, d, f], [d, a, e, f]]
    : [[a, b, f, e], [b, c, f], [c, d, e, f], [d, a, e]];
  facets.forEach((vertices, i) => {
    const end = alongX ? i % 2 === 0 : i % 2 === 1;
    const isTile = roofMaterial === 'houseTile' && !(gable && end);
    const surface = face(group, vertices, gable && end ? gableMaterial : roofMaterial);
    if (isTile) {
      surface.name = 'Tiled house roof';
      const eave = new T.Vector3(...vertices[1]).sub(new T.Vector3(...vertices[0])).normalize();
      const normal = new T.Vector3().fromBufferAttribute(surface.geometry.attributes.normal, 0);
      const slope = new T.Vector3(0, 1, 0).addScaledVector(normal, -normal.y).normalize();
      const position = surface.geometry.attributes.position, uvs = [];
      for (let j = 0; j < position.count; j++) {
        const point = new T.Vector3().fromBufferAttribute(position, j);
        uvs.push(point.dot(eave) / .33, point.dot(slope) / .54);
      }
      surface.geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    }
  });
  for (const [p, q] of [[a, b], [b, c], [c, d], [d, a]]) beam(group, p, q, .07, 'gutter');
  beam(group, e, f, .07, 'gutter').name = 'Roof ridge';
}

function buildShedDeck(building, points, ops, sample) {
  const deck = new T.Group();
  deck.name = 'Outbuilding deck';
  building.add(deck);
  const [shedLeft, , outerRight, outerLeft] = points;
  const top = shedSlab - .02;
  const underside = top - .095;
  const length = outerLeft[1] - shedLeft[1];
  horizontal(deck, points, underside, 'shedDeck', .095, [.29, length]).name = 'Deck boards';
  terrainSkirt(deck, points, y => Math.min(underside, y - building.position.y - .012), () => underside, 'deckSkirt', ops, sample);

  const railZ = outerLeft[1] - .07;
  const [left, right] = [outerLeft[0] + .10, outerRight[0] - .10];
  for (const x of [left, right]) {
    box(deck, 'deckSkirt', x, top + .40, railZ, .10, .80, .10);
  }
  beam(deck, [left, top + .80, railZ], [right, top + .80, railZ], .075, 'deckSkirt');
  for (let i = 1; i <= 4; i++) {
    beam(deck, [left, top + i * .15, railZ], [right, top + i * .15, railZ], .011, 'frame');
  }
}

function addRoof(parent, roofs) {
  const roof = new T.Group();
  roof.name = `${parent.name} roof`;
  parent.add(roof);
  roofs.push(roof);
  return roof;
}

function buildOutbuildingDoor(building, { name, kind, height }, from, to, base, inward = [0, -1]) {
  const top = base + height;
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const span = Math.hypot(dx, dz);
  if (span < 1e-4) return;
  const tx = dx / span, tz = dz / span;
  const [nx, nz] = inward;
  const pt = (t, offset = 0) => [
    from[0] + dx * t + nx * offset,
    from[1] + dz * t + nz * offset,
  ];
  const angle = -Math.atan2(dz, dx);

  if (kind === 'solid') {
    const jamb = Math.min(.035 / span, .12);
    const frame = (s, e, low, high) => wallSection(building, 'frame', pt(s), pt(e), low, high, .14);
    frame(0, jamb, base, top);
    frame(1 - jamb, 1, base, top);
    frame(0, 1, top - .035, top);
    wallSection(building, 'door', pt(jamb), pt(1 - jamb), base, top - .035, .055).name = name;
    return;
  }
  const door = new T.Group();
  door.name = name;
  building.add(door);
  if (kind === 'roller') {
    const mid = pt(0.5, .15);
    const roll = mesh(door, new T.CylinderGeometry(.13, .13, span, 16), 'door', mid[0], top + .02, mid[1]);
    roll.rotation.set(0, angle, Math.PI / 2);
    const trackInset = Math.min(.018 / span, .08);
    for (const t of [trackInset, 1 - trackInset]) {
      const p = pt(t, .015);
      const track = box(door, 'frame', p[0], base + height / 2, p[1], .036, height, .06);
      track.rotation.y = angle;
    }
    return;
  }
  const frame = (a, b, low, high) => wallSection(door, 'trim', a, b, low, high, .078);
  const jamb = Math.min(.045 / span, .12);
  frame(from, to, base, base + .04);
  frame(from, to, top - .045, top);
  for (const [a, b] of [[0, jamb], [.5 - jamb / 2, .5 + jamb / 2], [1 - jamb, 1]]) {
    frame(pt(a), pt(b), base + .04, top - .045);
  }
  for (const [a, b, inset] of [[jamb, .5 - jamb / 2, .012], [.5 + jamb / 2, 1 - jamb, -.012]]) {
    wallSection(door, 'glazing', pt(a, inset), pt(b, inset), base + .04, top - .045, .023).name = 'Sliding glass panel';
  }
}

function buildOutbuilding(group, feature, roofs, ops, sample) {
  const { id, name, height, rise, finish = 'metal', front = 'street', ridgeAxis, deck, openings, backRoom, boundsWorld } = feature;
  const [x0, z0, x1, z1] = boundsWorld;
  const footprint = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const [a, b, c, d] = footprint;
  const base = shedSlab;
  const top = base + height;
  const wallDepth = .13;
  const halfWall = wallDepth / 2;
  // Extend X-aligned walls (rear & street) by halfWall and inset Z-aligned walls (left & right)
  // so all 4 corners meet flush with zero notches and zero overlapping solids.
  const sides = {
    rear: { from: [a[0] - halfWall, a[1]], to: [b[0] + halfWall, b[1]], baseFrom: a, baseTo: b, inward: [0, 1] },
    right: { from: [b[0], b[1] + halfWall], to: [c[0], c[1] - halfWall], baseFrom: b, baseTo: c, inward: [-1, 0] },
    street: { from: [d[0] - halfWall, d[1]], to: [c[0] + halfWall, c[1]], baseFrom: d, baseTo: c, inward: [0, -1] },
    left: { from: [a[0], a[1] + halfWall], to: [d[0], d[1] - halfWall], baseFrom: a, baseTo: d, inward: [1, 0] },
  };
  const frontSide = sides[front] ?? sides.street;
  const { from, to, baseFrom, baseTo, inward } = frontSide;
  const span = Math.hypot(baseTo[0] - baseFrom[0], baseTo[1] - baseFrom[1]);
  const halfDoor = Math.min(.18, 1.2 / span);
  const at = t => baseFrom.map((value, i) => T.MathUtils.lerp(value, baseTo[i], t));
  const rawDoors = openings?.map(door => ({
    ...door,
    a: at(door.start ?? 0),
    b: at(door.end ?? 1),
  })) ?? [{ name: 'Shed door', kind: 'solid', height: Math.min(1.98, height - .1), a: at(.5 - halfDoor), b: at(.5 + halfDoor) }];

  // Sort doors along the front wall direction so piers & lintels are always cleanly ordered
  const dirX = (to[0] - from[0]) / Math.max(1e-6, Math.hypot(to[0] - from[0], to[1] - from[1]));
  const dirZ = (to[1] - from[1]) / Math.max(1e-6, Math.hypot(to[0] - from[0], to[1] - from[1]));
  const proj = p => (p[0] - from[0]) * dirX + (p[1] - from[1]) * dirZ;
  const doors = rawDoors
    .map(door => (proj(door.a) <= proj(door.b) ? door : { ...door, a: door.b, b: door.a }))
    .sort((u, v) => proj(u.a) - proj(v.a));

  const building = new T.Group();
  building.name = name;
  if (id) {
    building.userData.outbuildingId = id;
    building.userData.editorType = 'outbuilding';
  }
  group.add(building);
  building.position.y = ops.levelBase(deck ? [deck] : [footprint], sample);
  const slab = horizontal(building, footprint, base - .06, 'driveway', .06);
  terrainSkirt(building, footprint, y => y - building.position.y - .012, () => 0, 'foundation', ops, sample);
  const fullWalls = Object.entries(sides).filter(([side]) => side !== front).map(([, edge]) => edge);
  for (const { from: p, to: q } of fullWalls) {
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-4) {
      wallSection(building, finish, p, q, base, top, wallDepth);
    }
  }
  let cursor = from;
  for (const door of doors) {
    if (Math.hypot(door.a[0] - cursor[0], door.a[1] - cursor[1]) > 1e-4) {
      wallSection(building, finish, cursor, door.a, base, top, wallDepth);
    }
    const doorHead = Math.min(top - .04, base + door.height);
    if (top - doorHead > 1e-4) {
      wallSection(building, finish, door.a, door.b, doorHead, top, wallDepth);
    }
    buildOutbuildingDoor(building, { ...door, height: doorHead - base }, door.a, door.b, base, inward);
    cursor = door.b;
  }
  if (Math.hypot(to[0] - cursor[0], to[1] - cursor[1]) > 1e-4) {
    wallSection(building, finish, cursor, to, base, top, wallDepth);
  }
  if (backRoom) {
    let left, jamb, right;
    if (backRoom.atFrac != null) {
      const [x0, z0, x1, z1] = boundsWorld;
      const zAt = T.MathUtils.lerp(z0, z1, backRoom.atFrac);
      const xLeft = x0 + halfWall;
      const xJamb = T.MathUtils.lerp(x0, x1, backRoom.jambFrac);
      left = [xLeft, zAt];
      jamb = [xJamb, zAt];
      right = [x1 - halfWall, zAt];
      wallSection(building, 'partitions', left, jamb, base, top, wallDepth).name = 'Back room partition';
      wallSection(building, 'partitions', jamb, right, base + 2.02, top, wallDepth).name = 'Back room door header';
    }
  }
  const roof = addRoof(building, roofs);
  roofBlock(roof, [a[0] - .15, a[1] - .15], [c[0] + .15, c[1] + .15], top, rise, 0, ridgeAxis);
  if (deck) buildShedDeck(building, deck, ops, sample);
  if (id) {
    building.traverse(child => {
      if (child.isMesh) {
        child.userData.outbuildingId = id;
        child.userData.editorType = 'outbuilding';
      }
    });
  }
  return {
    group: building,
    roof,
    slab,
    label: { name, at: a.map((value, i) => (value + c[i]) / 2), height: building.position.y + top + rise + .24, outbuildingId: id },
  };
}

const bulbGeometry = new T.SphereGeometry(.11, 12, 8);

function buildLight(parent, name, position, target, lightId = null) {
  const group = new T.Group();
  group.name = `${name} ${target ? 'floodlight' : 'ceiling light'}`;
  group.position.set(...position);
  if (lightId) {
    group.userData.lightId = lightId;
    group.userData.editorType = 'light';
  }
  parent.add(group);
  const material = new T.MeshStandardMaterial({ color: 0xe7ded0, emissive: 0xffb76b, emissiveIntensity: 0 });
  const bulb = mesh(group, bulbGeometry, material);
  bulb.name = `${name} light fixture`;
  bulb.castShadow = false;
  if (lightId) {
    bulb.userData.lightId = lightId;
    bulb.userData.editorType = 'light';
  }
  const light = target
    ? new T.SpotLight(0xffd5a0, 0, 12, Math.PI / 4, 1, 2)
    : new T.PointLight(0xffc080, 0, 7, 2);
  light.name = `${name} light source`;
  light.visible = false;
  light.castShadow = true;
  light.shadow.mapSize.set(256, 256);
  light.shadow.camera.near = .1;
  light.shadow.camera.far = light.distance;
  light.shadow.bias = -.0005;
  light.shadow.normalBias = .02;
  const pickTargets = [bulb];
  if (target) {
    light.position.set(0, 0, 0);
    light.target.position.set(...target);
    group.add(light.target);
    const housing = box(group, 'frame', 0, .04, 0, .28, .12, .18);
    housing.name = `${name} floodlight housing`;
    housing.castShadow = false;
    if (lightId) {
      housing.userData.lightId = lightId;
      housing.userData.editorType = 'light';
    }
    pickTargets.push(housing);
  } else {
    light.position.y = -.15;
  }
  group.add(light);
  const setLevel = level => {
    if (!Number.isFinite(level) || level < 0 || level > 1) throw new RangeError('Light level must be between 0 and 1');
    light.intensity = level * (target ? 120 : 14);
    light.visible = level > 0;
    material.emissiveIntensity = level * 2;
  };
  return { group, light, bulb, setLevel, pickTargets };
}

export function createProperty(initialLayout = null) {
  initialLayout = migrateHouseElevation(migrateLegacySolarModels(initialLayout ?? createDefaultLayout()));
  let houseElevation = initialLayout.houseElevation ?? housePad;
  const root = new T.Group();
  const garden = new T.Group(), house = new T.Group(), roof = new T.Group(), furniture = new T.Group();
  garden.name = 'Garden and outbuildings';
  house.name = 'House shell';
  roof.name = 'House roof';
  furniture.name = 'Furniture';
  root.add(house, roof, garden, furniture);
  house.position.y = roof.position.y = furniture.position.y = houseElevation;
  const terrainGroup = new T.Group();
  terrainGroup.name = 'Terrain group';
  root.add(terrainGroup);

  let activeTerrainOps = createTerrainOps();
  let activeSiteGround = activeTerrainOps.groundAt;
  let terrain = null;
  let terrainLabel = 'Flat lot';

  function buildTerrainMeshes(terrainConfig = null) {
    while (terrainGroup.children.length) {
      const child = terrainGroup.children[0];
      terrainGroup.remove(child);
      if (child.geometry && child.geometry !== cube) child.geometry.dispose();
    }
    terrainConfig = terrainConfig?.grid ? terrainConfig : createFlatLotConfig();
    const ops = createTerrainOps(terrainConfig.grid);
    activeTerrainOps = ops;
    activeSiteGround = Array.isArray(terrainConfig.pads) && terrainConfig.pads.length
      ? ops.gradeGround(terrainConfig.pads) : ops.groundAt;
    terrainLabel = terrainConfig.label ?? 'Custom terrain';
    terrain = mesh(terrainGroup, ops.drapedGeometry(terrainConfig.context, 0, undefined, activeSiteGround), 'verge');
    terrain.name = 'Custom terrain';
    terrain.geometry.computeBoundingBox();
    const cutBase = terrain.geometry.boundingBox.min.y - .42;
    terrainSkirt(terrainGroup, terrainConfig.context, () => cutBase, y => y,
      terrainBaseMaterial, ops, activeSiteGround).castShadow = false;
    mesh(terrainGroup, ops.drapedGeometry(terrainConfig.parcel, .008, undefined, activeSiteGround), 'lawn').castShadow = false;
    terrainGroup.updateMatrixWorld(true);
  }

  buildTerrainMeshes(initialLayout?.terrainConfig ?? null);
  const currentGround = (x, z) => activeSiteGround(x, z);

  const surfaceObjects = [];
  function clearSurfaceObjects() {
    for (const object of surfaceObjects) {
      garden.remove(object);
      if (object.geometry && object.geometry !== cube) object.geometry.dispose();
    }
    surfaceObjects.length = 0;
  }

  function rebuildSurfaces(surfaceEntries) {
    clearSurfaceObjects();
    let surfaceIndex = 0;
    for (const entry of surfaceEntries) {
      const texture = surfaceTextureMeta(entry.kind);
      const matName = texture.material;
      const isBed = entry.layer === 'bed';
      const offset = isBed ? .010 : .012 + (surfaceIndex++) * .001;
      const surface = mesh(garden, activeTerrainOps.drapedGeometry(entry.points, offset, texture.tile, activeSiteGround), matName);
      surface.name = entry.name ?? '';
      surface.castShadow = false;
      if (entry.id) {
        surface.userData.surfaceId = entry.id;
        surface.userData.editorType = 'surface';
        surface.userData.surfaceKind = texture.id;
      }
      surfaceObjects.push(surface);
    }
  }

  rebuildSurfaces(initialLayout.surfaces ?? []);

  // Empty compatibility handles for retired source-only layers.
  const defaultHouseFloor = new T.Group();
  let portable = restoreStaticGeometry(initialLayout?.staticGeometry);
  let portableKey = JSON.stringify(initialLayout?.staticGeometry);
  root.add(portable.root);
  if (initialLayout?.staticGeometry !== undefined) furniture.add(portable.furniture);
  portable.furniture.position.y = -houseElevation;
  defaultHouseFloor.name = 'Legacy floor layer';
  defaultHouseFloor.visible = false;
  house.add(defaultHouseFloor);
  const wallObjects = [];
  function clearWallObjects() {
    for (const object of wallObjects) {
      object.parent?.remove(object);
      if (object.geometry && object.geometry !== cube) object.geometry.dispose();
    }
    wallObjects.length = 0;
  }

  function rebuildWalls(wallEntries) {
    clearWallObjects();
    const houseSolids = [];
    const obSolidsByGroup = new Map();
    for (const wall of wallEntries) {
      if (wall.outbuildingName) {
        const obGroup = garden.getObjectByName(wall.outbuildingName);
        if (obGroup) {
          if (!obSolidsByGroup.has(obGroup)) obSolidsByGroup.set(obGroup, []);
          buildWall(obGroup, wall, obSolidsByGroup.get(obGroup), wallObjects, shedSlab);
          obGroup.updateMatrixWorld(true);
          continue;
        }
      }
      buildWall(house, wall, houseSolids, wallObjects, null, houseElevation);
    }
    house.updateMatrixWorld(true);
  }

  const staticRoofs = [roof];
  let roofsVisibleState = true;
  roof.visible = false;

  const outbuildingGroups = [];
  const outbuildingRoofs = [];
  const outbuildingObjects = [];
  const outbuildingSlabs = [];
  const outbuildingLabels = [];

  function clearOutbuildings() {
    for (const grp of outbuildingGroups) {
      garden.remove(grp);
      grp.traverse(child => {
        if (child.isMesh && child.geometry && child.geometry !== cube) child.geometry.dispose();
      });
    }
    outbuildingGroups.length = 0;
    outbuildingRoofs.length = 0;
    outbuildingObjects.length = 0;
    outbuildingSlabs.length = 0;
    outbuildingLabels.length = 0;
  }

  function rebuildOutbuildings(entries) {
    clearOutbuildings();
    for (const entry of entries) {
      const built = buildOutbuilding(garden, entry, outbuildingRoofs, activeTerrainOps, activeSiteGround);
      built.roof.visible = roofsVisibleState;
      outbuildingGroups.push(built.group);
      outbuildingSlabs.push(built.slab);
      outbuildingLabels.push(built.label);
      built.group.traverse(child => {
        if (child.isMesh) outbuildingObjects.push(child);
      });
    }
    garden.updateMatrixWorld(true);
  }

  rebuildOutbuildings(initialLayout.outbuildings ?? []);
  rebuildWalls(initialLayout.walls ?? []);

  const roomLights = new Map();
  const additionalLights = new Map();
  const lightEntriesMap = new Map();
  const lightObjects = [];
  let lastAtmosphereLevel = 0;

  function clearLights() {
    for (const entry of lightEntriesMap.values()) {
      entry.group.parent?.remove(entry.group);
      entry.bulb.material.dispose();
      if (entry.light.shadow?.map) {
        entry.light.shadow.map.dispose();
        entry.light.shadow.map = null;
      }
      if (typeof entry.light.dispose === 'function') entry.light.dispose();
    }
    roomLights.clear();
    additionalLights.clear();
    lightEntriesMap.clear();
    lightObjects.length = 0;
  }

  function moveLightObject(lightId, x, z) {
    const entry = lightEntriesMap.get(lightId);
    if (!entry) return false;
    entry.group.position.x = x;
    entry.group.position.z = z;
    entry.group.updateMatrixWorld(true);
    return true;
  }

  function effectiveLightLevel(config, atmosphereLevel) {
    if (config.mode === 'off') return 0;
    if (config.mode === 'on') return config.brightness ?? 1;
    return atmosphereLevel;
  }

  function rebuildLights(configs) {
    clearLights();
    for (const config of configs) {
      let parent = garden;
      let y = config.y;
      if (config.parentKind === 'house') {
        parent = house;
        y = Number.isFinite(y) ? y : floorY + wallHeight - .12;
      } else if (config.parentKind === 'outbuilding' && config.parentName) {
        const obGroup = garden.getObjectByName(config.parentName);
        if (obGroup) {
          parent = obGroup;
          y = Number.isFinite(y) ? y : shedSlab + 2.2 - .12;
        } else {
          parent = garden;
          y = Number.isFinite(y) ? y : activeSiteGround(config.at[0], config.at[1]) + 2.4;
        }
      } else {
        parent = garden;
        y = Number.isFinite(y) ? y : activeSiteGround(config.at[0], config.at[1]) + 2.4;
      }
      const target = config.kind === 'floodlight' ? (config.target ?? [0, -4, 3]) : undefined;
      const built = buildLight(parent, config.name, [config.at[0], y, config.at[1]], target, config.id);
      built.config = config;
      lightEntriesMap.set(config.id, built);
      lightObjects.push(...built.pickTargets);
      if (config.isRoomLight) roomLights.set(config.name, built);
      else additionalLights.set(config.name, built);
      built.setLevel(effectiveLightLevel(config, lastAtmosphereLevel));
    }
    root.updateMatrixWorld(true);
  }

  rebuildLights(initialLayout.lights ?? []);

  const setRoomLights = level => {
    if (!Number.isFinite(level) || level < 0 || level > 1) throw new RangeError('Light level must be between 0 and 1');
    for (const room of roomLights.values()) room.setLevel(effectiveLightLevel(room.config, level));
  };
  const setLights = level => {
    if (!Number.isFinite(level) || level < 0 || level > 1) throw new RangeError('Light level must be between 0 and 1');
    lastAtmosphereLevel = level;
    for (const entry of lightEntriesMap.values()) {
      entry.setLevel(effectiveLightLevel(entry.config, level));
    }
  };
  const customRoofsGroup = new T.Group();
  customRoofsGroup.name = 'Custom roofs';
  root.add(customRoofsGroup);
  const customRoofObjects = [];

  function rebuildCustomRoofs(entries = []) {
    while (customRoofsGroup.children.length) {
      const child = customRoofsGroup.children[0];
      customRoofsGroup.remove(child);
      child.traverse(obj => {
        if (obj.isMesh && obj.geometry && obj.geometry !== cube) obj.geometry.dispose();
      });
    }
    customRoofObjects.length = 0;
    for (const entry of entries) {
      const [x0, z0, x1, z1] = entry.boundsWorld;
      const ov = entry.overhang ?? 0.35;
      const grp = new T.Group();
      grp.name = entry.name ?? 'Custom roof';
      const matKey = entry.material === 'metal' ? 'metal' : entry.material === 'roof' ? 'roof' : 'houseTile';
      if (entry.style === 'flat') {
        const w = (x1 - x0) + ov * 2;
        const d = (z1 - z0) + ov * 2;
        const m = box(grp, matKey, (x0 + x1) / 2, entry.baseY + 0.09, (z0 + z1) / 2, w, 0.18, d);
        m.name = entry.name ?? 'Flat roof';
      } else {
        const run = entry.style === 'gable' ? 0 : Math.min((x1 - x0) / 2, (z1 - z0) / 2) * 0.7;
        roofBlock(grp, [x0 - ov, z0 - ov], [x1 + ov, z1 + ov], entry.baseY, entry.rise ?? 1.4, run, entry.ridgeAxis ?? 'z', matKey);
      }
      grp.traverse(child => {
        if (child.isMesh) {
          child.userData.roofId = entry.id;
          child.userData.editorType = 'roof';
          customRoofObjects.push(child);
        }
      });
      customRoofsGroup.add(grp);
    }
    customRoofsGroup.visible = roofsVisibleState;
    customRoofsGroup.updateMatrixWorld(true);
  }

  const slabsGroup = new T.Group();
  slabsGroup.name = 'Custom floor slabs';
  root.add(slabsGroup);
  const slabObjects = [];

  function rebuildSlabs(entries = []) {
    while (slabsGroup.children.length) {
      const child = slabsGroup.children[0];
      slabsGroup.remove(child);
      if (child.geometry && child.geometry !== cube) child.geometry.dispose();
    }
    slabObjects.length = 0;
    for (const entry of entries) {
      const tile = entry.finish === 'wood' ? [3, .29] : entry.finish === 'paver' ? [.4, .8] : undefined;
      const obj = horizontal(slabsGroup, entry.points, entry.elevation - entry.thickness, entry.finish ?? 'wood', entry.thickness, tile);
      obj.name = entry.name ?? 'Custom slab';
      obj.userData.slabId = entry.id;
      obj.userData.editorType = 'slab';
      slabObjects.push(obj);
    }
    slabsGroup.updateMatrixWorld(true);
  }

  const setRoofsVisible = visible => {
    roofsVisibleState = Boolean(visible);
    portable.roofs.visible = roofsVisibleState;
    for (const group of outbuildingRoofs) group.visible = roofsVisibleState;
    customRoofsGroup.visible = roofsVisibleState;
    for (const object of modelObjects) {
      if (object.userData.roofMounted) object.visible = roofsVisibleState && object.userData.modelsVisible !== false;
    }
    syncModelActivity();
  };
  rebuildCustomRoofs(initialLayout?.roofs ?? []);
  rebuildSlabs(initialLayout?.slabs ?? []);

  const referencePlants = new T.Group();
  referencePlants.name = 'Legacy plant layer';
  garden.add(referencePlants);

  const modelEntriesMap = new Map();
  const modelObjects = [];
  const haloGroup = new T.Group();
  haloGroup.name = 'Entity activity halos';
  root.add(haloGroup);
  const modelHalos = new Map();
  const modelPulses = new Map();

  function clearHalos() {
    for (const light of modelHalos.values()) {
      haloGroup.remove(light);
      if (typeof light.dispose === 'function') light.dispose();
    }
    modelHalos.clear();
    modelPulses.clear();
  }

  function clearModels() {
    clearHalos();
    for (const { object } of modelEntriesMap.values()) {
      object.parent?.remove(object);
      disposeCatalogModel(object);
    }
    modelEntriesMap.clear();
    modelObjects.length = 0;
  }

  function applyModelGlow(modelId, active, glowHex) {
    const item = modelEntriesMap.get(modelId);
    if (!item) return;
    const { object } = item;
    if (active) {
      const pulse = modelPulses.get(modelId);
      const currentScale = pulse?.scale ?? 1;
      setModelPulseScale(pulse, 1);
      const bounds = new T.Box3().setFromObject(object);
      const anchor = bounds.getCenter(new T.Vector3());
      const labelAnchor = anchor.clone();
      labelAnchor.y = bounds.max.y;
      object.worldToLocal(labelAnchor);
      anchor.y = bounds.min.y;
      object.worldToLocal(anchor);
      if (pulse) {
        pulse.anchor.copy(anchor);
        pulse.labelAnchor.copy(labelAnchor);
        setModelPulseScale(pulse, currentScale);
      } else {
        // Keep the editable root transform and catalog hierarchy unchanged.
        modelPulses.set(modelId, {
          anchor, labelAnchor, elapsed: 0, scale: 1,
          children: object.children.map(child => ({
            object: child, position: child.position.clone(), scale: child.scale.clone(),
          })),
        });
      }
      let underlight = modelHalos.get(modelId);
      if (!underlight) {
        underlight = new T.PointLight(glowHex, 4, 3, 2);
        underlight.name = `Entity halo ${modelId}`;
        underlight.castShadow = false;
        haloGroup.add(underlight);
        modelHalos.set(modelId, underlight);
      } else {
        underlight.color.setHex(glowHex);
      }
      const size = bounds.getSize(new T.Vector3());
      const radius = Math.max(0.5, Math.min(3, Math.hypot(size.x, size.z) * 0.6));
      const position = bounds.getCenter(new T.Vector3());
      position.y = bounds.min.y + 0.04;
      underlight.intensity = Math.max(1.2, radius * 2);
      underlight.distance = radius;
      underlight.position.copy(haloGroup.worldToLocal(position));
      syncModelActivity();
    } else {
      const underlight = modelHalos.get(modelId);
      if (underlight) {
        underlight.intensity = 0;
        underlight.visible = false;
      }
      resetModelPulse(modelPulses.get(modelId));
    }
  }

  function setModelPulseScale(pulse, scale) {
    if (!pulse) return;
    for (const child of pulse.children) {
      child.object.position.copy(child.position);
      if (scale !== 1) child.object.position.sub(pulse.anchor).multiplyScalar(scale).add(pulse.anchor);
      child.object.scale.copy(child.scale).multiplyScalar(scale);
    }
    pulse.scale = scale;
  }

  function resetModelPulse(pulse) {
    if (!pulse) return;
    setModelPulseScale(pulse, 1);
    pulse.elapsed = 0;
  }

  function syncModelActivity() {
    for (const [id, light] of modelHalos) {
      let visible = light.intensity > 0;
      for (let object = modelEntriesMap.get(id)?.object; object; object = object.parent) visible &&= object.visible;
      light.visible = visible;
      if (!visible) resetModelPulse(modelPulses.get(id));
    }
  }

  function updateModelActivity(delta, { animate = true } = {}) {
    syncModelActivity();
    let animating = false;
    for (const [id, pulse] of modelPulses) {
      if (!animate || !modelHalos.get(id)?.visible) {
        resetModelPulse(pulse);
        continue;
      }
      pulse.elapsed = (pulse.elapsed + delta) % 2.4;
      setModelPulseScale(pulse, 1 + 0.03 * (1 - Math.cos(pulse.elapsed / 2.4 * Math.PI * 2)));
      animating = true;
    }
    return animating;
  }

  function getModelLabelAnchor(modelId, target) {
    const object = modelEntriesMap.get(modelId)?.object;
    if (!object) return null;
    const pulse = modelPulses.get(modelId);
    if (pulse && modelHalos.get(modelId)?.intensity > 0) {
      return object.localToWorld(target.copy(pulse.labelAnchor));
    }
    const bounds = new T.Box3().setFromObject(object);
    if (bounds.isEmpty()) return null;
    bounds.getCenter(target);
    target.y = bounds.max.y;
    return target;
  }

  function setEntityStates(entityStates = {}) {
    for (const [modelId, { entry }] of modelEntriesMap.entries()) {
      const entityId = entry.haEntityId;
      if (!entityId) continue;
      const state = entityStates[entityId];
      const active = isEntityActive(state);
      applyModelGlow(modelId, active, entityGlowColor(state));
    }
    for (const entry of lightEntriesMap.values()) {
      const entityId = entry.config?.haEntityId;
      if (!entityId || !entityStates[entityId]) continue;
      entry.setLevel(lightLevelFromEntity(entityStates[entityId]));
    }
  }

  function rebuildModels(entries) {
    clearModels();
    for (const entry of entries) {
      const object = buildCatalogModel(entry, activeSiteGround, houseElevation + floorY);
      if (entry.kind !== 'delica' && Number.isFinite(entry.surfaceOffset)) object.position.y += entry.surfaceOffset;
      object.userData.modelId = entry.id;
      object.userData.editorType = 'model';
      object.userData.roofMounted = Boolean(getModelMeta(entry.kind).roofMounted);
      if (object.userData.roofMounted) object.visible = roofsVisibleState;
      object.traverse(child => {
        child.userData.modelId = entry.id;
        child.userData.editorType = 'model';
      });
      if (entry.referencePlant) referencePlants.add(object);
      else garden.add(object);
      modelEntriesMap.set(entry.id, { object, entry });
      modelObjects.push(object);
    }
    garden.updateMatrixWorld(true);
  }

  function moveModelObject(modelId, x, z) {
    const item = modelEntriesMap.get(modelId);
    if (!item) return false;
    const pulse = modelPulses.get(modelId);
    const pulseScale = pulse?.scale ?? 1;
    setModelPulseScale(pulse, 1);
    positionCatalogModel(item.object, item.entry, x, z, activeSiteGround, houseElevation + floorY);
    if (item.entry.kind !== 'delica' && Number.isFinite(item.entry.surfaceOffset)) item.object.position.y += item.entry.surfaceOffset;
    if (pulse) {
      for (const child of pulse.children) {
        child.position.copy(child.object.position);
        child.scale.copy(child.object.scale);
      }
    }
    item.object.updateMatrixWorld(true);
    const light = modelHalos.get(modelId);
    if (light?.intensity > 0) applyModelGlow(modelId, true, light.color.getHex());
    setModelPulseScale(pulse, pulseScale);
    return true;
  }

  rebuildModels(initialLayout.models ?? []);

  function setScratchMode() {
    // All geometry now comes from layout entries, in both scratch and demo mode.
    setRoofsVisible(roofsVisibleState);
  }
  const baseGardenLabels = [];
  const labels = [...outbuildingLabels];
  function rebuildStaticGeometry(value) {
    const key = JSON.stringify(value);
    if (key === portableKey) return;
    const next = restoreStaticGeometry(value);
    disposeStaticGeometry(portable);
    portable = next;
    portableKey = key;
    root.add(portable.root);
    if (value !== undefined) furniture.add(portable.furniture);
    portable.furniture.position.y = -houseElevation;
    setRoofsVisible(roofsVisibleState);
    root.updateMatrixWorld(true);
  }
  root.updateMatrixWorld(true);
  return {
    root, house, roof, garden, furniture, labels, baseGardenLabels, outbuildingLabels,
    get portableGeometry() { return portable.root; },
    rebuildStaticGeometry,
    setHouseElevation(value) {
      if (value !== undefined && !Number.isFinite(value)) throw new Error('Invalid house elevation');
      houseElevation = value ?? housePad;
      house.position.y = roof.position.y = furniture.position.y = houseElevation;
      portable.furniture.position.y = -houseElevation;
      root.updateMatrixWorld(true);
    },
    get terrain() { return terrain; },
    get terrainLabel() { return terrainLabel; },
    siteGround: currentGround,
    referencePlants,
    modelObjects, modelEntriesMap, rebuildModels, moveModelObject,
    setModelActivity: applyModelGlow, syncModelActivity, updateModelActivity, getModelLabelAnchor,
    roomLights, additionalLights, lightObjects, moveLightObject, setRoomLights, setLights, setRoofsVisible,
    get floorElevation() { return houseElevation + floorY; },
    get housePad() { return houseElevation; },
    floorY, wallHeight,
    houseFloor: defaultHouseFloor, wallObjects, surfaceObjects, outbuildingObjects, outbuildingSlabs,
    slabObjects, customRoofObjects,
    get roofObjects() { return [...staticRoofs, ...outbuildingRoofs, customRoofsGroup, portable.roofs]; },
    rebuildTerrain: buildTerrainMeshes, rebuildSlabs, rebuildCustomRoofs,
    rebuildWalls, rebuildSurfaces, rebuildOutbuildings, rebuildLights, setScratchMode,
    setSeason: applySeasonMaterials, setEntityStates,
  };
}
