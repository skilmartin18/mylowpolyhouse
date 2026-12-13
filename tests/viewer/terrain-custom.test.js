import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFlatLotConfig,
  parseAsciiGrid,
  parseCsvElevation,
  parseElevationFile,
  parseGeoTiffDem,
  parseJsonTerrain,
} from '../../viewer/src/scene/terrain-custom.js';

const ascii = (values = '10 11\n12 13', extra = '') =>
  `ncols 2\nnrows 2\nxllcorner 100\nyllcorner 200\ncellsize 2\nNODATA_value -9999\n${extra}${values}`;
const jsonGrid = { step: 2, heightsCm: [[0, 100], [200, 300]] };

function demTiff({ width = 2, height = 2, compression = 1, bits = 32, format = 3,
  samples = 1, scaleX = 2, scaleY = 2, nodata = null, geographic = false,
  values = [10, 11, 12, 13] } = {}) {
  const entries = [
    [256, 4, [width]], [257, 4, [height]], [258, 3, [bits]],
    [259, 3, [compression]], [273, 4, [0]], [277, 3, [samples]],
    [278, 4, [height]], [279, 4, [values.length * bits / 8]],
    [339, 3, [format]], [33550, 12, [scaleX, scaleY, 0]],
  ];
  if (nodata !== null) entries.push([42113, 2, [...`${nodata}\0`].map(char => char.charCodeAt(0))]);
  if (geographic) entries.push([34735, 3, [1, 1, 0, 1, 1024, 0, 1, 2]]);
  const sizes = { 2: 1, 3: 2, 4: 4, 12: 8 };
  let end = 8 + 2 + entries.length * 12 + 4;
  for (const entry of entries) {
    if (entry[2].length * sizes[entry[1]] > 4) {
      entry[3] = end;
      end += entry[2].length * sizes[entry[1]];
    }
  }
  entries.find(([tag]) => tag === 273)[2][0] = end;
  const buffer = new ArrayBuffer(end + values.length * bits / 8);
  const view = new DataView(buffer);
  view.setUint16(0, 0x4949, false);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  entries.forEach(([tag, type, data, offset], i) => {
    const base = 10 + i * 12;
    view.setUint16(base, tag, true);
    view.setUint16(base + 2, type, true);
    view.setUint32(base + 4, data.length, true);
    if (offset !== undefined) view.setUint32(base + 8, offset, true);
    data.forEach((value, j) => {
      const position = (offset ?? base + 8) + j * sizes[type];
      if (type === 12) view.setFloat64(position, value, true);
      else if (type === 4) view.setUint32(position, value, true);
      else if (type === 3) view.setUint16(position, value, true);
      else view.setUint8(position, value);
    });
  });
  values.forEach((value, i) => {
    const position = end + i * bits / 8;
    if (bits === 16) {
      if (format === 2) view.setInt16(position, value, true);
      else view.setUint16(position, value, true);
    } else if (format === 3) view.setFloat32(position, value, true);
    else if (format === 2) view.setInt32(position, value, true);
    else view.setUint32(position, value, true);
  });
  return buffer;
}

test('flat lots reject invalid dimensions, slopes and degenerate custom parcels', () => {
  assert.equal(createFlatLotConfig().kind, 'flat');
  for (const options of [{ width: 0 }, { width: Infinity }, { depth: 201 }, { slopePercent: NaN }, { slopePercent: 31 }, { slopeAxis: 'y' }]) {
    assert.throws(() => createFlatLotConfig(options), /Lot/);
  }
  for (const parcel of [[], [[0, 0], [1, 1], [2, 2]], [[0, 0], [1, 0], [0, Infinity]]]) {
    assert.throws(() => createFlatLotConfig({ parcel }), /Parcel/);
  }
  const lot = createFlatLotConfig({ slopePercent: -5, slopeAxis: 'x' });
  assert.ok(lot.grid.heightsCm[0][0] > lot.grid.heightsCm[0].at(-1));
});

