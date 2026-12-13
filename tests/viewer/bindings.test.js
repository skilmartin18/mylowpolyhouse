import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Mesh, BoxGeometry, MeshStandardMaterial, PointLight } from 'three';
import {
  TARGET_KINDS, addBinding, updateBinding, removeBinding, pruneBindings, getTargetBindings,
  collectBindingEntityIds, resolveTarget, validateBinding, migrateLegacyBindings,
  resolveBindingEffects, createEffectApplicator, applyBindingEffects, restoreBindingEffects,
} from '../../viewer/src/ha/binding-engine.js';
import {
  describeEntity, normalizePower, getEntityControls, createServiceCall, commandMatchesState, normalizeEntityStates,
} from '../../viewer/src/ha/domain-adapters.js';
import { createCommandTracker } from '../../viewer/src/ha/entity-popup.js';
import { createEntitySource } from '../../viewer/src/ha/binding-ui.js';
import { lightLevelFromEntity } from '../../viewer/src/ha/ha-bindings.js';
import { filterEntityCandidates } from '../../viewer/src/ha/entity-picker.js';

const target = { kind: 'model', objectId: 'm1' };
const project = () => ({ schemaVersion: 2, projectId: 'p', name: 'House',
  layout: { models: [{ id: 'm1', name: 'Lamp' }, { id: 'm2', name: 'Lamp' }], lights: [{ id: 'l1' }] },
  bindings: [], weather: {}, energy: {}, assets: [] });
const binding = (id, entityId = 'light.lamp', extra = {}) => ({ id, target, entityId, label: '',
  roles: ['status', 'control', 'visual'], primary: false, effects: [], ...extra });
const entity = (domain, state = 'on', attributes = {}) => ({ entity_id: `${domain}.test`, state, attributes });

test('binding label placement is independently editable and validates finite pixel offsets', () => {
  const initial = addBinding(project(), binding('labelled', 'switch.plug', { label: 'PC power', labelOffset: [20, -40] }));
  const moved = updateBinding(initial, 'labelled', { labelOffset: [50.5, 10.1] });
  assert.deepEqual(initial.bindings[0].labelOffset, [20, -40]);
  assert.deepEqual(moved.bindings[0].labelOffset, [50.5, 10.1]);
  for (const labelOffset of [null, [], [1], ['2', 4], [Infinity, 0]]) {
    assert.throws(() => updateBinding(initial, 'labelled', { labelOffset }), /offset/);
  }
});

test('camera associations accepted by project documents survive binding pruning', () => {
  const document = project();
  document.layout.cameras = [{ id: 'camera-1', label: 'Inside' }];
  const target = { kind: 'camera', objectId: 'camera-1' };
  const associated = addBinding(document, binding('camera-binding', 'sensor.fixture', { target }));
  assert.equal(resolveTarget(associated, target), document.layout.cameras[0]);
  assert.equal(pruneBindings(associated).bindings.length, 1);
  assert.equal(pruneBindings({ ...associated, layout: { ...associated.layout, cameras: [] } }).bindings.length, 0);
});

test('model binding wrapper targets tagged nodes once and restores removed/disconnected effects', () => {
  const root = new Group();
  const wall = new Group();
  wall.userData = { wallId: 'wall', editorType: 'wall' };
  const material = new MeshStandardMaterial({ emissive: 0x123456, emissiveIntensity: 0.2 });
  const geometry = new BoxGeometry();
  const wallMesh = new Mesh(geometry, material);
  wallMesh.userData = { wallId: 'wall', editorType: 'wall' };
  const opening = new Mesh(geometry, material);
  opening.userData = { wallId: 'wall', openingId: 'opening', editorType: 'opening' };
  root.add(wall);
  wall.add(wallMesh, opening);
  const model = { root };
  const layout = { walls: [{ id: 'wall', openings: [{ id: 'opening' }] }] };
  const bindings = [
    binding('wall-binding', 'switch.wall', { target: { kind: 'wall', objectId: 'wall' }, effects: [{ type: 'emissive', color: 0xff0000 }] }),
    binding('opening-binding', 'switch.opening', { target: { kind: 'opening', objectId: 'opening' }, effects: [{ type: 'emissive', color: 0x0000ff }] }),
  ];
  const states = { 'switch.wall': { state: 'on' }, 'switch.opening': { state: 'on' } };
  const resolved = applyBindingEffects({ model, bindings, layout, states });
  assert.equal(resolved.length, 2);
  assert.equal(wallMesh.material.emissive.getHex(), 0xff0000);
  assert.equal(opening.material.emissive.getHex(), 0x0000ff);
  const wallClone = wallMesh.material;
  applyBindingEffects({ model, bindings, layout, states });
  assert.equal(wallMesh.material, wallClone, 'no recloning unchanged targets');
  applyBindingEffects({ model, bindings: bindings.slice(0, 1), layout, states });
  assert.equal(opening.material, material);
  applyBindingEffects({ model, bindings, layout, states, connected: false });
  assert.equal(wallMesh.material, material);
  assert.equal(opening.material, material);
  restoreBindingEffects(model);
  geometry.dispose();
  material.dispose();
});

