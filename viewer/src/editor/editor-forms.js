export function parseLotPolygon(text) {
  if (!text.trim()) return null;
  const points = text.trim().split(/\r?\n/).map((line, index) => {
    const fields = line.trim().split(/[,\s]+/);
    const values = fields.map(Number);
    if (fields.length !== 2 || !values.every(Number.isFinite)) {
      throw new Error(`Parcel line ${index + 1} must contain exactly two numbers: x, z in metres.`);
    }
    return values;
  });
  if (points.length < 3) throw new Error('A custom parcel needs at least three points.');
  return points;
}
