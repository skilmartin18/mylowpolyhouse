import * as T from 'three';

const stem = new T.CylinderGeometry(.56, 1, 1, 7);
const leaf = new T.IcosahedronGeometry(1, 0);
const crown = new T.IcosahedronGeometry(1, 1);
const spike = new T.CylinderGeometry(.8, 1, 1, 8);
const blade = new T.BufferGeometry();
blade.setAttribute('position', new T.Float32BufferAttribute([
  0, 0, 0, -.55, .52, .12, 0, 1, -.25,
  0, 0, 0, 0, 1, -.25, .55, .52, .12,
], 3));
blade.computeVertexNormals();
const material = new T.MeshStandardMaterial({ roughness: .88 });
const bladeMaterial = new T.MeshStandardMaterial({ roughness: .88, side: T.DoubleSide });

const NATIVE_SEASON_TINTS = {
  summer: 0xfff8e6,
  autumn: 0xf7cfa4,
  winter: 0xcfdce0,
  spring: 0xf0ffe8,
};

export function setNativePlantSeason(season) {
  const tint = NATIVE_SEASON_TINTS[season] ?? 0xffffff;
  material.color.setHex(tint);
  bladeMaterial.color.setHex(tint);
}
const up = new T.Vector3(0, 1, 0);
const turn = Math.PI * (3 - Math.sqrt(5));

export const plantTypes = [
  { id: 'bush', label: 'Mixed shrub', dragWidth: 1 },
  { id: 'flowering-bush', label: 'Mixed shrub with flowers', dragWidth: 1 },
  { id: 'gum', label: 'Gum tree (eucalypt)', dragWidth: 2.6 },
  { id: 'bottlebrush', label: 'Bottlebrush', dragWidth: 1.4 },
  { id: 'banksia', label: 'Banksia', dragWidth: 1.4 },
  { id: 'grass-tree', label: 'Grass tree (Xanthorrhoea)', dragWidth: 1.2 },
  { id: 'sheoak', label: 'Sheoak (Casuarina)', dragWidth: 2.3 },
  { id: 'classic-tree', label: 'Classic low-poly tree', dragWidth: 2.5 },
  { id: 'kaffir-lime', label: 'Makrut (kaffir) lime', dragWidth: 1.8 },
  { id: 'peach', label: 'Peach tree', dragWidth: 2.2 },
  { id: 'pear', label: 'Pear tree', dragWidth: 2.1 },
  { id: 'elephant-ear', label: 'Elephant ear', dragWidth: 1.3 },
  { id: 'philodendron', label: 'Philodendron', dragWidth: 1.2 },
  { id: 'monstera', label: 'Monstera', dragWidth: 1.4 },
  { id: 'lavender', label: 'Lavender mound', dragWidth: 1 },
  { id: 'loropetalum', label: 'Purple fringe flower', dragWidth: 1.3 },
  { id: 'grevillea', label: 'Grevillea', dragWidth: 1.35 },
];

function batch(group, geometry, pieces, surface = material) {
  const mesh = new T.InstancedMesh(geometry, surface, pieces.length);
  const matrix = new T.Matrix4(), color = new T.Color();
  for (const [i, { at, size, rotation, shade }] of pieces.entries()) {
    mesh.setMatrixAt(i, matrix.compose(at, rotation, size));
    mesh.setColorAt(i, color.setHex(shade));
  }
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
}

function upright(from, to, radius, shade) {
  const direction = to.clone().sub(from);
  return {
    at: from.clone().lerp(to, .5),
    size: new T.Vector3(radius, direction.length(), radius),
    rotation: new T.Quaternion().setFromUnitVectors(up, direction.normalize()),
    shade,
  };
}

function sprig(at, size, angle, pitch, shade) {
  return {
    at,
    size: new T.Vector3(...size),
    rotation: new T.Quaternion().setFromEuler(new T.Euler(pitch, angle, 0, 'YXZ')),
    shade,
  };
}

function gumLeaves(foliage, tip, radius, random, colors) {
  for (let j = 0; j < 17; j++) {
    const a = j * turn, r = Math.sqrt((j + .5) / 17) * radius;
    const at = tip.clone().add(new T.Vector3(Math.cos(a) * r, (random() - .5) * .85, Math.sin(a) * r));
    foliage.push(sprig(at, [.23 + random() * .15, .12 + random() * .08, .35],
      a, .32 + random() * .55, colors[j % colors.length]));
  }
}

