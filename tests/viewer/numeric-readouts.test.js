import assert from 'node:assert/strict';
import test from 'node:test';
import { formatNumericValue, metricText } from '../../viewer/src/lib/widget-utils.js';
import { describeEntity } from '../../viewer/src/ha/domain-adapters.js';
import { extractHaRoomBadges } from '../../viewer/src/ha/ha-bindings.js';
import { energyCostLabel, energyValueLabel } from '../../viewer/src/widgets/energy-dashboard.js';

test('numeric readouts round finite decimals to at most one place with locale-aware units', () => {
  for (const [value, expected] of [
    [12.345, '12.3'], ['12.356', '12.4'], [-12.356, '-12.4'],
    [' +.56 ', '0.6'], ['1.2356e3', '1,235.6'], [0, '0'], ['12.000', '12'],
  ]) {
    assert.equal(formatNumericValue(value, 'en-US'), expected);
  }
  assert.equal(formatNumericValue('1234.567', 'de-DE'), '1.234,6');
  assert.equal(metricText(12.356, 'W', 'en-US'), '12.4 W');
  assert.equal(metricText(12.356, '', 'en-US'), '12.4');
  assert.equal(metricText(null, 'W'), 'Not provided');
});

test('numeric formatting preserves blank, unavailable and non-decimal states without coercing to zero', () => {
  for (const value of ['', ' ', 'unknown', 'unavailable', 'idle', '12 W', '0xff', '1,234', '1e999', true, null, undefined]) {
    assert.equal(formatNumericValue(value), String(value));
  }
});

test('entity descriptions round only display states and preserve raw state and power calculations', () => {
  const attributes = { unit_of_measurement: 'kW' };
  const entity = { entity_id: 'sensor.power', state: '1.23456', attributes };
  const description = describeEntity(entity);
  assert.equal(description.displayState, '1.2 kW');
  assert.equal(description.state, '1.23456');
  assert.equal(description.powerWatts, 1234.5600000000002);
  assert.equal(description.attributes, attributes);
  assert.equal(entity.state, '1.23456');
  assert.equal(describeEntity({ state: '12.987' }, 'sensor.count').displayState, '13');
  assert.equal(describeEntity({ state: '', attributes }, 'sensor.power').displayState, 'N/A');
  for (const state of [' ', 'unknown', 'unavailable']) {
    assert.equal(describeEntity({ state, attributes }, 'sensor.power').displayState, 'N/A');
  }
  assert.equal(describeEntity(null, 'sensor.missing').displayState, '—');
});

test('room badges round numeric states without altering units, text, zero or unavailable handling', () => {
  const states = {
    'sensor.temperature': { state: '21.987', attributes: { unit_of_measurement: '°C' } },
    'sensor.zero': { state: '0.000', attributes: { unit_of_measurement: 'W' } },
    'sensor.ratio': { state: '-.4567' },
    'sensor.text': { state: 'idle' },
    'sensor.blank': { state: '' },
    'sensor.missing': { state: 'unavailable' },
  };
  assert.deepEqual(extractHaRoomBadges({ states }, {
    Temperature: 'sensor.temperature', Zero: 'sensor.zero', Ratio: 'sensor.ratio',
    Text: 'sensor.text', Blank: 'sensor.blank', Missing: 'sensor.missing',
  }), { Temperature: '22°C', Zero: '0W', Ratio: '-0.5', Text: 'idle', Blank: '' });
  assert.equal(states['sensor.temperature'].state, '21.987');
});

test('energy helper readouts cap energy, scaled power and currency at one decimal', () => {
  assert.equal(energyValueLabel(1.256, 'kWh', 'en-US'), '1.3 kWh');
  assert.equal(energyValueLabel(1256, 'W', 'en-US'), '1.3 kW');
  assert.equal(energyValueLabel(-123.456, 'W', 'en-US'), '-123.5 W');
  assert.equal(energyValueLabel(0, 'kWh', 'en-US'), '0 kWh');
  assert.equal(energyValueLabel(null), 'Unavailable');
  assert.equal(energyCostLabel({ value: 12.356, currency: 'USD' }, 'en-US'), '$12.4 (estimate)');
  assert.equal(energyCostLabel({ value: 12, currency: 'USD', status: 'partial' }, 'en-US'), '$12.0 (partial estimate)');
  for (const value of [null, undefined, NaN, Infinity, '']) {
    assert.equal(energyCostLabel({ value, currency: 'USD' }), 'Cost unavailable');
  }
});
