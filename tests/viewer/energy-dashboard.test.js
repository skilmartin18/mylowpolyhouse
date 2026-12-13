import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createEnergyDashboard } from '../../viewer/src/widgets/energy-dashboard.js';
import { createServerProvider } from '../../viewer/src/ha/provider.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.hidden = false;
    const properties = new Map();
    this.style = {
      setProperty: (name, value) => properties.set(name, value),
      getPropertyValue: name => properties.get(name) ?? '',
      removeProperty: name => properties.delete(name),
    };
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(child => child.textContent).join(''); }
  append(...nodes) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this.text = ''; this.children = []; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(name, listener) { (this.listeners[name] ??= []).push(listener); }
  getBoundingClientRect() { return { height: this.hidden ? 0 : this.height ?? 140 }; }
  async dispatch(name, event = {}) {
    await Promise.all((this.listeners[name] ?? []).map(listener => listener({
      preventDefault() {}, stopPropagation() {}, ...event, target: this,
    })));
  }
  querySelectorAll(selector) {
    const matches = node => {
      if (selector.startsWith('.')) return (node.className ?? '').split(' ').includes(selector.slice(1));
      const attribute = /^\[([^=]+)="([^"]+)"\]$/.exec(selector);
      if (attribute) return String(node[attribute[1]] ?? node.getAttribute(attribute[1])) === attribute[2];
      return node.tagName === selector;
    };
    return this.children.flatMap(child => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

function installDocument(t) {
  const previous = globalThis.document;
  const document = {
    createElement: tag => new Element(tag),
    head: new Element('head'), body: new Element('body'), documentElement: new Element('html'),
  };
  globalThis.document = document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return document;
}

const config = { gridEntityId: 'sensor.grid', solarEntityId: 'sensor.solar' };
const entity = (id, state, unit = 'W', extras = {}) => ({
  entity_id: id, state, attributes: { unit_of_measurement: unit, friendly_name: id }, ...extras,
});
const states = (grid = '1250', solar = '600') => ({
  'sensor.grid': entity('sensor.grid', grid),
  'sensor.solar': entity('sensor.solar', solar),
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const tick = () => new Promise(resolve => setImmediate(resolve));
const field = (root, name) => root.querySelector(`[name="${name}"]`);
const feedback = root => root.querySelector('.mlph-energy-setup-feedback').textContent;
const gridValue = dashboard => dashboard.element.querySelector('.mlph-energy-power').textContent;
const solarValue = dashboard => dashboard.element.querySelector('.mlph-energy-solar-power').textContent;

function fixtureProvider() {
  const fixture = { reads: [], subscriptions: [], stops: 0, forbidden: [], states: states() };
  fixture.provider = {
    getEntities(filter) { fixture.reads.push(filter); return fixture.states; },
    subscribeEntities(ids, listener) {
      fixture.subscriptions.push({ ids, listener });
      fixture.listener = listener;
      return () => { fixture.stops++; };
    },
  };
  for (const method of ['getStatistics', 'subscribeForecast', 'getForecast', 'callService', 'getEnergyPreferences', 'getEntityMetadata']) {
    fixture.provider[method] = () => { fixture.forbidden.push(method); throw new Error(`Unexpected ${method}`); };
  }
  return fixture;
}

function dashboardFixture(t, options = {}) {
  const document = installDocument(t), fixture = fixtureProvider();
  const settings = document.createElement('div');
  document.body.append(settings);
  const dashboard = createEnergyDashboard({
    provider: fixture.provider, getConfig: () => config, configurationContainer: settings, ...options,
  });
  t.after(() => dashboard.dispose());
  return { document, fixture, settings, dashboard };
}

test('compact dashboard renders only signed grid and solar watts with scoped live reads', async t => {
  const { dashboard, fixture, document } = dashboardFixture(t);
  await dashboard.start();
  assert.equal(document.head.children.length, 1);
  assert.match(document.head.children[0].href, /energy-dashboard\.css$/);
  assert.equal(dashboard.element.querySelector('h2').textContent, 'Electricity');
  assert.equal(gridValue(dashboard), '+1,250 W');
  assert.equal(solarValue(dashboard), '600 W');
  assert.match(dashboard.element.textContent, /Importing/);
  assert.deepEqual(fixture.reads, [{ ids: ['sensor.grid', 'sensor.solar'] }]);
  assert.deepEqual(fixture.subscriptions.map(subscription => subscription.ids), [['sensor.grid', 'sensor.solar']]);
  assert.equal(dashboard.element.querySelectorAll('button').length, 0);
  assert.equal(dashboard.element.querySelectorAll('table').length, 0);
  assert.equal(dashboard.element.querySelector('form'), null);
  assert.doesNotMatch(dashboard.element.textContent, /history|Recorder|tariff|Consumption|Expand|Collapse|kWh/i);
  assert.deepEqual(fixture.forbidden, []);
});

test('negative grid exports, positive imports and zero is neither; kW inputs convert to W', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  await dashboard.start();
  fixture.listener({
    'sensor.grid': entity('sensor.grid', '-1.25', 'kW'),
    'sensor.solar': entity('sensor.solar', '.8', 'kW'),
  });
  assert.equal(dashboard.getModel().gridPower, -1250);
  assert.equal(dashboard.getModel().solarPower, 800);
  assert.equal(gridValue(dashboard), '-1,250 W');
  assert.equal(solarValue(dashboard), '800 W');
  assert.match(dashboard.element.textContent, /Exporting/);
  fixture.listener(states('0', '0'));
  assert.equal(gridValue(dashboard), '0 W');
  assert.equal(solarValue(dashboard), '0 W');
  assert.equal(dashboard.getModel().grid.status, 'available');
  assert.match(dashboard.element.textContent, /No import \/ export/);
  assert.doesNotMatch(dashboard.element.textContent, /Importing|Exporting|Unavailable|Unconfigured/);
  fixture.listener(states('42', '12'));
  assert.equal(gridValue(dashboard), '+42 W');
  assert.match(dashboard.element.textContent, /Importing/);
  assert.equal(fixture.reads.length, 1);
  assert.deepEqual(fixture.forbidden, []);
});

test('live power readouts round to one decimal without reducing model precision', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  await dashboard.start();
  fixture.listener(states('145.267', '67.999'));
  assert.equal(gridValue(dashboard), '+145.3 W');
  assert.equal(solarValue(dashboard), '68 W');
  assert.equal(dashboard.getModel().gridPower, 145.267);
  assert.equal(dashboard.getModel().solarPower, 67.999);
});

test('unknown, unavailable, invalid values and energy units never become zero power', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  await dashboard.start();
  for (const invalid of [
    null, entity('sensor.grid', 'unknown'), entity('sensor.grid', 'unavailable'),
    entity('sensor.grid', '0', 'W', { available: false }),
    entity('sensor.grid', '0', 'W', { availability: 'unavailable' }),
    ...['', ' ', null, undefined, 'not a number', 'Infinity', NaN].map(value => entity('sensor.grid', value)),
    ...['kWh', 'Wh', 'MW', undefined].map(unit => ({ state: '0', attributes: { unit_of_measurement: unit } })),
    entity('sensor.grid', '1e308', 'kW'),
  ]) {
    fixture.listener({ 'sensor.grid': invalid, 'sensor.solar': entity('sensor.solar', '0') });
    assert.equal(dashboard.getModel().gridPower, null, JSON.stringify(invalid));
    assert.equal(dashboard.getModel().grid.status, 'unavailable');
    assert.match(gridValue(dashboard), /Unavailable/);
    assert.equal(solarValue(dashboard), '0 W');
  }
  fixture.listener({ 'sensor.grid': entity('sensor.grid', '0'), 'sensor.solar': entity('sensor.solar', '2', 'kWh') });
  assert.equal(dashboard.getModel().solarPower, null);
  fixture.listener(states('0', '-1'));
  assert.equal(dashboard.getModel().solarPower, 1);
  assert.equal(solarValue(dashboard), '1 W');
  fixture.listener({});
  assert.equal(dashboard.getModel().gridPower, null);
  assert.equal(dashboard.getModel().solarPower, null);
});

