import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { commandPolicy, createAppShell, createSettingsWindow, resolveEditSession, requestHaProxyToken, confirmProjectAction, requestCalibrationDistance } from '../../viewer/src/app/app-shell.js';

test('demo startup is opt-in and preview hydration never writes layout recovery', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="demo-preview"[^>]*hidden/);
  assert.match(html, /Synthetic example preview/);
  assert.match(html, /id="use-example"[^>]*>Use example</);
  const startup = main.slice(main.indexOf('const state = await projectStore.initialize(requestedProjectId)'));
  assert.match(startup, /if \(state.status === 'empty'\) \{\s*appMode = 'demo';\s*await hydrateDocument\(migrateProject\(\{ \.\.\.createDemoProject\(\)/);
  assert.match(startup, /catch \(cause\) \{\s*demoPreview.hidden = true;\s*loadingScreen.fail\([^\n]+\);\s*shell.error/);
  assert.match(startup, /projectReady = true;\s*shell.update\(shellState\(\)\);\s*loadingScreen.ready\(\);[\s\S]*?render\(\)/);
  assert.ok(main.indexOf('projectStore.initialize(requestedProjectId)') < main.indexOf('selectProvider().then'));
  assert.match(main, /function drawFrame\(timestamp\) \{\s*frame = null;\s*if \(document.hidden \|\| (?:bridgeSuspended \|\| )?!projectReady\) return;/);
  const beforeModel = main.slice(main.indexOf('let initialLayout;'), main.indexOf('const model = createProperty(initialLayout)'));
  assert.doesNotMatch(beforeModel, /saveEditorLayout\(|saveBushes\(/);
  const hydrate = main.match(/async function hydrateDocument[\s\S]*?\n  \}/)?.[0];
  assert.match(hydrate, /applyLayout\(next, 'all', \{ syncServer: false \}\)/);
  assert.match(hydrate, /appMode !== 'demo' &&/);
  const apply = main.match(/function applyLayout[\s\S]*?\n  \}/)?.[0];
  assert.match(apply, /if \(syncServer && appMode === 'edit'\) \{\s*try \{\s*saveEditorLayout/);
  const atmosphere = main.match(/function persistAtmosphereSettings[\s\S]*?\n  \}/)?.[0];
  assert.match(atmosphere, /if \(appMode === 'edit'\) \{\s*try \{\s*saveEditorLayout/);
});

test('Use example creates a new draft and hydrates it without implicitly publishing', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const handler = main.match(/useExampleButton.addEventListener\('click', (async \(\) => \{[\s\S]*?\n  \})\);/)?.[1];
  assert.ok(handler);
  const calls = [];
  const context = {
    modeTransition: false, appMode: 'demo', projectId: 'default',
    createDemoProject: () => ({
      layout: { walls: ['synthetic'] }, name: 'Example house',
      presentation: { title: 'Synthetic starter', showWeather: false, showElectricity: false },
    }),
    createUuid: () => 'new-example-id',
    migrateProject: document => document,
    projectStore: {
      create: async document => { calls.push(['create', document]); return { document, publishedRevision: 0 }; },
      publish: () => { throw new Error('Viewing or adopting must not publish'); },
    },
    setModeTransition: value => calls.push(['transition', value]),
    setEditMode: value => calls.push(['edit', value]),
    hydrateDocument: async document => calls.push(['hydrate', document]),
    editorStatus: {},
    reportFailure: error => { throw error; },
  };
  await runInNewContext(`(${handler})()`, context);
  assert.deepEqual(calls.map(call => call[0]), ['transition', 'create', 'edit', 'hydrate', 'transition']);
  assert.equal(calls[1][1].projectId, 'new-example-id');
  assert.equal(calls[1][1].presentation.title, 'Synthetic starter');
  assert.equal(calls[1][1].presentation.showWeather, false);
  assert.equal(context.projectId, 'new-example-id');
  assert.equal(context.appMode, 'edit');
  assert.match(context.editorStatus.textContent, /Nothing is published/);
  calls.length = 0;
  await runInNewContext(`(${handler})()`, context);
  assert.equal(calls.length, 0, 'double clicks cannot adopt again after entering Edit mode');
});

test('terrain reset keeps objects in one undoable draft edit and requires explicit publication', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const handler = main.match(/resetTerrainButton.addEventListener\('click', (async \(\) => \{[\s\S]*?\n  \})\);/)?.[1];
  assert.ok(handler);
  const original = {
    terrainConfig: { parcel: [[0, 0], [8, 0], [8, 8]] },
    walls: [{ id: 'existing-wall' }], models: [{ id: 'existing-model' }],
  };
  const calls = [];
  const context = {
    confirmProjectAction: async () => true,
    enterEditMode: async () => calls.push('edit'),
    cloneLayout: structuredClone,
    createFlatLotConfig: options => ({ kind: 'flat', ...options }),
    history: { current: original, push: next => calls.push(next) },
    applyLayout: next => calls.push(next),
    editorStatus: {}, reportFailure: error => { throw error; },
  };
  await runInNewContext(`(${handler})()`, context);
  assert.equal(calls[0], 'edit');
  assert.equal(calls.length, 3);
  assert.equal(calls[1], calls[2]);
  assert.equal(calls[1].terrainConfig.slopePercent, 0);
  assert.equal(calls[1].terrainConfig.parcel, original.terrainConfig.parcel);
  assert.deepEqual(calls[1].walls, original.walls);
  assert.deepEqual(calls[1].models, original.models);
  assert.match(context.editorStatus.textContent, /Undo or Discard changes.*Publish/);
  assert.doesNotMatch(handler, /projectStore\.publish/);
});

test('unconfigured sun estimates identify Greenwich as an example and do not save it automatically', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.match(html, /id="house-lat"[^>]*value="51.4779"/);
  assert.match(html, /id="house-lon"[^>]*value="-0.0015"/);
  assert.match(html, /id="location-example">Sun estimates: example location \(Greenwich\)/);
  assert.match(html, /id="location-status"[^>]*>Example location: Greenwich/);
  assert.match(main, /showConfiguredLocation\('this browser'\)/);
  assert.match(main, /showConfiguredLocation\('this installation'\)/);
  const save = main.match(/async function saveLocationCoords[\s\S]*?\n  \}/)?.[0];
  assert.match(save, /saveServerLocation\(\{ lat, lon \}\)/);
  assert.doesNotMatch(main.slice(main.indexOf('fetchServerLocation().then')), /saveServerLocation\(/);
});

test('bridge setup errors are reported as disconnected instead of aborting model startup', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const select = main.match(/async function selectProvider\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.match(select, /provider = null;[\s\S]*?try \{\s*provider = embedded \? createBridgeProvider\(\)/);
  assert.match(select, /catch \(cause\) \{\s*providerConnected = false;\s*shell\?\.connection\(`Home Assistant unavailable: \$\{cause.message\}`\)/);
  assert.doesNotMatch(select, /document.referrer/);
});

test('room and entity labels have independent layers and lollipops can persist offsets through project edits', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const core = await readFile(new URL('../../viewer/src/scene/viewer-core.js', import.meta.url), 'utf8');
  assert.match(html, /id="labels"[^>]*> Room labels/);
  assert.match(html, /id="entity-labels"[^>]*> Entity labels/);
  assert.match(main, /onMove: \(bindingId, labelOffset\) => updateProject\(updateBinding\(currentProject\(\), bindingId, \{ labelOffset \}\)\)/);
  assert.match(main, /canMove: \(\) => editor.enabled && !modeTransition/);
  assert.match(main, /entityLabels\.setVisible\(entityLabelsInput.checked\)/);
  for (const source of [main, core]) {
    assert.match(source, /entityLabels\.sync\(\)/);
    assert.match(source, /entityLabels\.update\(\)/);
    assert.match(source, /entityLabels\.dispose\(\)/);
  }
});

test('entering editing hides roofs after camera hydration without changing saved camera layers', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const edit = main.match(/function setEditMode\(active\) \{[\s\S]*?\n  \}/)?.[0];
  assert.match(edit, /if \(active\) \{[^}]*roofInput.checked = false;/);
  const hydrate = main.match(/async function hydrateDocument[\s\S]*?\n  \}/)?.[0];
  assert.match(hydrate, /cameras: getLayoutCameras\(document.layout\)/);
  assert.match(hydrate, /selectCamera\(activeCameraId\);\s*if \(appMode === 'edit'\) \{\s*roofInput.checked = false;\s*syncLayers\(\)/);
  assert.doesNotMatch(edit, /cam(?:era)?\.layers.*=/);
});

test('both renderers keep drawing active pulses and observe reduced-motion changes', async () => {
  for (const file of ['app/main.js', 'scene/viewer-core.js']) {
    const source = await readFile(new URL(`../../viewer/src/${file}`, import.meta.url), 'utf8');
    assert.match(source, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
    assert.match(source, /reducedMotion\.addEventListener\('change', render\)/);
    assert.match(source, /reducedMotion\.removeEventListener\('change', render\)/);
    assert.match(source, /activityAnimating = model\.updateModelActivity\(delta,/);
    assert.match(source, /animate: (?:appMode !== 'edit' && )?!reducedMotion\.matches/);
    assert.match(source, /if \(weatherEffects\.active \|\| activityAnimating\) render\(\)/);
  }
});

test('only explicitly enabled connected published preview permits device commands', () => {
  for (const mode of ['edit', 'draft', 'demo', 'published']) {
    for (const allowControl of [false, true]) {
      for (const connected of [false, true]) {
        assert.equal(commandPolicy({ mode, allowControl, connected }),
          mode === 'published' && allowControl && connected);
      }
    }
  }
});

function dialogDocument(t) {
  const previous = globalThis.document;
  const createElement = tag => ({
    tagName: tag, children: [], events: {}, dataset: {}, classList: { toggle() {} },
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, listener) { this.events[name] = listener; },
    showModal() { this.open = true; },
    close(value) { this.returnValue = value; this.open = false; this.events.close(); },
    remove() { doc.body.children = doc.body.children.filter(child => child !== this); },
    focus() { doc.activeElement = this; },
  });
  const doc = { createElement, body: createElement('body') };
  doc.main = createElement('main');
  doc.settingsActions = createElement('div');
  doc.viewerActions = createElement('div');
  doc.haActions = createElement('div');
  doc.settingsStatus = createElement('output');
  doc.projectStatus = createElement('div');
  doc.querySelector = selector => ({
    main: doc.main, '#settings-project-actions': doc.settingsActions,
    '#settings-ha-actions': doc.haActions, '#settings-status': doc.settingsStatus,
    '#settings-project-status': doc.projectStatus,
    '#settings-viewer-actions': doc.viewerActions,
  })[selector] ?? null;
  globalThis.document = doc;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return doc;
}

test('editing is available immediately without an Editor access action', async t => {
  const doc = dialogDocument(t);
  let edits = 0;
  const shell = createAppShell({ onEdit: () => edits++ });
  shell.update({});
  const buttons = doc.main.children[0].children[0].children;
  assert.ok(buttons.every(button => button.textContent !== 'Editor access'));
  const edit = buttons.find(button => button['aria-label'] === 'Edit mode');
  assert.equal(edit.disabled, false);
  assert.match(edit.innerHTML, /<svg/);
  const haAccess = doc.haActions.children.find(button => button.textContent === 'HA proxy access');
  assert.equal(haAccess.hidden, true);
  shell.update({ haProxyTokenRequired: true });
  assert.equal(haAccess.hidden, false);
  assert.equal(edit.disabled, false);
  edit.events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(edits, 1);
  assert.equal(doc.body.children.length, 0);
});

test('only Publish and Discard changes can finish editing, with adjacent corner icon actions', async t => {
  const doc = dialogDocument(t);
  const actions = [];
  const shell = createAppShell({
    onPublish: () => actions.push('publish'), onDiscard: () => actions.push('discard'),
    onSettings: () => actions.push('settings'),
  });
  const buttons = doc.main.children[0].children[0].children;
  assert.equal(doc.main.children[0].children.length, 1, 'toolbar contains actions, not a floating status summary');
  assert.equal(doc.projectStatus.children.length, 3, 'project, save and connection status remain available in Settings');
  assert.deepEqual(buttons.map(button => button.textContent), ['Publish', 'Discard changes', 'Edit mode', 'Hide panels', 'Settings']);
  shell.update({});
  assert.equal(buttons[0].hidden, true);
  assert.equal(buttons[1].hidden, true);
  assert.equal(buttons[2]['aria-pressed'], 'false');
  assert.equal(buttons[4]['aria-controls'], 'settings-dialog');
  shell.update({ mode: 'edit' });
  assert.equal(buttons[0].hidden, false);
  assert.equal(buttons[1].hidden, false);
  assert.equal(buttons[2].disabled, true);
  assert.equal(buttons[2]['aria-pressed'], 'true');
  for (const index of [0, 1, 4]) buttons[index].events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(actions, ['publish', 'discard', 'settings']);
  shell.update({ mode: 'edit', busy: true });
  assert.ok(buttons.slice(0, 3).every(button => button.disabled));
  assert.ok(!buttons[3].disabled);
});

test('embedded refresh lives only in Settings and reloads only when clicked', async t => {
  const doc = dialogDocument(t);
  let refreshes = 0;
  const shell = createAppShell({ embedded: true, onRefresh: () => refreshes++ });
  const bar = doc.main.children[0];
  assert.ok(bar.children[0].children.every(button => button.id !== 'refresh-viewer'));
  const refresh = doc.viewerActions.children.find(button => button.id === 'refresh-viewer');
  assert.ok(refresh);
  assert.equal(refresh['aria-label'], 'Refresh house viewer');
  assert.equal(refresh.title, 'Refresh house viewer');
  assert.equal(refresh.className, 'icon-button');
  shell.update({});
  shell.update({ mode: 'edit' });
  assert.equal(refreshes, 0);
  refresh.events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(refreshes, 1);
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.match(main, /onRefresh: \(\) => window\.location\.reload\(\)/);
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const settings = html.match(/<dialog id="settings-dialog"[\s\S]*?<\/dialog>/)?.[0];
  assert.match(settings, /id="settings-viewer-actions"/);
});

test('standalone app does not add the embedded refresh action', t => {
  const doc = dialogDocument(t);
  createAppShell({});
  const buttons = doc.main.children[0].children[0].children;
  assert.ok(buttons.every(button => button.id !== 'refresh-viewer'));
  assert.equal(doc.viewerActions.children.length, 0);
});

test('panel toggle hides overlays without changing editor actions and can always restore them', async t => {
  const doc = dialogDocument(t);
  const classes = new Set();
  doc.body.classList.toggle = (name, enabled) => enabled ? classes.add(name) : classes.delete(name);
  const changes = [];
  const shell = createAppShell({ onPanelsChange: hidden => changes.push(hidden) });
  const buttons = doc.main.children[0].children[0].children;
  const toggle = buttons.find(button => button.id === 'toggle-panels');
  assert.equal(toggle['aria-label'], 'Hide panels');
  assert.equal(toggle['aria-expanded'], 'true');
  toggle.events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(classes.has('panels-hidden'), true);
  assert.equal(toggle['aria-label'], 'Show panels');
  assert.equal(toggle['aria-expanded'], 'false');
  shell.update({ mode: 'edit', busy: true });
  assert.equal(buttons[0].hidden, false);
  assert.equal(buttons[1].hidden, false);
  assert.ok(!toggle.disabled);
  toggle.events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(classes.has('panels-hidden'), false);
  assert.equal(toggle['aria-label'], 'Hide panels');
  assert.deepEqual(changes, [true, false]);
});

test('failed publication leaves the editing actions available and surfaces the error', async t => {
  const doc = dialogDocument(t);
  const shell = createAppShell({ onPublish: () => { throw new Error('Revision conflict'); } });
  shell.update({ mode: 'edit' });
  const buttons = doc.main.children[0].children[0].children;
  buttons[0].events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(buttons[0].hidden, false);
  assert.equal(buttons[1].hidden, false);
  assert.equal(buttons[2].disabled, true);
  assert.equal(doc.settingsStatus.textContent, 'Revision conflict');
  const notice = doc.main.children[1];
  assert.equal(notice.hidden, false);
  assert.equal(notice.children[0].textContent, 'Revision conflict');
  notice.children[1].events.click();
  assert.equal(notice.hidden, true);
});

test('settings focuses its close action, restores its opener and isolates editing shortcuts', t => {
  const doc = dialogDocument(t);
  const opener = doc.createElement('button');
  const dialog = doc.createElement('dialog');
  const close = doc.createElement('button');
  dialog.querySelector = () => close;
  opener.focus();
  const settings = createSettingsWindow(dialog);
  settings.open();
  assert.equal(dialog.open, true);
  assert.equal(doc.activeElement, close);
  let stopped = 0;
  dialog.events.keydown({ stopPropagation() { stopped++; } });
  dialog.events.pointerdown({ stopPropagation() { stopped++; } });
  assert.equal(stopped, 2);
  settings.open();
  close.events.click();
  assert.equal(dialog.open, false);
  assert.equal(doc.activeElement, opener);
  settings.open();
  settings.close();
  assert.equal(doc.activeElement, opener);
});

test('settings contains configuration and project files, while asset imports live with their editing tools', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const settings = html.match(/<dialog id="settings-dialog"[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(settings);
  for (const id of [
    'time-of-day', 'time-auto', 'season', 'season-date', 'date-auto', 'house-lat', 'house-lon',
    'weather', 'weather-settings', 'editor-export', 'editor-import', 'export-glb', 'export-png',
    'export-ha', 'editor-start-scratch', 'editor-restore-default',
    'site-title-input', 'site-description-input', 'show-weather-pane', 'show-electricity-pane', 'electricity-settings',
  ]) {
    assert.ok(settings.includes(`id="${id}"`), `${id} must be in Settings`);
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `${id} must not be duplicated`);
  }
  assert.ok(!html.includes('toggle-embed-preview'));
  assert.ok(!html.includes('embed-preview-frame'));
  assert.ok(!html.includes('id="site-brand"'));
  assert.equal(html.split('id="site-heading"').length - 1, 1);
  assert.ok(!settings.includes('Pane visibility changes immediately'));
  const terrain = html.match(/<details id="terrain-lot-menu"[\s\S]*?<\/details>/)?.[0];
  const models = html.match(/<details id="add-model-menu"[\s\S]*?<\/details>/)?.[0];
  assert.ok(terrain.includes('id="import-elevation-btn"'));
  assert.ok(models.includes('id="import-glb"'));
  assert.ok(!settings.includes('id="import-elevation-btn"'));
  assert.ok(!settings.includes('id="import-glb"'));
  assert.ok(html.includes('accept=".glb,model/gltf-binary"'));
  assert.ok(!html.includes('.gltf,'));
  assert.ok(html.includes('accept=".asc,.grd,.csv,.txt,.json,.tif,.tiff"'));
  assert.ok(terrain.includes('uncompressed single-band GeoTIFF'));
  assert.match(html, /id="lot-clear-model" type="checkbox">/);
  for (const id of ['settings-display', 'settings-atmosphere', 'settings-location', 'settings-weather', 'settings-electricity', 'settings-projects', 'settings-ha']) {
    assert.ok(settings.includes(`href="#${id}"`));
    assert.ok(settings.includes(`id="${id}"`));
  }
});

test('live control permissions are reflected accurately and disabled while editing or disconnected', t => {
  const doc = dialogDocument(t);
  const shell = createAppShell({});
  const controls = doc.haActions.children.find(button => button.textContent === 'Enable live controls');
  shell.update({ connected: false });
  assert.equal(controls.disabled, true);
  assert.match(controls.title, /Connect Home Assistant/);
  shell.update({ connected: true, controlsEnabled: true });
  assert.equal(controls.disabled, false);
  assert.equal(controls.textContent, 'Disable live controls');
  assert.equal(controls['aria-pressed'], 'true');
  shell.update({ mode: 'edit', connected: true, controlsEnabled: false });
  assert.equal(controls.disabled, true);
  assert.equal(controls.textContent, 'Enable live controls');
  assert.equal(controls['aria-pressed'], 'false');
});

test('resolved project failures clear their notification without dismissing unrelated errors', t => {
  const doc = dialogDocument(t);
  const shell = createAppShell({});
  const notice = doc.main.children.find(child => child.className === 'app-notice');
  shell.update({ errorMessage: 'Project has not been published' });
  assert.equal(notice.hidden, false);
  shell.update({ mode: 'edit' });
  assert.equal(notice.hidden, true);
  shell.update({ errorMessage: 'Connection failed' });
  shell.error(new Error('Import failed'));
  shell.update({});
  assert.equal(notice.hidden, false);
  assert.equal(notice.children[0].textContent, 'Import failed');
});

test('camera actions refresh when mode transitions complete and the retired guide is not mounted', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const transition = main.match(/function setModeTransition\(pending\) \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(transition);
  assert.ok(transition.indexOf('renderCameraBar()') > transition.indexOf('editor.setEnabled('));
  assert.ok(!main.includes('createScratchGuide'));
});

test('responsive monitoring remains over the full-screen model and Reset camera is removed', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../../viewer/src/app/style.css', import.meta.url), 'utf8');
  const shellCss = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /Reset camera|id="reset"/);
  assert.doesNotMatch(main, /querySelector\('#reset'\)/);
  assert.match(html, /id="monitoring-panels"[^>]+tabindex="0"/);
  assert.match(shellCss, /main > #viewport\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0/);
  assert.doesNotMatch(css, /main\s*\{\s*height:\s*auto/);
  assert.doesNotMatch(css, /#viewport\s*\{\s*grid-area:\s*2 \/ 1/);
  const header = html.match(/<header>[\s\S]*?<\/header>/)?.[0];
  assert.ok(header.includes('id="time-and-sun"'));
  assert.match(main, /container:\s*document\.querySelector\('#time-and-sun'\)/);
  assert.doesNotMatch(main, /monitoringStack\.insertBefore\(timePanel\.element/);
  assert.match(shellCss, /\.mlph-time\s*\{[^}]*background:\s*none;[^}]*box-shadow:\s*none/);
  assert.match(main, /monitoringStack\.insertBefore\(energyDashboard\.element, weatherWidget\.element\)/);
});

test('embedded desktop keeps the configured title and description with space for project actions', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.embedded-app[^{}]*(?:header h1|header p|\.site-identity)[^{}]*\{[^}]*display:\s*none/);
  assert.doesNotMatch(css, /\.embedded-app \.topbar-info\s*\{[^}]*padding-right:\s*0/);
  assert.doesNotMatch(css, /\.embedded-app header\s*\{\s*padding-top:\s*114px/);
  assert.match(css, /\.topbar-info\s*\{[^}]*padding-right:\s*184px/);
  assert.match(css, /body\.editing-draft \.topbar-info\s*\{[^}]*padding-right:\s*372px/);
  assert.match(main, /querySelector\('#site-heading'\)\.hidden = !presentation.title/);
  assert.match(main, /querySelector\('#site-description'\)\.hidden = !presentation.description/);
});

test('mobile keeps its title, uses compact panels and can hide overlays without hiding recovery actions', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /(?:header h1|\.site-identity)[^{}]*\{[^}]*display:\s*none/);
  assert.match(css, /\.monitoring-stack\s*\{[^}]*width:\s*min\(252px, 68vw, calc\(100vw - var\(--right-controls-width,/);
  assert.match(css, /body\.panels-hidden \.camera-bar,[\s\S]*?body\.panels-hidden \.monitoring-stack,[\s\S]*?display:\s*none/);
  assert.doesNotMatch(css, /body\.panels-hidden[^{}]*(?:main > header|#site-heading|#time-and-sun|\.mlph-time|\.project-bar|dialog|\.app-notice)[^{}]*\{[^}]*display:\s*none/);
  assert.match(main, /onPanelsChange: \(\) => \{ syncPaneLayout\(\); resize\(\); \}/);
});

test('compact header places the clock directly below the title without reserving tagline space', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const compact = css.slice(css.indexOf('@media (max-width: 600px), (max-height: 520px)'));
  assert.match(compact, /header, \.embedded-app header \{[^}]*padding-top: 48px;/);
  assert.match(compact, /header p, header > \.eyebrow \{ display: none; \}/);
  assert.match(compact, /\.site-identity \{[^}]*top: 18px;/);
});

test('compact demo notice leaves the camera and layer controls accessible', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const compact = css.slice(css.indexOf('@media (max-width: 600px), (max-height: 520px)'));
  assert.match(compact, /\.demo-preview \{[^}]*width: min\(216px, calc\(100vw - 174px/);
  assert.match(compact, /\.demo-preview p \{ display: none; \}/);
  assert.match(compact, /\.demo-preview strong \{ display: block;/);
});

test('layers start minimised with a native keyboard-accessible disclosure preserving all checkboxes', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const layers = html.match(/<aside class="layers"[\s\S]*?<\/aside>/)?.[0];
  assert.ok(layers);
  assert.match(layers, /<details>\s*<summary aria-label="Layers" title="Layers">[\s\S]*?class="toggle-icon"[\s\S]*?class="toggle-label">Layers<\/span>[\s\S]*?<\/summary>\s*<div class="layer-options">/);
  for (const id of ['roof', 'models', 'labels', 'entity-labels']) {
    assert.match(layers, new RegExp(`<input id="${id}" type="checkbox"`));
  }
});

test('the footer keeps navigation hints without elevation data attribution', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const footer = html.match(/<footer>[\s\S]*?<\/footer>/)?.[0];
  assert.ok(footer);
  assert.match(footer, /Orbit[\s\S]*Zoom[\s\S]*Pan/);
  assert.doesNotMatch(footer, /Terrain:|terrain-credit/);
  assert.doesNotMatch(main, /terrainCredit|terrain-credit/);
});

test('compact layers anchor at the bottom without pushing monitoring panels offscreen', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const compact = css.slice(css.indexOf('@media (max-width: 600px), (max-height: 520px)'));
  assert.match(compact, /\.right-dock \{ top: auto;[^}]*bottom: max\(8px, env\(safe-area-inset-bottom\)\)/);
  assert.doesNotMatch(compact, /\.right-dock \{[^}]*bottom: auto/);
  assert.match(main, /const controlsWidth = Math.max\(layersBounds.width, cameraBar.getBoundingClientRect\(\).width\)/);
  assert.match(main, /setProperty\('--right-controls-width', `\$\{Math.ceil\(controlsWidth\)\}px`\)/);
  assert.doesNotMatch(main, /rightDock.getBoundingClientRect\(\).bottom/);
  assert.match(main, /paneObserver.observe\(rightDock\)/);
});

test('compact camera views stack above the layers menu and desktop navigation hints are hidden', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const compact = css.slice(css.indexOf('@media (max-width: 600px), (max-height: 520px)'));
  assert.match(compact, /nav.camera-bar \{[^}]*position: fixed;[^}]*right: max\(6px, env\(safe-area-inset-right\)\);[^}]*bottom: calc\([^;]*var\(--layers-dock-height, 46px\)[^}]*flex-direction: column;[^}]*flex-wrap: nowrap;[^}]*overflow-y: auto;/);
  assert.match(compact, /main > footer \{ display: none; \}/);
  assert.match(main, /setProperty\('--layers-dock-height', `\$\{Math.ceil\(layersBounds.height\)\}px`\)/);
  assert.match(main, /paneObserver.observe\(cameraBar\)/);
});

test('mobile cameras start collapsed and keep their disclosure when camera buttons are rebuilt', async () => {
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.match(html, /<nav id="camera-bar"[^>]*data-collapsed="true">/);
  assert.match(html, /id="toggle-cameras"[^>]*aria-expanded="false" aria-controls="camera-views" aria-label="Cameras" title="Cameras">[\s\S]*?class="toggle-icon"[\s\S]*?class="toggle-label">Cameras<\/span>[\s\S]*?<\/button>/);
  const compact = css.slice(css.indexOf('@media (max-width: 600px), (max-height: 520px)'));
  assert.match(css, /#toggle-cameras \{ display: none; \}/);
  assert.match(css, /\.camera-views \{ display: contents; \}/);
  assert.match(compact, /#toggle-cameras \{ display: flex;/);
  assert.match(compact, /\.camera-bar\[data-collapsed="true"\] \.camera-views \{ display: none; \}/);
  assert.match(css, /\.camera-bar\[data-collapsed="true"\] #toggle-cameras \.toggle-label,[\s\S]*?\.layers details:not\(\[open\]\) summary \.toggle-label \{ display: none; \}/);
  assert.match(compact, /\.camera-bar\[data-collapsed="true"\] #toggle-cameras \{ width: 40px;/);
  assert.match(css, /\.layers details:not\(\[open\]\) summary \{ justify-content: center; width: 46px;/);
  assert.match(compact, /\.layers details:not\(\[open\]\) summary \{ width: 40px; height: 40px;/);
  assert.match(main, /cameraToggle.setAttribute\('aria-expanded', String\(!collapsed\)\)/);
  assert.match(main, /cameraViews.innerHTML = ''/);
  assert.doesNotMatch(main, /cameraBar.innerHTML = ''/);
});

test('compact layouts hide only the Edit entry point, not publication or settings actions', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const compact = css.slice(css.indexOf('@media (max-width: 600px), (max-height: 520px)'));
  assert.match(compact, /#toggle-edit-mode \{ display: none; \}/);
  assert.doesNotMatch(compact, /(?:\.project-actions|#open-settings|#toggle-panels)[^{}]*\{[^}]*display:\s*none/);
  assert.doesNotMatch(css.slice(0, css.indexOf('@media (max-width: 600px), (max-height: 520px)')), /#toggle-edit-mode \{ display: none;/);
});

test('both renderers and snapshots share GPU-safe rendering and portrait camera framing', async () => {
  for (const file of ['app/main.js', 'scene/viewer-core.js', 'projects/projects.js']) {
    const source = await readFile(new URL(`../../viewer/src/${file}`, import.meta.url), 'utf8');
    assert.match(source, /renderScene\(renderer, scene, camera\)/);
    assert.doesNotMatch(source, /renderer\.render\(scene, camera\)/);
    if (file !== 'projects/projects.js') assert.match(source, /getCameraSpan\(cam, (?:contentAspect|aspect)\)/);
  }
});

test('edit mode hides the monitoring panels without changing their visibility preferences or top-bar clock', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../../viewer/index.html', import.meta.url), 'utf8');
  assert.match(css, /body\.editing-draft \.monitoring-stack\s*\{\s*display:\s*none;\s*\}/);
  assert.doesNotMatch(css, /body\.editing-draft \.monitoring-stack\s*\{[^}]*max-height/);
  assert.match(main, /document\.body\.classList\.toggle\('editing-draft', active\)/);
  assert.match(html, /<section id="monitoring-panels"[^>]*><\/section>/);
  assert.match(main, /createTimePanel\(\{\s*container: document\.querySelector\('#time-and-sun'\)/);
});

test('wide edit mode overlays a wider menu on the full-screen scene and shifts only its camera projection', async () => {
  const css = await readFile(new URL('../../viewer/src/app/app-shell.css', import.meta.url), 'utf8');
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  assert.match(css, /@media \(min-width: 1100px\) \{\s*body\.editing-draft:not\(\.panels-hidden\) \{ --edit-sidebar-width: clamp\(22rem, 28vw, 28rem\); \}/);
  assert.match(css, /body\.editing-draft \.left-dock > \.editor-panel\s*\{[^}]*width: var\(--edit-sidebar-width\);[^}]*max-width: none/);
  assert.doesNotMatch(css, /body\.editing-draft main > #viewport/);
  assert.match(css, /main > #viewport \{ position: fixed; z-index: 0; inset: 0; \}/);
  assert.match(main, /new ResizeObserver\(resize\)\.observe\(viewport\)/);
  const resize = main.match(/function resize\(\) \{[\s\S]*?\n  \}/)?.[0];
  assert.match(resize, /const \{ clientWidth: width, clientHeight: height \} = viewport/);
  assert.match(resize, /getPropertyValue\('--edit-sidebar-width'\)/);
  assert.match(resize, /camera\.setViewOffset\(width, height, -inset \/ 2, 0, width, height\)/);
  assert.match(resize, /else camera\.clearViewOffset\(\)/);
  assert.match(resize, /camera\.updateProjectionMatrix\(\)/);
  assert.match(resize, /renderer\.setSize\(width, height\)/);
  assert.match(resize, /labelRenderer\.setSize\(width, height\)/);
  assert.doesNotMatch(resize, /camera\.(?:position|zoom)\s*=|controls\.target|\b(?:updateProject|updateLayout)\(/);
  const edit = main.match(/function setEditMode\(active\) \{[\s\S]*?\n  \}/)?.[0];
  assert.match(edit, /classList\.toggle\('editing-draft', active\)[\s\S]*resize\(\)/);
});

test('default view is saved only from Edit mode and honored by both viewer entry points', async () => {
  const main = await readFile(new URL('../../viewer/src/app/main.js', import.meta.url), 'utf8');
  const core = await readFile(new URL('../../viewer/src/scene/viewer-core.js', import.meta.url), 'utf8');
  const card = await readFile(new URL('../../viewer/src/ha/ha-card.js', import.meta.url), 'utf8');
  assert.match(main, /if \(editing\) \{[\s\S]*defaultBtn\.textContent = 'Set default view'/);
  assert.match(main, /defaultBtn\.addEventListener\('click', saveDefaultCamera\)/);
  assert.match(main, /setDefaultCameraInLayout\(history\.current, activeCameraId, currentCameraState\(\)\)/);
  assert.match(main, /getDefaultCamera\(next\)/);
  assert.match(core, /defaultView = null/);
  assert.match(core, /if \(!nameOrId\) return getDefaultCamera\(currentLayout\)/);
  assert.match(card, /defaultView: VIEW_PRESETS\[this\._config\.default_view\] \? this\._config\.default_view : null/);
  assert.doesNotMatch(card, /default_view: 'inside'/);
});

test('finishing editing persists the explicit decision before loading the published document', async () => {
  for (const action of ['publish', 'discard']) {
    const calls = [];
    const published = { document: { projectId: 'house' }, publishedRevision: 2 };
    const store = {
      async [action]() { calls.push(action); return published; },
      async load(...args) { calls.push(args); return { ...published, published: true }; },
    };
    assert.equal((await resolveEditSession(store, action)).published, true);
    assert.deepEqual(calls, [action, ['house', { published: true }]]);
    calls.length = 0;
    store[action] = async () => { throw new Error('Revision conflict'); };
    await assert.rejects(resolveEditSession(store, action), /Revision conflict/);
    assert.deepEqual(calls, []);
  }
  await assert.rejects(resolveEditSession({}, 'preview'), /publishing or discarding/);
  const blank = { document: { projectId: 'new' }, publishedRevision: 0 };
  assert.equal(await resolveEditSession({ discard: async () => blank }, 'discard'), blank);
});

test('optional HA proxy access uses a focused password dialog without authorizing editing', async t => {
  const doc = dialogDocument(t);
  const result = requestHaProxyToken();
  const dialog = doc.body.children[0];
  const form = dialog.children[0];
  const input = doc.activeElement;
  assert.equal(input.type, 'password');
  assert.equal(dialog.children[0].children[0].textContent, 'Home Assistant proxy access');
  assert.equal(input.autocomplete, 'off');
  input.value = 'fixture-ha-proxy-token';
  form.events.submit({ preventDefault() {} });
  assert.equal(await result, 'fixture-ha-proxy-token');
  assert.equal(input.value, '');
  assert.equal(doc.body.children.length, 0);
  const cancelled = requestHaProxyToken();
  doc.body.children[0].close('cancel');
  assert.equal(await cancelled, null);
});

test('project confirmations and positive-distance calibration work without native prompts', async t => {
  const doc = dialogDocument(t);
  const confirmation = confirmProjectAction('Discard unpublished edits?', 'Discard draft');
  doc.body.children[0].close('accept');
  assert.equal(await confirmation, true);
  const cancelled = confirmProjectAction('Discard unpublished edits?', 'Discard draft');
  doc.body.children[0].close('');
  assert.equal(await cancelled, false);
  const calibration = requestCalibrationDistance(3.125);
  const input = doc.activeElement;
  assert.equal(input.type, 'number');
  assert.equal(input.required, true);
  assert.equal(input.min, '0.01');
  assert.equal(input.value, '3.13');
  input.value = '5.5';
  doc.body.children[0].close('accept');
  assert.equal(await calibration, '5.5');
});