test('binding wrapper uses model light setters to turn on zero-baseline fixtures and restores them', () => {
  const root = new Group();
  const group = new Group();
  group.userData = { lightId: 'l1', editorType: 'light' };
  const material = new MeshStandardMaterial({ emissive: 0xffc080, emissiveIntensity: 0 });
  const geometry = new BoxGeometry();
  const bulb = new Mesh(geometry, material);
  const light = new PointLight(0xffffff, 0);
  light.visible = false;
  group.add(bulb, light);
  root.add(group);
  const entry = { config: { id: 'l1' }, group, bulb, light, setLevel(level) {
    light.intensity = level * 14;
    light.visible = level > 0;
    material.emissiveIntensity = level * 2;
  } };
  const model = { root, roomLights: new Map([['Room', entry]]) };
  const layout = { lights: [{ id: 'l1' }] };
  const bindings = [binding('light', 'light.test', { target: { kind: 'light', objectId: 'l1' }, roles: ['light'] })];
  applyBindingEffects({ model, bindings, layout, states: { 'light.test': entity('light', 'on') } });
  assert.equal(light.intensity, 14);
  assert.equal(light.visible, true);
  assert.equal(bulb.material.emissiveIntensity, 2);
  applyBindingEffects({ model, bindings, layout, states: { 'light.test': entity('light', 'on', { brightness: 0 }) } });
  assert.equal(light.intensity, 0);
  assert.equal(light.visible, false);
  assert.equal(bulb.material.emissiveIntensity, 0);
  applyBindingEffects({ model, bindings: [], layout, states: {} });
  assert.equal(bulb.material, material);
  assert.equal(light.intensity, 0);
  assert.equal(light.visible, false);
  assert.equal(material.emissiveIntensity, 0);
  assert.throws(() => applyBindingEffects({ model, layout: null }), /current layout/);
  assert.throws(() => applyBindingEffects({ model: {} }), /traversable root/);
  geometry.dispose();
  material.dispose();
});

test('binding wrapper restores old scene roots before applying effects to rebuilt roots', () => {
  const material = new MeshStandardMaterial();
  const geometry = new BoxGeometry();
  const mesh = new Mesh(geometry, material);
  mesh.userData = { modelId: 'm1' };
  const root = new Group();
  root.add(mesh);
  const model = { root };
  const bindings = [binding('a', 'switch.test', { effects: [{ type: 'visibility', when: 'active', value: false }] })];
  applyBindingEffects({ model, bindings, layout: project().layout, states: { 'switch.test': entity('switch') } });
  assert.equal(mesh.visible, false);
  model.root = new Group();
  applyBindingEffects({ model, bindings, layout: project().layout, states: {} });
  assert.equal(mesh.visible, true);
  assert.equal(mesh.material, material);
  restoreBindingEffects(model);
  geometry.dispose();
  material.dispose();
});

