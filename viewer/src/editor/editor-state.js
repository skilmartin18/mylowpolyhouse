import { createDemoLayout } from '../projects/demo.js';
import { createFlatLotConfig, normalizeTerrainConfig } from '../scene/terrain-custom.js';
import { getModelMeta, isPlantModelKind } from '../models/model-catalog.js';
import { projectTargets } from '../../../shared/project-document.js';
import { migrateLegacySolarModels } from '../models/solar-models.js';
import { migrateHouseElevation, validateStaticGeometry } from '../../../shared/static-geometry.js';

const wallHeight = 2.7;

export const editorStorageKey = 'house-model.editor.v1';

export const SURFACE_TEXTURES = [
  { id: 'paving', label: 'Path / concrete', material: 'paving', color: 0xb5a798 },
  { id: 'paver', label: 'Stone pavers', material: 'paver', color: 0xb5a798, tile: [0.4, 0.8] },
  { id: 'lawn', label: 'Grass', material: 'lawn', color: 0x81965e },
  { id: 'planting', label: 'Mulch', material: 'planting', color: 0x786052 },
  { id: 'driveway', label: 'Driveway', material: 'driveway', color: 0xbab9af },
  { id: 'wood', label: 'Timber decking', material: 'wood', color: 0x8c644b, tile: [0.45, 0.45] },
  { id: 'verge', label: 'Verge grass', material: 'verge', color: 0xa5ad7a },
  { id: 'road', label: 'Road asphalt', material: 'road', color: 0x777e7b },
];

export const SURFACE_TYPES = SURFACE_TEXTURES;

const TEXTURE_ALIASES = {
  path: 'paving',
  grass: 'lawn',
  mulch: 'planting',
};

const TEXTURE_BY_ID = Object.fromEntries(SURFACE_TEXTURES.map(t => [t.id, t]));

let idCounter = 1;
export function nextId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;
}

export function normalizeSurfaceKind(kind) {
  const mapped = TEXTURE_ALIASES[kind] ?? kind;
  return TEXTURE_BY_ID[mapped] ? mapped : 'paving';
}

export function surfaceTextureMeta(kind) {
  return TEXTURE_BY_ID[normalizeSurfaceKind(kind)];
}

export function surfaceMaterial(kind) {
  return surfaceTextureMeta(kind).material;
}

export function cloneLayout(layout) {
  return structuredClone(layout);
}

function pruneDeletedTargetBindings(before, after) {
  if (!Array.isArray(after.bindings)) return after;
  const remaining = new Set(projectTargets(after).map(({ kind, object }) => `${kind}:${object.id}`));
  const removed = new Set(projectTargets(before)
    .map(({ kind, object }) => `${kind}:${object.id}`).filter(key => !remaining.has(key)));
  after.bindings = after.bindings.filter(binding => !removed.has(`${binding.target?.kind}:${binding.target?.objectId}`));
  return after;
}

export function defaultCameras() {
  return [
    {
      id: 'cam-inside',
      name: 'Inside',
      position: [15, 20, 22],
      target: [0, 0, 0],
      width: 24,
      height: 22,
      zoom: 1,
      absoluteY: false,
      layers: { roofs: false, models: true, labels: true },
    },
    {
      id: 'cam-exterior',
      name: 'Exterior',
      position: [20, 18, 24],
      target: [0, 0, 0],
      width: 30,
      height: 27,
      zoom: 1,
      absoluteY: false,
      layers: { roofs: true, models: true, labels: true },
    },
    {
      id: 'cam-garden',
      name: 'Garden',
      position: [-20, 18, -24],
      target: [0, 0, 0],
      width: 29,
      height: 27,
      zoom: 1,
      absoluteY: false,
      layers: { roofs: true, models: true, labels: true },
    },
  ];
}

export function getLayoutCameras(layout) {
  const cameras = (layout.cameras ?? []).filter(camera => camera.id !== 'cam-site');
  return cameras.length ? cameras : defaultCameras();
}

export function getDefaultCamera(layout) {
  const cameras = getLayoutCameras(layout);
  return cameras.find(camera => camera.id === layout.defaultCameraId) ?? cameras[0];
}

export function defaultAtmosphere() {
  return {
    timeAuto: true,
    hour: 12,
    dateAuto: true,
    date: null,
    season: 'auto',
    weather: 'auto',
    weatherEntityId: '',
  };
}

export function createDefaultLayout() {
  return createDemoLayout();
}

export function createScratchLayout(terrainConfig = null) {
  return {
    version: 1,
    scratch: true,
    solarModelsMigrated: true,
    terrainConfig: terrainConfig ?? createFlatLotConfig(),
    walls: [],
    rooms: [],
    surfaces: [],
    outbuildings: [],
    lights: [],
    models: [],
    slabs: [],
    roofs: [],
    cameras: defaultCameras(),
    atmosphere: defaultAtmosphere(),
  };
}

