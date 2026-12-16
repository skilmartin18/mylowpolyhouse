import { formatNumericValue } from '../lib/widget-utils.js';

export const ENTITY_ID_PATTERN = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/;

export function normalizeEntityStates(entities = {}) {
  if (!entities) return {};
  if (Array.isArray(entities)) {
    return Object.fromEntries(entities.filter(entity => entity && (entity.entity_id ?? entity.id))
      .map(entity => [entity.entity_id ?? entity.id, entity]));
  }
  if (entities.entity_id) return { [entities.entity_id]: entities };
  return entities.states ?? entities;
}

export function normalizePower(value, unit) {
  const number = value === '' || value == null ? NaN : Number(value);
  if (!Number.isFinite(number)) return null;
  if (String(unit).toLowerCase() === 'kw') return number * 1000;
  return String(unit).toLowerCase() === 'w' ? number : null;
}

export function describeEntity(entity, entityId = entity?.entity_id ?? entity?.id ?? '') {
  const domain = entityId.split('.')[0];
  const attributes = entity?.attributes ?? {};
  const state = String(entity?.state ?? '').trim().toLowerCase();
  const availability = !entity ? 'unresolved'
    : state === 'unavailable' ? 'unavailable'
      : !state || state === 'unknown' ? 'unknown' : 'available';
  let active = null;
  if (availability === 'available') {
    switch (domain) {
      case 'light': case 'switch': case 'input_boolean': case 'fan': case 'binary_sensor':
        active = state === 'on'; break;
      case 'cover':
        active = ['open', 'opening'].includes(state); break;
      case 'climate':
        active = ['heating', 'cooling', 'drying', 'preheating'].includes(attributes.hvac_action ?? state); break;
      case 'media_player':
        active = state === 'playing'; break;
      case 'device_tracker': case 'person': case 'tracker':
        active = state === 'home'; break;
      case 'script':
        active = state === 'on'; break;
      case 'lock':
        active = state === 'unlocked'; break;
      case 'sensor': {
        const power = normalizePower(entity.state, attributes.unit_of_measurement);
        active = power == null ? null : power > 1;
        break;
      }
    }
  }
  const unit = attributes.unit_of_measurement ?? '';
  const rawDisplayState = formatNumericValue(entity?.state ?? '—');
  const displayState = availability === 'unresolved' ? '—'
    : availability === 'unknown' || availability === 'unavailable' ? 'N/A' : rawDisplayState;
  return {
    entityId, domain, availability, active,
    name: attributes.friendly_name ?? entity?.name ?? entityId,
    state: entity?.state ?? '—',
    displayState: availability === 'available' && unit && displayState.trim() ? `${displayState} ${unit}` : displayState,
    attributes,
    lastChanged: entity?.last_changed ?? null,
    lastUpdated: entity?.last_updated ?? null,
    powerWatts: availability === 'available' ? normalizePower(entity?.state, unit) : null,
  };
}

