import * as T from 'three';

const boxGeometry = new T.BoxGeometry();
const cylinderGeometry = new T.CylinderGeometry(1, 1, 1, 20);
const mats = {
  wood: new T.MeshStandardMaterial({ color: 0x8c644b, roughness: 0.82 }),
  cabinet: new T.MeshStandardMaterial({ color: 0x2d3334, roughness: 0.7 }),
  black: new T.MeshStandardMaterial({ color: 0x161d21, roughness: 0.5 }),
  screen: new T.MeshStandardMaterial({ color: 0x304f5c, roughness: 0.27, metalness: 0.2 }),
  metal: new T.MeshStandardMaterial({ color: 0x596566, roughness: 0.45, metalness: 0.5 }),
  speaker: new T.MeshStandardMaterial({ color: 0x4a5353, roughness: 0.85 }),
  white: new T.MeshStandardMaterial({ color: 0xeaece5, roughness: 0.45 }),
  slot: new T.MeshStandardMaterial({ color: 0x303a38, roughness: 0.9 }),
  led: new T.MeshStandardMaterial({ color: 0x74d9b0, emissive: 0x1c6b4d, emissiveIntensity: 0.5 }),
  filament: new T.MeshStandardMaterial({ color: 0xe58c36, roughness: 0.65 }),
};

export const ELECTRONICS_MODELS = [
  { id: 'av-unit', label: 'AV unit / sound system', dragWidth: 1.8 },
  { id: 'hifi-system', label: 'Hi-fi system with amplifier', dragWidth: 1.6 },
  { id: 'floor-speaker', label: 'Floor-standing speaker', dragWidth: 0.3 },
  { id: 'bookshelf-speaker', label: 'Bookshelf speaker', dragWidth: 0.2 },
  { id: 'pc-desk', label: 'PC at desk', dragWidth: 1.5 },
  { id: 'server-rack', label: 'Small server rack', dragWidth: 0.65 },
  { id: '3d-printer', label: '3D printer', dragWidth: 0.6 },
  { id: 'smart-socket', label: 'Smart wall socket', dragWidth: 0.15, defaultSurfaceOffset: 0.3 },
  { id: 'smart-plug', label: 'Smart plug', dragWidth: 0.08, defaultSurfaceOffset: 0.3 },
].map(meta => ({
  ...meta, category: 'Electronics', scalable: true, rotatable: true, isPlant: false, indoor: true,
}));