test('solar generation ignores both signs after unit conversion without changing signed grid flow', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  await dashboard.start();
  for (const value of ['+2.5', '-2.5', '2.5']) {
    fixture.listener({
      'sensor.grid': entity('sensor.grid', '-1', 'kW'),
      'sensor.solar': entity('sensor.solar', value, 'kW'),
    });
    assert.equal(dashboard.getModel().solarPower, 2500);
    assert.equal(solarValue(dashboard), '2,500 W');
    assert.equal(dashboard.getModel().gridPower, -1000);
    assert.equal(gridValue(dashboard), '-1,000 W');
    assert.match(dashboard.element.textContent, /Exporting/);
  }
  fixture.listener(states('0', '-0'));
  assert.equal(solarValue(dashboard), '0 W');
  assert.equal(Object.is(dashboard.getModel().solarPower, -0), false);
});

test('unconfigured mappings make no provider calls, including refresh, and remain distinct from zero', async t => {
  const { dashboard, fixture } = dashboardFixture(t, { getConfig: () => ({}) });
  await dashboard.start();
  await dashboard.refresh();
  assert.equal(gridValue(dashboard), 'Unconfigured');
  assert.equal(solarValue(dashboard), 'Unconfigured');
  assert.match(dashboard.element.textContent, /Settings/);
  assert.deepEqual(dashboard.getModel().config, { gridEntityId: '', solarEntityId: '' });
  assert.equal(dashboard.getModel().grid.status, 'unconfigured');
  assert.deepEqual(fixture.reads, []);
  assert.deepEqual(fixture.subscriptions, []);
});

