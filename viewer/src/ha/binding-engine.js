import { describeEntity, ENTITY_ID_PATTERN, normalizeEntityStates } from './domain-adapters.js';

export const TARGET_KINDS = Object.freeze(['model', 'light', 'room', 'wall', 'opening', 'outbuilding', 'surface', 'slab', 'roof', 'camera']);
export const BINDING_ROLES = Object.freeze(['status', 'control', 'visual', 'timeseries']);
// Keep older saved associations readable without offering retired roles in the editor.
const acceptedRoles = new Set([...BINDING_ROLES, 'light', 'energy', 'energy-source']);

const targetKey = target => `${target.kind}:${target.objectId}`;
const sameTarget = (a, b) => a?.kind === b?.kind && a?.objectId === b?.objectId;
const compareStable = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function resolveTarget(project, target) {
  if (!TARGET_KINDS.includes(target?.kind) || typeof target.objectId !== 'string') return null;
  const layout = project.layout ?? project;
  if (target.kind === 'opening') {
    return (layout.walls ?? []).flatMap(wall => wall.openings ?? []).find(item => item.id === target.objectId)
      ?? (layout.outbuildings ?? []).flatMap(building => building.openings ?? []).find(item => item.id === target.objectId)
      ?? (layout.openings ?? []).find(item => item.id === target.objectId) ?? null;
  }
  return (layout[`${target.kind}s`] ?? []).find(item => item.id === target.objectId) ?? null;
}

export function validateBinding(binding) {
  const errors = [];
  if (typeof binding?.id !== 'string' || !binding.id.trim()) errors.push('Binding needs a stable ID');
  if (!TARGET_KINDS.includes(binding?.target?.kind)) errors.push('Unsupported target kind');
  if (typeof binding?.target?.objectId !== 'string' || !binding.target.objectId.trim()) errors.push('Target needs a stable object ID');
  if (!ENTITY_ID_PATTERN.test(binding?.entityId ?? '')) errors.push('Enter a valid domain.object_id entity ID');
  if (binding?.label != null && typeof binding.label !== 'string') errors.push('Label must be text');
  if (binding?.labelOffset !== undefined && (!Array.isArray(binding.labelOffset) ||
      binding.labelOffset.length !== 2 || !binding.labelOffset.every(Number.isFinite))) errors.push('Label offset must contain two finite coordinates');
  if (!Array.isArray(binding?.roles) || binding.roles.some(role => !acceptedRoles.has(role))) errors.push('Unsupported binding roles');
  if (typeof binding?.primary !== 'boolean') errors.push('Primary must be a boolean');
  if (!Array.isArray(binding?.effects)) errors.push('Effects must be an array');
  else for (const effect of binding.effects) {
    if (!['emissive', 'visibility', 'lightIntensity'].includes(effect?.type)) errors.push('Unsupported effect type');
    if (effect?.priority != null && !Number.isFinite(effect.priority)) errors.push('Effect priority must be finite');
    if (effect?.when != null && !['active', 'inactive', 'always', 'above', 'below', 'state'].includes(effect.when)) errors.push('Unsupported effect rule');
    if (['above', 'below'].includes(effect?.when) && !Number.isFinite(effect.threshold)) errors.push('Threshold must be finite');
    if (effect?.when === 'state' && typeof effect.state !== 'string') errors.push('State rule needs a state');
    if (effect?.intensity != null && (!Number.isFinite(effect.intensity) || effect.intensity < 0)) errors.push('Intensity must be nonnegative');
    if (effect?.type === 'lightIntensity' && effect.intensity > 1) errors.push('Light intensity must be between 0 and 1');
    if (effect?.color != null && (!Number.isInteger(effect.color) || effect.color < 0 || effect.color > 0xffffff)) errors.push('Color must be an RGB integer');
    if (effect?.value != null && typeof effect.value !== 'boolean') errors.push('Visibility value must be boolean');
  }
  return errors;
}

