import { DEFAULT_COORDS } from '../scene/weather.js';
import { describeEntity, getEntityControls } from './domain-adapters.js';
import { formatNumericValue } from '../lib/widget-utils.js';

export {
  addBinding, updateBinding, removeBinding, pruneBindings, getTargetBindings,
  resolveTarget, validateBinding, collectBindingEntityIds, migrateLegacyBindings,
  resolveBindingEffects, createEffectApplicator, applyBindingEffects, restoreBindingEffects, TARGET_KINDS, BINDING_ROLES,
} from './binding-engine.js';
export { ensureBindingStyles } from './binding-ui.js';

const HA_WEATHER_MAP = Object.freeze({
  sunny: 'sunny',
  'clear-night': 'sunny',
  windy: 'sunny',
  partlycloudy: 'cloudy',
  cloudy: 'cloudy',
  fog: 'cloudy',
  'windy-variant': 'cloudy',
  rainy: 'light-rain',
  snowy: 'light-rain',
  'snowy-rainy': 'light-rain',
  pouring: 'heavy-rain',
  hail: 'heavy-rain',
  lightning: 'storm',
  'lightning-rainy': 'storm',
  exceptional: 'storm',
});

export function mapHaWeather(haState, extra = null) {
  const base = typeof haState === 'string' ? (HA_WEATHER_MAP[haState.toLowerCase()] ?? 'sunny') : 'sunny';
  if (extra && typeof extra === 'object') {
    if (base === 'storm') return 'storm';
    if (Number.isFinite(extra.rainIntensity) && extra.rainIntensity > 0) {
      return extra.rainIntensity >= 4 ? 'heavy-rain' : 'light-rain';
    }
    if (base === 'sunny' && Number.isFinite(extra.cloudCoverage) && extra.cloudCoverage >= 55) {
      return 'cloudy';
    }
  }
  return base;
}

export function lightLevelFromEntity(entityState) {
  if (!entityState || typeof entityState !== 'object') return null;
  const state = String(entityState.state ?? '').toLowerCase();
  if (state === 'unknown' || state === 'unavailable' || !state) return null;
  if (state !== 'on') return 0;
  const brightness = entityState.attributes?.brightness;
  if (Number.isFinite(brightness)) {
    return Math.max(0, Math.min(1, brightness / 255));
  }
  return 1;
}

export function extractHaLightLevels(hass, lightMapping = {}) {
  const levels = {};
  if (!hass?.states || !lightMapping || typeof lightMapping !== 'object') return levels;
  for (const [modelLightName, entityId] of Object.entries(lightMapping)) {
    if (typeof entityId !== 'string' || !entityId) continue;
    const entity = hass.states[entityId];
    if (!entity) continue;
    levels[modelLightName] = lightLevelFromEntity(entity);
  }
  return levels;
}

export function extractHaRoomBadges(hass, roomSensors = {}) {
  const badges = {};
  if (!hass?.states || !roomSensors || typeof roomSensors !== 'object') return badges;
  for (const [roomName, entityId] of Object.entries(roomSensors)) {
    if (typeof entityId !== 'string' || !entityId) continue;
    const entity = hass.states[entityId];
    if (!entity || entity.state === 'unknown' || entity.state === 'unavailable') continue;
    const unit = entity.attributes?.unit_of_measurement ?? '';
    badges[roomName] = `${formatNumericValue(entity.state)}${unit}`;
  }
  return badges;
}

export function extractHaGraphics(hass, graphicsConfig = {}) {
  const out = {};
  if (!hass?.states || !graphicsConfig || typeof graphicsConfig !== 'object') return out;
  if (typeof graphicsConfig.delica_present === 'string' && graphicsConfig.delica_present) {
    const entity = hass.states[graphicsConfig.delica_present];
    if (entity) {
      const s = String(entity.state ?? '').toLowerCase();
      out.delicaPresent = s === 'home' || s === 'on' || s === 'true';
    }
  }
  return out;
}

