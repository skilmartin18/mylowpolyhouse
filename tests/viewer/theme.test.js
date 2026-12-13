import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createThemeSettings } from '../../viewer/src/app/theme.js';

test('HTML applies the saved theme before the app bundle runs', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  assert.match(html, /<html[^>]+data-theme="dark"/);
  const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const saved of [null, 'dark', 'light', 'invalid']) {
    const root = { dataset: { theme: 'dark' } };
    const themeColor = { setAttribute(name, value) { this.value = value; } };
    runInNewContext(bootstrap, {
      document: { documentElement: root, querySelector: () => themeColor },
      localStorage: { getItem: () => saved },
    });
    assert.equal(root.dataset.theme, saved === 'light' ? 'light' : 'dark');
    assert.equal(themeColor.value, saved === 'light' ? '#f4f7f5' : '#181c1b');
  }
  const root = { dataset: { theme: 'dark' } };
  assert.doesNotThrow(() => runInNewContext(bootstrap, {
    document: { documentElement: root }, localStorage: { getItem() { throw new Error('Blocked'); } },
  }));
  assert.equal(root.dataset.theme, 'dark');
});

function fixture(saved, { blocked = false } = {}) {
  const root = { dataset: {} };
  const inputs = ['dark', 'light'].map(value => ({ value, checked: false }));
  const control = {
    querySelectorAll: () => inputs,
    addEventListener(name, listener) { this.listener = listener; },
    removeEventListener(name, listener) { assert.equal(this.listener, listener); this.listener = null; },
  };
  const storage = {
    getItem() { if (blocked) throw new Error('Blocked'); return saved; },
    setItem(key, value) { if (blocked) throw new Error('Blocked'); this.saved = { key, value }; },
  };
  const themeColor = { setAttribute(name, value) { this.value = value; } };
  const settings = createThemeSettings({ root, control, storage, themeColor });
  return { root, inputs, control, storage, settings, themeColor };
}

test('dark mode is the default for missing or invalid preferences', () => {
  for (const saved of [null, undefined, 'system', 'invalid']) {
    const { root, inputs, themeColor } = fixture(saved);
    assert.equal(root.dataset.theme, 'dark');
    assert.equal(inputs[0].checked, true);
    assert.equal(inputs[1].checked, false);
    assert.equal(themeColor.value, '#181c1b');
  }
});

test('saved light mode restores and switching saves a browser preference', () => {
  const { root, inputs, control, storage, settings, themeColor } = fixture('light');
  assert.equal(root.dataset.theme, 'light');
  assert.equal(inputs[1].checked, true);
  control.listener({ target: { value: 'dark' } });
  assert.equal(root.dataset.theme, 'dark');
  assert.deepEqual(storage.saved, { key: 'mylowpolyhouse.theme', value: 'dark' });
  control.listener({ target: { value: 'light' } });
  assert.equal(root.dataset.theme, 'light');
  assert.equal(themeColor.value, '#f4f7f5');
  assert.equal(inputs[0].checked, false);
  settings.dispose();
  assert.equal(control.listener, null);
});

test('blocked browser storage does not prevent changing theme', () => {
  const { root, control } = fixture(null, { blocked: true });
  assert.equal(root.dataset.theme, 'dark');
  assert.doesNotThrow(() => control.listener({ target: { value: 'light' } }));
  assert.equal(root.dataset.theme, 'light');
});