function isPoint2D(value) {
  return Array.isArray(value) && value.length === 2 &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

export function validateLayout(raw) {
  raw = migrateHouseElevation(raw);
  validateStaticGeometry(raw?.staticGeometry);
  if (!raw || typeof raw !== 'object') throw new Error('Invalid editor layout');
  if (raw.houseElevation !== undefined && !Number.isFinite(raw.houseElevation)) throw new Error('Invalid house elevation');
  if (!Array.isArray(raw.walls) || !Array.isArray(raw.rooms) || !Array.isArray(raw.surfaces)) {
    throw new Error('Editor layout is missing walls, rooms, or surfaces');
  }
  const walls = raw.walls.map((wall, i) => {
    if (!wall || !isPoint2D(wall.a) || !isPoint2D(wall.b)) {
      throw new Error(`Invalid wall at index ${i}`);
    }
    const openings = Array.isArray(wall.openings) ? wall.openings.map((op, oi) => {
      if (!op || !Number.isFinite(op.start) || !Number.isFinite(op.end) ||
        !Number.isFinite(op.sill) || !Number.isFinite(op.head) ||
        op.start < 0 || op.end > 1 || op.end <= op.start ||
        op.sill < 0 || op.head <= op.sill || op.head > (wall.height ?? wallHeight) + 1e-6) {
        throw new Error(`Invalid opening ${oi} on wall ${i}`);
      }
      return {
        id: typeof op.id === 'string' && op.id ? op.id : nextId('op'),
        start: op.start,
        end: op.end,
        sill: op.sill,
        head: Math.min(op.head, wall.height ?? wallHeight),
        kind: op.kind === 'window' || op.kind === 'slider' ? op.kind : 'door',
      };
    }).sort((a, b) => a.start - b.start) : [];
    return {
      id: typeof wall.id === 'string' && wall.id ? wall.id : nextId('wall'),
      ...(typeof wall.groupId === 'string' ? { groupId: wall.groupId } : {}),
      a: [wall.a[0], wall.a[1]],
      b: [wall.b[0], wall.b[1]],
      exterior: Boolean(wall.exterior),
      baseY: Number.isFinite(wall.baseY) ? wall.baseY : null,
      height: Number.isFinite(wall.height) && wall.height > 0.2 ? wall.height : wallHeight,
      ...(typeof wall.outbuildingName === 'string' ? { outbuildingName: wall.outbuildingName } : {}),
      isBackRoomPartition: Boolean(wall.isBackRoomPartition),
      openings,
    };
  });
  const rooms = raw.rooms.map((room, i) => {
    if (!room || typeof room.name !== 'string' || !isPoint2D(room.at)) {
      throw new Error(`Invalid room at index ${i}`);
    }
    return {
      id: typeof room.id === 'string' && room.id ? room.id : nextId('room'),
      name: room.name.trim() || 'Room',
      at: [room.at[0], room.at[1]],
    };
  });
  const surfaces = raw.surfaces.map((surface, i) => {
    if (!surface || !Array.isArray(surface.points) || surface.points.length < 3 ||
      !surface.points.every(isPoint2D)) {
      throw new Error(`Invalid surface at index ${i}`);
    }
    const kind = normalizeSurfaceKind(surface.kind);
    return {
      id: typeof surface.id === 'string' && surface.id ? surface.id : nextId('surf'),
      kind,
      name: typeof surface.name === 'string' ? surface.name : '',
      points: surface.points.map(([x, z]) => [x, z]),
      custom: Boolean(surface.custom),
      layer: surface.layer === 'bed' ? 'bed' : 'surface',
    };
  });
  const outbuildings = Array.isArray(raw.outbuildings)
    ? raw.outbuildings.map((ob, i) => {
        if (!ob || !Array.isArray(ob.boundsWorld) || ob.boundsWorld.length !== 4 || !ob.boundsWorld.every(Number.isFinite)) {
          throw new Error(`Invalid outbuilding at index ${i}`);
        }
        // Auto-migrate legacy hardcoded shed backRoom into a real editable wall in walls[]
        if (ob.backRoom && !walls.some(w => w.outbuildingName === ob.name && w.isBackRoomPartition)) {
          const [x0, z0, x1, z1] = ob.boundsWorld;
          const halfWall = 0.065;
          const zAt = z0 + (z1 - z0) * (ob.backRoom.atFrac ?? 0.35);
          const a = [x0 + halfWall, zAt];
          const b = [x1 - halfWall, zAt];
          const xJamb = x0 + (x1 - x0) * (ob.backRoom.jambFrac ?? 0.78);
          const doorStart = Math.max(0.05, Math.min(0.95, (xJamb - a[0]) / Math.max(0.2, b[0] - a[0])));
          walls.push({
            id: nextId('wall'),
            a,
            b,
            exterior: false,
            baseY: null,
            height: Number.isFinite(ob.height) && ob.height > 0.5 ? ob.height : 2.35,
            outbuildingName: ob.name,
            isBackRoomPartition: true,
            openings: [{ id: nextId('op'), start: doorStart, end: 1, sill: 0, head: 2.02, kind: 'door' }],
          });
        }
        return {
          id: typeof ob.id === 'string' && ob.id ? ob.id : nextId('outbuilding'),
          name: typeof ob.name === 'string' && ob.name.trim() ? ob.name.trim() : `Shed ${i + 1}`,
          boundsWorld: [...ob.boundsWorld],
          height: Number.isFinite(ob.height) && ob.height > 0.5 ? ob.height : 2.2,
          rise: Number.isFinite(ob.rise) && ob.rise >= 0 ? ob.rise : 0.45,
          finish: typeof ob.finish === 'string' ? ob.finish : 'metal',
          front: ['street', 'rear', 'left', 'right'].includes(ob.front) ? ob.front : 'street',
          ridgeAxis: ob.ridgeAxis === 'x' ? 'x' : 'z',
          openings: Array.isArray(ob.openings) ? ob.openings.map(op => ({ ...op })) : null,
          backRoom: null,
          deck: Array.isArray(ob.deck) ? ob.deck.map(([x, z]) => [x, z]) : null,
          isRearShed: Boolean(ob.isRearShed),
        };
      })
    : [];

  const lights = Array.isArray(raw.lights)
    ? raw.lights.map((light, i) => {
        if (!light || !isPoint2D(light.at)) {
          throw new Error(`Invalid light at index ${i}`);
        }
        return {
          id: typeof light.id === 'string' && light.id ? light.id : nextId('light'),
          name: typeof light.name === 'string' && light.name.trim() ? light.name.trim() : `Light ${i + 1}`,
          kind: light.kind === 'floodlight' ? 'floodlight' : 'ceiling',
          at: [light.at[0], light.at[1]],
          y: Number.isFinite(light.y) ? light.y : null,
          parentKind: ['house', 'garden', 'pergola', 'outbuilding'].includes(light.parentKind) ? light.parentKind : 'garden',
          parentName: typeof light.parentName === 'string' ? light.parentName : null,
          target: Array.isArray(light.target) && light.target.length === 3 && light.target.every(Number.isFinite) ? [...light.target] : null,
          mode: ['auto', 'on', 'off'].includes(light.mode) ? light.mode : 'auto',
          brightness: Number.isFinite(light.brightness) ? Math.max(0, Math.min(1, light.brightness)) : 1,
          isRoomLight: Boolean(light.isRoomLight),
          haEntityId: typeof light.haEntityId === 'string' ? light.haEntityId.trim() : '',
        };
      })
    : [];

  const models = Array.isArray(raw.models)
    ? raw.models.map((entry, i) => {
        if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.z)) {
          throw new Error(`Invalid model at index ${i}`);
        }
        const meta = getModelMeta(entry.kind);
        return {
          id: typeof entry.id === 'string' && entry.id ? entry.id : nextId('model'),
          kind: typeof entry.kind === 'string' && entry.kind.startsWith('custom-') ? entry.kind : meta.id,
          name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : meta.label,
          x: entry.x,
          z: entry.z,
          scale: Number.isFinite(entry.scale) ? Math.max(0.5, Math.min(4, entry.scale)) : 1,
          seed: Number.isInteger(entry.seed) && entry.seed >= 0 ? entry.seed : 1,
          rotation: Number.isFinite(entry.rotation) ? entry.rotation : 0,
          ...(Number.isFinite(entry.surfaceOffset) ? { surfaceOffset: entry.surfaceOffset } : {}),
          referencePlant: Boolean(entry.referencePlant && isPlantModelKind(meta.id)),
          haEntityId: typeof entry.haEntityId === 'string' ? entry.haEntityId.trim() : '',
        };
      })
    : [];

  const slabs = Array.isArray(raw.slabs)
    ? raw.slabs.filter(s => s && Array.isArray(s.points) && s.points.length >= 3 && s.points.every(isPoint2D)).map((s, i) => ({
        id: typeof s.id === 'string' && s.id ? s.id : nextId('slab'),
        name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `Slab ${i + 1}`,
        points: s.points.map(([x, z]) => [x, z]),
        elevation: Number.isFinite(s.elevation) ? s.elevation : 0.16,
        thickness: Number.isFinite(s.thickness) && s.thickness > 0.02 ? s.thickness : 0.16,
        finish: ['floor', 'wood', 'paving', 'paver', 'driveway'].includes(s.finish) ? s.finish : 'wood',
      }))
    : [];

  const roofs = Array.isArray(raw.roofs)
    ? raw.roofs.map((r, i) => {
      if (!r || !Array.isArray(r.boundsWorld) || r.boundsWorld.length !== 4 ||
          !r.boundsWorld.every(Number.isFinite) || r.boundsWorld[2] - r.boundsWorld[0] < 0.2 ||
          r.boundsWorld[3] - r.boundsWorld[1] < 0.2) throw new Error(`Invalid roof bounds at index ${i}`);
      return {
        id: typeof r.id === 'string' && r.id ? r.id : nextId('roof'),
        name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : `Roof ${i + 1}`,
        boundsWorld: [...r.boundsWorld],
        style: ['hip', 'gable', 'flat'].includes(r.style) ? r.style : 'hip',
        baseY: Number.isFinite(r.baseY) ? r.baseY : wallHeight + 0.16,
        rise: r.style === 'flat' ? 0 : Number.isFinite(r.rise) && r.rise >= 0 ? r.rise : 1.4,
        overhang: Number.isFinite(r.overhang) && r.overhang >= 0 ? r.overhang : 0.35,
        ridgeAxis: r.ridgeAxis === 'x' ? 'x' : 'z',
        material: ['houseTile', 'roof', 'metal'].includes(r.material) ? r.material : 'houseTile',
        ...(Array.isArray(r.wallIds) ? { wallIds: r.wallIds.filter(id => typeof id === 'string') } : {}),
        ...(typeof r.groupId === 'string' ? { groupId: r.groupId } : {}),
      };
    })
    : [];

  const terrainConfig = raw.terrainConfig !== undefined && raw.terrainConfig !== null
    ? normalizeTerrainConfig(raw.terrainConfig)
    : null;

  const isPoint3D = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  const cameras = Array.isArray(raw.cameras) && raw.cameras.length
    ? raw.cameras.filter(c => c && c.id !== 'cam-site' && isPoint3D(c.position) && isPoint3D(c.target)).map((c, i) => {
        return {
          id: typeof c.id === 'string' && c.id ? c.id : nextId('cam'),
          name: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : `Camera ${i + 1}`,
          position: [c.position[0], c.position[1], c.position[2]],
          target: [c.target[0], c.target[1], c.target[2]],
          width: Number.isFinite(c.width) && c.width > 1 ? c.width : 28,
          height: Number.isFinite(c.height) && c.height > 1 ? c.height : 26,
          zoom: Number.isFinite(c.zoom) && c.zoom > 0.1 ? c.zoom : 1,
          absoluteY: c.absoluteY !== false,
          layers: {
            roofs: Boolean(c.layers?.roofs),
            models: c.layers?.models !== false,
            labels: c.layers?.labels !== false,
            entityLabels: c.layers?.entityLabels !== false,
          },
        };
      })
    : defaultCameras();

  const normalizedCameras = cameras.length ? cameras : defaultCameras();
  const rawAtm = raw.atmosphere && typeof raw.atmosphere === 'object' ? raw.atmosphere : {};
  const atmosphere = {
    ...cloneLayout(rawAtm),
    timeAuto: rawAtm.timeAuto !== false,
    hour: Number.isFinite(rawAtm.hour) ? Math.max(0, Math.min(24, rawAtm.hour)) : 12,
    dateAuto: rawAtm.dateAuto !== false,
    date: typeof rawAtm.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawAtm.date) ? rawAtm.date : null,
    season: ['auto', 'summer', 'autumn', 'winter', 'spring'].includes(rawAtm.season) ? rawAtm.season : 'auto',
    weather: ['auto', 'sunny', 'cloudy', 'light-rain', 'heavy-rain', 'storm'].includes(rawAtm.weather) ? rawAtm.weather : 'auto',
    weatherEntityId: typeof rawAtm.weatherEntityId === 'string' && rawAtm.weatherEntityId.trim()
      ? rawAtm.weatherEntityId.trim()
      : '',
  };

  return migrateLegacySolarModels({
    ...cloneLayout(raw),
    version: 1,
    scratch: Boolean(raw.scratch),
    terrainConfig,
    walls,
    rooms,
    surfaces,
    outbuildings,
    lights,
    models,
    slabs,
    roofs,
    cameras: normalizedCameras,
    defaultCameraId: getDefaultCamera({ cameras: normalizedCameras, defaultCameraId: raw.defaultCameraId }).id,
    atmosphere,
  });
}

