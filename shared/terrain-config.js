export function validatePolygon(points, name) {
  if (!Array.isArray(points) || points.length < 3
    || points.some(point => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) {
    throw new Error(`${name} must contain at least three finite x, z coordinate pairs in metres.`);
  }
  const [originX, originZ] = points[0];
  const area = points.reduce((sum, [x, z], i) => {
    const [nextX, nextZ] = points[(i + 1) % points.length];
    return sum + (x - originX) * (nextZ - originZ) - (nextX - originX) * (z - originZ);
  }, 0);
  if (!Number.isFinite(area) || Math.abs(area) < 1e-8) {
    throw new Error(`${name} must enclose a non-zero area.`);
  }
}

export function normalizeTerrainConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid JSON terrain format: expected an object.');
  const grid = raw.grid === undefined ? raw : raw.grid;
  if (!grid || !Array.isArray(grid.heightsCm) || !Number.isFinite(grid.step) || grid.step <= 0) {
    throw new Error('JSON terrain requires a heightsCm matrix and a positive step in metres.');
  }
  const rows = grid.rows === undefined ? grid.heightsCm.length : grid.rows;
  const columns = grid.columns === undefined ? grid.heightsCm[0]?.length : grid.columns;
  if (!Number.isSafeInteger(rows) || !Number.isSafeInteger(columns) || rows < 2 || columns < 2) {
    throw new Error('JSON terrain rows and columns must be whole numbers of at least 2.');
  }
  if (grid.heightsCm.length !== rows || grid.heightsCm.some(row =>
    !Array.isArray(row) || row.length !== columns || !row.every(Number.isFinite))) {
    throw new Error('JSON terrain heightsCm must match rows/columns and contain only finite numeric centimetre heights.');
  }
  const x = grid.x === undefined ? -((columns - 1) * grid.step) / 2 : grid.x;
  const z = grid.z === undefined ? -((rows - 1) * grid.step) / 2 : grid.z;
  const datumAhd = grid.datumAhd === undefined ? 0 : grid.datumAhd;
  const width = (columns - 1) * grid.step;
  const depth = (rows - 1) * grid.step;
  if (![x, z, width, depth, x + width, z + depth, datumAhd].every(Number.isFinite)) {
    throw new Error('JSON terrain coordinates, extents and datumAhd must be finite numbers in metres.');
  }
  const context = raw.context === undefined ? [[x, z], [x + width, z], [x + width, z + depth], [x, z + depth]] : raw.context;
  const parcel = raw.parcel === undefined ? context : raw.parcel;
  validatePolygon(context, 'Terrain context');
  validatePolygon(parcel, 'Parcel');
  if (raw.pads !== undefined && (!Array.isArray(raw.pads) || raw.pads.some(pad =>
    !pad || !Array.isArray(pad.polygons) || !pad.polygons.length
    || ![pad.elevation, pad.apron, pad.blend].every(Number.isFinite) || pad.apron < 0 || pad.blend <= 0))) {
    throw new Error('JSON terrain pads require polygons, a finite elevation, a non-negative apron and a positive blend.');
  }
  for (const pad of raw.pads ?? []) for (const polygon of pad.polygons) validatePolygon(polygon, 'Terrain pad');
  if (raw.kind !== undefined && (typeof raw.kind !== 'string' || !raw.kind)) throw new Error('JSON terrain kind must be a non-empty string.');
  if (raw.label !== undefined && typeof raw.label !== 'string') throw new Error('JSON terrain label must be a string.');
  return {
    ...(raw.grid === undefined ? {} : raw),
    kind: raw.kind ?? 'imported',
    label: raw.label ?? `JSON terrain · ${grid.step} m grid`,
    grid: { ...grid, x, z, step: grid.step, columns, rows, heightsCm: grid.heightsCm, datumAhd },
    parcel, context, pads: raw.pads ?? [],
  };
}