test('stale flags and old timestamps keep the latest reported numbers visible, including zero', async t => {
  const clock = Date.parse('2026-12-12T00:00:00Z');
  const { dashboard, fixture } = dashboardFixture(t, { now: () => clock });
  await dashboard.start();
  fixture.listener({
    'sensor.grid': entity('sensor.grid', '12', 'W', { stale: true }),
    'sensor.solar': entity('sensor.solar', '20', 'W', { last_updated: '2026-12-11T00:00:00Z' }),
  });
  assert.equal(dashboard.getModel().grid.status, 'stale');
  assert.equal(dashboard.getModel().solar.status, 'stale');
  assert.equal(dashboard.getModel().gridPower, 12);
  assert.equal(dashboard.getModel().solarPower, 20);
  assert.equal(gridValue(dashboard), '+12 W');
  assert.equal(solarValue(dashboard), '20 W');
  assert.doesNotMatch(dashboard.element.textContent, /Stale/);
  assert.match(dashboard.element.querySelector('.mlph-energy-power').title, /Last reported/);
  fixture.listener({
    'sensor.grid': entity('sensor.grid', '-1.23456', 'kW', { stale: true }),
    'sensor.solar': entity('sensor.solar', '-.45678', 'kW', { stale: true }),
  });
  assert.equal(gridValue(dashboard), '-1,234.6 W');
  assert.equal(solarValue(dashboard), '456.8 W');
  fixture.listener({
    'sensor.grid': entity('sensor.grid', '0', 'W', {
      last_updated: '2026-12-11T00:00:00Z', receivedAt: '2026-12-12T00:00:00Z',
    }),
    'sensor.solar': entity('sensor.solar', '0', 'W', { availability: 'stale' }),
  });
  assert.equal(gridValue(dashboard), '0 W');
  assert.equal(dashboard.getModel().solar.status, 'stale');
  assert.equal(solarValue(dashboard), '0 W');
  assert.equal(dashboard.element.querySelector('.mlph-energy-power').title, '');
  fixture.listener(states('55', '75'));
  assert.equal(dashboard.getModel().grid.status, 'available');
  assert.equal(gridValue(dashboard), '+55 W');
  assert.equal(solarValue(dashboard), '75 W');
  assert.equal(dashboard.element.querySelector('.mlph-energy-solar-power').title, '');
});

test('readings age without disappearing or requiring another provider event', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  await dashboard.start();
  fixture.listener({
    ...states(),
    'sensor.grid': entity('sensor.grid', '10', 'W', { receivedAt: new Date(Date.now() - 15 * 60000 + 100).toISOString() }),
  });
  assert.equal(dashboard.getModel().gridPower, 10);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(dashboard.getModel().gridPower, 10);
  assert.equal(dashboard.getModel().grid.status, 'stale');
  assert.equal(gridValue(dashboard), '+10 W');
  assert.doesNotMatch(dashboard.element.textContent, /Stale/);
});

test('disconnect clears readings and reconnect waits for fresh data, not cached values', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  let connection;
  fixture.provider.subscribeConnectionStatus = listener => {
    connection = listener;
    listener({ connected: true });
    return () => {};
  };
  await dashboard.start();
  assert.equal(dashboard.getModel().gridPower, 1250);
  connection({ connected: false });
  assert.equal(gridValue(dashboard), 'Disconnected');
  assert.equal(solarValue(dashboard), 'Disconnected');
  fixture.listener(states('999', '888'));
  assert.equal(dashboard.getModel().gridPower, null);
  const fresh = deferred();
  fixture.provider.getEntities = () => fresh.promise;
  connection('connected');
  assert.equal(dashboard.getModel().gridPower, null);
  fresh.resolve(states('25', '0'));
  await tick();
  assert.equal(dashboard.getModel().gridPower, 25);
  connection({ status: 'disconnected' });
  assert.equal(dashboard.getModel().gridPower, null);
  assert.equal(dashboard.getModel().connected, false);
});

test('async initial connection status cannot override newer connection events', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  const status = deferred();
  fixture.provider.getConnectionStatus = () => status.promise;
  fixture.provider.subscribeConnectionStatus = listener => {
    listener({ connected: true });
    return () => {};
  };
  const started = dashboard.start();
  await tick();
  status.resolve({ connected: false });
  await started;
  assert.equal(dashboard.getModel().connected, true);
  assert.equal(dashboard.getModel().gridPower, 1250);
});

