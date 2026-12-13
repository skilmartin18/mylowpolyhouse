import * as T from 'three';

const frameMaterial = new T.MeshStandardMaterial({ color: 0x87919b, roughness: 0.4, metalness: 0.65 });
const cellMaterial = new T.MeshStandardMaterial({ color: 0x283c55, roughness: 0.32, metalness: 0.25 });
const gridMaterial = new T.MeshStandardMaterial({ color: 0x667992, roughness: 0.5, metalness: 0.3 });
const cube = new T.BoxGeometry();
const defaultRoofOffset = 2.8;
const arrayWidth = 4.4, arrayDepth = 7;

export const SOLAR_MODELS = [
  { id: 'solar-array', label: 'Solar panel array', dragWidth: arrayWidth },
  { id: 'solar-panel', label: 'Solar panel', dragWidth: 1.1 },
].map(meta => ({
  ...meta, category: 'Energy', scalable: true, rotatable: true,
  isPlant: false, indoor: true, roofMounted: true, defaultSurfaceOffset: defaultRoofOffset,
}));

export function defaultSolarModel(id = 'model-solar-array-1') {
  return {
    id, kind: 'solar-array', name: 'Solar panel array',
    x: 0, z: 0, scale: 1, rotation: 0, seed: 1,
    surfaceOffset: defaultRoofOffset, referencePlant: false,
  };
}

export function migrateLegacySolarModels(layout) {
  if (layout.solarModelsMigrated === true) return layout;
  // Only explicit models are portable; migration must never invent geometry.
  return { ...layout, models: layout.models ?? [], solarModelsMigrated: true };
}

function box(group, name, material, x, y, z, width, height, depth) {
  const mesh = new T.Mesh(cube, material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.scale.set(width, height, depth);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function panel(group, x, z, width, depth) {
  box(group, 'Solar panel frame', frameMaterial, x, 0.0225, z, width, 0.045, depth);
  box(group, 'Solar cells', cellMaterial, x, 0.035, z, width - 0.025, 0.022, depth - 0.025);
  for (let column = 1; column < 4; column++) {
    box(group, 'Cell grid', gridMaterial, x - width / 2 + column * width / 4,
      0.0465, z, 0.002, 0.001, depth - 0.03);
  }
  for (let row = 1; row < 6; row++) {
    box(group, 'Cell grid', gridMaterial, x, 0.0465,
      z - depth / 2 + row * depth / 6, width - 0.03, 0.001, 0.002);
  }
}

export function buildSolarModel(kind) {
  const group = new T.Group();
  if (kind === 'solar-array') {
    group.name = 'Solar panel array';
    for (let row = 0; row < 4; row++) {
      for (let column = 0; column < 4; column++) {
        panel(group, (column - 1.5) * arrayWidth / 4, (row - 1.5) * arrayDepth / 4,
          arrayWidth / 4 - 0.035, arrayDepth / 4 - 0.035);
      }
    }
  } else if (kind === 'solar-panel') {
    group.name = 'Solar panel';
    panel(group, 0, 0, 1.1, 1.75);
  } else {
    throw new Error(`Unknown solar model: ${kind}`);
  }
  return group;
}
