import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Color } from 'three';
import { atmosphereAt, SEASONS, weatherPresets } from '../../viewer/src/scene/weather.js';
import { getSceneTextContrast } from '../../viewer/src/scene/scene-contrast.js';

const luminance = color => .2126 * color.r + .7152 * color.g + .0722 * color.b;
const contrast = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);

test('scene text is white at night and dark in daylight across seasons and weather', () => {
  for (const season of SEASONS) {
    for (const weather of Object.keys(weatherPresets)) {
      for (const [hour, expected] of [[0, '#ffffff'], [12, '#172017']]) {
        const atmosphere = atmosphereAt(hour, weather, { season });
        const result = getSceneTextContrast(atmosphere);
        assert.equal(result.color, expected, `${season}, ${weather}, ${hour}`);
        for (const sky of [atmosphere.skyCenter, atmosphere.skyEdge]) {
          assert.ok(contrast(luminance(new Color(result.color)), luminance(sky)) >= 4.5);
        }
      }
    }
  }
});

test('dawn and dusk choose the best minimum contrast across the entire sky gradient', () => {
  for (const weather of Object.keys(weatherPresets)) {
    for (let hour = 0; hour < 24; hour += .1) {
      const atmosphere = atmosphereAt(hour, weather);
      const result = getSceneTextContrast(atmosphere);
      const minimum = color => Math.min(...[atmosphere.skyCenter, atmosphere.skyEdge]
        .map(sky => contrast(luminance(new Color(color)), luminance(sky))));
      const alternative = result.color === '#ffffff' ? '#172017' : '#ffffff';
      assert.ok(minimum(result.color) >= minimum(alternative));
      assert.notEqual(result.halo, result.color);
    }
  }
});

test('contrast follows geographic polar daylight rather than the clock hour', () => {
  const options = { lat: 80, lon: 0, date: '2026-06-21', tzOffsetHours: 0 };
  assert.equal(getSceneTextContrast(atmosphereAt(0, 'sunny', options)).color, '#172017');
  assert.equal(getSceneTextContrast(atmosphereAt(12, 'sunny', { ...options, date: '2026-12-21' })).color, '#ffffff');
});

test('scene contrast updates with atmosphere while controls keep their colors and the mobile title stays unboxed', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  assert.match(main, /const textContrast = getSceneTextContrast\(atmosphere\);/);
  assert.match(main, /document.body.style.setProperty\('--scene-ink', textContrast.color\)/);
  assert.match(main, /document.body.style.setProperty\('--scene-text-halo', textContrast.halo\)/);
  assert.match(css, /main > header, main > footer \{[^}]*--scene-ink[^}]*--scene-text-halo/);
  assert.match(css, /\.mlph-time-date \{ color: var\(--scene-ink,/);
  assert.match(css, /main > header \.camera-bar \{ color: var\(--ink\); text-shadow: none;/);
  const compact = css.slice(css.indexOf('@media (max-width: 600px), (max-height: 520px)'));
  const title = compact.match(/header h1 \{[^}]*\}/)?.[0];
  assert.ok(title);
  assert.doesNotMatch(title, /(?:background|border|padding|color|text-shadow):/);
});
