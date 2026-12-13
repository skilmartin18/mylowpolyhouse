export function getCameraSpan(view, aspect) {
  // Saved desktop zoom must not shrink the minimum portrait width.
  const portraitZoom = aspect < 1 ? Math.max(1, view.zoom ?? 1) : 1;
  return Math.max(view.height, view.width * portraitZoom / aspect) / 2;
}