test('initial disconnected and failed connection status never present numeric readings as live', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  fixture.provider.getConnectionStatus = async () => ({ connected: false });
  await dashboard.start();
  assert.equal(gridValue(dashboard), 'Disconnected');
  fixture.provider.getConnectionStatus = async () => { throw new Error('HA offline'); };
  await dashboard.start();
  assert.equal(dashboard.getModel().gridPower, null);
  assert.match(dashboard.element.textContent, /HA offline/);
});

test('settings contain exactly two text mappings and one submit; catalog loads only on focus', async t => {
  const saved = [];
  const { dashboard, fixture, settings } = dashboardFixture(t, {
    onConfigChange(value) {
      saved.push(value);
      dashboard.refreshConfiguration();
      assert.equal(field(settings, 'gridEntityId').value, value.gridEntityId);
      assert.equal(field(settings, 'solarEntityId').value, value.solarEntityId);
    },
  });
  fixture.states['sensor.energy'] = entity('sensor.energy', '42', 'kWh');
  await dashboard.start();
  assert.equal(settings.querySelectorAll('input').length, 2);
  assert.deepEqual(settings.querySelectorAll('input').map(input => input.type), ['text', 'text']);
  assert.equal(settings.querySelectorAll('button').length, 1);
  assert.equal(settings.querySelector('button').textContent, 'Apply electricity configuration');
  assert.equal(settings.querySelector('button').type, 'submit');
  assert.equal(settings.querySelectorAll('select').length, 0);
  assert.doesNotMatch(settings.textContent, /tariff|history|statistic|source role|Add source/i);
  const grid = field(settings, 'gridEntityId'), solar = field(settings, 'solarEntityId');
  assert.equal(grid.value, 'sensor.grid');
  assert.equal(solar.value, 'sensor.solar');
  await grid.dispatch('focus');
  assert.deepEqual(fixture.reads, [{ ids: ['sensor.grid', 'sensor.solar'] }, undefined]);
  assert.deepEqual(settings.querySelectorAll('option').map(option => option.value), ['sensor.grid', 'sensor.solar']);
  assert.equal(grid.getAttribute('list'), settings.querySelector('datalist').id);
  grid.value = 'sensor.new_grid';
  solar.value = '';
  await grid.dispatch('input');
  assert.deepEqual(saved, []);
  assert.equal(dashboard.getModel().config.gridEntityId, 'sensor.grid');
  assert.equal(fixture.subscriptions.length, 1);
  await settings.querySelector('form').dispatch('submit');
  assert.deepEqual(saved, [{ gridEntityId: 'sensor.new_grid', solarEntityId: '' }]);
  assert.deepEqual(dashboard.getModel().config, saved[0]);
  assert.deepEqual(fixture.subscriptions[1].ids, ['sensor.new_grid']);
  assert.equal(feedback(settings), 'Electricity configuration saved.');
  assert.deepEqual(fixture.forbidden, []);
});

test('project operations gate inputs, submit, and catalog; hidden dashboard does not hide settings', async t => {
  let editable = false;
  const saved = [];
  const { dashboard, fixture, settings } = dashboardFixture(t, {
    canConfigure: () => editable, onConfigChange: value => saved.push(value),
  });
  await dashboard.start();
  dashboard.setVisible(false);
  assert.equal(settings.querySelector('form').hidden, false);
  assert.equal(settings.querySelector('button').disabled, true);
  assert.ok(settings.querySelectorAll('input').every(input => input.disabled));
  const grid = field(settings, 'gridEntityId');
  grid.value = 'sensor.untrusted';
  await grid.dispatch('focus');
  await settings.querySelector('form').dispatch('submit');
  assert.deepEqual(saved, []);
  assert.match(feedback(settings), /current project operation/);
  assert.equal(fixture.reads.length, 1);
  editable = true;
  dashboard.refreshConfiguration();
  assert.equal(grid.value, 'sensor.grid');
  assert.ok(settings.querySelectorAll('input').every(input => !input.disabled));
  assert.equal(settings.querySelector('button').disabled, false);
  editable = false;
  await settings.querySelector('form').dispatch('submit');
  assert.deepEqual(saved, []);
  assert.equal(settings.querySelector('button').disabled, true);
});

