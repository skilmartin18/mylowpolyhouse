import { createFlatLotConfig, normalizeTerrainConfig } from './terrain-custom.js';

// Match the renderer's generic fallback, never a site-specific elevation source.
export function snapshotTerrainConfig(config) {
  return structuredClone(config === undefined || config === null
    ? createFlatLotConfig()
    : normalizeTerrainConfig(config));
}