export function getTargetBindings(project, target) {
  return (project.bindings ?? []).filter(binding => sameTarget(binding.target, target));
}

function assertValid(project, binding, exceptId) {
  const errors = validateBinding(binding);
  if (!resolveTarget(project, binding.target)) errors.push('Target object does not exist');
  if ((project.bindings ?? []).some(item => item.id !== exceptId && item.id === binding.id)) errors.push('Binding ID already exists');
  if ((project.bindings ?? []).some(item => item.id !== exceptId && sameTarget(item.target, binding.target) && item.entityId === binding.entityId)) {
    errors.push('Entity is already associated with this object; edit its roles instead');
  }
  if (errors.length) throw new Error(errors.join('; '));
}

function replaceBinding(project, binding, exceptId) {
  assertValid(project, binding, exceptId);
  const copy = structuredClone(binding);
  const bindings = (project.bindings ?? []).map(item => item.id === exceptId ? copy
    : copy.primary && sameTarget(item.target, copy.target) ? { ...item, primary: false } : item);
  if (!exceptId) bindings.push(copy);
  return { ...project, bindings };
}

export function addBinding(project, binding) {
  const next = { label: '', roles: ['status'], primary: false, effects: [], ...binding };
  const errors = validateBinding(next);
  if (errors.length) throw new Error(errors.join('; '));
  const existing = getTargetBindings(project, next.target).find(item => item.entityId === next.entityId);
  if (existing) {
    if ((project.bindings ?? []).some(item => item.id === next.id && item.id !== existing.id)) throw new Error('Binding ID already exists');
    return updateBinding(project, existing.id, {
      roles: [...new Set([...existing.roles, ...next.roles])],
      primary: existing.primary || next.primary,
      effects: [...new Map([...existing.effects, ...next.effects].map(effect => [JSON.stringify(effect), effect])).values()],
    });
  }
  return replaceBinding(project, next);
}

export function updateBinding(project, id, patch) {
  const previous = (project.bindings ?? []).find(binding => binding.id === id);
  if (!previous) throw new Error(`Binding not found: ${id}`);
  if (patch.id != null && patch.id !== id) throw new Error('Binding IDs cannot be changed');
  return replaceBinding(project, { ...previous, ...patch, id }, id);
}

export function removeBinding(project, id) {
  if (!(project.bindings ?? []).some(binding => binding.id === id)) throw new Error(`Binding not found: ${id}`);
  return { ...project, bindings: project.bindings.filter(binding => binding.id !== id) };
}

export function pruneBindings(project) {
  return { ...project, bindings: (project.bindings ?? []).filter(binding => resolveTarget(project, binding.target)) };
}

export function collectBindingEntityIds(project) {
  return [...new Set((project.bindings ?? []).map(binding => binding.entityId))].sort();
}

export function migrateLegacyBindings(project, mappings = {}) {
  let result = { ...project, bindings: structuredClone(project.bindings ?? []) };
  const warnings = [];
  const insert = (target, entityId) => {
    if (getTargetBindings(result, target).some(binding => binding.entityId === entityId)) return;
    const id = `legacy:${targetKey(target)}:${entityId}`;
    try {
      result = addBinding(result, { id, target, entityId, primary: getTargetBindings(result, target).length === 0,
        roles: target.kind === 'light' ? ['status', 'control', 'visual', 'light'] : ['status', 'control'] });
    } catch (error) {
      warnings.push({ target, entityId, message: error.message });
    }
  };
  for (const kind of TARGET_KINDS) {
    const layout = project.layout ?? project;
    const objects = kind === 'opening' ? [...(layout.openings ?? []), ...(layout.walls ?? []).flatMap(wall => wall.openings ?? []),
      ...(layout.outbuildings ?? []).flatMap(building => building.openings ?? [])]
      : layout[`${kind}s`] ?? [];
    for (const object of objects) {
      if (object.haEntityId) insert({ kind, objectId: object.id }, object.haEntityId);
    }
    const named = mappings[kind] ?? mappings[`${kind}s`] ?? (kind === 'room' ? mappings.room_sensors : null) ?? {};
    for (const [name, entityId] of Object.entries(named)) {
      const candidates = objects.filter(object => object.name === name || object.label === name);
      if (candidates.length !== 1) {
        warnings.push({ kind, name, entityId, message: candidates.length ? 'Ambiguous legacy name; select a target' : 'Legacy target not found' });
      } else insert({ kind, objectId: candidates[0].id }, entityId);
    }
  }
  for (const [name, entityId] of Object.entries(mappings.graphics ?? {})) {
    warnings.push({ name, entityId, message: 'Legacy graphic requires an explicit stable target and visibility rule' });
  }
  return { project: result, warnings };
}