test('read-only hosting and invalid IDs or known kWh entities produce local configuration errors', async t => {
  const { dashboard, fixture, settings } = dashboardFixture(t);
  await dashboard.start();
  await settings.querySelector('form').dispatch('submit');
  assert.match(feedback(settings), /read-only/);
  assert.equal(settings.querySelector('button').disabled, true);
  const editableSettings = document.createElement('div'), saved = [];
  const editable = createEnergyDashboard({
    configurationContainer: editableSettings, provider: fixture.provider,
    getConfig: () => config, onConfigChange: value => saved.push(value),
  });
  t.after(() => editable.dispose());
  await editable.start();
  const grid = field(editableSettings, 'gridEntityId');
  grid.value = 'not an id';
  await editableSettings.querySelector('form').dispatch('submit');
  assert.match(feedback(editableSettings), /Invalid entity ID/);
  fixture.states['sensor.total'] = entity('sensor.total', '20', 'kWh');
  await grid.dispatch('focus');
  grid.value = 'sensor.total';
  await editableSettings.querySelector('form').dispatch('submit');
  assert.match(feedback(editableSettings), /never kWh/);
  assert.deepEqual(saved, []);
  assert.equal(gridValue(editable), '+1,250 W');
});

test('catalog errors remain local and saving failures preserve the applied configuration', async t => {
  const { dashboard, fixture, settings } = dashboardFixture(t, {
    onConfigChange: async () => { throw new Error('Draft unavailable'); },
  });
  await dashboard.start();
  fixture.provider.getEntities = () => { throw new Error('Catalog offline'); };
  const grid = field(settings, 'gridEntityId');
  await grid.dispatch('focus');
  assert.match(feedback(settings), /Entity catalog unavailable: Catalog offline/);
  assert.equal(gridValue(dashboard), '+1,250 W');
  grid.value = 'sensor.other';
  await settings.querySelector('form').dispatch('submit');
  assert.match(feedback(settings), /Configuration failed: Draft unavailable/);
  assert.equal(settings.querySelector('button').disabled, false);
  assert.equal(dashboard.getModel().config.gridEntityId, 'sensor.grid');
});

test('configuration changes invalidate pending catalog responses and their error feedback', async t => {
  const { dashboard, fixture, settings } = dashboardFixture(t, { onConfigChange() {} });
  await dashboard.start();
  const catalog = deferred();
  fixture.provider.getEntities = filter => filter ? states() : catalog.promise;
  const loading = field(settings, 'gridEntityId').dispatch('focus');
  await dashboard.update({ config: { gridEntityId: '', solarEntityId: '' } });
  catalog.reject(new Error('Outdated catalog error'));
  await loading;
  assert.equal(settings.querySelectorAll('option').length, 0);
  assert.doesNotMatch(feedback(settings), /Outdated catalog error/);
  assert.equal(gridValue(dashboard), 'Unconfigured');
});

test('pending save is gated and cannot overwrite a newer project configuration or disposed UI', async t => {
  const save = deferred(), saved = [];
  const { dashboard, settings } = dashboardFixture(t, {
    onConfigChange: value => { saved.push(value); return save.promise; },
  });
  await dashboard.start();
  field(settings, 'gridEntityId').value = 'sensor.old_draft';
  const submitting = settings.querySelector('form').dispatch('submit');
  assert.equal(settings.querySelector('button').disabled, true);
  await settings.querySelector('form').dispatch('submit');
  assert.equal(saved.length, 1);
  await dashboard.update({ config: { gridEntityId: 'sensor.new_project', solarEntityId: '' } });
  save.resolve();
  await submitting;
  assert.equal(dashboard.getModel().config.gridEntityId, 'sensor.new_project');
  assert.equal(field(settings, 'gridEntityId').value, 'sensor.new_project');
  assert.doesNotMatch(feedback(settings), /configuration saved/);
  const secondSave = deferred();
  const secondSettings = document.createElement('div');
  const second = createEnergyDashboard({ configurationContainer: secondSettings, onConfigChange: () => secondSave.promise });
  const secondSubmit = secondSettings.querySelector('form').dispatch('submit');
  second.dispose();
  secondSave.resolve();
  await secondSubmit;
  assert.equal(secondSettings.children.length, 0);
});

