import { entityAvailable, entityMap, finiteNumber, localDate, timestamp } from './data-utils.js';

export const ENERGY_ROLES = ['home', 'grid-import', 'grid-export', 'solar', 'battery', 'battery-charge', 'battery-discharge', 'circuit'];
const POWER_UNITS = { W: 1, kW: 1000, MW: 1000000 };
const ENERGY_UNITS = { Wh: .001, kWh: 1, MWh: 1000 };
const HOUR = 3600000;

export function normalizePower(value, unit) {
  const number = finiteNumber(value);
  return number !== null && Object.hasOwn(POWER_UNITS, unit) ? number * POWER_UNITS[unit] : null;
}

export function normalizeEnergy(value, unit) {
  const number = finiteNumber(value);
  return number !== null && Object.hasOwn(ENERGY_UNITS, unit) ? number * ENERGY_UNITS[unit] : null;
}

/** Find the first instant of a local date, including dates whose midnight is skipped by DST. */
export function localDayStart(date, timeZone = 'UTC') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) {
    throw new RangeError('Expected a local ISO date');
  }
  const guess = Date.parse(`${date}T00:00:00Z`);
  let low = guess - 36 * HOUR, high = guess + 36 * HOUR;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDate(middle, timeZone) < date) low = middle;
    else high = middle;
  }
  if (localDate(high, timeZone) !== date) throw new RangeError(`Local date ${date} does not exist in ${timeZone}`);
  return high;
}

