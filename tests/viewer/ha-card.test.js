import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  actionForEntity,
  entityGlowColor,
  extractHaAtmosphere,
  extractHaGraphics,
  extractHaLightLevels,
  extractHaRoomBadges,
  formatEntityDetails,
  generateHaCardYaml,
  isEntityActive,
  lightLevelFromEntity,
  mapHaWeather,
} from '../../viewer/src/ha/ha-bindings.js';
import { addModelToLayout, collectBoundEntityIds, createDefaultLayout, updateModelInLayout, validateLayout } from '../../viewer/src/editor/editor-state.js';
import { createProperty } from '../../viewer/src/scene/model.js';

test('entity details cap every numerical attribute row at one decimal without changing source values', () => {
  const entity = { state: '123.456', attributes: {
    unit_of_measurement: 'W', brightness: 128, temperature: 22.234, current_temperature: 21.256,
    humidity: 45.678, battery_level: 90.123, power: 1234.567, current: 1.2345,
    voltage: 230.123, energy: 15.9876, today_energy_kwh: 2.345, volume_level: 0.4567, current_position: 33.333,
  } };
  const before = structuredClone(entity);
  const details = formatEntityDetails(entity, 'Power', 'sensor.power');
  assert.equal(details.displayState, '123.5 W');
  assert.deepEqual(Object.fromEntries(details.rows), {
    Brightness: '50.2%', 'Target temp': '22.2°', 'Current temp': '21.3°',
    Humidity: '45.7%', Battery: '90.1%', Power: '1,234.6 W',
    Current: '1.2 A', Voltage: '230.1 V', Energy: '16 kWh', 'Energy today': '2.3 kWh',
    Volume: '45.7 %', Position: '33.3 %',
  });
  assert.deepEqual(entity, before);
});

test('Home Assistant weather states map cleanly to 3D weather presets', () => {
  assert.equal(mapHaWeather('sunny'), 'sunny');
  assert.equal(mapHaWeather('clear-night'), 'sunny');
  assert.equal(mapHaWeather('partlycloudy'), 'cloudy');
  assert.equal(mapHaWeather('cloudy'), 'cloudy');
  assert.equal(mapHaWeather('rainy'), 'light-rain');
  assert.equal(mapHaWeather('pouring'), 'heavy-rain');
  assert.equal(mapHaWeather('lightning-rainy'), 'storm');
  assert.equal(mapHaWeather('unknown-value'), 'sunny');
});

test('Home Assistant light, sensor, and graphic entities map to 3D model controls', () => {
  assert.equal(lightLevelFromEntity({ state: 'off' }), 0);
  assert.equal(lightLevelFromEntity({ state: 'on' }), 1);
  assert.ok(Math.abs(lightLevelFromEntity({ state: 'on', attributes: { brightness: 128 } }) - 128 / 255) < 1e-6);

  const hass = {
    config: { latitude: 51.4779, longitude: -0.0015 },
    states: {
      'weather.home': { state: 'pouring' },
      'light.kitchen': { state: 'on', attributes: { brightness: 204 } },
      'light.lounge': { state: 'off', attributes: {} },
      'sensor.lounge_temp': { state: '22.4', attributes: { unit_of_measurement: '°C' } },
      'device_tracker.vehicle': { state: 'not_home' },
      'sensor.time': { state: '19:30' },
    },
  };

  const lights = extractHaLightLevels(hass, { Kitchen: 'light.kitchen', Lounge: 'light.lounge' });
  assert.ok(Math.abs(lights.Kitchen - 0.8) < 0.01);
  assert.equal(lights.Lounge, 0);

  const badges = extractHaRoomBadges(hass, { Lounge: 'sensor.lounge_temp' });
  assert.equal(badges.Lounge, '22.4°C');

  const graphics = extractHaGraphics(hass, { delica_present: 'device_tracker.vehicle' });
  assert.equal(graphics.delicaPresent, false);

  const atm = extractHaAtmosphere(hass, {
    weather_entity: 'weather.home',
    time_entity: 'sensor.time',
    season: 'auto',
  }, new Date('2026-12-11T12:00:00'));
  assert.equal(atm.weather, 'heavy-rain');
  assert.equal(atm.hour, 19.5);
  assert.equal(atm.lat, 51.4779);
  assert.equal(atm.lon, -0.0015);
});

