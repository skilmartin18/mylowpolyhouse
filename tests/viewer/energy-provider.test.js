import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEnergyProvider, energyBuckets, energyChart, energyLiveModel, energyPeriods,
  estimateEnergyCost, localDayStart, normalizeEnergy, normalizePower,
  normalizePrice, normalizeStatistics, proposeEnergyImport, summarizeEnergy, validateEnergyConfig,
} from '../../viewer/src/ha/energy-provider.js';
import { energyCostLabel, energyCoverageLabel, energyValueLabel } from '../../viewer/src/widgets/energy-dashboard.js';

const HOUR = 3600000;
const start = Date.parse('2026-10-04T00:00:00Z');
const point = (hour, fields) => ({ start: start + hour * HOUR, ...fields });
const bounds = { start, end: start + 3 * HOUR };
const sensor = (state, kind, unit, stateClass = kind === 'power' ? 'measurement' : 'total_increasing') => ({
  state, attributes: { device_class: kind, unit_of_measurement: unit, state_class: stateClass },
});

test('power and energy units are separate, with zero distinct from unavailable', () => {
  assert.equal(normalizePower('1.25', 'kW'), 1250);
  assert.equal(normalizePower('0', 'W'), 0);
  assert.equal(normalizeEnergy('1000', 'Wh'), 1);
  assert.equal(normalizeEnergy('1', 'MWh'), 1000);
  assert.equal(normalizePower('1', 'kWh'), null);
  assert.equal(normalizeEnergy('1', 'kW'), null);
  for (const value of ['', ' ', null, undefined, 'unknown', 'unavailable', NaN, false]) {
    assert.equal(normalizeEnergy(value, 'kWh'), null);
  }
});

test('energy source validation distinguishes metadata, sign and submeter identity', () => {
  const entities = {
    'sensor.power': sensor('0', 'power', 'W'),
    'sensor.energy': sensor('10', 'energy', 'kWh'),
  };
  const config = { sources: [{
    id: 'home', role: 'home', powerEntityId: 'sensor.power',
    energyEntityId: 'sensor.energy', statisticId: 'custom:meter',
  }] };
  assert.equal(validateEnergyConfig(config, entities, { 'custom:meter': { unit: 'kWh', has_sum: true } }).valid, true);
  assert.match(validateEnergyConfig({ sources: [{ id: 'x', role: 'home', energyEntityId: 'sensor.power' }] }, entities).errors.join(), /energy/);
  assert.match(validateEnergyConfig({ sources: [{ id: 'b', role: 'battery', powerEntityId: 'sensor.power' }] }, entities).errors.join(), /sign convention/);
  assert.match(validateEnergyConfig({ sources: [...config.sources, { ...config.sources[0], id: 'circuit', role: 'circuit' }] }, entities).errors.join(), /counted twice/);
  assert.match(validateEnergyConfig(config, entities, { 'custom:meter': { unit: 'W' } }).errors.join(), /Recorder energy unit/);
  assert.equal(validateEnergyConfig(config, {}, {}).valid, true);
  assert.ok(validateEnergyConfig(config, {}, {}).warnings.length);
});

test('Recorder change is preferred over raw state; cumulative resets and gaps do not invent energy', () => {
  const changes = energyBuckets([point(0, { change: 0, state: 999 }), point(1, { change: 1000 }), point(2, { change: null })],
    { unit: 'Wh', ...bounds });
  assert.deepEqual(changes.map(row => row.value), [0, 1, null]);
  const sumRows = [point(-1, { sum: 100 }), point(0, { sum: 101 }), point(1, { sum: 2 }), point(2, { sum: 3 })];
  assert.deepEqual(energyBuckets(sumRows, { unit: 'kWh', ...bounds }).map(row => row.value), [1, null, 1]);
  assert.deepEqual(energyBuckets([point(0, { sum: 1 }), point(2, { sum: 9 })], { unit: 'kWh', ...bounds }).map(row => row.value), [null, null]);
  assert.equal(energyBuckets([point(0, { change: -1 })], { unit: 'kWh', ...bounds })[0].value, null);
  const summary = summarizeEnergy(changes, bounds);
  assert.equal(summary.value, 1);
  assert.equal(summary.coverage, 2 / 3);
  assert.equal(summary.status, 'partial');
  assert.equal(summarizeEnergy([], bounds).value, null);
  const zero = summarizeEnergy(energyBuckets([point(0, { change: 0 })], { unit: 'kWh' }), { start, end: start + HOUR });
  assert.equal(zero.value, 0);
  assert.equal(zero.status, 'complete');
});