export function loadEditorLayout(storage) {
  const saved = storage?.getItem(editorStorageKey);
  if (saved == null) return { layout: createDefaultLayout(), fromStorage: false };
  const parsed = JSON.parse(saved);
  return { layout: validateLayout(parsed), fromStorage: true };
}

export function saveEditorLayout(storage, layout) {
  storage.setItem(editorStorageKey, JSON.stringify(layout));
}

export function clearEditorLayout(storage) {
  storage.removeItem(editorStorageKey);
}

export function wallLength(wall) {
  return Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
}

export function projectPointToWall(wall, [px, pz]) {
  const dx = wall.b[0] - wall.a[0];
  const dz = wall.b[1] - wall.a[1];
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-10) {
    return { t: 0, point: [wall.a[0], wall.a[1]], distance: Math.hypot(px - wall.a[0], pz - wall.a[1]), length: 0 };
  }
  const length = Math.sqrt(lenSq);
  const t = Math.max(0, Math.min(1, ((px - wall.a[0]) * dx + (pz - wall.a[1]) * dz) / lenSq));
  const cx = wall.a[0] + dx * t;
  const cz = wall.a[1] + dz * t;
  return { t, point: [cx, cz], distance: Math.hypot(px - cx, pz - cz), length };
}

export function findNearestWall(walls, point, maxDistance = 0.5) {
  let best = null;
  for (const wall of walls) {
    const hit = projectPointToWall(wall, point);
    if (hit.distance <= maxDistance && (!best || hit.distance < best.distance)) {
      best = { wall, ...hit };
    }
  }
  return best;
}

export function snapFloorPoint(point, walls, {
  snapRadius = 0.3,
  gridStep = 0.05,
  orthogonalFrom = null,
  disableSnap = false,
} = {}) {
  let [x, z] = point;
  if (disableSnap) return { point: [x, z], snapped: null };

  // 1. Snap to existing wall bottom endpoints first.
  let bestEndpoint = null;
  for (const wall of walls) {
    for (const endpoint of [wall.a, wall.b]) {
      const dist = Math.hypot(x - endpoint[0], z - endpoint[1]);
      if (dist <= snapRadius && (!bestEndpoint || dist < bestEndpoint.dist)) {
        bestEndpoint = { point: [endpoint[0], endpoint[1]], dist };
      }
    }
  }
  if (bestEndpoint) return { point: bestEndpoint.point, snapped: 'endpoint' };

  // 2. Snap to existing wall bottom baselines (T-junctions).
  const nearestWall = findNearestWall(walls, [x, z], snapRadius * 0.85);
  if (nearestWall) {
    return { point: nearestWall.point, snapped: 'wall' };
  }

  // 3. Orthogonal snap relative to wall start point when near X or Z axis.
  if (orthogonalFrom) {
    const dx = x - orthogonalFrom[0];
    const dz = z - orthogonalFrom[1];
    const len = Math.hypot(dx, dz);
    if (len > 0.15) {
      const angle = Math.abs(Math.atan2(Math.abs(dz), Math.abs(dx)));
      if (angle < 0.14) z = orthogonalFrom[1];
      else if (Math.abs(angle - Math.PI / 2) < 0.14) x = orthogonalFrom[0];
    }
  }

  if (gridStep > 0) {
    x = Math.round(x / gridStep) * gridStep;
    z = Math.round(z / gridStep) * gridStep;
  }
  return { point: [x, z], snapped: 'grid' };
}