test('bindings are pure, many-to-many, stable through rename/reorder/export and undo deletion', () => {
  const original = project();
  let next = addBinding(original, binding('a'));
  next = addBinding(next, binding('b', 'sensor.temperature'));
  next = addBinding(next, binding('c', 'light.lamp', { target: { kind: 'model', objectId: 'm2' } }));
  assert.equal(original.bindings.length, 0);
  assert.equal(getTargetBindings(next, target).length, 2);
  assert.deepEqual(collectBindingEntityIds(next), ['light.lamp', 'sensor.temperature']);
  const changed = { ...next, layout: { ...next.layout, models: [...next.layout.models].reverse().map(model => ({ ...model, name: 'Renamed' })) } };
  assert.equal(resolveTarget(changed, target).id, 'm1');
  assert.deepEqual(JSON.parse(JSON.stringify(changed)), changed);
  const deleted = pruneBindings({ ...changed, layout: { ...changed.layout, models: [{ id: 'm2' }] } });
  assert.deepEqual(deleted.bindings.map(item => item.id), ['c']);
  assert.equal(next.bindings.length, 3, 'undo snapshot retains removed associations');
  assert.equal(removeBinding(next, 'a').bindings.length, 2);
});

test('binding validation combines duplicate associations and rejects structural invalidity but permits offline entities', () => {
  const next = addBinding(project(), binding('a', 'sensor.offline'));
  const merged = addBinding(next, binding('b', 'sensor.offline', { roles: ['light'], primary: true }));
  assert.equal(merged.bindings.length, 1);
  assert.equal(merged.bindings[0].id, 'a');
  assert.deepEqual(merged.bindings[0].roles, ['status', 'control', 'visual', 'light']);
  assert.equal(merged.bindings[0].primary, true);
  assert.equal(next.bindings[0].primary, false);
  assert.throws(() => addBinding(next, binding('a')), /ID already/);
  assert.throws(() => addBinding(project(), binding('a', 'bad id')), /domain.object_id/);
  assert.throws(() => addBinding(project(), binding('a', 'light.test', { target: { kind: 'models', objectId: 'm1' } })), /kind/);
  assert.throws(() => addBinding(project(), binding('a', 'light.test', { target: { kind: 'model', objectId: 'absent' } })), /does not exist/);
  assert.throws(() => updateBinding(next, 'missing', {}), /not found/);
  assert.throws(() => updateBinding(next, 'a', { id: 'b' }), /cannot be changed/);
  assert.throws(() => removeBinding(next, 'missing'), /not found/);
  assert.ok(validateBinding(binding('a', 'light.test', { effects: [{ type: 'visibility', when: 'above', threshold: NaN }] })).length);
});

test('primary selection is exclusive per target, explicit, and does not change identity', () => {
  let next = addBinding(project(), binding('a', 'light.lamp', { primary: true }));
  next = addBinding(next, binding('b', 'sensor.power', { primary: true }));
  assert.deepEqual(next.bindings.map(item => item.primary), [false, true]);
  next = updateBinding(next, 'a', { primary: true, label: 'New label', roles: ['status'] });
  assert.deepEqual(next.bindings.map(item => item.primary), [true, false]);
  assert.equal(next.bindings[0].id, 'a');
});

test('legacy energy role is retained alongside energy-source and designated light roles', () => {
  const next = addBinding(project(), binding('energy', 'sensor.power', { roles: ['status', 'energy'] }));
  assert.deepEqual(next.bindings[0].roles, ['status', 'energy']);
  const combined = addBinding(next, binding('alias', 'sensor.power', { roles: ['energy-source'] }));
  assert.deepEqual(combined.bindings[0].roles, ['status', 'energy', 'energy-source']);
  assert.deepEqual(validateBinding(binding('light', 'light.test', { roles: ['light'] })), []);
});

test('every singular target kind resolves, including wall-nested openings', () => {
  for (const kind of TARGET_KINDS) {
    const p = project();
    if (kind === 'opening') p.layout.walls = [{ id: 'wall', openings: [{ id: 'object' }] }];
    else p.layout[`${kind}s`] = [{ id: 'object' }];
    assert.equal(resolveTarget(p, { kind, objectId: 'object' }).id, 'object');
  }
});

