import * as T from 'three';

const materials = Object.fromEntries(Object.entries({
  paint: 0xffffff, silver: 0xa2aaa6, rubber: 0x202323, glass: 0x283c46,
  trim: 0x343b39, rim: 0xbcc4c5, headlight: 0xe9ebdd, indicator: 0xe49238,
  tail: 0xa92e30, plate: 0xe1dfd2,
}).map(([name, color]) => [name, new T.MeshStandardMaterial({
  color, roughness: name === 'glass' ? .22 : .64, side: T.DoubleSide,
})]));

const cube = new T.BoxGeometry();
const wheelRadius = .36;
const halfTrack = .73;
const halfWheelbase = 1.4;
const tire = new T.CylinderGeometry(wheelRadius, wheelRadius, .23, 24);
const rim = new T.CylinderGeometry(.225, .225, .02, 16);
const hub = new T.CylinderGeometry(.104, .104, .025, 12);

function part(parent, geometry, material, name) {
  const mesh = new T.Mesh(geometry, materials[material]);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function block(parent, material, name, [x, y, z], [w, h, d]) {
  const mesh = part(parent, cube, material, name);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  return mesh;
}

function panel(parent, material, name, corners) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(corners.flatMap(v => v.toArray()), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  return part(parent, geometry, material, name);
}

export function createDelica([x, z], surfaceY) {
  const van = new T.Group();
  van.name = '1999 Mitsubishi Delica Space Gear';

  // The L400's short bonnet and tall cabin, modelled in metres with the nose at +Z.
  block(van, 'trim', 'Undercarriage', [0, .48, 0], [1.15, .31, 4.12]);
  block(van, 'paint', 'Body belt', [0, .97, .035], [1.69, .46, 4.41]);
  block(van, 'silver', 'Front bumper', [0, .64, 2.14], [1.70, .29, .31]);
  block(van, 'silver', 'Rear bumper', [0, .64, -2.135], [1.70, .25, .285]);

  for (const side of [-1, 1]) {
    const profile = new T.Shape();
    profile.moveTo(-2.02, .87);
    profile.lineTo(-2.02, .46);
    for (const axle of [-halfWheelbase, halfWheelbase]) {
      profile.lineTo(axle - .405, .46);
      profile.absarc(axle, .46, .405, Math.PI, 0, true);
    }
    profile.lineTo(1.99, .46);
    profile.lineTo(1.99, .87);
    const cladding = part(van, new T.ShapeGeometry(profile, 12), 'silver', 'Wheel arch cladding');
    cladding.rotation.y = -Math.PI / 2;
    cladding.position.x = side * .851;
    block(van, 'trim', 'Side step', [side * .839, .42, -.03], [.17, .075, 1.68]);
    block(van, 'trim', 'Sliding door rail', [side * .85, 1.16, -1.05], [.012, .018, 1.53]);
    block(van, 'trim', 'Door handle', [side * .853, 1.21, .22], [.026, .035, .14]);
    block(van, 'paint', 'Door mirror', [side * .938, 1.38, 1.49], [.23, .14, .16]);
    block(van, 'headlight', 'Headlamp', [side * .579, 1.015, 2.249], [.44, .145, .027]);
    block(van, 'indicator', 'Corner indicator', [side * .817, 1.015, 2.236], [.081, .144, .037]);
    block(van, 'tail', 'Rear lamp', [side * .713, .977, -2.178], [.224, .198, .024]);
    block(van, 'headlight', 'Reverse light', [side * .713, .904, -2.192], [.218, .047, .012]);
  }
  block(van, 'trim', 'Front grille', [0, 1.011, 2.25], [.67, .13, .036]);
  for (const y of [.976, 1.012, 1.047]) {
    block(van, 'silver', 'Grille slat', [0, y, 2.272], [.62, .012, .012]);
  }
  block(van, 'plate', 'Front number plate', [0, .653, 2.303], [.30, .12, .016]);
  block(van, 'plate', 'Rear number plate', [0, .874, -2.185], [.30, .12, .016]);

  const cabinPoint = (side, top, front) => new T.Vector3(
    side * (top ? .739 : .84), top ? 1.935 : 1.19,
    front ? (top ? 1.13 : 1.91) : (top ? -2.04 : -2.165),
  );
  const inset = (face, u, v, offset) => face[0].clone().lerp(face[1], u)
    .lerp(face[3].clone().lerp(face[2], u), v).add(offset);
  const glazed = (face, offset, windows) => {
    panel(van, 'paint', 'Cabin panel', face);
    for (const [name, left, right, bottom, top] of windows) {
      panel(van, 'glass', name, [[left, bottom], [right, bottom], [right, top], [left, top]]
        .map(([u, v]) => inset(face, u, v, offset)));
    }
  };
  for (const side of [-1, 1]) {
    glazed([cabinPoint(side, false, false), cabinPoint(side, false, true),
      cabinPoint(side, true, true), cabinPoint(side, true, false)],
    new T.Vector3(side * .009, 0, 0), [
      ['Rear quarter window', .044, .314, .145, .88],
      ['Sliding door window', .345, .668, .145, .88],
      ['Front door window', .705, .953, .167, .88],
    ]);
  }
  for (const front of [true, false]) {
    glazed([cabinPoint(-1, false, front), cabinPoint(1, false, front),
      cabinPoint(1, true, front), cabinPoint(-1, true, front)],
    new T.Vector3(0, 0, front ? .012 : -.012),
    [[front ? 'Windshield' : 'Tailgate window', .06, .94, .12, .9]]);
  }
  const roof = block(van, 'paint', 'High roof', [0, 1.977, -.455], [1.48, .105, 3.17]);
  for (const side of [-1, 1]) {
    block(van, 'trim', 'Roof drip rail', [side * .745, 1.94, -.455], [.029, .028, 3.16]);
  }

  const rack = new T.Group();
  rack.name = 'Roof rack';
  rack.position.set(0, roof.position.y + roof.scale.y / 2, roof.position.z);
  van.add(rack);
  for (const side of [-1, 1]) {
    block(rack, 'trim', 'Rack side rail', [side * .615, .22, 0], [.05, .055, 2.58]);
    for (const z of [-1.04, 0, 1.04]) {
      block(rack, 'trim', 'Rack mount', [side * .615, .105, z], [.08, .21, .12]);
    }
    block(rack, 'trim', 'Rack end rail', [0, .22, side * 1.265], [1.18, .055, .05]);
  }
  for (let i = -3; i <= 3; i++) {
    block(rack, 'trim', 'Rack crossbar', [0, .171, i * .35], [1.23, .05, .06]);
  }

  const grade = [-halfTrack, halfTrack].map(dx =>
    [-halfWheelbase, halfWheelbase].map(dz => surfaceY(x + dx, z + dz)));
  const right = new T.Vector3(1,
    (grade[1][0] + grade[1][1] - grade[0][0] - grade[0][1]) / (4 * halfTrack), 0);
  const forward = new T.Vector3(0,
    (grade[0][1] + grade[1][1] - grade[0][0] - grade[1][0]) / (4 * halfWheelbase), 1).normalize();
  const up = forward.clone().cross(right).normalize();
  right.crossVectors(up, forward);
  van.position.set(x, grade.flat().reduce((sum, y) => sum + y, 0) / 4, z);
  van.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right, up, forward));

  for (const side of [-1, 1]) {
    for (const axle of [-halfWheelbase, halfWheelbase]) {
      const wheel = new T.Group();
      wheel.name = `${axle > 0 ? 'Front' : 'Rear'} ${side > 0 ? 'right' : 'left'} wheel`;
      wheel.position.set(side * halfTrack, wheelRadius, axle);
      // Allow each wheel a little suspension travel where the pavement twists.
      const contact = new T.Vector3(wheel.position.x, 0, axle).applyQuaternion(van.quaternion).add(van.position);
      wheel.position.y += (surfaceY(contact.x, contact.z) - contact.y) / up.y;
      part(wheel, tire, 'rubber', 'Tire').rotation.z = Math.PI / 2;
      const face = part(wheel, rim, 'rim', 'Alloy rim');
      face.rotation.z = Math.PI / 2;
      face.position.x = side * .118;
      const cap = part(wheel, hub, 'trim', 'Hub');
      cap.rotation.z = Math.PI / 2;
      cap.position.x = side * .13;
      van.add(wheel);
    }
  }
  return van;
}