export function computeOpeningOnWall(wall, t, {
  kind = 'door',
  width = kind === 'window' ? 1.1 : 0.9,
  sill = kind === 'window' ? 0.85 : 0,
  head = kind === 'window' ? 2.1 : 2.04,
  minWidth = kind === 'window' ? 0.35 : 0.5,
  edgeMargin = 0.08,
  gapBetween = 0.08,
} = {}) {
  const length = wallLength(wall);
  if (length < minWidth + edgeMargin * 2) {
    return { error: 'Wall is too short for this opening.' };
  }
  const marginFrac = Math.min(edgeMargin / length, 0.2);
  const gapFrac = gapBetween / length;
  const sorted = [...wall.openings].sort((a, b) => a.start - b.start);

  // Build list of available free intervals along [marginFrac, 1 - marginFrac].
  const intervals = [];
  let cursor = marginFrac;
  for (const op of sorted) {
    const endFree = op.start - gapFrac;
    if (endFree > cursor) intervals.push([cursor, endFree]);
    cursor = Math.max(cursor, op.end + gapFrac);
  }
  if (1 - marginFrac > cursor) intervals.push([cursor, 1 - marginFrac]);

  const clampedT = Math.max(marginFrac, Math.min(1 - marginFrac, t));
  const minFrac = minWidth / length;
  const desiredFrac = Math.min(width / length, 1 - marginFrac * 2);

  // Pick the free interval containing clampedT, or the nearest interval wide enough.
  let chosen = intervals.find(([a, b]) => clampedT >= a && clampedT <= b && (b - a) >= minFrac);
  if (!chosen) {
    let bestDist = Infinity;
    for (const interval of intervals) {
      if (interval[1] - interval[0] < minFrac) continue;
      const dist = clampedT < interval[0] ? interval[0] - clampedT : clampedT - interval[1];
      if (dist < bestDist) {
        bestDist = dist;
        chosen = interval;
      }
    }
  }
  if (!chosen) {
    return { error: 'Not enough clear wall space for a doorway here.' };
  }

  const [freeStart, freeEnd] = chosen;
  const span = Math.min(desiredFrac, freeEnd - freeStart);
  let start = clampedT - span / 2;
  let end = clampedT + span / 2;
  if (start < freeStart) {
    start = freeStart;
    end = freeStart + span;
  } else if (end > freeEnd) {
    end = freeEnd;
    start = freeEnd - span;
  }

  return {
    opening: {
      id: nextId('op'),
      start,
      end,
      sill: Math.max(0, sill),
      head: Math.min(wall.height ?? wallHeight, head),
      kind,
    },
  };
}

export function addWallToLayout(layout, { a, b, exterior = false, baseY = null, height = wallHeight, groupId }) {
  if (!isPoint2D(a) || !isPoint2D(b)) return { error: 'Invalid wall endpoints.' };
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!Number.isFinite(length) || length < 0.2) {
    return { error: 'Wall must be at least 0.2 m long.' };
  }
  const next = cloneLayout(layout);
  const wall = {
    id: nextId('wall'),
    ...(typeof groupId === 'string' ? { groupId } : {}),
    a: [a[0], a[1]],
    b: [b[0], b[1]],
    exterior: Boolean(exterior),
    baseY: Number.isFinite(baseY) ? baseY : null,
    height: Number.isFinite(height) && height > 0.2 ? height : wallHeight,
    openings: [],
  };
  next.walls.push(wall);
  return { layout: next, wall };
}

export function addOpeningToWall(layout, wallId, opening) {
  const next = cloneLayout(layout);
  const wall = next.walls.find(w => w.id === wallId);
  if (!wall) return { error: 'Wall not found.' };
  wall.openings.push({ ...opening });
  wall.openings.sort((a, b) => a.start - b.start);
  return { layout: next, wall };
}

export function updateRoomLabel(layout, roomId, { name, at }) {
  const next = cloneLayout(layout);
  const room = next.rooms.find(r => r.id === roomId);
  if (!room) return { error: 'Room label not found.' };
  if (typeof name === 'string') {
    const trimmed = name.trim();
    if (trimmed) room.name = trimmed;
  }
  if (isPoint2D(at)) {
    room.at = [at[0], at[1]];
  }
  return { layout: next, room };
}

export function addRoomLabelToLayout(layout, { name = 'New room', at }) {
  if (!isPoint2D(at)) return { error: 'Invalid room position.' };
  const next = cloneLayout(layout);
  const room = { id: nextId('room'), name: name.trim() || 'New room', at: [at[0], at[1]] };
  next.rooms.push(room);
  return { layout: next, room };
}

export function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[(i + 1) % points.length];
    sum += ax * bz - bx * az;
  }
  return Math.abs(sum) / 2;
}

export function addSurfaceToLayout(layout, { kind = 'paving', points, name = '' }) {
  if (!Array.isArray(points) || points.length < 3 || !points.every(isPoint2D)) {
    return { error: 'A surface needs at least 3 points.' };
  }
  if (polygonArea(points) < 0.05) {
    return { error: 'Surface area is too small.' };
  }
  const texture = surfaceTextureMeta(kind);
  const next = cloneLayout(layout);
  const surface = {
    id: nextId('surf'),
    kind: texture.id,
    name: name || texture.label,
    points: points.map(([x, z]) => [x, z]),
    custom: true,
    layer: 'surface',
  };
  next.surfaces.push(surface);
  return { layout: next, surface };
}

export function findOpeningAtPoint(walls, point, maxDistance = 0.45) {
  let best = null;
  for (const wall of walls) {
    if (!wall.openings.length) continue;
    const hit = projectPointToWall(wall, point);
    if (hit.distance > maxDistance) continue;
    for (const opening of wall.openings) {
      if (hit.t >= opening.start - 0.02 && hit.t <= opening.end + 0.02) {
        if (!best || hit.distance < best.distance) {
          best = { wall, opening, ...hit };
        }
      }
    }
  }
  return best;
}

export function moveWallInLayout(layout, wallId, { a, b }) {
  const next = cloneLayout(layout);
  const wall = next.walls.find(w => w.id === wallId);
  if (!wall) return { error: 'Wall not found.' };
  const nextA = isPoint2D(a) ? [a[0], a[1]] : wall.a;
  const nextB = isPoint2D(b) ? [b[0], b[1]] : wall.b;
  if (Math.hypot(nextB[0] - nextA[0], nextB[1] - nextA[1]) < 0.2) {
    return { error: 'Wall must be at least 0.2 m long.' };
  }
  wall.a = nextA;
  wall.b = nextB;
  return { layout: next, wall };
}

