import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { validateLayout } from '../editor/editor-state.js';
import { renderScene } from '../scene/scene-renderer.js';
import { snapshotTerrainConfig } from '../scene/default-terrain.js';

const PROJECTS_KEY = 'house-model.projects.v1';
const PACKAGE_FORMAT = 'mylowpolyhouse-project';
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024;
const MAX_ASSET_BYTES = 20 * 1024 * 1024;
const ASSET_TYPES = new Set(['model/gltf-binary', 'image/png', 'image/jpeg', 'image/webp']);

function assetManifest(project) {
  const manifests = [project.assets, project.layout?.assets].filter(value => value !== undefined);
  if (manifests.some(value => !Array.isArray(value))) throw new Error('Project assets must be an array.');
  const entries = new Map();
  for (const asset of manifests.flat()) {
    if (!asset || typeof asset.id !== 'string' || !asset.id) throw new Error('Invalid project asset reference.');
    entries.set(asset.id, { ...entries.get(asset.id), ...asset });
  }
  const ancestors = new Set();
  let scanned = 0;
  function collect(value, depth = 0) {
    if (!value || typeof value !== 'object') return;
    if (depth > 64 || ++scanned > 100000 || ancestors.has(value)) throw new Error('Project nesting or object count exceeds the allowed size.');
    ancestors.add(value);
    if (typeof value.assetId === 'string' && value.assetId && !entries.has(value.assetId)) {
      entries.set(value.assetId, { id: value.assetId, filename: value.filename });
    }
    for (const child of Object.values(value)) collect(child, depth + 1);
    ancestors.delete(value);
  }
  collect(project);
  for (const model of project.layout?.models ?? []) {
    if (model.kind.startsWith('custom-') && ![...entries.values()].some(asset => asset.modelId === model.kind)) {
      entries.set(model.kind, { id: model.kind, modelId: model.kind, label: model.name, filename: `${model.kind}.glb`, mimeType: 'model/gltf-binary' });
    }
  }
  if (entries.size > 64) throw new Error('Portable projects support at most 64 assets.');
  return [...entries.values()];
}

function encodeBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
}

function decodeBytes(base64) {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(MAX_ASSET_BYTES / 3) * 4 ||
      base64.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
    throw new Error('Invalid or oversized portable asset encoding.');
  }
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}

export async function exportPortableProject(project, { readAsset, maxBytes = MAX_PACKAGE_BYTES } = {}) {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new Error('Portable project size limit must be positive.');
  if (!project?.layout) throw new Error('A project with a layout is required.');
  const copy = structuredClone(project);
  copy.layout = validateLayout(copy.layout);
  copy.layout.terrainConfig = snapshotTerrainConfig(copy.layout.terrainConfig);
  const manifest = assetManifest(copy);
  if (manifest.length && typeof readAsset !== 'function') throw new Error('Asset reader is required to export a portable project.');
  const assets = [];
  let total = 0;
  for (const entry of manifest) {
    const source = await readAsset(entry.id);
    const bytes = source instanceof Blob ? new Uint8Array(await source.arrayBuffer())
      : source instanceof ArrayBuffer ? new Uint8Array(source) : source;
    if (!(bytes instanceof Uint8Array)) throw new Error(`Could not read project asset ${entry.id}.`);
    const mimeType = entry.mediaType ?? entry.mimeType ?? ((source instanceof Blob ? source.type : '') || (entry.modelId ? 'model/gltf-binary' : ''));
    if (!ASSET_TYPES.has(mimeType)) throw new Error(`Unsupported type for asset ${entry.id}.`);
    total += bytes.byteLength;
    if (!bytes.byteLength || bytes.byteLength > MAX_ASSET_BYTES || total > Math.min(maxBytes, MAX_PACKAGE_BYTES)) {
      throw new Error('Portable project assets exceed the allowed size.');
    }
    entry.mediaType = mimeType;
    entry.size = bytes.byteLength;
    assets.push({ id: entry.id, filename: entry.filename ?? entry.id, mimeType, base64: encodeBytes(bytes) });
  }
  copy.assets = manifest;
  const result = { format: PACKAGE_FORMAT, version: 1, project: copy, assets };
  if (JSON.stringify(result).length > Math.ceil(Math.min(maxBytes, MAX_PACKAGE_BYTES) * 4 / 3) + 2 * 1024 * 1024) {
    throw new Error('Portable project document exceeds the allowed size.');
  }
  return result;
}

