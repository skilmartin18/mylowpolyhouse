import * as T from 'three';
import { validateStaticGeometry } from '../../../shared/static-geometry.js';

export function captureStaticGeometry(objects, roofObjects = [], furniture = []) {
  const group = new T.Group();
  const roofSet = new Set(roofObjects);
  const seen = new Set();
  function capture(object, layer) {
    if (seen.has(object)) return;
    seen.add(object);
    if (roofSet.has(object)) layer = 'roof';
    if (object.isMesh) {
      const mesh = new T.Mesh(new T.BufferGeometry().copy(object.geometry), object.material);
      mesh.name = object.name;
      mesh.matrix.copy(object.matrixWorld);
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = object.castShadow;
      mesh.receiveShadow = object.receiveShadow;
      mesh.renderOrder = object.renderOrder;
      mesh.userData.portableLayer = layer;
      group.add(mesh);
    }
    for (const child of object.children) capture(child, layer);
  }
  for (const object of objects) capture(object, 'structure');
  for (const object of roofObjects) capture(object, 'roof');
  for (const object of furniture) capture(object, 'furniture');
  const result = { version: 1, scene: group.toJSON() };
  validateStaticGeometry(result);
  for (const mesh of group.children) mesh.geometry.dispose();
  return JSON.parse(JSON.stringify(result));
}

export function restoreStaticGeometry(value) {
  const root = new T.Group(), roofs = new T.Group(), furniture = new T.Group();
  root.name = 'Portable built-in geometry';
  roofs.name = 'Portable roof layer';
  furniture.name = 'Portable furniture layer';
  root.add(roofs, furniture);
  if (value !== undefined) {
    validateStaticGeometry(value);
    const restored = new T.ObjectLoader().parse(value.scene);
    for (const mesh of [...restored.children]) {
      const layer = mesh.userData.portableLayer;
      (layer === 'roof' ? roofs : layer === 'furniture' ? furniture : root).add(mesh);
    }
  }
  return { root, roofs, furniture };
}

export function disposeStaticGeometry({ root, furniture }) {
  const resources = new Set();
  for (const group of [root, furniture]) {
    group.removeFromParent();
    group.traverse(mesh => {
      if (!mesh.isMesh) return;
      resources.add(mesh.geometry);
      for (const material of [mesh.material].flat()) {
        resources.add(material);
        for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
      }
    });
  }
  for (const resource of resources) resource.dispose();
}
