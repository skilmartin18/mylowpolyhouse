import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { createProperty } from '../scene/model.js';
import { renderScene } from '../scene/scene-renderer.js';
import { getCameraSpan } from '../scene/camera-framing.js';
import { getSceneTextContrast } from '../scene/scene-contrast.js';
import { loadBushes, saveBushes } from '../models/bushes.js';
import { MODEL_CATEGORIES, getModelMeta, modelCatalog } from '../models/model-catalog.js';
import { migrateLegacySolarModels } from '../models/solar-models.js';
import {
  DEFAULT_COORDS,
  atmosphereAt,
  createWeatherEffects,
  formatTime,
  resolveSeason,
  seasonPresets,
} from '../scene/weather.js';
import {
  SURFACE_TEXTURES,
  addCameraToLayout,
  addModelToLayout,
  autoGenerateRoofFromWalls,
  cloneLayout,
  collectBoundEntityIds,
  createDefaultLayout,
  createHistory,
  createScratchLayout,
  getDefaultCamera,
  getLayoutCameras,
  loadEditorLayout,
  removeCameraFromLayout,
  removeElementFromLayout,
  saveEditorLayout,
  setDefaultCameraInLayout,
  updateCameraInLayout,
  validateLayout,
  wallLength,
} from '../editor/editor-state.js';
import { createEditor } from '../editor/editor.js';
import { createFlatLotConfig, parseElevationFile } from '../scene/terrain-custom.js';
import { parseLotPolygon } from '../editor/editor-forms.js';
import { importCustomGlbFile, loadSavedCustomAssets, loadHostedCustomAsset, migrateCustomAssets } from '../projects/custom-assets.js';
import { createUnderlayController } from '../editor/underlay.js';
import { captureCanvasPng, exportSceneToGlb, listProjects, exportPortableProject, importPortableProject } from '../projects/projects.js';
import { generateHaCardYaml, mapHaWeather } from '../ha/ha-bindings.js';
import {
  callHaService,
  fetchHaConfig,
  fetchHaStates,
  fetchHaWeather,
  fetchServerLocation,
  saveHaConfig,
  saveServerLocation,
} from '../lib/api-client.js';
import { createEntityPopup } from '../ha/entity-popup.js';
import { createEntityLabels } from '../ha/entity-labels.js';
import { createEntityPicker } from '../ha/entity-picker.js';
import { createUuid } from '../lib/uuid.js';
import { createWeatherWidget } from '../widgets/weather-widget.js';
import { createTimePanel } from '../widgets/time-panel.js';
import { createAppShell, createSettingsWindow, resolveEditSession, commandPolicy, requestHaProxyToken, confirmProjectAction, requestCalibrationDistance } from './app-shell.js';
import { getProjectPresentation, migrateProject } from '../../../shared/project-document.js';
import { createPresentationSettings } from './presentation-settings.js';
import { createProjectApi } from '../projects/project-api.js';
import { createProjectStore } from '../projects/project-store.js';
import { createDemoProject } from '../projects/demo.js';
import { createLoadingScreen } from './loading-screen.js';
import { createThemeSettings } from './theme.js';
import { getRenderQuality, readLowResolution, createRenderQualitySettings, applyShadowQuality } from '../scene/render-quality.js';
import { migrateHouseElevation } from '../../../shared/static-geometry.js';
import { createServerProvider, createBridgeProvider } from '../ha/provider.js';
import { createEntityStore } from '../ha/entity-store.js';
import { getTargetBindings, updateBinding, applyBindingEffects, restoreBindingEffects, pruneBindings, collectBindingEntityIds } from '../ha/binding-engine.js';
import { createBindingInspector } from '../ha/binding-inspector.js';
import { createEnergyDashboard } from '../widgets/energy-dashboard.js';
import { createWeatherSettings } from '../widgets/weather-settings.js';
import { isolateDialog, isolatePointers } from '../lib/widget-utils.js';
import './style.css';
import './app-shell.css';
import './theme.css';

const startupDiagnostics = window.mylowpolyhouseDiagnostics ?? {
  enabled: new URLSearchParams(location.search).get('debug') === '1', marks: [],
};
function startupMark(name, details = {}) {
  const mark = { name, time: performance.now(), ...details };
  startupDiagnostics.marks.push(mark);
  if (startupDiagnostics.enabled) {
    performance.mark(`mylowpolyhouse:${name}`);
    console.debug('[mylowpolyhouse startup]', mark);
  }
}
startupDiagnostics.mark = startupMark;
startupDiagnostics.snapshot = () => startupDiagnostics.marks.map(mark => ({ ...mark }));
window.mylowpolyhouseDiagnostics = startupDiagnostics;
startupMark('modules-loaded');

const viewport = document.querySelector('#viewport');
let themeStorage;
try { themeStorage = window.localStorage; } catch {}
const themeSettings = createThemeSettings({
  root: document.documentElement, control: document.querySelector('#ui-theme'), storage: themeStorage,
  themeColor: document.querySelector('meta[name="theme-color"]'),
});
window.addEventListener('pagehide', event => { if (!event.persisted) themeSettings.dispose(); });
const error = document.querySelector('#error');
const roofInput = document.querySelector('#roof');
const modelsInput = document.querySelector('#models');
const labelsInput = document.querySelector('#labels');
const entityLabelsInput = document.querySelector('#entity-labels');
const timeInput = document.querySelector('#time-of-day');
const timeAutoInput = document.querySelector('#time-auto');
const timeDisplay = document.querySelector('#time-display');
const sunTimesDisplay = document.querySelector('#sun-times');
const seasonInput = document.querySelector('#season');
const seasonDateInput = document.querySelector('#season-date');
const dateAutoInput = document.querySelector('#date-auto');
const houseLatInput = document.querySelector('#house-lat');
const houseLonInput = document.querySelector('#house-lon');
const weatherInput = document.querySelector('#weather');
const rightDock = document.querySelector('#right-dock');
const cameraBar = document.querySelector('#camera-bar');
const cameraViews = document.querySelector('#camera-views');
const cameraToggle = document.querySelector('#toggle-cameras');
const editorPanel = document.querySelector('#editor-panel');
const toolButtons = [...document.querySelectorAll('[data-tool]')];
const wallOptions = document.querySelector('#wall-options');
const wallTypeInput = document.querySelector('#wall-type');
const openingOptions = document.querySelector('#opening-options');
const openingWidthInput = document.querySelector('#opening-width');
const lightOptions = document.querySelector('#light-options');
const lightKindInput = document.querySelector('#light-kind');
const lightModeInput = document.querySelector('#light-mode');
const lightBrightnessInput = document.querySelector('#light-brightness');
const lightHaEntityInput = document.querySelector('#light-ha-entity');
const modelOptions = document.querySelector('#model-options');
const modelRotationInput = document.querySelector('#model-rotation');
const modelScaleLabel = document.querySelector('#model-scale-label');
const modelScaleInput = document.querySelector('#model-scale');
const modelHeightInput = document.querySelector('#model-height');
const modelHaEntityInput = document.querySelector('#model-ha-entity');
const haEntityList = document.querySelector('#ha-entity-list');
const haConnectButton = document.querySelector('#ha-connect-btn');
const haConnectDialog = document.querySelector('#ha-connect-dialog');
const haUrlInput = document.querySelector('#ha-url-input');
const haTokenInput = document.querySelector('#ha-token-input');
const haConnectStatus = document.querySelector('#ha-connect-status');
const haConnectClearButton = document.querySelector('#ha-connect-clear');
const haConnectCancelButton = document.querySelector('#ha-connect-cancel');
const haConnectSaveButton = document.querySelector('#ha-connect-save');
const addSurfaceMenu = document.querySelector('#add-surface-menu');
const surfaceTypeInput = document.querySelector('#surface-type');
for (const { id, label } of SURFACE_TEXTURES) surfaceTypeInput.add(new Option(label, id));
const addModelMenu = document.querySelector('#add-model-menu');
const modelKindInput = document.querySelector('#model-kind');
const importGlbButton = document.querySelector('#import-glb');
const importGlbFile = document.querySelector('#import-glb-file');
const toggle2dDraftButton = document.querySelector('#toggle-2d-draft');
const toggleGridButton = document.querySelector('#toggle-grid');
const selectionInspector = document.querySelector('#selection-inspector');
const inspectorTitle = document.querySelector('#inspector-title');
const inspectorDeleteButton = document.querySelector('#inspector-delete');
const inspectorFields = document.querySelector('#inspector-fields');
const slabFinishInput = document.querySelector('#slab-finish');
const finishSlabButton = document.querySelector('#finish-slab');
const autoRoofStyleInput = document.querySelector('#auto-roof-style');
const autoGenerateRoofButton = document.querySelector('#auto-generate-roof');
const openLotSetupButton = document.querySelector('#open-lot-setup');
const importElevationButton = document.querySelector('#import-elevation-btn');
const importElevationFile = document.querySelector('#import-elevation-file');
const resetTerrainButton = document.querySelector('#reset-flat-terrain');
const demoPreview = document.querySelector('#demo-preview');
const useExampleButton = document.querySelector('#use-example');
const locationStatus = document.querySelector('#location-status');
const locationExample = document.querySelector('#location-example');
const lotSetupDialog = document.querySelector('#lot-setup-dialog');
const lotWidthInput = document.querySelector('#lot-width');
const lotDepthInput = document.querySelector('#lot-depth');
const lotSlopeInput = document.querySelector('#lot-slope');
const lotSlopeAxisInput = document.querySelector('#lot-slope-axis');
const lotPolygonInput = document.querySelector('#lot-polygon');
const lotClearModelInput = document.querySelector('#lot-clear-model');
const lotCancelButton = document.querySelector('#lot-cancel');
const lotApplyButton = document.querySelector('#lot-apply');
const uploadUnderlayButton = document.querySelector('#upload-underlay');
const clearUnderlayButton = document.querySelector('#clear-underlay');
const underlayFileInput = document.querySelector('#underlay-file');
const underlayControls = document.querySelector('#underlay-controls');
const underlayVisibleInput = document.querySelector('#underlay-visible');
const underlayOpacityInput = document.querySelector('#underlay-opacity');
const underlayWidthInput = document.querySelector('#underlay-width');
const underlayXInput = document.querySelector('#underlay-x');
const underlayZInput = document.querySelector('#underlay-z');
const underlayRotInput = document.querySelector('#underlay-rot');
const calibrateUnderlayButton = document.querySelector('#calibrate-underlay');
const outlinerSearchInput = document.querySelector('#outliner-search');
const outlinerList = document.querySelector('#outliner-list');
const openProjectsButton = document.querySelector('#open-projects');
const projectsDialog = document.querySelector('#projects-dialog');
const projectNameInput = document.querySelector('#project-name-input');
const projectSaveButton = document.querySelector('#project-save-btn');
const projectsList = document.querySelector('#projects-list');
const projectsCloseButton = document.querySelector('#projects-close');
const exportGlbButton = document.querySelector('#export-glb');
const exportPngButton = document.querySelector('#export-png');
const exportHaButton = document.querySelector('#export-ha');
const haExportDialog = document.querySelector('#ha-export-dialog');
const haYamlOutput = document.querySelector('#ha-yaml-output');
const haDownloadJsonButton = document.querySelector('#ha-download-json');
const haCopyYamlButton = document.querySelector('#ha-copy-yaml');
const haExportCloseButton = document.querySelector('#ha-export-close');

function populateModelSelect() {
  const prev = modelKindInput.value;
  modelKindInput.innerHTML = '';
  for (const category of MODEL_CATEGORIES) {
    const items = modelCatalog.filter(m => m.category === category);
    if (!items.length) continue;
    const group = document.createElement('optgroup');
    group.label = category;
    for (const item of items) {
      group.append(new Option(item.label, item.id));
    }
    modelKindInput.append(group);
  }
  if (prev && [...modelKindInput.options].some(o => o.value === prev)) {
    modelKindInput.value = prev;
  }
}
populateModelSelect();
const finishSurfaceButton = document.querySelector('#finish-surface');
const cancelSurfaceButton = document.querySelector('#cancel-surface');
const editorStatus = document.querySelector('#editor-status');
const undoEditorButton = document.querySelector('#editor-undo');
const redoEditorButton = document.querySelector('#editor-redo');
const exportEditorButton = document.querySelector('#editor-export');
const importEditorButton = document.querySelector('#editor-import');
const importFileInput = document.querySelector('#editor-import-file');
const restoreDefaultButton = document.querySelector('#editor-restore-default');
const startScratchButton = document.querySelector('#editor-start-scratch');
const scratchDialog = document.querySelector('#scratch-confirm-dialog');
const scratchConfirmCheck = document.querySelector('#scratch-confirm-check');
const scratchCancelButton = document.querySelector('#scratch-cancel');
const scratchConfirmButton = document.querySelector('#scratch-confirm');
const settingsDialog = document.querySelector('#settings-dialog');
const settingsStatus = document.querySelector('#settings-status');
const settings = createSettingsWindow(settingsDialog);
for (const dialog of document.querySelectorAll('dialog:not(#settings-dialog)')) isolateDialog(dialog);
const settingsFeedback = new MutationObserver(() => {
  if (settingsDialog.open) settingsStatus.textContent = editorStatus.textContent;
});
settingsFeedback.observe(editorStatus, { childList: true, characterData: true, subtree: true });
window.addEventListener('pagehide', () => settingsFeedback.disconnect(), { once: true });