function gumTree(group, random, styled) {
  const height = .85 + random() * .30;
  const spread = .85 + random() * .30;
  const phase = random() * Math.PI * 2;
  const leanX = (random() - .5) * .6, leanZ = (random() - .5) * .6;
  const base = new T.Vector3(), fork = new T.Vector3(.18 + leanX * .4, 2.25 * height, -.1 + leanZ * .4);
  const leader = new T.Vector3(.40 + leanX, 4.2 * height, -.22 + leanZ);
  const wood = [
    upright(base, fork, .23, 0x9a8f79),
    upright(fork, leader, .14, 0xd8d0b6),
  ];
  const foliage = [];
  const branches = 7 + Math.floor(random() * 3);
  for (let i = 0; i < branches; i++) {
    const angle = phase + i * turn + random() * .28;
    const start = fork.clone().lerp(leader, i / (branches + 1));
    const reach = (2.0 - i * .12 + random() * .35) * spread * (styled ? .75 : 1);
    const elbow = start.clone().add(new T.Vector3(Math.cos(angle) * reach * .55, .67, Math.sin(angle) * reach * .55));
    const tip = start.clone().add(new T.Vector3(Math.cos(angle) * reach, 1.38, Math.sin(angle) * reach));
    wood.push(upright(start, elbow, .13 - i * .009, 0xc3b89e), upright(elbow, tip, .077 - i * .006, 0xd5c8ae));
    gumLeaves(foliage, tip, 1.0 - i * .053, random, [0x506950, 0x6a8a74, 0x819988]);
    if (styled) canopyCushions(foliage, tip, 1.07 - i * .057, random, [0x365b47, 0x52785e, 0x74927a]);
  }
  if (styled) canopyCushions(foliage, leader.clone().add(new T.Vector3(0, .45 * height, 0)),
    1.08 * spread, random, [0x406751, 0x5c8064, 0x77977d]);
  batch(group, stem, wood);
  batch(group, styled ? crown : leaf, foliage);
}

function canopyCushions(foliage, centre, radius, random, colors) {
  for (let i = 0; i < 21; i++) {
    const angle = i * turn;
    const ring = Math.sqrt((i + .5) / 21);
    const at = centre.clone().add(new T.Vector3(Math.cos(angle) * radius * ring,
      radius * (.26 * (1 - ring) + (random() - .5) * .44), Math.sin(angle) * radius * ring));
    const size = radius * (.25 + random() * .18);
    foliage.push(sprig(at, [size * 1.18, size * .72, size], angle, .24, colors[i % colors.length]));
  }
}

function floweringShrub(group, random, banksia) {
  const wood = [], foliage = [], flowers = [];
  for (let i = 0; i < 8; i++) {
    const angle = i * turn + random() * .5;
    const reach = .26 + random() * .69, height = .85 + random() * (banksia ? 1.05 : .72);
    const root = new T.Vector3(), tip = new T.Vector3(Math.cos(angle) * reach, height, Math.sin(angle) * reach);
    wood.push(upright(root, tip, .041, 0x847153));
    for (let j = 0; j < 9; j++) {
      const at = root.clone().lerp(tip, .22 + j * .08);
      const swivel = j * turn + angle;
      at.x += Math.cos(swivel) * .12;
      at.z += Math.sin(swivel) * .12;
      foliage.push(sprig(at, [banksia ? .089 : .052, .043, .30], swivel, .5 + random() * .6,
        banksia ? (j % 2 ? 0x6d8548 : 0x526d3e) : (j % 2 ? 0x597c47 : 0x3f6344)));
    }
    const end = tip.clone().add(new T.Vector3(Math.cos(angle) * (banksia ? .05 : .16), banksia ? .34 : .28,
      Math.sin(angle) * (banksia ? .05 : .16)));
    flowers.push(upright(tip, end, banksia ? .115 : .085, banksia ? 0xbd8740 : 0xab273d));
    for (let j = 0; j < 10; j++) {
      const a = j * turn;
      const at = tip.clone().lerp(end, (j + .5) / 10);
      at.x += Math.cos(a) * .06;
      at.z += Math.sin(a) * .06;
      flowers.push(sprig(at, [.052, .054, .080], a, .5, banksia ? 0xe9b953 : 0xd83c52));
    }
  }
  batch(group, stem, wood);
  batch(group, leaf, foliage);
  batch(group, spike, flowers);
}

