import { createEntitySource } from '../ha/binding-ui.js';
import { entityAvailable } from '../ha/data-utils.js';
import { ENTITY_ID_PATTERN } from '../ha/domain-adapters.js';
import { normalizeEnergySource, normalizePower } from '../ha/energy-provider.js';
import { el, installWidgetStyle, isolatePointers, metricText } from '../lib/widget-utils.js';

let sequence = 0;
const STALE_AFTER_MS = 15 * 60 * 1000;
const MAPPINGS = [
  ['gridEntityId', 'Grid import / export entity', 'sensor.grid_power'],
  ['solarEntityId', 'Solar generation entity', 'sensor.solar_power'],
];

export function energyCoverageLabel(summary) {
  if (!summary || summary.value === null) return 'Unavailable - no valid Recorder changes';
  return `${summary.partial ? 'Partial' : 'Complete'} · ${(summary.coverage * 100).toFixed(0)}% time coverage`;
}

export function energyValueLabel(value, unit = 'kWh', locale) {
  if (!Number.isFinite(value)) return 'Unavailable';
  if (unit === 'W' && Math.abs(value) >= 1000) return metricText(value / 1000, 'kW', locale);
  return metricText(value, unit, locale);
}

export function energyCostLabel(cost, locale) {
  if (!cost || !Number.isFinite(cost.value)) return 'Cost unavailable';
  return `${new Intl.NumberFormat(locale, {
    style: 'currency', currency: cost.currency, minimumFractionDigits: 1, maximumFractionDigits: 1,
  }).format(cost.value)} (${cost.status === 'partial' ? 'partial ' : ''}estimate)`;
}

function electricityConfiguration(raw = {}) {
  const config = {}, issues = [];
  const sources = Array.isArray(raw.sources)
    ? raw.sources.filter(source => source && typeof source === 'object').map(normalizeEnergySource) : [];
  for (const [key, label] of MAPPINGS) {
    let value = '';
    if (Object.hasOwn(raw, key)) {
      value = raw[key] ?? '';
    } else {
      const grid = sources.filter(source => ['grid', 'grid-import'].includes(source.role));
      const candidates = key === 'solarEntityId' ? sources.filter(source => source.role === 'solar') : grid;
      const ids = [...new Set(candidates.map(source => source.powerEntityId).filter(Boolean))];
      if (key === 'gridEntityId' && sources.some(source => source.role === 'grid-export')) {
        issues.push(`${label}: separate import/export mappings need a single signed grid entity in Settings.`);
      } else if (ids.length > 1) issues.push(`${label}: ambiguous legacy mappings; select one entity in Settings.`);
      else if (ids.length === 1 && candidates.every(source => !source.signConvention || source.signConvention === 'positive')) value = ids[0];
      else if (candidates.length) issues.push(`${label}: no unique compatible power mapping; select a signed W / kW entity in Settings.`);
      else if (key === 'gridEntityId' && sources.some(source => source.role === 'home')) {
        issues.push(`${label}: select a signed grid entity in Settings; home consumption is not grid flow.`);
      }
    }
    if (typeof value !== 'string' || (value.trim() && !ENTITY_ID_PATTERN.test(value.trim()))) {
      issues.push(`${label}: invalid entity ID; use domain.object_id.`);
      value = '';
    }
    config[key] = value.trim();
  }
  return { config, issues };
}

function powerUnit(entity) {
  const unit = entity?.attributes?.unit_of_measurement ?? entity?.unit;
  return ['W', 'kW'].includes(unit) ? unit : null;
}

function connectionValue(status) {
  if (typeof status === 'boolean') return status;
  if (typeof status?.connected === 'boolean') return status.connected;
  const value = typeof status === 'string' ? status : status?.status ?? status?.state;
  return value === 'connected' ? true : value === 'unknown' || value == null ? null : false;
}

function powerReading(entityId, active, now) {
  if (!entityId) return { entityId, value: null, status: 'unconfigured', reason: '—' };
  const entity = active?.states[entityId];
  const reading = { entityId, value: null, status: 'unavailable', reason: '—' };
  if (active?.connected === false) {
    return active.lastKnown?.[entityId] ?? { ...reading, status: 'disconnected' };
  }
  if (!entityAvailable(entity)) return reading;
  const unit = powerUnit(entity);
  if (!unit) return { ...reading, reason: '—' };
  const value = normalizePower(entity.state, unit);
  if (!Number.isFinite(value)) return reading;
  const reportedAt = entity.last_reported ?? entity.receivedAt ?? entity.last_updated ?? entity.lastUpdated;
  const parsedAt = reportedAt == null ? active.receivedAt : Date.parse(reportedAt);
  const expiresAt = Number.isFinite(parsedAt) ? parsedAt + STALE_AFTER_MS : active.receivedAt + STALE_AFTER_MS;
  let result;
  if (entity.stale === true || entity.availability === 'stale' || now >= expiresAt) {
    result = { entityId, value, status: 'stale', reason: 'Last reported reading; waiting for an update' };
  } else if (active.connected !== true) {
    result = { ...reading, reason: 'Waiting for Home Assistant connection' };
  } else {
    result = { entityId, value, status: 'available', reason: '', expiresAt };
  }
  if (result.value !== null) active.lastKnown[entityId] = {
    ...result, status: 'disconnected', reason: 'Last known reading; reconnecting', expiresAt: Infinity,
  };
  return result;
}

