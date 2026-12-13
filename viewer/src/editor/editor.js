import * as T from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import {
  addLightToLayout,
  addModelToLayout,
  addOpeningToWall,
  addOutbuildingToLayout,
  addRoomLabelToLayout,
  addSlabToLayout,
  addSurfaceToLayout,
  addWallToLayout,
  computeOpeningOnWall,
  findNearestWall,
  findOpeningAtPoint,
  moveLightInLayout,
  moveModelInLayout,
  moveOpeningInLayout,
  moveOutbuildingInLayout,
  moveSurfaceInLayout,
  moveWallInLayout,
  projectPointToWall,
  removeElementFromLayout,
  removeOpeningFromLayout,
  resizeOutbuildingInLayout,
  snapFloorPoint,
  surfaceTextureMeta,
  updateLightInLayout,
  updateModelInLayout,
  updateOpeningInLayout,
  updateOutbuildingInLayout,
  updateRoofInLayout,
  updateRoomLabel,
  updateSlabInLayout,
  updateSurfaceTexture,
  updateWallInLayout,
} from './editor-state.js';
import { buildCatalogModel, disposeCatalogModel, getModelMeta } from '../models/model-catalog.js';
import { bushScaleForDrag, groundBush } from '../models/bushes.js';

export function createEditor({
  scene,
  camera,
  canvas,
  controls,
  model,
  roomLabels,
  history,
  getPlantObjects,
  getPlantPositions,
  onPreviewMovePlant,
  onCommitMovePlant,
  onDeletePlant,
  onLayoutChange,
  onStatusChange,
  onSelectionChange,
  onCalibratePoints,
  onRender,
}) {
  const overlay = new T.Group();
  overlay.name = 'Editor overlay';
  scene.add(overlay);

  const floorPlane = new T.Plane(new T.Vector3(0, 1, 0), -model.floorElevation);
  const ray = new T.Raycaster();
  const pointer = new T.Vector2();
  const planeHit = new T.Vector3();

  // Shared preview geometries/materials
  const cursorMat = new T.MeshBasicMaterial({ color: 0x263b2b, depthTest: false, transparent: true, opacity: 0.9 });
  const snapMat = new T.MeshBasicMaterial({ color: 0x2a7b4f, depthTest: false, transparent: true, opacity: 0.95 });
  const invalidMat = new T.MeshBasicMaterial({ color: 0xb83b3b, depthTest: false, transparent: true, opacity: 0.55 });
  const previewWallMat = new T.MeshStandardMaterial({
    color: 0x4f7d5b, transparent: true, opacity: 0.55, roughness: 0.7, depthWrite: false,
  });
  const previewOpeningMat = new T.MeshBasicMaterial({
    color: 0x2f8f5b, transparent: true, opacity: 0.55, depthTest: false,
  });
  const baseLineMat = new T.LineBasicMaterial({ color: 0x1d4d32, depthTest: false });
  const surfaceLineMat = new T.LineBasicMaterial({ color: 0x263b2b, depthTest: false });

  const cursorRing = new T.Mesh(new T.RingGeometry(0.11, 0.17, 24).rotateX(-Math.PI / 2), cursorMat);
  cursorRing.renderOrder = 10;
  cursorRing.visible = false;
  overlay.add(cursorRing);

  const startDot = new T.Mesh(new T.CircleGeometry(0.14, 24).rotateX(-Math.PI / 2), snapMat);
  startDot.renderOrder = 11;
  startDot.visible = false;
  overlay.add(startDot);

  const wallPreviewMesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), previewWallMat);
  wallPreviewMesh.renderOrder = 5;
  wallPreviewMesh.visible = false;
  overlay.add(wallPreviewMesh);

  const wallBaseLineGeo = new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()]);
  const wallBaseLine = new T.Line(wallBaseLineGeo, baseLineMat);
  wallBaseLine.renderOrder = 12;
  wallBaseLine.visible = false;
  overlay.add(wallBaseLine);

  const openingPreviewMesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), previewOpeningMat);
  openingPreviewMesh.renderOrder = 12;
  openingPreviewMesh.visible = false;
  overlay.add(openingPreviewMesh);

  const surfacePreviewGroup = new T.Group();
  overlay.add(surfacePreviewGroup);

  // Selection visuals & draggable handles
  const selectionGroup = new T.Group();
  overlay.add(selectionGroup);
  const handleMat = new T.MeshBasicMaterial({ color: 0xe68a00, depthTest: false });
  const selectionLineMat = new T.LineBasicMaterial({ color: 0xe68a00, depthTest: false });
  const selectionFillMat = new T.MeshBasicMaterial({
    color: 0xe68a00, transparent: true, opacity: 0.35, depthTest: false, side: T.DoubleSide,
  });

  const wallHandleA = new T.Mesh(new T.CircleGeometry(0.18, 24).rotateX(-Math.PI / 2), handleMat);
  wallHandleA.renderOrder = 15;
  wallHandleA.userData.wallHandle = 'a';
  wallHandleA.visible = false;
  selectionGroup.add(wallHandleA);

  const wallHandleB = new T.Mesh(new T.CircleGeometry(0.18, 24).rotateX(-Math.PI / 2), handleMat);
  wallHandleB.renderOrder = 15;
  wallHandleB.userData.wallHandle = 'b';
  wallHandleB.visible = false;
  selectionGroup.add(wallHandleB);

  const selectedWallLineGeo = new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()]);
  const selectedWallLine = new T.Line(selectedWallLineGeo, selectionLineMat);
  selectedWallLine.renderOrder = 14;
  selectedWallLine.visible = false;
  selectionGroup.add(selectedWallLine);

  const selectedOpeningBox = new T.Mesh(new T.BoxGeometry(1, 1, 1), selectionFillMat);
  selectedOpeningBox.renderOrder = 14;
  selectedOpeningBox.visible = false;
  selectionGroup.add(selectedOpeningBox);

  const selectedPlantRing = new T.Mesh(new T.RingGeometry(0.32, 0.44, 32).rotateX(-Math.PI / 2), handleMat);
  selectedPlantRing.renderOrder = 14;
  selectedPlantRing.visible = false;
  selectionGroup.add(selectedPlantRing);

  const selectedSurfaceGroup = new T.Group();
  selectionGroup.add(selectedSurfaceGroup);

  const selectedLightRing = new T.Mesh(new T.RingGeometry(0.18, 0.28, 24).rotateX(-Math.PI / 2), handleMat);
  selectedLightRing.renderOrder = 15;
  selectedLightRing.visible = false;
  selectionGroup.add(selectedLightRing);

  const obCornerHandles = ['nw', 'ne', 'se', 'sw'].map(corner => {
    const handle = new T.Mesh(new T.CircleGeometry(0.22, 20).rotateX(-Math.PI / 2), handleMat);
    handle.renderOrder = 15;
    handle.userData.obCorner = corner;
    handle.visible = false;
    selectionGroup.add(handle);
    return handle;
  });

  // 2D drafting snap grid
  const draftingGrid = new T.GridHelper(60, 60, 0x5c7263, 0xa8b5a6);
  draftingGrid.position.set(0, model.floorElevation + 0.015, 0);
  draftingGrid.visible = false;
  overlay.add(draftingGrid);

  // Tape measure visual
  const measureLineGeo = new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()]);
  const measureLine = new T.Line(measureLineGeo, new T.LineBasicMaterial({ color: 0xc0392b, depthTest: false }));
  measureLine.renderOrder = 16;
  measureLine.visible = false;
  overlay.add(measureLine);
  const measureTag = document.createElement('span');
  measureTag.className = 'model-label measure-label';
  const measureLabelObj = new CSS2DObject(measureTag);
  measureLabelObj.visible = false;
  overlay.add(measureLabelObj);

  let enabled = false;
  let tool = 'select'; // 'select' | 'add-wall' | 'add-doorway' | 'add-window' | 'add-surface' | 'add-slab' | 'add-room-label' | 'add-outbuilding' | 'add-light' | 'add-model' | 'measure' | 'calibrate-underlay' | 'delete'
  let wallExterior = false;
  let openingWidth = 0.9;
  let surfaceKind = 'paving';
  let slabFinish = 'wood';
  let newLightKind = 'ceiling';
  let newModelKind = 'bush';

  let wallStart = null;
  let wallStartBaseY = model.floorElevation;
  let surfacePoints = [];
  let hoveredTerrainPoint = null;
  let measureStart = null;
  let calibrateStart = null;
  let activeLabelDrag = null;
  let activeObjectDrag = null;
  let activeModelDraft = null;
  let selection = null;
  let editingRoomId = null;

  function setStatus(message) {
    onStatusChange?.(message);
  }

  function clearSelectedSurfaceVisual() {
    while (selectedSurfaceGroup.children.length) {
      const child = selectedSurfaceGroup.children.pop();
      if (child.geometry) child.geometry.dispose();
    }
  }

  function wallBaseElevation(wall) {
    if (wall?.outbuildingName) {
      const obGroup = model.garden.getObjectByName(wall.outbuildingName);
      if (obGroup) return obGroup.position.y + 0.06;
    }
    return Number.isFinite(wall?.baseY) ? wall.baseY : model.floorElevation;
  }

  function updateSelectionVisuals(overrideLayout = null) {
    wallHandleA.visible = false;
    wallHandleB.visible = false;
    selectedWallLine.visible = false;
    selectedOpeningBox.visible = false;
    selectedPlantRing.visible = false;
    selectedLightRing.visible = false;
    for (const h of obCornerHandles) h.visible = false;
    clearSelectedSurfaceVisual();

    if (!enabled || !selection) return;
    const layout = overrideLayout ?? history.current;

    if (selection.type === 'wall') {
      const wall = layout.walls.find(w => w.id === selection.id);
      if (!wall) { selection = null; return; }
      const y = wallBaseElevation(wall) + 0.04;
      wallHandleA.position.set(wall.a[0], y, wall.a[1]);
      wallHandleB.position.set(wall.b[0], y, wall.b[1]);
      wallHandleA.visible = true;
      wallHandleB.visible = true;
      const pos = selectedWallLineGeo.attributes.position;
      pos.setXYZ(0, wall.a[0], y, wall.a[1]);
      pos.setXYZ(1, wall.b[0], y, wall.b[1]);
      pos.needsUpdate = true;
      selectedWallLine.visible = true;
    } else if (selection.type === 'opening') {
      const wall = layout.walls.find(w => w.id === selection.wallId);
      const opening = wall?.openings.find(op => op.id === selection.id);
      if (!wall || !opening) { selection = null; return; }
      const wallBaseY = wallBaseElevation(wall);
      const x0 = T.MathUtils.lerp(wall.a[0], wall.b[0], opening.start);
      const z0 = T.MathUtils.lerp(wall.a[1], wall.b[1], opening.start);
      const x1 = T.MathUtils.lerp(wall.a[0], wall.b[0], opening.end);
      const z1 = T.MathUtils.lerp(wall.a[1], wall.b[1], opening.end);
      const span = Math.hypot(x1 - x0, z1 - z0);
      const depth = (wall.exterior ? 0.24 : 0.13) + 0.08;
      selectedOpeningBox.position.set(
        (x0 + x1) / 2,
        wallBaseY + (opening.sill + opening.head) / 2,
        (z0 + z1) / 2,
      );
      selectedOpeningBox.scale.set(Math.max(0.1, span), Math.max(0.1, opening.head - opening.sill), depth);
      selectedOpeningBox.rotation.y = -Math.atan2(wall.b[1] - wall.a[1], wall.b[0] - wall.a[0]);
      selectedOpeningBox.visible = true;
    } else if (selection.type === 'model') {
      const item = model.modelEntriesMap?.get(selection.id);
      if (!item) { selection = null; return; }
      const { x, z } = item.object.position;
      selectedPlantRing.position.set(x, model.siteGround(x, z) + 0.05, z);
      const meta = getModelMeta(item.entry.kind);
      const ringScale = Math.max(1, (meta.dragWidth ?? 1) * 0.55 * (item.entry.scale ?? 1));
      selectedPlantRing.scale.setScalar(ringScale);
      selectedPlantRing.visible = true;
    } else if (selection.type === 'surface') {
      const surface = layout.surfaces.find(s => s.id === selection.id);
      if (!surface) { selection = null; return; }
      const verts = surface.points.map(([x, z]) => new T.Vector3(x, model.siteGround(x, z) + 0.05, z));
      if (verts.length) verts.push(verts[0].clone());
      const geo = new T.BufferGeometry().setFromPoints(verts);
      const line = new T.Line(geo, selectionLineMat);
      line.renderOrder = 14;
      selectedSurfaceGroup.add(line);
    } else if (selection.type === 'outbuilding') {
      const ob = (layout.outbuildings ?? []).find(o => o.id === selection.id);
      if (!ob) { selection = null; return; }
      const [x0, z0, x1, z1] = ob.boundsWorld;
      const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
      const verts = corners.map(([x, z]) => new T.Vector3(x, model.siteGround(x, z) + 0.12, z));
      verts.push(verts[0].clone());
      const geo = new T.BufferGeometry().setFromPoints(verts);
      const line = new T.Line(geo, selectionLineMat);
      line.renderOrder = 14;
      selectedSurfaceGroup.add(line);
      corners.forEach(([x, z], i) => {
        obCornerHandles[i].position.set(x, model.siteGround(x, z) + 0.14, z);
        obCornerHandles[i].visible = true;
      });
    } else if (selection.type === 'light') {
      const lightObj = model.lightObjects.find(obj => obj.userData?.lightId === selection.id);
      if (!lightObj) { selection = null; return; }
      const worldPos = lightObj.getWorldPosition(new T.Vector3());
      selectedLightRing.position.set(worldPos.x, worldPos.y, worldPos.z);
      selectedLightRing.visible = true;
    }
  }

  function setSelection(nextSelection, statusMessage = null) {
    selection = nextSelection;
    updateSelectionVisuals();
    onSelectionChange?.(selection);
    if (statusMessage) setStatus(statusMessage);
    else if (!selection) setStatus(defaultStatusForTool());
    onRender();
  }

  function defaultStatusForTool() {
    if (!enabled) return '';
    switch (tool) {
      case 'select':
        return 'Click to select & drag walls, doorways, plants, surfaces, or room labels. Press Delete to remove selected.';
      case 'add-wall':
        return wallStart
          ? 'Click the floor to set the wall end (bottom edge). Press Esc to cancel.'
          : 'Click the floor to set the wall start (bottom edge). Hold Shift to disable snapping.';
      case 'add-doorway':
        return 'Click any wall to cut a doorway opening.';
      case 'add-window':
        return 'Click any wall to insert a window opening.';
      case 'add-surface': {
        const label = surfaceTextureMeta(surfaceKind).label;
        if (surfacePoints.length === 0) return `Click on the terrain to draw a ${label.toLowerCase()} surface polygon.`;
        if (surfacePoints.length < 3) return `${surfacePoints.length} point${surfacePoints.length === 1 ? '' : 's'} placed. Click at least ${3 - surfacePoints.length} more.`;
        return `${surfacePoints.length} points placed. Click the first point, double-click, or press Enter to finish.`;
      }
      case 'add-room-label':
        return 'Click the floor to place a new room label.';
      case 'add-outbuilding':
        return 'Click on the garden terrain to place a new shed / outbuilding.';
      case 'add-light':
        return `Click anywhere to place a ${newLightKind === 'floodlight' ? 'floodlight' : 'ceiling light'}.`;
      case 'add-model': {
        const meta = getModelMeta(newModelKind);
        return meta.scalable
          ? `Click to place ${meta.label}. Hold and drag to grow, release to place.`
          : `Click to place ${meta.label}.`;
      }
      case 'add-slab':
        if (surfacePoints.length === 0) return 'Click points to outline a floor / deck slab polygon.';
        if (surfacePoints.length < 3) return `${surfacePoints.length} slab point${surfacePoints.length === 1 ? '' : 's'} placed. Click at least ${3 - surfacePoints.length} more.`;
        return `${surfacePoints.length} slab points placed. Click the first point, double-click, or press Enter to finish.`;
      case 'measure':
        return measureStart ? 'Click second point to measure distance. Esc to clear.' : 'Click first point to measure distance.';
      case 'calibrate-underlay':
        return calibrateStart ? 'Click the second end of your known reference length.' : 'Click the first end of a known length on the reference image.';
      case 'delete':
        return 'Click a wall, doorway, shed, slab, roof, light, model, surface, or room label to delete it.';
      default:
        return '';
    }
  }

  function setRayFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    );
    ray.setFromCamera(pointer, camera);
  }

  // Always intersect the horizontal plane at the BOTTOM of walls (housePad + floorY).
  function raycastFloor(event, customY = null) {
    setRayFromEvent(event);
    const plane = customY != null
      ? new T.Plane(new T.Vector3(0, 1, 0), -customY)
      : floorPlane;
    const hit = ray.ray.intersectPlane(plane, planeHit);
    return hit ? [hit.x, hit.z] : null;
  }

  // Raycast the exact surface under the cursor (house floor, outbuilding slab, or terrain)
  // so wall clicks land precisely where the cursor points, at the bottom of the wall.
  function raycastWallBase(event, lockedBaseY = null) {
    if (lockedBaseY != null) {
      const pt = raycastFloor(event, lockedBaseY);
      return pt ? { point: pt, baseY: lockedBaseY, onHouseFloor: Math.abs(lockedBaseY - model.floorElevation) < 0.02 } : null;
    }
    setRayFromEvent(event);
    const targets = [model.terrain];
    if (model.houseFloor?.visible) targets.push(model.houseFloor);
    for (const slab of model.outbuildingSlabs ?? []) {
      if (slab.visible) targets.push(slab);
    }
    const hits = ray.intersectObjects(targets, false);
    if (hits.length) {
      const first = hits[0];
      const onHouseFloor = first.object === model.houseFloor;
      const baseY = onHouseFloor ? model.floorElevation : first.point.y;
      return { point: [first.point.x, first.point.z], baseY, onHouseFloor };
    }
    const fallback = raycastFloor(event);
    return fallback ? { point: fallback, baseY: model.floorElevation, onHouseFloor: true } : null;
  }

  function raycastTerrain(event) {
    setRayFromEvent(event);
    const hit = ray.intersectObject(model.terrain, false)[0];
    return hit ? [hit.point.x, hit.point.z] : null;
  }

  function modelPlacement(event, meta) {
    if (meta.roofMounted) {
      setRayFromEvent(event);
      const hit = ray.intersectObjects(model.roofObjects ?? [], true).find(({ object, face, normal }) => {
        for (let parent = object; parent; parent = parent.parent) {
          if (!parent.visible) return false;
        }
        const surfaceNormal = normal?.clone() ?? face?.normal.clone();
        return surfaceNormal && surfaceNormal.transformDirection(object.matrixWorld).y > 0.5;
      });
      if (hit) return { point: [hit.point.x, hit.point.z], surfaceOffset: hit.point.y - model.floorElevation };
    }
    const hit = meta.indoor ? raycastWallBase(event) : null;
    const point = hit?.point ?? raycastTerrain(event);
    return point ? { point, surfaceOffset: meta.defaultSurfaceOffset } : null;
  }

  function findWallTarget(event) {
    setRayFromEvent(event);
    const walls = history.current.walls;
    if (!walls.length) return null;

    // 1. Direct raycast against wall meshes tagged with wallId.
    const hits = ray.intersectObjects(model.wallObjects, false);
    for (const hit of hits) {
      const wallId = hit.object.userData?.wallId;
      if (!wallId) continue;
      const wall = walls.find(w => w.id === wallId);
      if (!wall) continue;
      const proj = projectPointToWall(wall, [hit.point.x, hit.point.z]);
      return { wall, ...proj };
    }

    // 2. Fallback: project floor-plane click to the nearest wall baseline.
    const floorPt = raycastFloor(event);
    if (!floorPt) return null;
    return findNearestWall(walls, floorPt, 0.48);
  }

  function clearPreviews() {
    cursorRing.visible = false;
    startDot.visible = false;
    wallPreviewMesh.visible = false;
    wallBaseLine.visible = false;
    openingPreviewMesh.visible = false;
    measureLine.visible = false;
    measureLabelObj.visible = false;
    clearSurfacePreview();
  }

  function clearSurfacePreview() {
    while (surfacePreviewGroup.children.length) {
      const child = surfacePreviewGroup.children.pop();
      if (child.geometry) child.geometry.dispose();
      if (child.material && child.material !== surfaceLineMat && child.material !== snapMat && child.material !== cursorMat) {
        child.material.dispose();
      }
    }
  }

  function updateSurfacePreview() {
    clearSurfacePreview();
    if (!enabled || (tool !== 'add-surface' && tool !== 'add-slab')) return;
    const pts = [...surfacePoints];
    if (hoveredTerrainPoint) pts.push(hoveredTerrainPoint);
    if (!pts.length) return;

    const lift = 0.05;
    // Draw placed vertex markers
    for (let i = 0; i < surfacePoints.length; i++) {
      const [x, z] = surfacePoints[i];
      const y = model.siteGround(x, z) + lift;
      const isFirst = i === 0;
      const geo = isFirst
        ? new T.RingGeometry(0.14, 0.24, 24).rotateX(-Math.PI / 2)
        : new T.CircleGeometry(0.12, 16).rotateX(-Math.PI / 2);
      const marker = new T.Mesh(geo, isFirst ? snapMat : cursorMat);
      marker.position.set(x, y, z);
      marker.renderOrder = 12;
      surfacePreviewGroup.add(marker);
    }

    // Draw outline
    if (pts.length >= 2) {
      const lineVerts = pts.map(([x, z]) => new T.Vector3(x, model.siteGround(x, z) + lift, z));
      if (surfacePoints.length >= 3) {
        const [fx, fz] = surfacePoints[0];
        lineVerts.push(new T.Vector3(fx, model.siteGround(fx, fz) + lift, fz));
      }
      const lineGeo = new T.BufferGeometry().setFromPoints(lineVerts);
      const line = new T.Line(lineGeo, surfaceLineMat);
      line.renderOrder = 11;
      surfacePreviewGroup.add(line);
    }

    // Draw translucent preview fill when >= 3 vertices
    if (pts.length >= 3) {
      const shape = new T.Shape(pts.map(([x, z]) => new T.Vector2(x, -z)));
      const shapeGeo = new T.ShapeGeometry(shape);
      shapeGeo.rotateX(-Math.PI / 2);
      const pos = shapeGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i);
        pos.setY(i, model.siteGround(x, z) + lift - 0.01);
      }
      shapeGeo.computeVertexNormals();
      const fillMat = new T.MeshBasicMaterial({
        color: surfaceTextureMeta(surfaceKind).color,
        transparent: true,
        opacity: 0.45,
        side: T.DoubleSide,
        depthWrite: false,
      });
      const fillMesh = new T.Mesh(shapeGeo, fillMat);
      fillMesh.renderOrder = 6;
      surfacePreviewGroup.add(fillMesh);
    }
  }

  function updateWallPreview(endPoint, snapped, baseY = model.floorElevation) {
    const yBase = baseY;
    cursorRing.position.set(endPoint[0], yBase + 0.025, endPoint[1]);
    cursorRing.material = snapped === 'endpoint' || snapped === 'wall' ? snapMat : cursorMat;
    cursorRing.visible = true;

    if (!wallStart) {
      startDot.visible = false;
      wallPreviewMesh.visible = false;
      wallBaseLine.visible = false;
      return;
    }

    startDot.position.set(wallStart[0], yBase + 0.03, wallStart[1]);
    startDot.visible = true;

    const dx = endPoint[0] - wallStart[0];
    const dz = endPoint[1] - wallStart[1];
    const len = Math.hypot(dx, dz);

    const posAttr = wallBaseLineGeo.attributes.position;
    posAttr.setXYZ(0, wallStart[0], yBase + 0.035, wallStart[1]);
    posAttr.setXYZ(1, endPoint[0], yBase + 0.035, endPoint[1]);
    posAttr.needsUpdate = true;
    wallBaseLine.visible = len > 0.01;

    if (len >= 0.05) {
      const depth = wallExterior ? 0.24 : 0.13;
      const height = model.wallHeight;
      // Preview wall rises UPWARD from the clicked floor/ground base (yBase to yBase + height).
      wallPreviewMesh.position.set(
        (wallStart[0] + endPoint[0]) / 2,
        yBase + height / 2,
        (wallStart[1] + endPoint[1]) / 2,
      );
      wallPreviewMesh.scale.set(len, height, depth);
      wallPreviewMesh.rotation.y = -Math.atan2(dz, dx);
      wallPreviewMesh.visible = true;
      setStatus(`Wall length: ${len.toFixed(1)} m. Click to place end (base). Esc to cancel.`);
    } else {
      wallPreviewMesh.visible = false;
    }
  }

  function updateOpeningPreview(event) {
    const target = findWallTarget(event);
    if (!target) {
      openingPreviewMesh.visible = false;
      setStatus(defaultStatusForTool());
      return;
    }
    const kind = tool === 'add-window' ? 'window' : 'door';
    const result = computeOpeningOnWall(target.wall, target.t, {
      kind,
      width: kind === 'window' ? Math.max(0.6, openingWidth) : openingWidth,
    });
    const { wall } = target;
    const depth = (wall.exterior ? 0.24 : 0.13) + 0.06;
    const angle = -Math.atan2(wall.b[1] - wall.a[1], wall.b[0] - wall.a[0]);
    if (result.error) {
      const [px, pz] = target.point;
      openingPreviewMesh.material = invalidMat;
      openingPreviewMesh.position.set(px, model.floorElevation + 1.0, pz);
      openingPreviewMesh.scale.set(0.4, 2.0, depth);
      openingPreviewMesh.rotation.y = angle;
      openingPreviewMesh.visible = true;
      setStatus(result.error);
      return;
    }
    const { start, end, sill, head } = result.opening;
    const wallBaseY = wallBaseElevation(wall);
    const x0 = T.MathUtils.lerp(wall.a[0], wall.b[0], start);
    const z0 = T.MathUtils.lerp(wall.a[1], wall.b[1], start);
    const x1 = T.MathUtils.lerp(wall.a[0], wall.b[0], end);
    const z1 = T.MathUtils.lerp(wall.a[1], wall.b[1], end);
    const span = Math.hypot(x1 - x0, z1 - z0);
    openingPreviewMesh.material = previewOpeningMat;
    openingPreviewMesh.position.set(
      (x0 + x1) / 2,
      wallBaseY + (sill + head) / 2,
      (z0 + z1) / 2,
    );
    openingPreviewMesh.scale.set(span, head - sill, depth);
    openingPreviewMesh.rotation.y = angle;
    openingPreviewMesh.visible = true;
    setStatus(`Click to place ${kind} (${span.toFixed(1)} m wide).`);
  }

  function finishSurface() {
    if (surfacePoints.length < 3) {
      setStatus('Add at least 3 points before finishing.');
      return false;
    }
    if (tool === 'add-slab') {
      const avgY = surfacePoints.reduce((s, [x, z]) => s + model.siteGround(x, z), 0) / surfacePoints.length;
      const res = addSlabToLayout(history.current, {
        points: surfacePoints,
        elevation: Number((avgY + 0.16).toFixed(2)),
        thickness: 0.16,
        finish: slabFinish,
      });
      if (res.error) {
        setStatus(res.error);
        return false;
      }
      surfacePoints = [];
      hoveredTerrainPoint = null;
      clearSurfacePreview();
      commitLayout(res.layout, 'slabs');
      setSelection({ type: 'slab', id: res.slab.id }, `Added ${res.slab.name}.`);
      return true;
    }
    const res = addSurfaceToLayout(history.current, { kind: surfaceKind, points: surfacePoints });
    if (res.error) {
      setStatus(res.error);
      return false;
    }
    surfacePoints = [];
    hoveredTerrainPoint = null;
    clearSurfacePreview();
    commitLayout(res.layout, 'surfaces');
    const label = surfaceTextureMeta(surfaceKind).label;
    setStatus(`Added ${label.toLowerCase()} surface.`);
    return true;
  }

  function cancelModelDraft() {
    if (!activeModelDraft) return;
    const current = activeModelDraft;
    activeModelDraft = null;
    try { if (canvas.hasPointerCapture(current.pointerId)) canvas.releasePointerCapture(current.pointerId); } catch {}
    overlay.remove(current.object);
    disposeCatalogModel(current.object);
    controls.enabled = true;
  }

  function cancelDraft() {
    cancelModelDraft();
    wallStart = null;
    measureStart = null;
    calibrateStart = null;
    surfacePoints = [];
    hoveredTerrainPoint = null;
    clearPreviews();
    setStatus(defaultStatusForTool());
    onRender();
  }

  function commitLayout(nextLayout, changed = 'all') {
    history.push(nextLayout);
    onLayoutChange(nextLayout, changed);
  }

  // ---- Room Labels (Editable & Moveable) ----
  function startInlineRoomEdit(roomId, tag, labelObj) {
    if (editingRoomId === roomId) return;
    editingRoomId = roomId;
    const room = history.current.rooms.find(r => r.id === roomId);
    if (!room) {
      editingRoomId = null;
      return;
    }

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'room-label-input';
    input.value = room.name;
    input.setAttribute('aria-label', 'Edit room label name');
    tag.textContent = '';
    tag.append(input);
    tag.classList.add('editing');
    input.focus();
    input.select();

    let finished = false;
    const finish = save => {
      if (finished) return;
      finished = true;
      editingRoomId = null;
      tag.classList.remove('editing');
      if (save) {
        const nextName = input.value.trim();
        if (nextName && nextName !== room.name) {
          const res = updateRoomLabel(history.current, roomId, { name: nextName });
          if (!res.error) {
            commitLayout(res.layout, 'rooms');
            setStatus(`Renamed room label to "${nextName}".`);
            return;
          }
        }
      }
      syncRoomLabels();
    };

    input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('pointerdown', e => e.stopPropagation());
    onRender();
  }

  function syncRoomLabels(focusRoomId = null) {
    while (roomLabels.children.length) {
      roomLabels.remove(roomLabels.children[0]);
    }
    const rooms = history.current.rooms;
    for (const room of rooms) {
      const tag = document.createElement('span');
      tag.className = `model-label room${enabled ? ' editable' : ''}`;
      tag.dataset.roomId = room.id;

      const textSpan = document.createElement('span');
      textSpan.className = 'room-label-text';
      textSpan.textContent = room.name;
      tag.append(textSpan);

      const label = new CSS2DObject(tag);
      label.position.set(room.at[0], model.house.position.y + 1.35, room.at[1]);
      label.userData.roomId = room.id;
      roomLabels.add(label);

      if (enabled) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'room-label-action';
        editBtn.title = 'Rename room label';
        editBtn.setAttribute('aria-label', `Rename ${room.name}`);
        editBtn.textContent = '✎';
        editBtn.addEventListener('pointerdown', e => e.stopPropagation());
        editBtn.addEventListener('click', e => {
          e.stopPropagation();
          startInlineRoomEdit(room.id, tag, label);
        });
        tag.append(editBtn);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'room-label-action danger';
        removeBtn.title = 'Delete room label';
        removeBtn.setAttribute('aria-label', `Delete ${room.name}`);
        removeBtn.textContent = '×';
        removeBtn.addEventListener('pointerdown', e => e.stopPropagation());
        removeBtn.addEventListener('click', e => {
          e.stopPropagation();
          const res = removeElementFromLayout(history.current, { type: 'room', id: room.id });
          if (!res.error) {
            commitLayout(res.layout, 'rooms');
            setStatus(`Removed room label "${room.name}".`);
          }
        });
        tag.append(removeBtn);

        tag.addEventListener('dblclick', e => {
          e.stopPropagation();
          startInlineRoomEdit(room.id, tag, label);
        });

        tag.addEventListener('pointerdown', e => {
          if (e.button !== 0 && e.pointerType !== 'touch') return;
          if (editingRoomId === room.id) return;
          e.stopPropagation();

          if (tool === 'delete') {
            const res = removeElementFromLayout(history.current, { type: 'room', id: room.id });
            if (!res.error) {
              commitLayout(res.layout, 'rooms');
              setStatus(`Removed room label "${room.name}".`);
            }
            return;
          }

          // Start dragging room label on the floor plane
          const startFloor = raycastFloor(e);
          if (!startFloor) return;
          activeLabelDrag = {
            roomId: room.id,
            pointerId: e.pointerId,
            startClientX: e.clientX,
            startClientY: e.clientY,
            offsetX: room.at[0] - startFloor[0],
            offsetZ: room.at[1] - startFloor[1],
            currentAt: [room.at[0], room.at[1]],
            moved: false,
            label,
            tag,
          };
          tag.classList.add('dragging');
          controls.enabled = false;
          try { tag.setPointerCapture(e.pointerId); } catch {}
        });

        tag.addEventListener('pointermove', e => {
          if (!activeLabelDrag || activeLabelDrag.pointerId !== e.pointerId) return;
          e.stopPropagation();
          const distPx = Math.hypot(e.clientX - activeLabelDrag.startClientX, e.clientY - activeLabelDrag.startClientY);
          if (distPx > 3) activeLabelDrag.moved = true;
          const pt = raycastFloor(e);
          if (!pt) return;
          const nx = pt[0] + activeLabelDrag.offsetX;
          const nz = pt[1] + activeLabelDrag.offsetZ;
          activeLabelDrag.currentAt = [nx, nz];
          activeLabelDrag.label.position.set(nx, model.house.position.y + 1.35, nz);
          onRender();
        });

        const endDrag = e => {
          if (!activeLabelDrag || activeLabelDrag.pointerId !== e.pointerId) return;
          e.stopPropagation();
          const drag = activeLabelDrag;
          activeLabelDrag = null;
          drag.tag.classList.remove('dragging');
          controls.enabled = true;
          try { if (drag.tag.hasPointerCapture(e.pointerId)) drag.tag.releasePointerCapture(e.pointerId); } catch {}
          if (drag.moved) {
            const res = updateRoomLabel(history.current, drag.roomId, { at: drag.currentAt });
            if (!res.error) {
              commitLayout(res.layout, 'rooms');
              setStatus(`Moved room label "${res.room.name}".`);
            }
          }
        };
        tag.addEventListener('pointerup', endDrag);
        tag.addEventListener('pointercancel', endDrag);
      }

      if (focusRoomId && room.id === focusRoomId) {
        queueMicrotask(() => startInlineRoomEdit(room.id, tag, label));
      }
    }
    onRender();
  }

  // ---- Hit Testing for Select & Delete ----
  function findModelTargetAtEvent(event) {
    const objs = (model.modelObjects ?? []).filter(obj => {
      let curr = obj;
      while (curr) {
        if (!curr.visible) return false;
        curr = curr.parent;
      }
      return true;
    });
    if (!objs.length) return null;
    setRayFromEvent(event);
    const hits = ray.intersectObjects(objs, true);
    for (const hit of hits) {
      let obj = hit.object;
      while (obj) {
        if (obj.userData?.modelId) {
          const entry = (history.current.models ?? []).find(m => m.id === obj.userData.modelId);
          if (entry) return { entry, object: model.modelEntriesMap.get(entry.id)?.object ?? obj };
        }
        obj = obj.parent;
      }
    }
    return null;
  }

  function findOpeningTarget(event) {
    setRayFromEvent(event);
    const walls = history.current.walls;
    // 1. Direct mesh hit on a frame/glazing mesh tagged with openingId
    const wallHits = ray.intersectObjects(model.wallObjects, false);
    for (const hit of wallHits) {
      const { wallId, openingId } = hit.object.userData ?? {};
      if (wallId && openingId) {
        const wall = walls.find(w => w.id === wallId);
        const opening = wall?.openings.find(op => op.id === openingId);
        if (wall && opening) return { wall, opening };
      }
    }
    // 2. Floor-plane hit inside an open doorway/window gap (essential for interior & shed doorways!)
    const elevations = [...new Set(walls.map(w => Math.round(wallBaseElevation(w) * 100) / 100))];
    for (const elev of elevations) {
      const floorPt = raycastFloor(event, elev);
      if (!floorPt) continue;
      const levelWalls = walls.filter(w => Math.abs(wallBaseElevation(w) - elev) < 0.05);
      const found = findOpeningAtPoint(levelWalls, floorPt, 0.38);
      if (found) return { wall: found.wall, opening: found.opening };
    }
    return null;
  }

  function findSelectableTarget(event) {
    setRayFromEvent(event);
    // 1. Selected wall bottom endpoint handles
    if (selection?.type === 'wall') {
      const handleHits = ray.intersectObjects([wallHandleA, wallHandleB].filter(h => h.visible), false);
      if (handleHits.length) {
        return { kind: 'wall-handle', wallId: selection.id, handle: handleHits[0].object.userData.wallHandle };
      }
    }
    // 1b. Selected outbuilding corner resize handles
    if (selection?.type === 'outbuilding') {
      const obHandleHits = ray.intersectObjects(obCornerHandles.filter(h => h.visible), false);
      if (obHandleHits.length) {
        return { kind: 'outbuilding-corner', outbuildingId: selection.id, corner: obHandleHits[0].object.userData.obCorner };
      }
    }

    // 2. Lights (bulbs & floodlight housings)
    const lightHits = ray.intersectObjects(model.lightObjects ?? [], false);
    if (lightHits.length && lightHits[0].object.userData?.lightId) {
      const light = (history.current.lights ?? []).find(l => l.id === lightHits[0].object.userData.lightId);
      if (light) return { kind: 'light', light, worldY: lightHits[0].point.y };
    }

    // 3. Placeable models (all plants, Delica, clothesline, etc.)
    const modelHit = findModelTargetAtEvent(event);
    if (modelHit) return { kind: 'model', entry: modelHit.entry, object: modelHit.object };

    // 4. Doorways & windows (frames or open gaps)
    const openingHit = findOpeningTarget(event);
    if (openingHit) return { kind: 'opening', wall: openingHit.wall, opening: openingHit.opening };

    // 5. Walls
    setRayFromEvent(event);
    const wallHits = ray.intersectObjects(model.wallObjects, false);
    if (wallHits.length && wallHits[0].object.userData?.wallId) {
      const wall = history.current.walls.find(w => w.id === wallHits[0].object.userData.wallId);
      if (wall) return { kind: 'wall', wall };
    }

    // 6. Outbuildings (Workshop, Rear shed, Garden shed, custom sheds)
    const obHits = ray.intersectObjects(model.outbuildingObjects ?? [], false);
    if (obHits.length && obHits[0].object.userData?.outbuildingId) {
      const ob = (history.current.outbuildings ?? []).find(o => o.id === obHits[0].object.userData.outbuildingId);
      if (ob) return { kind: 'outbuilding', outbuilding: ob };
    }

    // 6b. Custom roofs & slabs
    const roofHits = ray.intersectObjects(model.customRoofObjects ?? [], false);
    if (roofHits.length && roofHits[0].object.userData?.roofId) {
      const roof = (history.current.roofs ?? []).find(r => r.id === roofHits[0].object.userData.roofId);
      if (roof) return { kind: 'roof', roof };
    }
    const slabHits = ray.intersectObjects(model.slabObjects ?? [], false);
    if (slabHits.length && slabHits[0].object.userData?.slabId) {
      const slab = (history.current.slabs ?? []).find(s => s.id === slabHits[0].object.userData.slabId);
      if (slab) return { kind: 'slab', slab };
    }

    // 7. Surfaces
    const surfHits = ray.intersectObjects(model.surfaceObjects, false);
    if (surfHits.length && surfHits[0].object.userData?.surfaceId) {
      const surface = history.current.surfaces.find(s => s.id === surfHits[0].object.userData.surfaceId);
      if (surface) return { kind: 'surface', surface };
    }
    return null;
  }

  function deleteSelection() {
    if (!selection) return false;
    const current = selection;
    if (current.type === 'wall') {
      const res = removeElementFromLayout(history.current, { type: 'wall', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'walls');
        setSelection(null, 'Deleted selected wall.');
        return true;
      }
    } else if (current.type === 'opening') {
      const res = removeOpeningFromLayout(history.current, current.wallId, current.id);
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'walls');
        setSelection(null, 'Deleted selected opening.');
        return true;
      }
    } else if (current.type === 'model') {
      const res = removeElementFromLayout(history.current, { type: 'model', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'models');
        setSelection(null, 'Deleted selected model.');
        return true;
      }
    } else if (current.type === 'surface') {
      const res = removeElementFromLayout(history.current, { type: 'surface', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'surfaces');
        setSelection(null, 'Deleted selected surface.');
        return true;
      }
    } else if (current.type === 'outbuilding') {
      const res = removeElementFromLayout(history.current, { type: 'outbuilding', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'all');
        setSelection(null, 'Deleted selected outbuilding.');
        return true;
      }
    } else if (current.type === 'light') {
      const res = removeElementFromLayout(history.current, { type: 'light', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'lights');
        setSelection(null, 'Deleted selected light.');
        return true;
      }
    } else if (current.type === 'slab') {
      const res = removeElementFromLayout(history.current, { type: 'slab', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'slabs');
        setSelection(null, 'Deleted selected floor slab.');
        return true;
      }
    } else if (current.type === 'roof') {
      const res = removeElementFromLayout(history.current, { type: 'roof', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'roofs');
        setSelection(null, 'Deleted selected roof.');
        return true;
      }
    } else if (current.type === 'room') {
      const res = removeElementFromLayout(history.current, { type: 'room', id: current.id });
      if (!res.error) {
        selection = null;
        commitLayout(res.layout, 'rooms');
        setSelection(null, 'Deleted selected room label.');
        return true;
      }
    }
    return false;
  }

  // ---- Canvas Pointer Events ----
  function isDrawingToolActive() {
    return enabled && tool !== 'select';
  }

  canvas.addEventListener('pointermove', event => {
    if (!enabled || activeLabelDrag) return;

    // Active drag-to-grow for scalable model placement (e.g. plants)
    if (activeModelDraft && activeModelDraft.pointerId === event.pointerId) {
      event.stopImmediatePropagation();
      const pixels = Math.hypot(event.clientX - activeModelDraft.startClientX, event.clientY - activeModelDraft.startClientY);
      activeModelDraft.scale = bushScaleForDrag(pixels, activeModelDraft.metresPerPixel);
      activeModelDraft.object.scale.setScalar(activeModelDraft.scale);
      if (activeModelDraft.kind === 'bush' || activeModelDraft.kind === 'flowering-bush') {
        groundBush(activeModelDraft.object, model.siteGround);
      }
      setStatus(`Sizing ${getModelMeta(activeModelDraft.kind).label} (${activeModelDraft.scale.toFixed(1)}×). Release to place.`);
      onRender();
      return;
    }

    // Active drag in Select & Move mode
    if (activeObjectDrag && activeObjectDrag.pointerId === event.pointerId) {
      event.stopImmediatePropagation();
      const distPx = Math.hypot(event.clientX - activeObjectDrag.startClientX, event.clientY - activeObjectDrag.startClientY);
      if (distPx > 3) activeObjectDrag.moved = true;
      if (!activeObjectDrag.moved) return;

      if (activeObjectDrag.kind === 'wall-handle') {
        const wall = history.current.walls.find(w => w.id === activeObjectDrag.wallId);
        const floorPt = raycastFloor(event, wallBaseElevation(wall));
        if (!floorPt) return;
        const otherWalls = history.current.walls.filter(w => w.id !== activeObjectDrag.wallId);
        const anchor = activeObjectDrag.handle === 'a' ? activeObjectDrag.origB : activeObjectDrag.origA;
        const { point } = snapFloorPoint(floorPt, otherWalls, {
          orthogonalFrom: anchor,
          disableSnap: event.shiftKey,
        });
        const patch = activeObjectDrag.handle === 'a' ? { a: point, b: activeObjectDrag.origB } : { a: activeObjectDrag.origA, b: point };
        const res = moveWallInLayout(history.current, activeObjectDrag.wallId, patch);
        if (!res.error) {
          activeObjectDrag.previewLayout = res.layout;
          model.rebuildWalls(res.layout.walls);
          updateSelectionVisuals(res.layout);
          setStatus(`Resizing wall (${Math.hypot(patch.b[0] - patch.a[0], patch.b[1] - patch.a[1]).toFixed(1)} m). Release to apply.`);
          onRender();
        }
      } else if (activeObjectDrag.kind === 'wall') {
        const wall = history.current.walls.find(w => w.id === activeObjectDrag.wallId);
        const floorPt = raycastFloor(event, wallBaseElevation(wall));
        if (!floorPt) return;
        const dx = floorPt[0] - activeObjectDrag.startFloor[0];
        const dz = floorPt[1] - activeObjectDrag.startFloor[1];
        const snap = v => (event.shiftKey ? v : Math.round(v / 0.05) * 0.05);
        const sdx = snap(dx), sdz = snap(dz);
        const a = [activeObjectDrag.origA[0] + sdx, activeObjectDrag.origA[1] + sdz];
        const b = [activeObjectDrag.origB[0] + sdx, activeObjectDrag.origB[1] + sdz];
        const res = moveWallInLayout(history.current, activeObjectDrag.wallId, { a, b });
        if (!res.error) {
          activeObjectDrag.previewLayout = res.layout;
          model.rebuildWalls(res.layout.walls);
          updateSelectionVisuals(res.layout);
          setStatus('Moving wall. Release to place.');
          onRender();
        }
      } else if (activeObjectDrag.kind === 'opening') {
        const wall = history.current.walls.find(w => w.id === activeObjectDrag.wallId);
        if (!wall) return;
        const floorPt = raycastFloor(event, wallBaseElevation(wall));
        if (!floorPt) return;
        const proj = projectPointToWall(wall, floorPt);
        const res = moveOpeningInLayout(history.current, activeObjectDrag.wallId, activeObjectDrag.openingId, proj.t);
        if (!res.error) {
          activeObjectDrag.previewLayout = res.layout;
          model.rebuildWalls(res.layout.walls);
          updateSelectionVisuals(res.layout);
          setStatus('Sliding opening along wall. Release to place.');
          onRender();
        }
      } else if (activeObjectDrag.kind === 'model') {
        const terrainPt = raycastTerrain(event);
        if (!terrainPt) return;
        const nx = terrainPt[0] + activeObjectDrag.offsetX;
        const nz = terrainPt[1] + activeObjectDrag.offsetZ;
        activeObjectDrag.lastPos = [nx, nz];
        model.moveModelObject(activeObjectDrag.modelId, nx, nz);
        updateSelectionVisuals();
        setStatus(`Moving ${activeObjectDrag.label}. Release to place.`);
        onRender();
      } else if (activeObjectDrag.kind === 'surface') {
        const terrainPt = raycastTerrain(event);
        if (!terrainPt) return;
        const dx = terrainPt[0] - activeObjectDrag.startTerrain[0];
        const dz = terrainPt[1] - activeObjectDrag.startTerrain[1];
        const res = moveSurfaceInLayout(history.current, activeObjectDrag.surfaceId, dx, dz);
        if (!res.error) {
          activeObjectDrag.previewLayout = res.layout;
          model.rebuildSurfaces(res.layout.surfaces);
          updateSelectionVisuals(res.layout);
          setStatus('Moving surface. Release to place.');
          onRender();
        }
      } else if (activeObjectDrag.kind === 'outbuilding') {
        const terrainPt = raycastTerrain(event);
        if (!terrainPt) return;
        const snap = v => (event.shiftKey ? v : Math.round(v / 0.1) * 0.1);
        const dx = snap(terrainPt[0] - activeObjectDrag.startTerrain[0]);
        const dz = snap(terrainPt[1] - activeObjectDrag.startTerrain[1]);
        const res = moveOutbuildingInLayout(history.current, activeObjectDrag.outbuildingId, dx, dz);
        if (!res.error) {
          activeObjectDrag.previewLayout = res.layout;
          model.rebuildOutbuildings(res.layout.outbuildings);
          model.rebuildWalls(res.layout.walls);
          model.rebuildLights(res.layout.lights);
          updateSelectionVisuals(res.layout);
          setStatus(`Moving ${res.outbuilding.name}. Release to place.`);
          onRender();
        }
      } else if (activeObjectDrag.kind === 'outbuilding-corner') {
        const terrainPt = raycastTerrain(event);
        if (!terrainPt) return;
        const snap = v => (event.shiftKey ? v : Math.round(v / 0.1) * 0.1);
        const [x, z] = [snap(terrainPt[0]), snap(terrainPt[1])];
        let [x0, z0, x1, z1] = activeObjectDrag.origBounds;
        const c = activeObjectDrag.corner;
        if (c === 'nw') { x0 = x; z0 = z; }
        else if (c === 'ne') { x1 = x; z0 = z; }
        else if (c === 'se') { x1 = x; z1 = z; }
        else if (c === 'sw') { x0 = x; z1 = z; }
        const res = resizeOutbuildingInLayout(history.current, activeObjectDrag.outbuildingId, [x0, z0, x1, z1]);
        if (!res.error) {
          activeObjectDrag.previewLayout = res.layout;
          model.rebuildOutbuildings(res.layout.outbuildings);
          model.rebuildLights(res.layout.lights);
          updateSelectionVisuals(res.layout);
          const w = Math.abs(res.outbuilding.boundsWorld[2] - res.outbuilding.boundsWorld[0]);
          const d = Math.abs(res.outbuilding.boundsWorld[3] - res.outbuilding.boundsWorld[1]);
          setStatus(`Resizing ${res.outbuilding.name} (${w.toFixed(1)} m × ${d.toFixed(1)} m). Release to apply.`);
          onRender();
        }
      } else if (activeObjectDrag.kind === 'light') {
        const pt = raycastFloor(event, activeObjectDrag.planeY);
        if (!pt) return;
        const nx = pt[0] + activeObjectDrag.offsetX;
        const nz = pt[1] + activeObjectDrag.offsetZ;
        activeObjectDrag.lastPos = [nx, nz];
        // Move light group in place — never rebuild shadow-casting lights during drag!
        model.moveLightObject(activeObjectDrag.lightId, nx, nz);
        updateSelectionVisuals();
        setStatus(`Moving light "${activeObjectDrag.lightName}". Release to place.`);
        onRender();
      }
      return;
    }

    if (!isDrawingToolActive()) return;
    if (tool === 'add-wall') {
      const hit = raycastWallBase(event, wallStart ? wallStartBaseY : null);
      if (!hit) return;
      const { point, snapped } = snapFloorPoint(hit.point, history.current.walls, {
        orthogonalFrom: wallStart,
        disableSnap: event.shiftKey,
      });
      updateWallPreview(point, snapped, hit.baseY);
      onRender();
    } else if (tool === 'add-doorway' || tool === 'add-window') {
      updateOpeningPreview(event);
      onRender();
    } else if (tool === 'add-surface' || tool === 'add-slab') {
      const hit = tool === 'add-slab' ? raycastWallBase(event) : null;
      const terrainPt = hit ? hit.point : raycastTerrain(event);
      hoveredTerrainPoint = terrainPt;
      if (terrainPt) {
        cursorRing.position.set(terrainPt[0], model.siteGround(terrainPt[0], terrainPt[1]) + 0.04, terrainPt[1]);
        cursorRing.material = cursorMat;
        cursorRing.visible = true;
      } else {
        cursorRing.visible = false;
      }
      updateSurfacePreview();
      onRender();
    } else if (tool === 'measure' || tool === 'calibrate-underlay') {
      const hit = raycastWallBase(event);
      if (hit) {
        cursorRing.position.set(hit.point[0], hit.baseY + 0.05, hit.point[1]);
        cursorRing.material = snapMat;
        cursorRing.visible = true;
        const start = tool === 'measure' ? measureStart : calibrateStart;
        if (start) {
          const pos = measureLineGeo.attributes.position;
          pos.setXYZ(0, start.point[0], start.baseY + 0.06, start.point[1]);
          pos.setXYZ(1, hit.point[0], hit.baseY + 0.06, hit.point[1]);
          pos.needsUpdate = true;
          measureLine.visible = true;
          const dist = Math.hypot(hit.point[0] - start.point[0], hit.point[1] - start.point[1]);
          measureTag.textContent = `${dist.toFixed(1)} m`;
          measureLabelObj.position.set(
            (start.point[0] + hit.point[0]) / 2,
            Math.max(start.baseY, hit.baseY) + 0.25,
            (start.point[1] + hit.point[1]) / 2,
          );
          measureLabelObj.visible = true;
        }
        onRender();
      }
    } else if (tool === 'add-room-label') {
      const floorPt = raycastFloor(event);
      if (floorPt) {
        cursorRing.position.set(floorPt[0], model.floorElevation + 0.03, floorPt[1]);
        cursorRing.material = snapMat;
        cursorRing.visible = true;
        onRender();
      }
    } else if (tool === 'add-outbuilding') {
      const terrainPt = raycastTerrain(event);
      if (terrainPt) {
        cursorRing.position.set(terrainPt[0], model.siteGround(terrainPt[0], terrainPt[1]) + 0.05, terrainPt[1]);
        cursorRing.material = snapMat;
        cursorRing.visible = true;
        onRender();
      }
    } else if (tool === 'add-light') {
      const hit = raycastWallBase(event);
      if (hit) {
        cursorRing.position.set(hit.point[0], hit.baseY + 0.04, hit.point[1]);
        cursorRing.material = snapMat;
        cursorRing.visible = true;
        onRender();
      }
    } else if (tool === 'add-model') {
      const meta = getModelMeta(newModelKind);
      const placement = modelPlacement(event, meta);
      if (placement) {
        const [x, z] = placement.point;
        const y = meta.indoor ? model.floorElevation : model.siteGround(x, z);
        cursorRing.position.set(x, y + (placement.surfaceOffset ?? 0) + 0.05, z);
        cursorRing.material = snapMat;
        cursorRing.visible = true;
        onRender();
      }
    }
  }, true);

  function finishModelDraft(event, commit) {
    if (!activeModelDraft || activeModelDraft.pointerId !== event.pointerId) return;
    event.stopImmediatePropagation();
    const draft = activeModelDraft;
    activeModelDraft = null;
    controls.enabled = true;
    try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch {}
    overlay.remove(draft.object);
    disposeCatalogModel(draft.object);
    if (commit) {
      const res = addModelToLayout(history.current, {
        kind: draft.kind,
        x: draft.x,
        z: draft.z,
        scale: draft.scale,
        seed: draft.seed,
        surfaceOffset: draft.surfaceOffset,
      });
      if (!res.error) {
        commitLayout(res.layout, 'models');
        setSelection({ type: 'model', id: res.model.id }, `Placed ${res.model.name}.`);
      }
    }
    onRender();
  }

  function finishObjectDrag(event) {
    if (activeModelDraft && activeModelDraft.pointerId === event.pointerId) {
      finishModelDraft(event, event.type === 'pointerup');
      return;
    }
    if (!activeObjectDrag || activeObjectDrag.pointerId !== event.pointerId) return;
    event.stopImmediatePropagation();
    const drag = activeObjectDrag;
    activeObjectDrag = null;
    controls.enabled = true;
    try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch {}

    if (drag.moved) {
      if (drag.kind === 'model' && drag.lastPos) {
        const res = moveModelInLayout(history.current, drag.modelId, drag.lastPos[0], drag.lastPos[1]);
        if (!res.error) {
          // For Delica, rebuild once on release so wheel suspension & pitch match the new slope grade;
          // for plants & clothesline, in-place position is already exact!
          const changed = drag.modelKind === 'delica' ? 'models' : 'none';
          commitLayout(res.layout, changed);
          updateSelectionVisuals();
          setStatus(`Moved ${drag.label}.`);
        }
      } else if (drag.kind === 'light' && drag.lastPos) {
        const res = moveLightInLayout(history.current, drag.lightId, drag.lastPos);
        if (!res.error) {
          // Position already updated in place — save to history & localStorage without recreating GPU shadow maps!
          commitLayout(res.layout, 'none');
          updateSelectionVisuals();
          setStatus(`Moved light "${drag.lightName}".`);
        }
      } else if (drag.previewLayout) {
        const changed = drag.kind === 'surface' ? 'surfaces'
          : drag.kind === 'outbuilding' || drag.kind === 'outbuilding-corner' ? 'all'
            : 'walls';
        commitLayout(drag.previewLayout, changed);
        updateSelectionVisuals();
        const label = drag.kind === 'opening' ? 'opening'
          : drag.kind === 'surface' ? 'surface'
            : drag.kind === 'outbuilding' || drag.kind === 'outbuilding-corner' ? 'outbuilding'
              : 'wall';
        setStatus(`Updated ${label}.`);
      }
    }
    onRender();
  }

  canvas.addEventListener('pointerup', finishObjectDrag, true);
  canvas.addEventListener('pointercancel', finishObjectDrag, true);

  canvas.addEventListener('pointerdown', event => {
    if (!enabled || activeLabelDrag) return;
    if (event.button !== 0 && event.pointerType !== 'touch') return;
    if (!event.isPrimary) return;

    // Select & Move mode
    if (tool === 'select') {
      const hit = findSelectableTarget(event);
      if (!hit) {
        if (selection) setSelection(null);
        return; // Allow OrbitControls to orbit freely when clicking empty space.
      }
      event.stopImmediatePropagation();
      controls.enabled = false;
      try { canvas.setPointerCapture(event.pointerId); } catch {}

      if (hit.kind === 'wall-handle') {
        const wall = history.current.walls.find(w => w.id === hit.wallId);
        if (!wall) { controls.enabled = true; return; }
        activeObjectDrag = {
          kind: 'wall-handle',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          wallId: wall.id,
          handle: hit.handle,
          origA: [...wall.a],
          origB: [...wall.b],
          moved: false,
          previewLayout: null,
        };
      } else if (hit.kind === 'wall') {
        const floorPt = raycastFloor(event, wallBaseElevation(hit.wall));
        setSelection({ type: 'wall', id: hit.wall.id }, 'Wall selected. Drag wall or orange endpoints to move, or press Delete.');
        activeObjectDrag = {
          kind: 'wall',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          wallId: hit.wall.id,
          startFloor: floorPt ?? [...hit.wall.a],
          origA: [...hit.wall.a],
          origB: [...hit.wall.b],
          moved: false,
          previewLayout: null,
        };
      } else if (hit.kind === 'opening') {
        const label = hit.opening.kind === 'window' ? 'Window' : 'Doorway';
        setSelection(
          { type: 'opening', wallId: hit.wall.id, id: hit.opening.id },
          `${label} selected. Drag along the wall to move, or press Delete.`,
        );
        activeObjectDrag = {
          kind: 'opening',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          wallId: hit.wall.id,
          openingId: hit.opening.id,
          moved: false,
          previewLayout: null,
        };
      } else if (hit.kind === 'model') {
        const terrainPt = raycastTerrain(event);
        const entry = hit.entry;
        setSelection(
          { type: 'model', id: entry.id },
          `${entry.name} selected. Drag to move, adjust rotation/scale in panel, or press Delete.`,
        );
        activeObjectDrag = {
          kind: 'model',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          modelId: entry.id,
          modelKind: entry.kind,
          label: entry.name,
          offsetX: terrainPt ? entry.x - terrainPt[0] : 0,
          offsetZ: terrainPt ? entry.z - terrainPt[1] : 0,
          lastPos: [entry.x, entry.z],
          moved: false,
        };
      } else if (hit.kind === 'outbuilding-corner') {
        const ob = (history.current.outbuildings ?? []).find(o => o.id === hit.outbuildingId);
        if (!ob) { controls.enabled = true; return; }
        activeObjectDrag = {
          kind: 'outbuilding-corner',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          outbuildingId: ob.id,
          corner: hit.corner,
          origBounds: [...ob.boundsWorld],
          moved: false,
          previewLayout: null,
        };
      } else if (hit.kind === 'outbuilding') {
        const terrainPt = raycastTerrain(event);
        setSelection(
          { type: 'outbuilding', id: hit.outbuilding.id },
          `${hit.outbuilding.name} selected. Drag to move, drag orange corners to resize, or press Delete.`,
        );
        activeObjectDrag = {
          kind: 'outbuilding',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          outbuildingId: hit.outbuilding.id,
          startTerrain: terrainPt ?? [hit.outbuilding.boundsWorld[0], hit.outbuilding.boundsWorld[1]],
          moved: false,
          previewLayout: null,
        };
      } else if (hit.kind === 'light') {
        const planeY = hit.worldY ?? model.floorElevation + 2.4;
        const startPt = raycastFloor(event, planeY);
        setSelection(
          { type: 'light', id: hit.light.id },
          `Light "${hit.light.name}" selected. Drag to move, edit settings in panel, or press Delete.`,
        );
        activeObjectDrag = {
          kind: 'light',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          lightId: hit.light.id,
          lightName: hit.light.name,
          planeY,
          offsetX: startPt ? hit.light.at[0] - startPt[0] : 0,
          offsetZ: startPt ? hit.light.at[1] - startPt[1] : 0,
          lastPos: [...hit.light.at],
          moved: false,
        };
      } else if (hit.kind === 'roof') {
        controls.enabled = true;
        setSelection({ type: 'roof', id: hit.roof.id }, `${hit.roof.name} selected. Edit roof properties in the inspector or press Delete.`);
      } else if (hit.kind === 'slab') {
        controls.enabled = true;
        setSelection({ type: 'slab', id: hit.slab.id }, `${hit.slab.name} selected. Edit slab properties in the inspector or press Delete.`);
      } else if (hit.kind === 'surface') {
        const terrainPt = raycastTerrain(event);
        setSelection({ type: 'surface', id: hit.surface.id }, `Surface (${surfaceTextureMeta(hit.surface.kind).label}) selected. Drag to move, or press Delete.`);
        activeObjectDrag = {
          kind: 'surface',
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          surfaceId: hit.surface.id,
          startTerrain: terrainPt ?? [...hit.surface.points[0]],
          moved: false,
          previewLayout: null,
        };
      }
      return;
    }

    if (!isDrawingToolActive()) return;
    event.stopImmediatePropagation();

    if (tool === 'add-wall') {
      const hit = raycastWallBase(event, wallStart ? wallStartBaseY : null);
      if (!hit) return;
      const { point, snapped } = snapFloorPoint(hit.point, history.current.walls, {
        orthogonalFrom: wallStart,
        disableSnap: event.shiftKey,
      });
      if (!wallStart) {
        wallStart = point;
        wallStartBaseY = hit.baseY;
        updateWallPreview(point, snapped, wallStartBaseY);
        setStatus(defaultStatusForTool());
        onRender();
      } else {
        const isHouseFloor = Math.abs(wallStartBaseY - model.floorElevation) < 0.02;
        const res = addWallToLayout(history.current, {
          a: wallStart,
          b: point,
          exterior: wallExterior,
          baseY: isHouseFloor ? null : wallStartBaseY,
        });
        if (res.error) {
          setStatus(res.error);
          return;
        }
        wallStart = null;
        clearPreviews();
        commitLayout(res.layout, 'walls');
        setStatus(`Added ${wallExterior ? 'exterior' : 'interior'} wall.`);
      }
      return;
    }

    if (tool === 'add-doorway' || tool === 'add-window') {
      const target = findWallTarget(event);
      if (!target) {
        setStatus('Click directly on a wall to place an opening.');
        return;
      }
      const kind = tool === 'add-window' ? 'window' : 'door';
      const computed = computeOpeningOnWall(target.wall, target.t, {
        kind,
        width: kind === 'window' ? Math.max(0.6, openingWidth) : openingWidth,
      });
      if (computed.error) {
        setStatus(computed.error);
        return;
      }
      const res = addOpeningToWall(history.current, target.wall.id, computed.opening);
      if (res.error) {
        setStatus(res.error);
        return;
      }
      openingPreviewMesh.visible = false;
      commitLayout(res.layout, 'walls');
      setStatus(`Added ${kind === 'door' ? 'doorway' : 'window'} to wall.`);
      return;
    }

    if (tool === 'add-surface' || tool === 'add-slab') {
      const hit = tool === 'add-slab' ? raycastWallBase(event) : null;
      const terrainPt = hit ? hit.point : raycastTerrain(event);
      if (!terrainPt) {
        setStatus('Click on the ground to place polygon points.');
        return;
      }
      if (surfacePoints.length >= 3) {
        const [fx, fz] = surfacePoints[0];
        if (Math.hypot(terrainPt[0] - fx, terrainPt[1] - fz) < 0.55) {
          finishSurface();
          return;
        }
      }
      surfacePoints.push(terrainPt);
      updateSurfacePreview();
      setStatus(defaultStatusForTool());
      onRender();
      return;
    }

    if (tool === 'measure') {
      const hit = raycastWallBase(event);
      if (!hit) return;
      if (!measureStart) {
        measureStart = hit;
        setStatus(defaultStatusForTool());
      } else {
        const dist = Math.hypot(hit.point[0] - measureStart.point[0], hit.point[1] - measureStart.point[1]);
        const pos = measureLineGeo.attributes.position;
        pos.setXYZ(0, measureStart.point[0], measureStart.baseY + 0.06, measureStart.point[1]);
        pos.setXYZ(1, hit.point[0], hit.baseY + 0.06, hit.point[1]);
        pos.needsUpdate = true;
        measureLine.visible = true;
        measureTag.textContent = `${dist.toFixed(1)} m`;
        measureLabelObj.position.set(
          (measureStart.point[0] + hit.point[0]) / 2,
          Math.max(measureStart.baseY, hit.baseY) + 0.25,
          (measureStart.point[1] + hit.point[1]) / 2,
        );
        measureLabelObj.visible = true;
        setStatus(`Measured distance: ${dist.toFixed(1)} m. Click again to start a new measurement.`);
        measureStart = null;
      }
      onRender();
      return;
    }

    if (tool === 'calibrate-underlay') {
      const hit = raycastWallBase(event);
      if (!hit) return;
      if (!calibrateStart) {
        calibrateStart = hit;
        setStatus(defaultStatusForTool());
      } else {
        const p1 = calibrateStart.point;
        const p2 = hit.point;
        calibrateStart = null;
        measureLine.visible = false;
        measureLabelObj.visible = false;
        onCalibratePoints?.(p1, p2);
      }
      onRender();
      return;
    }

    if (tool === 'add-room-label') {
      const floorPt = raycastFloor(event);
      if (!floorPt) return;
      const res = addRoomLabelToLayout(history.current, { name: 'New room', at: floorPt });
      if (!res.error) {
        commitLayout(res.layout, 'rooms');
        syncRoomLabels(res.room.id);
        setStatus('Placed room label. Type a name and press Enter.');
      }
      return;
    }

    if (tool === 'add-outbuilding') {
      const terrainPt = raycastTerrain(event);
      if (!terrainPt) {
        setStatus('Click on the terrain to place a shed / outbuilding.');
        return;
      }
      const count = (history.current.outbuildings ?? []).length + 1;
      const res = addOutbuildingToLayout(history.current, {
        name: `Shed ${count}`,
        center: terrainPt,
      });
      if (!res.error) {
        commitLayout(res.layout, 'all');
        setSelection({ type: 'outbuilding', id: res.outbuilding.id }, `Placed ${res.outbuilding.name}. Switch to Select & move to drag or resize.`);
      }
      return;
    }

    if (tool === 'add-light') {
      const hit = raycastWallBase(event);
      if (!hit) return;
      const count = (history.current.lights ?? []).length + 1;
      const res = addLightToLayout(history.current, {
        name: `${newLightKind === 'floodlight' ? 'Floodlight' : 'Light'} ${count}`,
        kind: newLightKind,
        at: hit.point,
        parentKind: hit.onHouseFloor ? 'house' : 'garden',
        y: hit.onHouseFloor ? null : hit.baseY + 2.4,
        mode: 'on',
        brightness: 1,
      });
      if (!res.error) {
        commitLayout(res.layout, 'lights');
        setSelection({ type: 'light', id: res.light.id }, `Placed ${res.light.name}.`);
      }
      return;
    }

    if (tool === 'add-model') {
      const meta = getModelMeta(newModelKind);
      const placement = modelPlacement(event, meta);
      if (!placement) {
        setStatus('Click on the floor or ground to place this model.');
        return;
      }
      const terrainPt = placement.point;
      const surfaceOffset = placement.surfaceOffset;
      const seed = Math.floor(Math.random() * 0x100000000);
      if (meta.scalable) {
        const rect = canvas.getBoundingClientRect();
        const draftObj = buildCatalogModel({ kind: meta.id, x: terrainPt[0], z: terrainPt[1], scale: 1, seed }, model.siteGround, model.floorElevation);
        if (Number.isFinite(surfaceOffset)) draftObj.position.y += surfaceOffset;
        overlay.add(draftObj);
        controls.enabled = false;
        try { canvas.setPointerCapture(event.pointerId); } catch {}
        activeModelDraft = {
          pointerId: event.pointerId,
          kind: meta.id,
          x: terrainPt[0],
          z: terrainPt[1],
          seed,
          surfaceOffset,
          scale: 1,
          startClientX: event.clientX,
          startClientY: event.clientY,
          metresPerPixel: (camera.top - camera.bottom) / (rect.height * camera.zoom * (meta.dragWidth || 1)),
          object: draftObj,
        };
        onRender();
      } else {
        const res = addModelToLayout(history.current, { kind: meta.id, x: terrainPt[0], z: terrainPt[1], scale: 1, seed, surfaceOffset });
        if (!res.error) {
          commitLayout(res.layout, 'models');
          setSelection({ type: 'model', id: res.model.id }, `Placed ${res.model.name}.`);
        }
      }
      return;
    }

    if (tool === 'delete') {
      setRayFromEvent(event);
      const lightHits = ray.intersectObjects(model.lightObjects ?? [], false);
      if (lightHits.length && lightHits[0].object.userData?.lightId) {
        const res = removeElementFromLayout(history.current, { type: 'light', id: lightHits[0].object.userData.lightId });
        if (!res.error) {
          commitLayout(res.layout, 'lights');
          setSelection(null, 'Deleted light.');
        }
        return;
      }
      const modelHit = findModelTargetAtEvent(event);
      if (modelHit) {
        const res = removeElementFromLayout(history.current, { type: 'model', id: modelHit.entry.id });
        if (!res.error) {
          commitLayout(res.layout, 'models');
          setSelection(null, `Deleted ${modelHit.entry.name}.`);
        }
        return;
      }
      const openingHit = findOpeningTarget(event);
      if (openingHit) {
        const res = removeOpeningFromLayout(history.current, openingHit.wall.id, openingHit.opening.id);
        if (!res.error) {
          commitLayout(res.layout, 'walls');
          setSelection(null, `Deleted ${openingHit.opening.kind === 'window' ? 'window' : 'doorway'}.`);
        }
        return;
      }
      setRayFromEvent(event);
      const wallHits = ray.intersectObjects(model.wallObjects, false);
      if (wallHits.length && wallHits[0].object.userData?.wallId) {
        const wallId = wallHits[0].object.userData.wallId;
        const res = removeElementFromLayout(history.current, { type: 'wall', id: wallId });
        if (!res.error) {
          commitLayout(res.layout, 'walls');
          setSelection(null, 'Deleted wall.');
        }
        return;
      }
      const obHits = ray.intersectObjects(model.outbuildingObjects ?? [], false);
      if (obHits.length && obHits[0].object.userData?.outbuildingId) {
        const res = removeElementFromLayout(history.current, { type: 'outbuilding', id: obHits[0].object.userData.outbuildingId });
        if (!res.error) {
          commitLayout(res.layout, 'all');
          setSelection(null, 'Deleted outbuilding.');
        }
        return;
      }
      const surfHits = ray.intersectObjects(model.surfaceObjects, false);
      if (surfHits.length && surfHits[0].object.userData?.surfaceId) {
        const surfaceId = surfHits[0].object.userData.surfaceId;
        const res = removeElementFromLayout(history.current, { type: 'surface', id: surfaceId });
        if (!res.error) {
          commitLayout(res.layout, 'surfaces');
          setSelection(null, 'Deleted surface.');
        }
        return;
      }
      setStatus('No wall, doorway, shed, light, plant, or surface clicked.');
    }
  }, true);

  canvas.addEventListener('dblclick', event => {
    if (!enabled || (tool !== 'add-surface' && tool !== 'add-slab')) return;
    if (surfacePoints.length >= 3) {
      event.preventDefault();
      // Remove duplicate last vertex added by the second click of dblclick if very close
      const last = surfacePoints[surfacePoints.length - 1];
      const prev = surfacePoints[surfacePoints.length - 2];
      if (last && prev && Math.hypot(last[0] - prev[0], last[1] - prev[1]) < 0.25) {
        surfacePoints.pop();
      }
      finishSurface();
    }
  });

  document.addEventListener('keydown', event => {
    if (!enabled) return;
    if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.tagName === 'SELECT')) {
      return;
    }
    if (event.key === 'Escape') {
      if (wallStart || surfacePoints.length || measureStart || calibrateStart) {
        cancelDraft();
      } else if (selection) {
        setSelection(null);
      } else if (tool !== 'select') {
        setTool('select');
      }
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && tool === 'select' && selection) {
      event.preventDefault();
      deleteSelection();
    } else if (event.key === 'Backspace' && (tool === 'add-surface' || tool === 'add-slab') && surfacePoints.length) {
      event.preventDefault();
      surfacePoints.pop();
      updateSurfacePreview();
      setStatus(defaultStatusForTool());
      onRender();
    } else if (event.key === 'Enter' && (tool === 'add-surface' || tool === 'add-slab') && surfacePoints.length >= 3) {
      event.preventDefault();
      finishSurface();
    }
  });

  function setEnabled(active) {
    enabled = Boolean(active);
    if (!enabled) {
      cancelDraft();
      setSelection(null);
      tool = 'select';
    }
    syncRoomLabels();
    setStatus(defaultStatusForTool());
    onRender();
  }

  function setTool(nextTool) {
    cancelDraft();
    if (nextTool !== 'select') setSelection(null);
    tool = nextTool;
    setStatus(defaultStatusForTool());
    onRender();
  }

  return {
    get enabled() { return enabled; },
    get tool() { return tool; },
    get surfaceKind() { return surfaceKind; },
    get surfacePointCount() { return surfacePoints.length; },
    get selection() { return selection; },
    setEnabled,
    setTool,
    setSelection,
    deleteSelection,
    updateSelectionVisuals,
    setWallExterior(value) { wallExterior = Boolean(value); },
    setOpeningWidth(value) { openingWidth = Math.max(0.5, Math.min(2.4, Number(value) || 0.9)); },
    setNewLightKind(kind) {
      newLightKind = kind === 'floodlight' ? 'floodlight' : 'ceiling';
      if (tool === 'add-light') setStatus(defaultStatusForTool());
    },
    setNewModelKind(kind) {
      newModelKind = getModelMeta(kind).id;
      if (tool === 'add-model') setStatus(defaultStatusForTool());
    },
    updateSelectedModel(patch) {
      if (selection?.type !== 'model') return false;
      const res = updateModelInLayout(history.current, selection.id, patch);
      if (res.error) { setStatus(res.error); return false; }
      commitLayout(res.layout, 'models');
      updateSelectionVisuals();
      setStatus(`Updated ${res.model.name}.`);
      return true;
    },
    updateSelectedWall(patch) {
      if (selection?.type !== 'wall') return false;
      const res = updateWallInLayout(history.current, selection.id, patch);
      if (res.error) return false;
      commitLayout(res.layout, 'walls');
      updateSelectionVisuals();
      setStatus('Updated wall properties.');
      return true;
    },
    updateSelectedOpening(patch) {
      if (selection?.type !== 'opening') return false;
      const res = updateOpeningInLayout(history.current, selection.wallId, selection.id, patch);
      if (res.error) return false;
      commitLayout(res.layout, 'walls');
      updateSelectionVisuals();
      setStatus('Updated opening properties.');
      return true;
    },
    updateSelectedOutbuilding(patch) {
      if (selection?.type !== 'outbuilding') return false;
      const res = updateOutbuildingInLayout(history.current, selection.id, patch);
      if (res.error) return false;
      commitLayout(res.layout, 'all');
      updateSelectionVisuals();
      setStatus(`Updated ${res.outbuilding.name}.`);
      return true;
    },
    updateSelectedSurface(kind) {
      if (selection?.type !== 'surface') return false;
      const res = updateSurfaceTexture(history.current, selection.id, kind);
      if (res.error) return false;
      commitLayout(res.layout, 'surfaces');
      updateSelectionVisuals();
      setStatus(`Updated surface texture to ${surfaceTextureMeta(kind).label}.`);
      return true;
    },
    updateSelectedSlab(patch) {
      if (selection?.type !== 'slab') return false;
      const res = updateSlabInLayout(history.current, selection.id, patch);
      if (res.error) return false;
      commitLayout(res.layout, 'slabs');
      setStatus('Updated floor slab.');
      return true;
    },
    updateSelectedRoof(patch) {
      if (selection?.type !== 'roof') return false;
      const res = updateRoofInLayout(history.current, selection.id, patch);
      if (res.error) { setStatus(res.error); return false; }
      commitLayout(res.layout, 'roofs');
      updateSelectionVisuals();
      setStatus('Updated roof.');
      return true;
    },
    setSlabFinish(finish) { slabFinish = finish; },
    setGridVisible(visible) {
      draftingGrid.visible = Boolean(visible);
      onRender();
    },
    updateSelectedLight(patch) {
      if (selection?.type !== 'light') return false;
      const res = updateLightInLayout(history.current, selection.id, patch);
      if (res.error) return false;
      commitLayout(res.layout, 'lights');
      updateSelectionVisuals();
      setStatus(`Updated light "${res.light.name}".`);
      return true;
    },
    setSurfaceKind(kind) {
      surfaceKind = kind;
      updateSurfacePreview();
      setStatus(defaultStatusForTool());
      onRender();
    },
    finishSurface,
    cancelDraft,
    syncRoomLabels,
  };
}
