import assert from 'node:assert/strict';
import test from 'node:test';
import { Scene } from 'three';
import {
  DEFAULT_COORDS,
  atmosphereAt,
  createWeatherEffects,
  formatTime,
  resolveSeason,
  seasonFromDate,
  stormFlash,
  sunTimesForDate,
  weatherPresets,
} from '../../viewer/src/scene/weather.js';

test('time labels wrap midnight and atmosphere transitions continuously', () => {
  assert.equal(formatTime(0), '12:00 am');
  assert.equal(formatTime(12), '12:00 pm');
  assert.equal(formatTime(24), '12:00 am');
  assert.equal(formatTime(18.5), '6:30 pm');
  const night = atmosphereAt(0, 'sunny');
  const noon = atmosphereAt(12, 'sunny');
  assert.equal(night.sunIntensity, 0);
  assert.ok(noon.sunIntensity > 2);
  assert.ok(noon.hemisphereIntensity > night.hemisphereIntensity);
  for (const boundary of [0, 6, 12, 18, 24]) {
    const before = atmosphereAt(Math.max(0, boundary - .001), 'sunny');
    const after = atmosphereAt(Math.min(24, boundary + .001), 'sunny');
    assert.ok(Math.abs(before.sunIntensity - after.sunIntensity) < .1);
    assert.ok(Math.abs(before.hemisphereIntensity - after.hemisphereIntensity) < .01);
  }
});

test('sunrise and sunset have a warm orange sky with smooth transitions', () => {
  const noon = atmosphereAt(12, 'sunny');
  const night = atmosphereAt(0, 'sunny');
  for (const hour of [6, 18]) {
    const sky = atmosphereAt(hour, 'sunny');
    for (const part of ['skyCenter', 'skyEdge']) {
      assert.ok(sky[part].r > sky[part].g * 1.4);
      assert.ok(sky[part].g > sky[part].b * 1.5);
      assert.ok(sky[part].r - sky[part].b > noon[part].r - noon[part].b);
      assert.ok(sky[part].r - sky[part].b > night[part].r - night[part].b);
      const before = atmosphereAt(hour - .001, 'sunny')[part];
      const after = atmosphereAt(hour + .001, 'sunny')[part];
      assert.ok(Math.max(Math.abs(before.r - after.r), Math.abs(before.g - after.g),
        Math.abs(before.b - after.b)) < .01);
    }
    const cloudy = atmosphereAt(hour, 'cloudy').skyEdge;
    assert.ok(cloudy.r > cloudy.b);
    assert.ok(cloudy.r < sky.skyEdge.r);
  }
});

test('clouds and rain reduce daylight and invalid inputs are rejected', () => {
  const sun = atmosphereAt(12, 'sunny');
  for (const kind of ['cloudy', 'light-rain', 'heavy-rain', 'storm']) {
    const state = atmosphereAt(12, kind);
    assert.ok(state.sunIntensity < sun.sunIntensity);
    assert.ok(state.hemisphereIntensity < sun.hemisphereIntensity);
  }
  assert.throws(() => atmosphereAt(12, 'unknown'), RangeError);
  assert.throws(() => atmosphereAt(12, 'toString'), RangeError);
  assert.throws(() => atmosphereAt(NaN, 'sunny'), TypeError);
  assert.throws(() => formatTime(NaN), TypeError);
  assert.equal(stormFlash(0), 0);
  assert.ok(stormFlash(5.05) > 0);
  assert.equal(stormFlash(5.5), 0);
});

test('room lights turn on at night or during a storm', () => {
  for (const weather of Object.keys(weatherPresets)) {
    assert.equal(atmosphereAt(0, weather).roomLightLevel, 1);
    assert.equal(atmosphereAt(12, weather).roomLightLevel, weather === 'storm' ? 1 : 0);
  }
  const before = atmosphereAt(6, 'sunny').roomLightLevel;
  const after = atmosphereAt(6.001, 'sunny').roomLightLevel;
  assert.ok(before > 0 && before <= 1);
  assert.ok(Math.abs(before - after) < .01);
});