export function moveOpeningInLayout(layout, wallId, openingId, centerT, { edgeMargin = 0.05, gapBetween = 0.05 } = {}) {
  const next = cloneLayout(layout);
  const wall = next.walls.find(w => w.id === wallId);
  if (!wall) return { error: 'Wall not found.' };
  const opening = wall.openings.find(op => op.id === openingId);
  if (!opening) return { error: 'Opening not found.' };

  const length = wallLength(wall);
  if (length < 1e-6) return { error: 'Wall is too short.' };
  const span = opening.end - opening.start;
  const marginFrac = Math.min(edgeMargin / length, 0.15);
  const gapFrac = gapBetween / length;

  const others = wall.openings.filter(op => op.id !== openingId).sort((a, b) => a.start - b.start);
  const intervals = [];
  let cursor = marginFrac;
  for (const op of others) {
    const freeEnd = op.start - gapFrac;
    if (freeEnd - cursor >= span - 1e-6) intervals.push([cursor, freeEnd]);
    cursor = Math.max(cursor, op.end + gapFrac);
  }
  if ((1 - marginFrac) - cursor >= span - 1e-6) intervals.push([cursor, 1 - marginFrac]);
  if (!intervals.length) return { error: 'No room to move opening on this wall.' };

  const clampedT = Math.max(marginFrac, Math.min(1 - marginFrac, centerT));
  let chosen = intervals.find(([s, e]) => clampedT >= s && clampedT <= e);
  if (!chosen) {
    let bestDist = Infinity;
    for (const interval of intervals) {
      const dist = clampedT < interval[0] ? interval[0] - clampedT : clampedT - interval[1];
      if (dist < bestDist) {
        bestDist = dist;
        chosen = interval;
      }
    }
  }
  let start = clampedT - span / 2;
  let end = clampedT + span / 2;
  if (start < chosen[0]) {
    start = chosen[0];
    end = start + span;
  } else if (end > chosen[1]) {
    end = chosen[1];
    start = end - span;
  }
  opening.start = Math.max(0, start);
  opening.end = Math.min(1, end);
  wall.openings.sort((a, b) => a.start - b.start);
  return { layout: next, wall, opening };
}

export function removeOpeningFromLayout(layout, wallId, openingId) {
  const next = cloneLayout(layout);
  const wall = next.walls.find(w => w.id === wallId);
  if (!wall) return { error: 'Wall not found.' };
  const before = wall.openings.length;
  wall.openings = wall.openings.filter(op => op.id !== openingId);
  if (wall.openings.length === before) return { error: 'Opening not found.' };
  return { layout: pruneDeletedTargetBindings(layout, next), wall };
}

export function moveSurfaceInLayout(layout, surfaceId, dx, dz) {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return { error: 'Invalid offset.' };
  const next = cloneLayout(layout);
  const surface = next.surfaces.find(s => s.id === surfaceId);
  if (!surface) return { error: 'Surface not found.' };
  surface.points = surface.points.map(([x, z]) => [x + dx, z + dz]);
  return { layout: next, surface };
}

export function updateSurfaceTexture(layout, surfaceId, kind) {
  const next = cloneLayout(layout);
  const surface = next.surfaces.find(s => s.id === surfaceId);
  if (!surface) return { error: 'Surface not found.' };
  const texture = surfaceTextureMeta(kind);
  surface.kind = texture.id;
  return { layout: next, surface };
}

export function addOutbuildingToLayout(layout, {
  name = 'New shed',
  center,
  width = 3.0,
  depth = 2.4,
  height = 2.2,
  rise = 0.45,
  front = 'street',
  ridgeAxis = 'z',
} = {}) {
  if (!isPoint2D(center)) return { error: 'Invalid outbuilding position.' };
  const halfW = Math.max(0.6, width / 2);
  const halfD = Math.max(0.6, depth / 2);
  const next = cloneLayout(layout);
  const outbuilding = {
    id: nextId('outbuilding'),
    name: name.trim() || 'New shed',
    boundsWorld: [center[0] - halfW, center[1] - halfD, center[0] + halfW, center[1] + halfD],
    height,
    rise,
    finish: 'metal',
    front,
    ridgeAxis,
    openings: null,
    backRoom: null,
    deck: null,
    isRearShed: false,
  };
  next.outbuildings.push(outbuilding);
  return { layout: next, outbuilding };
}

export function moveOutbuildingInLayout(layout, id, dx, dz) {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return { error: 'Invalid offset.' };
  const next = cloneLayout(layout);
  const ob = next.outbuildings.find(o => o.id === id);
  if (!ob) return { error: 'Outbuilding not found.' };
  ob.boundsWorld = [
    ob.boundsWorld[0] + dx,
    ob.boundsWorld[1] + dz,
    ob.boundsWorld[2] + dx,
    ob.boundsWorld[3] + dz,
  ];
  if (ob.deck) {
    ob.deck = ob.deck.map(([x, z]) => [x + dx, z + dz]);
  }
  // Keep any lights and internal walls parented to this outbuilding moving with it
  for (const light of next.lights) {
    if (light.parentKind === 'outbuilding' && light.parentName === ob.name) {
      light.at = [light.at[0] + dx, light.at[1] + dz];
    }
  }
  for (const wall of next.walls) {
    if (wall.outbuildingName === ob.name) {
      wall.a = [wall.a[0] + dx, wall.a[1] + dz];
      wall.b = [wall.b[0] + dx, wall.b[1] + dz];
    }
  }
  return { layout: next, outbuilding: ob };
}

export function resizeOutbuildingInLayout(layout, id, boundsWorld) {
  if (!Array.isArray(boundsWorld) || boundsWorld.length !== 4 || !boundsWorld.every(Number.isFinite)) {
    return { error: 'Invalid bounds.' };
  }
  const [x0, z0, x1, z1] = [
    Math.min(boundsWorld[0], boundsWorld[2]),
    Math.min(boundsWorld[1], boundsWorld[3]),
    Math.max(boundsWorld[0], boundsWorld[2]),
    Math.max(boundsWorld[1], boundsWorld[3]),
  ];
  if (x1 - x0 < 1.0 || z1 - z0 < 1.0) {
    return { error: 'Outbuilding must be at least 1.0 m × 1.0 m.' };
  }
  const next = cloneLayout(layout);
  const ob = next.outbuildings.find(o => o.id === id);
  if (!ob) return { error: 'Outbuilding not found.' };
  const [, , , oldZ1] = ob.boundsWorld;
  ob.boundsWorld = [x0, z0, x1, z1];
  if (ob.deck && ob.deck.length === 4) {
    const deckDepth = ob.deck[2][1] - oldZ1;
    ob.deck = [[x0, z1], [x1, z1], [x1, z1 + deckDepth], [x0, z1 + deckDepth]];
  }
  return { layout: next, outbuilding: ob };
}