const presets = {
  inside: { camera: [-11, 34, 24], target: [0, 0, -.7], width: 25, height: 23, roof: false },
  exterior: { camera: [19, 21, 33], target: [0, .3, 5], width: 30, height: 27, roof: true },
  garden: { camera: [-24, 21, -32], target: [0, 1, -12], width: 29, height: 27, roof: true },
  site: { camera: [.001, 55, -2.95], target: [0, 0, -3], width: 26.5, height: 52, roof: true },
};

function showError(message) {
  error.textContent = message;
  error.hidden = false;
  loadingScreen.fail(message);
}

const loadingScreen = createLoadingScreen(document.querySelector('#loading-screen'), viewport);

async function start() {
  startupMark('start');
  const embedded = window.parent !== window && new URLSearchParams(location.search).get('embed') === '1';
  let appMode = 'published';
  let projectReady = false;
  let modeTransition = false;
  let haProxyToken = '';
  let haProxyTokenRequired = false;
  const canEdit = true;
  let allowControl = false;
  let providerConnected = false;
  let projectDocument;
  let projectStore;
  let projectApi;
  let provider;
  let stopProviderLifecycle;
  let bridgeSuspended = false;
  let shell;
  let bindingInspector;
  let weatherController;
  let weatherSettings;
  let presentationSettings;
  let energyDashboard;
  const requestedProjectId = new URLSearchParams(location.search).get('project');
  let projectId = requestedProjectId || 'default';
  let restoreGeneration = 0;
  const energyConfig = () => projectDocument.energy;
  const entityStore = createEntityStore();
  const connectionListeners = new Set();
  const notifyConnection = () => {
    const status = { connected: providerConnected, status: providerConnected ? 'connected' : 'disconnected' };
    for (const listener of connectionListeners) listener(status);
  };
  const providerFacade = {
    get capabilities() { return provider?.capabilities ?? {}; },
    getConnectionStatus: (...args) => provider.getConnectionStatus(...args),
    getEntities: (filter = {}) => {
      if (!providerConnected) throw new Error('Home Assistant is disconnected or not configured.');
      return Array.isArray(filter.ids) ? entityStore.getEntities(filter.ids) : provider.getEntities(filter);
    },
    subscribeConnectionStatus(listener) {
      connectionListeners.add(listener);
      notifyConnection();
      return () => connectionListeners.delete(listener);
    },
    subscribeEntities(ids, listener) {
      let disposed = false;
      let stop;
      entityStore.subscribeEntities(ids, states => {
        listener(states);
        notifyConnection();
      }).then(unsubscribe => {
        if (disposed) Promise.resolve(unsubscribe()).catch(reportFailure);
        else stop = unsubscribe;
      }).catch(reportFailure);
      return () => {
        disposed = true;
        if (stop) Promise.resolve(stop()).catch(reportFailure);
      };
    },
    getEntityMetadata: (...args) => provider.getEntityMetadata(...args),
    callService: (...args) => {
      if (!commandPolicy({ mode: appMode, allowControl, connected: providerConnected })) {
        return Promise.reject(new Error('Device controls require viewing a published model and enabling live controls in Settings.'));
      }
      return provider.callService(...args);
    },
    subscribeForecast: (...args) => provider.subscribeForecast(...args),
    getStatistics: (...args) => provider.getStatistics(...args),
    getEnergyPreferences: (...args) => provider.getEnergyPreferences(...args),
    openMoreInfo: (...args) => provider.openMoreInfo(...args),
  };
  let renderer;
  const renderQuality = getRenderQuality({
    width: window.innerWidth, pixelRatio: window.devicePixelRatio,
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    lowResolution: readLowResolution(themeStorage),
  });
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  } catch (cause) {
    console.error(cause);
    showError('The 3D viewer needs WebGL 2. Try a browser with hardware acceleration enabled.');
    return;
  }
  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    showError('The 3D graphics context was lost. Reload the page to restore the viewer.');
  });
  renderer.setPixelRatio(renderQuality.pixelRatio);
  renderer.shadowMap.enabled = renderQuality.shadows;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  viewport.append(renderer.domElement);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'label-overlay';
  viewport.append(labelRenderer.domElement);

  const scene = new T.Scene();
  const hemisphere = new T.HemisphereLight(0xfffaf0, 0x7d8470, 2.25);
  scene.add(hemisphere);
  const light = new T.DirectionalLight(0xffecd3, 2.15);
  light.position.set(-16, 29, 17);
  light.target.position.set(0, 0, -4);
  light.castShadow = true;
  Object.assign(light.shadow.camera, { left: -27, right: 27, top: 31, bottom: -31, near: .5, far: 85 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.mapSize.set(renderQuality.shadowMapSize, renderQuality.shadowMapSize);
  light.shadow.normalBias = .04;
  light.shadow.bias = -.00012;
  scene.add(light, light.target);
  const qualitySettings = createRenderQualitySettings({
    input: document.querySelector('#low-resolution'), storage: themeStorage,
    initial: !renderQuality.shadows,
    onChange(lowResolution) {
      const quality = getRenderQuality({ width: window.innerWidth, pixelRatio: window.devicePixelRatio, lowResolution });
      renderer.setPixelRatio(quality.pixelRatio);
      applyShadowQuality(light, quality);
      renderer.shadowMap.enabled = quality.shadows;
      renderer.shadowMap.needsUpdate = true;
      resize();
      render();
    },
  });
  const weatherEffects = createWeatherEffects(scene);

  let initialLayout;
  let loadedFromLocalStorage = false;
  let editorLoadFailed = false;
  let hasLegacyPlants = false;
  try {
    const loaded = loadEditorLayout(window.localStorage);
    initialLayout = loaded.fromStorage ? loaded.layout : createScratchLayout();
    loadedFromLocalStorage = loaded.fromStorage;
  } catch (cause) {
    console.warn('Could not load the saved 3D model layout', cause);
    initialLayout = createScratchLayout();
    editorLoadFailed = true;
  }
  // Migrate any legacy custom plants from house-model.bushes.v1 into layout.models
  try {
    const legacyBushes = loadBushes(window.localStorage);
    if (legacyBushes.length) {
      hasLegacyPlants = true;
      for (const entry of legacyBushes) {
        const res = addModelToLayout(initialLayout, {
          kind: entry.species ?? 'bush',
          x: entry.x,
          z: entry.z,
          scale: entry.scale ?? 1,
          seed: entry.seed ?? 1,
        });
        if (!res.error) initialLayout = res.layout;
      }
      loadedFromLocalStorage = true;
    }
  } catch (cause) {
    console.warn('Could not migrate legacy plants', cause);
  }
  const history = createHistory(initialLayout);
  const localRecoveryLayout = cloneLayout(initialLayout);
  // Browser recovery may be an unpublished draft; never render it as Preview.
  initialLayout = createScratchLayout();
  projectDocument = migrateProject(initialLayout);
  initialLayout = { ...projectDocument.layout, bindings: projectDocument.bindings };
  history.reset(initialLayout);

  function currentProject() {
    const layout = cloneLayout(history.current);
    const bindings = layout.bindings ?? projectDocument.bindings;
    delete layout.bindings;
    return pruneBindings({ ...projectDocument, layout, bindings });
  }

  function updateProject(document) {
    projectDocument = document;
    const next = { ...cloneLayout(document.layout), bindings: structuredClone(document.bindings) };
    history.push(next);
    applyLayout(next, 'all');
  }

  function reportFailure(cause) {
    console.error(cause);
    shell?.error(cause);
    editorStatus.textContent = cause.message || String(cause);
    const dialogs = [...document.querySelectorAll('dialog[open]')].filter(dialog => dialog !== settingsDialog);
    const dialog = dialogs.find(dialog => dialog.contains(document.activeElement)) ?? dialogs.at(-1);
    if (dialog) {
      let output = dialog.querySelector('[data-dialog-status]');
      if (!output) {
        output = document.createElement('output');
        output.dataset.dialogStatus = '';
        output.setAttribute('role', 'alert');
        dialog.append(output);
      }
      output.textContent = cause.message || String(cause);
    }
  }

  startupMark('property-build-start');
  const model = createProperty(initialLayout);
  startupMark('property-build-ready');
  scene.add(model.root);
  const roomLabels = new T.Group(), gardenLabels = new T.Group();
  scene.add(roomLabels, gardenLabels);
  function addLabel(group, { name, at: [x, z], height }, kind) {
    const tag = document.createElement('span');
    tag.className = `model-label ${kind}`;
    tag.textContent = name;
    const label = new CSS2DObject(tag);
    label.position.set(x, height ?? model.house.position.y + 1.35, z);
    group.add(label);
  }
  function syncGardenLabels() {
    while (gardenLabels.children.length) {
      gardenLabels.remove(gardenLabels.children[0]);
    }
    gardenLabels.visible = false;
  }
  syncGardenLabels();

  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = .09;
  controls.minZoom = .52;
  controls.maxZoom = 5;
  controls.maxPolarAngle = Math.PI / 2 - .025;
  controls.screenSpacePanning = true;
  controls.listenToKeyEvents(renderer.domElement);
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', '3D model. Drag to orbit, scroll to zoom, or use arrow keys to pan.');

  let activeCameraId = getDefaultCamera(initialLayout).id;
  const canvas = renderer.domElement;
  let frame = null, lastFrame = null;
  let lightEntityPicker = null, modelEntityPicker = null;

  function getCameras() {
    return getLayoutCameras(history.current);
  }

  function getActiveCamera() {
    const cams = getCameras();
    return cams.find(c => c.id === activeCameraId) ?? cams[0];
  }

  function startInlineCameraRename(cam, chip) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'camera-chip-input';
    input.value = cam.name;
    input.setAttribute('aria-label', 'Rename camera');
    chip.textContent = '';
    chip.append(input);
    input.focus();
    input.select();
    let done = false;
    const finish = save => {
      if (done) return;
      done = true;
      if (save) {
        const nextName = input.value.trim();
        if (nextName && nextName !== cam.name) {
          const res = updateCameraInLayout(history.current, cam.id, { name: nextName });
          if (!res.error) {
            history.push(res.layout);
            applyLayout(res.layout, 'cameras');
            return;
          }
        }
      }
      renderCameraBar();
    };
    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  }

  function selectCamera(camId) {
    const cam = getCameras().find(c => c.id === camId);
    if (!cam) return;
    activeCameraId = cam.id;
    roofInput.checked = Boolean(cam.layers?.roofs);
    modelsInput.checked = cam.layers?.models !== false;
    labelsInput.checked = cam.layers?.labels !== false;
    entityLabelsInput.checked = cam.layers?.entityLabels !== false;
    syncLayers();
    applyEntityStates();
    resetCamera();
    renderCameraBar();
  }

  function currentCameraState() {
    const active = getActiveCamera();
    return {
      position: [camera.position.x, camera.position.y, camera.position.z],
      target: [controls.target.x, controls.target.y, controls.target.z],
      width: active.width,
      height: active.height,
      zoom: camera.zoom,
      layers: {
        roofs: roofInput.checked,
        models: modelsInput.checked,
        labels: labelsInput.checked,
        entityLabels: entityLabelsInput.checked,
      },
    };
  }

  function saveCurrentAsCamera() {
    const res = addCameraToLayout(history.current, {
      name: `Camera ${getCameras().length + 1}`,
      ...currentCameraState(),
    });
    if (!res.error) {
      activeCameraId = res.camera.id;
      history.push(res.layout);
      applyLayout(res.layout, 'cameras');
      const chip = cameraBar.querySelector(`[data-camera-id="${res.camera.id}"]`);
      if (chip) startInlineCameraRename(res.camera, chip);
    }
  }

  function saveDefaultCamera() {
    const res = setDefaultCameraInLayout(history.current, activeCameraId, currentCameraState());
    if (res.error) {
      reportFailure(new Error(res.error));
      return;
    }
    history.push(res.layout);
    applyLayout(res.layout, 'cameras');
    editorStatus.textContent = `${res.camera.name} is the default view. Publish to use this angle when the project opens.`;
  }

  function renderCameraBar() {
    if (!cameraBar) return;
    const cams = getCameras();
    const editing = Boolean(editor?.enabled);
    if (!cams.some(c => c.id === activeCameraId)) activeCameraId = cams[0].id;
    cameraViews.innerHTML = '';
    for (const cam of cams) {
      const chip = document.createElement('span');
      chip.className = `camera-chip${cam.id === activeCameraId ? ' active' : ''}`;
      chip.dataset.cameraId = cam.id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'camera-chip-btn';
      btn.textContent = cam.name;
      btn.setAttribute('aria-pressed', String(cam.id === activeCameraId));
      btn.title = editing ? 'Click to switch camera · Double-click to rename' : `Switch to ${cam.name}`;
      btn.addEventListener('click', () => selectCamera(cam.id));
      if (editing) {
        btn.addEventListener('dblclick', e => {
          e.stopPropagation();
          startInlineCameraRename(cam, chip);
        });
      }
      chip.append(btn);

      if (editing) {
        if (cam.id === getDefaultCamera(history.current).id) {
          const badge = document.createElement('span');
          badge.className = 'camera-default-badge';
          badge.textContent = 'Default';
          badge.title = 'Startup camera';
          chip.append(badge);
        }
        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'camera-chip-action';
        renameBtn.textContent = '✎';
        renameBtn.title = `Rename ${cam.name}`;
        renameBtn.setAttribute('aria-label', `Rename camera ${cam.name}`);
        renameBtn.addEventListener('click', e => {
          e.stopPropagation();
          startInlineCameraRename(cam, chip);
        });
        chip.append(renameBtn);

        if (cams.length > 1) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'camera-chip-action';
          delBtn.textContent = '×';
          delBtn.title = `Delete ${cam.name}`;
          delBtn.setAttribute('aria-label', `Delete camera ${cam.name}`);
          delBtn.addEventListener('click', e => {
            e.stopPropagation();
            const res = removeCameraFromLayout(history.current, cam.id);
            if (!res.error) {
              if (activeCameraId === cam.id) activeCameraId = res.layout.cameras[0].id;
              history.push(res.layout);
              applyLayout(res.layout, 'cameras');
            }
          });
          chip.append(delBtn);
        }
      }
      cameraViews.append(chip);
    }

    if (editing) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.id = 'save-camera-btn';
      addBtn.className = 'camera-add-btn';
      addBtn.textContent = '+ Save camera';
      addBtn.title = 'Save current viewing angle, zoom, and layers as a camera';
      addBtn.addEventListener('click', saveCurrentAsCamera);
      cameraViews.append(addBtn);

      const defaultBtn = document.createElement('button');
      defaultBtn.type = 'button';
      defaultBtn.id = 'set-default-camera-btn';
      defaultBtn.className = 'camera-add-btn';
      defaultBtn.textContent = 'Set default view';
      defaultBtn.title = `Save the current angle, zoom and layers to ${getActiveCamera().name} and use it when the project opens`;
      defaultBtn.addEventListener('click', saveDefaultCamera);
      cameraViews.append(defaultBtn);
    }
  }

  function syncInspector() {
    const sel = editor.selection;
    const layout = history.current;
    inspectorFields.innerHTML = '';
    if (!editor.enabled || !sel || sel.type === 'light' || sel.type === 'model') {
      selectionInspector.hidden = true;
      return;
    }

    const addField = (labelText, control) => {
      const lbl = document.createElement('label');
      lbl.textContent = labelText;
      inspectorFields.append(lbl, control);
    };
    const makeNum = (value, step, min, max, onChange) => {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.step = String(step);
      if (min != null) inp.min = String(min);
      if (max != null) inp.max = String(max);
      inp.value = String(Number(value).toFixed(2));
      inp.addEventListener('change', () => onChange(Number(inp.value)));
      return inp;
    };
    const makeSelect = (options, value, onChange) => {
      const s = document.createElement('select');
      for (const [val, text] of options) s.add(new Option(text, val));
      s.value = value;
      s.addEventListener('change', () => onChange(s.value));
      return s;
    };

    if (sel.type === 'wall') {
      const wall = layout.walls.find(w => w.id === sel.id);
      if (!wall) { selectionInspector.hidden = true; return; }
      inspectorTitle.textContent = 'Wall';
      addField('Length (m)', makeNum(wallLength(wall), 0.1, 0.2, 100, v => editor.updateSelectedWall({ length: v })));
      addField('Height (m)', makeNum(wall.height ?? model.wallHeight, 0.05, 0.5, 8, v => editor.updateSelectedWall({ height: v })));
      addField('Finish', makeSelect([['interior', 'Interior partition'], ['exterior', 'Exterior brick']], wall.exterior ? 'exterior' : 'interior', v => editor.updateSelectedWall({ exterior: v === 'exterior' })));
      const group = document.createElement('input');
      group.value = wall.groupId ?? '';
      group.addEventListener('change', () => editor.updateSelectedWall({ groupId: group.value.trim() }));
      addField('Building group', group);
      selectionInspector.hidden = false;
    } else if (sel.type === 'opening') {
      const wall = layout.walls.find(w => w.id === sel.wallId);
      const op = wall?.openings.find(o => o.id === sel.id);
      if (!wall || !op) { selectionInspector.hidden = true; return; }
      inspectorTitle.textContent = op.kind === 'window' ? 'Window' : 'Doorway';
      const wLen = wallLength(wall);
      addField('Type', makeSelect([['door', 'Doorway'], ['slider', 'Slider'], ['window', 'Window']], op.kind, v => editor.updateSelectedOpening({ kind: v })));
      addField('Width (m)', makeNum((op.end - op.start) * wLen, 0.05, 0.35, Math.max(0.5, wLen - 0.1), v => editor.updateSelectedOpening({ width: v })));
      addField('Sill (m)', makeNum(op.sill, 0.05, 0, 2.2, v => editor.updateSelectedOpening({ sill: v })));
      addField('Head (m)', makeNum(op.head, 0.05, 0.5, wall.height ?? model.wallHeight, v => editor.updateSelectedOpening({ head: v })));
      selectionInspector.hidden = false;
    } else if (sel.type === 'outbuilding') {
      const ob = (layout.outbuildings ?? []).find(o => o.id === sel.id);
      if (!ob) { selectionInspector.hidden = true; return; }
      inspectorTitle.textContent = ob.name;
      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.value = ob.name;
      nameInp.addEventListener('change', () => editor.updateSelectedOutbuilding({ name: nameInp.value }));
      addField('Name', nameInp);
      const [x0, z0, x1, z1] = ob.boundsWorld;
      addField('Width (m)', makeNum(x1 - x0, 0.1, 1, 40, v => editor.updateSelectedOutbuilding({ width: v })));
      addField('Depth (m)', makeNum(z1 - z0, 0.1, 1, 40, v => editor.updateSelectedOutbuilding({ depth: v })));
      addField('Height (m)', makeNum(ob.height, 0.05, 1.2, 6, v => editor.updateSelectedOutbuilding({ height: v })));
      addField('Door side', makeSelect([['street', 'Street'], ['rear', 'Rear'], ['left', 'Left'], ['right', 'Right']], ob.front, v => editor.updateSelectedOutbuilding({ front: v })));
      selectionInspector.hidden = false;
    } else if (sel.type === 'surface') {
      const surf = layout.surfaces.find(s => s.id === sel.id);
      if (!surf) { selectionInspector.hidden = true; return; }
      inspectorTitle.textContent = surf.name || 'Surface';
      addField('Texture', makeSelect(SURFACE_TEXTURES.map(t => [t.id, t.label]), surf.kind, v => editor.updateSelectedSurface(v)));
      selectionInspector.hidden = false;
    } else if (sel.type === 'slab') {
      const slab = (layout.slabs ?? []).find(s => s.id === sel.id);
      if (!slab) { selectionInspector.hidden = true; return; }
      inspectorTitle.textContent = slab.name;
      addField('Elevation', makeNum(slab.elevation, 0.05, -5, 10, v => editor.updateSelectedSlab({ elevation: v })));
      addField('Thickness', makeNum(slab.thickness, 0.02, 0.04, 2, v => editor.updateSelectedSlab({ thickness: v })));
      addField('Finish', makeSelect([['wood', 'Timber deck'], ['floor', 'Interior floor'], ['paving', 'Concrete'], ['paver', 'Stone pavers'], ['driveway', 'Driveway']], slab.finish, v => editor.updateSelectedSlab({ finish: v })));
      selectionInspector.hidden = false;
    } else if (sel.type === 'roof') {
      const roof = (layout.roofs ?? []).find(r => r.id === sel.id);
      if (!roof) { selectionInspector.hidden = true; return; }
      inspectorTitle.textContent = roof.name;
      addField('Style', makeSelect([['hip', 'Hip'], ['gable', 'Gable'], ['flat', 'Flat']], roof.style, v => editor.updateSelectedRoof({ style: v })));
      addField('Rise (m)', makeNum(roof.rise, 0.1, 0, 5, v => editor.updateSelectedRoof({ rise: v })));
      addField('Base (m)', makeNum(roof.baseY, 0.05, -20, 100, v => editor.updateSelectedRoof({ baseY: v })));
      addField('Ridge axis', makeSelect([['x', 'X'], ['z', 'Z']], roof.ridgeAxis ?? 'z', v => editor.updateSelectedRoof({ ridgeAxis: v })));
      for (const [index, label] of ['Minimum X (m)', 'Minimum Z (m)', 'Maximum X (m)', 'Maximum Z (m)'].entries()) {
        addField(label, makeNum(roof.boundsWorld[index], 0.1, -500, 500, value => {
          const boundsWorld = [...roof.boundsWorld];
          boundsWorld[index] = value;
          editor.updateSelectedRoof({ boundsWorld });
        }));
      }
      addField('Material', makeSelect([['houseTile', 'Roof tiles'], ['roof', 'Dark roof'], ['metal', 'Corrugated metal']], roof.material, v => editor.updateSelectedRoof({ material: v })));
      selectionInspector.hidden = false;
    } else {
      selectionInspector.hidden = true;
    }
  }

  function syncOutliner() {
    if (!outlinerList) return;
    const query = outlinerSearchInput.value.trim().toLowerCase();
    const layout = history.current;
    const entries = [
      ...(layout.rooms ?? []).map(r => ({ type: 'room', id: r.id, label: `Room: ${r.name}` })),
      ...(layout.outbuildings ?? []).map(o => ({ type: 'outbuilding', id: o.id, label: `Shed: ${o.name}` })),
      ...(layout.roofs ?? []).map(r => ({ type: 'roof', id: r.id, label: `Roof: ${r.name}` })),
      ...(layout.slabs ?? []).map(s => ({ type: 'slab', id: s.id, label: `Slab: ${s.name}` })),
      ...(layout.walls ?? []).map((w, i) => ({ type: 'wall', id: w.id, label: `Wall #${i + 1} (${wallLength(w).toFixed(1)} m)` })),
      ...(layout.surfaces ?? []).map((s, i) => ({ type: 'surface', id: s.id, label: `Surface: ${s.name || s.kind || `#${i + 1}`}` })),
      ...(layout.lights ?? []).map(l => ({ type: 'light', id: l.id, label: `Light: ${l.name}` })),
      ...(layout.models ?? []).filter(m => !m.referencePlant).map(m => ({ type: 'model', id: m.id, label: `Model: ${m.name}` })),
    ].filter(item => !query || item.label.toLowerCase().includes(query));

    outlinerList.innerHTML = '';
    for (const item of entries.slice(0, 80)) {
      const li = document.createElement('li');
      li.className = 'outliner-item';
      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'outliner-select';
      selectBtn.textContent = item.label;
      selectBtn.addEventListener('click', () => {
        setEditorTool('select');
        editor.setSelection({ type: item.type, id: item.id }, `Selected ${item.label}.`);
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'danger-btn';
      delBtn.textContent = '×';
      delBtn.title = `Delete ${item.label}`;
      delBtn.addEventListener('click', () => {
        const res = removeElementFromLayout(history.current, { type: item.type, id: item.id });
        if (!res.error) {
          history.push(res.layout);
          applyLayout(res.layout, 'all');
          editorStatus.textContent = `Deleted ${item.label}.`;
        }
      });
      li.append(selectBtn, delBtn);
      outlinerList.append(li);
    }
  }

  function syncEditorButtons() {
    undoEditorButton.disabled = !history.canUndo;
    redoEditorButton.disabled = !history.canRedo;
    for (const button of toolButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.tool === editor.tool));
    }
    wallOptions.hidden = editor.tool !== 'add-wall';
    openingOptions.hidden = editor.tool !== 'add-doorway' && editor.tool !== 'add-window';
    const selectedLight = editor.selection?.type === 'light'
      ? (history.current.lights ?? []).find(l => l.id === editor.selection.id)
      : null;
    lightOptions.hidden = editor.tool !== 'add-light' && !selectedLight;
    if (selectedLight) {
      lightKindInput.value = selectedLight.kind;
      lightModeInput.value = selectedLight.mode;
      lightBrightnessInput.value = String(selectedLight.brightness ?? 1);
      lightHaEntityInput.value = selectedLight.haEntityId ?? '';
      lightHaEntityInput.disabled = false;
      lightModeInput.disabled = false;
      lightBrightnessInput.disabled = selectedLight.mode !== 'on';
      lightEntityPicker?.refresh();
    } else if (editor.tool === 'add-light') {
      lightModeInput.value = 'on';
      lightModeInput.disabled = true;
      lightBrightnessInput.disabled = true;
      lightHaEntityInput.value = '';
      lightHaEntityInput.disabled = true;
      lightEntityPicker?.refresh();
    }
    const selectedModel = editor.selection?.type === 'model'
      ? (history.current.models ?? []).find(m => m.id === editor.selection.id)
      : null;
    modelOptions.hidden = !selectedModel;
    if (selectedModel) {
      const deg = Math.round((((selectedModel.rotation ?? 0) * 180 / Math.PI) % 360 + 360) % 360);
      modelRotationInput.value = String(deg);
      const scalable = getModelMeta(selectedModel.kind).scalable;
      modelScaleLabel.hidden = !scalable;
      modelScaleInput.hidden = !scalable;
      if (scalable) modelScaleInput.value = String(selectedModel.scale ?? 1);
      modelHeightInput.value = (selectedModel.surfaceOffset ?? 0).toFixed(2);
      modelHaEntityInput.value = selectedModel.haEntityId ?? '';
      modelEntityPicker?.refresh();
    }
    viewport.classList.toggle('edit-drawing', editor.enabled && editor.tool !== 'select');
    syncInspector();
  }

  function scheduleServerSave(layout) {
    if (appMode !== 'edit') return;
    try { projectStore?.update(currentProject()); }
    catch (cause) { reportFailure(cause); }
  }

  function applyLayout(layout, changed = 'all', { syncServer = true } = {}) {
    layout = migrateHouseElevation(layout);
    restoreBindingEffects(model);
    if (changed === 'all' || changed === 'terrain') {
      model.rebuildTerrain(layout.terrainConfig ?? null);
    }
    model.setScratchMode(layout.scratch);
    if (changed === 'all') model.setHouseElevation(layout.houseElevation);
    if (changed === 'all') model.rebuildStaticGeometry(layout.staticGeometry);
    if (changed === 'all' || changed === 'surfaces' || changed === 'terrain') model.rebuildSurfaces(layout.surfaces);
    if (changed === 'all' || changed === 'outbuildings' || changed === 'terrain') {
      model.rebuildOutbuildings(layout.outbuildings ?? []);
      syncGardenLabels();
    }
    if (changed === 'all' || changed === 'walls' || changed === 'outbuildings' || changed === 'terrain') {
      model.rebuildWalls(layout.walls);
    }
    if (changed === 'all' || changed === 'lights' || changed === 'outbuildings' || changed === 'terrain') {
      model.rebuildLights(layout.lights ?? []);
    }
    if (changed === 'all' || changed === 'models' || changed === 'terrain') {
      model.rebuildModels(layout.models ?? []);
    }
    if (changed === 'all' || changed === 'slabs') model.rebuildSlabs(layout.slabs ?? []);
    if (changed === 'all' || changed === 'roofs') model.rebuildCustomRoofs(layout.roofs ?? []);
    if (changed === 'all' || changed === 'rooms') editor.syncRoomLabels();
    if (changed === 'all' || changed === 'cameras') renderCameraBar();
    if (syncServer && appMode === 'edit') {
      try {
        saveEditorLayout(window.localStorage, layout);
      } catch (cause) {
        console.warn('Could not save the 3D model layout', cause);
        editorStatus.textContent = 'Edits are visible but could not be saved in this browser.';
      }
    }
    if (syncServer) scheduleServerSave(layout);
    syncEditorButtons();
    syncOutliner();
    syncLayers();
    if (changed === 'all' || changed === 'underlay') restoreUnderlay(layout.underlay ?? null).catch(reportFailure);
    applyEntityStates();
  }

  async function uploadAsset(file) {
    if (!projectApi) throw new Error('Project storage is not ready to upload assets.');
    const result = await projectApi.uploadAsset(file, { contentType: file.type || 'model/gltf-binary', name: file.name });
    const asset = result.asset ?? result;
    projectDocument.assets = [...projectDocument.assets.filter(entry => entry.id !== asset.id), asset];
    return asset;
  }
  const underlay = createUnderlayController(scene, model.floorElevation + 0.01, {
    uploadAsset,
    resolveAsset: id => `/api/assets/${encodeURIComponent(id)}`,
  });
  let underlayKey = '';

  function persistUnderlay() {
    const next = { ...cloneLayout(history.current), underlay: underlay.getState() };
    history.push(next);
    applyLayout(next, 'underlay');
  }

  const editor = createEditor({
    scene,
    camera,
    canvas,
    controls,
    model,
    roomLabels,
    history,
    onLayoutChange: applyLayout,
    onSelectionChange: () => {
      syncEditorButtons();
      bindingInspector?.refresh();
    },
    onCalibratePoints: async (p1, p2) => {
      const measured = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const input = await requestCalibrationDistance(measured);
      if (input !== null) {
        const res = underlay.calibrateTwoPoints(p1, p2, Number(input));
        if (!res.error) {
          underlayWidthInput.value = res.width.toFixed(2);
          persistUnderlay();
          editorStatus.textContent = `Calibrated underlay width to ${res.width.toFixed(1)} m.`;
          render();
        } else {
          editorStatus.textContent = res.error;
        }
      }
      setEditorTool('select');
    },
    onStatusChange: message => {
      editorStatus.textContent = message;
      syncEditorButtons();
    },
    onRender: render,
  });
  editor.syncRoomLabels();
  syncOutliner();
  if (editorLoadFailed) {
    editorStatus.textContent = 'Browser recovery could not be loaded. Existing browser data has not been changed.';
  }

  function setEditorTool(nextTool) {
    if (nextTool === 'add-surface' || nextTool === 'add-outbuilding' || nextTool === 'add-model') {
      if (nextTool === 'add-surface') addSurfaceMenu.open = true;
      if (nextTool === 'add-model') {
        modelsInput.checked = true;
        if (getModelMeta(modelKindInput.value).roofMounted) roofInput.checked = true;
        addModelMenu.open = true;
      }
      syncLayers();
    } else if (nextTool === 'add-wall' || nextTool === 'add-doorway' || nextTool === 'add-window' || nextTool === 'add-room-label' || nextTool === 'add-light') {
      if (roofInput.checked) {
        roofInput.checked = false;
        syncLayers();
      }
      if (nextTool === 'add-room-label' && !labelsInput.checked) {
        labelsInput.checked = true;
        syncLayers();
      }
    }
    editor.setTool(nextTool);
    syncEditorButtons();
  }

  function setEditMode(active) {
    if (active) {
      entityPopup.hide();
      allowControl = false;
      roofInput.checked = false;
    }
    editorPanel.hidden = !active;
    editor.setEnabled(active && !modeTransition);
    document.body.classList.toggle('editing-draft', active);
    renderCameraBar();
    syncEditorButtons();
    syncLayers();
    weatherSettings?.refresh();
    energyDashboard?.refreshConfiguration();
    syncPaneLayout();
    resize();
    if (active) pollHaEntities(true);
  }

  for (const button of toolButtons) {
    button.addEventListener('click', () => setEditorTool(button.dataset.tool));
  }
  wallTypeInput.addEventListener('change', () => {
    editor.setWallExterior(wallTypeInput.value === 'exterior');
  });
  openingWidthInput.addEventListener('input', () => {
    editor.setOpeningWidth(openingWidthInput.value);
  });
  lightKindInput.addEventListener('change', () => {
    editor.setNewLightKind(lightKindInput.value);
    if (editor.selection?.type === 'light') {
      editor.updateSelectedLight({ kind: lightKindInput.value });
    }
  });
  lightModeInput.addEventListener('change', () => {
    if (editor.selection?.type === 'light') {
      editor.updateSelectedLight({ mode: lightModeInput.value });
    }
  });
  lightBrightnessInput.addEventListener('input', () => {
    if (editor.selection?.type === 'light') {
      editor.updateSelectedLight({ brightness: Number(lightBrightnessInput.value), mode: 'on' });
    }
  });
  lightHaEntityInput.addEventListener('change', () => {
    if (editor.selection?.type === 'light') {
      editor.updateSelectedLight({ haEntityId: lightHaEntityInput.value });
      pollHaEntities();
    }
  });
  modelKindInput.addEventListener('change', () => {
    editor.setNewModelKind(modelKindInput.value);
    if (editor.enabled) setEditorTool('add-model');
  });
  modelRotationInput.addEventListener('input', () => {
    if (editor.selection?.type === 'model') {
      editor.updateSelectedModel({ rotation: Number(modelRotationInput.value) * Math.PI / 180 });
    }
  });
  modelScaleInput.addEventListener('input', () => {
    if (editor.selection?.type === 'model') {
      editor.updateSelectedModel({ scale: Number(modelScaleInput.value) });
    }
  });
  modelHeightInput.addEventListener('change', () => {
    if (editor.selection?.type === 'model') {
      if (!Number.isFinite(modelHeightInput.valueAsNumber)) {
        modelHeightInput.reportValidity();
        return;
      }
      editor.updateSelectedModel({ surfaceOffset: modelHeightInput.valueAsNumber });
    }
  });
  modelHaEntityInput.addEventListener('change', () => {
    if (editor.selection?.type === 'model') {
      editor.updateSelectedModel({ haEntityId: modelHaEntityInput.value });
      pollHaEntities();
    }
  });

  // ---- Home Assistant Live Entity States, Glow & View-Mode Entity Popup ----
  let liveEntityStates = {};
  let haEntityCatalog = [];
  const entityPopup = createEntityPopup(viewport, {
    provider: providerFacade, getProject: currentProject,
    canControl: () => commandPolicy({ mode: appMode, allowControl, connected: providerConnected }),
    onCallService: async (domain, service, serviceData) => {
      if (!commandPolicy({ mode: appMode, allowControl, connected: providerConnected })) {
        throw new Error('Live controls are disabled. Publish or Discard changes, then enable live controls in Settings.');
      }
      await provider.callService({ domain, service, serviceData });
      await pollHaEntities(true);
    },
  });

  const entityLabels = createEntityLabels({
    container: labelRenderer.domElement, model, camera, getProject: currentProject,
    getStates: () => liveEntityStates, isConnected: () => providerConnected,
    canMove: () => editor.enabled && !modeTransition,
    onMove: (bindingId, labelOffset) => updateProject(updateBinding(currentProject(), bindingId, { labelOffset })),
    onInspect: data => entityPopup.show({ ...data, entityStates: liveEntityStates }),
    onRender: render, onError: reportFailure,
  });

  lightEntityPicker = createEntityPicker(lightHaEntityInput, {
    getEntities: () => haEntityCatalog,
    onSelect: entityId => {
      if (editor.selection?.type === 'light') {
        editor.updateSelectedLight({ haEntityId: entityId });
        pollHaEntities();
      }
    },
  });
  modelEntityPicker = createEntityPicker(modelHaEntityInput, {
    getEntities: () => haEntityCatalog,
    onSelect: entityId => {
      if (editor.selection?.type === 'model') {
        editor.updateSelectedModel({ haEntityId: entityId });
        pollHaEntities();
      }
    },
  });

  function populateHaEntityDatalist(states) {
    const ids = Object.keys(states).sort();
    haEntityCatalog = ids.map(id => ({
      id,
      name: states[id]?.attributes?.friendly_name || id,
      state: String(states[id]?.state ?? ''),
    }));
    lightEntityPicker.refresh();
    modelEntityPicker.refresh();
    if (!haEntityList) return;
    haEntityList.innerHTML = '';
    for (const item of haEntityCatalog) {
      const opt = document.createElement('option');
      opt.value = item.id;
      if (item.name !== item.id) opt.label = item.name;
      haEntityList.append(opt);
    }
  }

  let haAllEntitiesLoaded = false;
  async function pollHaEntities(forceAll = false) {
    if (!provider) return;
    const wasConnected = providerConnected;
    try {
      const all = forceAll || !haAllEntitiesLoaded;
      const ids = [...new Set([...collectBoundEntityIds(history.current),
        ...collectBindingEntityIds(currentProject()), ...entityStore.getSubscribedEntityIds()])];
      const states = await provider.getEntities(all ? {} : { ids });
      providerConnected = true;
      if (all) {
        haAllEntitiesLoaded = true;
        populateHaEntityDatalist(states);
      }
      liveEntityStates = Object.fromEntries(Object.entries(states).map(([id, entity]) =>
        [id, entity == null ? liveEntityStates[id] ?? null : entity]));
      entityStore.replace(liveEntityStates);
      applyEntityStates();
      shell?.connection('Home Assistant connected');
      if (!wasConnected) {
        await pollHaWeather();
        await energyDashboard?.update({ config: energyConfig(), projectId });
      }
    } catch (cause) {
      providerConnected = false;
      entityStore.replace(null);
      applyEntityStates();
      shell?.connection(`Home Assistant unavailable: ${cause.message}`);
    }
    notifyConnection();
  }

  function applyEntityStates() {
    model.setEntityStates(liveEntityStates);
    applyBindingEffects({
      model, layout: history.current, bindings: currentProject().bindings,
      states: liveEntityStates, connected: providerConnected,
    });
    entityPopup.updateStates(liveEntityStates);
    bindingInspector?.refresh();
    entityLabels.sync();
    if (providerConnected) shell?.connection(embedded ? 'Home Assistant bridge connected' : 'Home Assistant connected');
    renderer.shadowMap.needsUpdate = true;
    render();
  }

  haConnectButton.addEventListener('click', async () => {
    if (embedded) {
      reportFailure(new Error('Embedded device access uses the current Home Assistant user through the bridge. Configure the standalone server outside this frame.'));
      return;
    }
    haTokenInput.value = '';
    haConnectStatus.textContent = 'Loading Home Assistant configuration...';
    haConnectDialog.showModal();
    try {
      const cfg = await fetchHaConfig();
      haUrlInput.value = cfg.url || '';
      haConnectClearButton.disabled = !cfg.configured;
      haConnectStatus.textContent = cfg.configured
        ? `Connection saved for ${cfg.url}. ${providerConnected ? 'Connected.' : 'Live connection unavailable.'}`
        : 'Not connected to a Home Assistant server.';
    } catch (cause) { haConnectStatus.textContent = cause.message; }
  });
  haConnectCancelButton.addEventListener('click', () => haConnectDialog.close());
  haConnectDialog.addEventListener('close', () => { haTokenInput.value = ''; });
  async function configureHaConnection(config) {
    haConnectSaveButton.disabled = haConnectClearButton.disabled = haConnectCancelButton.disabled = true;
    try {
      const result = await saveHaConfig(config, { editorToken: haProxyToken });
      if (!result.ok) throw new Error(result.error?.message ?? result.error ?? 'Could not save Home Assistant connection.');
      haAllEntitiesLoaded = false;
      await selectProvider();
      entityPopup.hide();
      if (result.configured && !providerConnected) {
        haConnectStatus.textContent = 'Connection saved, but Home Assistant could not be reached. Check the URL, access token and network connection.';
        return;
      }
      haConnectDialog.close();
    } catch (cause) {
      haConnectStatus.textContent = cause.message;
    } finally {
      haConnectSaveButton.disabled = haConnectClearButton.disabled = haConnectCancelButton.disabled = false;
    }
  }
  haConnectClearButton.addEventListener('click', async () => {
    if (!await confirmProjectAction('Disconnect Home Assistant for this server? Entity associations are kept, but live data will stop for everyone using this connection.', 'Disconnect Home Assistant')) return;
    haConnectStatus.textContent = 'Disconnecting...';
    await configureHaConnection({ url: '', token: '' });
  });
  haConnectSaveButton.addEventListener('click', async () => {
    if (!haUrlInput.reportValidity() || !haTokenInput.reportValidity()) return;
    const url = haUrlInput.value.trim();
    const token = haTokenInput.value.trim();
    if (!/^https?:\/\//i.test(url) || !token) {
      haConnectStatus.textContent = 'Enter an HTTP(S) Home Assistant URL and a long-lived access token.';
      return;
    }
    haConnectStatus.textContent = 'Saving and testing connection…';
    await configureHaConnection({ url, token });
  });

  // View Mode (when NOT in Edit Mode): clicking a bound model or light opens its Entity Details popup
  const inspectRay = new T.Raycaster();
  const inspectPointer = new T.Vector2();
  let inspectDown = null;
  canvas.addEventListener('pointerdown', event => {
    if (editor.enabled || event.button !== 0) return;
    inspectDown = [event.clientX, event.clientY];
  });
  canvas.addEventListener('pointerup', event => {
    if (editor.enabled || !inspectDown) return;
    const dist = Math.hypot(event.clientX - inspectDown[0], event.clientY - inspectDown[1]);
    inspectDown = null;
    if (dist > 6) return;
    const rect = canvas.getBoundingClientRect();
    inspectPointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    );
    inspectRay.setFromCamera(inspectPointer, camera);

    const hits = inspectRay.intersectObject(model.root, true);
    for (const hit of hits) {
      let object = hit.object;
      let visible = true;
      for (let parent = object; parent; parent = parent.parent) visible &&= parent.visible;
      if (!visible) continue;
      while (object) {
        for (const kind of ['opening', 'model', 'light', 'wall', 'surface', 'slab', 'roof', 'outbuilding', 'room']) {
          const objectId = object.userData?.[`${kind}Id`];
          const target = { kind, objectId };
          if (objectId && getTargetBindings(currentProject(), target).length) {
            entityPopup.show({
              target, entityStates: liveEntityStates,
              clientX: event.clientX, clientY: event.clientY,
            });
            return;
          }
        }
        object = object.parent;
      }
    }
    entityPopup.hide();
  });

  window.setInterval(() => pollHaEntities(false), 5000);
  pollHaEntities(true);
  surfaceTypeInput.addEventListener('change', () => {
    editor.setSurfaceKind(surfaceTypeInput.value);
    if (editor.enabled) setEditorTool('add-surface');
  });
  finishSurfaceButton.addEventListener('click', () => editor.finishSurface());
  cancelSurfaceButton.addEventListener('click', () => editor.cancelDraft());
  inspectorDeleteButton.addEventListener('click', () => editor.deleteSelection());
  slabFinishInput.addEventListener('change', () => editor.setSlabFinish(slabFinishInput.value));
  finishSlabButton.addEventListener('click', () => editor.finishSurface());

  autoGenerateRoofButton.addEventListener('click', () => {
    const group = document.querySelector('#roof-wall-group').value.trim();
    const res = autoGenerateRoofFromWalls(history.current, {
      style: autoRoofStyleInput.value,
      defaultBaseY: model.floorElevation + model.wallHeight,
      ...(group ? (group.includes(',') || history.current.walls.some(wall => wall.id === group)
        ? { wallIds: group.split(',').map(id => id.trim()).filter(Boolean) }
        : { groupId: group }) : editor.selection?.type === 'wall' ? { wallIds: [editor.selection.id] } : {}),
    });
    if (res.error) {
      editorStatus.textContent = res.error;
      return;
    }
    roofInput.checked = true;
    history.push(res.layout);
    applyLayout(res.layout, 'roofs');
    editor.setSelection({ type: 'roof', id: res.roof.id }, `Generated ${res.roof.style} roof from walls.`);
  });

  // 2D Top-Down Drafting & Snap Grid
  let draft2dActive = false;
  let gridVisible = false;
  toggle2dDraftButton.addEventListener('click', () => {
    draft2dActive = !draft2dActive;
    toggle2dDraftButton.setAttribute('aria-pressed', String(draft2dActive));
    if (draft2dActive) {
      roofInput.checked = false;
      gridVisible = true;
      toggleGridButton.setAttribute('aria-pressed', 'true');
      editor.setGridVisible(true);
      camera.position.set(0.001, 55, 0);
      controls.target.set(0, model.floorElevation, 0);
      controls.update();
      syncLayers();
      editorStatus.textContent = '2D top-down drafting view enabled with 1 m grid.';
    } else {
      resetCamera();
      editorStatus.textContent = 'Returned to 3D perspective camera.';
    }
  });
  toggleGridButton.addEventListener('click', () => {
    gridVisible = !gridVisible;
    toggleGridButton.setAttribute('aria-pressed', String(gridVisible));
    editor.setGridVisible(gridVisible);
  });

  // Custom binary GLB model import
  importGlbButton.addEventListener('click', () => importGlbFile.click());
  importGlbFile.addEventListener('change', async () => {
    const file = importGlbFile.files?.[0];
    importGlbFile.value = '';
    if (!file) return;
    try {
      await enterEditMode();
      const asset = await importCustomGlbFile(file, { uploadAsset });
      if (asset.asset) {
        projectDocument.assets = [...projectDocument.assets.filter(entry => entry.id !== asset.asset.id), asset.asset];
        scheduleServerSave(history.current);
      }
      populateModelSelect();
      modelKindInput.value = asset.id;
      editor.setNewModelKind(asset.id);
      setEditorTool('add-model');
      settings.close();
      editorStatus.textContent = `Imported "${asset.label}". Click on the ground to place it.`;
    } catch (cause) {
      reportFailure(new Error(`Could not import 3D model: ${cause.message}`, { cause }));
    }
  });

  // Terrain & Lot Setup + Elevation Import
  openLotSetupButton.addEventListener('click', () => {
    document.querySelector('#lot-setup-status').textContent = '';
    lotClearModelInput.checked = false;
    lotSetupDialog.showModal();
  });
  lotCancelButton.addEventListener('click', () => lotSetupDialog.close());
  lotApplyButton.addEventListener('click', async () => {
    for (const input of [lotWidthInput, lotDepthInput, lotSlopeInput]) {
      if (!input.reportValidity()) return;
    }
    lotApplyButton.disabled = true;
    try {
      const terrainConfig = createFlatLotConfig({
        width: lotWidthInput.valueAsNumber,
        depth: lotDepthInput.valueAsNumber,
        slopePercent: lotSlopeInput.valueAsNumber,
        slopeAxis: lotSlopeAxisInput.value,
        parcel: parseLotPolygon(lotPolygonInput.value),
      });
      if (lotClearModelInput.checked && !await confirmProjectAction(
        'Clear all draft buildings, models and garden objects and apply this lot? The publication stays unchanged.', 'Replace with blank lot')) return;
      await enterEditMode();
      const next = lotClearModelInput.checked
        ? createScratchLayout(terrainConfig)
        : { ...cloneLayout(history.current), terrainConfig };
      history.push(next);
      applyLayout(next, 'all');
      lotSetupDialog.close();
      editorStatus.textContent = `Applied ${terrainConfig.label}. Existing objects ${lotClearModelInput.checked ? 'cleared' : 'kept'}.`;
    } catch (cause) {
      document.querySelector('#lot-setup-status').textContent = cause.message;
    } finally { lotApplyButton.disabled = false; }
  });

  importElevationButton.addEventListener('click', () => importElevationFile.click());
  importElevationFile.addEventListener('change', async () => {
    const file = importElevationFile.files?.[0];
    importElevationFile.value = '';
    if (!file) return;
    try {
      const isBinary = /\.tiff?$/i.test(file.name);
      const data = isBinary ? await file.arrayBuffer() : await file.text();
      const terrainConfig = parseElevationFile(file.name, data);
      await enterEditMode();
      const next = { ...cloneLayout(history.current), terrainConfig };
      history.push(next);
      applyLayout(next, 'all');
      editorStatus.textContent = `Imported elevation data: ${terrainConfig.label}.`;
    } catch (cause) {
      reportFailure(new Error(`Elevation import failed: ${cause.message}`, { cause }));
    }
  });

  resetTerrainButton.addEventListener('click', async () => {
    try {
      if (!await confirmProjectAction('Replace the draft terrain with a generic flat lot? Buildings and objects will be kept. Publish applies the change; Undo or Discard changes restores the previous terrain.', 'Reset to flat terrain')) return;
      await enterEditMode();
      const terrainConfig = createFlatLotConfig({
        slopePercent: 0,
        parcel: history.current.terrainConfig?.parcel ?? null,
      });
      const next = { ...cloneLayout(history.current), terrainConfig };
      history.push(next);
      applyLayout(next, 'all');
      editorStatus.textContent = 'Reset draft to flat terrain. Objects kept. Undo or Discard changes to restore; Publish when ready.';
    } catch (cause) { reportFailure(cause); }
  });

  // Floorplan / Satellite Image Underlay
  uploadUnderlayButton.addEventListener('click', () => underlayFileInput.click());
  underlayFileInput.addEventListener('change', async () => {
    const file = underlayFileInput.files?.[0];
    underlayFileInput.value = '';
    if (!file) return;
    try {
      const st = await underlay.loadImageFile(file);
      underlayControls.hidden = false;
      calibrateUnderlayButton.hidden = false;
      clearUnderlayButton.disabled = false;
      underlayVisibleInput.checked = st.visible;
      underlayOpacityInput.value = String(st.opacity);
      underlayWidthInput.value = String(st.width);
      persistUnderlay();
      editorStatus.textContent = `Loaded underlay "${file.name}". Adjust opacity/width or calibrate 2-point scale.`;
      render();
    } catch (cause) {
      editorStatus.textContent = cause.message;
    }
  });
  clearUnderlayButton.addEventListener('click', () => {
    underlay.clear();
    underlayControls.hidden = true;
    calibrateUnderlayButton.hidden = true;
    clearUnderlayButton.disabled = true;
    persistUnderlay();
    render();
  });
  const syncUnderlayInputs = () => {
    underlay.update({
      visible: underlayVisibleInput.checked,
      opacity: Number(underlayOpacityInput.value),
      width: Number(underlayWidthInput.value),
      x: Number(underlayXInput.value),
      z: Number(underlayZInput.value),
      rotation: Number(underlayRotInput.value) * Math.PI / 180,
    });
    persistUnderlay();
    render();
  };
  [underlayVisibleInput, underlayOpacityInput, underlayWidthInput, underlayXInput, underlayZInput, underlayRotInput]
    .forEach(el => el.addEventListener('input', syncUnderlayInputs));

  // Scene Outliner search
  outlinerSearchInput.addEventListener('input', syncOutliner);

  // Multi-Project Workspace
  function requireResolvedEdits() {
    if (modeTransition || appMode === 'edit') throw new Error('Publish or Discard changes before switching projects.');
  }

  async function renderProjectsList() {
    projectsList.innerHTML = '';
    const { projects } = await projectApi.list();
    const recoveryProjects = listProjects(window.localStorage);
    if (!projects.length) {
      const li = document.createElement('li');
      li.className = 'outliner-item';
      li.textContent = 'No saved projects. Enter a name and use Save as new project to create a draft.';
      projectsList.append(li);
    }
    for (const proj of projects) {
      const li = document.createElement('li');
      li.className = 'outliner-item';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'outliner-select';
      loadBtn.textContent = proj.name;
      loadBtn.addEventListener('click', async () => {
        try {
          requireResolvedEdits();
          if (proj.publishedRevision === 0) {
            await projectStore.load(proj.projectId);
          } else {
            await projectStore.load(proj.projectId, { published: true });
          }
          projectId = proj.projectId;
          projectReady = true;
          appMode = proj.publishedRevision === 0 ? 'edit' : 'published';
          await hydrateDocument(projectStore.document);
          setEditMode(appMode === 'edit');
          projectsDialog.close();
          settings.close();
          editorStatus.textContent = `Loaded project "${proj.name}".`;
        } catch (cause) { reportFailure(cause); }
      });
      li.append(loadBtn);
      projectsList.append(li);
    }
    for (const recovery of recoveryProjects) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `Import browser recovery: ${recovery.name}`;
      button.disabled = !canEdit;
      button.addEventListener('click', async () => {
        try {
          requireResolvedEdits();
          const document = migrateProject(recovery.layout, { projectId: createUuid(), name: recovery.name });
          await projectStore.create(document);
          projectId = document.projectId;
          projectReady = true;
          appMode = 'edit';
          await hydrateDocument(document);
          setEditMode(true);
          projectsDialog.close();
          settings.close();
        } catch (cause) { reportFailure(cause); }
      });
      li.append(button);
      projectsList.append(li);
    }
  }
  openProjectsButton.addEventListener('click', () => {
    try { requireResolvedEdits(); }
    catch (cause) { reportFailure(cause); return; }
    projectsDialog.querySelector('[data-dialog-status]').textContent = '';
    renderProjectsList().catch(reportFailure);
    projectsDialog.showModal();
  });
  projectsCloseButton.addEventListener('click', () => projectsDialog.close());
  projectSaveButton.addEventListener('click', async () => {
    const name = projectNameInput.value.trim();
    if (!name) { reportFailure(new Error('Enter a project name.')); return; }
    projectSaveButton.disabled = true;
    try {
      requireResolvedEdits();
      const document = { ...currentProject(), projectId: createUuid(), name };
      await projectStore.create(document);
      projectId = document.projectId;
      projectReady = true;
      appMode = 'edit';
      await hydrateDocument(document);
      setEditMode(true);
      projectNameInput.value = '';
      projectsDialog.close();
      settings.close();
    } catch (cause) { reportFailure(cause); }
    finally { projectSaveButton.disabled = false; }
  });

  // 3D GLB Export & PNG Snapshot
  exportGlbButton.addEventListener('click', async () => {
    try {
      const blob = await exportSceneToGlb(model.root);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mylowpolyhouse.glb';
      a.click();
      URL.revokeObjectURL(url);
      editorStatus.textContent = 'Exported 3D scene as mylowpolyhouse.glb.';
    } catch (cause) {
      reportFailure(new Error(`Could not export 3D scene: ${cause.message}`, { cause }));
    }
  });
  exportPngButton.addEventListener('click', () => {
    const dataUrl = captureCanvasPng(renderer, scene, camera);
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'mylowpolyhouse-snapshot.png';
    a.click();
    editorStatus.textContent = 'Saved PNG snapshot.';
  });

  exportHaButton.addEventListener('click', () => {
    haYamlOutput.value = generateHaCardYaml(currentProject(), { siteUrl: window.location.origin });
    haExportDialog.showModal();
  });
  haDownloadJsonButton.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(history.current, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'mylowpolyhouse-layout.json';
    link.click();
    URL.revokeObjectURL(url);
    editorStatus.textContent = 'Downloaded layout for the legacy offline card. Use project export to include associations and assets.';
  });
  haCopyYamlButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(haYamlOutput.value);
      editorStatus.textContent = 'Copied Home Assistant card YAML to clipboard.';
    } catch {
      haYamlOutput.select();
      editorStatus.textContent = 'Select and copy the YAML snippet.';
    }
  });
  haExportCloseButton.addEventListener('click', () => haExportDialog.close());

  undoEditorButton.addEventListener('click', () => {
    const prev = history.undo();
    if (prev) applyLayout(prev, 'all');
  });
  redoEditorButton.addEventListener('click', () => {
    const next = history.redo();
    if (next) applyLayout(next, 'all');
  });
  exportEditorButton.addEventListener('click', async () => {
    try {
    const portable = await exportPortableProject(currentProject(), { readAsset: id => projectApi.getAsset(id) });
    const blob = new Blob([JSON.stringify(portable)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'mylowpolyhouse-project.json';
    link.click();
    URL.revokeObjectURL(url);
    editorStatus.textContent = 'Exported portable project including terrain and assets. This file may contain private floor plans and entity names.';
    } catch (cause) { reportFailure(cause); }
  });
  importEditorButton.addEventListener('click', () => importFileInput.click());
  importFileInput.addEventListener('change', async () => {
    const file = importFileInput.files?.[0];
    importFileInput.value = '';
    if (!file) return;
    try {
      if (!await confirmProjectAction('Replace the current draft with this project backup? Existing unpublished edits will be replaced. The published project stays unchanged until Publish.', 'Import project backup')) return;
      const input = JSON.parse(await file.text());
      const imported = input.format === 'mylowpolyhouse-project'
        ? await importPortableProject(input, { uploadAsset })
        : migrateProject(input, { projectId });
      await enterEditMode();
      const document = { ...imported, projectId, name: projectDocument.name };
      updateProject(document);
      await hydrateDocument(document, { reset: false });
      settings.close();
      editorStatus.textContent = 'Imported project as a draft. Publish explicitly when ready.';
    } catch (cause) {
      reportFailure(new Error(`Import failed: ${cause.message}`, { cause }));
    }
  });
  restoreDefaultButton.addEventListener('click', async () => {
    try {
      if (!await confirmProjectAction('Replace the current draft model with the example house and garden? Publish keeps the replacement; Discard changes restores the publication.', 'Restore example house')) return;
      await enterEditMode();
      const fresh = createDefaultLayout();
      history.push(fresh);
      applyLayout(fresh, 'all');
      settings.close();
      editorStatus.textContent = 'Restored default house & garden model in Edit mode. Publish to keep it or Discard changes to restore the publication.';
    } catch (cause) { reportFailure(cause); }
  });

  startScratchButton.addEventListener('click', () => {
    scratchConfirmCheck.checked = false;
    scratchConfirmButton.disabled = true;
    scratchDialog.showModal();
  });
  scratchConfirmCheck.addEventListener('change', () => {
    scratchConfirmButton.disabled = !scratchConfirmCheck.checked;
  });
  scratchCancelButton.addEventListener('click', () => scratchDialog.close());
  scratchConfirmButton.addEventListener('click', async () => {
    if (!scratchConfirmCheck.checked) return;
    scratchConfirmButton.disabled = true;
    try {
      await enterEditMode();
      editor.cancelDraft();
      const blank = createScratchLayout();
      history.push(blank);
      applyLayout(blank, 'all');
      scratchDialog.close();
      settings.close();
      editorStatus.textContent = 'Starting from scratch in Edit mode. Publish to keep it or Discard changes to restore the publication.';
    } catch (cause) { reportFailure(cause); }
    finally { scratchConfirmButton.disabled = !scratchConfirmCheck.checked; }
  });

  document.addEventListener('keydown', event => {
    if (!editor.enabled) return;
    if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.tagName === 'SELECT')) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      const target = event.shiftKey ? history.redo() : history.undo();
      if (target) applyLayout(target, 'all');
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      const target = history.redo();
      if (target) applyLayout(target, 'all');
    }
  });

  function resize() {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return;
    const cam = getActiveCamera();
    const aspect = width / height;
    const wideEditor = getComputedStyle(document.body).getPropertyValue('--edit-sidebar-width').trim();
    const inset = wideEditor ? editorPanel.getBoundingClientRect().right + 12 : 0;
    const contentAspect = Math.max(1, width - inset) / height;
    const span = getCameraSpan(cam, contentAspect);
    Object.assign(camera, { left: -span * aspect, right: span * aspect, top: span, bottom: -span });
    if (inset) camera.setViewOffset(width, height, -inset / 2, 0, width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    labelRenderer.setSize(width, height);
    render();
  }

  function syncLayers() {
    model.setRoofsVisible(roofInput.checked);
    model.garden.visible = true;
    const showModels = modelsInput.checked;
    model.referencePlants.visible = !history.current.scratch && showModels;
    for (const obj of model.modelObjects) {
      obj.userData.modelsVisible = showModels;
      if (obj.parent !== model.referencePlants) obj.visible = showModels && (!obj.userData.roofMounted || roofInput.checked);
    }
    model.syncModelActivity();
    entityLabels.setVisible(entityLabelsInput.checked);
    const showLabels = labelsInput.checked;
    const showRoomLabels = showLabels && !roofInput.checked;
    roomLabels.visible = showRoomLabels;
    for (const label of roomLabels.children) {
      label.visible = showRoomLabels;
      const associated = !editor.enabled && getTargetBindings(currentProject(), { kind: 'room', objectId: label.userData.roomId }).length > 0;
      label.element.tabIndex = associated ? 0 : -1;
      if (associated) {
        label.element.setAttribute('role', 'button');
        label.element.setAttribute('aria-label', `Entity details for ${label.element.textContent}`);
      } else {
        label.element.removeAttribute('role');
        label.element.removeAttribute('aria-label');
      }
    }
    gardenLabels.visible = false;
    for (const label of gardenLabels.children) {
      label.visible = false;
    }
    renderer.shadowMap.needsUpdate = true;
    render();
  }

  const inspectRoomLabel = event => {
    if (editor.enabled) return;
    if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
    const tag = event.target.closest('[data-room-id]');
    if (!tag) return;
    const target = { kind: 'room', objectId: tag.dataset.roomId };
    if (!getTargetBindings(currentProject(), target).length) return;
    event.preventDefault();
    event.stopPropagation();
    entityPopup.show({ target, entityStates: liveEntityStates, clientX: event.clientX, clientY: event.clientY });
  };
  labelRenderer.domElement.addEventListener('click', inspectRoomLabel);
  labelRenderer.domElement.addEventListener('keydown', inspectRoomLabel);

  function resetCamera() {
    editor.cancelDraft();
    const cam = getActiveCamera();
    camera.position.set(...cam.position);
    controls.target.set(...cam.target);
    if (!cam.absoluteY) {
      camera.position.y += model.house.position.y;
      controls.target.y += model.house.position.y;
    }
    camera.zoom = cam.zoom ?? 1;
    resize();
    controls.update();
    render();
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  reducedMotion.addEventListener('change', render);

  function drawFrame(timestamp) {
    frame = null;
    if (document.hidden || bridgeSuspended || !projectReady) return;
    const delta = lastFrame === null ? 0 : (timestamp - lastFrame) / 1000;
    lastFrame = timestamp;
    weatherEffects.update(delta);
    const activityAnimating = model.updateModelActivity(delta, {
      animate: appMode !== 'edit' && !reducedMotion.matches,
    });
    controls.update();
    renderScene(renderer, scene, camera);
    labelRenderer.render(scene, camera);
    entityLabels.update();
    loadingScreen.rendered();
    if (!startupDiagnostics.firstRender) {
      startupDiagnostics.firstRender = true;
      startupMark('first-render');
    }
    if (weatherEffects.active || activityAnimating) render();
    else if (frame === null) lastFrame = null;
  }

  function render() {
    if (frame === null && !document.hidden && !bridgeSuspended) frame = requestAnimationFrame(drawFrame);
  }

  // Initialize date/time auto controls and restore saved lat/lon + atmosphere settings
  const locationStorageKey = 'house-model.location.v1';
  function showConfiguredLocation(source) {
    locationExample.hidden = true;
    locationStatus.textContent = `Configured location (${source}).`;
  }
  const formatIsoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const currentLocalHour = d => d.getHours() + d.getMinutes() / 60;

  try {
    const savedLoc = JSON.parse(window.localStorage.getItem(locationStorageKey) || 'null');
    if (savedLoc && Number.isFinite(savedLoc.lat) && Number.isFinite(savedLoc.lon)) {
      houseLatInput.value = String(savedLoc.lat);
      houseLonInput.value = String(savedLoc.lon);
      showConfiguredLocation('this browser');
    }
  } catch {}

  const monitoringStack = document.querySelector('#monitoring-panels');
  isolatePointers(monitoringStack);
  monitoringStack.addEventListener('keydown', event => event.stopPropagation());
  const weatherWidget = createWeatherWidget(monitoringStack);
  const timePanel = createTimePanel({
    container: document.querySelector('#time-and-sun'),
    getCoordinates: () => ({ lat: Number(houseLatInput.value), lon: Number(houseLonInput.value) }),
    onUpdate: syncPaneLayout,
  });
  function syncPaneLayout() {
    const height = element => !element || element.hidden ? 0 : Math.ceil(element.getBoundingClientRect().height);
    const headerBottom = Math.ceil(Math.max(document.querySelector('header').getBoundingClientRect().bottom,
      document.querySelector('.project-bar')?.getBoundingClientRect().bottom ?? 0) + 8);
    document.documentElement.style.setProperty('--header-bottom', `${headerBottom}px`);
    document.documentElement.style.setProperty('--overlay-top', `${headerBottom}px`);
    const layersBounds = rightDock.getBoundingClientRect();
    const controlsWidth = Math.max(layersBounds.width, cameraBar.getBoundingClientRect().width);
    document.documentElement.style.setProperty('--right-controls-width', `${Math.ceil(controlsWidth)}px`);
    document.documentElement.style.setProperty('--layers-dock-height', `${Math.ceil(layersBounds.height)}px`);
    document.documentElement.style.setProperty('--monitoring-stack-height', `${height(monitoringStack)}px`);
    document.documentElement.style.setProperty('--weather-hud-height', `${height(weatherWidget.element)}px`);
    document.documentElement.style.setProperty('--energy-hud-height', `${height(energyDashboard?.element)}px`);
  }
  function applyProjectPresentation() {
    const presentation = getProjectPresentation(projectDocument);
    document.querySelector('#site-heading').textContent = presentation.title;
    document.querySelector('#site-heading').hidden = !presentation.title;
    document.querySelector('#site-description').textContent = presentation.description;
    document.querySelector('#site-description').hidden = !presentation.description;
    document.title = presentation.title || 'mylowpolyhouse';
    applyPaneVisibility(presentationSettings?.getVisibility() ?? presentation);
    presentationSettings?.refresh();
  }
  function applyPaneVisibility({ showWeather, showElectricity }) {
    weatherWidget.setVisible(showWeather);
    energyDashboard?.setVisible(showElectricity);
    document.body.classList.toggle('weather-pane-visible', showWeather);
    document.body.classList.toggle('electricity-pane-visible', showElectricity);
    syncPaneLayout();
  }
  let liveHaWeather = null;
  let lastResolvedWeather = 'sunny';

  function resolveEffectiveWeather() {
    const mode = weatherInput.value || 'auto';
    if (mode === 'auto') {
      return liveHaWeather?.state ? mapHaWeather(liveHaWeather.state, liveHaWeather) : 'sunny';
    }
    return mode;
  }

  function applyAtmosphereControlsFromLayout(layout) {
    const atm = layout?.atmosphere ?? createScratchLayout().atmosphere;
    if (timeAutoInput) timeAutoInput.checked = atm.timeAuto !== false;
    if (dateAutoInput) dateAutoInput.checked = atm.dateAuto !== false;
    if (!timeAutoInput?.checked && Number.isFinite(atm.hour)) {
      timeInput.value = String(atm.hour);
    }
    if (!dateAutoInput?.checked && atm.date) {
      seasonDateInput.value = atm.date;
    }
    if (atm.season) seasonInput.value = atm.season;
    if (atm.weather) weatherInput.value = atm.weather;
  }
  applyAtmosphereControlsFromLayout(history.current);

  function persistAtmosphereSettings() {
    const nextAtm = {
      timeAuto: Boolean(timeAutoInput?.checked),
      hour: Number(timeInput.value),
      dateAuto: Boolean(dateAutoInput?.checked),
      date: dateAutoInput?.checked ? null : (seasonDateInput.value || null),
      season: seasonInput.value || 'auto',
      weather: weatherInput.value || 'auto',
      weatherEntityId: projectDocument.weather.entityId ?? history.current.atmosphere?.weatherEntityId ?? '',
    };
    history.current.atmosphere = nextAtm;
    if (appMode === 'edit') {
      try {
        saveEditorLayout(window.localStorage, history.current);
      } catch {}
    }
    scheduleServerSave(history.current);
  }

  function currentGeoOptions() {
    const now = new Date();
    if (timeAutoInput?.checked) {
      timeInput.value = currentLocalHour(now).toFixed(2);
    }
    if (dateAutoInput?.checked) {
      seasonDateInput.value = formatIsoDate(now);
    }
    const lat = Number(houseLatInput.value);
    const lon = Number(houseLonInput.value);
    const safeLat = Number.isFinite(lat) ? Math.max(-90, Math.min(90, lat)) : DEFAULT_COORDS.lat;
    const safeLon = Number.isFinite(lon) ? Math.max(-180, Math.min(180, lon)) : DEFAULT_COORDS.lon;
    const date = seasonDateInput.value || formatIsoDate(now);
    const seasonMode = seasonInput.value || 'auto';
    // Use the browser's local timezone offset (including DST) when the house is in the local timezone band
    const parsed = new Date(`${date}T12:00:00`);
    const browserTz = Number.isNaN(parsed.getTime()) ? -now.getTimezoneOffset() / 60 : -parsed.getTimezoneOffset() / 60;
    const tzOffsetHours = Math.abs(safeLon - browserTz * 15) <= 22.5 ? browserTz : undefined;
    return { lat: safeLat, lon: safeLon, date, season: seasonMode, tzOffsetHours };
  }

  function syncAtmosphere() {
    const geo = currentGeoOptions();
    const hour = Number(timeInput.value);
    const resolvedSeason = resolveSeason(geo.season, geo.date, geo.lat);
    const autoOpt = seasonInput.options[0];
    if (autoOpt) autoOpt.textContent = `Auto (${seasonPresets[resolveSeason('auto', geo.date, geo.lat)].label})`;

    const effectiveWeather = resolveEffectiveWeather();
    if (effectiveWeather !== lastResolvedWeather) {
      lastResolvedWeather = effectiveWeather;
      weatherEffects.setWeather(effectiveWeather);
    }
    const autoWeatherOpt = weatherInput.querySelector('option[value="auto"]');
    if (autoWeatherOpt) {
      autoWeatherOpt.textContent = liveHaWeather?.state
        ? `Auto (${liveHaWeather.state})`
        : 'Auto (Home Assistant)';
    }

    const atmosphere = atmosphereAt(hour, effectiveWeather, geo);
    timeDisplay.value = formatTime(hour);
    timeInput.setAttribute('aria-valuetext', timeDisplay.value);
    if (sunTimesDisplay && atmosphere.sunTimes) {
      const { sunrise, sunset, alwaysDay, alwaysNight } = atmosphere.sunTimes;
      sunTimesDisplay.textContent = alwaysDay
        ? '24h daylight (midnight sun)'
        : alwaysNight
          ? 'Polar night (no sunrise)'
          : `Sunrise ${formatTime(sunrise)} · Sunset ${formatTime(sunset)}`;
    }
    hemisphere.intensity = atmosphere.hemisphereIntensity;
    hemisphere.color.copy(atmosphere.hemisphereSkyColor);
    hemisphere.groundColor.copy(atmosphere.hemisphereGroundColor);
    light.intensity = atmosphere.sunIntensity;
    light.color.copy(atmosphere.sunColor);
    light.position.set(...atmosphere.sunPosition);
    model.setLights(atmosphere.roomLightLevel);
    model.setSeason(resolvedSeason);
    weatherEffects.setSeason(resolvedSeason);
    viewport.style.setProperty('--sky-center', atmosphere.skyCenter.getStyle());
    viewport.style.setProperty('--sky-edge', atmosphere.skyEdge.getStyle());
    const textContrast = getSceneTextContrast(atmosphere);
    document.body.style.setProperty('--scene-ink', textContrast.color);
    document.body.style.setProperty('--scene-text-halo', textContrast.halo);
    timePanel.update();
    renderer.shadowMap.needsUpdate = true;
    render();
  }

  function currentWeatherConfig() {
    return { ...projectDocument.weather,
      entityId: projectDocument.weather.entityId ?? history.current.atmosphere?.weatherEntityId ?? '' };
  }
  async function pollHaWeather() {
    if (!provider || !weatherWidget) return;
    await weatherWidget.bind({
      provider: providerFacade,
      getConfig: currentWeatherConfig,
      onUpdate: observation => {
        syncPaneLayout();
        liveHaWeather = observation.available ? { state: observation.condition } : null;
        syncAtmosphere();
      },
    });
  }

  async function saveLocationCoords() {
    if (!houseLatInput.reportValidity() || !houseLonInput.reportValidity()) return;
    const lat = houseLatInput.valueAsNumber;
    const lon = houseLonInput.valueAsNumber;
    showConfiguredLocation('this browser');
    syncAtmosphere();
    try {
      window.localStorage.setItem(locationStorageKey, JSON.stringify({ lat, lon }));
    } catch (cause) {
      reportFailure(new Error(`Location changed for this session, but browser storage failed: ${cause.message}`, { cause }));
    }
    const result = await saveServerLocation({ lat, lon });
    if (!result.ok) {
      reportFailure(new Error('Location changed in this browser, but could not be saved to the server.'));
    } else {
      settingsStatus.textContent = 'House location saved. Sun position and sunrise/sunset estimates updated.';
    }
  }

  async function hydrateDocument(document, { reset = true } = {}) {
    const generation = ++restoreGeneration;
    document = { ...document, layout: migrateLegacySolarModels(document.layout) };
    document.layout = { ...document.layout, cameras: getLayoutCameras(document.layout) };
    projectDocument = document;
    demoPreview.hidden = appMode !== 'demo';
    applyProjectPresentation();
    const next = { ...cloneLayout(document.layout), bindings: structuredClone(document.bindings) };
    if (reset) history.reset(next);
    const retainedCamera = appMode === 'edit' ? next.cameras.find(camera => camera.id === activeCameraId) : null;
    activeCameraId = (retainedCamera ?? getDefaultCamera(next)).id;
    restoreBindingEffects(model);
    const hostedModels = document.assets.filter(asset => asset.modelId);
    const hostedIds = new Set(hostedModels.map(asset => asset.modelId));
    const localIds = new Set((next.models ?? []).map(model => model.kind)
      .filter(kind => kind.startsWith('custom-') && !hostedIds.has(kind)));
    startupMark('assets-load-start', { hosted: hostedModels.length, local: localIds.size });
    await Promise.all([
      loadSavedCustomAssets({ modelIds: localIds }),
      ...hostedModels.map(asset => loadHostedCustomAsset(asset, {
        resolveAsset: id => `/api/assets/${encodeURIComponent(id)}`,
      })),
    ]);
    startupMark('assets-load-ready', { hosted: hostedModels.length, local: localIds.size });
    if (generation !== restoreGeneration) return;
    populateModelSelect();
    startupMark('layout-apply-start');
    applyLayout(next, 'all', { syncServer: false });
    startupMark('layout-apply-ready');
    await restoreUnderlay(next.underlay ?? null);
    applyAtmosphereControlsFromLayout(next);
    if (projectReady) {
      await pollHaWeather();
      await energyDashboard?.update({ config: energyConfig(), projectId: document.projectId });
    }
    bindingInspector?.refresh();
    syncAtmosphere();
    selectCamera(activeCameraId);
    if (appMode === 'edit') {
      roofInput.checked = false;
      syncLayers();
    }
    const url = new URL(window.location.href);
    if (appMode !== 'demo' && (url.searchParams.get('project') || 'default') !== document.projectId) {
      url.searchParams.set('project', document.projectId);
      window.history.replaceState(null, '', url);
    }
  }

  async function restoreUnderlay(state) {
    const key = JSON.stringify(state);
    if (key === underlayKey) return;
    underlayKey = key;
    await underlay.setState(state);
    const restored = underlay.getState();
    underlayControls.hidden = !underlay.hasImage;
    calibrateUnderlayButton.hidden = !underlay.hasImage;
    clearUnderlayButton.disabled = !underlay.hasImage;
    for (const [input, value] of [
      [underlayVisibleInput, restored.visible], [underlayOpacityInput, restored.opacity],
      [underlayWidthInput, restored.width], [underlayXInput, restored.x], [underlayZInput, restored.z],
      [underlayRotInput, restored.rotation * 180 / Math.PI],
    ]) {
      if (input.type === 'checkbox') input.checked = value;
      else input.value = String(value);
    }
    render();
  }

  function setModeTransition(pending) {
    modeTransition = pending;
    editorPanel.inert = pending;
    editor.setEnabled(!pending && appMode === 'edit');
    renderCameraBar();
    syncEditorButtons();
    weatherSettings?.refresh();
    energyDashboard?.refreshConfiguration();
    shell.update(shellState());
    useExampleButton.disabled = pending;
    syncPaneLayout();
  }

  async function enterEditMode() {
    if (modeTransition) throw new Error('A project operation is in progress.');
    if (!projectReady) throw new Error('Project loading failed or is still in progress. Reload before editing, or open a saved project in Settings.');
    if (appMode === 'edit') return;
    setModeTransition(true);
    try {
      const state = appMode === 'demo'
        ? await projectStore.create(migrateProject(createScratchLayout(), { projectId: createUuid(), name: 'My house' }))
        : await projectStore.load(projectId);
      projectId = state.document.projectId;
      appMode = 'edit';
      setEditMode(true);
      await hydrateDocument(state.document);
      entityPopup.hide();
    } finally {
      setModeTransition(false);
    }
  }

  async function finishEditing(action) {
    if (modeTransition) throw new Error('A project operation is in progress.');
    if (appMode !== 'edit') throw new Error('Enter Edit mode before publishing or discarding changes.');
    const trigger = document.activeElement;
    setModeTransition(true);
    try {
      const state = await resolveEditSession(projectStore, action);
      appMode = 'published';
      setEditMode(false);
      await hydrateDocument(state.document);
      entityPopup.hide();
    } finally {
      setModeTransition(false);
      (appMode === 'edit' ? trigger : document.querySelector('#toggle-edit-mode'))?.focus();
    }
  }

  function shellState() {
    const state = projectStore?.state;
    return {
      mode: appMode, projectName: state?.document?.name ?? projectDocument?.name,
      controlsEnabled: allowControl, connected: providerConnected,
      canEdit: canEdit && projectReady, haProxyTokenRequired, recovery: loadedFromLocalStorage || !!projectStore?.getRecovery(projectId),
      saveStatus: state?.error?.message || state?.status || '',
      conflict: state?.status === 'conflict',
      busy: modeTransition || ['loading', 'publishing', 'discarding', 'copying'].includes(state?.status),
      hasPublication: state?.publishedRevision > 0,
      errorMessage: state?.error?.message || '',
    };
  }

  async function selectProvider() {
    stopProviderLifecycle?.();
    stopProviderLifecycle = null;
    await provider?.dispose();
    provider = null;
    bridgeSuspended = false;
    try {
      provider = embedded ? createBridgeProvider() : createServerProvider({ editorToken: haProxyToken });
      if (provider.subscribeLifecycle) stopProviderLifecycle = provider.subscribeLifecycle(state => {
        bridgeSuspended = state.suspended === true;
        startupMark(bridgeSuspended ? 'bridge-suspended' : 'bridge-resumed');
        if (bridgeSuspended) {
          if (frame !== null) cancelAnimationFrame(frame);
          frame = null;
          lastFrame = null;
        } else render();
      });
      const connection = await provider.getConnectionStatus();
      providerConnected = connection.connected === true || connection.status === 'connected';
    } catch (cause) {
      providerConnected = false;
      shell?.connection(`Home Assistant unavailable: ${cause.message}`);
    }
    await pollHaEntities(true);
    await pollHaWeather();
    shell?.update(shellState());
  }

  projectApi = createProjectApi();
  projectStore = createProjectStore({ api: projectApi, storage: window.localStorage });
  shell = createAppShell({
    embedded,
    onRefresh: () => window.location.reload(),
    onPanelsChange: () => { syncPaneLayout(); resize(); },
    onEdit: enterEditMode,
    onSettings: () => {
      settingsStatus.textContent = '';
      weatherSettings?.refresh();
      presentationSettings?.refresh();
      energyDashboard?.refreshConfiguration();
      settings.open();
    },
    onHaAuthorize: async () => {
      const token = await requestHaProxyToken();
      if (token === null) return;
      haProxyToken = token;
      await selectProvider();
      shell.update(shellState());
    },
    onPublish: () => finishEditing('publish'),
    onDiscard: async () => {
      const message = projectStore.state.publishedRevision > 0
        ? 'Discard changes and return to the published model? A server recovery revision is retained.'
        : 'Discard this unpublished model and return to an empty view? Nothing will be published. A server recovery revision is retained.';
      if (!await confirmProjectAction(message, 'Discard changes')) return;
      await finishEditing('discard');
    },
    onRecover: async () => {
      if (!await confirmProjectAction('Import local recovery into the draft? The published project will remain unchanged.', 'Import local recovery')) return;
      await enterEditMode();
      const recovery = projectStore.getRecovery(projectId);
      if (recovery?.dirty) {
        projectStore.recover(projectId);
        await hydrateDocument(projectStore.document);
      } else {
        const imported = migrateProject(localRecoveryLayout, { projectId, name: projectDocument.name });
        updateProject(imported);
        await projectStore.flush();
        loadedFromLocalStorage = false;
        if (hasLegacyPlants) {
          saveBushes(window.localStorage, []);
          hasLegacyPlants = false;
        }
      }
    },
    onCopy: async () => {
      const state = await projectStore.saveAsCopy({ projectId: createUuid(), name: `${projectDocument.name} (recovered copy)` });
      projectId = state.document.projectId;
      appMode = 'edit';
      await hydrateDocument(state.document);
      setEditMode(true);
    },
    onControls: () => {
      if (appMode !== 'published' || !(projectStore.state.publishedRevision > 0)) throw new Error('Live controls require a published project. Publish a draft first.');
      if (!providerConnected) throw new Error('Connect Home Assistant before enabling live controls.');
      allowControl = !allowControl;
      return allowControl;
    },
  });
  projectStore.subscribe(() => shell.update(shellState()));
  if (editorLoadFailed) shell.error(new Error('Browser recovery could not be loaded. Existing browser data has not been changed.'));
  useExampleButton.addEventListener('click', async () => {
    if (modeTransition || appMode !== 'demo') return;
    setModeTransition(true);
    try {
      const document = migrateProject({ ...createDemoProject(), projectId: createUuid() });
      const state = await projectStore.create(document);
      projectId = state.document.projectId;
      appMode = 'edit';
      setEditMode(true);
      await hydrateDocument(state.document);
      editorStatus.textContent = 'Example copied to a new draft. Nothing is published. Publish explicitly when ready.';
    } catch (cause) { reportFailure(cause); }
    finally { setModeTransition(false); }
  });
  projectApi.health().then(health => {
    haProxyTokenRequired = health.haProxyTokenRequired === true;
    shell.update(shellState());
  }).catch(reportFailure);
  syncAtmosphere();
  selectCamera(activeCameraId);
  presentationSettings = createPresentationSettings({
    form: document.querySelector('#presentation-settings'),
    getProject: currentProject,
    storage: window.localStorage,
    onVisibilityChange: applyPaneVisibility,
    onChange: async presentation => {
      const previous = getProjectPresentation(currentProject());
      if (presentation.title === previous.title && presentation.description === previous.description) return false;
      await enterEditMode();
      updateProject({ ...currentProject(), presentation: { ...currentProject().presentation, ...presentation } });
      applyProjectPresentation();
      await projectStore.flush();
    },
  });
  const associations = document.createElement('section');
  associations.id = 'binding-inspector';
  editorPanel.insertBefore(associations, document.querySelector('#add-surface-menu'));
  bindingInspector = createBindingInspector({
    container: associations, getProject: currentProject, onChange: updateProject,
    provider: providerFacade,
    getTarget: () => editor.selection ? { kind: editor.selection.type, objectId: editor.selection.id } : null,
  });
  async function saveMonitoring(settings) {
    setModeTransition(true);
    try {
      const state = await projectStore.configureMonitoring(settings);
      projectDocument = { ...projectDocument, weather: state.document.weather, energy: state.document.energy };
    } finally {
      setModeTransition(false);
    }
  }
  weatherSettings = createWeatherSettings({
    container: document.querySelector('#weather-settings'), provider: providerFacade,
    getConfig: currentWeatherConfig,
    canConfigure: () => !modeTransition && !!projectStore.document,
    onChange: async weather => {
      await saveMonitoring({ weather });
      await pollHaWeather();
    },
  });
  energyDashboard = createEnergyDashboard({
    container: monitoringStack, provider: providerFacade,
    configurationContainer: document.querySelector('#electricity-settings'),
    canConfigure: () => !modeTransition && !!projectStore.document,
    getConfig: energyConfig,
    onConfigChange: async energy => {
      await saveMonitoring({ energy });
    },
  });
  monitoringStack.insertBefore(energyDashboard.element, weatherWidget.element);
  cameraToggle.addEventListener('click', () => {
    const collapsed = cameraBar.dataset.collapsed !== 'true';
    cameraBar.dataset.collapsed = String(collapsed);
    cameraToggle.setAttribute('aria-expanded', String(!collapsed));
  });
  const paneObserver = new ResizeObserver(syncPaneLayout);
  paneObserver.observe(weatherWidget.element);
  paneObserver.observe(energyDashboard.element);
  paneObserver.observe(timePanel.element);
  paneObserver.observe(monitoringStack);
  paneObserver.observe(document.querySelector('header'));
  paneObserver.observe(rightDock);
  paneObserver.observe(cameraBar);
  syncPaneLayout();
  applyProjectPresentation();
  try {
    startupMark('project-load-start');
    const state = await projectStore.initialize(requestedProjectId);
    startupMark('project-load-ready', { status: state.status, published: state.published === true });
    if (state.status === 'empty') {
      appMode = 'demo';
      await hydrateDocument(migrateProject({ ...createDemoProject(), projectId: 'example-preview' }));
    } else {
      projectId = state.document.projectId;
      appMode = state.published ? 'published' : 'edit';
      setEditMode(appMode === 'edit');
      await hydrateDocument(state.document);
    }
    projectReady = true;
    shell.update(shellState());
    loadingScreen.ready();
    startupMark('viewer-ready');
    render();
  } catch (cause) {
    demoPreview.hidden = true;
    loadingScreen.fail(`Could not load your house: ${cause.message}`);
    shell.error(new Error(`Project unavailable: ${cause.message}. Reload to retry, or open a saved project in Settings. No example has been loaded.`));
  }
  selectProvider().then(() => energyDashboard.start()).catch(reportFailure);
  fetchServerLocation().then(loc => {
    if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lon)) {
      houseLatInput.value = String(loc.lat);
      houseLonInput.value = String(loc.lon);
      showConfiguredLocation('this installation');
      syncAtmosphere();
    }
  });

  renderCameraBar();
  [roofInput, modelsInput, labelsInput, entityLabelsInput].forEach(input => input.addEventListener('change', syncLayers));
  timeInput.addEventListener('input', () => {
    if (timeAutoInput?.checked) timeAutoInput.checked = false;
    syncAtmosphere();
    persistAtmosphereSettings();
  });
  timeAutoInput?.addEventListener('change', () => {
    syncAtmosphere();
    persistAtmosphereSettings();
  });
  seasonInput.addEventListener('change', () => {
    syncAtmosphere();
    persistAtmosphereSettings();
  });
  seasonDateInput.addEventListener('change', () => {
    if (dateAutoInput?.checked) dateAutoInput.checked = false;
    syncAtmosphere();
    persistAtmosphereSettings();
  });
  dateAutoInput?.addEventListener('change', () => {
    syncAtmosphere();
    persistAtmosphereSettings();
  });
  houseLatInput.addEventListener('change', saveLocationCoords);
  houseLonInput.addEventListener('change', saveLocationCoords);
  weatherInput.addEventListener('change', () => {
    syncAtmosphere();
    persistAtmosphereSettings();
  });
  // Keep auto time & auto date synced with the real clock every 30s
  window.setInterval(() => {
    if (timeAutoInput?.checked || dateAutoInput?.checked) syncAtmosphere();
  }, 30000);
  controls.addEventListener('change', render);
  new ResizeObserver(resize).observe(viewport);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      lastFrame = null;
    } else render();
  });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    if (frame !== null) cancelAnimationFrame(frame);
    reducedMotion.removeEventListener('change', render);
    weatherEffects.dispose();
    qualitySettings.dispose();
    stopProviderLifecycle?.();
    provider?.dispose();
    entityStore.dispose().catch(cause => console.error(cause));
    projectStore.dispose();
    bindingInspector?.dispose();
    weatherSettings?.dispose();
    entityPopup.dispose();
    entityLabels.dispose();
    weatherWidget.dispose();
    timePanel.dispose();
    presentationSettings.dispose();
    paneObserver.disconnect();
    document.documentElement.style.removeProperty('--weather-hud-height');
    document.documentElement.style.removeProperty('--energy-hud-height');
    document.documentElement.style.removeProperty('--monitoring-stack-height');
    document.documentElement.style.removeProperty('--overlay-top');
    document.documentElement.style.removeProperty('--header-bottom');
    document.documentElement.style.removeProperty('--right-controls-width');
    document.documentElement.style.removeProperty('--layers-dock-height');
    energyDashboard?.dispose();
    restoreBindingEffects(model);
    connectionListeners.clear();
  });
  syncAtmosphere();
  selectCamera(activeCameraId);
}

start().catch(cause => {
  console.error(cause);
  showError(`mylowpolyhouse could not start: ${cause.message}`);
});
