import * as T from 'three';

export function createUnderlayController(scene, defaultElevation = 0.2, { uploadAsset, resolveAsset } = {}) {
  const group = new T.Group();
  group.name = 'Reference underlay';
  scene.add(group);

  let mesh = null;
  let texture = null;
  let aspect = 1;
  const defaults = {
    visible: false,
    opacity: 0.45,
    width: 24,
    x: 0,
    z: 0,
    y: defaultElevation,
    rotation: 0,
    filename: '',
    assetId: null,
    assetUrl: null,
    dataUrl: null,
    calibration: null,
  };
  let state = { ...defaults };
  let generation = 0;

  const getState = () => structuredClone(state);

  function syncMesh() {
    if (!mesh) return;
    mesh.visible = state.visible;
    mesh.material.opacity = state.opacity;
    mesh.position.set(state.x, state.y, state.z);
    mesh.rotation.set(-Math.PI / 2, 0, state.rotation);
    mesh.scale.set(state.width, state.width / aspect, 1);
  }

  function decodeImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode reference image. Re-upload the reference image.'));
      img.src = url;
    });
  }

  async function setState(next) {
    const request = ++generation;
    if (next === null) { clear(); state = { ...defaults }; return getState(); }
    if (!next || typeof next !== 'object') throw new Error('Invalid reference underlay settings.');
    const candidate = { ...defaults, ...structuredClone(next) };
    for (const key of ['opacity', 'width', 'x', 'z', 'y', 'rotation']) {
      if (!Number.isFinite(candidate[key])) throw new Error(`Invalid reference underlay ${key}.`);
    }
    if (candidate.opacity < 0.05 || candidate.opacity > 1 || candidate.width < 2 || candidate.width > 200) {
      throw new Error('Reference underlay opacity or width is out of range.');
    }
    if (typeof candidate.visible !== 'boolean' || typeof candidate.filename !== 'string' ||
        ['assetId', 'assetUrl', 'dataUrl'].some(key => candidate[key] !== null && typeof candidate[key] !== 'string')) {
      throw new Error('Invalid reference underlay image reference.');
    }
    if (candidate.calibration !== null && (!Array.isArray(candidate.calibration.points) ||
        candidate.calibration.points.length !== 2 || !candidate.calibration.points.every(point =>
          Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)) ||
        !Number.isFinite(candidate.calibration.realMetres) || candidate.calibration.realMetres <= 0)) {
      throw new Error('Invalid reference underlay calibration.');
    }
    let url = candidate.dataUrl || candidate.assetUrl;
    if (candidate.assetId && resolveAsset) url = await resolveAsset(candidate.assetId);
    if (candidate.assetId && !url) throw new Error(`Reference asset ${candidate.assetId} is missing. Re-upload the reference image.`);
    if (url) {
      const img = await decodeImage(url);
      if (request !== generation) return getState();
      state = candidate;
      if (texture) texture.dispose();
      texture = new T.Texture(img);
      texture.colorSpace = T.SRGBColorSpace;
      texture.needsUpdate = true;
      aspect = Math.max(0.1, img.width / Math.max(1, img.height));
      if (!mesh) {
        const mat = new T.MeshBasicMaterial({
          map: texture,
          transparent: true,
          opacity: state.opacity,
          depthWrite: false,
          side: T.DoubleSide,
        });
        mesh = new T.Mesh(new T.PlaneGeometry(1, 1), mat);
        mesh.renderOrder = 2;
        group.add(mesh);
      } else {
        mesh.material.map = texture;
        mesh.material.needsUpdate = true;
      }
    } else {
      if (request !== generation) return getState();
      clear();
      state = candidate;
      state.visible = false;
    }
    syncMesh();
    return getState();
  }

  async function loadImageFile(file) {
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) {
      throw new Error('Choose a PNG, JPEG, or WebP reference image up to 20 MiB.');
    }
    const request = ++generation;
    let reference;
    if (uploadAsset) {
      const asset = await uploadAsset(file);
      if (!asset?.id) throw new Error('Reference image upload did not return an asset ID.');
      reference = { assetId: asset.id, assetUrl: asset.url ?? null, dataUrl: null };
    } else {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      reference = { assetId: null, assetUrl: null, dataUrl };
    }
    if (request !== generation) return getState();
    return setState({ ...state, ...reference, filename: file.name, visible: true, calibration: null });
  }

  async function migrateAsset() {
    if (!state.dataUrl || !uploadAsset) return getState();
    const response = await fetch(state.dataUrl);
    const blob = await response.blob();
    const asset = await uploadAsset(new File([blob], state.filename || 'reference.png', { type: blob.type }));
    if (!asset?.id) throw new Error('Reference image upload did not return an asset ID.');
    return setState({ ...state, assetId: asset.id, assetUrl: asset.url ?? null, dataUrl: null });
  }

  function update(patch) {
    if (typeof patch.visible === 'boolean') state.visible = patch.visible;
    if (Number.isFinite(patch.opacity)) state.opacity = Math.max(0.05, Math.min(1, patch.opacity));
    if (Number.isFinite(patch.width)) state.width = Math.max(2, Math.min(200, patch.width));
    if (Number.isFinite(patch.x)) state.x = patch.x;
    if (Number.isFinite(patch.z)) state.z = patch.z;
    if (Number.isFinite(patch.y)) state.y = patch.y;
    if (Number.isFinite(patch.rotation)) state.rotation = patch.rotation;
    syncMesh();
    return getState();
  }

  function calibrateTwoPoints(p1, p2, realMetres) {
    if (![p1, p2].every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) {
      return { error: 'Calibration needs two valid reference points.' };
    }
    const measured = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    if (!Number.isFinite(measured) || measured < 0.05 || !Number.isFinite(realMetres) || realMetres <= 0) {
      return { error: 'Calibration distance must be greater than 0.' };
    }
    const factor = realMetres / measured;
    state.width = Math.max(2, Math.min(200, state.width * factor));
    state.calibration = { points: [p1.slice(), p2.slice()], realMetres };
    syncMesh();
    return { width: state.width };
  }

  function clear() {
    generation++;
    if (mesh) {
      group.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh = null;
    }
    if (texture) {
      texture.dispose();
      texture = null;
    }
    state.visible = false;
    state.filename = '';
    state.assetId = null;
    state.assetUrl = null;
    state.dataUrl = null;
    state.calibration = null;
  }

  return {
    get state() { return getState(); },
    get hasImage() { return Boolean(mesh); },
    loadImageFile,
    getState,
    setState,
    migrateAsset,
    update,
    calibrateTwoPoints,
    clear,
  };
}