export function addLightToLayout(layout, {
  name = 'Custom light',
  kind = 'ceiling',
  at,
  y = null,
  parentKind = 'garden',
  parentName = null,
  target = null,
  mode = 'on',
  brightness = 1,
} = {}) {
  if (!isPoint2D(at)) return { error: 'Invalid light position.' };
  const next = cloneLayout(layout);
  const light = {
    id: nextId('light'),
    name: name.trim() || 'Custom light',
    kind: kind === 'floodlight' ? 'floodlight' : 'ceiling',
    at: [at[0], at[1]],
    y: Number.isFinite(y) ? y : null,
    parentKind,
    parentName,
    target: kind === 'floodlight' ? (target ?? [0, -4, 3]) : null,
    mode: ['auto', 'on', 'off'].includes(mode) ? mode : 'on',
    brightness: Number.isFinite(brightness) ? Math.max(0, Math.min(1, brightness)) : 1,
    isRoomLight: false,
  };
  next.lights.push(light);
  return { layout: next, light };
}

export function moveLightInLayout(layout, id, at) {
  if (!isPoint2D(at)) return { error: 'Invalid light position.' };
  const next = cloneLayout(layout);
  const light = next.lights.find(l => l.id === id);
  if (!light) return { error: 'Light not found.' };
  light.at = [at[0], at[1]];
  return { layout: next, light };
}

export function updateLightInLayout(layout, id, patch) {
  const next = cloneLayout(layout);
  const light = next.lights.find(l => l.id === id);
  if (!light) return { error: 'Light not found.' };
  if (typeof patch.name === 'string' && patch.name.trim()) light.name = patch.name.trim();
  if (patch.kind === 'ceiling' || patch.kind === 'floodlight') {
    light.kind = patch.kind;
    light.target = patch.kind === 'floodlight' ? (light.target ?? [0, -4, 3]) : null;
  }
  if (['auto', 'on', 'off'].includes(patch.mode)) light.mode = patch.mode;
  if (Number.isFinite(patch.brightness)) light.brightness = Math.max(0, Math.min(1, patch.brightness));
  if (typeof patch.haEntityId === 'string') light.haEntityId = patch.haEntityId.trim();
  return { layout: next, light };
}

export function addModelToLayout(layout, {
  kind = 'bush',
  name = '',
  x,
  z,
  scale = 1,
  seed = Math.floor(Math.random() * 0x100000000),
  rotation = 0,
  surfaceOffset,
  referencePlant = false,
} = {}) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { error: 'Invalid model position.' };
  if (surfaceOffset !== undefined && !Number.isFinite(surfaceOffset)) return { error: 'Model surface offset must be a finite number.' };
  const meta = getModelMeta(kind);
  const next = cloneLayout(layout);
  const entry = {
    id: nextId('model'),
    kind: meta.id,
    name: name.trim() || meta.label,
    x,
    z,
    scale: meta.scalable ? Math.max(0.5, Math.min(4, Number(scale) || 1)) : 1,
    seed: Number.isInteger(seed) && seed >= 0 ? seed : 1,
    rotation: Number.isFinite(rotation) ? rotation : 0,
    surfaceOffset: surfaceOffset ?? meta.defaultSurfaceOffset ?? (meta.id === 'delica' ? 0.015 : 0),
    referencePlant: Boolean(referencePlant && meta.isPlant),
  };
  next.models.push(entry);
  return { layout: next, model: entry };
}

export function moveModelInLayout(layout, id, x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { error: 'Invalid model position.' };
  const next = cloneLayout(layout);
  const entry = next.models.find(m => m.id === id);
  if (!entry) return { error: 'Model not found.' };
  entry.x = x;
  entry.z = z;
  return { layout: next, model: entry };
}

export function updateModelInLayout(layout, id, patch) {
  const next = cloneLayout(layout);
  const entry = next.models.find(m => m.id === id);
  if (!entry) return { error: 'Model not found.' };
  const meta = getModelMeta(entry.kind);
  if (typeof patch.name === 'string' && patch.name.trim()) entry.name = patch.name.trim();
  if (Number.isFinite(patch.rotation)) entry.rotation = patch.rotation;
  if ('surfaceOffset' in patch && !Number.isFinite(patch.surfaceOffset)) return { error: 'Model surface offset must be a finite number.' };
  if (Number.isFinite(patch.surfaceOffset)) entry.surfaceOffset = patch.surfaceOffset;
  if (meta.scalable && Number.isFinite(patch.scale)) {
    entry.scale = Math.max(0.5, Math.min(4, patch.scale));
  }
  if (typeof patch.haEntityId === 'string') entry.haEntityId = patch.haEntityId.trim();
  return { layout: next, model: entry };
}

export function collectBoundEntityIds(layout) {
  const ids = new Set();
  for (const m of layout?.models ?? []) {
    if (m.haEntityId) ids.add(m.haEntityId);
  }
  for (const l of layout?.lights ?? []) {
    if (l.haEntityId) ids.add(l.haEntityId);
  }
  return [...ids];
}

export function updateWallInLayout(layout, wallId, patch) {
  const next = cloneLayout(layout);
  const wall = next.walls.find(w => w.id === wallId);
  if (!wall) return { error: 'Wall not found.' };
  if (typeof patch.exterior === 'boolean') wall.exterior = patch.exterior;
  if (typeof patch.groupId === 'string') wall.groupId = patch.groupId;
  if (Number.isFinite(patch.baseY)) wall.baseY = patch.baseY;
  if (Number.isFinite(patch.height) && patch.height >= 0.4 && patch.height <= 8) wall.height = patch.height;
  if (Number.isFinite(patch.length) && patch.length >= 0.2) {
    const dx = wall.b[0] - wall.a[0];
    const dz = wall.b[1] - wall.a[1];
    const curr = Math.hypot(dx, dz);
    if (curr > 1e-6) {
      const scale = patch.length / curr;
      wall.b = [wall.a[0] + dx * scale, wall.a[1] + dz * scale];
    }
  }
  return { layout: next, wall };
}

export function updateOpeningInLayout(layout, wallId, openingId, patch) {
  const next = cloneLayout(layout);
  const wall = next.walls.find(w => w.id === wallId);
  if (!wall) return { error: 'Wall not found.' };
  const opening = wall.openings.find(op => op.id === openingId);
  if (!opening) return { error: 'Opening not found.' };
  const len = wallLength(wall);
  if (patch.kind === 'door' || patch.kind === 'window' || patch.kind === 'slider') {
    opening.kind = patch.kind;
  }
  if (Number.isFinite(patch.sill) && patch.sill >= 0) opening.sill = patch.sill;
  if (Number.isFinite(patch.head) && patch.head > opening.sill) {
    opening.head = Math.min(wall.height ?? wallHeight, patch.head);
  }
  if (Number.isFinite(patch.width) && patch.width >= 0.3 && len > 0.4) {
    const mid = (opening.start + opening.end) / 2;
    const half = Math.min(0.48, (patch.width / len) / 2);
    opening.start = Math.max(0.02, mid - half);
    opening.end = Math.min(0.98, mid + half);
  }
  return { layout: next, wall, opening };
}