test('legacy migration is idempotent and warns rather than guessing ambiguous names', () => {
  const p = project();
  p.layout.models[0].haEntityId = 'sensor.offline';
  p.layout.lights[0].name = 'Ceiling';
  const migrated = migrateLegacyBindings(p, { models: { Lamp: 'light.lamp' }, lights: { Ceiling: 'light.ceiling' } });
  assert.equal(migrated.project.bindings.length, 2);
  assert.match(migrated.warnings[0].message, /Ambiguous/);
  assert.deepEqual(migrateLegacyBindings(migrated.project).project, migrated.project);
  assert.deepEqual(p.bindings, []);
  p.layout.models[0].haEntityId = 'invalid';
  assert.match(migrateLegacyBindings(p).warnings[0].message, /domain.object_id/);
});

test('domain status respects unavailable, zero values and normalized W/kW', () => {
  assert.equal(normalizePower('0.45', 'kW'), 450);
  assert.equal(normalizePower('', 'W'), null);
  assert.equal(describeEntity(entity('sensor', '0.45', { unit_of_measurement: 'kW' })).active, true);
  assert.equal(describeEntity(entity('sensor', '450', { unit_of_measurement: 'W' })).active, true);
  assert.equal(describeEntity(entity('sensor', '450', { unit_of_measurement: 'C' })).active, null);
  assert.equal(describeEntity(entity('light', 'unavailable')).active, null);
  assert.equal(describeEntity(null, 'light.offline').availability, 'unresolved');
  assert.equal(describeEntity(entity('light', 'off')).active, false);
  assert.equal(describeEntity(entity('media_player', 'paused')).active, false);
  assert.equal(describeEntity(entity('climate', 'heat', { hvac_action: 'idle' })).active, false);
  assert.equal(describeEntity(entity('device_tracker', 'home')).active, true);
  assert.equal(lightLevelFromEntity(entity('light', 'on', { brightness: 0 })), 0);
  assert.equal(lightLevelFromEntity(entity('light', 'unavailable')), null);
  assert.deepEqual(normalizeEntityStates([entity('light')]), { 'light.test': entity('light') });
});

test('light controls advertise only supported modes and validate brightness/color/kelvin', () => {
  const light = entity('light', 'on', { supported_color_modes: ['rgb', 'color_temp'], brightness: 0,
    min_color_temp_kelvin: 2000, max_color_temp_kelvin: 6500 });
  assert.deepEqual(createServiceCall(light, 'brightness', 0), { domain: 'light', service: 'turn_on', serviceData: { entity_id: 'light.test', brightness: 0 } });
  assert.deepEqual(createServiceCall(light, 'color', '#ff0080').serviceData.rgb_color, [255, 0, 128]);
  assert.equal(createServiceCall(light, 'color_temp', 6500).serviceData.color_temp_kelvin, 6500);
  assert.throws(() => createServiceCall(light, 'brightness', 256), /0-255/);
  assert.throws(() => createServiceCall(light, 'color', [-1, 0, 0]), /RGB/);
  assert.throws(() => createServiceCall(light, 'color_temp', 7000), /2000-6500/);
  assert.deepEqual(getEntityControls(entity('light', 'on', { supported_color_modes: ['onoff'] })).map(item => item.id), ['on', 'off']);
});

test('cover, fan and media controls obey advertised feature flags', () => {
  const cover = entity('cover', 'closed', { supported_features: 1 | 4, current_position: 0 });
  assert.deepEqual(getEntityControls(cover).map(item => item.id), ['open', 'position']);
  assert.equal(createServiceCall(cover, 'position', 0).serviceData.position, 0);
  assert.throws(() => createServiceCall(cover, 'close'), /Unsupported/);
  assert.deepEqual(getEntityControls(entity('cover', 'closed')).map(item => item.id), []);
  const fan = entity('fan', 'on', { supported_features: 1 | 2 | 8, preset_modes: ['eco'], percentage_step: 10 });
  assert.equal(createServiceCall(fan, 'percentage', 20).serviceData.percentage, 20);
  assert.throws(() => createServiceCall(fan, 'percentage', 25), /steps/);
  assert.equal(createServiceCall(fan, 'preset', 'eco').serviceData.preset_mode, 'eco');
  assert.equal(createServiceCall(fan, 'oscillate_off').serviceData.oscillating, false);
  const media = entity('media_player', 'playing', { supported_features: 4 | 8 | 1 | 16384 });
  assert.equal(createServiceCall(media, 'volume', 0).serviceData.volume_level, 0);
  assert.equal(createServiceCall(media, 'pause').service, 'media_pause');
  assert.throws(() => createServiceCall(media, 'stop'), /Unsupported/);
});