test('statistics accept normalized maps, arrays, metadata and custom statistic IDs', () => {
  assert.deepEqual(normalizeStatistics({ series: { 'custom:meter': [point(0, { change: 1 })] }, metadata: [{ statistic_id: 'custom:meter', unit_of_measurement: 'Wh' }] }).metadata,
    { 'custom:meter': { statistic_id: 'custom:meter', unit_of_measurement: 'Wh' } });
  assert.equal(normalizeStatistics({ result: { 'custom:meter': [point(0, { change: 1 })] } }).series['custom:meter'].length, 1);
  assert.equal(normalizeStatistics([{ statistic_id: 'custom:meter', unit_of_measurement: 'kWh' }]).metadata['custom:meter'].unit_of_measurement, 'kWh');
  assert.equal(normalizeStatistics({ series: [{ statisticId: 'custom:meter', points: [point(0, { change: 0 })] }] }).series['custom:meter'][0].change, 0);
});

test('billing periods and daily coverage honor 23/25-hour DST and southern hemisphere', () => {
  for (const [date, next, timeZone, hours] of [
    ['2026-03-08', '2026-03-09', 'America/New_York', 23],
    ['2026-11-01', '2026-11-02', 'America/New_York', 25],
    ['2026-10-04', '2026-10-05', 'Australia/Adelaide', 23],
    ['2026-04-05', '2026-04-06', 'Australia/Adelaide', 25],
  ]) {
    const day = { start: localDayStart(date, timeZone), end: localDayStart(next, timeZone) };
    assert.equal((day.end - day.start) / HOUR, hours);
    const rows = Array.from({ length: hours }, (_, i) => ({ start: day.start + i * HOUR, change: 1 }));
    const buckets = energyBuckets(rows, { unit: 'kWh', timeZone, ...day });
    const summary = summarizeEnergy(buckets, day);
    assert.equal(summary.value, hours);
    assert.equal(summary.coverage, 1);
    assert.equal(energyChart(buckets, day, timeZone)[0].value, hours);
  }
  const periods = energyPeriods(Date.parse('2026-10-04T13:30:00Z'), 'Australia/Adelaide');
  assert.equal(periods.date, '2026-10-05');
  assert.equal(periods.month, '2026-10-01');
  assert.equal((localDayStart('2026-02-01') - localDayStart('2026-01-01')) / HOUR, 31 * 24);
});

test('live power never adds a whole-home meter and circuit submeters', () => {
  const entities = { 'sensor.home': sensor('2', 'power', 'kW'), 'sensor.circuit': sensor('500', 'power', 'W') };
  const model = energyLiveModel({ sources: [
    { id: 'home', role: 'home', powerEntityId: 'sensor.home' },
    { id: 'circuit', role: 'circuit', powerEntityId: 'sensor.circuit' },
  ] }, entities);
  assert.equal(model.homePower, 2000);
  assert.equal(model.sources[1].power, 500);
  assert.equal(energyLiveModel({ sources: [{ id: 'circuit', role: 'circuit', powerEntityId: 'sensor.circuit' }] }, entities).homePower, null);
  assert.equal(energyLiveModel({ sources: [{ id: 'home', role: 'home', powerEntityId: 'sensor.home' }] }, { 'sensor.home': sensor('unavailable', 'power', 'W') }).homePower, null);
});

