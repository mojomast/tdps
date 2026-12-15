import * as THREE from 'three';
import { materials } from '../rendering/Materials';
import { makeSignPlane } from './kit/DistrictKit';

interface StripOptions {
  from: [number, number];
  to: [number, number];
  width: number;
  material?: THREE.Material;
  centerLine?: boolean;
  sidewalks?: boolean;
  lamps?: boolean;
  palms?: boolean;
  y?: number;
}

const PALM_SEED = { value: 1 };

function palmGeometry(): { trunk: THREE.CylinderGeometry; frond: THREE.ConeGeometry } {
  return {
    trunk: new THREE.CylinderGeometry(0.15, 0.24, 5.2, 7, 6),
    frond: new THREE.ConeGeometry(0.34, 2.7, 4, 1, true),
  };
}

function makePalm(heightScale = 1): THREE.Group {
  const g = new THREE.Group();
  const geos = palmGeometry();
  const trunk = new THREE.Mesh(geos.trunk, materials.bark);
  trunk.position.y = 2.6 * heightScale;
  trunk.scale.set(1, heightScale, 1);
  trunk.rotation.z = (Math.sin(PALM_SEED.value * 2.3) * 0.06);
  trunk.castShadow = true;
  g.add(trunk);
  const crown = new THREE.Group();
  crown.position.set(trunk.rotation.z * -3.5, 5.2 * heightScale, 0);
  const count = 8;
  for (let i = 0; i < count; i++) {
    const frond = new THREE.Mesh(geos.frond, materials.palmLeaf);
    const a = (i / count) * Math.PI * 2 + PALM_SEED.value * 1.7;
    frond.position.set(Math.cos(a) * 1.05, 0.25 - (i % 2) * 0.22, Math.sin(a) * 1.05);
    frond.rotation.order = 'YXZ';
    frond.rotation.y = -a;
    frond.rotation.z = -1.18 - (i % 2) * 0.22;
    frond.scale.set(1, 1, 0.22);
    frond.castShadow = true;
    crown.add(frond);
  }
  const nut = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), materials.bark);
  nut.position.y = -0.05;
  crown.add(nut);
  g.add(crown);
  geoCachePalms.add(geos.trunk);
  geoCachePalms.add(geos.frond);
  return g;
}
const geoCachePalms = new Set<THREE.BufferGeometry>();

function addLamp(group: THREE.Group, x: number, z: number, y = 0.05): void {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.095, 4.4, 8), materials.steelDark);
  pole.position.set(x, y + 2.2, z);
  pole.castShadow = true;
  group.add(pole);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.07, 0.07), materials.steelDark);
  arm.position.set(x, y + 4.35, z);
  group.add(arm);
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 10, 8),
    new THREE.MeshStandardMaterial({ color: '#ffe2ad', emissive: '#ffb85c', emissiveIntensity: 0.9, roughness: 0.4 }),
  );
  globe.position.set(x + 0.38, y + 4.2, z);
  group.add(globe);
}

function addStrip(group: THREE.Group, o: StripOptions): void {
  const dx = o.to[0] - o.from[0];
  const dz = o.to[1] - o.from[1];
  const length = Math.hypot(dx, dz);
  if (length < 0.5) return;
  const yaw = Math.atan2(dx, dz);
  const segment = new THREE.Group();
  segment.position.set((o.from[0] + o.to[0]) / 2, 0, (o.from[1] + o.to[1]) / 2);
  segment.rotation.y = yaw;
  group.add(segment);

  const y = o.y ?? 0.011;
  const mat = o.material ?? materials.asphalt;
  const road = new THREE.Mesh(new THREE.BoxGeometry(o.width, 0.03, length + 0.4), mat);
  road.position.y = y - 0.015;
  road.receiveShadow = true;
  segment.add(road);

  if (o.sidewalks !== false) {
    for (const side of [-1, 1]) {
      const sw = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, length + 0.5), materials.concreteLight);
      sw.position.set(side * (o.width / 2 + 1.02), 0.035, 0);
      sw.receiveShadow = true;
      segment.add(sw);
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, length + 0.5), materials.concrete);
      curb.position.set(side * (o.width / 2 + 0.02), 0.045, 0);
      curb.receiveShadow = true;
      segment.add(curb);
    }
  }

  if (o.centerLine !== false) {
    const dashMat = materials.yellow;
    const dashGeo = new THREE.BoxGeometry(0.16, 0.012, 2.3);
    const count = Math.max(1, Math.floor(length / 5.2));
    const inst = new THREE.InstancedMesh(dashGeo, dashMat, count);
    const m = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      const z = -length / 2 + 2.6 + i * 5.2;
      m.makeTranslation(0, y + 0.012, z);
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = true;
    segment.add(inst);
  }
  // Edge lines
  for (const side of [-1, 1]) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.011, length), materials.cream);
    line.position.set(side * (o.width / 2 - 0.55), y + 0.011, 0);
    segment.add(line);
  }

  if (o.lamps !== false) {
    const count = Math.max(2, Math.floor(length / 15));
    for (let i = 0; i < count; i++) {
      const z = -length / 2 + 4 + (i * (length - 8)) / Math.max(1, count - 1);
      const side = i % 2 === 0 ? 1 : -1;
      // Convert local offset into world-ish coordinates within the group.
      const lx = side * (o.width / 2 + 1.1);
      const wx = o.from[0] + (o.to[0] - o.from[0]) * ((z + length / 2) / length);
      const wz = o.from[1] + (o.to[1] - o.from[1]) * ((z + length / 2) / length);
      const nx = Math.cos(yaw) * lx;
      const nz = -Math.sin(yaw) * lx;
      addLamp(group, wx + nx, wz + nz);
    }
  }

  if (o.palms !== false) {
    const count = Math.max(2, Math.floor(length / 13));
    for (let i = 0; i < count; i++) {
      PALM_SEED.value += 1;
      const z = -length / 2 + 6 + (i * (length - 10)) / Math.max(1, count - 1);
      const side = i % 2 === 0 ? -1 : 1;
      const lx = side * (o.width / 2 + 1.15);
      const wx = o.from[0] + (o.to[0] - o.from[0]) * ((z + length / 2) / length);
      const wz = o.from[1] + (o.to[1] - o.from[1]) * ((z + length / 2) / length);
      const nx = Math.cos(yaw) * lx;
      const nz = -Math.sin(yaw) * lx;
      const palm = makePalm(0.86 + (i % 3) * 0.12);
      palm.position.set(wx + nx, 0.02, wz + nz);
      palm.rotation.y = PALM_SEED.value * 1.9;
      group.add(palm);
    }
  }
}