export function extractHaAtmosphere(hass, config = {}, now = new Date()) {
  const lat = Number.isFinite(config.latitude)
    ? config.latitude
    : (Number.isFinite(hass?.config?.latitude) ? hass.config.latitude : DEFAULT_COORDS.lat);
  const lon = Number.isFinite(config.longitude)
    ? config.longitude
    : (Number.isFinite(hass?.config?.longitude) ? hass.config.longitude : DEFAULT_COORDS.lon);

  let weather = 'sunny';
  if (typeof config.weather_entity === 'string' && hass?.states?.[config.weather_entity]) {
    weather = mapHaWeather(hass.states[config.weather_entity].state);
  }

  let date = now;
  let hour = now.getHours() + now.getMinutes() / 60;
  if (typeof config.time_entity === 'string' && hass?.states?.[config.time_entity]) {
    const raw = String(hass.states[config.time_entity].state ?? '');
    const m = raw.match(/(\d{1,2}):(\d{2})/);
    if (m) hour = Number(m[1]) + Number(m[2]) / 60;
  }

  const browserTz = -date.getTimezoneOffset() / 60;
  const tzOffsetHours = Math.abs(lon - browserTz * 15) <= 22.5 ? browserTz : undefined;

  return {
    hour,
    weather,
    date,
    lat,
    lon,
    season: config.season ?? 'auto',
    tzOffsetHours,
  };
}

const ACTIVE_STATES = new Set([
  'on', 'playing', 'heating', 'cooling', 'heat_cool', 'drying', 'cleaning',
  'open', 'opening', 'home', 'active', 'running', 'occupied', 'detected',
  'unlocked', 'charging', 'true',
]);

export function isEntityActive(entityState) {
  if (!entityState || typeof entityState !== 'object') return false;
  if (entityState.entity_id || entityState.id) return describeEntity(entityState).active === true;
  const raw = String(entityState.state ?? '').trim().toLowerCase();
  if (!raw || raw === 'off' || raw === 'unavailable' || raw === 'unknown' || raw === 'idle' || raw === 'standby' || raw === 'closed' || raw === 'not_home') {
    return false;
  }
  if (ACTIVE_STATES.has(raw)) return true;
  const unit = String(entityState.attributes?.unit_of_measurement ?? '').toLowerCase();
  const num = Number(raw);
  if (Number.isFinite(num) && (unit === 'w' || unit === 'kw') && num * (unit === 'kw' ? 1000 : 1) > 1) return true;
  return false;
}

export function entityGlowColor(entityState) {
  const rgb = entityState?.attributes?.rgb_color;
  if (Array.isArray(rgb) && rgb.length === 3 && rgb.every(Number.isFinite)) {
    return ((rgb[0] & 255) << 16) | ((rgb[1] & 255) << 8) | (rgb[2] & 255);
  }
  const state = String(entityState?.state ?? '').toLowerCase();
  if (state === 'cooling') return 0x4db8ff;
  if (state === 'heating') return 0xff8c42;
  if (state === 'playing') return 0x62d987;
  if (state === 'open' || state === 'opening' || state === 'unlocked') return 0xffc857;
  return 0xffd670;
}

export function actionForEntity(entityState, entityId) {
  if (!entityId || typeof entityId !== 'string') return null;
  if (describeEntity(entityState, entityId).availability !== 'available') return null;
  const controls = getEntityControls(entityState, entityId);
  const domain = entityId.split('.')[0];
  const active = isEntityActive(entityState);
  if (['light', 'switch', 'fan', 'input_boolean'].includes(domain)) {
    return { domain, service: 'toggle', label: active ? 'Turn off' : 'Turn on' };
  }
  if (domain === 'cover') {
    const control = controls.find(control => control.id === (active ? 'close' : 'open'));
    // Legacy callers predate feature metadata; the object sheet uses strict adapters.
    if (!control && entityState.attributes?.supported_features != null) return null;
    return { domain, service: control?.service ?? (active ? 'close_cover' : 'open_cover'), label: active ? 'Close' : 'Open' };
  }
  if (domain === 'media_player') {
    const control = controls.find(control => control.id === (active ? 'pause' : 'play'));
    return control ? { domain, service: control.service, label: control.label } : null;
  }
  if (domain === 'climate') {
    return null;
  }
  if (domain === 'scene' || domain === 'script') {
    return { domain, service: 'turn_on', label: 'Activate' };
  }
  return null;
}

