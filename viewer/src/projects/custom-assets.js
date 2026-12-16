import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { registerCustomModel } from '../models/model-catalog.js';
import { nextId } from '../editor/editor-state.js';

const DB_NAME = 'house-model-assets';
const STORE_NAME = 'glb-models';
const loader = new GLTFLoader();
const MAX_GLB_BYTES = 20 * 1024 * 1024;
const sessionAssets = new Map();
const sessionModels = new Map();
let savedRecordsPromise;

async function savedRecords() {
  const db = await openAssetDb();
  if (!db) return [];
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

function cachedSavedRecords() {
  savedRecordsPromise ??= savedRecords();
  return savedRecordsPromise;
}

async function cacheRecord(record) {
  sessionAssets.set(record.id, record);
  savedRecordsPromise = undefined;
  const db = await openAssetDb();
  if (!db) return;
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Custom asset cache transaction aborted.'));
    });
  } finally {
    db.close();
  }
}

function assertGlb(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 12 || buffer.byteLength > MAX_GLB_BYTES ||
      new DataView(buffer).getUint32(0, true) !== 0x46546c67) {
    throw new Error('Choose a binary GLB model up to 20 MiB.');
  }
}

function assetDescriptor(rec) {
  return { id: rec.assetId ?? rec.id, modelId: rec.id, label: rec.label,
    ...(rec.assetId ? { assetId: rec.assetId } : {}),
    filename: rec.filename ?? `${rec.id}.glb`, mediaType: 'model/gltf-binary',
    mimeType: 'model/gltf-binary', size: rec.buffer.byteLength, ...(rec.url ? { url: rec.url } : {}) };
}

function openAssetDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function normalizeLoadedScene(scene) {
  const wrapper = new T.Group();
  wrapper.add(scene);
  scene.traverse(child => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  wrapper.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(scene);
  if (box.isEmpty() || ![...box.min, ...box.max].every(Number.isFinite)) {
    throw new Error('Custom GLB contains no finite, renderable geometry.');
  }
  const size = box.getSize(new T.Vector3());
  const center = box.getCenter(new T.Vector3());
  const maxHoriz = Math.max(size.x, size.z, 0.001);
  // Normalize absurdly huge/tiny imports to ~1.5 m footprint while keeping realistic metre-scale models intact
  let scale = 1;
  if (maxHoriz > 25 || maxHoriz < 0.05) scale = 1.5 / maxHoriz;
  scene.scale.multiplyScalar(scale);
  scene.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  return { template: wrapper, dragWidth: Math.max(0.8, Math.min(4, maxHoriz * scale)) };
}

function parseGlbBuffer(buffer) {
  return new Promise((resolve, reject) => {
    loader.parse(buffer, '', gltf => resolve(normalizeLoadedScene(gltf.scene)), reject);
  });
}

function rememberParsedModel(record, parsed) {
  const model = { assetId: record.assetId ?? record.id, ...parsed };
  sessionModels.set(record.id, model);
  registerCustomModel({ id: record.id, label: record.label, ...parsed });
  sessionAssets.set(record.id, record);
  return model;
}

export async function loadSavedCustomAssets({ modelIds } = {}) {
  if (modelIds?.size === 0) return [];
  try {
    const records = await cachedSavedRecords();
    const loaded = [];
    for (const rec of records) {
      if (modelIds && !modelIds.has(rec.id)) continue;
      try {
        const cached = sessionModels.get(rec.id);
        if (!cached || cached.assetId !== (rec.assetId ?? rec.id)) {
          rememberParsedModel(rec, await parseGlbBuffer(rec.buffer.slice(0)));
        } else {
          sessionAssets.set(rec.id, rec);
          registerCustomModel({ id: rec.id, label: rec.label, template: cached.template, dragWidth: cached.dragWidth });
        }
        loaded.push({ id: rec.id, label: rec.label, asset: assetDescriptor(rec) });
      } catch (err) {
        console.warn('Skipping unreadable custom model', rec.id, err);
      }
    }
    return loaded;
  } catch (err) {
    console.warn('Could not load saved custom 3D assets', err);
    return [];
  }
}

export async function importCustomGlbFile(file, { uploadAsset } = {}) {
  if (file.size > MAX_GLB_BYTES) throw new Error('Choose a binary GLB model up to 20 MiB.');
  const buffer = await file.arrayBuffer();
  assertGlb(buffer);
  const parsed = await parseGlbBuffer(buffer.slice(0));
  const cleanName = file.name.replace(/\.(glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Custom 3D model';
  const id = nextId('custom');
  const asset = uploadAsset ? await uploadAsset(file) : null;
  if (uploadAsset && !asset?.id) throw new Error('Custom model upload did not return an asset ID.');
  const record = { id, label: cleanName, buffer, filename: file.name, assetId: asset?.id, url: asset?.url };
  rememberParsedModel(record, parsed);
  try {
    await cacheRecord(record);
  } catch (err) {
    console.warn('Custom model loaded in session but could not be cached in IndexedDB', err);
  }
  return { id, label: cleanName, asset: assetDescriptor(record) };
}

export async function loadHostedCustomAsset(descriptor, { resolveAsset } = {}) {
  const id = descriptor.modelId ?? descriptor.id;
  const assetId = descriptor.assetId ?? descriptor.id;
  if (typeof id !== 'string' || !id.startsWith('custom-')) throw new Error('Hosted model needs its original custom model ID.');
  const label = descriptor.label ?? descriptor.filename ?? 'Custom 3D model';
  const url = resolveAsset ? await resolveAsset(assetId) : descriptor.url;
  if (!url) throw new Error(`Model asset ${assetId} is missing. Re-upload its GLB.`);
  const parsedSession = sessionModels.get(id);
  if (parsedSession?.assetId === assetId) {
    const record = sessionAssets.get(id);
    registerCustomModel({ id, label, template: parsedSession.template, dragWidth: parsedSession.dragWidth });
    if (record) return { id, label, asset: assetDescriptor(record) };
  }
  const stored = (await cachedSavedRecords()).find(record => record.id === id && (record.assetId ?? record.id) === assetId);
  let record = stored;
  if (record) {
    rememberParsedModel(record, await parseGlbBuffer(record.buffer.slice(0)));
  } else {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load model asset ${assetId} (${response.status}). Re-upload its GLB.`);
    const buffer = await response.arrayBuffer();
    assertGlb(buffer);
    record = { id, label, buffer, filename: descriptor.filename, assetId, url };
    rememberParsedModel(record, await parseGlbBuffer(buffer.slice(0)));
    await cacheRecord(record);
  }
  return { id, label, asset: assetDescriptor(record) };
}

export async function readCustomAsset(assetId) {
  let record = [...sessionAssets.values()].find(rec => rec.id === assetId || rec.assetId === assetId);
  if (!record) record = (await savedRecords()).find(rec => rec.id === assetId || rec.assetId === assetId);
  if (!record) throw new Error(`Custom model asset ${assetId} is missing. Re-import its GLB.`);
  return new Blob([record.buffer], { type: 'model/gltf-binary' });
}

export async function migrateCustomAssets({ uploadAsset }) {
  if (typeof uploadAsset !== 'function') throw new Error('Asset upload is required to migrate custom models.');
  const records = new Map((await savedRecords()).map(rec => [rec.id, rec]));
  for (const [id, rec] of sessionAssets) records.set(id, rec);
  const assets = [];
  for (const rec of records.values()) {
    if (!rec.assetId) {
      const asset = await uploadAsset(new File([rec.buffer], rec.filename ?? `${rec.id}.glb`, { type: 'model/gltf-binary' }));
      if (!asset?.id) throw new Error(`Upload did not return an asset ID for ${rec.label}.`);
      rec.assetId = asset.id;
      rec.url = asset.url;
      await cacheRecord(rec);
    }
    assets.push(assetDescriptor(rec));
  }
  return assets;
}
