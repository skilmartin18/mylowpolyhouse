// Custom terrain & lot generation + client-side elevation data import (ASCII Grid, CSV, JSON, uncompressed GeoTIFF).
import { normalizeTerrainConfig, validatePolygon } from '../../../shared/terrain-config.js';
export { normalizeTerrainConfig } from '../../../shared/terrain-config.js';

function boundsOfPolygon(points) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

export function createFlatLotConfig({
  width = 20,
  depth = 36,
  slopePercent = 0,
  slopeAxis = 'z',
  parcel = null,
  label = null,
} = {}) {
  const safeW = Number(width);
  const safeD = Number(depth);
  const slopeValue = Number(slopePercent);
  if (![safeW, safeD].every(value => Number.isFinite(value) && value >= 4 && value <= 200)) {
    throw new Error('Lot width and depth must be between 4 and 200 metres.');
  }
  if (!Number.isFinite(slopeValue) || slopeValue < -30 || slopeValue > 30) {
    throw new Error('Lot slope must be between -30% and 30%.');
  }
  if (slopeAxis !== 'x' && slopeAxis !== 'z') throw new Error('Lot slope axis must be x or z.');
  const slope = slopeValue / 100;

  const parcelPoly = parcel !== null
    ? parcel
    : [[-safeW / 2, -safeD / 2], [safeW / 2, -safeD / 2], [safeW / 2, safeD / 2], [-safeW / 2, safeD / 2]];
  validatePolygon(parcelPoly, 'Parcel');

  const { minX, maxX, minZ, maxZ } = boundsOfPolygon(parcelPoly);
  const margin = 4;
  const context = [
    [minX - margin, minZ - margin],
    [maxX + margin, minZ - margin],
    [maxX + margin, maxZ + margin],
    [minX - margin, maxZ + margin],
  ];

  const spanX = (maxX - minX) + margin * 2;
  const spanZ = (maxZ - minZ) + margin * 2;
  const step = Math.max(0.5, Math.ceil(Math.max(spanX, spanZ) / 60 * 2) / 2);
  const columns = Math.max(4, Math.ceil(spanX / step) + 2);
  const rows = Math.max(4, Math.ceil(spanZ / step) + 2);
  const originX = minX - margin - step * 0.5;
  const originZ = minZ - margin - step * 0.5;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;

  const heightsCm = Array.from({ length: rows }, (_, r) => {
    const z = originZ + r * step;
    return Array.from({ length: columns }, (_, c) => {
      const x = originX + c * step;
      const dist = slopeAxis === 'x' ? (x - centerX) : (centerZ - z);
      return Math.round(dist * slope * 100);
    });
  });

  return {
    kind: 'flat',
    label: label ?? `Custom lot (${(maxX - minX).toFixed(1)} m × ${(maxZ - minZ).toFixed(1)} m${slope ? `, ${slopePercent.toFixed(1)}% slope` : ', flat'})`,
    grid: { x: originX, z: originZ, step, columns, rows, heightsCm, datumAhd: 0 },
    parcel: parcelPoly,
    context,
    pads: [],
  };
}

function resampleMatrix(matrix, srcCols, srcRows, cellSize, label = 'Imported elevation', footprint = {}) {
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new Error('Elevation grid cell size must be a positive number in metres.');
  }
  const maxDim = 64;
  const stride = Math.min(srcCols - 1, srcRows - 1, Math.max(1, Math.ceil(Math.max(srcCols, srcRows) / maxDim)));
  const cols = Math.max(2, Math.floor((srcCols - 1) / stride) + 1);
  const rows = Math.max(2, Math.floor((srcRows - 1) / stride) + 1);
  const step = cellSize * stride;

  const valid = [];
  for (let r = 0; r < rows; r++) {
    const sr = Math.min(srcRows - 1, r * stride);
    for (let c = 0; c < cols; c++) {
      const sc = Math.min(srcCols - 1, c * stride);
      const val = matrix[sr][sc];
      if (Number.isFinite(val)) valid.push(val);
    }
  }
  if (!valid.length) throw new Error('Elevation dataset contains no valid numeric heights.');
  valid.sort((a, b) => a - b);
  const datumAhd = valid[Math.floor(valid.length / 2)];

  const heightsCm = Array.from({ length: rows }, (_, r) => {
    const sr = Math.min(srcRows - 1, r * stride);
    return Array.from({ length: cols }, (_, c) => {
      const sc = Math.min(srcCols - 1, c * stride);
      const val = matrix[sr][sc];
      const rel = Number.isFinite(val) ? val - datumAhd : 0;
      return Math.round(rel * 100);
    });
  });

  const width = footprint.width ?? (cols - 1) * step;
  const depth = footprint.depth ?? (rows - 1) * step;
  const originX = -width / 2;
  const originZ = -depth / 2;
  const inset = Math.min(width, depth) * 0.06;
  const context = [
    [originX, originZ],
    [originX + width, originZ],
    [originX + width, originZ + depth],
    [originX, originZ + depth],
  ];
  const parcel = [
    [originX + inset, originZ + inset],
    [originX + width - inset, originZ + inset],
    [originX + width - inset, originZ + depth - inset],
    [originX + inset, originZ + depth - inset],
  ];

  return {
    kind: 'imported',
    label: `${label} · ${step.toFixed(1)} m grid`,
    grid: { x: originX, z: originZ, step, columns: cols, rows, heightsCm, datumAhd: Number(datumAhd.toFixed(2)) },
    parcel,
    context,
    pads: [],
  };
}