function matches(effect, details) {
  if (details.availability !== 'available') return false;
  switch (effect.when ?? 'active') {
    case 'active': return details.active === true;
    case 'inactive': return details.active === false;
    case 'always': return true;
    case 'state': return String(details.state) === effect.state;
    case 'above': case 'below': {
      const number = details.powerWatts ?? (details.state === '' ? NaN : Number(details.state));
      return Number.isFinite(number) && (effect.when === 'above' ? number > effect.threshold : number < effect.threshold);
    }
    default: return false;
  }
}

export function resolveBindingEffects(project, entityStates, { connected = true } = {}) {
  const states = normalizeEntityStates(entityStates);
  const groups = new Map();
  for (const binding of project.bindings ?? []) {
    if (!resolveTarget(project, binding.target)) continue;
    const key = targetKey(binding.target);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(binding);
  }
  return [...groups.entries()].sort(([a], [b]) => compareStable(a, b)).map(([, bindings]) => {
    bindings.sort((a, b) => compareStable(a.id, b.id));
    const badges = bindings.map(binding => ({ bindingId: binding.id, label: binding.label,
      ...describeEntity(connected ? states[binding.entityId] : null, binding.entityId) }));
    const primaryBinding = bindings.find(binding => binding.primary) ?? bindings[0];
    const candidates = bindings.flatMap(binding => {
      if (!binding.roles.includes('visual')) return [];
      const details = badges.find(badge => badge.bindingId === binding.id);
      const effects = binding.effects;
      return effects.map((effect, index) => ({ binding, effect, index, details }));
    }).sort((a, b) => (b.effect.priority ?? 0) - (a.effect.priority ?? 0)
      || compareStable(a.binding.id, b.binding.id) || a.index - b.index);
    const winner = type => candidates.find(candidate => candidate.effect.type === type && matches(candidate.effect, candidate.details));
    const emissive = winner('emissive');
    const visibility = winner('visibility');
    const activity = bindings.find(binding => binding.target.kind === 'model' && binding.roles.includes('visual')
      && !binding.effects.length && badges.find(badge => badge.bindingId === binding.id)?.active === true);
    const light = bindings.find(binding => binding.roles.includes('light') && binding.entityId.startsWith('light.'));
    const lightState = light && connected ? states[light.entityId] : null;
    const lightDetails = describeEntity(lightState, light?.entityId ?? '');
    const intensity = winner('lightIntensity');
    return {
      target: { ...bindings[0].target }, badges,
      primary: badges.find(badge => badge.bindingId === primaryBinding.id),
      emissive: emissive ? { color: emissive.effect.color ?? 0xffd670, intensity: emissive.effect.intensity ?? 1 } : null,
      activityLight: activity ? { color: 0xffd670 } : null,
      visibility: visibility ? visibility.effect.value ?? true : null,
      lightIntensity: intensity ? intensity.effect.intensity ?? 1
        : lightDetails.availability !== 'available' ? null
          : lightDetails.active ? Math.max(0, Math.min(1, (lightState.attributes?.brightness ?? 255) / 255)) : 0,
    };
  });
}