test('legacy mappings never reinterpret home consumption or separate import/export as signed grid power', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  const source = (role, id, extra = {}) => ({ role, powerEntityId: id, ...extra });
  const cases = [
    {
      sources: [source('grid-import', 'sensor.grid'), source('home', 'sensor.home'), source('solar', 'sensor.solar'), source('circuit', 'sensor.device')],
      expected: config,
    },
    {
      sources: [{ role: 'home', kind: 'power', entityId: 'sensor.home' }, source('solar', 'sensor.solar')],
      expected: { gridEntityId: '', solarEntityId: 'sensor.solar' }, issue: /home consumption is not grid flow/i,
    },
    {
      sources: [source('grid', 'sensor.grid'), source('grid', 'sensor.grid'), source('solar', 'sensor.solar')],
      expected: config,
    },
    {
      sources: [source('grid-import', 'sensor.a'), source('grid-import', 'sensor.b'), source('home', 'sensor.home')],
      expected: { gridEntityId: '', solarEntityId: '' }, issue: /ambiguous/i,
    },
    {
      sources: [source('home', 'sensor.a'), source('home', 'sensor.b'), source('solar', 'sensor.a'), source('solar', 'sensor.b')],
      expected: { gridEntityId: '', solarEntityId: '' }, issue: /ambiguous/i,
    },
    {
      sources: [source('grid-import', 'sensor.grid', { signConvention: 'negative' }), source('home', 'sensor.home')],
      expected: { gridEntityId: '', solarEntityId: '' }, issue: /compatible/i,
    },
    {
      sources: [{ role: 'grid-import', energyEntityId: 'sensor.meter' }, source('grid-export', 'sensor.export'), source('circuit', 'sensor.device')],
      expected: { gridEntityId: '', solarEntityId: '' }, issue: /single signed grid entity/i,
    },
    {
      sources: [source('grid-import', 'sensor.import'), source('grid-export', 'sensor.export'), source('solar', 'sensor.solar')],
      expected: { gridEntityId: '', solarEntityId: 'sensor.solar' }, issue: /single signed grid entity/i,
    },
    {
      sources: [source('circuit', 'sensor.grid_power'), source('battery', 'sensor.solar_power')],
      expected: { gridEntityId: '', solarEntityId: '' },
    },
    {
      sources: [source('grid-import', 'sensor.grid'), source('solar', 'sensor.solar')],
      gridEntityId: '', solarEntityId: '',
      expected: { gridEntityId: '', solarEntityId: '' },
    },
    {
      sources: [source('grid-import', 'sensor.grid'), source('solar', 'sensor.solar')],
      gridEntityId: 'sensor.explicit',
      expected: { gridEntityId: 'sensor.explicit', solarEntityId: 'sensor.solar' },
    },
  ];
  for (const { expected, issue, ...legacy } of cases) {
    const subscriptions = fixture.subscriptions.length;
    await dashboard.update({ config: legacy });
    assert.deepEqual(dashboard.getModel().config, expected);
    if (issue) assert.match(dashboard.getModel().configurationIssues.join(' '), issue);
    const ids = [...new Set(Object.values(expected).filter(Boolean))];
    if (ids.length) assert.deepEqual(fixture.subscriptions.at(-1).ids, ids);
    else assert.equal(fixture.subscriptions.length, subscriptions);
  }
  assert.deepEqual(fixture.forbidden, []);
});

test('saving empty mappings replaces legacy configuration with exactly two blank references', async t => {
  const saved = [];
  const { dashboard, fixture, settings } = dashboardFixture(t, {
    getConfig: () => ({ sources: [
      { role: 'home', powerEntityId: 'sensor.grid' }, { role: 'solar', powerEntityId: 'sensor.solar' },
    ], tariff: { type: 'fixed' } }),
    onConfigChange: value => saved.push(value),
  });
  await dashboard.start();
  field(settings, 'gridEntityId').value = '';
  field(settings, 'solarEntityId').value = '';
  await settings.querySelector('form').dispatch('submit');
  assert.deepEqual(saved, [{ gridEntityId: '', solarEntityId: '' }]);
  assert.equal(gridValue(dashboard), 'Unconfigured');
  assert.equal(solarValue(dashboard), 'Unconfigured');
  assert.equal(fixture.subscriptions.length, 1);
});

test('only one configured ID is subscribed and duplicate mapping IDs are deduplicated', async t => {
  const { dashboard, fixture } = dashboardFixture(t, { getConfig: () => ({ solarEntityId: 'sensor.solar' }) });
  await dashboard.start();
  assert.deepEqual(fixture.subscriptions[0].ids, ['sensor.solar']);
  assert.equal(gridValue(dashboard), 'Unconfigured');
  assert.equal(solarValue(dashboard), '600 W');
  await dashboard.update({ config: { gridEntityId: 'sensor.grid', solarEntityId: 'sensor.grid' } });
  assert.deepEqual(fixture.subscriptions[1].ids, ['sensor.grid']);
});

test('new live updates win over an older asynchronous initial snapshot', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  const snapshot = deferred();
  fixture.provider.getEntities = () => snapshot.promise;
  const starting = dashboard.start();
  await tick();
  fixture.listener(states('-42', '18'));
  snapshot.resolve(states('999', '888'));
  await starting;
  assert.equal(dashboard.getModel().gridPower, -42);
  assert.equal(dashboard.getModel().solarPower, 18);
});