export function getEntityControls(entity, entityId = entity?.entity_id ?? entity?.id ?? '') {
  const details = describeEntity(entity, entityId);
  const a = details.attributes;
  const features = Number(a.supported_features) || 0;
  const controls = [];
  const button = (id, label, service, data = {}, expected = null) =>
    controls.push({ id, label, type: 'button', service, data, expected });
  const range = (id, label, service, field, min, max, step, value, expectedAttribute = field) => {
    if (![min, max, step].every(Number.isFinite) || min > max || step <= 0) return;
    controls.push({ id, label, type: 'range', service, field, min, max, step, value, expectedAttribute });
  };
  const select = (id, label, service, field, options, value, expectedAttribute = field) => {
    if (!Array.isArray(options) || !options.length) return;
    controls.push({ id, label, type: 'select', service, field, options: [...options], value, expectedAttribute });
  };
  const toggle = () => {
    button('on', 'Turn on', 'turn_on', {}, 'on');
    button('off', 'Turn off', 'turn_off', {}, 'off');
  };
  switch (details.domain) {
    case 'light': {
      toggle();
      const modes = a.supported_color_modes ?? [];
      if (modes.some(mode => !['onoff', 'unknown'].includes(mode))) {
        range('brightness', 'Brightness', 'turn_on', 'brightness', 0, 255, 1, a.brightness);
      }
      if (modes.includes('color_temp')) {
        if (Number.isFinite(a.min_color_temp_kelvin) && Number.isFinite(a.max_color_temp_kelvin)) {
          range('color_temp', 'Color temperature (K)', 'turn_on', 'color_temp_kelvin',
            a.min_color_temp_kelvin, a.max_color_temp_kelvin, 1, a.color_temp_kelvin);
        } else {
          range('color_temp', 'Color temperature (mired)', 'turn_on', 'color_temp',
            a.min_mireds, a.max_mireds, 1, a.color_temp);
        }
      }
      if (modes.some(mode => ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(mode))) {
        controls.push({ id: 'color', label: 'Color', type: 'color', service: 'turn_on',
          field: 'rgb_color', value: a.rgb_color, expectedAttribute: 'rgb_color' });
      }
      break;
    }
    case 'switch': case 'input_boolean': toggle(); break;
    case 'fan':
      toggle();
      if (features & 1) range('percentage', 'Speed (%)', 'set_percentage', 'percentage', 0, 100, a.percentage_step ?? 1, a.percentage);
      if (features & 8) select('preset', 'Preset', 'set_preset_mode', 'preset_mode', a.preset_modes, a.preset_mode);
      if (features & 2) {
        button('oscillate_on', 'Oscillate', 'oscillate', { oscillating: true }, { oscillating: true });
        button('oscillate_off', 'Stop oscillating', 'oscillate', { oscillating: false }, { oscillating: false });
      }
      if (features & 4) select('direction', 'Direction', 'set_direction', 'direction', ['forward', 'reverse'], a.direction);
      break;
    case 'cover':
      if (features & 1) button('open', 'Open', 'open_cover', {}, 'open');
      if (features & 2) button('close', 'Close', 'close_cover', {}, 'closed');
      if (features & 8) button('stop', 'Stop', 'stop_cover');
      if (features & 4) range('position', 'Position (%)', 'set_cover_position', 'position', 0, 100, 1, a.current_position, 'current_position');
      if (features & 16) button('open_tilt', 'Open tilt', 'open_cover_tilt');
      if (features & 32) button('close_tilt', 'Close tilt', 'close_cover_tilt');
      if (features & 64) button('stop_tilt', 'Stop tilt', 'stop_cover_tilt');
      if (features & 128) range('tilt', 'Tilt (%)', 'set_cover_tilt_position', 'tilt_position', 0, 100, 1, a.current_tilt_position, 'current_tilt_position');
      break;
    case 'climate':
      select('hvac_mode', 'HVAC mode', 'set_hvac_mode', 'hvac_mode', a.hvac_modes, entity?.state, '$state');
      if (features & 1) range('temperature', 'Target temperature', 'set_temperature', 'temperature',
        a.min_temp, a.max_temp, a.target_temp_step ?? 1, a.temperature);
      if (features & 16) select('preset', 'Preset', 'set_preset_mode', 'preset_mode', a.preset_modes, a.preset_mode);
      if (features & 4) range('humidity', 'Humidity (%)', 'set_humidity', 'humidity', a.min_humidity ?? 0, a.max_humidity ?? 100, 1, a.humidity);
      if (features & 8) select('fan_mode', 'Fan mode', 'set_fan_mode', 'fan_mode', a.fan_modes, a.fan_mode);
      if (features & 32) select('swing_mode', 'Swing mode', 'set_swing_mode', 'swing_mode', a.swing_modes, a.swing_mode);
      if (features & 128) button('off', 'Turn off', 'turn_off', {}, 'off');
      if (features & 256) button('on', 'Turn on', 'turn_on');
      break;
    case 'media_player':
      if (features & 16384) button('play', 'Play', 'media_play', {}, 'playing');
      if (features & 1) button('pause', 'Pause', 'media_pause', {}, 'paused');
      if (features & 4096) button('stop', 'Stop', 'media_stop');
      if (features & 4) range('volume', 'Volume', 'volume_set', 'volume_level', 0, 1, 0.01, a.volume_level);
      if (features & 8) {
        button('mute', 'Mute', 'volume_mute', { is_volume_muted: true }, { is_volume_muted: true });
        button('unmute', 'Unmute', 'volume_mute', { is_volume_muted: false }, { is_volume_muted: false });
      }
      if (features & 16) button('previous', 'Previous', 'media_previous_track');
      if (features & 32) button('next', 'Next', 'media_next_track');
      if (features & 128) button('on', 'Turn on', 'turn_on');
      if (features & 256) button('off', 'Turn off', 'turn_off', {}, 'off');
      if (features & 2048) select('source', 'Source', 'select_source', 'source', a.source_list, a.source);
      break;
    case 'lock':
      button('lock', 'Lock', 'lock', {}, 'locked');
      button('unlock', 'Unlock', 'unlock', {}, 'unlocked');
      if (features & 1) button('open', 'Open latch', 'open');
      break;
    case 'scene': button('activate', 'Activate scene', 'turn_on'); break;
    case 'script': button('run', 'Run script', 'turn_on'); break;
    case 'button': case 'input_button': button('press', 'Press', 'press'); break;
    case 'number': case 'input_number':
      range('value', 'Value', 'set_value', 'value', a.min, a.max, a.step ?? 1, Number(entity?.state), '$state'); break;
    case 'select': case 'input_select':
      select('option', 'Option', 'select_option', 'option', a.options, entity?.state, '$state'); break;
  }
  return controls.map(control => ({
    ...control, domain: details.domain,
    highImpact: ['lock', 'scene', 'script', 'button', 'input_button'].includes(details.domain)
      || (details.domain === 'cover' && ['garage', 'gate', 'door'].includes(a.device_class)),
    disabled: details.availability !== 'available',
    reason: details.availability === 'available' ? '' : `Entity is ${details.availability}`,
  }));
}

