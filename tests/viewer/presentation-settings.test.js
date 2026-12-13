import test from 'node:test';
import assert from 'node:assert/strict';
import { createPresentationSettings } from '../../viewer/src/app/presentation-settings.js';
import { DEFAULT_PRESENTATION } from '../../shared/project-document.js';

function fixture(onChange, options = {}) {
  const fieldHandlers = {};
  const fields = Object.fromEntries(['title', 'description', 'showWeather', 'showElectricity'].map(name => [name, {
    addEventListener(type, fn) { fieldHandlers[`${name}:${type}`] = fn; },
    removeEventListener(type) { delete fieldHandlers[`${name}:${type}`]; },
  }]));
  const submit = {};
  const status = {};
  const handlers = {};
  const form = {
    elements: { namedItem: name => fields[name] },
    querySelector: selector => selector === '[role="status"]' ? status : submit,
    addEventListener: (name, fn) => { handlers[name] = fn; },
    removeEventListener: name => { delete handlers[name]; },
  };
  let project = {};
  const controller = createPresentationSettings({ form, getProject: () => project, onChange, ...options });
  return {
    fields, submit, status, controller,
    setProject(value) { project = value; },
    apply() { handlers.submit({ preventDefault() {} }); },
    toggle(name, checked) { fields[name].checked = checked; fieldHandlers[`${name}:change`](); },
    get listening() { return !!handlers.submit; },
  };
}

test('display settings load defaults, preserve hidden preferences and refresh on project changes', () => {
  const view = fixture(async () => {});
  assert.equal(view.fields.title.value, DEFAULT_PRESENTATION.title);
  assert.equal(view.fields.showWeather.checked, true);
  assert.equal(view.fields.showElectricity.checked, true);
  view.setProject({ projectId: 'new-home', presentation: { title: 'A new home', description: '', showWeather: false, showElectricity: false } });
  view.controller.refresh();
  assert.equal(view.fields.title.value, 'A new home');
  assert.equal(view.fields.description.value, '');
  assert.equal(view.fields.showWeather.checked, false);
  assert.equal(view.fields.showElectricity.checked, false);
  view.controller.dispose();
  assert.equal(view.listening, false);
});

test('applying captures only project text before asynchronous mode changes refresh the form', async () => {
  let applied;
  let view;
  view = fixture(async presentation => {
    view.controller.refresh();
    applied = presentation;
  });
  view.fields.title.value = '  Our house  ';
  view.fields.description.value = '<b>Garden view</b>';
  view.fields.showWeather.checked = false;
  view.apply();
  assert.equal(view.submit.disabled, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(applied, { title: 'Our house', description: '<b>Garden view</b>' });
  assert.equal(view.submit.disabled, false);
  assert.match(view.status.textContent, /Publish.*Discard/);
});

test('pane toggles persist locally without invoking project edits and survive refresh and reload', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const changes = [];
  const project = { projectId: 'home', presentation: { title: 'Published' } };
  const view = fixture(() => { throw new Error('Visibility must not edit the project'); }, {
    storage, onVisibilityChange: value => changes.push(value),
  });
  view.setProject(project);
  view.controller.refresh();
  view.toggle('showWeather', false);
  view.toggle('showElectricity', false);
  assert.deepEqual(changes.at(-1), { showWeather: false, showElectricity: false });
  view.controller.refresh();
  assert.equal(view.fields.showWeather.checked, false);
  assert.deepEqual(project, { projectId: 'home', presentation: { title: 'Published' } });
  const reloaded = fixture(() => {}, { storage });
  reloaded.setProject(project);
  reloaded.controller.refresh();
  assert.equal(reloaded.fields.showElectricity.checked, false);
  reloaded.setProject({ projectId: 'another' });
  reloaded.controller.refresh();
  assert.equal(reloaded.fields.showElectricity.checked, true);
});

test('an unchanged title apply does not claim to have entered Edit mode', async () => {
  const view = fixture(async () => false);
  view.apply();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(view.status.textContent, /No title or description changes/);
});

test('failed display saves remain visible and invalid settings never reach persistence', async () => {
  let calls = 0;
  const view = fixture(async () => { calls++; throw new Error('Revision conflict'); });
  view.apply();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.status.textContent, 'Revision conflict');
  assert.equal(view.submit.disabled, false);
  view.fields.title.value = 'x'.repeat(201);
  view.apply();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(view.status.textContent, /Invalid presentation title/);
  assert.equal(calls, 1);
});