test('reconfiguration ignores late snapshots, callbacks and async unsubscribers from previous binding', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  const snapshot = deferred(), subscription = deferred();
  let oldListener, oldStops = 0;
  fixture.provider.getEntities = () => snapshot.promise;
  fixture.provider.subscribeEntities = (ids, listener) => { oldListener = listener; return subscription.promise; };
  const starting = dashboard.start();
  await tick();
  const next = fixtureProvider();
  next.states = { 'sensor.next': entity('sensor.next', '-75') };
  await dashboard.update({ provider: next.provider, config: { gridEntityId: 'sensor.next', solarEntityId: '' } });
  assert.equal(dashboard.getModel().gridPower, -75);
  oldListener(states('777', '888'));
  snapshot.resolve(states('999', '888'));
  subscription.resolve(async () => { oldStops++; });
  await starting;
  assert.equal(oldStops, 1);
  assert.equal(dashboard.getModel().gridPower, -75);
  assert.equal(solarValue(dashboard), 'Unconfigured');
  dashboard.dispose();
  await tick();
  assert.equal(next.stops, 1);
});

test('dispose cleans late entity and connection subscriptions and ignores pending catalog loads', async t => {
  const { dashboard, fixture, document, settings } = dashboardFixture(t, { onConfigChange() {} });
  const entities = deferred(), connection = deferred(), catalog = deferred();
  let entityStops = 0, connectionStops = 0, listener;
  fixture.provider.getEntities = filter => filter ? states() : catalog.promise;
  fixture.provider.subscribeEntities = (ids, callback) => { listener = callback; return entities.promise; };
  fixture.provider.subscribeConnectionStatus = callback => { callback(true); return connection.promise; };
  const starting = dashboard.start();
  await tick();
  const loadingCatalog = field(settings, 'gridEntityId').dispatch('focus');
  dashboard.dispose();
  dashboard.dispose();
  assert.equal(document.head.children.length, 0);
  assert.equal(settings.children.length, 0);
  assert.equal(document.body.children.length, 1);
  assert.equal(document.documentElement.style.getPropertyValue('--energy-hud-height'), '');
  entities.resolve(() => { entityStops++; });
  connection.resolve(() => { connectionStops++; });
  catalog.resolve({ 'sensor.late': entity('sensor.late', '100') });
  listener(states('999', '999'));
  await Promise.all([starting, loadingCatalog]);
  assert.equal(entityStops, 1);
  assert.equal(connectionStops, 1);
  assert.notEqual(dashboard.getModel().gridPower, 999);
});

test('entity load and subscription errors clear power and surface status; cleanup errors are reported', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  await dashboard.start();
  fixture.provider.getEntities = () => { throw new Error('Read failed'); };
  await dashboard.refresh();
  assert.equal(dashboard.getModel().gridPower, null);
  assert.match(dashboard.element.textContent, /Read failed/);
  fixture.provider.getEntities = () => states();
  fixture.provider.subscribeEntities = async () => { throw new Error('Subscription denied'); };
  await dashboard.start();
  assert.equal(dashboard.getModel().gridPower, null);
  assert.match(dashboard.element.textContent, /Subscription denied/);
  const errors = t.mock.method(console, 'error', () => {});
  fixture.provider.subscribeEntities = () => () => { throw new Error('Cleanup failed'); };
  await dashboard.start();
  dashboard.dispose();
  await tick();
  assert.equal(errors.mock.callCount(), 1);
  assert.match(errors.mock.calls[0].arguments[1].message, /Cleanup failed/);
});

test('connection subscription and unsubscribe errors are surfaced without unhandled rejections', async t => {
  const { dashboard, fixture, settings } = dashboardFixture(t);
  fixture.provider.subscribeConnectionStatus = () => { throw new Error('Status denied'); };
  await dashboard.start();
  assert.match(dashboard.element.textContent, /Status denied/);
  assert.equal(dashboard.getModel().gridPower, null);
  fixture.provider.subscribeConnectionStatus = listener => {
    listener(true);
    return async () => { throw new Error('Status cleanup failed'); };
  };
  await dashboard.start();
  delete fixture.provider.subscribeConnectionStatus;
  await dashboard.start();
  await tick();
  assert.match(feedback(settings), /Connection cleanup failed: Status cleanup failed/);
  assert.match(dashboard.element.textContent, /Connection cleanup failed: Status cleanup failed/);
});