export async function importPortableProject(input, { uploadAsset, maxBytes = MAX_PACKAGE_BYTES } = {}) {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new Error('Portable project size limit must be positive.');
  const limit = Math.min(maxBytes, MAX_PACKAGE_BYTES);
  if (typeof input === 'string' && input.length > Math.ceil(limit * 4 / 3) + 2 * 1024 * 1024) {
    throw new Error('Portable project document exceeds the allowed size.');
  }
  const data = typeof input === 'string' ? JSON.parse(input) : structuredClone(input);
  if (data?.format !== PACKAGE_FORMAT || data.version !== 1 || !data.project?.layout ||
      !Array.isArray(data.assets) || data.assets.length > 64) throw new Error('Invalid portable project package.');
  const project = data.project;
  project.layout = validateLayout(project.layout);
  const manifest = assetManifest(project);
  const decoded = new Map();
  let total = 0;
  for (const asset of data.assets) {
    if (!asset || typeof asset.id !== 'string' || !asset.id || decoded.has(asset.id) ||
        !ASSET_TYPES.has(asset.mimeType)) throw new Error('Invalid or duplicate portable asset.');
    const bytes = decodeBytes(asset.base64);
    total += bytes.byteLength;
    if (!bytes.byteLength || bytes.byteLength > MAX_ASSET_BYTES || total > limit) throw new Error('Portable project assets exceed the allowed size.');
    decoded.set(asset.id, { ...asset, bytes });
  }
  for (const entry of manifest) {
    if (!decoded.has(entry.id)) throw new Error(`Portable project is missing asset ${entry.id}. Re-export with its asset bytes.`);
    const asset = decoded.get(entry.id);
    if ((entry.mediaType ?? entry.mimeType ?? asset.mimeType) !== asset.mimeType ||
        (entry.size !== undefined && entry.size !== asset.bytes.byteLength)) {
      throw new Error(`Portable asset ${entry.id} does not match its manifest.`);
    }
  }
  if (decoded.size !== manifest.length) throw new Error('Portable project contains undeclared assets.');
  if (decoded.size && typeof uploadAsset !== 'function') throw new Error('Asset upload is required to import a portable project.');
  const mapping = new Map();
  for (const [id, asset] of decoded) {
    const uploaded = await uploadAsset(new File([asset.bytes], asset.filename ?? id, { type: asset.mimeType }));
    if (!uploaded?.id) throw new Error(`Upload did not return an asset ID for ${id}.`);
    mapping.set(id, {
      ...uploaded, mediaType: uploaded.mediaType ?? asset.mimeType,
      size: uploaded.size ?? asset.bytes.byteLength,
    });
  }
  function rewrite(value) {
    if (!value || typeof value !== 'object') return;
    if (mapping.has(value.assetId)) {
      const asset = mapping.get(value.assetId);
      value.assetId = asset.id;
      value.assetUrl = asset.url ?? null;
    }
    if (Array.isArray(value.assets)) {
      value.assets = value.assets.map(entry => {
        const asset = mapping.get(entry.id);
        if (!asset) return entry;
        const updated = {
          ...entry, id: asset.id, mediaType: asset.mediaType, size: asset.size,
          ...(entry.mimeType ? { mimeType: asset.mediaType } : {}),
          ...(entry.assetId ? { assetId: asset.id } : {}),
          ...(asset.url ? { url: asset.url } : {}),
        };
        if (!asset.url) delete updated.url;
        return updated;
      });
    }
    for (const child of Object.values(value)) rewrite(child);
  }
  project.assets = manifest;
  rewrite(project);
  return project;
}

export function listProjects(storage) {
  try {
    const raw = storage?.getItem(PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveProject(storage, { id = null, name, layout }) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) throw new Error('Project name is required.');
  const projects = listProjects(storage);
  const now = new Date().toISOString();
  let entry;
  if (id) {
    entry = projects.find(p => p.id === id);
    if (entry) {
      entry.name = trimmed;
      entry.layout = structuredClone(layout);
      entry.updatedAt = now;
    }
  }
  if (!entry) {
    entry = {
      id: `proj-${Date.now().toString(36)}`,
      name: trimmed,
      layout: structuredClone(layout),
      updatedAt: now,
    };
    projects.unshift(entry);
  }
  storage.setItem(PROJECTS_KEY, JSON.stringify(projects));
  return entry;
}

export function deleteProject(storage, id) {
  const projects = listProjects(storage).filter(p => p.id !== id);
  storage.setItem(PROJECTS_KEY, JSON.stringify(projects));
  return projects;
}

export function exportSceneToGlb(rootObject) {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      rootObject,
      result => {
        if (result instanceof ArrayBuffer) {
          resolve(new Blob([result], { type: 'model/gltf-binary' }));
        } else {
          resolve(new Blob([JSON.stringify(result)], { type: 'application/json' }));
        }
      },
      reject,
      { binary: true },
    );
  });
}

export function captureCanvasPng(renderer, scene, camera) {
  renderScene(renderer, scene, camera);
  return renderer.domElement.toDataURL('image/png');
}