test('battery sign conventions and explicitly derived compatible power flow', () => {
  const entities = {
    'sensor.grid': sensor('1000', 'power', 'W'), 'sensor.export': sensor('100', 'power', 'W'),
    'sensor.solar': sensor('500', 'power', 'W'), 'sensor.battery': sensor('-200', 'power', 'W'),
  };
  const sources = [
    { id: 'g', role: 'grid-import', powerEntityId: 'sensor.grid' },
    { id: 'e', role: 'grid-export', powerEntityId: 'sensor.export' },
    { id: 's', role: 'solar', powerEntityId: 'sensor.solar' },
    { id: 'b', role: 'battery', powerEntityId: 'sensor.battery', signConvention: 'positive-charge' },
  ];
  assert.equal(energyLiveModel({ sources }, entities).homePower, null);
  const model = energyLiveModel({ sources, deriveHomePower: true }, entities);
  assert.equal(model.homePower, 1600);
  assert.equal(model.derived, true);
  assert.equal(model.sources[3].dischargePower, 200);
  assert.equal(energyLiveModel({ sources, deriveHomePower: true }, { ...entities, 'sensor.battery': null }).homePower, null);
  assert.equal(energyLiveModel({ sources: [{ ...sources[3], signConvention: null }] }, entities).sources[0].chargePower, null);
  assert.equal(energyLiveModel({
    sources: [...sources, { id: 'duplicate', role: 'solar', powerEntityId: 'sensor.grid' }],
    deriveHomePower: true,
  }, entities).homePower, null);
});

test('fixed estimated costs include explicit export credit and local billing days', () => {
  const buckets = energyBuckets([point(0, { change: 0 }), point(1, { change: 2 }), point(2, { change: 1 })], { unit: 'kWh' });
  const cost = estimateEnergyCost(buckets, {
    bounds, tariff: { type: 'fixed', importRate: .3, currency: 'AUD', standingCharge: 1, exportRate: .1 },
    exportBuckets: buckets.map(bucket => ({ ...bucket, value: 1 })),
  });
  assert.ok(Math.abs(cost.value - 1.6) < 1e-10);
  assert.equal(cost.billingDays, 1);
  assert.equal(cost.status, 'complete');
  assert.equal(cost.estimated, true);
  assert.match(energyCostLabel(cost, 'en-AU'), /estimate/);
});

test('historical tariff requires time-aligned recorded prices; current price never fills history', () => {
  const buckets = energyBuckets([point(0, { change: 1 }), point(1, { change: 2 }), point(2, { change: 1 })], { unit: 'kWh' });
  const options = { bounds, tariff: { type: 'historical', currency: 'AUD', currentPrice: 999 }, priceUnit: 'AUD/kWh' };
  const missing = estimateEnergyCost(buckets, options);
  assert.equal(missing.value, null);
  assert.equal(missing.status, 'unavailable');
  const partial = estimateEnergyCost(buckets, { ...options, priceRows: [point(0, { mean: 0 }), point(2, { mean: .5 })] });
  assert.equal(partial.value, .5);
  assert.equal(partial.status, 'partial');
  assert.equal(normalizePrice(100, 'AUD/MWh', 'AUD'), .1);
  assert.equal(normalizePrice(.001, 'AUD/Wh', 'AUD'), 1);
  assert.equal(normalizePrice(1, 'USD/kWh', 'AUD'), null);
  const wrongLength = estimateEnergyCost(buckets, { ...options, priceRows: [point(0, { mean: 10, end: start + 2 * HOUR })] });
  assert.equal(wrongLength.value, null);
  const multipleMeters = estimateEnergyCost([...buckets, ...buckets], {
    ...options, priceRows: [point(0, { mean: .1 }), point(2, { mean: .1 })],
  });
  assert.equal(multipleMeters.status, 'partial');
});

