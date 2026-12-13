export function getRenderQuality({ width, pixelRatio = 1, coarsePointer = false, lowResolution }) {
  const mobile = lowResolution ?? (coarsePointer || width <= 768);
  return {
    antialias: !mobile,
    pixelRatio: Math.min(pixelRatio, mobile ? 1 : 1.5),
    shadows: !mobile,
    shadowMapSize: 1024,
  };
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