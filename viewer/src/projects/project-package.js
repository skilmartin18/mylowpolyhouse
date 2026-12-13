import { ASSET_ID_PATTERN, migrateProject, validateProject } from '../../../shared/project-document.js';
import { snapshotTerrainConfig } from '../scene/default-terrain.js';
import { normalizeTerrainConfig } from '../../../shared/terrain-config.js';

const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
const MAX_ASSET_BYTES = 25 * 1024 * 1024;

async function hashId(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return `sha256-${Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')}`;
}

function encode(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(data) {
  if (typeof data !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) throw new Error('Invalid asset base64');
  const binary = atob(data);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function verify(asset, bytes) {
  if (!ASSET_ID_PATTERN.test(asset.id) || bytes.byteLength !== asset.size || bytes.byteLength > MAX_ASSET_BYTES) throw new Error(`Invalid asset size: ${asset.id}`);
  if ((await hashId(bytes)).slice(7) !== asset.id.replace(/^sha256-/, '')) throw new Error(`Asset hash mismatch: ${asset.id}`);
}

export async function exportProjectPackage(document, { getAsset } = {}) {
  validateProject(document);
  const project = structuredClone(document);
  project.layout.terrainConfig = snapshotTerrainConfig(project.layout.terrainConfig);
  const assets = [];
  let total = 0;
  for (const asset of document.assets) {
    const bytes = await getAsset(asset.id);
    total += bytes.byteLength;
    if (total > MAX_PACKAGE_BYTES) throw new Error('Project package exceeds size limit');
    await verify(asset, bytes);
    assets.push({ id: asset.id, filename: asset.name ?? asset.filename ?? asset.id,
      mimeType: asset.mediaType, base64: encode(bytes) });
  }
  const pack = { format: 'mylowpolyhouse-project', version: 1, project, assets };
  if (JSON.stringify(pack).length > MAX_PACKAGE_BYTES * 1.4) throw new Error('Project package exceeds size limit');
  return pack;
}

export async function importProjectPackage(input, { api, projectId, name } = {}) {
  const serialized = typeof input === 'string' ? input : JSON.stringify(input);
  if (serialized.length > MAX_PACKAGE_BYTES * 1.4) throw new Error('Project package exceeds size limit');
  const pack = typeof input === 'string' ? JSON.parse(input) : structuredClone(input);
  if (pack.format !== 'mylowpolyhouse-project' || pack.version !== 1 || !Array.isArray(pack.assets)) throw new Error('Unsupported project package');
  const document = migrateProject(pack.project ?? pack.document);
  if (projectId !== undefined) document.projectId = projectId;
  if (name !== undefined) document.name = name;
  validateProject(document);
  if (document.layout.terrainConfig !== undefined && document.layout.terrainConfig !== null) {
    document.layout.terrainConfig = normalizeTerrainConfig(document.layout.terrainConfig);
  }
  if (pack.assets.length !== document.assets.length) throw new Error('Package asset manifest does not match document');
  const decoded = new Map();
  let total = 0;
  for (const entry of pack.assets) {
    if (decoded.has(entry.id)) throw new Error(`Duplicate package asset ${entry.id}`);
    const asset = document.assets.find(asset => asset.id === entry.id);
    if (!asset) throw new Error(`Undeclared package asset ${entry.id}`);
    if (entry.mimeType !== undefined && entry.mimeType !== asset.mediaType) throw new Error(`Package asset type mismatch: ${entry.id}`);
    const bytes = decode(entry.base64 ?? entry.data);
    total += bytes.byteLength;
    if (total > MAX_PACKAGE_BYTES) throw new Error('Project package exceeds size limit');
    await verify(asset, bytes);
    decoded.set(entry.id, bytes);
  }
  // Validate all bytes before uploading or creating any authoritative document.
  for (const asset of document.assets) {
    const uploaded = await api.uploadAsset(decoded.get(asset.id), asset);
    if (uploaded.id !== asset.id) throw new Error(`Uploaded asset ID mismatch: ${asset.id}`);
  }
  return api.create(document);
}