function box(group, name, mat, [x, y, z], [w, h, d]) {
  const mesh = new T.Mesh(boxGeometry, mats[mat]);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function cylinder(group, name, mat, [x, y, z], radius, depth) {
  const mesh = new T.Mesh(cylinderGeometry, mats[mat]);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.scale.set(radius, depth, radius);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function disc(group, name, mat, x, y, z, radius, depth) {
  const mesh = cylinder(group, name, mat, [x, y, z], radius, depth);
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}

function speaker(group, width, height, depth) {
  box(group, 'Speaker cabinet', 'cabinet', [0, height / 2, 0], [width, height, depth]);
  disc(group, 'Woofer surround', 'black', 0, height * 0.38, depth / 2 + 0.004, width * 0.37, 0.008);
  disc(group, 'Woofer cone', 'speaker', 0, height * 0.38, depth / 2 + 0.01, width * 0.27, 0.006);
  disc(group, 'Tweeter', 'metal', 0, height * 0.77, depth / 2 + 0.007, width * 0.16, 0.01);
}

function socket(group, x, y, z, factor = 1) {
  for (const side of [-1, 1]) {
    const slot = box(group, 'Angled socket pin slot', 'slot',
      [x + side * 0.012 * factor, y + 0.009 * factor, z],
      [0.004 * factor, 0.017 * factor, 0.002 * factor]);
    slot.rotation.z = side * 0.53;
  }
  box(group, 'Earth pin slot', 'slot', [x, y - 0.012 * factor, z], [0.004 * factor, 0.014 * factor, 0.002 * factor]);
}

export function buildElectronicsModel(kind) {
  const group = new T.Group();
  switch (kind) {
    case 'av-unit':
      group.name = 'AV unit / sound system';
      box(group, 'Media console', 'wood', [0, 0.25, 0], [1.8, 0.5, 0.43]);
      box(group, 'Console shelves', 'black', [0, 0.28, 0.218], [1.35, 0.3, 0.012]);
      box(group, 'AV receiver', 'cabinet', [0, 0.27, 0.24], [0.65, 0.12, 0.15]);
      box(group, 'Receiver display', 'screen', [0, 0.28, 0.32], [0.28, 0.035, 0.008]);
      disc(group, 'Receiver knob', 'metal', 0.25, 0.28, 0.323, 0.026, 0.01);
      box(group, 'Television frame', 'black', [0, 1.03, -0.07], [1.5, 0.88, 0.06]);
      box(group, 'Television screen', 'screen', [0, 1.03, -0.036], [1.42, 0.8, 0.008]);
      box(group, 'Television stand', 'metal', [0, 0.57, -0.07], [0.32, 0.12, 0.19]);
      box(group, 'Soundbar', 'black', [0, 0.54, 0.15], [1.0, 0.08, 0.08]);
      break;
    case 'hifi-system':
      group.name = 'Hi-fi system with amplifier';
      for (const x of [-0.29, 0.29]) {
        for (const z of [-0.2, 0.2]) {
          box(group, 'Hi-fi rack foot', 'black', [x, 0.035, z], [0.045, 0.07, 0.045]);
          box(group, 'Hi-fi rack upright', 'metal', [x, 0.35, z], [0.035, 0.56, 0.035]);
        }
      }
      for (const y of [0.09, 0.35, 0.6]) box(group, 'Hi-fi rack shelf', 'wood', [0, y, 0], [0.68, 0.04, 0.46]);
      box(group, 'Amplifier', 'cabinet', [0, 0.22, 0], [0.56, 0.18, 0.4]);
      box(group, 'Amplifier faceplate', 'metal', [0, 0.22, 0.208], [0.56, 0.16, 0.016]);
      for (const x of [-0.15, -0.035]) {
        box(group, 'Amplifier VU meter', 'screen', [x, 0.245, 0.22], [0.085, 0.038, 0.008]);
        const needle = box(group, 'VU meter needle', 'white', [x, 0.247, 0.225], [0.003, 0.026, 0.002]);
        needle.rotation.z = -0.4;
      }
      disc(group, 'Amplifier volume knob', 'black', 0.19, 0.225, 0.227, 0.035, 0.022);
      for (const x of [0.03, 0.085]) disc(group, 'Amplifier tone knob', 'black', x, 0.18, 0.225, 0.013, 0.018);
      disc(group, 'Amplifier power light', 'led', -0.24, 0.18, 0.221, 0.005, 0.006);
      for (let i = 0; i < 7; i++) box(group, 'Amplifier top vent', 'slot', [-0.15 + i * 0.04, 0.312, -0.05], [0.012, 0.004, 0.14]);
      box(group, 'Network / CD player', 'black', [0, 0.435, 0], [0.56, 0.13, 0.36]);
      box(group, 'Player display', 'screen', [-0.15, 0.445, 0.185], [0.14, 0.04, 0.008]);
      box(group, 'CD tray', 'metal', [0.065, 0.455, 0.185], [0.21, 0.008, 0.008]);
      disc(group, 'Player control knob', 'metal', 0.23, 0.43, 0.19, 0.017, 0.014);
      box(group, 'Turntable deck', 'black', [0, 0.66, 0], [0.57, 0.075, 0.41]);
      cylinder(group, 'Turntable platter', 'metal', [-0.055, 0.703, 0], 0.155, 0.012);
      cylinder(group, 'Vinyl record', 'black', [-0.055, 0.711, 0], 0.145, 0.004);
      cylinder(group, 'Record centre label', 'filament', [-0.055, 0.715, 0], 0.04, 0.004);
      cylinder(group, 'Tonearm pivot', 'metal', [0.205, 0.72, -0.11], 0.025, 0.045);
      const tonearm = box(group, 'Turntable tonearm', 'metal', [0.17, 0.744, -0.02], [0.012, 0.012, 0.2]);
      tonearm.rotation.y = -0.35;
      box(group, 'Turntable cartridge', 'black', [0.136, 0.731, 0.075], [0.025, 0.022, 0.035]);
      for (const [x, name] of [[-0.64, 'Left hi-fi speaker'], [0.64, 'Right hi-fi speaker']]) {
        const tower = new T.Group();
        tower.name = name;
        tower.position.x = x;
        speaker(tower, 0.27, 0.91, 0.33);
        box(tower, 'Speaker plinth', 'black', [0, 0.025, 0], [0.31, 0.05, 0.37]);
        group.add(tower);
      }
      break;
    case 'floor-speaker':
      group.name = 'Floor-standing speaker';
      box(group, 'Speaker plinth', 'black', [0, 0.025, 0], [0.3, 0.05, 0.34]);
      speaker(group, 0.25, 0.95, 0.28);
      break;
    case 'bookshelf-speaker':
      group.name = 'Bookshelf speaker';
      speaker(group, 0.2, 0.32, 0.23);
      break;
    case 'pc-desk':
      group.name = 'PC at desk';
      box(group, 'Desktop', 'wood', [0, 0.74, 0], [1.5, 0.06, 0.7]);
      for (const x of [-0.67, 0.67]) box(group, 'Desk leg', 'metal', [x, 0.355, 0], [0.06, 0.71, 0.62]);
      box(group, 'Monitor stand', 'metal', [0, 0.81, -0.16], [0.24, 0.1, 0.15]);
      box(group, 'Monitor frame', 'black', [0, 1.05, -0.19], [0.65, 0.39, 0.04]);
      box(group, 'Monitor screen', 'screen', [0, 1.05, -0.167], [0.6, 0.34, 0.006]);
      box(group, 'Keyboard', 'black', [0, 0.782, 0.12], [0.47, 0.024, 0.16]);
      box(group, 'Mouse', 'cabinet', [0.36, 0.79, 0.13], [0.07, 0.04, 0.11]);
      box(group, 'PC tower', 'cabinet', [0.49, 0.25, -0.04], [0.2, 0.5, 0.43]);
      box(group, 'PC front panel', 'black', [0.49, 0.26, 0.181], [0.17, 0.46, 0.01]);
      disc(group, 'PC power light', 'led', 0.49, 0.42, 0.189, 0.012, 0.004);
      break;
    case 'server-rack':
      group.name = 'Small server rack';
      box(group, 'Rack cabinet', 'cabinet', [0, 0.55, 0], [0.62, 1.1, 0.65]);
      box(group, 'Rack front', 'black', [0, 0.57, 0.327], [0.54, 0.96, 0.014]);
      for (let i = 0; i < 5; i++) {
        const y = 0.2 + i * 0.17;
        box(group, 'Rack server', 'metal', [0, y, 0.338], [0.48, 0.13, 0.012]);
        box(group, 'Ventilation grille', 'black', [-0.08, y, 0.346], [0.25, 0.055, 0.004]);
        for (let j = 0; j < 3; j++) disc(group, 'Status light', 'led', 0.14 + j * 0.025, y, 0.35, 0.006, 0.004);
      }
      for (const x of [-0.28, 0.28]) box(group, 'Rack rail', 'black', [x, 0.57, 0.344], [0.025, 0.95, 0.02]);
      break;
    case '3d-printer':
      group.name = '3D printer';
      for (const x of [-0.22, 0.22]) {
        for (const z of [-0.2, 0.2]) box(group, 'Printer rubber foot', 'black', [x, 0.015, z], [0.055, 0.03, 0.055]);
        box(group, 'Printer frame upright', 'metal', [x, 0.35, -0.12], [0.035, 0.6, 0.04]);
        box(group, 'Printer lead screw', 'white', [x + (x < 0 ? 0.03 : -0.03), 0.35, -0.12], [0.009, 0.56, 0.009]);
      }
      box(group, 'Printer base', 'cabinet', [0, 0.06, 0], [0.55, 0.06, 0.52]);
      box(group, 'Printer top rail', 'metal', [0, 0.66, -0.12], [0.49, 0.035, 0.04]);
      box(group, 'Bed rail', 'metal', [0, 0.105, 0.01], [0.055, 0.025, 0.43]);
      box(group, 'Heated print bed', 'metal', [0, 0.135, 0.035], [0.4, 0.025, 0.39]);
      box(group, 'Print bed surface', 'black', [0, 0.15, 0.035], [0.38, 0.005, 0.37]);
      box(group, 'Printer X gantry', 'metal', [0, 0.36, -0.105], [0.44, 0.03, 0.035]);
      box(group, 'Extruder carriage', 'filament', [0.04, 0.335, -0.065], [0.09, 0.1, 0.065]);
      box(group, 'Extruder fan shroud', 'black', [0.04, 0.33, -0.025], [0.064, 0.065, 0.018]);
      disc(group, 'Extruder fan', 'metal', 0.04, 0.33, -0.012, 0.023, 0.006);
      cylinder(group, 'Printer nozzle', 'metal', [0.04, 0.272, -0.055], 0.007, 0.026);
      for (let i = 0; i < 6; i++) {
        cylinder(group, 'Printed part layer', 'filament', [0.04, 0.161 + i * 0.017, -0.055],
          0.041 - i * 0.003, 0.017);
      }
      box(group, 'Spool support', 'metal', [0.15, 0.715, -0.12], [0.025, 0.1, 0.025]);
      disc(group, 'Filament spool', 'black', 0.15, 0.81, -0.12, 0.11, 0.06);
      disc(group, 'Wound filament', 'filament', 0.15, 0.81, -0.087, 0.088, 0.008);
      disc(group, 'Spool hub', 'black', 0.15, 0.81, -0.08, 0.025, 0.008);
      const feed = box(group, 'Filament feed', 'filament', [0.095, 0.54, -0.065], [0.004, 0.34, 0.004]);
      feed.rotation.z = -0.3;
      box(group, 'Printer control housing', 'cabinet', [0.16, 0.115, 0.275], [0.18, 0.11, 0.08]);
      box(group, 'Printer control screen', 'screen', [0.14, 0.12, 0.32], [0.115, 0.06, 0.008]);
      disc(group, 'Printer control knob', 'metal', 0.22, 0.12, 0.325, 0.014, 0.012);
      break;
    case 'smart-socket':
      group.name = 'Smart wall socket';
      box(group, 'Wall socket faceplate', 'white', [0, 0.043, 0], [0.15, 0.086, 0.016]);
      for (const x of [-0.036, 0.036]) {
        socket(group, x, 0.042, 0.01);
        box(group, 'Socket switch', 'white', [x, 0.074, 0.01], [0.021, 0.013, 0.006]);
        disc(group, 'Socket status light', 'led', x + 0.019, 0.073, 0.014, 0.002, 0.002);
      }
      break;
    case 'smart-plug':
      group.name = 'Smart plug';
      box(group, 'Smart plug body', 'white', [0, 0.047, 0], [0.075, 0.094, 0.055]);
      socket(group, 0, 0.052, 0.029, 1);
      disc(group, 'Plug status light', 'led', 0, 0.083, 0.03, 0.004, 0.003);
      break;
    default:
      throw new Error(`Unknown electronics model: ${kind}`);
  }
  return group;
}
