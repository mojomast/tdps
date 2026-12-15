/**
 * GRIPTAPE — procedural materials + canvas textures for the player rig.
 * Self-contained (does not depend on src/rendering/Materials.ts) so the rig
 * can load in node tests and never blocks on other modules.
 * Owner: rig agent.
 */
import * as THREE from 'three';
import { buildPalette, type Palette, type ResolvedPlayerColors } from './colors';
import {
  DECK_TEX_W,
  DECK_TEX_H,
  WOOD_TEX_W,
  WOOD_TEX_H,
  CLOTH_TEX_W,
  CLOTH_TEX_H,
  SLEEVE_TEX_W,
  SLEEVE_TEX_H,
  SHOE_TEX_W,
  SHOE_TEX_H,
  SOCK_TEX_W,
  SOCK_TEX_H,
  drawDeckGraphic,
  drawGripTop,
  drawWoodEdge,
  drawShirtTorso,
  drawShirtSleeve,
  drawPants,
  drawShoeUpper,
  drawSock,
} from './textures';

type DrawFn = (ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette) => void;

interface TextureSlot {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  texture: THREE.CanvasTexture | null;
  draw: DrawFn;
  width: number;
  height: number;
  wrapS: THREE.Wrapping;
}

export type RigMaterialKey =
  | 'deckGraphic'
  | 'deckGrip'
  | 'deckWood'
  | 'truck'
  | 'bushing'
  | 'wheel'
  | 'shirtTorso'
  | 'shirtSleeve'
  | 'shirtTrim'
  | 'pants'
  | 'skin'
  | 'shoeUpper'
  | 'shoeCream'
  | 'shoeTrim'
  | 'sock'
  | 'hat'
  | 'hair';

function createCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  } catch {
    return null;
  }
}

function createSlot(width: number, height: number, draw: DrawFn, wrapS: THREE.Wrapping = THREE.ClampToEdgeWrapping): TextureSlot {
  const canvas = createCanvas(width, height);
  let ctx: CanvasRenderingContext2D | null = null;
  let texture: THREE.CanvasTexture | null = null;
  if (canvas) {
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (ctx) {
      texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = wrapS;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.anisotropy = 8;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
    }
  }
  return { canvas: texture ? canvas : null, ctx: texture ? ctx : null, texture, draw, width, height, wrapS };
}

export class PlayerMaterials {
  readonly deckGraphic: THREE.MeshStandardMaterial;
  readonly deckGrip: THREE.MeshStandardMaterial;
  readonly deckWood: THREE.MeshStandardMaterial;
  readonly truck: THREE.MeshStandardMaterial;
  readonly bushing: THREE.MeshStandardMaterial;
  readonly wheel: THREE.MeshStandardMaterial;
  readonly shirtTorso: THREE.MeshStandardMaterial;
  readonly shirtSleeve: THREE.MeshStandardMaterial;
  readonly shirtTrim: THREE.MeshStandardMaterial;
  readonly pants: THREE.MeshStandardMaterial;
  readonly skin: THREE.MeshStandardMaterial;
  readonly shoeUpper: THREE.MeshStandardMaterial;
  readonly shoeCream: THREE.MeshStandardMaterial;
  readonly shoeTrim: THREE.MeshStandardMaterial;
  readonly sock: THREE.MeshStandardMaterial;
  readonly hat: THREE.MeshStandardMaterial;
  readonly hair: THREE.MeshStandardMaterial;

  private palette: Palette;
  private readonly slots: Record<string, TextureSlot>;
  private readonly allMaterials: THREE.MeshStandardMaterial[];
  private disposed = false;