function grassTree(group, random) {
  const crown = new T.Vector3(0, .64 + random() * .35, 0);
  batch(group, stem, [
    upright(new T.Vector3(), crown, .19, 0x3c382d),
    upright(crown, crown.clone().add(new T.Vector3(.09, 1.26, -.05)), .022, 0x725743),
    upright(crown.clone().add(new T.Vector3(.09, .98, -.04)),
      crown.clone().add(new T.Vector3(.12, 1.45, -.06)), .051, 0x9d896b),
  ]);
  const tuft = Array.from({ length: 60 }, (_, i) => sprig(crown.clone(),
    [.023 + random() * .024, .62 + random() * .72, .73], i * turn, .5 + random() * 1.15,
    [0x607548, 0x758749, 0x8c9859][i % 3]));
  batch(group, blade, tuft, bladeMaterial);
}

function classicTree(group, random) {
  const height = 5 + random() * 1.5, radius = 1.9 + random() * .6;
  const lean = (random() - .5) * .2, phase = random() * Math.PI * 2;
  batch(group, stem, [sprig(new T.Vector3(0, height * .38, 0),
    [radius * .105, height * .76, radius * .105], 0, lean, 0x746351)]);
  const colors = [0x566b49, 0x697f52, 0x81935d, 0x879a70];
  batch(group, crown, Array.from({ length: 6 }, (_, j) => {
    const theta = j * 2.4 + phase;
    const offset = j ? radius * (.42 + .07 * (j % 3)) : 0;
    return sprig(new T.Vector3(Math.cos(theta) * offset, height * (j ? .65 + .035 * (j % 4) : .81),
      Math.sin(theta) * offset), [radius * .55, radius * (.49 + .08 * (j % 2)), radius * .52], theta, 0, colors[j % 4]);
  }));
}

function sheoak(group, random, styled) {
  const fork = new T.Vector3(.13, 1.45, -.06), leader = new T.Vector3(.36, 5.15, -.24);
  const wood = [upright(new T.Vector3(), fork, .19, 0x5f5145), upright(fork, leader, .12, 0x71604c)];
  const foliage = [];
  const phase = random() * Math.PI * 2;
  for (let i = 0; i < 14; i++) {
    const angle = phase + i * turn + (random() - .5) * .45;
    const root = fork.clone().lerp(leader, .04 + i * .06);
    const reach = 1.75 - i * .07 + random() * .36;
    const elbow = root.clone().add(new T.Vector3(Math.cos(angle) * reach * .55, .44, Math.sin(angle) * reach * .55));
    const tip = root.clone().add(new T.Vector3(Math.cos(angle) * reach, .38 + random() * .32, Math.sin(angle) * reach));
    wood.push(upright(root, elbow, .08 - i * .003, 0x746352),
      upright(elbow, tip, .042 - i * .001, 0x827565));
    if (!styled) gumLeaves(foliage, tip, .65, random, [0x56654c, 0x758264, 0x929a78]);
    if (styled) canopyCushions(foliage, tip, .8 - i * .025, random, [0x53634b, 0x718161, 0x929c79]);
  }
  if (styled) canopyCushions(foliage, leader.clone().add(new T.Vector3(0, .35, 0)), .8,
    random, [0x53634b, 0x718161, 0x929c79]);
  batch(group, stem, wood);
  batch(group, styled ? crown : leaf, foliage);
}

