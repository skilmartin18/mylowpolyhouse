import { normalizeTerrainConfig } from './terrain-config.js';
import { migrateHouseElevation, validateStaticGeometry } from './static-geometry.js';

export const PROJECT_SCHEMA_VERSION = 2;
export const PROJECT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
export const ASSET_ID_PATTERN = /^sha256-[a-f0-9]{64}$/;
export const DEFAULT_PRESENTATION = Object.freeze({
  title: 'mylowpolyhouse',
  description: 'Your house, but smaller, and low-poly',
  showWeather: true,
  showElectricity: true,
});
export const TARGET_COLLECTIONS = Object.freeze({
  wall: 'walls', room: 'rooms', surface: 'surfaces', outbuilding: 'outbuildings',
  light: 'lights', model: 'models', slab: 'slabs', roof: 'roofs', camera: 'cameras',
});
const ENTITY_ID = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/;
const ROLES = new Set(['status', 'control', 'visual', 'timeseries', 'light', 'energy', 'energy-source']);
const SECRET_KEYS = /^(?:token|access_?token|refresh_?token|authorization|password|ha_?token|editor_?token|client_?secret|secret|hass|liveStates|states)$/i;

function requireValue(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { statusCode: 400, code: 'invalid_document' });
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function getProjectPresentation(document) {
  const presentation = document.presentation === undefined ? {} : document.presentation;
  requireValue(record(presentation), 'presentation must be an object');
  requireValue(Object.keys(presentation).every(key => Object.hasOwn(DEFAULT_PRESENTATION, key)), 'Unexpected presentation setting');
  for (const [field, limit] of [['title', 200], ['description', 1000]]) {
    if (presentation[field] !== undefined) requireValue(typeof presentation[field] === 'string' &&
      presentation[field].length <= limit, `Invalid presentation ${field} (maximum ${limit} characters)`);
  }
  for (const field of ['showWeather', 'showElectricity']) {
    if (presentation[field] !== undefined) requireValue(typeof presentation[field] === 'boolean', `Invalid presentation ${field}`);
  }
  return { ...DEFAULT_PRESENTATION, ...presentation };
}

function safeJson(value, path = 'project', depth = 0) {
  requireValue(depth <= 64, `${path}: nesting limit exceeded`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    requireValue(Number.isFinite(value), `${path}: number must be finite`);
    return;
  }
  requireValue(typeof value === 'object', `${path}: must contain only JSON data`);
  requireValue(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null,
    `${path}: must contain plain JSON objects`);
  for (const [key, child] of Object.entries(value)) {
    requireValue(!['__proto__', 'prototype', 'constructor'].includes(key), `${path}: unsafe key ${key}`);
    requireValue(!SECRET_KEYS.test(key), `${path}: credentials/live states must not be stored (${key})`);
    safeJson(child, `${path}.${key}`, depth + 1);
  }
}

export function projectTargets(layout) {
  const targets = [];
  for (const [kind, collection] of Object.entries(TARGET_COLLECTIONS)) {
    requireValue(layout[collection] === undefined || Array.isArray(layout[collection]), `layout.${collection} must be an array`);
    for (const object of layout[collection] ?? []) {
      requireValue(record(object), `Invalid ${kind} object`);
      targets.push({ kind, object });
      if (kind === 'wall' || kind === 'outbuilding') {
        requireValue(object.openings === undefined || object.openings === null || Array.isArray(object.openings), 'openings must be an array');
        for (const opening of object.openings ?? []) targets.push({ kind: 'opening', object: opening });
      }
    }
  }
  return targets;
}

