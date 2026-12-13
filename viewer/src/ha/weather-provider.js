import { entityAvailable, entityMap, finiteNumber, localDate, timestamp } from './data-utils.js';

const TYPES = { daily: 1, hourly: 2, twice_daily: 4 };
const MISSING = new Set(['unknown', 'unavailable', 'none', '']);
const METRICS = {
  temperature: ['temperature', 'temperature_unit'],
  apparentTemperature: ['apparent_temperature', 'temperature_unit'],
  humidity: ['humidity', null, '%'],
  windSpeed: ['wind_speed', 'wind_speed_unit'],
  windGust: ['wind_gust_speed', 'wind_speed_unit'],
  windBearing: ['wind_bearing', null, '°'],
  pressure: ['pressure', 'pressure_unit'],
  cloudCover: ['cloud_coverage', null, '%'],
  uvIndex: ['uv_index', null, 'UV index'],
  precipitation: ['precipitation', 'precipitation_unit'],
  precipitationProbability: ['precipitation_probability', null, '%'],
  rainIntensity: ['rain_intensity', 'rain_intensity_unit'],
};

export { entityMap };
export const weatherNumber = finiteNumber;
export const weatherTimestamp = timestamp;

export function convertWeatherUnit(value, from, to) {
  const number = weatherNumber(value);
  if (number === null) return null;
  if (from === to) return number;
  const groups = [
    { '°C': [1, 0], '°F': [5 / 9, -32 * 5 / 9], K: [1, -273.15] },
    { 'm/s': [1, 0], 'km/h': [1 / 3.6, 0], mph: [0.44704, 0], kn: [0.514444, 0] },
    { hPa: [1, 0], mbar: [1, 0], Pa: [0.01, 0], inHg: [33.8638866667, 0], mmHg: [1.33322387415, 0] },
    { mm: [1, 0], in: [25.4, 0] },
    { 'mm/h': [1, 0], 'in/h': [25.4, 0] },
  ];
  const group = groups.find(units => Object.hasOwn(units, from) && Object.hasOwn(units, to));
  if (!group) throw new RangeError(`Incompatible weather units: ${from} and ${to}`);
  return (number * group[from][0] + group[from][1] - group[to][1]) / group[to][0];
}

export function supportedForecastTypes(entity, config = {}) {
  const declared = config.forecastTypes ?? entity?.forecastTypes ?? entity?.attributes?.forecast_types;
  if (Array.isArray(declared)) return Object.keys(TYPES).filter(type => declared.includes(type));
  const features = weatherNumber(entity?.attributes?.supported_features);
  return Object.entries(TYPES).filter(([, bit]) => features !== null && (features & bit) !== 0).map(([type]) => type);
}

export function normalizeForecast(payload, { entityId, type, units = {} } = {}) {
  if (!Object.hasOwn(TYPES, type)) throw new RangeError(`Unsupported forecast type: ${type}`);
  const rows = Array.isArray(payload) ? payload : payload?.[entityId]?.forecast ?? payload?.forecast
    ?? payload?.response?.[entityId]?.forecast ?? payload?.service_response?.[entityId]?.forecast ?? [];
  if (!Array.isArray(rows)) throw new TypeError('Forecast must contain an array');
  return rows.flatMap(row => {
    const datetime = weatherTimestamp(row.datetime);
    if (!datetime) return [];
    return [{
      datetime, condition: MISSING.has(String(row.condition ?? '').toLowerCase()) ? null : row.condition ?? null,
      temperature: weatherNumber(row.temperature), templow: weatherNumber(row.templow),
      apparentTemperature: weatherNumber(row.apparentTemperature ?? row.apparent_temperature),
      precipitation: weatherNumber(row.precipitation),
      precipitationProbability: weatherNumber(row.precipitationProbability ?? row.precipitation_probability),
      windSpeed: weatherNumber(row.windSpeed ?? row.wind_speed), windBearing: weatherNumber(row.windBearing ?? row.wind_bearing),
      humidity: weatherNumber(row.humidity), uvIndex: weatherNumber(row.uvIndex ?? row.uv_index),
      isDaytime: typeof row.isDaytime === 'boolean' ? row.isDaytime : typeof row.is_daytime === 'boolean' ? row.is_daytime : null,
      type, units: {
        ...units, temperature: row.temperature_unit ?? row.units?.temperature ?? units.temperature ?? null,
        windSpeed: row.wind_speed_unit ?? row.units?.windSpeed ?? units.windSpeed ?? null,
        precipitation: row.precipitation_unit ?? row.units?.precipitation ?? units.precipitation ?? null,
      },
    }];
  }).sort((a, b) => a.datetime.localeCompare(b.datetime));
}