test('2×2 ASCII imports preserve spacing, extent, row orientation and metre-to-centimetre conversion', () => {
  const terrain = parseAsciiGrid(ascii());
  assert.deepEqual(terrain.grid, {
    x: -1, z: -1, step: 2, rows: 2, columns: 2,
    heightsCm: [[-200, -100], [0, 100]], datumAhd: 12,
  });
  assert.deepEqual(terrain.context, [[-1, -1], [1, -1], [1, 1], [-1, 1]]);
});

test('ASCII imports reject malformed headers, invalid spacing and mismatched or nonnumeric data', () => {
  for (const text of [
    ascii().replace('ncols 2', 'ncols 2.5'),
    ascii().replace('cellsize 2', 'cellsize 0'),
    ascii().replace('cellsize 2', 'cellsize -2'),
    ascii().replace('cellsize 2\n', ''),
    ascii('10 11\n12'), ascii('10 11\n12 13 14'), ascii('10 nope\n12 13'),
  ]) assert.throws(() => parseAsciiGrid(text), /ASCII Grid/);
  assert.throws(() => parseAsciiGrid(ascii('-9999 -9999\n-9999 -9999')), /no valid numeric heights/);
  assert.equal(parseAsciiGrid(ascii('-9999 11\n12 13')).grid.heightsCm[0][0], 0);
});

test('downsampling does not stretch a two-column dataset across a wider footprint', () => {
  const text = `ncols 2\nnrows 128\ncellsize 1\n${Array.from({ length: 128 }, () => '10 11').join('\n')}`;
  const terrain = parseAsciiGrid(text);
  assert.equal((terrain.grid.columns - 1) * terrain.grid.step, 1);
  assert.equal((terrain.grid.rows - 1) * terrain.grid.step, 127);
});

test('CSV supports numeric matrices and documented point headers', () => {
  for (const text of ['10,11\n12,13', '10;11\n12;13', '10 11\n12 13']) {
    assert.equal(parseCsvElevation(text).grid.columns, 2);
  }
  for (const header of ['x,z,elevation', 'x,y,elevation', 'x,z,height', 'x,z,elev', 'x,z,y', 'x,y,z']) {
    assert.equal(parseCsvElevation(`${header}\n0,0,10\n10,0,11\n0,10,12\n10,10,13`).kind, 'imported');
  }
});

test('CSV rejects ragged grids, missing cells, malformed points and unsupported headers instead of discarding them', () => {
  for (const text of [
    '1,2\n3,4,5', '1,2\n3,nope', '1,,2\n3,4,5',
    'foo,bar\n1,2\n3,4', 'x,z,elevation\n1,2,3',
    'x,z,elevation\n0,0,10\n1,0,11\n0,1,12\n1,nope,13',
    'x,height,elevation\n0,0,10\n1,0,11\n0,1,12\n1,1,13',
    'x,z,unknown\n0,0,10\n1,0,11\n0,1,12\n1,1,13',
    'x,z,elevation\n0,0,10\n0,1,11\n0,2,12\n0,3,13',
  ]) assert.throws(() => parseCsvElevation(text), /CSV/);
  assert.throws(() => parseCsvElevation('1,2\n3,4', undefined, 0), /cell size/);
});

test('rectangular CSV surveys retain horizontal proportions and sample coordinates', () => {
  const terrain = parseCsvElevation('x,z,elevation\n0,0,10\n12,0,11\n0,4,12\n12,4,13');
  assert.equal((terrain.grid.columns - 1) * terrain.grid.step, 12);
  assert.equal((terrain.grid.rows - 1) * terrain.grid.step, 4);
  assert.equal(terrain.grid.heightsCm.at(-1).at(-1) - terrain.grid.heightsCm[0][0], 300);
  const uneven = parseCsvElevation('x,z,elevation\n0,0,10\n10,0,11\n0,7,12\n10,7,13');
  assert.deepEqual(uneven.context, [[-5, -3.5], [5, -3.5], [5, 3.5], [-5, 3.5]]);
  assert.equal(uneven.grid.x, -5);
  assert.equal(uneven.grid.z, -3.5);
  assert.ok(uneven.grid.z + (uneven.grid.rows - 1) * uneven.grid.step >= 3.5);
});

