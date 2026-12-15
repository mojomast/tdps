import * as THREE from 'three';
import crowd from './crowd.json';

// Reduced rider parts, generated once by scripts/terry/crowd.mjs. Source
// geometry stays immutable while individual actors reshape their own copies.
type Part = keyof typeof crowd;
const templates = new Map<Part, THREE.BufferGeometry>();
let atlas: THREE.Texture | undefined;

export function crowdMaterial() {
  if (!atlas && typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
    atlas = new THREE.TextureLoader().load(new URL('./textures/crowd.webp', import.meta.url).href);
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.anisotropy = 4;
  }
  return new THREE.MeshStandardMaterial({ vertexColors: true, map: atlas ?? null, roughness: 0.87 });
}

function decode(value: string) {
  return Uint8Array.from(atob(value), ch => ch.charCodeAt(0)).buffer;
}

export function crowdPart(id: Part) {
  const template = templates.get(id);
  if (template) return template.clone();
  const data = new Int16Array(decode(crowd[id][0]));
  const count = data.length / 5;
  const pos = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const uv = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
  for (let i = 0; i < count; i++) {
    const j = i * 5;
    pos.setXYZ(i, data[j] / 32000, data[j + 1] / 32000, data[j + 2] / 32000);
    if (id === 'terryHead' || id === 'terryTorso') {
      uv.setXY(i, data[j + 3] / 64000 + (id === 'terryTorso' ? 0.5 : 0), 0.04 + 0.96 * data[j + 4] / 32000);
    } else uv.setXY(i, 0.5, 0.02);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', pos);
  geo.setAttribute('uv', uv);
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array(decode(crowd[id][1])), 1));
  geo.computeVertexNormals();
  templates.set(id, geo);
  return geo.clone();
}