function fruitTree(group, random, peach) {
  const wood = [], foliage = [], fruits = [];
  const fork = new T.Vector3(.06, peach ? 1.18 : .86, 0);
  wood.push(upright(new T.Vector3(), fork, peach ? .17 : .14, peach ? 0x836454 : 0x8c7961));
  for (let i = 0; i < 9; i++) {
    const angle = i * turn + random() * .36;
    const spread = (peach ? 1.66 : 1.2) * (.55 + random() * .45);
    const tip = fork.clone().add(new T.Vector3(Math.cos(angle) * spread,
      (peach ? .85 : 1.1) + random() * .85, Math.sin(angle) * spread));
    wood.push(upright(fork, tip, .077, peach ? 0x957761 : 0x9c8b70));
    for (let j = 0; j < 16; j++) {
      const a = j * turn + angle, r = Math.sqrt((j + .5) / 16) * .64;
      const at = tip.clone().add(new T.Vector3(Math.cos(a) * r, (random() - .5) * .81, Math.sin(a) * r));
      const pitch = .44 + random() * .55;
      foliage.push(sprig(at, peach ? [.083, .039, .29] : [.128, .043, .225], a, pitch,
        (peach ? [0x537742, 0x749148, 0x91a359] : [0x2d5535, 0x416d3b, 0x619048])[j % 3]));
      if (!peach) {
        const second = at.clone().add(new T.Vector3(Math.sin(a) * .12, -.065, Math.cos(a) * .12));
        foliage.push(sprig(second, [.077, .035, .12], a, pitch, 0x426b3e));
      }
      if (j % 7 === 0) fruits.push(sprig(at.clone().add(new T.Vector3(0, -.17, 0)),
        peach ? [.113, .106, .11] : [.075, .085, .075], a, 0,
        (peach ? [0xe8a365, 0xeb8369, 0xf3b480] : [0x719a39, 0x91ac43, 0x497e34])[Math.floor(j / 7)]));
    }
  }
  batch(group, stem, wood);
  batch(group, leaf, foliage);
  batch(group, crown, fruits);
}

function pearTree(group, random) {
  const wood = [], foliage = [], fruits = [];
  const leader = new T.Vector3(.08, 2.6, -.05);
  wood.push(upright(new T.Vector3(), leader, .16, 0x857a63));
  for (let i = 0; i < 10; i++) {
    const angle = i * turn;
    const root = leader.clone().multiplyScalar(.30 + i * .06);
    const reach = 1.05 - i * .065 + random() * .28;
    const tip = root.clone().add(new T.Vector3(Math.cos(angle) * reach, .77, Math.sin(angle) * reach));
    wood.push(upright(root, tip, .068, 0x95836b));
    for (let j = 0; j < 17; j++) {
      const a = j * turn + angle, r = Math.sqrt((j + .5) / 17) * .53;
      const at = tip.clone().add(new T.Vector3(Math.cos(a) * r, (random() - .5) * .86, Math.sin(a) * r));
      foliage.push(sprig(at, [.135, .047, .22], a, .65 + random() * .48,
        [0x476637, 0x628247, 0x78914f][j % 3]));
      if (j % 8 === 0) fruits.push(sprig(at.clone().add(new T.Vector3(0, -.18, 0)),
        [.079, .113, .078], a, 0, [0x9cad57, 0xb7af60][j % 2 + i % 2]));
    }
  }
  batch(group, stem, wood);
  batch(group, leaf, foliage);
  batch(group, crown, fruits);
}

function leafShape(outline, holes = []) {
  const shape = new T.Shape(outline.map(([x, y]) => new T.Vector2(x, y)));
  for (const [x, y, rx, ry] of holes) {
    const opening = new T.Path();
    opening.absellipse(x, y, rx, ry, 0, Math.PI * 2, true);
    shape.holes.push(opening);
  }
  const geometry = new T.ShapeGeometry(shape, 8);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i);
    positions.setZ(i, -.30 * x * x + .24 * y - .18 * y * y);
  }
  geometry.computeVertexNormals();
  return geometry;
}

const elephantLeaf = leafShape([[0, .17], [-.36, 0], [-.59, .14], [-.65, .38], [-.53, .64],
  [-.29, .83], [0, 1.07], [.29, .83], [.53, .64], [.65, .38], [.59, .14], [.36, 0]]);
const philodendronLeaf = leafShape([[0, 0], [-.20, .09], [-.36, .34], [-.32, .62], [-.19, .82],
  [0, 1.1], [.19, .82], [.32, .62], [.36, .34], [.20, .09]]);
const monsteraLeaf = leafShape([[0, .10], [-.29, 0], [-.54, .12], [-.55, .28], [-.28, .31],
  [-.58, .38], [-.54, .52], [-.24, .51], [-.49, .67], [-.39, .79], [-.19, .69], [-.26, .9],
  [0, 1.05], [.23, .95], [.16, .73], [.39, .83], [.50, .69], [.27, .57], [.54, .57],
  [.58, .40], [.29, .35], [.51, .28], [.48, .13], [.28, .03]],
  [[-.13, .39, .052, .078], [.13, .47, .052, .073], [-.075, .62, .036, .064]]);