export function updateOutbuildingInLayout(layout, id, patch) {
  const next = cloneLayout(layout);
  const ob = next.outbuildings.find(o => o.id === id);
  if (!ob) return { error: 'Outbuilding not found.' };
  const oldName = ob.name;
  if (typeof patch.name === 'string' && patch.name.trim()) {
    ob.name = patch.name.trim();
    for (const l of next.lights) {
      if (l.parentKind === 'outbuilding' && l.parentName === oldName) l.parentName = ob.name;
    }
  }
  if (Number.isFinite(patch.height) && patch.height >= 1 && patch.height <= 6) ob.height = patch.height;
  if (['street', 'rear', 'left', 'right'].includes(patch.front)) ob.front = patch.front;
  const [x0, z0, x1, z1] = ob.boundsWorld;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = Number.isFinite(patch.width) && patch.width >= 1 ? patch.width : (x1 - x0);
  const d = Number.isFinite(patch.depth) && patch.depth >= 1 ? patch.depth : (z1 - z0);
  ob.boundsWorld = [cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2];
  return { layout: next, outbuilding: ob };
}

export function addSlabToLayout(layout, { points, elevation = 0.16, thickness = 0.16, finish = 'wood', name = '' }) {
  if (!Array.isArray(points) || points.length < 3 || !points.every(isPoint2D)) {
    return { error: 'A floor/deck slab needs at least 3 points.' };
  }
  if (polygonArea(points) < 0.05) return { error: 'Slab area is too small.' };
  const next = cloneLayout(layout);
  const slab = {
    id: nextId('slab'),
    name: name.trim() || `Floor slab ${next.slabs.length + 1}`,
    points: points.map(([x, z]) => [x, z]),
    elevation: Number.isFinite(elevation) ? elevation : 0.16,
    thickness: Number.isFinite(thickness) && thickness > 0.02 ? thickness : 0.16,
    finish: ['floor', 'wood', 'paving', 'paver', 'driveway'].includes(finish) ? finish : 'wood',
  };
  next.slabs.push(slab);
  return { layout: next, slab };
}

export function updateSlabInLayout(layout, id, patch) {
  const next = cloneLayout(layout);
  const slab = (next.slabs ?? []).find(s => s.id === id);
  if (!slab) return { error: 'Slab not found.' };
  if (Number.isFinite(patch.elevation)) slab.elevation = patch.elevation;
  if (Number.isFinite(patch.thickness) && patch.thickness > 0.02) slab.thickness = patch.thickness;
  if (['floor', 'wood', 'paving', 'paver', 'driveway'].includes(patch.finish)) slab.finish = patch.finish;
  return { layout: next, slab };
}

export function autoGenerateRoofFromWalls(layout, {
  style = 'hip', rise = 1.4, overhang = 0.35, material = 'houseTile',
  defaultBaseY = wallHeight + 0.16, baseY, ridgeAxis, wallIds, groupId,
} = {}) {
  if (!['hip', 'gable', 'flat'].includes(style) || !Number.isFinite(rise) || rise < 0 ||
      !Number.isFinite(overhang) || overhang < 0 || !['houseTile', 'roof', 'metal'].includes(material) ||
      !Number.isFinite(defaultBaseY) || (baseY !== undefined && !Number.isFinite(baseY)) ||
      (ridgeAxis !== undefined && !['x', 'z'].includes(ridgeAxis))) {
    return { error: 'Invalid roof style, dimensions, elevation, ridge axis, or material.' };
  }
  if (wallIds !== undefined && (!Array.isArray(wallIds) || !wallIds.length ||
      wallIds.some(id => !layout.walls.some(w => w.id === id)))) {
    return { error: 'Select existing walls before generating a roof.' };
  }
  const selected = layout.walls.filter(w => (!wallIds || wallIds.includes(w.id)) && (groupId === undefined || w.groupId === groupId));
  const candidates = selected.filter(w => w.exterior);
  const source = wallIds || groupId !== undefined ? selected : candidates.length >= 3 ? candidates : selected;
  if (!source.length) return { error: 'Add walls first before generating a roof.' };
  // An explicit subset/group is intentional; implicit global bounds must never join detached buildings.
  if (!wallIds && groupId === undefined) {
    const connected = new Set([source[0]]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const wall of source) {
        if (connected.has(wall)) continue;
        if ([...connected].some(other => [wall.a, wall.b].some(p => projectPointToWall(other, p).distance < 0.05) ||
            [other.a, other.b].some(p => projectPointToWall(wall, p).distance < 0.05))) {
          connected.add(wall);
          grew = true;
        }
      }
    }
    if (connected.size !== source.length) return { error: 'Detached wall groups found. Select a wall subset or building group for this roof.' };
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let topY = -Infinity;
  for (const w of source) {
    minX = Math.min(minX, w.a[0], w.b[0]);
    maxX = Math.max(maxX, w.a[0], w.b[0]);
    minZ = Math.min(minZ, w.a[1], w.b[1]);
    maxZ = Math.max(maxZ, w.a[1], w.b[1]);
    const y = (Number.isFinite(w.baseY) ? w.baseY : defaultBaseY - wallHeight) + (w.height ?? wallHeight);
    if (y > topY) topY = y;
  }
  if (maxX - minX < 0.2 || maxZ - minZ < 0.2) return { error: 'Roof bounds must be at least 0.2 m wide and deep.' };
  const next = cloneLayout(layout);
  const roof = {
    id: nextId('roof'),
    name: `Custom roof ${next.roofs.length + 1}`,
    boundsWorld: [minX, minZ, maxX, maxZ],
    style,
    baseY: baseY ?? (Number.isFinite(topY) ? topY : defaultBaseY),
    rise: style === 'flat' ? 0 : rise,
    overhang,
    ridgeAxis: ridgeAxis ?? ((maxX - minX) >= (maxZ - minZ) ? 'x' : 'z'),
    material,
    wallIds: source.map(w => w.id),
    ...(typeof groupId === 'string' ? { groupId } : {}),
  };
  next.roofs.push(roof);
  return { layout: next, roof };
}

export function updateRoofInLayout(layout, id, patch) {
  const next = cloneLayout(layout);
  const roof = (next.roofs ?? []).find(r => r.id === id);
  if (!roof) return { error: 'Roof not found.' };
  if ('boundsWorld' in patch && (!Array.isArray(patch.boundsWorld) || patch.boundsWorld.length !== 4 ||
      !patch.boundsWorld.every(Number.isFinite) || patch.boundsWorld[2] - patch.boundsWorld[0] < 0.2 ||
      patch.boundsWorld[3] - patch.boundsWorld[1] < 0.2)) return { error: 'Roof bounds must be at least 0.2 m wide and deep.' };
  if (('baseY' in patch && !Number.isFinite(patch.baseY)) ||
      ('ridgeAxis' in patch && !['x', 'z'].includes(patch.ridgeAxis)) ||
      ('rise' in patch && (!Number.isFinite(patch.rise) || patch.rise < 0)) ||
      ('overhang' in patch && (!Number.isFinite(patch.overhang) || patch.overhang < 0))) {
    return { error: 'Invalid roof elevation, ridge axis, rise, or overhang.' };
  }
  if (typeof patch.name === 'string' && patch.name.trim()) roof.name = patch.name.trim();
  if (patch.boundsWorld) roof.boundsWorld = [...patch.boundsWorld];
  if (Number.isFinite(patch.baseY)) roof.baseY = patch.baseY;
  if (patch.ridgeAxis) roof.ridgeAxis = patch.ridgeAxis;
  if (['hip', 'gable', 'flat'].includes(patch.style)) {
    roof.style = patch.style;
    if (patch.style === 'flat') roof.rise = 0;
  }
  if (Number.isFinite(patch.rise) && patch.rise >= 0) roof.rise = patch.rise;
  if (Number.isFinite(patch.overhang) && patch.overhang >= 0) roof.overhang = patch.overhang;
  if (['houseTile', 'roof', 'metal'].includes(patch.material)) roof.material = patch.material;
  if (roof.style === 'flat') roof.rise = 0;
  return { layout: next, roof };
}