test('HA Energy preferences produce reviewable configuration without services or HA writes', () => {
  const preferences = {
    energy_sources: [
      { type: 'grid', flow_from: [{ stat_energy_from: 'custom:import' }], flow_to: [{ stat_energy_to: 'sensor.export' }] },
      { type: 'solar', stat_energy_from: 'sensor.solar' },
      { type: 'battery', stat_energy_from: 'sensor.battery_out', stat_energy_to: 'sensor.battery_in' },
    ], device_consumption: [{ stat_consumption: 'sensor.laundry', name: 'Laundry' }],
  };
  const original = structuredClone(preferences);
  const proposal = proposeEnergyImport(preferences);
  assert.equal(proposal.sources.length, 6);
  assert.deepEqual(proposal.sources.map(source => source.role), ['grid-import', 'grid-export', 'solar', 'battery-charge', 'battery-discharge', 'circuit']);
  assert.equal(proposal.sources[0].energyEntityId, null);
  assert.deepEqual(preferences, original);
  assert.match(proposal.warnings[0], /Review/);
});

test('provider history is bounded and live updates do not reload charts; source switch disposes old subscriptions', async () => {
  const now = () => start + 3 * HOUR;
  const queries = [], listeners = [], stops = [];
  const provider = {
    getEntities: async () => ({
      'sensor.home': sensor('1', 'power', 'kW'), 'sensor.other': sensor('0', 'power', 'W'),
    }),
    subscribeEntities(ids, listener) { listeners.push(listener); return () => stops.push(ids); },
    async getStatistics(query) {
      queries.push(query);
      if (query.type === 'recorder/list_statistic_ids') return [{ statistic_id: 'custom:meter', unit_of_measurement: 'kWh', has_sum: true }];
      return { series: { 'custom:meter': query.period === 'hour'
        ? [point(0, { change: 0 }), point(1, { change: 1 }), point(2, { change: 2 })] : [] } };
    },
  };
  const controller = createEnergyProvider({
    provider, getConfig: () => ({ sources: [{ id: 'home', role: 'home', powerEntityId: 'sensor.home', statisticId: 'custom:meter' }] }), now,
  });
  await controller.start();
  assert.equal(controller.getModel().history.home.today.value, 3);
  assert.equal(queries.length, 3);
  assert.equal(queries[1].period, 'hour');
  assert.ok(Date.parse(queries[1].end_time) - Date.parse(queries[1].start_time) < 32 * 24 * HOUR);
  listeners[0]({ 'sensor.home': sensor('2', 'power', 'kW') });
  assert.equal(controller.getModel().homePower, 2000);
  assert.equal(queries.length, 3);
  assert.ok(controller.getModel().availableEntities['sensor.other']);
  await controller.update({ config: { sources: [{ id: 'other', role: 'home', powerEntityId: 'sensor.other' }] } });
  assert.equal(stops.length, 1);
  assert.equal(controller.getModel().history.home, undefined);
  assert.equal(controller.getModel().homePower, 0);
  controller.dispose();
  listeners[1]({ 'sensor.other': sensor('99', 'power', 'W') });
  assert.equal(controller.getModel().homePower, 0);
});

test('Recorder permission/retention failures are explicit and do not remove live power', async () => {
  const provider = {
    getEntities: () => ({ 'sensor.power': sensor('0', 'power', 'W') }),
    subscribeEntities: () => () => {},
    getStatistics() { throw new Error('Recorder permission denied'); },
  };
  const controller = createEnergyProvider({
    provider, now: () => start + HOUR,
    getConfig: () => ({ sources: [{ id: 'home', role: 'home', powerEntityId: 'sensor.power', statisticId: 'custom:meter' }] }),
  });
  await controller.start();
  assert.equal(controller.getModel().homePower, 0);
  assert.equal(controller.getModel().history.home, undefined);
  assert.match(controller.getModel().errors.history, /permission denied/);
  controller.dispose();
});