  constructor(colors: ResolvedPlayerColors) {
    this.palette = buildPalette(colors);

    const slots: Record<string, TextureSlot> = {
      deckGraphic: createSlot(DECK_TEX_W, DECK_TEX_H, drawDeckGraphic),
      deckGrip: createSlot(DECK_TEX_W, DECK_TEX_H, drawGripTop),
      deckWood: createSlot(WOOD_TEX_W, WOOD_TEX_H, drawWoodEdge, THREE.RepeatWrapping),
      shirtTorso: createSlot(CLOTH_TEX_W, CLOTH_TEX_H, drawShirtTorso),
      shirtSleeve: createSlot(SLEEVE_TEX_W, SLEEVE_TEX_H, drawShirtSleeve),
      pants: createSlot(CLOTH_TEX_W, CLOTH_TEX_H, drawPants),
      shoeUpper: createSlot(SHOE_TEX_W, SHOE_TEX_H, drawShoeUpper),
      sock: createSlot(SOCK_TEX_W, SOCK_TEX_H, drawSock),
    };
    this.slots = slots;

    this.deckGraphic = new THREE.MeshStandardMaterial({ name: 'gt-deck-graphic', roughness: 0.46, metalness: 0.0 });
    this.deckGrip = new THREE.MeshStandardMaterial({ name: 'gt-deck-grip', roughness: 0.97, metalness: 0.0 });
    this.deckWood = new THREE.MeshStandardMaterial({ name: 'gt-deck-wood', roughness: 0.72, metalness: 0.0, side: THREE.DoubleSide });
    this.truck = new THREE.MeshStandardMaterial({ name: 'gt-truck', color: '#c8ccd2', roughness: 0.34, metalness: 0.88 });
    this.bushing = new THREE.MeshStandardMaterial({ name: 'gt-bushing', roughness: 0.62, metalness: 0.0 });
    this.wheel = new THREE.MeshStandardMaterial({ name: 'gt-wheel', roughness: 0.52, metalness: 0.0 });
    this.shirtTorso = new THREE.MeshStandardMaterial({ name: 'gt-shirt-torso', roughness: 0.93, metalness: 0.0 });
    this.shirtSleeve = new THREE.MeshStandardMaterial({ name: 'gt-shirt-sleeve', roughness: 0.93, metalness: 0.0 });
    this.shirtTrim = new THREE.MeshStandardMaterial({ name: 'gt-shirt-trim', roughness: 0.95, metalness: 0.0 });
    this.pants = new THREE.MeshStandardMaterial({ name: 'gt-pants', roughness: 0.92, metalness: 0.0 });
    this.skin = new THREE.MeshStandardMaterial({ name: 'gt-skin', roughness: 0.64, metalness: 0.0 });
    this.shoeUpper = new THREE.MeshStandardMaterial({ name: 'gt-shoe-upper', roughness: 0.74, metalness: 0.0 });
    this.shoeCream = new THREE.MeshStandardMaterial({ name: 'gt-shoe-cream', roughness: 0.62, metalness: 0.0 });
    this.shoeTrim = new THREE.MeshStandardMaterial({ name: 'gt-shoe-trim', roughness: 0.56, metalness: 0.0 });
    this.sock = new THREE.MeshStandardMaterial({ name: 'gt-sock', roughness: 0.96, metalness: 0.0 });
    this.hat = new THREE.MeshStandardMaterial({ name: 'gt-hat', roughness: 0.82, metalness: 0.0 });
    this.hair = new THREE.MeshStandardMaterial({ name: 'gt-hair', roughness: 0.9, metalness: 0.0 });

    this.allMaterials = [
      this.deckGraphic,
      this.deckGrip,
      this.deckWood,
      this.truck,
      this.bushing,
      this.wheel,
      this.shirtTorso,
      this.shirtSleeve,
      this.shirtTrim,
      this.pants,
      this.skin,
      this.shoeUpper,
      this.shoeCream,
      this.shoeTrim,
      this.sock,
      this.hat,
      this.hair,
    ];

    // Bind textures first (map assignment) then paint.
    this.deckGraphic.map = slots.deckGraphic.texture;
    this.deckGrip.map = slots.deckGrip.texture;
    this.deckWood.map = slots.deckWood.texture;
    this.shirtTorso.map = slots.shirtTorso.texture;
    this.shirtSleeve.map = slots.shirtSleeve.texture;
    this.pants.map = slots.pants.texture;
    this.shoeUpper.map = slots.shoeUpper.texture;
    this.sock.map = slots.sock.texture;
    for (const mat of this.allMaterials) mat.needsUpdate = true;

    this.applyPalette();
  }

  /** True when canvas 2D drawing is available (browser) and textures exist. */
  hasTextures(): boolean {
    return this.slots.deckGraphic.texture !== null;
  }

  getPalette(): Readonly<Palette> {
    return this.palette;
  }

  /** Recompute derived palette, update material colors and repaint all canvases. */
  setColors(colors: ResolvedPlayerColors): void {
    if (this.disposed) return;
    this.palette = buildPalette(colors);
    this.applyPalette();
  }

  private applyPalette(): void {
    const pal = this.palette;
    const c = pal.colors;

    // Repaint canvases (if any) and keep references fresh.
    for (const key of Object.keys(this.slots)) {
      const slot = this.slots[key];
      if (!slot.ctx || !slot.canvas || !slot.texture) continue;
      const ctx = slot.ctx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, slot.width, slot.height);
      try {
        slot.draw(ctx, slot.width, slot.height, pal);
      } catch {
        // Never let a drawing hiccup break gameplay; fill with a base color.
        ctx.fillStyle = c.deckPrimary;
        ctx.fillRect(0, 0, slot.width, slot.height);
      }
      ctx.restore();
      slot.texture.needsUpdate = true;
    }

    const textured = (mat: THREE.MeshStandardMaterial, fallbackColor: string): void => {
      if (mat.map) mat.color.set('#ffffff');
      else mat.color.set(fallbackColor);
    };

    textured(this.deckGraphic, c.deckPrimary);
    textured(this.deckGrip, c.grip);
    textured(this.deckWood, '#d9b27c');
    textured(this.shirtTorso, c.shirt);
    textured(this.shirtSleeve, c.shirt);
    textured(this.pants, c.pants);
    textured(this.shoeUpper, c.shoes);
    textured(this.sock, pal.sockBase);

    this.shirtTrim.color.set(pal.shirtHem);
    this.bushing.color.set(pal.bushing);
    this.wheel.color.set(c.wheel);
    this.skin.color.set(c.skin);
    this.shoeCream.color.set(pal.shoeSole);
    this.shoeTrim.color.set(pal.shoeTrim);
    this.hat.color.set(c.hat);
    this.hair.color.set(pal.hair);
    this.truck.color.set('#c8ccd2');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const key of Object.keys(this.slots)) {
      const tex = this.slots[key].texture;
      if (tex) tex.dispose();
    }
    // Textures are owned by the slots and already disposed above; materials
    // only release their own uniforms/program references here.
    for (const mat of this.allMaterials) mat.dispose();
  }
}
