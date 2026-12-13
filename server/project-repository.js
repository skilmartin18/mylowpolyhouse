import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { ASSET_ID_PATTERN, PROJECT_ID_PATTERN, migrateProject, validateProject } from '../shared/project-document.js';

export class ProjectError extends Error {
  constructor(statusCode, code, message, details = {}) {
    super(message);
    Object.assign(this, { statusCode, code, details });
  }
}

const PROJECT_ID = PROJECT_ID_PATTERN;
const ASSET_ID = ASSET_ID_PATTERN;
const queues = new Map();

function serialized(key, operation) {
  const next = (queues.get(key) ?? Promise.resolve()).then(operation);
  const settled = next.catch(() => {});
  queues.set(key, settled);
  settled.then(() => { if (queues.get(key) === settled) queues.delete(key); });
  return next;
}

async function optionalJson(path) {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    if (value === null) throw new Error(`Invalid stored JSON at ${path}`);
    return value;
  }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function atomicFile(path, bytes) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(bytes); await file.sync(); }
    finally { await file.close(); }
    await rename(temporary, path);
    const directory = await open(dirname(path), 'r');
    try { await directory.sync(); }
    finally { await directory.close(); }
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function atomicJson(path, value) {
  await atomicFile(path, JSON.stringify(value));
}

function validId(id, pattern = PROJECT_ID, code = 'invalid_id') {
  if (typeof id !== 'string' || !pattern.test(id)) throw new ProjectError(400, code, 'Invalid ID');
  return id;
}

function validDocument(input, id) {
  try {
    validateProject(input);
    validId(input.projectId);
  } catch (error) {
    throw new ProjectError(400, 'invalid_document', error.message);
  }
  if (id !== undefined && input.projectId !== id) {
    throw new ProjectError(400, 'project_id_mismatch', 'Document projectId does not match route');
  }
  return structuredClone(input);
}

function contentType(bytes) {
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'glTF' &&
      bytes.readUInt32LE(4) === 2 && bytes.readUInt32LE(8) === bytes.length) return 'model/gltf-binary';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length) return 'image/webp';
  throw new ProjectError(415, 'unsupported_asset', 'Expected binary GLB, PNG, JPEG or WebP bytes');
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const assetId = bytes => `sha256-${sha256(bytes)}`;
// Monitoring preferences apply to both views without publishing or revising geometry.
const envelope = (record, published = false) => ({
  document: structuredClone({ ...(published ? record.published : record.draft), ...record.monitoring }),
  draftRevision: record.draftRevision,
  publishedRevision: record.publishedRevision,
});
const metadata = record => ({
  draftRevision: record.draftRevision, publishedRevision: record.publishedRevision,
  updatedAt: record.updatedAt, publishedAt: record.publishedAt,
});