test('monthly failure preserves hourly totals; a cumulative monthly baseline is requested separately', async () => {
  const queries = [];
  const monthStart = Date.parse('2025-11-01T00:00:00Z');
  let monthlyFailure = false;
  const provider = {
    getEntities: () => ({}), subscribeEntities: () => () => {},
    getStatistics(query) {
      queries.push(query);
      if (query.type === 'recorder/list_statistic_ids') return [{ statistic_id: 'custom:meter', unit_of_measurement: 'kWh', has_sum: true }];
      if (query.period === 'hour') return { 'custom:meter': [point(0, { change: 1 })] };
      if (monthlyFailure) throw new Error('Monthly retention unavailable');
      return { 'custom:meter': query.end_time === '2025-11-01T00:00:00.000Z'
        ? [{ start: '2025-10-01T00:00:00Z', sum: 100 }] : [{ start: monthStart, sum: 150 }] };
    },
  };
  const controller = createEnergyProvider({
    provider, now: () => start + HOUR, getConfig: () => ({ sources: [{ id: 'home', role: 'home', statisticId: 'custom:meter' }] }),
  });
  await controller.start();
  assert.equal(controller.getModel().history.home.months[0].value, 50);
  assert.equal(queries.length, 4);
  assert.ok(queries.filter(query => query.period).every(query => Date.parse(query.end_time) - Date.parse(query.start_time) <= 366 * 24 * HOUR));
  monthlyFailure = true;
  await controller.refresh({ force: true });
  assert.equal(controller.getModel().history.home.today.value, 1);
  assert.match(controller.getModel().errors.monthly, /retention/);
  controller.dispose();
});

test('multiple import meters use a single standing charge and export credit; missing meters mark aggregate cost partial', async () => {
  const provider = {
    getEntities: () => ({}), subscribeEntities: () => () => {},
    getStatistics(query) {
      if (query.type === 'recorder/list_statistic_ids') return ['a', 'b', 'e'].map(id => ({ statistic_id: id, unit_of_measurement: 'kWh', has_sum: true }));
      return Object.fromEntries(['a', 'b', 'e'].map(id => [id, query.period === 'hour' ? [point(0, { change: id === 'e' ? 1 : 2 })] : []]));
    },
  };
  const config = {
    sources: [
      { id: 'a', role: 'grid-import', statisticId: 'a' }, { id: 'b', role: 'grid-import', statisticId: 'b' },
      { id: 'e', role: 'grid-export', statisticId: 'e' },
    ], tariff: { type: 'fixed', importRate: .3, standingCharge: 1, exportRate: .1, currency: 'AUD' },
  };
  const controller = createEnergyProvider({ provider, now: () => start + HOUR, getConfig: () => config });
  await controller.start();
  assert.ok(Math.abs(controller.getModel().costs.today.value - 2.1) < 1e-10);
  assert.equal(controller.getModel().costs.today.status, 'complete');
  await controller.update({ config: { ...config, sources: [...config.sources, { id: 'duplicate', role: 'grid-import', statisticId: 'a' }] } });
  assert.equal(controller.getModel().costs.today.value, null);
  assert.match(controller.getModel().validation.errors.join(), /counted twice/);
  controller.dispose();
});

test('late requests and promised subscriptions are cancelled on configuration/provider switches', async () => {
  let release, releaseSubscription, oldListener;
  const updates = [];
  const oldProvider = {
    getEntities: () => ({ 'sensor.power': sensor('1', 'power', 'kW') }),
    subscribeEntities(ids, listener) { oldListener = listener; return new Promise(resolve => { releaseSubscription = resolve; }); },
    getStatistics: () => new Promise(resolve => { release = resolve; }),
  };
  const controller = createEnergyProvider({
    provider: oldProvider, now: () => start + HOUR,
    getConfig: () => ({ sources: [{ id: 'old', role: 'home', powerEntityId: 'sensor.power', statisticId: 'custom:meter' }] }),
    onUpdate: model => updates.push(model),
  });

  const starting = controller.start();
  await new Promise(resolve => setImmediate(resolve));
  const nextProvider = { getEntities: () => ({}), subscribeEntities: () => () => {} };
  await controller.update({ provider: nextProvider, config: { sources: [] } });
  let stopped = false;
  releaseSubscription(() => { stopped = true; });
  await starting;
  assert.equal(stopped, true);
  assert.equal(release, undefined);
  oldListener({ 'sensor.power': sensor('999', 'power', 'kW') });
  assert.equal(updates.at(-1).sources.length, 0);
  controller.dispose();
});

