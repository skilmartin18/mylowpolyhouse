import * as T from 'three';
import { plantTypes } from './native-plants.js';
import { groundBush, makePlant } from './bushes.js';
import { createDelica } from './delica.js';
import { SOLAR_MODELS, buildSolarModel } from './solar-models.js';
import { ELECTRONICS_MODELS, buildElectronicsModel } from './electronics-models.js';

const clotheslineFrameMat = new T.MeshStandardMaterial({ color: 0x444c47, roughness: 0.88 });
const clotheslineTrimMat = new T.MeshStandardMaterial({ color: 0xe7e6d9, roughness: 0.88 });
const timberMat = new T.MeshStandardMaterial({ color: 0x8c644b, roughness: 0.82 });
const fabricMat = new T.MeshStandardMaterial({ color: 0x6c7a72, roughness: 0.92 });
const linenMat = new T.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.9 });
const porcelainMat = new T.MeshStandardMaterial({ color: 0xf7f8f6, roughness: 0.25 });
const steelMat = new T.MeshStandardMaterial({ color: 0x4b5553, roughness: 0.45, metalness: 0.35 });
const tankMat = new T.MeshStandardMaterial({ color: 0x5c7263, roughness: 0.65 });
const pumpMat = new T.MeshStandardMaterial({ color: 0x376f91, roughness: 0.48, metalness: 0.3 });
const soilMat = new T.MeshStandardMaterial({ color: 0x624d3e, roughness: 0.95 });
const unitBox = new T.BoxGeometry();
const unitCyl = new T.CylinderGeometry(1, 1, 1, 20);