export function addCameraToLayout(layout, {
  name = '',
  position,
  target,
  width = 28,
  height = 26,
  zoom = 1,
  layers = { roofs: false, models: true, labels: true },
}) {
  if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite) ||
      !Array.isArray(target) || target.length !== 3 || !target.every(Number.isFinite)) {
    return { error: 'Invalid camera coordinates.' };
  }
  const next = cloneLayout(layout);
  if (!Array.isArray(next.cameras)) next.cameras = defaultCameras();
  const camera = {
    id: nextId('cam'),
    name: String(name || '').trim() || `Camera ${next.cameras.length + 1}`,
    position: [position[0], position[1], position[2]],
    target: [target[0], target[1], target[2]],
    width: Number.isFinite(width) && width > 1 ? width : 28,
    height: Number.isFinite(height) && height > 1 ? height : 26,
    zoom: Number.isFinite(zoom) && zoom > 0.1 ? zoom : 1,
    absoluteY: true,
    layers: {
      roofs: Boolean(layers.roofs),
      models: layers.models !== false,
      labels: layers.labels !== false,
      entityLabels: layers.entityLabels !== false,
    },
  };
  next.cameras.push(camera);
  return { layout: next, camera };
}

export function updateCameraInLayout(layout, cameraId, patch) {
  const next = cloneLayout(layout);
  const camera = (next.cameras ?? []).find(c => c.id === cameraId);
  if (!camera) return { error: 'Camera not found.' };
  if (typeof patch.name === 'string' && patch.name.trim()) camera.name = patch.name.trim();
  if (Array.isArray(patch.position) && patch.position.length === 3 && patch.position.every(Number.isFinite)) {
    camera.position = [...patch.position];
    camera.absoluteY = true;
  }
  if (Array.isArray(patch.target) && patch.target.length === 3 && patch.target.every(Number.isFinite)) {
    camera.target = [...patch.target];
  }
  if (Number.isFinite(patch.zoom) && patch.zoom > 0.1) camera.zoom = patch.zoom;
  if (Number.isFinite(patch.width) && patch.width > 1) camera.width = patch.width;
  if (Number.isFinite(patch.height) && patch.height > 1) camera.height = patch.height;
  if (patch.layers && typeof patch.layers === 'object') {
    camera.layers = {
      roofs: Boolean(patch.layers.roofs),
      models: patch.layers.models !== false,
      labels: patch.layers.labels !== false,
      entityLabels: patch.layers.entityLabels !== false,
    };
  }
  return { layout: next, camera };
}

export function removeCameraFromLayout(layout, cameraId) {
  const next = cloneLayout(layout);
  if (!Array.isArray(next.cameras) || next.cameras.length <= 1) {
    return { error: 'At least one camera must remain.' };
  }
  const before = next.cameras.length;
  next.cameras = next.cameras.filter(c => c.id !== cameraId);
  if (next.cameras.length === before) return { error: 'Camera not found.' };
  if (next.defaultCameraId === cameraId) next.defaultCameraId = next.cameras[0].id;
  return { layout: pruneDeletedTargetBindings(layout, next) };
}

export function setDefaultCameraInLayout(layout, cameraId, patch = {}) {
  const result = updateCameraInLayout(layout, cameraId, patch);
  if (result.error) return result;
  result.layout.defaultCameraId = cameraId;
  return result;
}

export function removeElementFromLayout(layout, { type, id }) {
  const next = cloneLayout(layout);
  const finish = () => ({ layout: pruneDeletedTargetBindings(layout, next) });
  if (type === 'wall') {
    const before = next.walls.length;
    next.walls = next.walls.filter(w => w.id !== id);
    if (next.walls.length === before) return { error: 'Wall not found.' };
    return finish();
  }
  if (type === 'room') {
    const before = next.rooms.length;
    next.rooms = next.rooms.filter(r => r.id !== id);
    if (next.rooms.length === before) return { error: 'Room label not found.' };
    return finish();
  }
  if (type === 'surface') {
    const before = next.surfaces.length;
    next.surfaces = next.surfaces.filter(s => s.id !== id);
    if (next.surfaces.length === before) return { error: 'Surface not found.' };
    return finish();
  }
  if (type === 'outbuilding') {
    const target = next.outbuildings.find(o => o.id === id);
    if (!target) return { error: 'Outbuilding not found.' };
    next.outbuildings = next.outbuildings.filter(o => o.id !== id);
    next.lights = next.lights.filter(l => !(l.parentKind === 'outbuilding' && l.parentName === target.name));
    next.walls = next.walls.filter(w => w.outbuildingName !== target.name);
    return finish();
  }
  if (type === 'light') {
    const before = next.lights.length;
    next.lights = next.lights.filter(l => l.id !== id);
    if (next.lights.length === before) return { error: 'Light not found.' };
    return finish();
  }
  if (type === 'model') {
    const before = next.models.length;
    next.models = next.models.filter(m => m.id !== id);
    if (next.models.length === before) return { error: 'Model not found.' };
    return finish();
  }
  if (type === 'slab') {
    const before = (next.slabs ?? []).length;
    next.slabs = (next.slabs ?? []).filter(s => s.id !== id);
    if (next.slabs.length === before) return { error: 'Slab not found.' };
    return finish();
  }
  if (type === 'roof') {
    const before = (next.roofs ?? []).length;
    next.roofs = (next.roofs ?? []).filter(r => r.id !== id);
    if (next.roofs.length === before) return { error: 'Roof not found.' };
    return finish();
  }
  return { error: 'Unknown element type.' };
}

export function createHistory(initial, limit = 60) {
  let past = [];
  let present = cloneLayout(initial);
  let future = [];
  return {
    get current() { return present; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    push(next) {
      past.push(present);
      if (past.length > limit) past.shift();
      present = cloneLayout(next);
      future = [];
      return present;
    },
    reset(next) {
      past = [];
      future = [];
      present = cloneLayout(next);
      return present;
    },
    undo() {
      if (!past.length) return null;
      future.push(present);
      present = past.pop();
      return present;
    },
    redo() {
      if (!future.length) return null;
      past.push(present);
      present = future.pop();
      return present;
    },
  };
}