export function normalizeWeather(entities, config = {}, {
  forecasts = {}, now = Date.now(), timeZone = config.timeZone ?? config.timezone ?? 'UTC',
  error = null, connected = true, receivedAt = null, locale = config.locale,
} = {}) {
  const map = entityMap(entities);
  const entity = map[config.entityId];
  const attrs = entity?.attributes ?? {};
  const available = entityAvailable(entity) && !MISSING.has(String(entity.state).toLowerCase());
  const observedAt = weatherTimestamp(entity?.last_updated ?? entity?.last_changed);
  const metrics = {};
  for (const [key, [attribute, unitAttribute, fixedUnit]] of Object.entries(METRICS)) {
    const mapping = config.supplemental?.[key] ?? config.supplemental?.[attribute];
    const sourceId = typeof mapping === 'string' ? mapping : mapping?.entityId;
    const source = sourceId ? map[sourceId] : entity;
    const sourceAvailable = entityAvailable(source);
    const raw = sourceId ? source?.state : attrs[attribute];
    metrics[key] = {
      value: sourceAvailable ? weatherNumber(raw) : null,
      unit: (sourceId ? source?.attributes?.unit_of_measurement ?? source?.unit : attrs[unitAttribute]) ?? fixedUnit ?? null,
      sourceId: sourceId ?? config.entityId ?? null,
      observedAt: weatherTimestamp(source?.last_updated ?? source?.last_changed),
    };
  }
  const units = {
    temperature: attrs.temperature_unit ?? null, windSpeed: attrs.wind_speed_unit ?? null,
    precipitation: attrs.precipitation_unit ?? null, pressure: attrs.pressure_unit ?? null,
  };
  const normalizedForecasts = {};
  for (const type of Object.keys(TYPES)) {
    normalizedForecasts[type] = normalizeForecast(forecasts[type]
      ?? (type === 'daily' && config.legacyForecastAttributes ? attrs.forecast : []) ?? [],
    { entityId: config.entityId, type, units });
  }
  const today = normalizedForecasts.daily.find(row => localDate(row.datetime, timeZone) === localDate(now, timeZone));
  return {
    entityId: config.entityId ?? null, name: attrs.friendly_name ?? config.entityId ?? 'Weather not configured',
    available, connected, condition: available ? entity.state : null,
    description: available ? attrs.description ?? null : null, metrics, forecasts: normalizedForecasts,
    supportedForecastTypes: supportedForecastTypes(entity, config), units, observedAt,
    high: available ? today?.temperature ?? null : null, low: available ? today?.templow ?? null : null,
    fetchedAt: new Date(now).toISOString(), receivedAt: timestamp(receivedAt),
    timeZone, locale, attribution: attrs.attribution ?? null, error,
    stale: !!(observedAt ?? timestamp(receivedAt))
      && now - Date.parse(observedAt ?? timestamp(receivedAt)) > (config.staleAfterMs ?? 900000),
  };
}