test('rain changes density, animates, and disposes resources when switched or closed', () => {
  const scene = new Scene();
  const effects = createWeatherEffects(scene, () => .5);
  assert.equal(effects.active, false);
  effects.setWeather('light-rain');
  let rain = scene.getObjectByName('Weather rain');
  assert.throws(() => effects.setWeather('unknown'), RangeError);
  assert.equal(scene.getObjectByName('Weather rain'), rain);
  assert.equal(rain.geometry.attributes.position.count, weatherPresets['light-rain'].rain * 2);
  const position = rain.geometry.attributes.position;
  const y = position.getY(0);
  effects.update(.05);
  assert.ok(position.getY(0) < y);
  let geometryDisposed = false, materialDisposed = false;
  rain.geometry.addEventListener('dispose', () => { geometryDisposed = true; });
  rain.material.addEventListener('dispose', () => { materialDisposed = true; });
  effects.setWeather('storm');
  assert.ok(geometryDisposed && materialDisposed);
  rain = scene.getObjectByName('Weather rain');
  assert.equal(rain.geometry.attributes.position.count, weatherPresets.storm.rain * 2);
  for (let i = 0; i < 50; i++) effects.update(.1);
  effects.update(.05);
  assert.ok(scene.children.find(child => child.isHemisphereLight).intensity > 0);
  effects.setWeather('cloudy');
  assert.equal(effects.active, false);
  assert.equal(scene.getObjectByName('Weather rain'), undefined);
  assert.equal(scene.children[0].intensity, 0);
  effects.dispose();
  assert.equal(scene.children.length, 0);
});

test('auto season respects hemisphere and manual selection overrides date', () => {
  assert.equal(seasonFromDate('2026-12-21', -20), 'summer');
  assert.equal(seasonFromDate('2026-04-15', -20), 'autumn');
  assert.equal(seasonFromDate('2026-07-15', -20), 'winter');
  assert.equal(seasonFromDate('2026-10-15', -20), 'spring');
  assert.equal(seasonFromDate('2026-12-21', DEFAULT_COORDS.lat), 'winter');
  assert.equal(seasonFromDate('2026-07-15', DEFAULT_COORDS.lat), 'summer');
  assert.equal(resolveSeason('auto', '2026-12-21', -20), 'summer');
  assert.equal(resolveSeason('winter', '2026-12-21', -20), 'winter');
  assert.throws(() => resolveSeason('monsoon', '2026-12-21', -20), RangeError);
});

test('unconfigured location defaults to the public Greenwich example', () => {
  assert.deepEqual(DEFAULT_COORDS, { lat: 51.4779, lon: -0.0015 });
});

test('sunrise and sunset depend on lat/lon and date, driving time-of-day brightness', () => {
  const { lat, lon } = DEFAULT_COORDS;
  const summerSun = sunTimesForDate('2026-06-21', lat, lon);
  const winterSun = sunTimesForDate('2026-12-21', lat, lon);
  assert.ok(summerSun.dayLength > 16 && summerSun.dayLength < 17);
  assert.ok(winterSun.dayLength > 7 && winterSun.dayLength < 9);
  assert.ok(summerSun.sunrise < winterSun.sunrise - 1.5);
  assert.ok(summerSun.sunset > winterSun.sunset + 1.5);

  const summer6am = atmosphereAt(6, 'sunny', { date: '2026-06-21', lat, lon, season: 'auto' });
  const winter6am = atmosphereAt(6, 'sunny', { date: '2026-12-21', lat, lon, season: 'auto' });
  assert.ok(summer6am.sunIntensity > 0.5);
  assert.equal(winter6am.sunIntensity, 0);
  assert.ok(summer6am.hemisphereIntensity > winter6am.hemisphereIntensity);

  // Seasonal graphical variations: winter sky is cooler (bluer) than summer/autumn
  const summerNoon = atmosphereAt(12, 'sunny', { date: '2026-12-21', lat, lon, season: 'summer' });
  const winterNoon = atmosphereAt(12, 'sunny', { date: '2026-12-21', lat, lon, season: 'winter' });
  assert.ok(winterNoon.skyCenter.b > summerNoon.skyCenter.b);
  assert.ok(summerNoon.sunIntensity > winterNoon.sunIntensity);

  // Seasonal particles appear for autumn/spring when clear and dispose cleanly
  const scene = new Scene();
  const fx = createWeatherEffects(scene, () => 0.5);
  fx.setSeason('autumn');
  assert.ok(scene.getObjectByName('Seasonal particles'));
  assert.equal(fx.active, true);
  fx.setSeason('winter');
  assert.equal(scene.getObjectByName('Seasonal particles'), undefined);
  fx.dispose();
});
