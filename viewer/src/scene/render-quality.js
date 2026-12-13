export function getRenderQuality({ width, pixelRatio = 1, coarsePointer = false }) {
  const mobile = coarsePointer || width <= 768;
  return {
    antialias: !mobile,
    pixelRatio: Math.min(pixelRatio, mobile ? 1 : 1.5),
    shadows: !mobile,
    shadowMapSize: 1024,
  };
}