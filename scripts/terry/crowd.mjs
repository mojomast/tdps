// node --experimental-strip-types scripts/terry/crowd.mjs
// Generate the lower-detail crowd mesh from the existing, illustrated rider.
import { writeFileSync } from 'node:fs';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { TERRY_PARTS } from '../../src/player/terry/terryGeometry.ts';

await MeshoptSimplifier.ready;
const result = {};
for (const [name, data] of Object.entries(TERRY_PARTS)) {
  if (name === 'terryCapBrim') continue;
  const decode = (key, Type) => new Type(Uint8Array.from(Buffer.from(data[key], 'base64')).buffer);
  const vertices = decode('positions', Float32Array);
  const uv = decode('uvs', Float32Array);
  const indices = decode('indices', data.indexType === 'u16' ? Uint16Array : Uint32Array);
  const count = name === 'terryHead' ? 3100 : name === 'terryTorso' ? 1400 : 420;
  const [reduced] = MeshoptSimplifier.simplify(Uint32Array.from(indices), vertices, 3, count * 3, 0.015);
  const [remap, length] = MeshoptSimplifier.compactMesh(reduced);
  const packed = new Int16Array(length * 5);
  for (let i = 0; i < remap.length; i++) {
    const j = remap[i];
    if (j >= length) continue;
    for (let k = 0; k < 3; k++) packed[j * 5 + k] = Math.round(vertices[i * 3 + k] * 32000);
    for (let k = 0; k < 2; k++) packed[j * 5 + 3 + k] = Math.round(uv[i * 2 + k] * 32000);
  }
  result[name] = [Buffer.from(packed.buffer).toString('base64'), Buffer.from(Uint16Array.from(reduced).buffer).toString('base64')];
}
writeFileSync(new URL('../../src/player/terry/crowd.json', import.meta.url), JSON.stringify(result));