test('climate, numeric and select controls enforce modes, ranges, steps and options', () => {
  const climate = entity('climate', 'heat', { supported_features: 1 | 16, min_temp: 16, max_temp: 30,
    target_temp_step: 0.5, hvac_modes: ['off', 'heat'], preset_modes: ['eco'] });
  assert.equal(createServiceCall(climate, 'temperature', 16.5).serviceData.temperature, 16.5);
  assert.throws(() => createServiceCall(climate, 'temperature', 16.2), /steps/);
  assert.throws(() => createServiceCall(climate, 'hvac_mode', 'cool'), /advertised/);
  for (const domain of ['number', 'input_number']) {
    assert.equal(createServiceCall(entity(domain, '0', { min: 0, max: 10, step: 2 }), 'value', 0).serviceData.value, 0);
  }
  for (const domain of ['select', 'input_select']) {
    const select = entity(domain, 'one', { options: ['one', 'two'] });
    assert.equal(createServiceCall(select, 'option', 'two').serviceData.option, 'two');
    assert.throws(() => createServiceCall(select, 'option', 'three'), /advertised/);
  }
});

test('activation is explicit; high-impact actions require guards; read-only domains have no fabricated actions', () => {
  for (const [domain, id, service] of [['scene', 'activate', 'turn_on'], ['script', 'run', 'turn_on'],
    ['button', 'press', 'press'], ['input_button', 'press', 'press']]) {
    assert.equal(createServiceCall(entity(domain, '2026-01-01'), id).service, service);
  }
  for (const domain of ['sensor', 'binary_sensor', 'device_tracker', 'unknown_domain']) assert.deepEqual(getEntityControls(entity(domain)), []);
  assert.deepEqual(getEntityControls(entity('lock')).map(control => [control.id, control.highImpact]), [['lock', true], ['unlock', true]]);
  assert.equal(getEntityControls(entity('cover', 'closed', { supported_features: 1, device_class: 'garage' }))[0].highImpact, true);
  for (const state of ['unknown', 'unavailable']) assert.throws(() => createServiceCall(entity('switch', state), 'on'), new RegExp(state));
});

test('visual associations use an activity light only while active without changing saved materials or bindings', () => {
  const p = addBinding(project(), binding('plug', 'switch.plug'));
  const original = structuredClone(p);
  const resolve = (state, options) => resolveBindingEffects(p, { 'switch.plug': { state } }, options)[0];
  assert.deepEqual(resolve('on').activityLight, { color: 0xffd670 });
  assert.equal(resolve('on').emissive, null);
  for (const state of ['off', 'unavailable', 'unknown']) assert.equal(resolve(state).activityLight, null);
  assert.equal(resolve('on', { connected: false }).activityLight, null);
  assert.equal(resolveBindingEffects(p, {})[0].activityLight, null);
  assert.equal(resolveBindingEffects(updateBinding(p, 'plug', { roles: ['status', 'control'] }), {
    'switch.plug': { state: 'on' },
  })[0].activityLight, null);
  const custom = updateBinding(p, 'plug', { effects: [{ type: 'visibility', when: 'active', value: false }] });
  assert.equal(resolveBindingEffects(custom, { 'switch.plug': { state: 'on' } })[0].activityLight, null);
  assert.deepEqual(p, original);
});