function addDate(date, days = 0, months = 0) {
  const parsed = new Date(`${date}T12:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  parsed.setUTCMonth(parsed.getUTCMonth() + months);
  return parsed.toISOString().slice(0, 10);
}

export function energyPeriods(now = Date.now(), timeZone = 'UTC') {
  const date = localDate(now, timeZone);
  const month = `${date.slice(0, 7)}-01`;
  return {
    timeZone, date, month,
    today: { start: localDayStart(date, timeZone), end: Number(new Date(now)) },
    monthToDate: { start: localDayStart(month, timeZone), end: Number(new Date(now)) },
    last12Months: { start: localDayStart(addDate(month, 0, -11), timeZone), end: Number(new Date(now)) },
  };
}

export function normalizeEnergySource(source = {}) {
  return {
    ...source,
    powerEntityId: source.powerEntityId ?? (source.kind === 'power' ? source.entityId : null),
    energyEntityId: source.energyEntityId ?? (source.kind === 'energy' ? source.entityId : null),
    statisticId: source.statisticId ?? null,
  };
}

function metadataMap(metadata) {
  if (Array.isArray(metadata)) return Object.fromEntries(metadata.map(item => [item.statisticId ?? item.statistic_id ?? item.id, item]));
  return metadata ?? {};
}

export function validateEnergyConfig(config = {}, entities = {}, metadata = {}) {
  const errors = [], warnings = [];
  const map = entityMap(entities), meta = metadataMap(metadata), ids = new Set(), meters = new Set(), powers = new Set();
  if (config.sources != null && !Array.isArray(config.sources)) {
    return { valid: false, errors: ['Energy sources must be an array'], warnings, sources: [] };
  }
  const sources = (config.sources ?? []).map(normalizeEnergySource);
  if (sources.length > 99) errors.push('Configure at most 99 energy sources per dashboard');
  for (const source of sources) {
    if (!source.id || ids.has(source.id)) errors.push('Every energy source needs a unique ID');
    ids.add(source.id);
    if (!ENERGY_ROLES.includes(source.role)) errors.push(`${source.id}: unsupported energy role`);
    if (!source.powerEntityId && !source.energyEntityId && !source.statisticId && !source.socEntityId) errors.push(`${source.id}: select an entity or statistic`);
    if (source.role === 'battery' && !['positive-charge', 'positive-discharge'].includes(source.signConvention)) {
      errors.push(`${source.id}: select the battery power sign convention`);
    }
    if (source.signConvention && !['positive', 'negative', 'positive-charge', 'positive-discharge'].includes(source.signConvention)) {
      errors.push(`${source.id}: unsupported sign convention`);
    }
    if (source.role !== 'battery' && ['positive-charge', 'positive-discharge'].includes(source.signConvention)) {
      errors.push(`${source.id}: charge/discharge sign conventions are only valid for a signed battery source`);
    }
    if (source.powerEntityId) {
      if (powers.has(source.powerEntityId)) errors.push(`${source.powerEntityId}: the same power signal cannot be mapped twice`);
      powers.add(source.powerEntityId);
    }
    for (const [field, deviceClass, units] of [['powerEntityId', 'power', POWER_UNITS], ['energyEntityId', 'energy', ENERGY_UNITS]]) {
      if (!source[field]) continue;
      const entity = map[source[field]];
      if (!entity) { warnings.push(`${source[field]}: entity unavailable`); continue; }
      const attributes = entity.attributes ?? {};
      if (attributes.device_class !== deviceClass || !Object.hasOwn(units, attributes.unit_of_measurement ?? entity.unit)) {
        errors.push(`${source[field]}: expected ${deviceClass} device class and compatible units`);
      }
      if (field === 'energyEntityId' && !['total', 'total_increasing'].includes(attributes.state_class)) {
        errors.push(`${source[field]}: energy must have total or total_increasing state class`);
      }
      if (field === 'powerEntityId' && attributes.state_class && attributes.state_class !== 'measurement') {
        errors.push(`${source[field]}: power must have measurement state class`);
      }
    }
    const meter = source.statisticId ?? source.energyEntityId;
    if (meter) {
      if (meters.has(meter)) errors.push(`${meter}: the same meter cannot be counted twice`);
      meters.add(meter);
      const info = meta[meter];
      if (!info) warnings.push(`${meter}: Recorder metadata not available; live readings may still work`);
      else {
        if (info.has_sum !== true && info.hasSum !== true) errors.push(`${meter}: Recorder does not confirm cumulative energy statistics`);
        if (normalizeEnergy(1, info.unit ?? info.unit_of_measurement) === null) errors.push(`${meter}: incompatible Recorder energy unit`);
      }
    }
    if (source.socEntityId) {
      const entity = map[source.socEntityId];
      if (entity && ((entity.attributes?.unit_of_measurement ?? entity.unit) !== '%' ||
        !['battery', undefined].includes(entity.attributes?.device_class))) errors.push(`${source.socEntityId}: expected battery percentage`);
    }
  }
  if (sources.filter(source => source.role === 'home').length > 1) errors.push('Select only one whole-home source; use circuit roles for submeters');
  const tariff = config.tariff;
  if (tariff?.type && !['fixed', 'historical'].includes(tariff.type)) errors.push('Unsupported tariff type');
  if (tariff?.type === 'fixed' && (finiteNumber(tariff.importRate) === null || finiteNumber(tariff.importRate) < 0)) errors.push('Fixed tariff needs a non-negative import rate per kWh');
  if (tariff?.type === 'historical' && !tariff.priceStatisticId) errors.push('Historical tariff needs a recorded price statistic ID');
  if (tariff?.type && !/^[A-Z]{3}$/.test(tariff.currency ?? '')) errors.push('Tariff currency must be a three-letter currency code');
  for (const field of ['exportRate', 'standingCharge']) {
    if (tariff?.[field] != null && (finiteNumber(tariff[field]) === null || finiteNumber(tariff[field]) < 0)) errors.push(`${field} must be non-negative`);
  }
  return { valid: !errors.length, errors, warnings, sources };
}

export function normalizeStatistics(response = {}) {
  if (response?.error) throw new Error(response.error.message ?? String(response.error));
  const data = response.result ?? response;
  if (Array.isArray(data) && data.every(item => item && (item.statisticId ?? item.statistic_id ?? item.id)
    && !item.points && !item.data && !item.values)) return { series: {}, metadata: metadataMap(data) };
  const metadata = metadataMap(data.metadata ?? data.statisticsMetadata);
  const raw = data.series ?? data.statistics ?? data;
  const series = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = item.statisticId ?? item.statistic_id ?? item.id;
      if (id) series[id] = item.points ?? item.data ?? item.values ?? [];
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, rows] of Object.entries(raw)) {
      if (Array.isArray(rows)) series[id] = rows;
      else if (rows && Array.isArray(rows.points ?? rows.data)) series[id] = rows.points ?? rows.data;
    }
  }
  return { series, metadata };
}

function bucketEnd(start, period, timeZone) {
  if (period === 'hour') return start + HOUR;
  const date = localDate(start, timeZone);
  if (period === 'day') return localDayStart(addDate(date, 1), timeZone);
  if (period === 'month') return localDayStart(addDate(`${date.slice(0, 7)}-01`, 0, 1), timeZone);
  throw new RangeError(`Unsupported statistics period: ${period}`);
}

export function energyBuckets(rows, {
  unit, period = 'hour', timeZone = 'UTC', start = -Infinity, end = Infinity,
} = {}) {
  const sorted = rows.map(row => ({ ...row, instant: Date.parse(timestamp(row.start ?? row.startTime)) }))
    .filter(row => Number.isFinite(row.instant)).sort((a, b) => a.instant - b.instant);
  const result = [], seen = new Set();
  let previous = null, lastFinish = -Infinity;
  for (const row of sorted) {
    if (seen.has(row.instant)) continue;
    seen.add(row.instant);
    const finish = Date.parse(timestamp(row.end ?? row.endTime)) || bucketEnd(row.instant, period, timeZone);
    const date = period === 'hour' ? null : localDate(row.instant, timeZone);
    const aligned = period === 'hour' || (row.instant === localDayStart(period === 'month' ? `${date.slice(0, 7)}-01` : date, timeZone)
      && finish === bucketEnd(row.instant, period, timeZone));
    let value = normalizeEnergy(row.change, row.unit ?? unit);
    if (finiteNumber(row.change) === null && previous) {
      const sum = normalizeEnergy(row.sum, row.unit ?? unit);
      const previousSum = normalizeEnergy(previous.sum, previous.unit ?? unit);
      // A cumulative difference is valid only across adjacent buckets and a non-resetting sum.
      if (sum !== null && previousSum !== null && previous.finish === row.instant && sum >= previousSum) {
        value = sum - previousSum;
      }
    }
    previous = { ...row, finish };
    if (row.instant < start || finish > end || finish <= row.instant || row.instant < lastFinish) continue;
    lastFinish = finish;
    result.push({
      start: row.instant, end: finish,
      value: aligned && value !== null && value >= 0 ? value : null,
      reason: !aligned ? 'Recorder interval does not match the selected timezone period'
        : value === null ? 'Missing change or reset/gap without a baseline' : value < 0 ? 'Negative energy change' : null,
    });
  }
  return result;
}

export function summarizeEnergy(buckets, { start, end }) {
  const valid = buckets.filter(bucket => bucket.start >= start && bucket.end <= end && bucket.value !== null);
  let coverageMs = 0, lastEnd = start;
  for (const bucket of [...valid].sort((a, b) => a.start - b.start)) {
    coverageMs += Math.max(0, bucket.end - Math.max(bucket.start, lastEnd));
    lastEnd = Math.max(lastEnd, bucket.end);
  }
  const duration = Math.max(0, end - start);
  const coverage = duration ? Math.min(1, coverageMs / duration) : 0;
  return {
    value: valid.length ? valid.reduce((sum, bucket) => sum + bucket.value, 0) : null,
    coverage, coverageMs, expectedMs: duration, partial: coverage < .999999,
    status: !valid.length ? 'unavailable' : coverage < .999999 ? 'partial' : 'complete',
    start, end,
  };
}

export function energyChart(buckets, bounds, timeZone, period = 'day') {
  const result = [];
  let date = localDate(bounds.start, timeZone);
  if (period === 'month') date = `${date.slice(0, 7)}-01`;
  let start = localDayStart(date, timeZone);
  while (start < bounds.end && result.length < 400) {
    const nextDate = period === 'month' ? addDate(date, 0, 1) : addDate(date, 1);
    const next = localDayStart(nextDate, timeZone);
    result.push({ label: period === 'month' ? date.slice(0, 7) : date, ...summarizeEnergy(buckets, { start, end: Math.min(next, bounds.end) }) });
    date = nextDate;
    start = next;
  }
  return result;
}

export function normalizePrice(value, unit, currency) {
  const number = finiteNumber(value);
  if (number === null) return null;
  if (unit === `${currency}/kWh`) return number;
  if (unit === `${currency}/Wh`) return number * 1000;
  if (unit === `${currency}/MWh`) return number / 1000;
  return null;
}

export function estimateEnergyCost(importBuckets, {
  tariff, bounds, priceRows = [], priceUnit, exportBuckets = [], timeZone = 'UTC',
} = {}) {
  if (!tariff?.type) return { value: null, status: 'not-configured', estimated: true };
  const energy = summarizeEnergy(importBuckets, bounds);
  const prices = new Map(priceRows.map(row => [Date.parse(timestamp(row.start ?? row.startTime)), row]));
  let value = 0, pricedMs = 0, eligibleMs = 0, count = 0;
  for (const bucket of importBuckets) {
    if (bucket.start < bounds.start || bucket.end > bounds.end || bucket.value === null) continue;
    eligibleMs += bucket.end - bucket.start;
    const row = prices.get(bucket.start);
    const priceEnd = row ? Date.parse(timestamp(row.end ?? row.endTime)) || bucket.start + HOUR : null;
    const rate = tariff.type === 'fixed' ? finiteNumber(tariff.importRate)
      : row && priceEnd === bucket.end ? normalizePrice(row.mean ?? row.state, row.unit ?? priceUnit, tariff.currency) : null;
    if (rate === null) continue;
    value += bucket.value * rate;
    pricedMs += bucket.end - bucket.start;
    count++;
  }
  let partial = energy.partial || pricedMs < eligibleMs;
  if (tariff.exportRate != null) {
    const exports = summarizeEnergy(exportBuckets, bounds);
    if (exports.value !== null) value -= exports.value * finiteNumber(tariff.exportRate);
    partial ||= exports.partial;
  }
  const days = energyChart([], bounds, timeZone).length;
  if (count) value += days * (finiteNumber(tariff.standingCharge) ?? 0);
  return {
    value: count ? value : null, status: !count ? 'unavailable' : partial ? 'partial' : 'complete',
    estimated: true, currency: tariff.currency, pricedMs, billingDays: days,
    note: tariff.type === 'historical' ? 'Time-aligned recorded prices only; unpriced energy excluded' : 'Fixed tariff estimate, not a bill',
  };
}

export function proposeEnergyImport(preferences = {}) {
  const prefs = preferences.result ?? preferences;
  const sources = [];
  const add = (role, statisticId, label) => {
    if (typeof statisticId === 'string' && statisticId) sources.push({
      id: `ha-energy-${sources.length + 1}`, role, label, statisticId,
      energyEntityId: /^[a-z_]+\.[a-z0-9_]+$/.test(statisticId) ? statisticId : null,
      powerEntityId: null,
    });
  };
  for (const source of prefs.energy_sources ?? []) {
    if (source.type === 'grid') {
      for (const flow of source.flow_from ?? []) add('grid-import', flow.stat_energy_from, 'Grid import');
      for (const flow of source.flow_to ?? []) add('grid-export', flow.stat_energy_to, 'Grid export');
    } else if (source.type === 'solar') add('solar', source.stat_energy_from, 'Solar generation');
    else if (source.type === 'battery') {
      add('battery-charge', source.stat_energy_to, 'Battery charge');
      add('battery-discharge', source.stat_energy_from, 'Battery discharge');
    }
  }
  for (const device of prefs.device_consumption ?? []) add('circuit', device.stat_consumption, device.name ?? 'Circuit');
  return { sources, warnings: ['Review entity identity, units and roles before applying. Home Assistant Energy preferences will not be changed.'] };
}

export function energyLiveModel(config, entities) {
  const map = entityMap(entities);
  const validation = validateEnergyConfig(config, map);
  const sources = validation.sources.map(source => {
    const entity = map[source.powerEntityId];
    const compatible = entity?.attributes?.device_class === 'power'
      && (!entity.attributes.state_class || entity.attributes.state_class === 'measurement');
    let power = entityAvailable(entity) && compatible
      ? normalizePower(entity.state, entity.attributes?.unit_of_measurement ?? entity.unit) : null;
    if (power !== null && source.signConvention === 'negative') power = -power;
    const socEntity = map[source.socEntityId];
    const rawSoc = entityAvailable(socEntity) && (socEntity.attributes?.unit_of_measurement ?? socEntity.unit) === '%'
      ? finiteNumber(socEntity.state) : null;
    return {
      ...source, power,
      chargePower: source.role === 'battery' && power !== null && ['positive-charge', 'positive-discharge'].includes(source.signConvention)
        ? Math.max(0, source.signConvention === 'positive-discharge' ? -power : power) : null,
      dischargePower: source.role === 'battery' && power !== null && ['positive-charge', 'positive-discharge'].includes(source.signConvention)
        ? Math.max(0, source.signConvention === 'positive-discharge' ? power : -power) : null,
      soc: rawSoc !== null && rawSoc >= 0 && rawSoc <= 100 ? rawSoc : null,
      updatedAt: timestamp(entity?.last_updated ?? entity?.lastUpdated), available: power !== null,
    };
  });
  const home = sources.filter(source => source.role === 'home');
  let homePower = home.length === 1 ? home[0].power : null, derived = false;
  if (homePower === null && config.deriveHomePower === true && validation.valid) {
    const imports = sources.filter(source => source.role === 'grid-import');
    const exports = sources.filter(source => source.role === 'grid-export');
    const solar = sources.filter(source => source.role === 'solar');
    const battery = sources.filter(source => source.role.startsWith('battery'));
    const inputs = [...imports, ...exports, ...solar, ...battery];
    if (imports.length && exports.length && solar.length && inputs.every(source => source.power !== null)
      && battery.every(source => source.role !== 'battery' || source.signConvention)) {
      const sum = role => sources.filter(source => source.role === role).reduce((total, source) => total + source.power, 0);
      homePower = sum('grid-import') - sum('grid-export') + sum('solar') + sum('battery-discharge') - sum('battery-charge')
        + battery.filter(source => source.role === 'battery').reduce((total, source) => total + source.dischargePower - source.chargePower, 0);
      derived = true;
    }
  }
  return { sources, homePower, derived, validation };
}

/** History uses Recorder changes, never integration of instantaneous power. */
export function createEnergyProvider({
  provider, getConfig = () => ({}), onUpdate = () => {}, now = Date.now, projectId = '',
} = {}) {
  let config = {}, entities = {}, availableEntities = {}, metadata = {}, history = {}, errors = {};
  let priceRows = [], priceUnit;
  let connectionStatus = null;
  let generation = 0, historyGeneration = 0, stops = [], controller, active = false, loading = false, model;
  const cache = new Map();
  const emit = () => {
    const periods = energyPeriods(now(), config.timeZone ?? config.timezone ?? 'UTC');
    const validation = validateEnergyConfig(config, entities, metadata);
    const imports = validation.sources.filter(source => source.role === 'grid-import');
    const exports = validation.sources.filter(source => source.role === 'grid-export');
    const costs = {};
    for (const [name, bounds] of [['today', periods.today], ['month', periods.monthToDate]]) {
      const readings = imports.flatMap(source => history[source.id]?.buckets ?? []);
      const cost = estimateEnergyCost(readings, {
        bounds, tariff: config.tariff, timeZone: periods.timeZone,
        exportBuckets: exports.flatMap(source => history[source.id]?.buckets ?? []),
        priceRows, priceUnit,
      });
      if (cost.value !== null && ([...imports, ...(config.tariff?.exportRate != null ? exports : [])]
        .some(source => history[source.id]?.[name]?.partial !== false))) cost.status = 'partial';
      if (!validation.valid && config.tariff?.type) {
        cost.value = null;
        cost.status = 'unavailable';
        cost.note = 'Correct invalid energy mappings before estimating cost';
      }
      costs[name] = cost;
    }
    model = {
      ...energyLiveModel(config, entities), entities, availableEntities, metadata, history, errors,
      config, periods, costs, loading, connected: !errors.connection,
      validation,
    };
    onUpdate(model);
    return model;
  };
  async function request(query, token, signal) {
    if (signal.aborted || token !== historyGeneration) throw new Error('Superseded energy request');
    const key = JSON.stringify([projectId, query]);
    const cached = cache.get(key);
    if (cached) return cached;
    const response = normalizeStatistics(await provider.getStatistics(query, { signal }));
    if (signal.aborted || token !== historyGeneration) throw new Error('Superseded energy request');
    cache.set(key, response);
    if (cache.size > 48) cache.delete(cache.keys().next().value);
    return response;
  }
  async function refresh({ force = false } = {}) {
    if (!active) return;
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal, token = ++historyGeneration;
    if (force) cache.clear();
    const periods = energyPeriods(now(), config.timeZone ?? config.timezone ?? 'UTC');
    const sourceConfig = validateEnergyConfig(config, entities).sources;
    const ids = [...new Set(sourceConfig.map(source => source.statisticId ?? source.energyEntityId).filter(Boolean))];
    const priceId = config.tariff?.type === 'historical' ? config.tariff.priceStatisticId : null;
    loading = true;
    history = {};
    priceRows = [];
    priceUnit = undefined;
    errors = Object.fromEntries(Object.entries(errors).filter(([key]) => key === 'connection'));
    emit();
    if (!ids.length) { loading = false; return emit(); }
    if (!provider?.getStatistics) {
      errors.history = 'Recorder statistics unsupported; live power remains available';
      loading = false;
      return emit();
    }
    try {
      const queryIds = [...new Set([...ids, priceId].filter(Boolean))];
      let metaResponse = { metadata: {} };
      try {
        metaResponse = await request({ type: 'recorder/list_statistic_ids' }, token, signal);
      } catch (error) {
        if (signal.aborted || token !== historyGeneration) return;
        errors.metadata = `Recorder metadata lookup failed: ${error.message}`;
      }
      if (signal.aborted || token !== historyGeneration) return;
      // list_statistic_ids may be a bare metadata array rather than a series response.
      metadata = { ...metadata, ...metaResponse.metadata };
      const base = { statistic_ids: queryIds, types: ['change', 'sum', 'mean'] };
      const hourly = await request({
        ...base, period: 'hour', start_time: timestamp(periods.monthToDate.start - HOUR),
        end_time: timestamp(periods.monthToDate.end),
      }, token, signal);
      if (signal.aborted || token !== historyGeneration) return;
      let monthly = { series: {}, metadata: {} };
      try {
        monthly = await request({
          ...base, statistic_ids: ids, period: 'month', start_time: timestamp(periods.last12Months.start),
          end_time: timestamp(periods.last12Months.end),
        }, token, signal);
      } catch (error) {
        if (signal.aborted || token !== historyGeneration) return;
        errors.monthly = `Monthly history unavailable: ${error.message}`;
      }
      const needsMonthlyBaseline = ids.filter(id => {
        const first = monthly.series[id]?.[0];
        return first && finiteNumber(first.change) === null && finiteNumber(first.sum) !== null;
      });
      if (needsMonthlyBaseline.length) {
        try {
          const baseline = await request({
            ...base, statistic_ids: needsMonthlyBaseline, period: 'month',
            start_time: timestamp(localDayStart(addDate(localDate(periods.last12Months.start, periods.timeZone), 0, -1), periods.timeZone)),
            end_time: timestamp(periods.last12Months.start),
          }, token, signal);
          for (const id of needsMonthlyBaseline) monthly.series[id] = [...(baseline.series[id] ?? []), ...monthly.series[id]];
        } catch (error) {
          if (signal.aborted || token !== historyGeneration) return;
          errors.baseline = `Monthly baseline unavailable: ${error.message}`;
        }
      }
      if (signal.aborted || token !== historyGeneration) return;
      metadata = { ...metadata, ...hourly.metadata, ...monthly.metadata };
      priceRows = hourly.series[priceId] ?? [];
      priceUnit = metadata[priceId]?.unit ?? metadata[priceId]?.unit_of_measurement;
      for (const source of sourceConfig) {
        const id = source.statisticId ?? source.energyEntityId;
        if (!id) continue;
        const info = metadata[id];
        const unit = info?.unit ?? info?.unit_of_measurement ?? source.energyUnit;
        if (normalizeEnergy(1, unit) === null || (info?.has_sum !== true && info?.hasSum !== true)) {
          errors[id] = 'Recorder energy unit/sum metadata unavailable or incompatible';
          continue;
        }
        const buckets = energyBuckets(hourly.series[id] ?? [], { unit, timeZone: periods.timeZone, ...periods.monthToDate });
        const monthlyBuckets = energyBuckets(monthly.series[id] ?? [], {
          unit, period: 'month', timeZone: periods.timeZone, ...periods.last12Months,
        });
        const today = summarizeEnergy(buckets, periods.today), month = summarizeEnergy(buckets, periods.monthToDate);
        const months = energyChart(monthlyBuckets, periods.last12Months, periods.timeZone, 'month');
        if (months.length) months[months.length - 1] = { label: periods.month.slice(0, 7), ...month };
        history[source.id] = {
          buckets, today, month, days: energyChart(buckets, periods.monthToDate, periods.timeZone), months,
        };
      }
    } catch (error) {
      if (!signal.aborted && token === historyGeneration) errors.history = error.message;
    }
    if (signal.aborted || token !== historyGeneration) return;
    loading = false;
    return emit();
  }
  function stop() {
    active = false;
    generation++;
    historyGeneration++;
    controller?.abort();
    for (const unsubscribe of stops.splice(0)) unsubscribe();
  }
  async function start() {
    stop();
    active = true;
    config = getConfig() ?? {};
    entities = {};
    availableEntities = {};
    metadata = {};
    history = {};
    priceRows = [];
    priceUnit = undefined;
    errors = {};
    connectionStatus = null;
    const token = generation;
    emit();
    if (!provider) { errors.connection = 'No Home Assistant provider selected'; return emit(); }
    try {
      if (provider.subscribeConnectionStatus) {
        const stopConnection = await provider.subscribeConnectionStatus(status => {
          if (!active || token !== generation) return;
          connectionStatus = status.connected;
          if (status.connected === false) errors.connection = 'Home Assistant is disconnected';
          else if (status.connected === true) delete errors.connection;
          emit();
        });
        if (typeof stopConnection !== 'function') throw new TypeError('subscribeConnectionStatus must return an unsubscribe function');
        if (!active || token !== generation) { stopConnection(); return; }
        stops.push(stopConnection);
      }
      const snapshot = await provider.getEntities();
      if (!active || token !== generation) return;
      entities = entityMap(snapshot);
      availableEntities = { ...entities };
      const ids = [...new Set(validateEnergyConfig(config, entities).sources.flatMap(raw => {
        const source = normalizeEnergySource(raw);
        return [source.powerEntityId, source.energyEntityId, source.socEntityId];
      }).filter(Boolean))];
      const unsubscribe = await provider.subscribeEntities(ids, snapshot => {
        if (!active || token !== generation) return;
        if (snapshot?.error) errors.connection = snapshot.error.message ?? String(snapshot.error);
        else {
          entities = entityMap(snapshot);
          for (const id of ids) availableEntities[id] = entities[id] ?? null;
          if (connectionStatus !== false) delete errors.connection;
        }
        emit();
      });
      if (typeof unsubscribe !== 'function') throw new TypeError('subscribeEntities must return an unsubscribe function');
      if (!active || token !== generation) { unsubscribe(); return; }
      stops.push(unsubscribe);
      emit();
      return await refresh();
    } catch (error) {
      if (active && token === generation) { errors.connection = error.message; return emit(); }
    }
  }
  return {
    start, refresh, stop, dispose: stop, getModel: () => model,
    update(options = {}) {
      if (Object.hasOwn(options, 'provider')) provider = options.provider;
      if (options.getConfig) getConfig = options.getConfig;
      if (Object.hasOwn(options, 'config')) getConfig = () => options.config ?? {};
      if (Object.hasOwn(options, 'projectId')) projectId = options.projectId;
      cache.clear();
      return start();
    },
    async importPreferences() {
      if (!provider?.getEnergyPreferences) throw new Error('HA Energy preference import is unsupported');
      return proposeEnergyImport(await provider.getEnergyPreferences());
    },
  };
}