export function validateProject(document) {
  safeJson(document);
  requireValue(record(document), 'Project must be an object');
  const fields = new Set(['schemaVersion', 'projectId', 'name', 'layout', 'bindings', 'weather', 'energy', 'assets', 'presentation']);
  requireValue(Object.keys(document).every(key => fields.has(key)), 'Unexpected project field; revision and session metadata belongs outside the document');
  requireValue(document.schemaVersion === 2, 'Unsupported project schemaVersion (expected 2)');
  requireValue(typeof document.projectId === 'string' && PROJECT_ID_PATTERN.test(document.projectId), 'Invalid projectId');
  requireValue(typeof document.name === 'string' && document.name.trim().length > 0 && document.name.length <= 200, 'Invalid project name');
  getProjectPresentation(document);
  const { layout } = document;
  requireValue(record(layout), 'Project layout must be an object');
  validateStaticGeometry(layout.staticGeometry);
  requireValue(layout.houseElevation === undefined || Number.isFinite(layout.houseElevation), 'Invalid house elevation');
  requireValue(!Object.hasOwn(layout, 'bindings'), 'layout.bindings must be migrated into project.bindings');
  requireValue(layout.version === undefined || layout.version === 1, 'Unsupported layout version');
  if (layout.terrainConfig !== undefined && layout.terrainConfig !== null) normalizeTerrainConfig(layout.terrainConfig);
  for (const collection of Object.values(TARGET_COLLECTIONS)) {
    requireValue(layout[collection] === undefined || Array.isArray(layout[collection]), `layout.${collection} must be an array`);
  }
  if (layout.defaultCameraId !== undefined) {
    requireValue(typeof layout.defaultCameraId === 'string' &&
      layout.cameras?.some(camera => camera?.id === layout.defaultCameraId), 'Invalid default camera');
  }
  for (const collection of ['walls', 'rooms', 'surfaces']) {
    requireValue(Array.isArray(layout[collection]), `layout.${collection} is required`);
  }
  const ids = new Set();
  const targets = new Set();
  for (const { kind, object } of projectTargets(layout)) {
    requireValue(record(object) && typeof object.id === 'string' && PROJECT_ID_PATTERN.test(object.id), `Invalid ${kind} object ID`);
    const key = `${kind}:${object.id}`;
    requireValue(!targets.has(key), `Duplicate target ${key}`);
    targets.add(key);
    if (object.openings !== undefined && object.openings !== null) requireValue(Array.isArray(object.openings), 'openings must be an array');
    for (const field of ['a', 'b']) {
      if (kind === 'wall') requireValue(Array.isArray(object[field]) && object[field].length === 2 && object[field].every(Number.isFinite), `Invalid wall ${field}`);
    }
    if (kind === 'opening') {
      for (const field of ['start', 'end']) if (object[field] !== undefined) requireValue(Number.isFinite(object[field]), `Invalid opening ${field}`);
      if (object.start !== undefined && object.end !== undefined) requireValue(object.start >= 0 && object.end <= 1 && object.start < object.end, 'Invalid opening interval');
      if (object.sill !== undefined || object.head !== undefined) requireValue(Number.isFinite(object.sill) && Number.isFinite(object.head) &&
        object.sill >= 0 && object.head > object.sill, 'Invalid opening sill/head');
    }
    const point = (value, dimensions = 2) => Array.isArray(value) && value.length === dimensions && value.every(Number.isFinite);
    if (kind === 'wall') requireValue(Math.hypot(object.a[0] - object.b[0], object.a[1] - object.b[1]) > 1e-8, 'Wall endpoints must differ');
    if (kind === 'room' || kind === 'light') requireValue(point(object.at), `Invalid ${kind} position`);
    if (kind === 'room') requireValue(typeof object.name === 'string', 'Invalid room name');
    if (kind === 'model') {
      requireValue(typeof object.kind === 'string' && object.kind.length > 0 && Number.isFinite(object.x) && Number.isFinite(object.z), 'Invalid model kind/position');
      if (object.scale !== undefined) requireValue(Number.isFinite(object.scale) && object.scale > 0, 'Invalid model scale');
    }
    if (kind === 'surface' || kind === 'slab') requireValue(Array.isArray(object.points) && object.points.length >= 3 && object.points.every(p => point(p)), `Invalid ${kind} polygon`);
    if (kind === 'outbuilding' || kind === 'roof') requireValue(point(object.boundsWorld, 4) &&
      object.boundsWorld[2] > object.boundsWorld[0] && object.boundsWorld[3] > object.boundsWorld[1], `Invalid ${kind} bounds`);
    if (kind === 'camera') requireValue(point(object.position, 3) && point(object.target, 3), 'Invalid camera position/target');
    for (const field of ['height', 'thickness']) {
      if (object[field] !== undefined && object[field] !== null) requireValue(Number.isFinite(object[field]) && object[field] > 0, `Invalid ${kind} ${field}`);
    }
  }
  requireValue(Array.isArray(document.bindings), 'bindings must be an array');
  const pairs = new Set();
  for (const binding of document.bindings) {
    requireValue(record(binding) && typeof binding.id === 'string' && PROJECT_ID_PATTERN.test(binding.id), 'Invalid binding ID');
    requireValue(!ids.has(binding.id), `Duplicate binding ID ${binding.id}`);
    ids.add(binding.id);
    const targetKey = `${binding.target?.kind}:${binding.target?.objectId}`;
    requireValue(targets.has(targetKey), `Missing binding target ${targetKey}`);
    requireValue(typeof binding.entityId === 'string' && ENTITY_ID.test(binding.entityId), 'Invalid binding entityId');
    const pair = `${targetKey}:${binding.entityId}`;
    requireValue(!pairs.has(pair), `Duplicate binding target/entity ${pair}`);
    pairs.add(pair);
    requireValue(binding.label === undefined || typeof binding.label === 'string', 'Invalid binding label');
    requireValue(binding.labelOffset === undefined || (Array.isArray(binding.labelOffset) &&
      binding.labelOffset.length === 2 && binding.labelOffset.every(Number.isFinite)), 'Invalid entity label offset');
    requireValue(Array.isArray(binding.roles) && binding.roles.length > 0 && binding.roles.every(role => ROLES.has(role)) &&
      new Set(binding.roles).size === binding.roles.length, 'Invalid binding roles');
    requireValue(binding.primary === undefined || typeof binding.primary === 'boolean', 'Invalid binding primary');
    requireValue(binding.effects === undefined || Array.isArray(binding.effects), 'Invalid binding effects');
    for (const effect of binding.effects ?? []) requireValue(record(effect) && typeof effect.type === 'string' &&
      (effect.priority === undefined || Number.isFinite(effect.priority)), 'Invalid binding effect');
  }
  requireValue(record(document.weather) && record(document.energy), 'weather and energy must be objects');
  requireValue(Array.isArray(document.assets), 'assets must be an array');
  const assets = new Set();
  for (const asset of document.assets) {
    requireValue(record(asset) && ASSET_ID_PATTERN.test(asset.id), 'Invalid asset ID');
    requireValue(!assets.has(asset.id), `Duplicate asset ${asset.id}`);
    assets.add(asset.id);
    requireValue(['model/gltf-binary', 'image/png', 'image/jpeg', 'image/webp'].includes(asset.mediaType), 'Unsupported asset mediaType');
    requireValue(Number.isSafeInteger(asset.size) && asset.size > 0, 'Invalid asset size');
    if (asset.sha256 !== undefined) requireValue(asset.sha256 === asset.id.replace(/^sha256-/, ''), 'Asset SHA256 does not match ID');
    if (asset.url !== undefined) requireValue(asset.url === `/api/assets/${asset.id}`, 'Asset URL must reference immutable hosted content');
  }
  return document;
}