export function createEffectApplicator() {
  const originals = new Map();
  const last = new Map();
  function restore(object) {
    const original = originals.get(object);
    if (!original) return;
    object.visible = original.visible;
    if (original.intensity != null) object.intensity = original.intensity;
    for (const { light, intensity } of original.lights) light.intensity = intensity;
    for (const entry of original.meshes) {
      entry.mesh.material = entry.material;
      for (const material of entry.clones) material.dispose();
    }
    originals.delete(object);
    last.delete(object);
  }
  function apply(object, effects, { recursive = true } = {}) {
    if (!effects || (effects.emissive == null && effects.visibility == null && effects.lightIntensity == null)) {
      restore(object);
      return;
    }
    const signature = JSON.stringify([effects.emissive, effects.visibility, effects.lightIntensity]);
    if (last.get(object) === signature) return;
    if (!originals.has(object)) {
      const meshes = [];
      const lights = [];
      const capture = mesh => {
        if (mesh.isLight && Number.isFinite(mesh.intensity)) lights.push({ light: mesh, intensity: mesh.intensity });
        if (!mesh.material) return;
        const material = mesh.material;
        const clones = (Array.isArray(material) ? material : [material]).map(item => item.clone());
        mesh.material = Array.isArray(material) ? clones : clones[0];
        meshes.push({ mesh, material, clones });
      };
      if (recursive && object.traverse) object.traverse(capture);
      else capture(object);
      originals.set(object, { visible: object.visible, intensity: object.intensity, meshes, lights });
    }
    const original = originals.get(object);
    // Compose against the captured layer state, never force a hidden layer visible.
    object.visible = original.visible && (effects.visibility ?? true);
    if (original.intensity != null) object.intensity = effects.lightIntensity == null ? original.intensity : original.intensity * effects.lightIntensity;
    for (const { light, intensity } of original.lights) {
      light.intensity = effects.lightIntensity == null ? intensity : intensity * effects.lightIntensity;
    }
    for (const entry of original.meshes) {
      const source = Array.isArray(entry.material) ? entry.material : [entry.material];
      entry.clones.forEach((material, index) => {
        if (!material.emissive) return;
        material.emissive.copy(source[index].emissive);
        material.emissiveIntensity = source[index].emissiveIntensity;
        if (effects.emissive) {
          material.emissive.setHex(effects.emissive.color);
          material.emissiveIntensity = effects.emissive.intensity;
        }
      });
    }
    last.set(object, signature);
  }
  return { apply, restore, dispose() { for (const object of [...originals.keys()]) restore(object); } };
}

const modelEffects = new WeakMap();

function objectTarget(object) {
  const data = object.userData ?? {};
  const kind = data.editorType;
  if (TARGET_KINDS.includes(kind) && typeof data[`${kind}Id`] === 'string') {
    return { kind, objectId: data[`${kind}Id`] };
  }
  // Opening meshes may also carry their enclosing wall/building ID.
  for (const kind of ['opening', ...TARGET_KINDS.filter(kind => kind !== 'opening')]) {
    if (typeof data[`${kind}Id`] === 'string') return { kind, objectId: data[`${kind}Id`] };
  }
  return null;
}

function restoreManagedLight(snapshot) {
  snapshot.entry.light.intensity = snapshot.intensity;
  snapshot.entry.light.visible = snapshot.visible;
  snapshot.material.emissiveIntensity = snapshot.emissiveIntensity;
}

export function restoreBindingEffects(model) {
  const context = modelEffects.get(model);
  if (!context) return;
  context.applicator.dispose();
  for (const id of context.activityModels) model.setModelActivity(id, false);
  for (const snapshot of context.lights.values()) restoreManagedLight(snapshot);
  modelEffects.delete(model);
}

