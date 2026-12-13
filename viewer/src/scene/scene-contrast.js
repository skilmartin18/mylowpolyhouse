import { Color } from 'three';

const dark = new Color('#172017');
const light = new Color('#ffffff');
const luminance = color => .2126 * color.r + .7152 * color.g + .0722 * color.b;
const contrast = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);

export function getSceneTextContrast({ skyCenter, skyEdge }) {
  // Three.js colors are already linear, as required for relative luminance.
  const backgrounds = [luminance(skyCenter), luminance(skyEdge)];
  const minimumContrast = color => Math.min(...backgrounds.map(value => contrast(luminance(color), value)));
  return minimumContrast(light) > minimumContrast(dark)
    ? { color: '#ffffff', halo: '#111c34' }
    : { color: '#172017', halo: '#ffffff' };
}
