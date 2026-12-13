const fail = () => { throw Object.assign(new Error('Invalid portable static geometry'),
  { statusCode: 400, code: 'invalid_document' }); };
const check = value => { if (!value) fail(); };
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const numbers = value => Array.isArray(value) && value.every(Number.isFinite);

export function migrateHouseElevation(layout) {
  if (!record(layout) || layout.houseElevation !== undefined || layout.staticGeometry === undefined) return layout;
  const floors = (Array.isArray(layout.slabs) ? layout.slabs : []).filter(slab =>
    /^portable-house-floor(?:-copy)*$/.test(slab?.id) && slab.name === 'House floor' && slab.finish === 'floor');
  if (!floors.length) return layout;
  if (floors.length !== 1 || !Number.isFinite(floors[0].elevation) ||
      !Number.isFinite(floors[0].thickness) || floors[0].thickness <= 0) {
    throw new Error('Cannot recover portable house elevation from its floor slab');
  }
  // Early built-in snapshots placed the slab bottom 15 mm above the house pad.
  return { ...layout, houseElevation: floors[0].elevation - floors[0].thickness - .015 };
}

// Only self-contained triangle meshes and data textures are accepted, never URLs or executable scene types.
export function validateStaticGeometry(value) {
  if (value === undefined) return;
  function json(item, depth = 0) {
    check(depth <= 16);
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number') { check(Number.isFinite(item)); return; }
    check(record(item) || Array.isArray(item));
    for (const [key, child] of Object.entries(item)) {
      check(!['__proto__', 'prototype', 'constructor'].includes(key));
      json(child, depth + 1);
    }
  }
  json(value);
  check(record(value) && value.version === 1 && record(value.scene));
  check(JSON.stringify(value).length <= 20 * 1024 * 1024);
  const scene = value.scene;
  const resources = name => {
    const items = scene[name] ?? [];
    check(Array.isArray(items) && items.length <= 5000);
    const map = new Map();
    for (const item of items) {
      check(record(item) && typeof item.uuid === 'string' && !map.has(item.uuid));
      map.set(item.uuid, item);
    }
    return map;
  };
  const geometries = resources('geometries'), materials = resources('materials');
  const textures = resources('textures'), images = resources('images');
  for (const geometry of geometries.values()) {
    check(geometry.type === 'BufferGeometry' && record(geometry.data?.attributes));
    const attributes = geometry.data.attributes;
    check(attributes.position?.itemSize === 3);
    let count;
    for (const [name, attribute] of Object.entries(attributes)) {
      check(['position', 'normal', 'uv', 'uv1', 'color', 'tangent'].includes(name));
      check(attribute.type === 'Float32Array' && Number.isInteger(attribute.itemSize) &&
        attribute.itemSize >= 1 && attribute.itemSize <= 4 && numbers(attribute.array));
      check(attribute.array.length % attribute.itemSize === 0 && attribute.array.length <= 3000000);
      count ??= attribute.array.length / attribute.itemSize;
      check(count === attribute.array.length / attribute.itemSize);
    }
    const index = geometry.data.index;
    if (index) check(['Uint16Array', 'Uint32Array'].includes(index.type) && Array.isArray(index.array) &&
      index.array.length <= 3000000 && index.array.every(i => Number.isInteger(i) && i >= 0 && i < count));
    const length = index ? index.array.length : count;
    check(length % 3 === 0);
    for (const group of geometry.data.groups ?? []) check(Number.isInteger(group.start) && group.start >= 0 &&
      Number.isInteger(group.count) && group.count >= 0 && group.start + group.count <= length &&
      Number.isInteger(group.materialIndex) && group.materialIndex >= 0);
  }
  for (const material of materials.values()) {
    check(['MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshBasicMaterial'].includes(material.type));
    for (const [key, item] of Object.entries(material)) {
      if (key.endsWith('Map') || key === 'map') check(typeof item === 'string' && textures.has(item));
      if (typeof item === 'number') check(Number.isFinite(item));
    }
  }
  for (const texture of textures.values()) {
    check(images.has(texture.image));
    for (const name of ['offset', 'repeat', 'center']) {
      if (texture[name] !== undefined) check(numbers(texture[name]) && texture[name].length === 2);
    }
    for (const name of ['rotation', 'wrapS', 'wrapT', 'format', 'type', 'minFilter', 'magFilter', 'anisotropy']) {
      if (texture[name] !== undefined) check(Number.isFinite(texture[name]));
    }
  }
  for (const image of images.values()) {
    const data = image.url;
    check(record(data) && data.type === 'Uint8Array' && Number.isInteger(data.width) &&
      Number.isInteger(data.height) && data.width > 0 && data.height > 0 &&
      data.width <= 4096 && data.height <= 4096 && Array.isArray(data.data) &&
      data.data.length === data.width * data.height * 4 &&
      data.data.every(n => Number.isInteger(n) && n >= 0 && n <= 255));
  }
  check(scene.object?.type === 'Group' && Array.isArray(scene.object.children) && scene.object.children.length <= 5000);
  check(numbers(scene.object.matrix) && scene.object.matrix.length === 16 &&
    scene.object.matrix.every((n, i) => n === (i % 5 === 0 ? 1 : 0)));
  for (const mesh of scene.object.children) {
    check(mesh.type === 'Mesh' && !mesh.children?.length && geometries.has(mesh.geometry));
    check(numbers(mesh.matrix) && mesh.matrix.length === 16);
    check(['structure', 'roof', 'furniture'].includes(mesh.userData?.portableLayer));
    const refs = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    check(refs.length > 0 && refs.every(id => materials.has(id)));
    if (Array.isArray(mesh.material)) {
      for (const group of geometries.get(mesh.geometry).data.groups ?? []) check(group.materialIndex < refs.length);
    }
  }
  return value;
}