export function parseAsciiGrid(text, label = 'ASCII DEM') {
  const lines = text.trim().split(/\r?\n/).filter(l => l.trim().length > 0);
  const header = {};
  let dataStart = 0;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].trim().match(/^([A-Za-z_]+)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)$/);
    if (match) {
      header[match[1].toLowerCase()] = Number(match[2]);
      dataStart = i + 1;
    } else {
      break;
    }
  }
  const ncols = header.ncols;
  const nrows = header.nrows;
  const cellsize = header.cellsize;
  const nodata = header.nodata_value ?? -9999;
  if (!Number.isSafeInteger(ncols) || !Number.isSafeInteger(nrows) || ncols < 2 || nrows < 2) {
    throw new Error('ASCII Grid ncols and nrows must be whole numbers of at least 2.');
  }
  if (!Number.isFinite(cellsize) || cellsize <= 0) throw new Error('ASCII Grid cellsize must be positive and in metres.');
  const tokens = lines.slice(dataStart).join(' ').trim().split(/\s+/).map(Number);
  if (tokens.length !== ncols * nrows) {
    throw new Error(`ASCII Grid expected ${ncols * nrows} values, found ${tokens.length}.`);
  }
  if (tokens.some(value => !Number.isFinite(value))) throw new Error('ASCII Grid heights must be numeric; use NODATA_value for missing cells.');
  const matrix = Array.from({ length: nrows }, (_, r) =>
    Array.from({ length: ncols }, (_, c) => {
      const v = tokens[r * ncols + c];
      return !Number.isFinite(v) || Math.abs(v - nodata) < 1e-6 ? NaN : v;
    }),
  );
  return resampleMatrix(matrix, ncols, nrows, cellsize, label);
}

export function parseCsvElevation(text, label = 'CSV elevation', defaultCellSize = 1) {
  const lines = text.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error('CSV elevation file needs at least 2 rows.');

  const splitRow = line => line.includes(',') || line.includes(';')
    ? line.split(/[,;]/).map(value => value.trim())
    : line.split(/\s+/);
  const firstCols = splitRow(lines[0]);
  const hasHeader = firstCols.some(tok => Number.isNaN(Number(tok)));
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const rows = dataLines.map(line => splitRow(line).map(value => value === '' ? NaN : Number(value)));
  if (rows.length < 2) throw new Error('CSV elevation file needs at least 2 data rows.');

  const headerLower = firstCols.map(s => s.toLowerCase());
  if (hasHeader && !headerLower.includes('x')) {
    throw new Error('CSV must be a numeric height grid or a point list with x,z,elevation (or x,y,elevation) headers.');
  }
  if (hasHeader && headerLower.includes('x')) {
    const xi = headerLower.indexOf('x');
    const zi = headerLower.includes('z') ? headerLower.indexOf('z') : headerLower.indexOf('y');
    const hi = headerLower.includes('elev') ? headerLower.indexOf('elev')
      : headerLower.includes('elevation') ? headerLower.indexOf('elevation')
        : headerLower.includes('height') ? headerLower.indexOf('height')
          : [0, 1, 2].find(idx => idx !== xi && idx !== zi);
    if (headerLower.length !== 3 || zi < 0 || hi === undefined || new Set([xi, zi, hi]).size !== 3
      || !['elev', 'elevation', 'height', headerLower.includes('z') ? 'y' : 'z'].includes(headerLower[hi])) {
      throw new Error('CSV point headers must be x,z,elevation, x,y,elevation, x,z,y or x,y,z (height/elev may replace elevation).');
    }
    if (rows.some(row => row.length !== 3 || !row.every(Number.isFinite))) {
      throw new Error('CSV point rows must contain three finite numeric coordinates/heights.');
    }
    const pts = rows.map(r => [r[xi], r[zi], r[hi]]);
    if (pts.length < 4) throw new Error('CSV point list needs at least 4 valid points.');
    const xs = [...new Set(pts.map(p => p[0]))].sort((a, b) => a - b);
    const zs = [...new Set(pts.map(p => p[1]))].sort((a, b) => a - b);
    const minX = xs[0], maxX = xs[xs.length - 1], minZ = zs[0], maxZ = zs[zs.length - 1];
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;
    if (spanX <= 0 || spanZ <= 0) throw new Error('CSV points must span both horizontal axes.');
    const step = Math.max(spanX / Math.min(47, Math.max(3, xs.length - 1)), spanZ / Math.min(47, Math.max(3, zs.length - 1)));
    const cols = Math.ceil(spanX / step) + 1;
    const rws = Math.ceil(spanZ / step) + 1;
    const matrix = Array.from({ length: rws }, (_, r) => {
      const tz = minZ + r * step;
      return Array.from({ length: cols }, (_, c) => {
        const tx = minX + c * step;
        let num = 0, den = 0;
        for (const [px, pz, py] of pts) {
          const d2 = (px - tx) ** 2 + (pz - tz) ** 2;
          if (d2 < 1e-8) return py;
          const w = 1 / d2;
          num += w * py;
          den += w;
        }
        return num / den;
      });
    });
    return resampleMatrix(matrix, cols, rws, step, label, { width: spanX, depth: spanZ });
  }

  // Otherwise treat as a 2D numeric height grid
  const cols = rows[0].length;
  if (cols < 2 || rows.some(r => r.length !== cols || !r.every(Number.isFinite))) {
    throw new Error('CSV grid must have uniform numeric columns (at least 2×2).');
  }
  return resampleMatrix(rows, cols, rows.length, defaultCellSize, label);
}