export function formatEntityDetails(entityState, fallbackName, entityId) {
  const attrs = entityState?.attributes ?? {};
  const friendlyName = attrs.friendly_name || fallbackName || entityId;
  const description = describeEntity(entityState, entityId);
  const { displayState } = description;
  const active = description.active === true;
  const rows = [];
  if (Number.isFinite(attrs.brightness)) {
    rows.push(['Brightness', `${formatNumericValue((attrs.brightness / 255) * 100)}%`]);
  }
  if (Number.isFinite(attrs.temperature)) {
    rows.push(['Target temp', `${formatNumericValue(attrs.temperature)}°`]);
  }
  if (Number.isFinite(attrs.current_temperature)) {
    rows.push(['Current temp', `${formatNumericValue(attrs.current_temperature)}°`]);
  }
  if (attrs.hvac_action) rows.push(['Action', String(attrs.hvac_action)]);
  if (Number.isFinite(attrs.humidity)) rows.push(['Humidity', `${formatNumericValue(attrs.humidity)}%`]);
  if (Number.isFinite(attrs.battery_level)) rows.push(['Battery', `${formatNumericValue(attrs.battery_level)}%`]);
  if (attrs.media_title) rows.push(['Playing', String(attrs.media_title)]);
  for (const [key, label, unit] of [
    ['power', 'Power', 'W'], ['current_power_w', 'Power', 'W'],
    ['voltage', 'Voltage', 'V'], ['current', 'Current', 'A'],
    ['energy', 'Energy', 'kWh'], ['today_energy_kwh', 'Energy today', 'kWh'],
    ['battery', 'Battery', '%'], ['volume_level', 'Volume', '%'],
    ['current_position', 'Position', '%'],
  ]) {
    if (Number.isFinite(attrs[key]) && !rows.some(([name]) => name === label)) {
      const value = key === 'volume_level' ? attrs[key] * 100 : attrs[key];
      rows.push([label, `${formatNumericValue(value)} ${unit}`]);
    }
  }
  for (const [key, label] of [
    ['source', 'Source'], ['media_artist', 'Artist'], ['media_album_name', 'Album'],
    ['hvac_mode', 'Mode'], ['device_class', 'Device type'],
  ]) {
    if (typeof attrs[key] === 'string' && attrs[key]) rows.push([label, attrs[key]]);
  }
  if (entityState?.last_changed) {
    const d = new Date(entityState.last_changed);
    if (!Number.isNaN(d.getTime())) rows.push(['Updated', d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })]);
  }
  return {
    entityId,
    friendlyName,
    displayState,
    active,
    rows,
    action: actionForEntity(entityState, entityId),
    availability: description.availability,
    controls: getEntityControls(entityState, entityId),
  };
}

export function generateHaCardYaml(project, {
  siteUrl = 'http://house-model.local:3000',
} = {}) {
  const url = new URL(siteUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Home Assistant site URL must use HTTP(S) without credentials');
  }
  if (project?.projectId) url.searchParams.set('project', project.projectId);
  return [
    'type: custom:mylowpolyhouse-bridge-card',
    'title: mylowpolyhouse',
    `site_url: ${JSON.stringify(url.href)}`,
    'height: auto',
    'allow_controls: false',
  ].join('\n');
}