function stableHash(value) {
  let hash = 2166136261;
  for (const character of JSON.stringify(value)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

function bindingDefaults(document) {
  if (Array.isArray(document.bindings)) {
    document.bindings = document.bindings.map(binding => ({
      label: '', primary: false, effects: [], ...binding,
    }));
  }
  return document;
}

function centralizeLayoutBindings(document) {
  const { layout } = document;
  if (!record(layout) || !Object.hasOwn(layout, 'bindings')) return document;
  requireValue(Array.isArray(layout.bindings), 'layout.bindings must be an array');
  requireValue(document.bindings === undefined || Array.isArray(document.bindings), 'bindings must be an array');
  const transported = layout.bindings;
  document.bindings = [...(document.bindings ?? [])];
  const keyFor = binding => {
    requireValue(record(binding) && Array.isArray(binding.roles), 'Invalid transported binding');
    requireValue(binding.effects === undefined || Array.isArray(binding.effects), 'Invalid binding effects');
    return `${binding.target?.kind}:${binding.target?.objectId}:${binding.entityId}`;
  };
  const central = new Map(document.bindings.map(binding => [keyFor(binding), binding]));
  for (const binding of transported) {
    const key = keyFor(binding);
    const existing = central.get(key);
    if (existing) {
      existing.roles = [...new Set([...existing.roles, ...binding.roles])];
      existing.effects = [...new Map([...(existing.effects ?? []), ...(binding.effects ?? [])]
        .map(effect => [JSON.stringify(effect), effect])).values()];
      for (const field of ['label', 'labelOffset', 'primary']) {
        if (existing[field] === undefined && binding[field] !== undefined) existing[field] = binding[field];
      }
    } else {
      document.bindings.push(binding);
      central.set(key, binding);
    }
  }
  delete layout.bindings;
  return document;
}

function migrationClone(input, depth = 0, ancestors = new Set()) {
  requireValue(depth <= 64 && !ancestors.has(input), 'Project has circular or excessively nested data');
  if (!record(input) && !Array.isArray(input)) return input;
  requireValue(Array.isArray(input) || [null, Object.prototype].includes(Object.getPrototypeOf(input)), 'Project must contain plain JSON objects');
  ancestors.add(input);
  const result = Array.isArray(input) ? [] : {};
  for (const [key, value] of Object.entries(input)) {
    requireValue(!['__proto__', 'prototype', 'constructor'].includes(key), `Unsafe key ${key}`);
    if (value !== undefined) result[key] = migrationClone(value, depth + 1, ancestors);
  }
  ancestors.delete(input);
  return result;
}

export function migrateProject(input, { projectId = 'default', name } = {}) {
  input = migrationClone(input);
  safeJson(input);
  requireValue(record(input), 'Project must be an object');
  if (input.layout) input.layout = migrateHouseElevation(input.layout);
  else input = migrateHouseElevation(input);
  if (input.schemaVersion !== undefined && input.schemaVersion !== 1 && input.schemaVersion !== 2) throw new Error('Unsupported project schemaVersion');
  if (input.schemaVersion === 2) return validateProject(bindingDefaults(centralizeLayoutBindings(structuredClone(input))));
  const legacy = structuredClone(input);
  const layout = legacy.layout ?? legacy;
  requireValue(layout.version === undefined || layout.version === 1, 'Unsupported layout version');
  const document = centralizeLayoutBindings({
    schemaVersion: 2, projectId: legacy.projectId ?? projectId,
    name: name ?? legacy.name ?? 'My house', layout,
    bindings: legacy.bindings ?? [], weather: legacy.weather ?? {}, energy: legacy.energy ?? {}, assets: legacy.assets ?? [],
    ...(legacy.presentation === undefined ? {} : { presentation: legacy.presentation }),
  });
  const used = new Set(projectTargets(layout).filter(target => target.object.id).map(target => `${target.kind}:${target.object.id}`));
  for (const { kind, object } of projectTargets(layout)) {
    if (!object.id) {
      const base = `${kind}-${stableHash(object)}`;
      let id = base;
      let suffix = 1;
      while (used.has(`${kind}:${id}`)) id = `${base}-${suffix++}`;
      object.id = id;
      used.add(`${kind}:${id}`);
    }
    if (object.haEntityId) {
      document.bindings.push({
        id: `binding-${stableHash([kind, object.id, object.haEntityId])}`,
        target: { kind, objectId: object.id }, entityId: object.haEntityId,
        roles: kind === 'light' ? ['status', 'control', 'visual', 'light'] : ['status', 'control', 'visual'],
      });
      delete object.haEntityId;
    }
  }
  const mappings = [
    { values: legacy.entityMappings ?? {}, kind: null },
    { values: legacy.light_mapping ?? legacy.lightMapping ?? {}, kind: 'light' },
    { values: legacy.room_sensors ?? legacy.roomSensors ?? {}, kind: 'room' },
  ];
  for (const { values, kind: targetKind } of mappings) for (const [label, entityId] of Object.entries(values)) {
    const matches = projectTargets(layout).filter(({ kind, object }) => (!targetKind || targetKind === kind) && (object.name === label || object.id === label));
    requireValue(matches.length === 1, `Legacy mapping "${label}" is missing or ambiguous; resolve it explicitly`);
    const { kind, object } = matches[0];
    document.bindings.push({ id: `binding-${stableHash([kind, object.id, entityId])}`,
      target: { kind, objectId: object.id }, entityId,
      roles: kind === 'light' ? ['status', 'control', 'visual', 'light'] : ['status', 'control', 'visual'] });
  }
  const merged = new Map();
  for (const binding of document.bindings) {
    const key = `${binding.target?.kind}:${binding.target?.objectId}:${binding.entityId}`;
    if (merged.has(key)) {
      const existing = merged.get(key);
      existing.roles = [...new Set([...existing.roles, ...binding.roles])];
    } else merged.set(key, binding);
  }
  document.bindings = [...merged.values()];
  delete layout.entityMappings;
  delete layout.light_mapping;
  delete layout.lightMapping;
  delete layout.room_sensors;
  delete layout.roomSensors;
  return validateProject(bindingDefaults(document));
}

/** Read-only v1 compatibility projection; full-fidelity exports use the v2 document. */
export function legacyPublishedLayout(document) {
  validateProject(document);
  const layout = structuredClone(document.layout);
  for (const { kind, object } of projectTargets(layout)) {
    if (kind !== 'model' && kind !== 'light') continue;
    delete object.haEntityId;
    const candidates = document.bindings.filter(binding => binding.target.kind === kind && binding.target.objectId === object.id);
    candidates.sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (candidates.length) object.haEntityId = candidates[0].entityId;
  }
  return layout;
}