export function createServiceCall(entity, controlId, value, entityId = entity?.entity_id ?? entity?.id ?? '') {
  if (!ENTITY_ID_PATTERN.test(entityId)) throw new Error('Enter a valid domain.object_id entity ID');
  const control = getEntityControls(entity, entityId).find(item => item.id === controlId);
  if (!control) throw new Error(`Unsupported control: ${controlId}`);
  if (control.disabled) throw new Error(control.reason);
  const serviceData = { ...control.data, entity_id: entityId };
  if (control.type === 'range') {
    const numeric = value === '' || value == null ? NaN : Number(value);
    if (!Number.isFinite(numeric) || numeric < control.min || numeric > control.max
      || Math.abs((numeric - control.min) / control.step - Math.round((numeric - control.min) / control.step)) > 1e-6) {
      throw new Error(`${control.label} must be ${control.min}-${control.max} in steps of ${control.step}`);
    }
    serviceData[control.field] = numeric;
  } else if (control.type === 'select') {
    if (!control.options.includes(value)) throw new Error(`Choose an advertised ${control.label.toLowerCase()}`);
    serviceData[control.field] = value;
  } else if (control.type === 'color') {
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
      value = [1, 3, 5].map(start => parseInt(value.slice(start, start + 2), 16));
    }
    if (!Array.isArray(value) || value.length !== 3 || !value.every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255)) {
      throw new Error('Choose a valid RGB color');
    }
    serviceData.rgb_color = [...value];
  }
  return { domain: control.domain, service: control.service, serviceData };
}

export function commandMatchesState(entity, control, call) {
  if (describeEntity(entity, call.serviceData.entity_id).availability !== 'available') return false;
  if (control.expectedAttribute) {
    const actual = control.expectedAttribute === '$state' ? entity.state : entity.attributes?.[control.expectedAttribute];
    const expected = call.serviceData[control.field];
    return Array.isArray(expected) ? JSON.stringify(actual) === JSON.stringify(expected)
      : typeof expected === 'number' ? actual != null && Math.abs(Number(actual) - expected) < 1e-6 : actual === expected;
  }
  if (typeof control.expected === 'string') return entity.state === control.expected;
  if (control.expected) return Object.entries(control.expected).every(([key, value]) => entity.attributes?.[key] === value);
  return false;
}