export function createProjectRepository({
  dataDir = resolve('data'), revisionLimit, maxRevisions = revisionLimit ?? 20,
  maxAssetBytes = 25 * 1024 * 1024, maxProjects = 100,
  writeJson = atomicJson,
} = {}) {
  if (typeof dataDir !== 'string' || !dataDir) throw new TypeError('dataDir is required');
  for (const [name, value] of Object.entries({ maxRevisions, maxAssetBytes, maxProjects })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} must be a positive safe integer`);
  }
  if (typeof writeJson !== 'function') throw new TypeError('writeJson must be a function');
  const directory = resolve(dataDir);
  const root = join(directory, 'projects');
  const assetRoot = join(directory, 'assets');
  const pathFor = id => join(root, `${validId(id)}.json`);
  // The hook can fail a write or delegate to the supplied durable atomic writer.
  const persist = (path, value) => writeJson(path, value, atomicJson);
  let initialized = false;

  function initialRecord(document, published = false) {
    const now = new Date().toISOString();
    return {
      draft: document, published: published ? document : null,
      draftRevision: 1, publishedRevision: published ? 1 : 0, nextRevision: 2,
      updatedAt: now, publishedAt: published ? now : null,
      history: [{ revision: 1, draftRevision: 1, publishedRevision: published ? 1 : 0,
        action: published ? 'migrate' : 'create', createdAt: now, document }],
    };
  }

  async function initialize() {
    if (initialized) return;
    await mkdir(root, { recursive: true });
    await mkdir(assetRoot, { recursive: true });
    if (await optionalJson(pathFor('default')) === null) {
      const legacy = await optionalJson(join(directory, 'layout.json'));
      if (legacy !== null) {
        const document = validDocument(migrateProject(legacy, { projectId: 'default' }), 'default');
        if ((await projectFiles()).length >= maxProjects) throw new ProjectError(409, 'project_limit', 'Project limit reached');
        await persist(pathFor('default'), initialRecord(document, true));
      }
    }
    initialized = true;
  }
  const run = operation => serialized(directory, async () => { await initialize(); return operation(); });
  const projectFiles = async () => (await readdir(root)).filter(file => PROJECT_ID.test(file.slice(0, -5)) && file.endsWith('.json')).sort();

  async function getRecord(id) {
    const record = await optionalJson(pathFor(id));
    if (record === null) throw new ProjectError(404, 'project_not_found', 'Project not found');
    validDocument(record.draft, id);
    if (record.published !== null) validDocument(record.published, id);
    if (record.monitoring !== undefined) {
      if (!record.monitoring || typeof record.monitoring !== 'object' || Array.isArray(record.monitoring) ||
          Object.keys(record.monitoring).some(key => !['weather', 'energy'].includes(key))) {
        throw new Error(`Invalid stored monitoring configuration for ${id}`);
      }
      validDocument({ ...record.draft, ...record.monitoring }, id);
    }
    if (!Number.isSafeInteger(record.draftRevision) || record.draftRevision < 1 ||
        !Number.isSafeInteger(record.publishedRevision) || record.publishedRevision < 0 ||
        !Number.isSafeInteger(record.nextRevision) || record.nextRevision <= record.draftRevision ||
        record.publishedRevision > record.draftRevision || !Array.isArray(record.history) ||
        (record.published === null) !== (record.publishedRevision === 0)) {
      throw new Error(`Invalid stored project metadata for ${id}`);
    }
    return record;
  }

  function checkRevisions(record, draft, published, both = false) {
    const details = { draftRevision: record.draftRevision, publishedRevision: record.publishedRevision };
    if (draft === undefined || draft === null || (both && (published === undefined || published === null))) {
      throw new ProjectError(428, 'revision_required', 'Revision preconditions are required', details);
    }
    if (!Number.isSafeInteger(draft) || draft < 1 || (both && (!Number.isSafeInteger(published) || published < 0))) {
      throw new ProjectError(400, 'invalid_revision', 'Revision preconditions must be nonnegative integers', details);
    }
    if (draft !== record.draftRevision || (both && published !== record.publishedRevision)) {
      throw new ProjectError(412, 'revision_conflict', 'Project changed; reload before retrying', details);
    }
  }

  async function mutate(id, action, operation) {
    validId(id);
    return run(async () => {
      const record = await getRecord(id);
      const previous = { revision: record.draftRevision, draftRevision: record.draftRevision,
        publishedRevision: record.publishedRevision, createdAt: record.updatedAt, action, document: record.draft };
      await operation(record);
      record.updatedAt = new Date().toISOString();
      record.history.unshift(previous);
      record.history = record.history.slice(0, maxRevisions);
      await persist(pathFor(id), record);
      return envelope(record);
    });
  }

  async function readAsset(id) {
    validId(id, ASSET_ID, 'invalid_asset');
    let info = await optionalJson(join(assetRoot, `${id}.json`));
    let bytes;
    try { bytes = await readFile(join(assetRoot, id)); }
    catch (error) {
      if (error.code === 'ENOENT') throw new ProjectError(info === null ? 404 : 422, info === null ? 'asset_not_found' : 'corrupt_asset', `Missing asset bytes ${id}`);
      throw error;
    }
    // Earlier hosted uploads stored verified bytes without a metadata sidecar.
    const legacy = info === null;
    if (legacy) info = { id, sha256: sha256(bytes), size: bytes.length, contentType: null, name: '', url: `/api/assets/${id}` };
    if (assetId(bytes) !== id || info.id !== id || info.sha256 !== sha256(bytes) || info.size !== bytes.length ||
        bytes.length > maxAssetBytes) throw new ProjectError(422, 'corrupt_asset', `Asset integrity mismatch: ${id}`);
    let type;
    try { type = contentType(bytes); }
    catch (error) {
      if (error instanceof ProjectError) throw new ProjectError(422, 'corrupt_asset', `Invalid asset bytes: ${id}`);
      throw error;
    }
    if (legacy) info.contentType = type;
    else if (info.contentType !== type) throw new ProjectError(422, 'corrupt_asset', `Asset type mismatch: ${id}`);
    return { ...info, bytes };
  }

  async function validateAssets(document) {
    const declared = new Map(document.assets.map(asset => [asset.id, asset]));
    const references = [];
    if (document.layout.underlay?.assetId) references.push(document.layout.underlay.assetId);
    const underlay = document.layout.underlay;
    if ((underlay?.dataUrl || underlay?.filename || underlay?.assetUrl) && !underlay.assetId) {
      throw new ProjectError(422, 'missing_underlay_asset', 'Upload the reference image and add its immutable asset to the manifest before publishing');
    }
    for (const model of document.layout.models ?? []) {
      for (const key of ['assetId', 'customAssetId']) {
        if (!model[key]) continue;
        const mapped = document.assets.find(asset => asset.modelId === model[key]);
        references.push(mapped?.id ?? model[key]);
      }
      if (model.kind?.startsWith('custom-') && !model.assetId && !model.customAssetId) {
        const asset = document.assets.find(asset => asset.modelId === model.kind);
        if (!asset) throw new ProjectError(422, 'missing_model_asset', `Upload custom model ${model.kind} before publishing`);
        references.push(asset.id);
      }
    }
    for (const id of references) {
      if (!ASSET_ID.test(id) || !declared.has(id)) throw new ProjectError(422, 'undeclared_asset', `Unresolved project asset ${id}`);
    }
    for (const asset of document.assets) {
      let actual;
      try { actual = await readAsset(asset.id); }
      catch (error) {
        if (error instanceof ProjectError && error.statusCode === 404) throw new ProjectError(422, 'missing_asset', `Missing asset ${asset.id}`);
        throw error;
      }
      if (asset.sha256 !== undefined && asset.sha256 !== actual.sha256 ||
          asset.size !== actual.size || (asset.contentType ?? asset.mediaType) !== actual.contentType) {
        throw new ProjectError(422, 'asset_mismatch', `Asset metadata mismatch: ${asset.id}`);
      }
    }
  }

  const repository = {
    limits: { maxRevisions, revisionLimit: maxRevisions, maxAssetBytes, maxProjects },
    async list() {
      return run(async () => {
        const projects = [];
        for (const file of await projectFiles()) {
          const projectId = file.slice(0, -5);
          const record = await getRecord(projectId);
          projects.push({ projectId, name: record.draft.name, draftRevision: record.draftRevision,
            publishedRevision: record.publishedRevision, updatedAt: record.updatedAt });
        }
        return { projects };
      });
    },
    async create(input) {
      const document = validDocument(input);
      return run(async () => {
        if (await optionalJson(pathFor(document.projectId)) !== null) throw new ProjectError(409, 'project_exists', 'Project already exists');
        if ((await projectFiles()).length >= maxProjects) throw new ProjectError(409, 'project_limit', 'Project limit reached');
        const record = initialRecord(document);
        await persist(pathFor(document.projectId), record);
        return envelope(record);
      });
    },
    async get(id, { published = false } = {}) {
      validId(id);
      return run(async () => {
        const record = await getRecord(id);
        if (published && record.published === null) throw new ProjectError(404, 'not_published', 'Project has not been published');
        return envelope(record, published);
      });
    },
    async metadata(id) {
      validId(id);
      return run(async () => metadata(await getRecord(id)));
    },
    async configureMonitoring(id, settings) {
      validId(id);
      if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
          !Object.keys(settings).length || Object.keys(settings).some(key => !['weather', 'energy'].includes(key))) {
        throw new ProjectError(400, 'invalid_monitoring', 'Expected weather or energy configuration only');
      }
      return run(async () => {
        const record = await getRecord(id);
        const document = validDocument({ ...record.draft, ...settings }, id);
        const applied = Object.fromEntries(Object.keys(settings).map(key => [key, document[key]]));
        record.monitoring = { ...record.monitoring, ...applied };
        record.updatedAt = new Date().toISOString();
        await persist(pathFor(id), record);
        return structuredClone(applied);
      });
    },
    async saveDraft(id, input, expectedRevision) {
      validId(id);
      const document = validDocument(input, id);
      return mutate(id, 'save', record => {
        checkRevisions(record, expectedRevision);
        record.draft = document;
        record.draftRevision = record.nextRevision++;
      });
    },
    async publish(id, preconditions = {}) {
      if (!preconditions || typeof preconditions !== 'object' || Array.isArray(preconditions)) throw new ProjectError(400, 'invalid_revision', 'Expected revision precondition object');
      const { draftRevision, publishedRevision } = preconditions;
      return mutate(id, 'publish', async record => {
        checkRevisions(record, draftRevision, publishedRevision, true);
        validDocument(record.draft, id);
        await validateAssets(record.draft);
        record.published = record.draft;
        record.publishedRevision = record.draftRevision;
        record.publishedAt = new Date().toISOString();
      });
    },
    async discard(id, preconditions = {}) {
      if (!preconditions || typeof preconditions !== 'object' || Array.isArray(preconditions)) throw new ProjectError(400, 'invalid_revision', 'Expected revision precondition object');
      const { draftRevision, publishedRevision } = preconditions;
      return mutate(id, 'discard', record => {
        checkRevisions(record, draftRevision, publishedRevision, true);
        record.draft = record.published ?? migrateProject({
          version: 1, scratch: true, walls: [], rooms: [], surfaces: [],
        }, { projectId: id, name: record.draft.name });
        record.draftRevision = record.nextRevision++;
      });
    },
    async revisions(id) {
      validId(id);
      return run(async () => ({
        revisions: (await getRecord(id)).history.map(({ document, ...info }) => info),
      }));
    },
    async putAsset(input, { contentType: declaredType, name = '' } = {}) {
      if (!(input instanceof Uint8Array)) throw new ProjectError(400, 'invalid_asset_data', 'Expected raw asset bytes');
      const bytes = Buffer.from(input);
      if (!bytes.length || bytes.length > maxAssetBytes) throw new ProjectError(413, 'asset_size', `Asset must be 1..${maxAssetBytes} bytes`);
      const type = contentType(bytes);
      if (declaredType !== type) throw new ProjectError(415, 'asset_type_mismatch', 'Content-Type does not match asset bytes');
      if (typeof name !== 'string' || name.length > 200) throw new ProjectError(400, 'invalid_asset_name', 'Asset name must be at most 200 characters');
      const id = assetId(bytes);
      const info = { id, sha256: sha256(bytes), contentType: type, size: bytes.length, name, url: `/api/assets/${id}` };
      return run(async () => {
        const metadataPath = join(assetRoot, `${id}.json`);
        const existing = await optionalJson(metadataPath);
        if (existing !== null) {
          const { bytes: stored, ...metadata } = await readAsset(id);
          return metadata;
        }
        const bytesPath = join(assetRoot, id);
        await atomicFile(bytesPath, bytes);
        // Metadata is the visibility marker. Never remove bytes if the rename already committed.
        try { await persist(metadataPath, info); }
        catch (error) {
          if (await optionalJson(metadataPath) === null) {
            await unlink(bytesPath).catch(cleanupError => { if (cleanupError.code !== 'ENOENT') throw cleanupError; });
          }
          throw error;
        }
        return info;
      });
    },
    async getAsset(id) {
      validId(id, ASSET_ID, 'invalid_asset');
      return run(async () => {
        const { bytes, contentType } = await readAsset(id);
        return { bytes, contentType };
      });
    },
    async health() {
      return run(async () => {
        const files = await projectFiles();
        const record = files.includes('default.json') ? await getRecord('default') : null;
        return { projectCount: files.length, draftRevision: record?.draftRevision ?? 0,
          publishedRevision: record?.publishedRevision ?? 0, limits: { maxRevisions, maxAssetBytes, maxProjects } };
      });
    },
  };
  repository.load = repository.get;
  repository.save = repository.saveDraft;
  repository.uploadAsset = async (input, options = {}) => {
    const asset = await repository.putAsset(input, { ...options, contentType: options.contentType ?? options.mediaType });
    return { ...asset, mediaType: asset.contentType };
  };
  repository.readAsset = id => run(async () => {
    const asset = await readAsset(id);
    return { ...asset, mediaType: asset.contentType };
  });
  return repository;
}
