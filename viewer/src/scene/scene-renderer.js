const shadowStates = new WeakMap();

export function renderScene(renderer, scene, camera) {
  if (!renderer.shadowMap.enabled) return renderer.render(scene, camera);
  let state = shadowStates.get(renderer);
  if (!state) {
    const gl = renderer.getContext();
    // Reserve shader slots for material textures, UVs, normals and projected lights.
    const budget = Math.max(0, Math.min(
      gl.getParameter(gl.MAX_VARYING_VECTORS) - 8,
      gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) - 8,
    ));
    state = { budget, selected: new Set() };
    shadowStates.set(renderer, state);
  }
  const lights = [];
  scene.traverseVisible(object => {
    if (object.isLight && object.castShadow && camera.layers.test(object.layers)) lights.push(object);
  });
  const priority = light => light.isDirectionalLight ? 0 : light.isSpotLight ? 1 : 2;
  if (lights.length > state.budget) {
    lights.sort((a, b) => priority(a) - priority(b) || Number(b.intensity > 0) - Number(a.intensity > 0));
  }
  const selected = new Set(lights.slice(0, state.budget));
  if (selected.size !== state.selected.size || [...selected].some(light => !state.selected.has(light))) {
    renderer.shadowMap.needsUpdate = true;
    state.selected = selected;
  }
  const suppressed = lights.slice(state.budget);
  for (const light of suppressed) light.castShadow = false;
  try {
    return renderer.render(scene, camera);
  } finally {
    for (const light of suppressed) light.castShadow = true;
  }
}
