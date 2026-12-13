export function getRenderQuality({ width, pixelRatio = 1, coarsePointer = false, lowResolution }) {
  const mobile = lowResolution ?? (coarsePointer || width <= 768);
  return {
    antialias: !mobile,
    pixelRatio: Math.min(pixelRatio, mobile ? 1 : 2),
    shadows: !mobile,
    shadowMapSize: mobile ? 1024 : 2048,
  };
}

export function applyShadowQuality(light, quality) {
  if (light.shadow.mapSize.x === quality.shadowMapSize && light.shadow.mapSize.y === quality.shadowMapSize) return;
  light.shadow.map?.dispose();
  light.shadow.map = null;
  light.shadow.mapPass?.dispose();
  light.shadow.mapPass = null;
  light.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
  light.shadow.needsUpdate = true;
}

export function readLowResolution(storage) {
  try {
    const saved = storage?.getItem('mylowpolyhouse.lowResolution');
    return saved === 'true' ? true : saved === 'false' ? false : undefined;
  } catch { return undefined; }
}

export function createRenderQualitySettings({ input, storage, initial, onChange }) {
  input.checked = initial;
  const change = () => {
    try { storage?.setItem('mylowpolyhouse.lowResolution', String(input.checked)); } catch {}
    onChange(input.checked);
  };
  input.addEventListener('change', change);
  return { dispose() { input.removeEventListener('change', change); } };
}