export function applyBindingEffects({ model, bindings = [], states = {}, layout, connected = true }) {
  if (!model?.root?.traverse) throw new Error('Binding effects require a model with a traversable root');
  if (!layout) throw new Error('Binding effects require the current layout for stable target validation');
  let context = modelEffects.get(model);
  if (context && context.root !== model.root) {
    restoreBindingEffects(model);
    context = null;
  }
  if (!context) {
    context = { root: model.root, applicator: createEffectApplicator(), objects: new Set(), lights: new Map(), activityModels: new Set() };
    modelEffects.set(model, context);
  }
  const effects = resolveBindingEffects({ layout, bindings }, states, { connected });
  const activityModels = new Set();
  for (const effect of effects) {
    if (effect.target.kind !== 'model' || !effect.activityLight || !model.setModelActivity) continue;
    model.setModelActivity(effect.target.objectId, true, effect.activityLight.color);
    activityModels.add(effect.target.objectId);
  }
  for (const id of context.activityModels) if (!activityModels.has(id)) model.setModelActivity(id, false);
  context.activityModels = activityModels;
  const byTarget = new Map(effects.map(effect => [targetKey(effect.target), effect]));
  const lightEntries = new Map();
  for (const collection of [model.roomLights, model.additionalLights]) {
    for (const entry of collection?.values() ?? []) {
      if (entry.config?.id && entry.setLevel && entry.light && entry.bulb) lightEntries.set(entry.config.id, entry);
    }
  }
  const managedLights = new Set();
  for (const effect of effects) {
    if (effect.target.kind !== 'light' || effect.lightIntensity == null) continue;
    const entry = lightEntries.get(effect.target.objectId);
    if (!entry) continue;
    managedLights.add(entry);
    if (!context.lights.has(entry)) {
      context.lights.set(entry, { entry, intensity: entry.light.intensity, visible: entry.light.visible,
        material: entry.bulb.material, emissiveIntensity: entry.bulb.material.emissiveIntensity, level: null });
    }
    const snapshot = context.lights.get(entry);
    if (snapshot.level !== effect.lightIntensity || entry.light.intensity !== snapshot.appliedIntensity
      || entry.light.visible !== snapshot.appliedVisible || snapshot.material.emissiveIntensity !== snapshot.appliedEmissiveIntensity) {
      entry.setLevel(effect.lightIntensity);
      snapshot.level = effect.lightIntensity;
      snapshot.appliedIntensity = entry.light.intensity;
      snapshot.appliedVisible = entry.light.visible;
      snapshot.appliedEmissiveIntensity = snapshot.material.emissiveIntensity;
    }
  }
  const objects = new Set();
  model.root.traverse(object => {
    let target = null;
    for (let candidate = object; candidate && !target; candidate = candidate.parent) target = objectTarget(candidate);
    if (!target) return;
    const effect = byTarget.get(targetKey(target));
    if (!effect) return;
    const entry = target.kind === 'light' ? lightEntries.get(target.objectId) : null;
    const managed = managedLights.has(entry);
    // Apply each node once; opening effects must not clone an enclosing wall's clones.
    const ownEffects = managed ? { ...effect, lightIntensity: null,
      emissive: effect.emissive ?? (object === entry.bulb ? {
        color: context.lights.get(entry).material.emissive.getHex(),
        intensity: context.lights.get(entry).material.emissiveIntensity,
      } : null),
    } : effect;
    context.applicator.apply(object, ownEffects, { recursive: false });
    objects.add(object);
  });
  for (const object of context.objects) {
    if (!objects.has(object)) context.applicator.restore(object);
  }
  context.objects = objects;
  for (const [entry, snapshot] of context.lights) {
    if (!managedLights.has(entry)) {
      restoreManagedLight(snapshot);
      context.lights.delete(entry);
    }
  }
  if (!bindings.length) restoreBindingEffects(model);
  model.syncModelActivity?.();
  return effects;
}
