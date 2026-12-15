/**
 * GRIPTAPE — Terry rider model runtime (geometry decode, materials, textures).
 *
 * The Terry character (from Terry-Revised.blend) replaces the old procedural
 * skater. Its meshes are pre-baked into game rider-local space by part so the
 * procedural IK skeleton in RiderBody can articulate them directly:
 *
 *   torso / head / cap brim  -> torsoGroup / headGroup
 *   upperArm / forearm / hand -> arm -> elbow -> hand groups
 *   thigh / shin / shoe       -> leg -> knee -> foot groups
 *
 * Geometry is embedded as base64 typed arrays (terryGeometry.ts) so the rig
 * constructs synchronously and works headless in node tests. Textures are
 * real image assets (terryTextures.ts): in the browser they stream in through
 * THREE.TextureLoader and swap onto flat average-colour fallbacks; offline
 * (node) the fallbacks stay in place.
 */
import * as THREE from 'three';
import { TERRY_PARTS, TERRY_MESH_NAMES, type TerryPartId } from './terryGeometry';
import {
  TERRY_TEXTURE_URLS,
  TERRY_TEXTURE_FALLBACKS,
  TERRY_SOLID_COLORS,
  type TerryTextureKey,
} from './terryTextures';

interface DecodedPart {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array | Uint32Array;
}

/** Decoded typed arrays are immutable and shared across rig instances. */
const decodedParts: Partial<Record<TerryPartId, DecodedPart>> = {};

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodePart(id: TerryPartId): DecodedPart {
  const cached = decodedParts[id];
  if (cached) return cached;
  const data = TERRY_PARTS[id];
  const positions = new Float32Array(decodeBase64(data.positions).buffer);
  const normals = new Float32Array(decodeBase64(data.normals).buffer);
  const uvs = new Float32Array(decodeBase64(data.uvs).buffer);
  const indexBytes = decodeBase64(data.indices).buffer;
  const indices = data.indexType === 'u16' ? new Uint16Array(indexBytes) : new Uint32Array(indexBytes);
  const decoded: DecodedPart = { positions, normals, uvs, indices };
  decodedParts[id] = decoded;
  return decoded;
}

/** Build a fresh BufferGeometry for a Terry part (shares the decoded arrays). */
export function buildTerryGeometry(id: TerryPartId): THREE.BufferGeometry {
  const data = TERRY_PARTS[id];
  const decoded = decodePart(id);
  const geo = new THREE.BufferGeometry();
  geo.name = `terryGeo_${id}`;
  geo.setAttribute('position', new THREE.BufferAttribute(decoded.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(decoded.normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(decoded.uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(decoded.indices, 1));
  for (const group of data.groups) {
    geo.addGroup(group.start, group.count, group.material);
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** True when image textures can be streamed (browser DOM available). */
function canLoadTextures(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/**
 * Owns the Terry character's materials + streamed textures for one rider rig.
 * Each material starts with its texture's average colour so the first frames
 * read correctly before the image finishes decoding.
 */
export class TerryRiderModel {
  readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly textures: THREE.Texture[] = [];
  private readonly loader: THREE.TextureLoader | null;
  private disposed = false;

  constructor() {
    this.loader = canLoadTextures() ? new THREE.TextureLoader() : null;
  }

  /** Create a named, shadow-casting mesh for a Terry part. */
  createMesh(part: TerryPartId): THREE.Mesh {
    const data = TERRY_PARTS[part];
    const geometry = buildTerryGeometry(part);
    this.geometries.push(geometry);
    const mats = data.materialKeys.map((key) => this.materialFor(key));
    const material: THREE.Material | THREE.Material[] = mats.length === 1 ? mats[0] : mats;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = TERRY_MESH_NAMES[part];
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    return mesh;
  }

  /**
   * Cream instep/tongue dome that plugs the open sneaker collar. The source
   * sneaker is a cup with a dark interior, which reads as a hole from directly
   * above in the first-person look-down view; this low dome fills it so the
   * shoes still read as white sneakers when the rider looks at the deck.
   */
  createShoeTop(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(1, 14, 8);
    geometry.scale(0.046, 0.012, 0.068);
    geometry.translate(-0.001, 0.01, -0.038);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    this.geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, this.materialFor('shoe_top'));
    mesh.name = 'terry_shoeTop';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  }

  private materialFor(key: string): THREE.MeshStandardMaterial {
    const existing = this.materials.get(key);
    if (existing) return existing;
    const solid = TERRY_SOLID_COLORS[key];
    const fallback = solid ?? TERRY_TEXTURE_FALLBACKS[key as TerryTextureKey] ?? '#8c8c8c';
    const mat = new THREE.MeshStandardMaterial({
      name: `terry-${key}`,
      color: fallback,
      roughness: key === 'cap_brim' || key === 'shoe_top' ? 0.8 : 0.82,
      metalness: 0.0,
    });
    mat.needsUpdate = true;
    this.materials.set(key, mat);
    if (!solid && this.loader) this.streamTexture(key as TerryTextureKey, mat);
    return mat;
  }

  private streamTexture(key: TerryTextureKey, mat: THREE.MeshStandardMaterial): void {
    const url = TERRY_TEXTURE_URLS[key];
    if (!url) return;
    const texture = this.loader!.load(
      url,
      (loaded) => {
        if (this.disposed) {
          loaded.dispose();
          return;
        }
        // Swap the streamed illustration in over the flat fallback colour.
        mat.map = loaded;
        mat.color.set('#ffffff');
        mat.needsUpdate = true;
      },
      undefined,
      () => {
        // Keep the flat fallback colour if the image cannot be fetched.
      },
    );
    texture.name = `terry-tex-${key}`;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = 4;
    this.textures.push(texture);
  }

  /** Debug/test helper: list material keys created so far. */
  getMaterialKeys(): string[] {
    return [...this.materials.keys()];
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
    for (const t of this.textures) t.dispose();
    this.textures.length = 0;
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
  }
}

export type { TerryPartId };
