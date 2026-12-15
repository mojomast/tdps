import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const ink = 0x181624, white = 0xfff2d6;
const outfits = [
  { style: 'varsity', top: 0xc32528, sleeves: white, pants: 0x233858, shoes: white, skin: 0x804127, hair: ink, height: 1.05, width: 1.16 },
  { style: 'tourist', top: 0x00a7a1, sleeves: 0x00a7a1, pants: 0xe9bb76, shoes: 0xb55b30, skin: 0xf6bb7e, hair: 0x663721, height: 0.93, width: 1.04 },
  { style: 'jogger', top: 0x563d93, sleeves: 0x563d93, pants: 0x392960, shoes: 0xff8144, skin: 0xae684e, hair: 0x392331, height: 1, width: 0.83 },
  { style: 'commuter', top: 0x353841, sleeves: 0x353841, pants: 0x24_23_2b, shoes: ink, skin: 0xd39d75, hair: 0xafa69b, height: 1.08, width: 0.95 },
  { style: 'fisher', top: 0xeaaa26, sleeves: 0xeaaa26, pants: 0x3a5446, shoes: 0x603421, skin: 0xe1a577, hair: 0xa3411d, height: 0.94, width: 1.21 },
  { style: 'denim', top: 0x3877ae, sleeves: 0x3877ae, pants: 0x413637, shoes: 0xba1c28, skin: 0xa65735, hair: 0x241729, height: 1.02, width: 0.87 },
  { style: 'courier', top: 0x679235, sleeves: 0x547a2a, pants: 0x282931, shoes: 0xd2ee31, skin: 0xebb282, hair: 0x502617, height: 0.96, width: 0.9 },
  { style: 'sailor', top: white, sleeves: white, pants: 0x24466d, shoes: white, skin: 0x783b23, hair: 0x26202c, height: 1.03, width: 1.1 },
  { style: 'rocker', top: 0x25232c, sleeves: ink, pants: 0x695878, shoes: ink, skin: 0xf9bc8a, hair: 0xe23564, height: 0.95, width: 0.88 },
  { style: 'professor', top: 0x986138, sleeves: 0x986138, pants: 0x544432, shoes: 0x3a201d, skin: 0xb46642, hair: 0xdfdbcb, height: 1.04, width: 0.98 },
  { style: 'hoops', top: 0xfe6533, sleeves: 0x8d5132, pants: 0x272a38, shoes: 0xf84324, skin: 0x8d5132, hair: ink, height: 1.1, width: 0.95 },
  { style: 'hoodie', top: 0xdfc0cf, sleeves: 0xdfc0cf, pants: 0x356f76, shoes: white, skin: 0xf6c593, hair: 0xfec854, height: 0.91, width: 0.96 },
] as const;

