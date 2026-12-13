import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { createProperty } from './model.js';
import { renderScene } from './scene-renderer.js';
import { getRenderQuality, readLowResolution } from './render-quality.js';
import { getCameraSpan } from './camera-framing.js';
import { createEntityLabels } from '../ha/entity-labels.js';
import { createDefaultLayout, getDefaultCamera, getLayoutCameras, validateLayout } from '../editor/editor-state.js';
import {
  DEFAULT_COORDS,
  atmosphereAt,
  createWeatherEffects,
  resolveSeason,
} from './weather.js';

export const VIEW_PRESETS = Object.freeze({
  inside: { camera: [-11, 34, 24], target: [0, 0, -.7], width: 25, height: 23, roof: false },
  exterior: { camera: [19, 21, 33], target: [0, .3, 5], width: 30, height: 27, roof: true },
  garden: { camera: [-24, 21, -32], target: [0, 1, -12], width: 29, height: 27, roof: true },
});

export function createReadOnlyViewer(container, {
  layout = null,
  defaultView = null,
  onLightClick = null,
  onEntityClick = null,
} = {}) {
  const safeLayout = layout ? validateLayout(layout) : createDefaultLayout();

  const quality = getRenderQuality({
    width: container.clientWidth, pixelRatio: window.devicePixelRatio,
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    lowResolution: (() => { try { return readLowResolution(window.localStorage); } catch { return undefined; } })(),
  });
  const renderer = new T.WebGLRenderer({ antialias: quality.antialias, alpha: true });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  container.append(renderer.domElement);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'label-overlay';
  container.append(labelRenderer.domElement);

  const scene = new T.Scene();
  const hemisphere = new T.HemisphereLight(0xfffaf0, 0x7d8470, 2.25);
  scene.add(hemisphere);

  const sun = new T.DirectionalLight(0xffecd3, 2.15);
  sun.position.set(-16, 29, 17);
  sun.target.position.set(0, 0, -4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 31, bottom: -31, near: .5, far: 85 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  sun.shadow.normalBias = .04;
  sun.shadow.bias = -.00012;
  scene.add(sun, sun.target);

  const weatherEffects = createWeatherEffects(scene);
  const model = createProperty(safeLayout);
  scene.add(model.root);

  const roomLabels = new T.Group();
  const gardenLabels = new T.Group();
  scene.add(roomLabels, gardenLabels);

  const roomLabelElements = new Map();
  function buildLabels(currentLayout) {
    while (roomLabels.children.length) roomLabels.remove(roomLabels.children[0]);
    while (gardenLabels.children.length) gardenLabels.remove(gardenLabels.children[0]);
    roomLabelElements.clear();

    for (const room of currentLayout.rooms ?? []) {
      const tag = document.createElement('span');
      tag.className = 'model-label room';
      const title = document.createElement('span');
      title.className = 'label-name';
      title.textContent = room.name;
      const badge = document.createElement('span');
      badge.className = 'label-badge';
      badge.hidden = true;
      tag.append(title, badge);
      const label = new CSS2DObject(tag);
      label.position.set(room.at[0], model.house.position.y + 1.35, room.at[1]);
      roomLabels.add(label);
      roomLabelElements.set(room.name, { tag, title, badge });
    }

    gardenLabels.visible = false;
  }
  buildLabels(safeLayout);

  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .1, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = .09;
  controls.minZoom = .52;
  controls.maxZoom = 5;
  controls.maxPolarAngle = Math.PI / 2 - .025;
  controls.screenSpacePanning = true;

  let currentLayout = safeLayout;
  const getCameras = () => getLayoutCameras(currentLayout);
  const matchCamera = nameOrId => {
    const cams = getCameras();
    if (!nameOrId) return getDefaultCamera(currentLayout);
    const lower = String(nameOrId).toLowerCase();
    return cams.find(c => c.id === nameOrId)
      ?? cams.find(c => c.name.toLowerCase() === lower || c.id === `cam-${lower}`)
      ?? getDefaultCamera(currentLayout);
  };
  let activeCamera = matchCamera(defaultView);
  let view = activeCamera.id;
  const layerState = {
    roofs: Boolean(activeCamera.layers?.roofs),
    models: activeCamera.layers?.models !== false,
    labels: activeCamera.layers?.labels !== false,
    entityLabels: activeCamera.layers?.entityLabels !== false,
  };
  let lastWeather = 'sunny';
  let lastAtmosphereRoomLevel = 0;
  let entityLightOverrides = new Map();
  let entityStatesMap = {};
  let entitiesConnected = false;
  let frame = null;
  let lastFrame = null;
  let disposed = false;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  reducedMotion.addEventListener('change', render);
  const entityLabels = createEntityLabels({
    container: labelRenderer.domElement, model, camera,
    getProject: () => ({ layout: currentLayout, bindings: currentLayout.bindings ?? [] }),
    getStates: () => entityStatesMap, isConnected: () => entitiesConnected,
    onInspect: data => onEntityClick?.({ ...data, kind: 'model' }),
  });
  entityLabels.sync();

  function drawFrame(timestamp) {
    frame = null;
    if (disposed || document.hidden) return;
    const delta = lastFrame === null ? 0 : (timestamp - lastFrame) / 1000;
    lastFrame = timestamp;
    weatherEffects.update(delta);
    const activityAnimating = model.updateModelActivity(delta, { animate: !reducedMotion.matches });
    controls.update();
    renderScene(renderer, scene, camera);
    labelRenderer.render(scene, camera);
    entityLabels.update();
    if (weatherEffects.active || activityAnimating) render();
    else if (frame === null) lastFrame = null;
  }

  function render() {
    if (!disposed && frame === null && !document.hidden) {
      frame = requestAnimationFrame(drawFrame);
    }
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    const cam = activeCamera ?? getCameras()[0];
    const aspect = width / height;
    const span = getCameraSpan(cam, aspect);
    Object.assign(camera, { left: -span * aspect, right: span * aspect, top: span, bottom: -span });
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    labelRenderer.setSize(width, height);
    render();
  }

  function syncLayers() {
    model.setRoofsVisible(layerState.roofs);
    model.garden.visible = true;
    model.referencePlants.visible = !currentLayout.scratch && layerState.models;
    for (const obj of model.modelObjects) {
      obj.userData.modelsVisible = layerState.models;
      if (obj.parent !== model.referencePlants) obj.visible = layerState.models && (!obj.userData.roofMounted || layerState.roofs);
    }
    model.syncModelActivity();
    entityLabels.setVisible(layerState.entityLabels);
    const showLabels = layerState.labels;
    const showRoomLabels = showLabels && !model.roof.visible;
    roomLabels.visible = showRoomLabels;
    for (const label of roomLabels.children) {
      label.visible = showRoomLabels;
    }
    gardenLabels.visible = false;
    for (const label of gardenLabels.children) {
      label.visible = false;
    }
    renderer.shadowMap.needsUpdate = true;
    render();
  }

  function resetCamera() {
    const cam = activeCamera ?? getCameras()[0];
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

  function applyEffectiveLights() {
    model.setLights(lastAtmosphereRoomLevel);
    for (const [name, level] of entityLightOverrides.entries()) {
      const target = model.roomLights.get(name) ?? model.additionalLights.get(name);
      if (target) target.setLevel(Math.max(0, Math.min(1, level)));
    }
    model.setEntityStates(entityStatesMap);
    entityLabels.refreshStates();
    renderer.shadowMap.needsUpdate = true;
    render();
  }

  function setEntityStates(states = {}, { connected = true } = {}) {
    entityStatesMap = states ?? {};
    entitiesConnected = connected;
    applyEffectiveLights();
  }

  function setAtmosphere({
    hour = 12,
    weather = 'sunny',
    date = new Date(),
    lat = DEFAULT_COORDS.lat,
    lon = DEFAULT_COORDS.lon,
    season = 'auto',
    tzOffsetHours = undefined,
  } = {}) {
    if (weather !== lastWeather) {
      lastWeather = weather;
      weatherEffects.setWeather(weather);
    }
    const resolvedSeason = resolveSeason(season, date, lat);
    const atm = atmosphereAt(hour, weather, { date, lat, lon, season: resolvedSeason, tzOffsetHours });
    lastAtmosphereRoomLevel = atm.roomLightLevel;

    hemisphere.intensity = atm.hemisphereIntensity;
    hemisphere.color.copy(atm.hemisphereSkyColor);
    hemisphere.groundColor.copy(atm.hemisphereGroundColor);
    sun.intensity = atm.sunIntensity;
    sun.color.copy(atm.sunColor);
    sun.position.set(...atm.sunPosition);

    model.setSeason(resolvedSeason);
    weatherEffects.setSeason(resolvedSeason);
    container.style.setProperty('--sky-center', atm.skyCenter.getStyle());
    container.style.setProperty('--sky-edge', atm.skyEdge.getStyle());
    applyEffectiveLights();
    return { atmosphere: atm, resolvedSeason };
  }

  function setLightStates(overrides = {}) {
    entityLightOverrides = new Map(Object.entries(overrides));
    applyEffectiveLights();
  }

  function setRoomBadges(badges = {}) {
    for (const [roomName, { badge }] of roomLabelElements.entries()) {
      const text = badges[roomName];
      if (text) {
        badge.textContent = text;
        badge.hidden = false;
      } else {
        badge.textContent = '';
        badge.hidden = true;
      }
    }
  }

  function setGraphicStates({ delicaPresent = undefined } = {}) {
    if (typeof delicaPresent === 'boolean') {
      for (const { object, entry } of model.modelEntriesMap.values()) {
        if (entry.kind === 'delica') {
          object.visible = layerState.models && delicaPresent;
        }
      }
      renderer.shadowMap.needsUpdate = true;
      render();
    }
  }

  function setView(nextView) {
    const cam = matchCamera(nextView);
    if (!cam) return;
    activeCamera = cam;
    view = cam.id;
    layerState.roofs = Boolean(cam.layers?.roofs);
    layerState.models = cam.layers?.models !== false;
    layerState.labels = cam.layers?.labels !== false;
    layerState.entityLabels = cam.layers?.entityLabels !== false;
    syncLayers();
    resetCamera();
  }

  function setLayers(patch = {}) {
    if (typeof patch.roofs === 'boolean') layerState.roofs = patch.roofs;
    if (typeof patch.models === 'boolean') layerState.models = patch.models;
    if (typeof patch.labels === 'boolean') layerState.labels = patch.labels;
    if (typeof patch.entityLabels === 'boolean') layerState.entityLabels = patch.entityLabels;
    syncLayers();
  }

  function loadLayout(nextRawLayout) {
    currentLayout = nextRawLayout ? validateLayout(nextRawLayout) : createDefaultLayout();
    model.rebuildTerrain(currentLayout.terrainConfig ?? null);
    model.setScratchMode(currentLayout.scratch);
    model.setHouseElevation(currentLayout.houseElevation);
    model.rebuildStaticGeometry(currentLayout.staticGeometry);
    model.rebuildSurfaces(currentLayout.surfaces);
    model.rebuildOutbuildings(currentLayout.outbuildings ?? []);
    model.rebuildWalls(currentLayout.walls);
    model.rebuildLights(currentLayout.lights ?? []);
    model.rebuildModels(currentLayout.models ?? []);
    model.rebuildSlabs(currentLayout.slabs ?? []);
    model.rebuildCustomRoofs(currentLayout.roofs ?? []);
    buildLabels(currentLayout);
    entityLabels.sync();
    applyEffectiveLights();
    syncLayers();
  }

  // Click-to-inspect bound models & lights (read-only: never drags or edits)
  const ray = new T.Raycaster();
  const pointer = new T.Vector2();
  let downPos = null;
  const onPointerDown = event => {
    if ((!onLightClick && !onEntityClick) || event.button !== 0) return;
    downPos = [event.clientX, event.clientY];
  };
  const onPointerUp = event => {
    if ((!onLightClick && !onEntityClick) || !downPos) return;
    const dist = Math.hypot(event.clientX - downPos[0], event.clientY - downPos[1]);
    downPos = null;
    if (dist > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    );
    ray.setFromCamera(pointer, camera);

    const lightHits = ray.intersectObjects(model.lightObjects ?? [], false);
    if (lightHits.length && lightHits[0].object.userData?.lightId) {
      const lightId = lightHits[0].object.userData.lightId;
      const entry = (currentLayout.lights ?? []).find(l => l.id === lightId);
      if (entry) {
        if (entry.haEntityId && onEntityClick) {
          onEntityClick({ entityId: entry.haEntityId, name: entry.name, kind: 'light', clientX: event.clientX, clientY: event.clientY });
          return;
        }
        onLightClick?.(entry.name, entry.id);
        return;
      }
    }

    if (onEntityClick) {
      const visibleModels = (model.modelObjects ?? []).filter(o => o.visible);
      const modelHits = ray.intersectObjects(visibleModels, true);
      for (const hit of modelHits) {
        let obj = hit.object;
        while (obj) {
          if (obj.userData?.modelId) {
            const entry = (currentLayout.models ?? []).find(m => m.id === obj.userData.modelId);
            if (entry?.haEntityId) {
              onEntityClick({ entityId: entry.haEntityId, name: entry.name, kind: 'model', clientX: event.clientX, clientY: event.clientY });
              return;
            }
            break;
          }
          obj = obj.parent;
        }
      }
      onEntityClick(null);
    }
  };
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);

  controls.addEventListener('change', render);
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  const onVisibility = () => {
    if (document.hidden) {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      lastFrame = null;
    } else {
      render();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  syncLayers();
  resetCamera();

  return {
    get view() { return view; },
    get cameras() { return getCameras(); },
    get layout() { return currentLayout; },
    get layers() { return { ...layerState }; },
    get model() { return model; },
    setView,
    setLayers,
    setAtmosphere,
    setLightStates,
    setEntityStates,
    setRoomBadges,
    setGraphicStates,
    loadLayout,
    resetCamera,
    render,
    dispose() {
      disposed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotion.removeEventListener('change', render);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      weatherEffects.dispose();
      entityLabels.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      labelRenderer.domElement.remove();
    },
  };
}