const tropical = {
  'elephant-ear': { blade: elephantLeaf, count: 8, length: 1.12, rise: 1.04, reach: .52, pitch: 1.18,
    colors: [0x426940, 0x628b51, 0x80a568], stem: 0x81966d },
  philodendron: { blade: philodendronLeaf, count: 17, length: .81, rise: .48, reach: .52, pitch: 1.09,
    colors: [0x235038, 0x386b46, 0x6a8f4d], stem: 0x6d5245 },
  monstera: { blade: monsteraLeaf, count: 11, length: 1.0, rise: .69, reach: .57, pitch: 1.24,
    colors: [0x26583b, 0x3c7549, 0x5b8c51], stem: 0x668252 },
};

function tropicalPlant(group, random, config) {
  const stems = [], leaves = [];
  for (let i = 0; i < config.count; i++) {
    const angle = i * turn + random() * .45;
    const reach = config.reach * (.48 + random() * .88);
    const at = new T.Vector3(Math.sin(angle) * reach, config.rise * (.51 + random() * .71), Math.cos(angle) * reach);
    stems.push(upright(new T.Vector3(0, .025, 0), at, .024, config.stem));
    const length = config.length * (.65 + random() * .55);
    leaves.push(sprig(at, [length * (.80 + random() * .33), length, length], angle,
      config.pitch + (random() - .5) * .58, config.colors[i % config.colors.length]));
  }
  batch(group, stem, stems);
  batch(group, config.blade, leaves, bladeMaterial);
}

const ornamental = {
  lavender: { height: .53, width: .66, bloom: .18, thin: .037, leaf: [0x6a8067, 0x86947c],
    tones: [0x775190, 0xa57dc1], plume: true },
  loropetalum: { height: .78, width: .85, bloom: .11, thin: .11, leaf: [0x523143, 0x773b57, 0x8d5063],
    tones: [0xbb527e, 0xe180a7], plume: false },
  grevillea: { height: .70, width: .91, bloom: .16, thin: .048, leaf: [0x536d3f, 0x788653],
    tones: [0xcf6260, 0xed9b75], plume: false },
};

function ornamentalShrub(group, random, config, styled) {
  const foliage = [], flowers = [];
  if (styled) {
    canopyCushions(foliage, new T.Vector3(0, .30, 0), config.width * .76, random, config.leaf);
  }
  for (let i = 0; i < 38; i++) {
    const angle = i * turn, spread = Math.sqrt((i + .5) / 38);
    const at = new T.Vector3(Math.cos(angle) * spread * config.width,
      .19 + Math.sqrt(1 - spread * spread) * config.height + random() * .18,
      Math.sin(angle) * spread * config.width);
    for (let j = 0; j < 3; j++) foliage.push(sprig(at.clone().multiplyScalar(1 - j * .21),
      [config.thin, .047, .22], angle + j * 1.7, .62 + random() * .83, config.leaf[(i + j) % config.leaf.length]));
    const tip = at.clone().add(new T.Vector3(0, config.bloom + random() * .07, 0));
    flowers.push(config.plume ? upright(at, tip, .042, config.tones[i % 2])
      : sprig(tip, [.098, .051, .071], angle, .56, config.tones[i % 2]));
  }
  batch(group, styled ? crown : leaf, foliage);
  batch(group, config.plume ? spike : crown, flowers);
}

const builders = new Map([
  ['gum', gumTree], ['grass-tree', grassTree], ['sheoak', sheoak], ['classic-tree', classicTree],
  ['bottlebrush', (group, random) => floweringShrub(group, random, false)],
  ['banksia', (group, random) => floweringShrub(group, random, true)],
  ['kaffir-lime', (group, random) => fruitTree(group, random, false)],
  ['peach', (group, random) => fruitTree(group, random, true)],
  ['pear', pearTree],
  ...Object.entries(tropical).map(([id, config]) => [id, (group, random) => tropicalPlant(group, random, config)]),
  ...Object.entries(ornamental).map(([id, config]) => [id, (group, random, styled) =>
    ornamentalShrub(group, random, config, styled)]),
]);

export function makeNativePlant({ x, z, seed, scale, species, styled }, y) {
  const group = new T.Group();
  group.name = plantTypes.find(type => type.id === species).label;
  group.position.set(x, y, z);
  group.scale.setScalar(scale);
  T.MathUtils.seededRandom(seed);
  builders.get(species)(group, T.MathUtils.seededRandom, styled);
  return group;
}