/** Bake clothing details into the moving joint they belong to: one draw per joint. */
export function makeRunner(look: number) {
  const { style, top, sleeves, pants, shoes, skin, hair, width, height } = outfits[look % outfits.length];
  const root = new THREE.Group(), hips = new THREE.Group(), torso = new THREE.Group(), head = new THREE.Group();
  root.name = `plainclothes:${style}`;
  root.scale.set(width, height, width);
  root.add(hips);
  hips.add(torso);
  torso.add(head);
  head.position.y = 0.65;
  const parts = new Map<THREE.Group, THREE.BufferGeometry[]>();
  function shape(joint: THREE.Group, color: number, x: number, y: number, z: number, w: number, h: number, d: number, oval = false, tilt = 0) {
    const g = oval ? new THREE.SphereGeometry(0.5, 12, 8) : new THREE.BoxGeometry();
    g.scale(w, h, d).rotateZ(tilt).translate(x, y, z);
    const tint = new THREE.Color(color);
    const n = g.getAttribute('position').count;
    const colors = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    for (let i = 0; i < n; i++) colors.setXYZ(i, tint.r, tint.g, tint.b);
    g.setAttribute('color', colors);
    if (!parts.has(joint)) parts.set(joint, []);
    parts.get(joint)!.push(g);
    return g;
  }
  // Outfit coordinates are hip-relative. Move hats, hair and glasses with the face.
  const wear = (color: number, x: number, y: number, z: number, w: number, h: number, d: number, oval = false, tilt = 0) => {
    const joint = y > head.position.y ? head : torso;
    return shape(joint, color, x, y - joint.position.y, z, w, h, d, oval, tilt);
  };
  const cap = (color: number) => {
    wear(color, 0, 0.96, 0, 0.37, 0.25, 0.4, true);
    wear(color, 0, 0.91, 0.18, 0.34, 0.04, 0.32, true);
  };
  const shortSleeve = ['hoops', 'tourist', 'courier', 'sailor'].includes(style);
  const shorts = ['hoops', 'tourist', 'courier'].includes(style);
  wear(top, 0, 0.28, 0, 0.47, 0.64, 0.3);
  wear(top, 0, 0.49, 0, 0.6, 0.28, 0.335, true);
  wear(skin, 0, 0.64, 0, 0.15, 0.18, 0.14);
  wear(skin, 0, 0.8, 0.04, 0.32, 0.41, 0.33, true);
  wear(skin, 0, 0.765, 0.2, 0.045, 0.06, 0.06);
  wear(ink, 0, 0.825, 0.2, 0.22, 0.025, 0.025);
  wear(0x572b26, 0, 0.706, 0.186, 0.085, 0.012, 0.016);
  if (style !== 'professor') wear(hair, 0, 0.93, -0.01, 0.34, 0.23, 0.36, true);
  for (const side of [-1, 1]) {
    wear(ink, side * 0.079, 0.81, 0.188, 0.15, 0.097, 0.065, style !== 'commuter');
    wear(ink, side * 0.145, 0.82, 0.104, 0.023, 0.024, 0.17);
    wear(skin, side * 0.15, 0.78, 0.026, 0.065, 0.11, 0.06, true);
  }
  wear(white, -0.18, 0.79, 0.026, 0.036, 0.075, 0.046, true);
  switch (style) {
    case 'varsity':
      cap(0x24365e);
      wear(white, 0, 0.28, 0.162, 0.025, 0.63, 0.03);
      wear(white, 0, 0.016, 0, 0.49, 0.066, 0.31);
      wear(white, 0.12, 0.4, 0.175, 0.09, 0.13, 0.02, false, 0.16);
      break;
    case 'tourist':
      wear(0xffcc74, 0, 1, 0, 0.38, 0.16, 0.39);
      wear(0xd5994e, 0, 0.92, 0, 0.59, 0.06, 0.55, true);
      wear(hair, 0, 0.733, 0.191, 0.17, 0.044, 0.052, true);
      for (let i = 0; i < 9; i++) wear(i % 2 ? white : 0xff8134, (i % 3 - 1) * 0.145, 0.08 + Math.floor(i / 3) * 0.17, 0.156, 0.1, 0.06, 0.02, true, i * 1.9);
      break;
    case 'jogger':
      wear(hair, 0, 1.045, -0.14, 0.27, 0.27, 0.26, true);
      wear(0xff7149, 0, 0.9, 0.018, 0.37, 0.055, 0.39);
      wear(white, 0, 0.385, 0, 0.49, 0.084, 0.345);
      wear(0xff7149, 0, 0.291, 0, 0.49, 0.077, 0.33);
      break;
    case 'commuter':
      wear(white, 0, 0.339, 0.153, 0.19, 0.52, 0.022);
      wear(0xb21a34, 0, 0.4, 0.177, 0.063, 0.39, 0.023);
      for (const side of [-1, 1]) wear(0x555864, side * 0.1, 0.428, 0.174, 0.08, 0.39, 0.032, false, -side * 0.32);
      break;
    case 'fisher':
      wear(0x457268, 0, 0.986, 0, 0.38, 0.29, 0.41, true);
      wear(0x294744, 0, 0.93, 0, 0.375, 0.08, 0.39);
      wear(hair, 0, 0.674, 0.106, 0.33, 0.25, 0.27, true);
      wear(top, 0, 0.01, 0, 0.53, 0.36, 0.37);
      wear(ink, 0, 0.21, 0.19, 0.025, 0.78, 0.02);
      break;
    case 'denim':
      wear(hair, 0, 0.86, -0.105, 0.52, 0.56, 0.42, true);
      for (let i = 0; i < 7; i++) wear(hair, Math.sin(i) * 0.19, 0.94 + Math.cos(i) * 0.135, 0, 0.185, 0.2, 0.26, true);
      wear(white, 0, 0.29, 0.166, 0.155, 0.59, 0.035);
      for (const side of [-1, 1]) wear(0x649cd3, side * 0.158, 0.327, 0.175, 0.118, 0.128, 0.026);
      break;
    case 'courier':
      cap(0xddeb27);
      wear(0xf38236, 0, 0.24, -0.237, 0.54, 0.64, 0.28);
      wear(ink, 0, 0.282, 0.174, 0.084, 0.724, 0.041, false, 0.61);
      wear(ink, 0.095, 0.15, 0.202, 0.28, 0.14, 0.084, false, 0.27);
      break;
    case 'sailor':
      for (let i = 0; i < 5; i++) wear(0x264573, 0, 0.03 + i * 0.118, 0, 0.48, 0.052, 0.34);
      wear(0xbd3137, 0, 0.624, 0, 0.36, 0.1, 0.37, true);
      wear(hair, 0, 0.993, 0, 0.43, 0.28, 0.44, true);
      break;
    case 'rocker':
      wear(hair, 0.055, 1.015, -0.017, 0.16, 0.34, 0.315, true, -0.34);
      wear(0xddd9dc, 0, 0.36, 0.17, 0.035, 0.56, 0.032, false, -0.38);
      wear(0xe23564, 0, 0.056, 0, 0.49, 0.072, 0.32);
      break;
    case 'professor':
      wear(hair, 0, 0.845, -0.096, 0.392, 0.235, 0.3, true);
      wear(hair, 0, 0.725, 0.19, 0.182, 0.061, 0.056, true);
      wear(white, 0, 0.33, 0.16, 0.165, 0.515, 0.022);
      wear(0x462d27, 0, 0.54, 0.19, 0.182, 0.072, 0.05);
      break;
    case 'hoops':
      wear(white, 0, 0.91, 0.01, 0.364, 0.07, 0.38);
      wear(white, 0, 0.389, 0.17, 0.19, 0.046, 0.032);
      wear(white, 0.023, 0.266, 0.17, 0.055, 0.236, 0.031, false, -0.38);
      break;
    case 'hoodie':
      wear(top, 0, 0.828, -0.083, 0.49, 0.56, 0.458, true);
      wear(0xb8859f, 0, 0.138, 0.146, 0.35, 0.18, 0.123, true);
      for (const side of [-1, 1]) wear(white, side * 0.063, 0.46, 0.18, 0.022, 0.26, 0.02);
  }
  const limbs = [-1, 1].map(sign => {
    const arm = new THREE.Group(), leg = new THREE.Group(), shin = new THREE.Group();
    torso.add(arm);
    hips.add(leg);
    leg.add(shin);
    arm.position.set(0.285 * sign, 0.5, 0);
    leg.position.x = 0.118 * sign;
    shin.position.y = -0.41;
    shape(arm, skin, 0, -0.17, 0, 0.144, 0.403, 0.155, true);
    if (style !== 'hoops') shape(arm, sleeves, 0, -0.12, 0, 0.196, shortSleeve ? 0.34 : 0.48, 0.224, true);
    const forearm = shape(arm, shortSleeve ? skin : sleeves, 0, 0, 0, 0.151, 0.147, 0.39, true);
    forearm.rotateX(0.55).translate(0, -0.39, 0.12);
    shape(arm, skin, 0, -0.49, 0.31, 0.14, 0.15, 0.18, true);
    shape(leg, pants, 0, -0.21, 0, 0.213, 0.48, 0.235);
    shape(shin, shorts ? skin : pants, 0, -0.2, 0, shorts ? 0.147 : 0.18, 0.44, 0.19);
    if (shorts) shape(shin, white, 0, -0.33, 0, 0.155, 0.15, 0.2);
    shape(shin, shoes, 0, -0.42, 0.06, 0.195, 0.13, 0.35);
    shape(shin, white, 0, -0.477, 0.06, 0.198, 0.028, 0.351);
    return { sign, arm, leg, shin };
  });
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  for (const [joint, pieces] of parts) {
    joint.add(new THREE.Mesh(mergeGeometries(pieces), material));
    pieces.forEach(g => g.dispose());
  }
  const marker = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.19, 4), new THREE.MeshBasicMaterial({ color: 0xff4628 }));
  marker.rotation.z = Math.PI;
  const star = new THREE.Shape();
  star.moveTo(1, 0);
  for (let i = 1; i < 20; i++) {
    const r = i % 2 ? 0.35 : i % 4 ? 0.68 : 1;
    star.lineTo(Math.cos(i * Math.PI / 10) * r, Math.sin(i * Math.PI / 10) * r);
  }
  const flash = new THREE.Mesh(new THREE.ShapeGeometry(star), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, depthWrite: false, transparent: true }));
  flash.visible = false;
  root.add(marker, flash);
  return { root, hips, torso, head, marker, limbs, flash };
}

export const wardrobeSize = outfits.length;