test('JSON accepts bare grids and full terrain configs, preserving explicit local placement', () => {
  assert.equal(parseJsonTerrain(JSON.stringify(jsonGrid)).grid.x, -1);
  const result = parseJsonTerrain(JSON.stringify({
    label: 'Site', grid: { ...jsonGrid, x: 10, z: 20, rows: 2, columns: 2, datumAhd: 50 },
  }));
  assert.equal(result.grid.x, 10);
  assert.equal(result.grid.z, 20);
  assert.equal(result.grid.datumAhd, 50);
  assert.equal(result.label, 'Site');
});

test('JSON rejects malformed matrices, extents and boundaries before applying terrain', () => {
  for (const value of [
    null, [], {}, { ...jsonGrid, step: 0 }, { ...jsonGrid, step: -1 },
    { ...jsonGrid, rows: 2.5 }, { ...jsonGrid, columns: 3 },
    { ...jsonGrid, heightsCm: [[0, 1], [2]] },
    { ...jsonGrid, heightsCm: [[0, '1'], [2, 3]] },
    { ...jsonGrid, heightsCm: [[0, null], [2, 3]] },
    { ...jsonGrid, x: '10' }, { ...jsonGrid, datumAhd: '50' },
    { grid: jsonGrid, parcel: [[0, 0], [1, 1], [2, 2]] },
    { grid: jsonGrid, context: [] }, { grid: jsonGrid, pads: [{}] },
  ]) assert.throws(() => parseJsonTerrain(JSON.stringify(value)), /JSON|Parcel|context/);
  assert.throws(() => parseJsonTerrain('{'), /Invalid terrain JSON/);
});

test('uncompressed single-band square-pixel GeoTIFF imports preserve scale and honour GDAL nodata', () => {
  const result = parseGeoTiffDem(demTiff({ nodata: -9999, values: [-9999, 11, 12, 13] }));
  assert.equal(result.grid.step, 2);
  assert.equal(result.grid.columns, 2);
  assert.equal(result.grid.datumAhd, 12);
  assert.deepEqual(result.grid.heightsCm, [[0, -100], [0, 100]]);
  for (const [bits, format] of [[16, 1], [16, 2], [32, 1], [32, 2], [32, 3]]) {
    assert.equal(parseGeoTiffDem(demTiff({ bits, format })).grid.rows, 2);
  }
});

test('GeoTIFF reports unsupported compression, colour bands, units, scales and sample formats clearly', () => {
  for (const [options, message] of [
    [{ compression: 5 }, /Compressed GeoTIFF/],
    [{ samples: 3 }, /single-band/],
    [{ geographic: true }, /projected in metres/],
    [{ scaleX: 2, scaleY: 1 }, /square pixel scale/],
    [{ scaleX: 0 }, /square pixel scale/],
    [{ bits: 16, format: 3 }, /floating-point/],
  ]) assert.throws(() => parseGeoTiffDem(demTiff(options)), message);
});

test('GeoTIFF malformed offsets and truncated strips return actionable errors, not DataView range errors', () => {
  const invalidDirectory = demTiff();
  new DataView(invalidDirectory).setUint32(4, invalidDirectory.byteLength + 1, true);
  assert.throws(() => parseGeoTiffDem(invalidDirectory), /truncated|invalid data offsets/);
  assert.throws(() => parseGeoTiffDem(demTiff().slice(0, -1)), /truncated/);
  assert.throws(() => parseGeoTiffDem('not binary'), /binary file data/);
});

test('file dispatch accepts only documented extensions and reports unsupported formats', () => {
  for (const filename of ['site.ASC', 'site.grd']) assert.equal(parseElevationFile(filename, ascii()).kind, 'imported');
  for (const filename of ['site.csv', 'site.txt']) assert.equal(parseElevationFile(filename, '1,2\n3,4').kind, 'imported');
  assert.equal(parseElevationFile('site.json', JSON.stringify(jsonGrid)).kind, 'imported');
  assert.equal(parseElevationFile('site.TIFF', demTiff()).kind, 'imported');
  assert.throws(() => parseElevationFile('survey.laz', '1,2\n3,4'), /Unsupported elevation file type/);
});