function addOverheadSign(
  group: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  title: string,
  sub: string,
  bg: string,
  fg: string,
  accent: string,
): void {
  const sign = makeSignPlane(7.2, 1.75, (ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, w, 18);
    ctx.fillRect(0, h - 12, w, 12);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 5;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = fg;
    ctx.font = '900 86px Impact, "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, w / 2, h * 0.44);
    ctx.font = '700 30px "Courier New", monospace';
    ctx.fillStyle = accent;
    ctx.fillText(sub, w / 2, h * 0.79);
  });
  sign.position.set(x, y, z);
  sign.rotation.y = rotY;
  group.add(sign);

  // Support posts
  const postMat = materials.steelDark;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 4.2, 8), postMat);
    const px = x + Math.cos(rotY) * side * 3.15;
    const pz = z - Math.sin(rotY) * side * 3.15;
    post.position.set(px, 2.1, pz);
    post.castShadow = true;
    group.add(post);
  }
}

/** Builds the avenues, bridges and street furniture connecting the five districts. */
export function buildConnectors(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:connectors';

  // Dark base below everything so the horizon never shows through gaps.
  const base = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), materials.asphaltCracked ?? materials.asphalt);
  base.rotation.x = -Math.PI / 2;
  base.position.set(0, -0.09, 0);
  base.receiveShadow = true;
  group.add(base);

  // Avenues from Embarcadero Plaza to each district.
  addStrip(group, { from: [-36, 0], to: [-72, 0], width: 11.5 });
  addStrip(group, { from: [0, -36], to: [0, -68], width: 11.5 });
  addStrip(group, { from: [0, 36], to: [0, 68], width: 12 });
  addStrip(group, { from: [36, 6], to: [74, 12], width: 13 });

  // Decorative plaza aprons at junctions.
  // Each junction apron uses its destination district's surface language
  // instead of a single plaza checker-tile carpet bleeding into every avenue.
  const aprons: [number, number, number, number, THREE.Material][] = [
    [-72, 0, 9, 9, materials.concreteLight],
    [0, -68, 9, 9, materials.asphaltCracked],
    [0, 68, 9, 9, materials.wood],
    [72, 12, 9, 9, materials.concreteDark],
  ];
  for (const [x, z, w, d, mat] of aprons) {
    const apron = new THREE.Mesh(new THREE.BoxGeometry(w, 0.035, d), mat);
    apron.position.set(x, 0.02, z);
    apron.receiveShadow = true;
    group.add(apron);
  }

  // Gateway signs at each connector, angled to greet skaters leaving the plaza.
  addOverheadSign(group, -53, 4.7, 0, Math.PI / 2, 'TIDEWATER', 'SKATEPARK  ←  WEST', '#173e47', '#f6ead8', '#f2b33d');
  addOverheadSign(group, 0, 4.7, -53, 0, 'MARIGOLD ST.', 'DOWNTOWN  ↑  NORTH', '#3a1f36', '#f6ead8', '#e3437a');
  addOverheadSign(group, 0, 4.7, 52, Math.PI, 'CORAL BAY', 'BOARDWALK  ↓  SOUTH', '#1f5f70', '#f6ead8', '#f08d62');
  addOverheadSign(group, 53, 4.7, 9.5, -Math.PI / 2, 'DOCKYARD', 'WORKS  →  EAST', '#4a251f', '#f6ead8', '#f2b33d');

  // Tree-line / low fencing suggestions on the outer base plane along routes.
  const hedgeMat = materials.palmLeaf;
  const shrubGeo = new THREE.IcosahedronGeometry(0.85, 1);
  const shrubCount = 42;
  const shrubs = new THREE.InstancedMesh(shrubGeo, hedgeMat, shrubCount);
  const dummy = new THREE.Object3D();
  let idx = 0;
  const pushShrub = (x: number, z: number, s: number) => {
    if (idx >= shrubCount) return;
    dummy.position.set(x, 0.35 * s, z);
    dummy.scale.set(s * 1.25, s * 0.8, s * 1.25);
    dummy.rotation.set(0, idx * 1.31, 0);
    dummy.updateMatrix();
    shrubs.setMatrixAt(idx++, dummy.matrix);
  };
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    pushShrub(-40 - t * 26, -8.6 - (i % 2), 1 + (i % 3) * 0.25);
    pushShrub(-40 - t * 26, 8.6 + (i % 2), 1 + ((i + 1) % 3) * 0.25);
    pushShrub(-8.6 - (i % 2), -40 - t * 24, 1 + (i % 3) * 0.22);
    pushShrub(8.6 + (i % 2), -40 - t * 24, 1 + ((i + 2) % 3) * 0.22);
  }
  shrubs.count = idx;
  shrubs.instanceMatrix.needsUpdate = true;
  shrubs.castShadow = true;
  shrubs.receiveShadow = true;
  group.add(shrubs);

  return group;
}