test('Home Assistant YAML generator uses current project settings instead of inert legacy mappings', () => {
  const layout = createDefaultLayout();
  const yaml = generateHaCardYaml(layout, { siteUrl: 'http://127.0.0.1:3000' });
  assert.ok(yaml.includes('type: custom:mylowpolyhouse-bridge-card'));
  assert.ok(yaml.includes('title: mylowpolyhouse'));
  assert.ok(yaml.includes('allow_controls: false'));
  assert.ok(yaml.includes('height: auto'));
  assert.doesNotMatch(yaml, /(?:^|\n)allow_edit:/);
  assert.ok(yaml.includes('site_url: "http://127.0.0.1:3000/"'));
  assert.doesNotMatch(yaml, /(?:^|\n)(?:lights|room_sensors|graphics|weather_entity|default_view|interactive_lights):/);
  const named = generateHaCardYaml({ projectId: 'garden-suite', layout }, { siteUrl: 'https://house.example/?view=inside' });
  assert.ok(named.includes('site_url: "https://house.example/?view=inside&project=garden-suite"'));
  assert.throws(() => generateHaCardYaml(layout, { siteUrl: 'https://user:password@house.example/' }), /without credentials/);
});

test('offline card layout-load errors remain errors and never fall back to the example', async () => {
  const source = await readFile(new URL('../../viewer/src/ha/ha-card.js', import.meta.url), 'utf8');
  const method = source.match(/async _initViewer\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(method);
  for (const fetch of [
    async () => { throw new TypeError('Network unavailable'); },
    async () => ({ ok: false, status: 500 }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError('Invalid JSON'); } }),
    ...[null, false, 0, '', [], {}].map(value => async () => ({ ok: true, json: async () => value })),
  ]) {
    const errors = [];
    const card = {
      _viewport: {}, _config: { layout_url: '/local/unavailable-layout.json' },
      _showError: message => errors.push(message),
    };
    const initialize = runInNewContext(`(async function ${method.slice('async '.length)})`, {
      fetch,
      validateLayout,
      createReadOnlyViewer: () => { throw new Error('Must not render an example after load failure'); },
    });
    await initialize.call(card);
    assert.equal(card._viewer, undefined);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Could not load layout.*No example has been loaded/);
  }
});

test('invalid inline offline layouts cannot be mistaken for an unconfigured example', async () => {
  const source = await readFile(new URL('../../viewer/src/ha/ha-card.js', import.meta.url), 'utf8');
  const method = source.match(/async _initViewer\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(method);
  for (const layout of [null, false, 0, '', [], {}]) {
    const errors = [];
    const card = {
      _viewport: {}, _config: { layout },
      _showError: message => errors.push(message),
    };
    const initialize = runInNewContext(`(async function ${method.slice('async '.length)})`, {
      validateLayout,
      createReadOnlyViewer: () => assert.fail('Invalid inline layout must not render the example'),
    });
    await initialize.call(card);
    assert.equal(card._viewer, undefined);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Configured layout is invalid.*No example has been loaded/);
  }
});

