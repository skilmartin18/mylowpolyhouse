import { entityAvailable, entityMap, finiteNumber } from './data-utils.js';

export const WEATHER_ITEMS = [
  { id: 'condition', label: 'Condition' },
  { id: 'temperature', label: 'Temperature', attribute: 'temperature', unitAttribute: 'temperature_unit' },
  { id: 'apparentTemperature', label: 'Feels like', attribute: 'apparent_temperature', unitAttribute: 'temperature_unit' },
  { id: 'dewPoint', label: 'Dew point', attribute: 'dew_point', unitAttribute: 'temperature_unit' },
  { id: 'humidity', label: 'Humidity', attribute: 'humidity', unit: '%' },
  { id: 'pressure', label: 'Pressure', attribute: 'pressure', unitAttribute: 'pressure_unit' },
  { id: 'windSpeed', label: 'Wind', attribute: 'wind_speed', unitAttribute: 'wind_speed_unit' },
  { id: 'windGust', label: 'Wind gust', attribute: 'wind_gust_speed', unitAttribute: 'wind_speed_unit' },
  { id: 'windBearing', label: 'Wind direction', attribute: 'wind_bearing', unit: '°' },
  { id: 'visibility', label: 'Visibility', attribute: 'visibility', unitAttribute: 'visibility_unit' },
  { id: 'cloudCoverage', label: 'Cloud cover', attribute: 'cloud_coverage', unit: '%' },
  { id: 'uvIndex', label: 'UV index', attribute: 'uv_index' },
  { id: 'ozone', label: 'Ozone', attribute: 'ozone', unit: 'DU' },
];
const DEFAULT_ITEMS = ['condition', 'temperature', 'windSpeed'];

export function getWeatherPanelConfig(config = {}) {
  return {
    entityId: config.entityId ?? '',
    visibleItems: Array.isArray(config.visibleItems)
      ? WEATHER_ITEMS.filter(item => config.visibleItems.includes(item.id)).map(item => item.id)
      : [...DEFAULT_ITEMS],
  };
}

export function currentWeather(entities, config = {}, { connected = true, error = null } = {}) {
  const states = entityMap(entities);
  const refs = getWeatherPanelConfig(config);
  const weather = connected ? states[refs.entityId] : null;
  const available = entityAvailable(weather);
  const metric = item => {
    const raw = available ? weather.attributes?.[item.attribute] : null;
    const direction = item.id === 'windBearing' && typeof raw === 'string' &&
      /^(N|NNE|NE|ENE|E|ESE|SE|SSE|S|SSW|SW|WSW|W|WNW|NW|NNW)$/i.test(raw.trim()) ? raw.trim().toUpperCase() : null;
    return {
      value: direction ?? finiteNumber(raw),
      unit: direction ? '' : item.unit ?? weather?.attributes?.[item.unitAttribute] ?? '',
      sourceId: refs.entityId,
    };
  };
  return {
    ...refs, connected, error,
    available,
    condition: available ? String(weather.state) : null,
    metrics: Object.fromEntries(WEATHER_ITEMS.filter(item => item.attribute).map(item => [item.id, metric(item)])),
  };
}