test('effects are deterministic by priority then binding ID, not input order or arrival order', () => {
  let p = addBinding(project(), binding('z', 'switch.z', { primary: true, effects: [{ type: 'emissive', priority: 10, color: 0xff0000 }] }));
  p = addBinding(p, binding('a', 'switch.a', { effects: [{ type: 'emissive', priority: 10, color: 0x0000ff }] }));
  const states = { 'switch.z': { state: 'on' }, 'switch.a': { state: 'on' } };
  const effects = resolveBindingEffects(p, states);
  assert.equal(effects[0].emissive.color, 0x0000ff);
  assert.equal(effects[0].primary.bindingId, 'z');
  assert.deepEqual(resolveBindingEffects({ ...p, bindings: [...p.bindings].reverse() }, states), effects);
  assert.equal(resolveBindingEffects(p, states, { connected: false })[0].emissive, null);
  assert.equal(resolveBindingEffects(p, { 'switch.a': { state: 'unavailable' }, 'switch.z': { state: 'off' } })[0].emissive, null);
});

test('visibility requires explicit rule, thresholds normalize power, only designated light drives intensity', () => {
  let p = addBinding(project(), binding('a', 'sensor.power', { effects: [{ type: 'visibility', when: 'above', threshold: 100, value: false }] }));
  p = addBinding(p, binding('b', 'light.other'));
  assert.equal(resolveBindingEffects(p, { 'sensor.power': { state: '0.2', attributes: { unit_of_measurement: 'kW' } },
    'light.other': { state: 'on' } })[0].visibility, false);
  assert.equal(resolveBindingEffects(p, { 'light.other': { state: 'on' } })[0].lightIntensity, null);
  p = updateBinding(p, 'b', { roles: ['light'] });
  assert.equal(resolveBindingEffects(p, { 'light.other': { state: 'on', attributes: { brightness: 0 } } })[0].lightIntensity, 0);
  assert.equal(resolveBindingEffects(p, { 'light.other': { state: 'unavailable' } })[0].lightIntensity, null);
});

test('effect applicator clones shared materials, restores on disconnect and skips unrelated/unchanged objects', () => {
  const material = new MeshStandardMaterial({ emissive: 0x123456, emissiveIntensity: 0.2 });
  const geometry = new BoxGeometry();
  const mesh = new Mesh(geometry, material);
  const other = new Mesh(geometry, material);
  const group = new Group();
  group.add(mesh);
  const light = new PointLight(0xffffff, 4);
  const app = createEffectApplicator();
  const effect = { emissive: { color: 0xff0000, intensity: 2 }, visibility: false, lightIntensity: null };
  app.apply(group, effect);
  const clone = mesh.material;
  assert.notEqual(clone, material);
  assert.equal(other.material.emissive.getHex(), 0x123456);
  assert.equal(group.visible, false);
  app.apply(group, effect);
  assert.equal(mesh.material, clone);
  app.apply(light, { lightIntensity: 0.5 });
  assert.equal(light.intensity, 2);
  app.apply(group, null);
  assert.equal(group.visible, true);
  assert.equal(mesh.material, material);
  group.visible = false;
  app.apply(group, { visibility: true });
  assert.equal(group.visible, false, 'must not reveal hidden layer');
  app.dispose();
  assert.equal(light.intensity, 4);
  geometry.dispose();
  material.dispose();
});

test('service tracking distinguishes pending, acknowledgement, and fresh state confirmation', async () => {
  const statuses = [];
  const tracker = createCommandTracker({ callService: async call => assert.equal(call.serviceData.entity_id, 'switch.test'),
    onStatus: (id, value) => statuses.push(value.status), timeoutMs: 100 });
  const promise = tracker.execute(entity('switch', 'off'), 'on', undefined, 'switch.test');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(tracker.getStatus('switch.test').status, 'acknowledged');
  assert.equal(tracker.getStatus('switch.test').pending, true);
  tracker.updateStates({ 'switch.test': entity('switch', 'off') });
  assert.equal(tracker.getStatus('switch.test').status, 'acknowledged');
  tracker.updateStates({ 'switch.test': entity('switch', 'on') });
  assert.equal((await promise).status, 'confirmed');
  assert.deepEqual(statuses, ['pending', 'acknowledged', 'confirmed']);
  tracker.dispose();
});