test('a superseded entity snapshot cannot overwrite the selected provider session', async () => {
  let release;
  const oldProvider = { getEntities: () => new Promise(resolve => { release = resolve; }) };
  let listener;
  const nextProvider = {
    getEntities: () => ({ 'sensor.next': sensor('0', 'power', 'W') }),
    subscribeEntities(ids, update) { listener = update; return () => {}; },
  };
  const controller = createEnergyProvider({ provider: oldProvider, now: () => start + HOUR });
  const starting = controller.start();
  await controller.update({
    provider: nextProvider, config: { sources: [{ id: 'next', role: 'home', powerEntityId: 'sensor.next' }] },
  });
  release({ 'sensor.old': sensor('999', 'power', 'W') });
  await starting;
  listener({ 'sensor.next': sensor('1', 'power', 'W') });
  assert.equal(controller.getModel().entities['sensor.old'], undefined);
  assert.equal(controller.getModel().homePower, 1);
  controller.dispose();
});

test('connection health remains independent from empty or unchanged entity snapshots', async () => {
  let connectionListener;
  let stopped = 0;
  const controller = createEnergyProvider({
    provider: {
      getEntities: () => ({}),
      subscribeEntities: () => () => {},
      subscribeConnectionStatus(listener) {
        connectionListener = listener;
        listener({ connected: false });
        return () => { stopped++; };
      },
    },
    now: () => start + HOUR,
  });
  await controller.start();
  assert.equal(controller.getModel().connected, false);
  connectionListener({ connected: true });
  assert.equal(controller.getModel().connected, true);
  connectionListener({ connected: false });
  assert.equal(controller.getModel().connected, false);
  controller.dispose();
  assert.equal(stopped, 1);
});

test('formatting labels unavailable, valid zero and partial coverage honestly', () => {
  assert.equal(energyValueLabel(null), 'Unavailable');
  assert.equal(energyValueLabel(0), '0 kWh');
  assert.equal(energyValueLabel(1000, 'W'), '1 kW');
  assert.match(energyCoverageLabel({ value: 1, coverage: .5, partial: true }), /Partial.*50%/);
  assert.match(energyCoverageLabel({ value: null }), /Unavailable/);
});

test('Recorder accounting requires affirmative sum metadata and dimensionally valid sign conventions', () => {
  const config = { sources: [{ id: 'grid', role: 'grid-import', statisticId: 'custom:meter' }] };
  assert.equal(validateEnergyConfig(config, {}, { 'custom:meter': { unit: 'kWh' } }).valid, false);
  assert.equal(validateEnergyConfig(config, {}, { 'custom:meter': { unit: 'kWh', hasSum: true } }).valid, true);
  assert.equal(validateEnergyConfig({
    sources: [{ id: 'grid', role: 'grid-import', powerEntityId: 'sensor.grid', signConvention: 'positive-charge' }],
  }).valid, false);
});

test('cumulative Recorder differences normalize each sample unit before subtraction', () => {
  const buckets = energyBuckets([
    point(-1, { sum: 1000, unit: 'Wh' }),
    point(0, { sum: 2, unit: 'kWh' }),
    point(1, { sum: 3000, unit: 'Wh' }),
  ], { unit: 'kWh', start, end: start + 2 * HOUR });
  assert.deepEqual(buckets.map(bucket => bucket.value), [1, 1]);
});

test('calendar statistics in another timezone cannot be relabelled as local monthly consumption', () => {
  const rows = [{
    start: '2026-10-31T13:30:00Z', end: '2026-11-30T13:30:00Z', change: 100,
  }];
  const incompatible = energyBuckets(rows, { period: 'month', timeZone: 'UTC', unit: 'kWh' });
  assert.equal(incompatible[0].value, null);
  assert.match(incompatible[0].reason, /timezone/);
  const compatible = energyBuckets(rows, { period: 'month', timeZone: 'Australia/Adelaide', unit: 'kWh' });
  assert.equal(compatible[0].value, 100);
});
