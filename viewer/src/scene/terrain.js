import * as T from 'three';
import { createFlatLotConfig } from './terrain-custom.js';

function distanceToPolygon(x, z, polygon) {
  let inside = false, nearest = Infinity;
  for (const [i, [ax, az]] of polygon.entries()) {
    const [bx, bz] = polygon[(i + 1) % polygon.length];
    const dx = bx - ax, dz = bz - az;
    if ((az > z) !== (bz > z) && x < ax + dx * (z - az) / dz) inside = !inside;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq ? T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / lengthSq, 0, 1) : 0;
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return inside ? 0 : nearest;
}

function cross([ax, az], [bx, bz], [x, z]) {
  return (bx - ax) * (z - az) - (bz - az) * (x - ax);
}

function clip(polygon, triangle) {
  for (let edge = 0; edge < 3 && polygon.length; edge++) {
    const a = triangle[edge], b = triangle[(edge + 1) % 3];
    polygon = polygon.flatMap((p, i) => {
      const q = polygon[(i + 1) % polygon.length];
      const pSide = cross(a, b, p), qSide = cross(a, b, q);
      const inside = pSide >= 0, nextInside = qSide >= 0;
      if (inside === nextInside) return inside ? [p] : [];
      const t = pSide / (pSide - qSide);
      const cut = [T.MathUtils.lerp(p[0], q[0], t), T.MathUtils.lerp(p[1], q[1], t)];
      return inside ? [p, cut] : [cut];
    });
  }
  return polygon;
}

export function createTerrainOps(gridData = createFlatLotConfig().grid) {
  const { x: ox, z: oz, step: st, columns: cols, rows: rws, heightsCm: hCm } = gridData;
  const pt = (column, row) => [ox + column * st, oz + row * st];
  const ht = (column, row) => hCm[row][column] / 100;
  const constantHeight = hCm.every(row => row.every(height => height === hCm[0][0]));
  const cell = (value, origin, count) => T.MathUtils.clamp(Math.floor((value - origin) / st), 0, count - 2);

  function sample(x, z, fn) {
    const c = cell(x, ox, cols), r = cell(z, oz, rws);
    const [left, top] = pt(c, r);
    const u = T.MathUtils.clamp((x - left) / st, 0, 1), v = T.MathUtils.clamp((z - top) / st, 0, 1);
    const a = fn(c, r), b = fn(c + 1, r), d = fn(c, r + 1);
    return u + v <= 1 ? a + u * (b - a) + v * (d - a)
      : fn(c + 1, r + 1) * (u + v - 1) + b * (1 - v) + d * (1 - u);
  }

  const ground = (x, z) => sample(x, z, ht);

  function grade(pads) {
    const samples = hCm.map((row, r) => row.map((cm, c) => {
      const [x, z] = pt(c, r);
      return pads.reduce((y, { polygons, elevation, apron, blend }) => {
        const distance = Math.min(...polygons.map(polygon => distanceToPolygon(x, z, polygon)));
        return T.MathUtils.lerp(elevation, y, T.MathUtils.smoothstep(distance, apron, apron + blend));
      }, cm / 100);
    }));
    return (x, z) => sample(x, z, (c, r) => samples[r][c]);
  }

  // Clip against the interpolation grid so draped surfaces cannot cut through
  // the terrain between elevation samples.
  function drape(polygon, offset = 0, tile, sampleFn = ground) {
    const positions = [], uvs = [];
    const outline = polygon.map(([x, z]) => new T.Vector2(x, z));
    for (const indices of T.ShapeUtils.triangulateShape(outline, [])) {
      const face = indices.map(i => polygon[i]);
      if (cross(...face) < 0) face.reverse();
      if (constantHeight && sampleFn === ground) {
        for (const [x, z] of [face[0], face[2], face[1]]) {
          positions.push(x, hCm[0][0] / 100 + offset, z);
          if (tile) uvs.push(x / tile[0], z / tile[1]);
        }
        continue;
      }
      const xs = face.map(p => p[0]), zs = face.map(p => p[1]);
      for (let r = cell(Math.min(...zs), oz, rws); r <= cell(Math.max(...zs), oz, rws); r++) {
        for (let c = cell(Math.min(...xs), ox, cols); c <= cell(Math.max(...xs), ox, cols); c++) {
          const a = pt(c, r), b = pt(c + 1, r), d = pt(c, r + 1), e = pt(c + 1, r + 1);
          for (const triangle of [[a, b, d], [b, e, d]]) {
            const part = clip(face, triangle);
            for (let i = 1; i < part.length - 1; i++) {
              if (Math.abs(cross(part[0], part[i], part[i + 1])) < 1e-10) continue;
              for (const [x, z] of [part[0], part[i + 1], part[i]]) {
                positions.push(x, sampleFn(x, z) + offset, z);
                if (tile) uvs.push(x / tile[0], z / tile[1]);
              }
            }
          }
        }
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    if (tile) geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();
    return geometry;
  }

  function base(polygons, sampleFn = ground) {
    let highest = -Infinity;
    for (const polygon of polygons) {
      const geometry = drape(polygon, 0, undefined, sampleFn);
      const positions = geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) highest = Math.max(highest, positions.getY(i));
      geometry.dispose();
    }
    return Number.isFinite(highest) ? highest + .025 : .025;
  }

  function edge(a, b, sampleFn = ground) {
    const delta = [b[0] - a[0], b[1] - a[1]];
    const cuts = [0, 1];
    for (const [start, change, origin] of [
      [a[0], delta[0], ox], [a[1], delta[1], oz],
      [a[0] + a[1], delta[0] + delta[1], ox + oz],
    ]) {
      if (!change) continue;
      const low = Math.min(start, start + change), high = Math.max(start, start + change);
      for (let i = Math.floor((low - origin) / st) + 1; origin + i * st < high; i++) {
        cuts.push((origin + i * st - start) / change);
      }
    }
    return [...new Set(cuts)].sort((x, y) => x - y).map(t => {
      const x = a[0] + t * delta[0], z = a[1] + t * delta[1];
      return [x, sampleFn(x, z), z];
    });
  }

  return {
    datumAhd: gridData.datumAhd ?? 0,
    groundAt: ground, gradeGround: grade, drapedGeometry: drape,
    levelBase: base, groundEdge: edge,
  };
}

const flatTerrain = createTerrainOps();
export const datumAhd = 0;
export const groundAt = flatTerrain.groundAt;
export const gradeGround = flatTerrain.gradeGround;
export const drapedGeometry = flatTerrain.drapedGeometry;
export const levelBase = flatTerrain.levelBase;
export const groundEdge = flatTerrain.groundEdge;