test('service denial, hung calls, unconfirmed acknowledgement, concurrency and disposal are surfaced', async () => {
  const denied = createCommandTracker({ callService: async () => { throw new Error('Denied'); }, timeoutMs: 10 });
  assert.equal((await denied.execute(entity('switch'), 'off')).message, 'Denied');
  const hung = createCommandTracker({ callService: () => new Promise(() => {}), timeoutMs: 5 });
  const promise = hung.execute(entity('switch'), 'off');
  await assert.rejects(hung.execute(entity('switch'), 'on'), /already pending/);
  assert.equal((await promise).status, 'timeout');
  const ack = createCommandTracker({ callService: async () => {}, timeoutMs: 5 });
  assert.match((await ack.execute(entity('switch'), 'off')).message, /state was not confirmed/);
  const cancel = ack.execute(entity('switch'), 'off');
  ack.dispose();
  assert.equal((await cancel).status, 'cancelled');
  await assert.rejects(ack.execute(entity('switch', 'unavailable'), 'on'), /unavailable/);
  denied.dispose();
  hung.dispose();
});

test('state confirmation supports attributes, state values and unavailable rejection', () => {
  const number = entity('number', '0', { min: 0, max: 10, step: 1 });
  const control = getEntityControls(number)[0];
  const call = createServiceCall(number, 'value', 0);
  assert.equal(commandMatchesState(number, control, call), true);
  assert.equal(commandMatchesState({ ...number, state: 'unavailable' }, control, call), false);
});

test('async entity source preserves newer events over stale loads and clears null disconnects', async () => {
  let load;
  let listener;
  let stops = 0;
  const errors = [];
  const source = createEntitySource({ provider: {
    getEntities: () => new Promise(resolve => { load = resolve; }),
    async subscribeEntities(ids, callback) { listener = callback; return async () => { stops++; }; },
  }, onChange() {}, onError: message => errors.push(message) });
  const refreshing = source.refresh();
  await source.subscribe(['light.test']);
  listener({ 'light.test': entity('light', 'on') });
  const fetched = { 'light.test': entity('light', 'off') };
  load(fetched);
  await refreshing;
  assert.equal(source.getStates()['light.test'].state, 'on');
  assert.equal(fetched['light.test'].state, 'off', 'must not mutate provider snapshots');
  listener(null);
  assert.equal(source.getStates()['light.test'], null);
  await source.dispose();
  assert.equal(stops, 1);
  assert.deepEqual(errors, []);
});

test('entity source stops late subscriptions and surfaces failures without unhandled rejections', async () => {
  let resolveSubscription;
  let stops = 0;
  const errors = [];
  const source = createEntitySource({ provider: {
    subscribeEntities: () => new Promise(resolve => { resolveSubscription = resolve; }),
    getEntities: async () => { throw new Error('Offline'); },
  }, onChange() {}, onError: message => errors.push(message) });
  await source.refresh();
  assert.deepEqual(errors, ['Offline']);
  const subscribing = source.subscribe(['light.test']);
  await Promise.resolve();
  await source.dispose();
  resolveSubscription(async () => { stops++; });
  await subscribing;
  assert.equal(stops, 1);
});

test('closing details before dispatch cancels the queued command without issuing a service call', async () => {
  let calls = 0;
  const tracker = createCommandTracker({ callService() { calls++; } });
  const pending = tracker.execute(entity('switch', 'off'), 'on');
  tracker.dispose();
  assert.equal((await pending).status, 'cancelled');
  await Promise.resolve();
  assert.equal(calls, 0);
});

test('entity source refresh failures clear stale availability and report the provider error', async () => {
  let listener;
  const errors = [];
  const source = createEntitySource({ provider: {
    async getEntities() { throw new Error('Disconnected'); },
    async subscribeEntities(ids, callback) { listener = callback; return async () => {}; },
  }, onChange() {}, onError: error => errors.push(error) });
  await source.subscribe(['light.test']);
  listener({ 'light.test': entity('light', 'on') });
  await source.refresh();
  assert.equal(source.getStates()['light.test'], null);
  assert.deepEqual(errors, ['Disconnected']);
  await source.dispose();
});