export function parseGeoTiffDem(arrayBuffer, label = 'GeoTIFF DEM') {
  if (!(arrayBuffer instanceof ArrayBuffer)) throw new Error('GeoTIFF import requires binary file data.');
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 16) throw new Error('File is too small to be a GeoTIFF.');
  const byteOrder = view.getUint16(0, false);
  const littleEndian = byteOrder === 0x4949;
  if (!littleEndian && byteOrder !== 0x4d4d) throw new Error('Invalid TIFF header.');
  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) throw new Error('Unsupported TIFF version (BigTIFF not supported).');

  const ifdOffset = view.getUint32(4, littleEndian);
  const requireRange = (offset, length) => {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > view.byteLength) {
      throw new Error('GeoTIFF is truncated or contains invalid data offsets.');
    }
  };
  requireRange(ifdOffset, 2);
  const entryCount = view.getUint16(ifdOffset, littleEndian);
  requireRange(ifdOffset + 2, entryCount * 12);
  const tags = new Map();

  const readValues = (type, count, valueOffset) => {
    const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 12: 8 };
    const size = sizes[type] ?? 1;
    const total = size * count;
    const offset = total <= 4 ? valueOffset : view.getUint32(valueOffset, littleEndian);
    requireRange(offset, total);
    const out = [];
    for (let i = 0; i < count; i++) {
      const at = offset + i * size;
      if (type === 3) out.push(view.getUint16(at, littleEndian));
      else if (type === 4) out.push(view.getUint32(at, littleEndian));
      else if (type === 12) out.push(view.getFloat64(at, littleEndian));
      else out.push(view.getUint8(at));
    }
    return out;
  };

  for (let i = 0; i < entryCount; i++) {
    const base = ifdOffset + 2 + i * 12;
    const tag = view.getUint16(base, littleEndian);
    const type = view.getUint16(base + 2, littleEndian);
    const count = view.getUint32(base + 4, littleEndian);
    tags.set(tag, readValues(type, count, base + 8));
  }

  const width = tags.get(256)?.[0];
  const height = tags.get(257)?.[0];
  const bitsPerSample = tags.get(258)?.[0] ?? 32;
  const compression = tags.get(259)?.[0] ?? 1;
  const stripOffsets = tags.get(273);
  const rowsPerStrip = tags.get(278)?.[0] ?? height;
  const sampleFormat = tags.get(339)?.[0] ?? 1; // 3 = IEEE float, 2 = signed int, 1 = unsigned int
  const pixelScale = tags.get(33550);
  const cellSize = pixelScale?.[0];

  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2 || !stripOffsets?.length) {
    throw new Error('GeoTIFF is missing required image dimensions or strip offsets.');
  }
  if (compression !== 1) {
    throw new Error('Compressed GeoTIFF detected. Please export as uncompressed GeoTIFF, ASCII Grid (.asc), or CSV.');
  }
  if (bitsPerSample !== 32 && bitsPerSample !== 16) {
    throw new Error(`Unsupported GeoTIFF bit depth (${bitsPerSample}-bit). Expected 16-bit or 32-bit DEM.`);
  }
  if (![1, 2, 3].includes(sampleFormat) || (sampleFormat === 3 && bitsPerSample !== 32)) {
    throw new Error('GeoTIFF supports 16/32-bit integer or 32-bit floating-point heights only.');
  }
  if ((tags.get(277)?.[0] ?? 1) !== 1 || tags.has(324) || (tags.get(317)?.[0] ?? 1) !== 1) {
    throw new Error('GeoTIFF must be a single-band, strip-based DEM without a predictor. Export as ASCII Grid or CSV instead.');
  }
  if ((tags.get(274)?.[0] ?? 1) !== 1 || tags.has(34264)) {
    throw new Error('Rotated or transformed GeoTIFF grids are unsupported. Export a north-up ASCII Grid instead.');
  }
  const geoKeys = tags.get(34735) ?? [];
  for (let i = 4; i + 3 < geoKeys.length; i += 4) {
    const [key, location, count, value] = geoKeys.slice(i, i + 4);
    if (location === 0 && count === 1 && ((key === 1024 && value !== 1)
      || (key === 3076 && value !== 9001) || (key === 4099 && value !== 9001))) {
      throw new Error('GeoTIFF coordinates and heights must be projected in metres; reproject geographic/feet data before importing.');
    }
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0 || !Number.isFinite(pixelScale?.[1])
    || Math.abs(pixelScale[1] - cellSize) > cellSize * 1e-6) {
    throw new Error('GeoTIFF requires a positive, square pixel scale in metres. Export as ASCII Grid or CSV instead.');
  }
  if (!Number.isSafeInteger(rowsPerStrip) || rowsPerStrip <= 0 || stripOffsets.length !== Math.ceil(height / rowsPerStrip)) {
    throw new Error('GeoTIFF strip layout is invalid or incomplete.');
  }
  const stripByteCounts = tags.get(279);
  if (stripByteCounts && stripByteCounts.length !== stripOffsets.length) {
    throw new Error('GeoTIFF strip byte counts are incomplete.');
  }
  const nodataText = new TextDecoder().decode(Uint8Array.from(tags.get(42113) ?? [])).replace(/\0/g, '').trim();
  const nodata = nodataText ? Number(nodataText) : NaN;

  const bytesPerPixel = bitsPerSample / 8;
  // Validate all strips before allocating the raster.
  for (let s = 0; s < stripOffsets.length; s++) {
    const byteCount = Math.min(rowsPerStrip, height - s * rowsPerStrip) * width * bytesPerPixel;
    requireRange(stripOffsets[s], byteCount);
    if (stripByteCounts && stripByteCounts[s] < byteCount) throw new Error('GeoTIFF contains a truncated elevation strip.');
  }
  const matrix = Array.from({ length: height }, () => new Array(width).fill(NaN));
  for (let s = 0; s < stripOffsets.length; s++) {
    let pos = stripOffsets[s];
    const startRow = s * rowsPerStrip;
    const endRow = Math.min(height, startRow + rowsPerStrip);
    for (let r = startRow; r < endRow; r++) {
      for (let c = 0; c < width; c++) {
        let val;
        if (bitsPerSample === 32 && sampleFormat === 3) val = view.getFloat32(pos, littleEndian);
        else if (bitsPerSample === 32 && sampleFormat === 2) val = view.getInt32(pos, littleEndian);
        else if (bitsPerSample === 32) val = view.getUint32(pos, littleEndian);
        else if (sampleFormat === 2) val = view.getInt16(pos, littleEndian);
        else val = view.getUint16(pos, littleEndian);
        matrix[r][c] = !Number.isFinite(val) || val === nodata ? NaN : val;
        pos += bytesPerPixel;
      }
    }
  }
  return resampleMatrix(matrix, width, height, cellSize, label);
}

export function parseJsonTerrain(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('Invalid terrain JSON: expected a JSON object with a heightsCm grid.'); }
  return normalizeTerrainConfig(raw);
}

export function parseElevationFile(filename, data) {
  const lower = filename.toLowerCase();
  const baseName = filename.replace(/\.[^.]+$/, '');
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) {
    return parseGeoTiffDem(data, baseName);
  }
  const text = typeof data === 'string' ? data : new TextDecoder().decode(data);
  if (lower.endsWith('.asc') || lower.endsWith('.grd')) return parseAsciiGrid(text, baseName);
  if (lower.endsWith('.json')) return parseJsonTerrain(text);
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return parseCsvElevation(text, baseName);
  throw new Error('Unsupported elevation file type. Use ASCII Grid (.asc/.grd), CSV/text (.csv/.txt), terrain JSON (.json), or an uncompressed single-band GeoTIFF (.tif/.tiff).');
}