function addBox(group, mat, [x, y, z], [w, h, d]) {
  const m = new T.Mesh(unitBox, mat);
  m.position.set(x, y, z);
  m.scale.set(w, h, d);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

function addCyl(group, mat, [x, y, z], [r, h]) {
  const m = new T.Mesh(unitCyl, mat);
  m.position.set(x, y, z);
  m.scale.set(r, h, r);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

function createFurnitureOrFixture(kind, x, z, y, rotation = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotation;
  switch (kind) {
    case 'bed-queen':
      g.name = 'Queen bed';
      addBox(g, timberMat, [0, 0.18, 0], [1.62, 0.24, 2.12]);
      addBox(g, timberMat, [0, 0.62, -1.01], [1.66, 0.95, 0.08]);
      addBox(g, linenMat, [0, 0.42, 0.02], [1.53, 0.26, 2.02]);
      addBox(g, fabricMat, [0, 0.46, 0.34], [1.55, 0.22, 1.38]);
      addBox(g, linenMat, [-0.38, 0.60, -0.72], [0.62, 0.14, 0.38]);
      addBox(g, linenMat, [0.38, 0.60, -0.72], [0.62, 0.14, 0.38]);
      break;
    case 'sofa':
      g.name = '3-seat sofa';
      addBox(g, fabricMat, [0, 0.24, 0], [2.2, 0.36, 0.92]);
      addBox(g, fabricMat, [0, 0.56, -0.36], [2.2, 0.58, 0.2]);
      addBox(g, fabricMat, [-1.01, 0.42, 0], [0.18, 0.52, 0.92]);
      addBox(g, fabricMat, [1.01, 0.42, 0], [0.18, 0.52, 0.92]);
      break;
    case 'dining-table':
      g.name = 'Dining table';
      addBox(g, timberMat, [0, 0.74, 0], [1.8, 0.06, 0.95]);
      for (const sx of [-0.78, 0.78]) {
        for (const sz of [-0.38, 0.38]) addBox(g, timberMat, [sx, 0.36, sz], [0.07, 0.72, 0.07]);
      }
      for (const sx of [-0.48, 0.48]) {
        for (const sz of [-0.66, 0.66]) {
          addBox(g, timberMat, [sx, 0.44, sz], [0.44, 0.05, 0.42]);
          addBox(g, timberMat, [sx, 0.66, sz + (sz > 0 ? 0.18 : -0.18)], [0.44, 0.46, 0.05]);
        }
      }
      break;
    case 'kitchen-island':
      g.name = 'Kitchen island';
      addBox(g, clotheslineTrimMat, [0, 0.44, 0], [2.1, 0.86, 0.9]);
      addBox(g, porcelainMat, [0, 0.89, 0], [2.16, 0.05, 0.96]);
      break;
    case 'desk':
      g.name = 'Study desk';
      addBox(g, timberMat, [0, 0.73, 0], [1.4, 0.05, 0.68]);
      addBox(g, steelMat, [-0.64, 0.36, 0], [0.05, 0.72, 0.62]);
      addBox(g, steelMat, [0.64, 0.36, 0], [0.05, 0.72, 0.62]);
      break;
    case 'bathtub':
      g.name = 'Bathtub';
      addBox(g, porcelainMat, [0, 0.28, 0], [1.7, 0.56, 0.78]);
      addBox(g, fabricMat, [0, 0.52, 0], [1.52, 0.12, 0.62]);
      break;
    case 'water-tank':
      g.name = 'Rainwater tank';
      addCyl(g, tankMat, [0, 1.0, 0], [0.95, 2.0]);
      addCyl(g, clotheslineFrameMat, [0, 2.02, 0], [0.97, 0.06]);
      break;
    case 'water-pump':
      g.name = 'Water pump';
      for (const sx of [-0.25, 0.25]) {
        for (const sz of [-0.12, 0.12]) addBox(g, clotheslineFrameMat, [sx, 0.03, sz], [0.07, 0.06, 0.05]).name = 'Pump rubber foot';
      }
      addBox(g, steelMat, [0, 0.075, 0], [0.72, 0.03, 0.34]).name = 'Pump mounting plate';
      for (const sz of [-0.09, 0.09]) addBox(g, pumpMat, [0.11, 0.12, sz], [0.22, 0.06, 0.04]).name = 'Motor support';
      const motor = addCyl(g, pumpMat, [0.11, 0.24, 0], [0.13, 0.32]);
      motor.name = 'Pump motor housing';
      motor.rotation.z = Math.PI / 2;
      for (let i = 0; i < 7; i++) {
        const fin = addCyl(g, pumpMat, [i * 0.04, 0.24, 0], [0.14, 0.012]);
        fin.name = 'Motor cooling fin';
        fin.rotation.z = Math.PI / 2;
      }
      const fan = addCyl(g, clotheslineFrameMat, [0.29, 0.24, 0], [0.125, 0.04]);
      fan.name = 'Motor fan cover';
      fan.rotation.z = Math.PI / 2;
      addBox(g, clotheslineFrameMat, [0.14, 0.4, 0], [0.14, 0.075, 0.13]).name = 'Motor terminal box';
      const coupling = addCyl(g, steelMat, [-0.1, 0.24, 0], [0.06, 0.12]);
      coupling.name = 'Pump motor coupling';
      coupling.rotation.z = Math.PI / 2;
      const volute = addCyl(g, pumpMat, [-0.23, 0.22, 0], [0.14, 0.17]);
      volute.name = 'Centrifugal pump casing';
      volute.rotation.z = Math.PI / 2;
      const inlet = addCyl(g, steelMat, [-0.385, 0.22, 0], [0.04, 0.16]);
      inlet.name = 'Pump inlet pipe';
      inlet.rotation.z = Math.PI / 2;
      addCyl(g, steelMat, [-0.23, 0.42, 0], [0.035, 0.17]).name = 'Pump outlet pipe';
      addBox(g, clotheslineFrameMat, [-0.23, 0.56, 0], [0.13, 0.11, 0.1]).name = 'Pump pressure controller';
      addBox(g, tankMat, [-0.23, 0.565, 0.055], [0.085, 0.055, 0.012]).name = 'Pump controller display';
      addCyl(g, steelMat, [-0.05, 0.335, 0], [0.014, 0.08]).name = 'Pressure gauge stem';
      const gauge = addCyl(g, clotheslineFrameMat, [-0.05, 0.42, 0.06], [0.05, 0.02]);
      gauge.name = 'Pump pressure gauge';
      gauge.rotation.x = Math.PI / 2;
      const dial = addCyl(g, porcelainMat, [-0.05, 0.42, 0.073], [0.043, 0.006]);
      dial.name = 'Pressure gauge dial';
      dial.rotation.x = Math.PI / 2;
      const needle = addBox(g, clotheslineFrameMat, [-0.046, 0.428, 0.078], [0.004, 0.032, 0.003]);
      needle.name = 'Pressure gauge needle';
      needle.rotation.z = -0.4;
      break;
    case 'garden-bed':
      g.name = 'Raised garden bed';
      addBox(g, timberMat, [0, 0.24, 0], [2.2, 0.48, 1.1]);
      addBox(g, soilMat, [0, 0.45, 0], [2.04, 0.08, 0.94]);
      break;
    case 'outdoor-table':
      g.name = 'Outdoor picnic table';
      addBox(g, timberMat, [0, 0.74, 0], [1.9, 0.06, 0.85]);
      addBox(g, timberMat, [0, 0.44, -0.68], [1.9, 0.05, 0.32]);
      addBox(g, timberMat, [0, 0.44, 0.68], [1.9, 0.05, 0.32]);
      for (const sx of [-0.68, 0.68]) addBox(g, steelMat, [sx, 0.36, 0], [0.07, 0.72, 1.45]);
      break;
    case 'bbq':
      g.name = 'Outdoor BBQ';
      addBox(g, steelMat, [0, 0.46, 0], [1.25, 0.9, 0.58]);
      addBox(g, clotheslineFrameMat, [0, 1.06, -0.02], [0.76, 0.32, 0.52]);
      break;
    case 'bench':
      g.name = 'Garden bench';
      addBox(g, timberMat, [0, 0.44, 0], [1.5, 0.06, 0.48]);
      addBox(g, timberMat, [0, 0.74, -0.2], [1.5, 0.36, 0.06]);
      for (const sx of [-0.62, 0.62]) addBox(g, steelMat, [sx, 0.22, 0], [0.06, 0.44, 0.44]);
      break;
    case 'ac-unit':
      g.name = 'Split-system AC unit';
      addBox(g, clotheslineTrimMat, [0, 0.35, 0], [0.85, 0.68, 0.34]);
      addCyl(g, clotheslineFrameMat, [-0.14, 0.36, 0.175], [0.22, 0.02]).rotation.x = Math.PI / 2;
      break;
    default:
      addBox(g, timberMat, [0, 0.4, 0], [0.8, 0.8, 0.8]);
  }
  return g;
}

function makeBeam(group, a, b, width, material) {
  const start = new T.Vector3(...a);
  const end = new T.Vector3(...b);
  const direction = end.clone().sub(start);
  const center = start.addScaledVector(direction, 0.5);
  const mesh = new T.Mesh(unitBox, material);
  mesh.position.copy(center);
  mesh.scale.set(width, direction.length(), width);
  mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

export function createClothesline(x, z, siteGround, rotation = 0) {
  const line = new T.Group();
  line.name = 'Rotary clothesline';
  line.position.set(x, siteGround(x, z), z);
  line.rotation.y = rotation;
  const post = new T.Mesh(unitBox, clotheslineFrameMat);
  post.position.set(0, 1.1, 0);
  post.scale.set(0.06, 2.2, 0.06);
  post.castShadow = true;
  post.receiveShadow = true;
  line.add(post);
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      makeBeam(line, [0, 2.07, 0], [side * 1.05, 2.2, end * 1.05], 0.027, clotheslineFrameMat);
    }
    makeBeam(line, [side * 1.05, 2.2, -1.05], [side * 1.05, 2.2, 1.05], 0.014, clotheslineTrimMat);
    makeBeam(line, [-1.05, 2.19, side * 1.05], [1.05, 2.19, side * 1.05], 0.014, clotheslineTrimMat);
  }
  return line;
}

export const MODEL_CATEGORIES = ['Plants', 'Furniture', 'Electronics', 'Energy', 'Vehicles', 'Garden & yard', 'Custom imports'];

const customTemplates = new Map();

export const modelCatalog = [
  ...SOLAR_MODELS,
  ...ELECTRONICS_MODELS,
  ...plantTypes.map(type => ({
    id: type.id,
    label: type.label,
    category: 'Plants',
    scalable: true,
    rotatable: true,
    dragWidth: type.dragWidth,
    isPlant: true,
    indoor: false,
  })),
  { id: 'bed-queen', label: 'Queen bed', category: 'Furniture', scalable: false, rotatable: true, dragWidth: 2.1, isPlant: false, indoor: true },
  { id: 'sofa', label: '3-seat sofa', category: 'Furniture', scalable: false, rotatable: true, dragWidth: 2.2, isPlant: false, indoor: true },
  { id: 'dining-table', label: 'Dining table & chairs', category: 'Furniture', scalable: false, rotatable: true, dragWidth: 1.9, isPlant: false, indoor: true },
  { id: 'kitchen-island', label: 'Kitchen island', category: 'Furniture', scalable: false, rotatable: true, dragWidth: 2.1, isPlant: false, indoor: true },
  { id: 'desk', label: 'Study desk', category: 'Furniture', scalable: false, rotatable: true, dragWidth: 1.4, isPlant: false, indoor: true },
  { id: 'bathtub', label: 'Bathtub', category: 'Furniture', scalable: false, rotatable: true, dragWidth: 1.7, isPlant: false, indoor: true },
  { id: 'delica', label: '1999 Mitsubishi Delica', category: 'Vehicles', scalable: false, rotatable: true, dragWidth: 2.4, isPlant: false, indoor: false },
  { id: 'clothesline', label: 'Rotary clothesline', category: 'Garden & yard', scalable: false, rotatable: true, dragWidth: 2.1, isPlant: false, indoor: false },
  { id: 'water-tank', label: 'Rainwater tank', category: 'Garden & yard', scalable: false, rotatable: true, dragWidth: 1.9, isPlant: false, indoor: false },
  { id: 'water-pump', label: 'Water pump', category: 'Garden & yard', scalable: true, rotatable: true, dragWidth: 0.85, isPlant: false, indoor: false },
  { id: 'garden-bed', label: 'Raised garden bed', category: 'Garden & yard', scalable: true, rotatable: true, dragWidth: 2.2, isPlant: false, indoor: false },
  { id: 'outdoor-table', label: 'Outdoor picnic table', category: 'Garden & yard', scalable: false, rotatable: true, dragWidth: 1.9, isPlant: false, indoor: false },
  { id: 'bbq', label: 'Outdoor BBQ', category: 'Garden & yard', scalable: false, rotatable: true, dragWidth: 1.3, isPlant: false, indoor: false },
  { id: 'bench', label: 'Garden bench', category: 'Garden & yard', scalable: false, rotatable: true, dragWidth: 1.5, isPlant: false, indoor: false },
  { id: 'ac-unit', label: 'Split-system AC unit', category: 'Garden & yard', scalable: false, rotatable: true, dragWidth: 0.9, isPlant: false, indoor: false },
];

const catalogById = new Map(modelCatalog.map(item => [item.id, item]));

export function registerCustomModel({ id, label, template, dragWidth = 1.5 }) {
  customTemplates.set(id, template);
  if (!catalogById.has(id)) {
    const entry = {
      id,
      label,
      category: 'Custom imports',
      scalable: true,
      rotatable: true,
      dragWidth,
      isPlant: false,
      indoor: false,
      customGlb: true,
    };
    modelCatalog.push(entry);
    catalogById.set(id, entry);
  }
  return catalogById.get(id);
}

export function getModelMeta(kind) {
  return catalogById.get(kind) ?? catalogById.get('bush');
}

export function isPlantModelKind(kind) {
  return Boolean(getModelMeta(kind).isPlant);
}

export function buildCatalogModel(entry, siteGround, floorElevation = 0) {
  const meta = getModelMeta(entry.kind);
  const x = entry.x;
  const z = entry.z;
  const rotation = entry.rotation ?? 0;

  if (customTemplates.has(meta.id)) {
    const clone = customTemplates.get(meta.id).clone(true);
    clone.name = entry.name || meta.label;
    const baseY = Number.isFinite(entry.baseY) ? entry.baseY : siteGround(x, z);
    clone.position.set(x, baseY, z);
    clone.rotation.y = rotation;
    clone.scale.setScalar(entry.scale ?? 1);
    return clone;
  }

  if (meta.id === 'delica') {
    const offset = entry.surfaceOffset ?? 0.015;
    const van = createDelica([x, z], (px, pz) => siteGround(px, pz) + offset);
    if (rotation) {
      van.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), rotation));
    }
    return van;
  }

  if (meta.id === 'clothesline') {
    return createClothesline(x, z, siteGround, rotation);
  }

  if (!meta.isPlant) {
    const baseY = Number.isFinite(entry.baseY)
      ? entry.baseY
      : (meta.indoor ? floorElevation : siteGround(x, z));
    const obj = meta.roofMounted
      ? buildSolarModel(meta.id)
      : meta.category === 'Electronics'
        ? buildElectronicsModel(meta.id)
        : createFurnitureOrFixture(meta.id, x, z, baseY, rotation);
    obj.position.set(x, baseY, z);
    obj.rotation.y = rotation;
    if (meta.scalable && entry.scale) obj.scale.setScalar(entry.scale);
    if (entry.name) obj.name = entry.name;
    return obj;
  }

  const plant = makePlant(
    {
      x,
      z,
      species: meta.id,
      seed: entry.seed ?? 1,
      scale: entry.scale ?? 1,
    },
    siteGround(x, z) + 0.022,
    siteGround,
  );
  if (entry.name) plant.name = entry.name;
  if (rotation) plant.rotation.y = rotation;
  return plant;
}

export function positionCatalogModel(object, entry, x, z, siteGround, floorElevation = 0) {
  const meta = getModelMeta(entry.kind);
  if (meta.id === 'delica') {
    const offset = entry.surfaceOffset ?? 0.015;
    object.position.set(x, siteGround(x, z) + offset, z);
    return;
  }
  if (meta.id === 'clothesline') {
    object.position.set(x, siteGround(x, z), z);
    return;
  }
  if (!meta.isPlant) {
    const baseY = Number.isFinite(entry.baseY)
      ? entry.baseY
      : (meta.indoor ? floorElevation : siteGround(x, z));
    object.position.set(x, baseY, z);
    return;
  }
  object.position.set(x, siteGround(x, z) + 0.022, z);
  if (meta.id === 'bush' || meta.id === 'flowering-bush') {
    groundBush(object, siteGround);
  }
}

export function disposeCatalogModel(object) {
  object.traverse(child => {
    if (child.isInstancedMesh) child.dispose();
  });
}