test('full subscription snapshots clear omitted IDs while retaining the unscoped picker catalog', async () => {
  let listener;
  const source = createEntitySource({ provider: {
    async getEntities() { return { 'light.test': entity('light'), 'sensor.catalog': entity('sensor', '12') }; },
    async subscribeEntities(ids, callback) { listener = callback; return async () => {}; },
  }, onChange() {}, onError(message) { assert.fail(message); } });
  await source.refresh();
  await source.subscribe(['light.test']);
  listener({ 'light.test': entity('light', 'on') });
  assert.equal(source.getStates()['light.test'].state, 'on');
  listener({});
  assert.equal(source.getStates()['light.test'], null);
  assert.equal(source.getStates()['sensor.catalog'].state, '12');
  source.update({});
  assert.deepEqual(source.getStates(), {});
  await source.dispose();
});

test('state arriving before service acknowledgment confirms only after acknowledgment', async () => {
  let acknowledge;
  const tracker = createCommandTracker({ callService: () => new Promise(resolve => { acknowledge = resolve; }), timeoutMs: 100 });
  const pending = tracker.execute(entity('switch', 'off'), 'on');
  await Promise.resolve();
  tracker.updateStates({ 'switch.test': entity('switch', 'on') });
  assert.equal(tracker.getStatus('switch.test').status, 'pending');
  acknowledge();
  assert.equal((await pending).status, 'confirmed');
  tracker.dispose();
});

test('momentary commands finish on acknowledgment rather than timing out with fabricated expectations', async () => {
  const tracker = createCommandTracker({ callService: async () => {}, timeoutMs: 20 });
  assert.equal((await tracker.execute(entity('scene', '2026-01-01'), 'activate')).status, 'acknowledged');
  assert.equal(tracker.getStatus('scene.test').pending, false);
  tracker.dispose();
});

test('nested outbuilding openings resolve and missing targets do not produce visual effects', () => {
  const p = project();
  p.layout.outbuildings = [{ id: 'shed', openings: [{ id: 'door', haEntityId: 'binary_sensor.door' }] }];
  const migrated = migrateLegacyBindings(p).project;
  assert.equal(resolveTarget(migrated, { kind: 'opening', objectId: 'door' }).id, 'door');
  assert.equal(migrated.bindings.length, 1);
  const deleted = { ...migrated, layout: { ...p.layout, outbuildings: [] } };
  assert.deepEqual(resolveBindingEffects(deleted, {}), []);
  assert.deepEqual(pruneBindings(deleted).bindings, []);
});

test('material arrays and nested point lights restore exact original state', () => {
  const materials = [new MeshStandardMaterial({ emissive: 0x123456 }), new MeshStandardMaterial({ emissive: 0x654321 })];
  const geometry = new BoxGeometry();
  const mesh = new Mesh(geometry, materials);
  const group = new Group();
  const light = new PointLight(0xffffff, 8);
  group.add(mesh, light);
  const applicator = createEffectApplicator();
  applicator.apply(group, { emissive: { color: 0xff0000, intensity: 1 }, lightIntensity: 0 });
  assert.equal(light.intensity, 0);
  assert.notEqual(mesh.material, materials);
  assert.equal(materials[0].emissive.getHex(), 0x123456);
  applicator.restore(group);
  assert.equal(mesh.material, materials);
  assert.equal(light.intensity, 8);
  applicator.dispose();
  geometry.dispose();
  materials.forEach(material => material.dispose());
});

test('picker searches HA snapshots and legacy lists by entity, name, area and device without commands', () => {
  const states = {
    'sensor.temperature': entity('sensor', '0', { friendly_name: 'Temperature', unit_of_measurement: 'C' }),
    'light.kitchen': entity('light', 'off', { friendly_name: 'Ceiling' }),
  };
  assert.equal(filterEntityCandidates(states, 'light')[0].id, 'light.kitchen');
  assert.equal(filterEntityCandidates(states, 'temperature')[0].state, '0');
  assert.equal(filterEntityCandidates(states, 'pantry', { 'light.kitchen': { area_name: 'Pantry' } })[0].name, 'Ceiling');
  assert.equal(filterEntityCandidates([{ id: 'switch.pump', name: 'Pump', state: 'off', device_name: 'Garden pump' }], 'garden')[0].id, 'switch.pump');
  assert.deepEqual(filterEntityCandidates(null), []);
});