test('dispose can await established asynchronous entity and connection cleanup', async t => {
  const { dashboard, fixture } = dashboardFixture(t);
  const entityCleanup = deferred(), connectionCleanup = deferred();
  let entitiesStopped = false, connectionStopped = false;
  fixture.provider.subscribeEntities = () => async () => {
    await entityCleanup.promise;
    entitiesStopped = true;
  };
  fixture.provider.subscribeConnectionStatus = listener => {
    listener(true);
    return async () => {
      await connectionCleanup.promise;
      connectionStopped = true;
    };
  };
  await dashboard.start();
  const disposing = dashboard.dispose();
  assert.equal(entitiesStopped, false);
  entityCleanup.resolve();
  connectionCleanup.resolve();
  await disposing;
  assert.equal(entitiesStopped, true);
  assert.equal(connectionStopped, true);
});

test('missing provider, invalid configuration and unsupported entity APIs are explicit, not live', async t => {
  const { dashboard } = dashboardFixture(t, { provider: undefined });
  await dashboard.start();
  assert.match(dashboard.element.textContent, /No Home Assistant provider/);
  assert.equal(dashboard.getModel().gridPower, null);
  await dashboard.update({ provider: {}, config });
  assert.match(dashboard.element.textContent, /unsupported/);
  await dashboard.update({ config: { gridEntityId: 123, solarEntityId: 'not valid' } });
  assert.deepEqual(dashboard.getModel().config, { gridEntityId: '', solarEntityId: '' });
  assert.match(dashboard.element.textContent, /invalid entity ID/);
});

test('hiding clears HUD height without stopping live data or settings; disposal removes height', async t => {
  const { dashboard, fixture, document, settings } = dashboardFixture(t);
  await dashboard.start();
  const style = document.documentElement.style;
  assert.equal(style.getPropertyValue('--energy-hud-height'), '140px');
  dashboard.setVisible(false);
  assert.equal(dashboard.element.hidden, true);
  assert.equal(style.getPropertyValue('--energy-hud-height'), '0px');
  fixture.listener(states('0', '0'));
  assert.equal(style.getPropertyValue('--energy-hud-height'), '0px');
  assert.equal(settings.hidden, false);
  assert.equal(fixture.stops, 0);
  dashboard.setVisible(true);
  assert.equal(style.getPropertyValue('--energy-hud-height'), '140px');
  dashboard.dispose();
  await tick();
  assert.equal(style.getPropertyValue('--energy-hud-height'), '');
  assert.equal(fixture.stops, 1);
});

test('shared server provider uses scoped states and connection status only, with no websocket commands', async t => {
  installDocument(t);
  const requests = [];
  const provider = createServerProvider({
    pollIntervalMs: 3600000,
    fetchImpl: async url => {
      requests.push(url);
      let body;
      if (url === '/api/ha/status') body = { connected: true };
      else if (url.startsWith('/api/ha/states?ids=')) {
        assert.deepEqual(new URL(url, 'http://localhost').searchParams.get('ids').split(','), ['sensor.grid', 'sensor.solar']);
        body = { states: states('-125', '900') };
      } else throw new Error(`Unexpected request: ${url}`);
      return { ok: true, json: async () => body };
    },
  });
  const dashboard = createEnergyDashboard({ provider, getConfig: () => config });
  t.after(async () => { dashboard.dispose(); await provider.dispose(); });
  await dashboard.start();
  assert.equal(dashboard.getModel().gridPower, -125);
  assert.equal(dashboard.getModel().solarPower, 900);
  assert.equal(gridValue(dashboard), '-125 W');
  assert.ok(requests.every(url => url === '/api/ha/status' || url.startsWith('/api/ha/states?ids=')));
});

test('electricity and weather share the same depth in a fixed scrolling overlay stack', async () => {
  const css = await readFile(new URL('../../viewer/src/widgets/energy-dashboard.css', import.meta.url), 'utf8');
  const weatherCss = await readFile(new URL('../../viewer/src/widgets/weather-widget.css', import.meta.url), 'utf8');
  const shellCss = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  assert.match(css, /position:\s*relative/);
  assert.match(css, /width:\s*100%/);
  assert.match(shellCss, /\.monitoring-stack\s*\{[^}]*position:\s*fixed/);
  assert.match(shellCss, /\.monitoring-stack\s*\{[^}]*flex-direction:\s*column/);
  assert.match(shellCss, /\.monitoring-stack\s*\{[^}]*overflow:\s*auto/);
  assert.doesNotMatch(css, /(?:^|[;{]\s*)right:/);
  for (const property of ['z-index', 'box-shadow']) {
    const declaration = new RegExp(`${property}:\\s*([^;]+);`);
    assert.equal(css.match(declaration)?.[1], weatherCss.match(declaration)?.[1], `${property} matches weather`);
  }
});