test('valid empty inline and fetched layouts remain empty rather than loading the example', async () => {
  const source = await readFile(new URL('../../viewer/src/ha/ha-card.js', import.meta.url), 'utf8');
  const method = source.match(/async _initViewer\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(method);
  const layout = { version: 1, walls: [], rooms: [], surfaces: [] };
  for (const config of [{ layout }, { layout_url: '/local/empty-layout.json' }]) {
    let supplied;
    const card = {
      _viewport: {}, _config: config,
      _showError: message => assert.fail(message),
      _syncControlState() {}, _syncFromHass() {},
    };
    const initialize = runInNewContext(`(async function ${method.slice('async '.length)})`, {
      validateLayout, VIEW_PRESETS: {},
      fetch: async () => ({ ok: true, json: async () => layout }),
      createReadOnlyViewer: (viewport, options) => { supplied = options.layout; return {}; },
    });
    await initialize.call(card);
    assert.ok(card._viewer);
    assert.deepEqual(supplied.walls, []);
    assert.deepEqual(supplied.rooms, []);
    assert.deepEqual(supplied.models, []);
  }
});

test('offline card explicitly labels an unconfigured example and cannot send demo light commands', async () => {
  const source = await readFile(new URL('../../viewer/src/ha/ha-card.js', import.meta.url), 'utf8');
  const method = source.match(/async _initViewer\(\) \{[\s\S]*?\n  \}/)?.[0];
  let options;
  const card = {
    _viewport: {}, _config: { interactive_lights: true },
    _syncControlState() {}, _syncFromHass() {},
    _showError: message => assert.fail(message),
  };
  const initialize = runInNewContext(`(async function ${method.slice('async '.length)})`, {
    VIEW_PRESETS: {},
    createReadOnlyViewer: (viewport, supplied) => { options = supplied; return {}; },
  });
  await initialize.call(card);
  assert.equal(options.layout, null);
  assert.equal(options.onLightClick, null);
  assert.match(source, /Object.hasOwn\(cfg, 'layout'\) \|\| cfg.layout_url \? 'hidden' : ''/);
  assert.match(source, /Synthetic example preview · no project saved/);
});

test('entity activity detection, popup formatting, and 3D model glow work cleanly', () => {
  assert.equal(isEntityActive({ state: 'on' }), true);
  assert.equal(isEntityActive({ state: 'cooling' }), true);
  assert.equal(isEntityActive({ state: 'playing' }), true);
  assert.equal(isEntityActive({ state: 'off' }), false);
  assert.equal(isEntityActive({ state: 'idle' }), false);
  assert.equal(isEntityActive({ state: '450', attributes: { unit_of_measurement: 'W' } }), true);

  assert.equal(entityGlowColor({ state: 'cooling' }), 0x4db8ff);
  assert.equal(entityGlowColor({ state: 'on', attributes: { rgb_color: [255, 0, 128] } }), 0xff0080);

  const details = formatEntityDetails(
    { state: 'on', attributes: { friendly_name: 'Patio BBQ', brightness: 128 } },
    'Outdoor BBQ',
    'light.patio_bbq',
  );
  assert.equal(details.friendlyName, 'Patio BBQ');
  assert.equal(details.active, true);
  assert.equal(details.action.label, 'Turn off');
  assert.ok(details.rows.some(([k, v]) => k === 'Brightness' && v === '50.2%'));
  assert.equal(actionForEntity({ state: 'closed' }, 'cover.garage').service, 'open_cover');

  let layout = createDefaultLayout();
  const added = addModelToLayout(layout, { kind: 'ac-unit', x: 2, z: -2 });
  layout = updateModelInLayout(added.layout, added.model.id, { haEntityId: 'climate.living_ac' }).layout;
  assert.ok(collectBoundEntityIds(layout).includes('climate.living_ac'));

  const property = createProperty(layout);
  property.setEntityStates({ 'climate.living_ac': { state: 'cooling' } });
  const underlight = property.root.getObjectByName(`Entity halo ${added.model.id}`);
  assert.ok(underlight && underlight.isPointLight && underlight.visible && underlight.intensity > 0);

  // Turning entity off turns off the underlight
  property.setEntityStates({ 'climate.living_ac': { state: 'off' } });
  assert.equal(underlight.visible, false);
  assert.equal(underlight.intensity, 0);
});