export function createEnergyDashboard({
  container = document.body, configurationContainer, canConfigure = () => true,
  provider, getConfig = () => ({}), onConfigChange, now = Date.now,
} = {}) {
  const removeStyle = installWidgetStyle(new URL('./energy-dashboard.css', import.meta.url));
  const root = el('section', null, 'mlph-energy');
  root.setAttribute('aria-label', 'Electricity dashboard');
  isolatePointers(root);
  const readings = el('dl', null, 'mlph-energy-readings');
  function readingRow(title, className) {
    const row = el('div', null, 'mlph-energy-reading');
    const value = el('strong', 'Unconfigured', className);
    const detail = el('small');
    const description = el('dd');
    description.append(value, detail);
    row.append(el('dt', title), description);
    readings.append(row);
    return { value, detail };
  }
  const grid = readingRow('Grid', 'mlph-energy-power');
  const solar = readingRow('Solar generation', 'mlph-energy-solar-power');
  const status = el('p', null, 'mlph-energy-status');
  status.setAttribute('role', 'status');
  root.append(el('h2', 'Electricity'), readings, status);
  container.append(root);

  const configuration = configurationContainer ? el('section', null, 'mlph-energy-configuration') : null;
  const setup = configuration ? el('form', null, 'mlph-energy-setup') : null;
  const feedback = el('p', null, 'mlph-energy-setup-feedback');
  feedback.setAttribute('role', 'status');
  const guidance = el('p', null, 'mlph-energy-configuration-guidance');
  const catalog = el('datalist');
  catalog.id = `mlph-electricity-entities-${++sequence}`;
  const fields = new Map();
  const apply = el('button', 'Apply electricity configuration');
  apply.type = 'submit';
  let disposed = false, saving = false, binding = null, catalogSource = null, model;
  let currentConfig = getConfig, configurationGeneration = 0;
  let resolved = electricityConfiguration(currentConfig() ?? {});
  const hudStyle = document.documentElement?.style;

  function syncHudHeight() {
    const height = disposed || root.hidden ? 0 : Math.ceil(root.getBoundingClientRect?.().height ?? root.offsetHeight ?? 0);
    hudStyle?.setProperty('--energy-hud-height', `${height}px`);
  }
  function emit() {
    if (disposed) return;
    const clock = now();
    const gridReading = powerReading(resolved.config.gridEntityId, binding, clock);
    let solarReading = powerReading(resolved.config.solarEntityId, binding, clock);
    if (solarReading.value !== null) solarReading = { ...solarReading, value: Math.abs(solarReading.value) };
    model = {
      config: { ...resolved.config }, configurationIssues: [...resolved.issues],
      grid: gridReading, solar: solarReading, gridPower: gridReading.value, solarPower: solarReading.value,
      connected: binding?.connected ?? null, error: binding?.error ?? '',
    };
    grid.value.textContent = gridReading.value === null ? gridReading.reason
      : `${gridReading.value > 0 ? '+' : ''}${metricText(gridReading.value, 'W')}`;
    grid.detail.textContent = gridReading.value === null ? ''
      : gridReading.value > 0 ? 'Importing' : gridReading.value < 0 ? 'Exporting' : 'No import / export';
    solar.value.textContent = solarReading.value === null ? solarReading.reason : metricText(solarReading.value, 'W');
    grid.value.title = gridReading.reason;
    solar.value.title = solarReading.reason;
    solar.detail.textContent = '';
    status.textContent = [binding?.error, ...resolved.issues,
      binding?.connected === false ? 'Home Assistant reconnecting · showing last known readings when available.' : '',
      !resolved.config.gridEntityId || !resolved.config.solarEntityId ? 'Configure electricity entities in Settings.' : '',
    ].filter(Boolean).join(' ');
    status.hidden = !status.textContent;
    if (binding) {
      clearTimeout(binding.staleTimer);
      const expiry = Math.min(...[gridReading, solarReading].map(reading => reading.expiresAt ?? Infinity));
      if (Number.isFinite(expiry)) {
        binding.staleTimer = setTimeout(emit, Math.max(1, expiry - clock));
        binding.staleTimer.unref?.();
      }
    }
    syncHudHeight();
  }
  function restriction() {
    if (!canConfigure()) return 'Wait for the current project operation to finish.';
    if (!onConfigChange) return 'Configuration is read-only in this hosting mode.';
    return '';
  }
  function syncAccess() {
    if (disposed || !setup) return;
    const reason = restriction();
    guidance.textContent = reason || 'Signed grid power: positive imports, negative exports, zero means neither. Select W / kW power entities.';
    for (const input of fields.values()) input.disabled = Boolean(reason) || saving;
    apply.disabled = Boolean(reason) || saving;
  }
  function discardCatalog() {
    void catalogSource?.dispose();
    catalogSource = null;
    catalog.replaceChildren();
  }
  function loadCatalog() {
    if (disposed || restriction() || saving) return;
    if (!catalogSource) {
      const selectedProvider = provider;
      catalogSource = createEntitySource({
        getEntities() {
          if (!selectedProvider?.getEntities) throw new Error('Entity catalog is unsupported by this provider.');
          return selectedProvider.getEntities();
        },
        onChange(states) {
          catalog.replaceChildren();
          for (const [id, entity] of Object.entries(states).sort(([a], [b]) => a.localeCompare(b))) {
            if (!ENTITY_ID_PATTERN.test(id) || !powerUnit(entity)) continue;
            const option = el('option');
            option.value = id;
            option.label = entity.attributes?.friendly_name ?? id;
            catalog.append(option);
          }
        },
        onError(message) { feedback.textContent = `Entity catalog unavailable: ${message}`; },
      });
    }
    return catalogSource.refresh();
  }
  if (configuration) {
    isolatePointers(configuration);
    configuration.append(setup);
    for (const [key, title, placeholder] of MAPPINGS) {
      const label = el('label', title), input = el('input');
      input.type = 'text';
      input.name = key;
      input.placeholder = placeholder;
      input.setAttribute('aria-label', title);
      input.setAttribute('list', catalog.id);
      input.setAttribute('autocomplete', 'off');
      input.addEventListener('focus', loadCatalog);
      label.append(input);
      setup.append(label);
      fields.set(key, input);
    }
    setup.append(catalog, guidance, apply, feedback);
    configurationContainer.append(configuration);
  }
  function refreshConfiguration({ force = false } = {}) {
    if (disposed) return;
    if (saving && !force) { syncAccess(); return; }
    ++configurationGeneration;
    discardCatalog();
    const next = electricityConfiguration(currentConfig() ?? {});
    for (const [key, input] of fields) input.value = next.config[key];
    feedback.textContent = next.issues.join(' ');
    syncAccess();
  }
  async function cleanupConnection(active, off) {
    if (typeof off !== 'function') throw new TypeError('Connection subscription must return an unsubscribe function.');
    if (active.stopped) {
      await off();
    } else {
      active.unsubscribeConnection = off;
    }
  }
  function stopBinding(active) {
    if (!active || active.stopped) return active?.cleanup;
    active.stopped = true;
    clearTimeout(active.staleTimer);
    const cleanup = [active.source.dispose()];
    const off = active.unsubscribeConnection;
    active.unsubscribeConnection = null;
    if (off) {
      cleanup.push(Promise.resolve().then(off).catch(error => {
        if (disposed) console.error('Electricity connection cleanup failed', error);
        else {
          feedback.textContent = `Connection cleanup failed: ${error.message}`;
          binding.error = feedback.textContent;
          emit();
        }
      }));
    }
    active.cleanup = Promise.all(cleanup);
    return active.cleanup;
  }
  async function start() {
    if (disposed) return;
    stopBinding(binding);
    resolved = electricityConfiguration(currentConfig() ?? {});
    const selectedProvider = provider;
    const ids = [...new Set(Object.values(resolved.config).filter(Boolean))];
    const active = {
      states: {}, lastKnown: {}, receivedAt: null, connected: selectedProvider ? true : false,
      error: '', stopped: false, statusVersion: 0,
    };
    const isCurrent = () => !disposed && binding === active && !active.stopped;
    active.source = createEntitySource({
      provider: selectedProvider,
      getEntities() {
        if (!selectedProvider?.getEntities) throw new Error('Entity readings are unsupported by this provider.');
        return selectedProvider.getEntities({ ids });
      },
      onChange(states) {
        if (!isCurrent()) return;
        if (active.connected !== false) active.states = Object.fromEntries(ids.map(id => [id, states[id] ?? null]));
        active.receivedAt = now();
        active.error = '';
        emit();
      },
      onError(message) {
        if (!isCurrent()) return;
        active.error = `Electricity unavailable: ${message}`;
        emit();
      },
    });
    binding = active;
    if (ids.length && !selectedProvider) active.error = 'No Home Assistant provider selected.';
    if (ids.length && (selectedProvider?.getConnectionStatus || selectedProvider?.subscribeConnectionStatus)) active.connected = null;
    emit();
    if (!ids.length || !selectedProvider) return model;
    function setConnection(status) {
      if (!isCurrent()) return;
      const previous = active.connected;
      active.connected = connectionValue(status);
      if (active.connected === true && previous !== true && selectedProvider.getEntities) void active.source.refresh();
      emit();
    }
    const tasks = [];
    if (selectedProvider.getConnectionStatus) {
      const version = active.statusVersion;
      tasks.push(Promise.resolve().then(() => selectedProvider.getConnectionStatus()).then(status => {
        if (isCurrent() && version === active.statusVersion) setConnection(status);
      }).catch(error => {
        if (!isCurrent() || version !== active.statusVersion) return;
        setConnection(false);
        active.error = `Connection status unavailable: ${error.message}`;
        emit();
      }));
    }
    if (selectedProvider.subscribeConnectionStatus) {
      tasks.push(Promise.resolve().then(() => {
        if (!isCurrent()) return;
        return selectedProvider.subscribeConnectionStatus(status => {
          if (!isCurrent()) return;
          ++active.statusVersion;
          setConnection(status);
        });
      }).then(off => {
        if (off !== undefined || isCurrent()) return cleanupConnection(active, off);
      }).catch(error => {
        if (!isCurrent()) { console.error('Electricity connection subscription failed', error); return; }
        setConnection(false);
        active.error = `Connection subscription failed: ${error.message}`;
        emit();
      }));
    }
    if (selectedProvider.getEntities) tasks.push(active.source.refresh());
    if (selectedProvider.subscribeEntities) tasks.push(active.source.subscribe(ids));
    if (!selectedProvider.getEntities && !selectedProvider.subscribeEntities) {
      active.error = 'Entity readings are unsupported by this provider.';
      emit();
    }
    await Promise.all(tasks);
    return model;
  }
  setup?.addEventListener('submit', async event => {
    event.preventDefault();
    const reason = restriction();
    if (disposed) return;
    if (reason || saving) {
      feedback.textContent = reason || 'Saving configuration.';
      syncAccess();
      return;
    }
    const config = Object.fromEntries([...fields].map(([key, input]) => [key, input.value.trim()]));
    for (const [key, title] of MAPPINGS) {
      if (config[key] && !ENTITY_ID_PATTERN.test(config[key])) {
        feedback.textContent = `Invalid entity ID for ${title.toLowerCase()}; use domain.object_id.`;
        return;
      }
      const known = catalogSource?.getStates()[config[key]] ?? binding?.states[config[key]];
      if (known && !powerUnit(known)) {
        feedback.textContent = `${title}: select a W / kW power entity, never kWh.`;
        return;
      }
    }
    const version = configurationGeneration;
    discardCatalog();
    saving = true;
    feedback.textContent = 'Saving configuration.';
    syncAccess();
    try {
      await onConfigChange({ ...config });
      if (disposed || version !== configurationGeneration) return;
      currentConfig = () => config;
      await start();
      if (!disposed && version === configurationGeneration) feedback.textContent = 'Electricity configuration saved.';
    } catch (error) {
      if (!disposed && version === configurationGeneration) feedback.textContent = `Configuration failed: ${error.message}`;
    } finally {
      saving = false;
      syncAccess();
    }
  });
  refreshConfiguration();
  emit();
  return {
    element: root, start,
    refresh() {
      if (disposed || !Object.values(resolved.config).some(Boolean)) return Promise.resolve(model);
      return binding?.source.refresh();
    },
    async update(options = {}) {
      if (disposed) return;
      if (Object.hasOwn(options, 'provider')) provider = options.provider;
      if (options.getConfig) currentConfig = options.getConfig;
      if (Object.hasOwn(options, 'config')) currentConfig = () => options.config ?? {};
      refreshConfiguration({ force: true });
      return start();
    },
    setVisible(visible) {
      if (disposed) return;
      root.hidden = !visible;
      syncHudHeight();
    },
    refreshConfiguration,
    getModel: () => model,
    dispose() {
      if (disposed) return binding?.cleanup;
      disposed = true;
      ++configurationGeneration;
      const cleanup = stopBinding(binding);
      discardCatalog();
      configuration?.remove();
      root.remove();
      removeStyle();
      hudStyle?.removeProperty('--energy-hud-height');
      return cleanup;
    },
  };
}