/** Transport subscriptions own refresh/fallback policy; this controller owns source lifecycle. */
export function createWeatherProvider({ provider, config = {}, getConfig, onUpdate, now = Date.now, timeZone, locale } = {}) {
  let stops = [], forecastStops = [], generation = 0, forecasts = {}, errors = {}, disposed = false;
  let receivedAt = null, forecastKey = '', forecastGeneration = 0, connected = true, lastModel;
  let entities = {};
  const emit = () => {
    if (disposed) return;
    lastModel = normalizeWeather(entities, config, {
      forecasts, error: Object.values(errors).join('; ') || null, now: now(),
      timeZone: timeZone ?? config.timeZone ?? config.timezone, receivedAt, connected, locale: locale ?? config.locale,
    });
    onUpdate?.(lastModel);
    return lastModel;
  };
  function clearForecasts() {
    forecastGeneration++;
    for (const unsubscribe of forecastStops.splice(0)) unsubscribe();
    forecasts = {};
    forecastKey = '';
    for (const type of Object.keys(TYPES)) delete errors[type];
  }
  function stop() {
    generation++;
    for (const unsubscribe of stops.splice(0)) unsubscribe();
    clearForecasts();
  }
  function keepSubscription(result, collection, token, valid = () => true) {
    return Promise.resolve(result).then(unsubscribe => {
      if (typeof unsubscribe !== 'function') throw new TypeError('Provider subscription must return an unsubscribe function');
      if (token !== generation || disposed || !valid()) return unsubscribe();
      else collection.push(unsubscribe);
    });
  }
  function subscribeForecasts(token) {
    const types = supportedForecastTypes(entities[config.entityId], config);
    const key = JSON.stringify([config.entityId, types]);
    if (key === forecastKey) return;
    clearForecasts();
    forecastKey = key;
    const revision = forecastGeneration;
    for (const type of types) {
      const accept = payload => {
        if (token !== generation || disposed || revision !== forecastGeneration) return;
        if (payload?.error) errors[type] = `Forecast ${type}: ${payload.error.message ?? payload.error}`;
        else {
          try {
            forecasts[type] = normalizeForecast(payload, { entityId: config.entityId, type });
            delete errors[type];
          } catch (error) { errors[type] = `Forecast ${type}: ${error.message}`; }
        }
        emit();
      };
      const forecastAction = () => {
        if (token !== generation || disposed || revision !== forecastGeneration) return;
        if (typeof provider.callService !== 'function') throw new Error('Forecast unsupported by this provider');
        return Promise.resolve(provider.callService({
          domain: 'weather', service: 'get_forecasts',
          serviceData: { entity_id: config.entityId, type }, returnResponse: true,
        })).then(result => accept(result?.response ?? result));
      };
      Promise.resolve().then(() => {
        if (token !== generation || disposed || revision !== forecastGeneration) return;
        if (typeof provider.subscribeForecast === 'function') {
          return Promise.resolve().then(() => provider.subscribeForecast(config.entityId, type, accept))
            .then(result => keepSubscription(result, forecastStops, token, () => revision === forecastGeneration))
            .catch(error => {
              if (!['UNSUPPORTED', 'NOT_SUPPORTED', 'unknown_command'].includes(error.code)) throw error;
              return forecastAction();
            });
        }
        return forecastAction();
      }).catch(error => accept({ error }));
    }
  }
  async function start() {
    stop();
    disposed = false;
    config = getConfig?.() ?? config;
    errors = {};
    receivedAt = null;
    connected = false;
    entities = {};
    const token = generation;
    emit();
    if (!provider || !config.entityId) return;
    try {
      const result = await provider.getEntities();
      if (token !== generation || disposed) return;
      entities = entityMap(result);
      receivedAt = now();
      connected = true;
      subscribeForecasts(token);
      const ids = [config.entityId, ...Object.values(config.supplemental ?? {})
        .map(item => typeof item === 'string' ? item : item?.entityId)].filter(Boolean);
      await keepSubscription(provider.subscribeEntities([...new Set(ids)], result => {
        if (token !== generation || disposed) return;
        if (result?.error) { errors.connection = String(result.error.message ?? result.error); connected = false; }
        else {
          entities = entityMap(result);
          receivedAt = now();
          connected = true;
          delete errors.connection;
          subscribeForecasts(token);
        }
        emit();
      }), stops, token);
      if (provider.subscribeConnectionStatus) {
        await keepSubscription(provider.subscribeConnectionStatus(status => {
          if (token !== generation || disposed) return;
          const state = typeof status === 'string' ? status : status.status ?? status.state;
          connected = !['disconnected', 'offline', 'unavailable'].includes(state);
          emit();
        }), stops, token);
      }
      return emit();
    } catch (failure) {
      if (token === generation && !disposed) { errors.connection = failure.message; connected = false; return emit(); }
    }
  }
  return {
    start,
    update(options = {}) {
      if (Object.hasOwn(options, 'provider')) provider = options.provider;
      if (Object.hasOwn(options, 'config')) config = options.config ?? {};
      if (Object.hasOwn(options, 'timeZone')) timeZone = options.timeZone;
      if (Object.hasOwn(options, 'locale')) locale = options.locale;
      return start();
    },
    stop,
    getModel: () => lastModel,
    dispose() { stop(); disposed = true; },
  };
}
