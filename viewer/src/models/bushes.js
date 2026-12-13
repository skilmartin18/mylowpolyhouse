import * as T from 'three';
import { makeNativePlant, plantTypes } from './native-plants.js';

const storageKey = 'house-model.bushes.v1';
const maxScale = 4;
const point2D = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const polygon2D = value => Array.isArray(value) && value.length >= 3 && value.every(point2D);

function contains(polygon, x, z) {
  let inside = false;
  for (const [i, [ax, az]] of polygon.entries()) {
    const [bx, bz] = polygon[(i + 1) % polygon.length];
    if (Math.abs((bx - ax) * (z - az) - (bz - az) * (x - ax)) < 1e-8 &&
      x >= Math.min(ax, bx) && x <= Math.max(ax, bx) && z >= Math.min(az, bz) && z <= Math.max(az, bz)) return true;
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
  }
  return inside;
}

export function canPlantBush(x, z, layout = null) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (!layout) return true;
  const parcel = layout.terrainConfig?.parcel;
  if (polygon2D(parcel) && !contains(parcel, x, z)) return false;
  const obstructions = (layout.slabs ?? []).map(slab => slab.points);
  for (const building of layout.outbuildings ?? []) {
    const bounds = building.boundsWorld;
    if (Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite)) {
      const [x0, z0, x1, z1] = bounds;
      obstructions.push([[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
    }
    if (building.deck) obstructions.push(building.deck);
  }
  return !obstructions.some(polygon => polygon2D(polygon) && contains(polygon, x, z));
}

export function loadBushes(storage) {
  const saved = storage.getItem(storageKey);
  if (saved === null) return [];
  const entries = JSON.parse(saved);
  if (!Array.isArray(entries)) throw new Error('Invalid saved bush layout');
  return entries.map((entry, i) => {
    const bush = Array.isArray(entry) && entry.length === 2
      ? { x: entry[0], z: entry[1], scale: 1, seed: i }
      : entry;
    if (!bush || !canPlantBush(bush.x, bush.z) ||
      (bush.species !== undefined && !plantTypes.some(type => type.id === bush.species)) ||
      !Number.isInteger(bush.seed) || bush.seed < 0 || bush.seed > 0xffffffff ||
      !Number.isFinite(bush.scale) || bush.scale < 1 || bush.scale > maxScale) {
      throw new Error('Invalid saved bush layout');
    }
    return bush;
  });
}

export function saveBushes(storage, positions) {
  storage.setItem(storageKey, JSON.stringify(positions));
}

const leaves = new T.IcosahedronGeometry(1, 1);
const basePalettes = [
  [0x526d42, 0x657d49, 0x758a53],
  [0x365648, 0x49705c, 0x648575],
  [0x6a7337, 0x848647, 0x9a9959],
];
const palettes = basePalettes.map(colors => colors.map(color => new T.MeshStandardMaterial({ color, roughness: .88 })));
const basePetalTones = [0xe8c5bf, 0xf0dbc8];
const petalTones = basePetalTones.map(color => new T.MeshStandardMaterial({ color, roughness: .88 }));

const BUSH_SEASON_TINTS = {
  summer: { foliage: 0xfcf2d6, petal: 0xfff4ea, petalVisible: true },
  autumn: { foliage: 0xf2c591, petal: 0xe6b58a, petalVisible: true },
  winter: { foliage: 0xc9d7db, petal: 0xd4d9d8, petalVisible: false },
  spring: { foliage: 0xeaffdf, petal: 0xffd2dc, petalVisible: true },
};

export function setBushSeason(season) {
  const style = BUSH_SEASON_TINTS[season];
  const tint = new T.Color(style ? style.foliage : 0xffffff);
  palettes.forEach((group, gi) => {
    group.forEach((mat, mi) => {
      mat.color.setHex(basePalettes[gi][mi]).multiply(tint);
    });
  });
  petalTones.forEach((mat, i) => {
    mat.color.setHex(style ? style.petal : basePetalTones[i]);
    mat.visible = style ? style.petalVisible : true;
  });
}

export function bushScaleForDrag(pixels, metresPerPixel) {
  return T.MathUtils.clamp(1 + Math.max(0, pixels - 4) * metresPerPixel, 1, maxScale);
}

export function groundBush(bush, ground = () => bush.position.y) {
  const foliage = bush.children.filter(child => child.name !== 'Blossom');
  for (const [index, leaf] of foliage.entries()) {
    const scale = bush.scale.x;
    const groundY = ground(bush.position.x + leaf.position.x * scale, bush.position.z + leaf.position.z * scale);
    const y = leaf.scale.y - .04 + (groundY - bush.position.y) / scale;
    const shift = y - leaf.position.y;
    leaf.position.y = y;
    for (const flower of bush.children) {
      if (flower.name === 'Blossom' && flower.userData.lobeIndex === index) flower.position.y += shift;
    }
  }
}

export function makeBush({ x, z, seed, scale, species }, y, ground) {
  const random = T.MathUtils.seededRandom;
  const shades = palettes[Math.floor(random(seed) * palettes.length)];
  const bush = new T.Group();
  const flowering = species === 'flowering-bush';
  bush.name = flowering ? 'Flowering bush' : 'Bush';
  bush.position.set(x, y, z);
  bush.scale.setScalar(scale);
  const lobes = 4 + Math.floor(random() * 3);
  const phase = random() * Math.PI * 2;
  for (let i = 0; i < lobes; i++) {
    const angle = phase + i * Math.PI * 2 / lobes;
    const spread = .16 + random() * .22;
    const radius = .28 + random() * .19;
    const height = radius * (.7 + random() * .42);
    const leaf = new T.Mesh(leaves, shades[i % shades.length]);
    leaf.position.set(Math.cos(angle) * spread, height + random() * .20, Math.sin(angle) * spread);
    leaf.scale.set(radius, height, radius);
    leaf.rotation.y = random() * Math.PI;
    leaf.castShadow = leaf.receiveShadow = true;
    bush.add(leaf);
  }
  if (flowering) {
    for (const [lobeIndex, leaf] of [...bush.children].entries()) {
      for (let i = 0; i < 3; i++) {
        const angle = random() * Math.PI * 2;
        const spread = .18 + random() * .48;
        const flower = new T.Mesh(leaves, petalTones[i % petalTones.length]);
        flower.name = 'Blossom';
        flower.userData.lobeIndex = lobeIndex;
        flower.position.copy(leaf.position).add(new T.Vector3(
          Math.cos(angle) * spread * leaf.scale.x,
          (Math.sqrt(1 - spread ** 2) - .025) * leaf.scale.y,
          Math.sin(angle) * spread * leaf.scale.z,
        ));
        const size = .034 + random() * .027;
        flower.scale.set(size, size * .72, size);
        flower.receiveShadow = true;
        bush.add(flower);
      }
    }
  }
  groundBush(bush, ground);
  return bush;
}

export function makePlant(entry, y, ground) {
  return !entry.species || entry.species === 'bush' || entry.species === 'flowering-bush'
    ? makeBush(entry, y, ground) : makeNativePlant(entry, y);
}
