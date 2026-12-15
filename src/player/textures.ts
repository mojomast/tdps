/**
 * GRIPTAPE — procedural canvas artwork for the player rig (deck livery, grip
 * tape, ply edges, clothing fabrics). Pure Canvas2D; only called in browsers
 * (PlayerMaterials guards `document`). Owner: rig agent.
 */
import type { Palette } from './colors';
import { mixHex, contrastInk } from './colors';
import { seededRandom } from '../core/math';

export const DECK_TEX_W = 512;
export const DECK_TEX_H = 2048;
export const WOOD_TEX_W = 256;
export const WOOD_TEX_H = 128;
export const CLOTH_TEX_W = 512;
export const CLOTH_TEX_H = 512;
export const SLEEVE_TEX_W = 256;
export const SLEEVE_TEX_H = 256;
export const SHOE_TEX_W = 256;
export const SHOE_TEX_H = 256;
export const SOCK_TEX_W = 128;
export const SOCK_TEX_H = 128;

const DISPLAY_FONT = 'Impact, "Arial Black", "Arial Narrow Bold", "Helvetica Neue", sans-serif';
const SANS_FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';

function setFont(ctx: CanvasRenderingContext2D, size: number, weight: number | string = 900, style = 'normal', family = DISPLAY_FONT): void {
  ctx.font = `${style} ${weight} ${Math.max(4, Math.round(size))}px ${family}`;
}

/** Set font so `text` fits within maxWidth; returns the chosen pixel size. */
function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  baseSize: number,
  maxWidth: number,
  weight: number | string = 900,
  style = 'normal',
  family = DISPLAY_FONT,
): number {
  setFont(ctx, baseSize, weight, style, family);
  const w = ctx.measureText(text).width;
  const size = w > maxWidth ? baseSize * (maxWidth / w) : baseSize;
  setFont(ctx, size, weight, style, family);
  return size;
}

/** Draw letter-spaced centered text. */
function spacedText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, spacing: number): void {
  const widths: number[] = [];
  let total = 0;
  for (const ch of text) {
    const w = ctx.measureText(ch).width;
    widths.push(w);
    total += w + spacing;
  }
  total -= spacing;
  let x = cx - total / 2;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  let i = 0;
  for (const ch of text) {
    ctx.fillText(ch, x, cy);
    x += widths[i] + spacing;
    i++;
  }
  ctx.textAlign = prevAlign;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function star(ctx: CanvasRenderingContext2D, cx: number, cy: number, rOuter: number, rInner: number, points: number, rot = 0): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = rot + (i * Math.PI) / points - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function speckle(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  rnd: () => number,
  count: number,
  palette: readonly string[],
  minA: number,
  maxA: number,
  minS: number,
  maxS: number,
): void {
  for (let i = 0; i < count; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const s = minS + rnd() * (maxS - minS);
    ctx.globalAlpha = minA + rnd() * (maxA - minA);
    ctx.fillStyle = palette[Math.floor(rnd() * palette.length) % palette.length];
    ctx.fillRect(x, y, s, s);
  }
  ctx.globalAlpha = 1;
}

function finishDeckWear(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette, seed: number): void {
  const rnd = seededRandom(seed);
  // Fine wood-grain streaks under the print.
  ctx.save();
  ctx.globalAlpha = 0.055;
  ctx.strokeStyle = pal.ink;
  for (let i = 0; i < 90; i++) {
    const x = rnd() * w;
    ctx.lineWidth = 0.6 + rnd() * 1.2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (rnd() - 0.5) * 8, h * 0.33, x + (rnd() - 0.5) * 8, h * 0.66, x + (rnd() - 0.5) * 6, h);
    ctx.stroke();
  }
  ctx.restore();

  // Scuffs and speckle.
  speckle(ctx, w, h, rnd, 700, [pal.cream, pal.ink], 0.03, 0.11, 0.8, 2.4);
  ctx.save();
  ctx.strokeStyle = pal.cream;
  ctx.globalAlpha = 0.16;
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 22; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = 18 + rnd() * 60;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rnd() - 0.5) * 26, y + len);
    ctx.stroke();
  }
  ctx.restore();

  // Slightly worn / darker nose and tail.
  for (const [y0, y1] of [
    [0, 0.12 * h],
    [0.9 * h, h],
  ] as const) {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    if (y0 === 0) {
      g.addColorStop(0, 'rgba(20,16,15,0.42)');
      g.addColorStop(1, 'rgba(20,16,15,0)');
    } else {
      g.addColorStop(0, 'rgba(20,16,15,0)');
      g.addColorStop(1, 'rgba(20,16,15,0.42)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, y0, w, y1 - y0);
  }
}

// ---------------------------------------------------------------------------
// Deck underside livery — 3 original layouts selected deterministically.
// Canvas 512 x 2048 maps to the deck bounding box (nose at top).
// ---------------------------------------------------------------------------

export function drawDeckGraphic(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const variant = pal.variant % 3;
  if (variant === 0) drawDeckSunwave(ctx, w, h, pal);
  else if (variant === 1) drawDeckBands(ctx, w, h, pal);
  else drawDeckBurst(ctx, w, h, pal);
  finishDeckWear(ctx, w, h, pal, 0x51a7 + variant * 131);
}

function drawWaveBand(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  yBase: number,
  amp: number,
  wavelength: number,
  phase: number,
  color: string,
  outline: string | null,
  lineWidth: number,
): void {
  ctx.beginPath();
  ctx.moveTo(0, yBase);
  for (let x = 0; x <= w; x += 6) {
    const y = yBase + Math.sin((x / wavelength) * Math.PI * 2 + phase) * amp + Math.sin((x / (wavelength * 0.47)) * Math.PI * 2 + phase * 1.7) * amp * 0.22;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (outline) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function drawDeckSunwave(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const cx = w * 0.5;
  ctx.fillStyle = pal.primary;
  ctx.fillRect(0, 0, w, h);

  // Subtle giant halftone disc behind the top zone.
  ctx.save();
  ctx.fillStyle = pal.primaryLight;
  ctx.globalAlpha = 0.35;
  for (let gy = 0; gy < 26; gy++) {
    for (let gx = 0; gx < 14; gx++) {
      const x = 18 + gx * 36 + (gy % 2) * 18;
      const y = 40 + gy * 30;
      const d = Math.hypot(x - cx, y - 330);
      if (d < 360) {
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1.5, 7.5 - d * 0.016), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();

  // Diagonal zine bands (upper third).
  const band = (yL: number, yR: number, thick: number, color: string, outline: boolean): void => {
    const dy = yR - yL;
    const len = Math.hypot(w, dy) || 1;
    const nx = -dy / len;
    const ny = w / len;
    ctx.beginPath();
    ctx.moveTo(-24, yL);
    ctx.lineTo(w + 24, yR);
    ctx.lineTo(w + 24 + nx * thick, yR + ny * thick);
    ctx.lineTo(-24 + nx * thick, yL + ny * thick);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (outline) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 9;
      ctx.stroke();
    }
  };
  band(214, 118, 58, pal.teal, true);
  band(252, 156, 104, pal.cream, true);
  band(296, 200, 16, pal.ink, false);
  band(330, 234, 34, pal.accent, true);

  // Sunburst rays.
  const sunY = 872;
  ctx.save();
  ctx.translate(cx, sunY);
  const rayCount = 22;
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2 + 0.07;
    const a0 = a - 0.055;
    const a1 = a + 0.055;
    const len = i % 2 === 0 ? 352 : 300;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a0) * 212, Math.sin(a0) * 212);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(a1) * 212, Math.sin(a1) * 212);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? pal.accentLight : pal.cream;
    ctx.fill();
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  // Sun disc.
  ctx.beginPath();
  ctx.arc(0, 0, 222, 0, Math.PI * 2);
  ctx.fillStyle = pal.ink;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 204, 0, Math.PI * 2);
  ctx.fillStyle = pal.accent;
  ctx.fill();
  ctx.lineWidth = 14;
  ctx.strokeStyle = pal.accentLight;
  ctx.beginPath();
  ctx.arc(0, 0, 164, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 9;
  ctx.strokeStyle = pal.accentDark;
  ctx.beginPath();
  ctx.arc(0, 0, 128, 0, Math.PI * 2);
  ctx.stroke();
  // Stylised wave glyph inside the sun.
  ctx.lineCap = 'round';
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 16;
  for (let k = -1; k <= 1; k++) {
    ctx.beginPath();
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      const x = -78 + t * 156;
      const y = k * 40 + Math.sin(t * Math.PI * 2 + k * 0.9) * 15;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Layered waves.
  drawWaveBand(ctx, w, h, 1100, 34, 230, 0.4, pal.accent, pal.ink, 9);
  drawWaveBand(ctx, w, h, 1168, 40, 195, 2.2, pal.cream, pal.ink, 9);
  drawWaveBand(ctx, w, h, 1252, 40, 250, 4.0, pal.teal, pal.ink, 9);
  drawWaveBand(ctx, w, h, 1348, 36, 205, 1.3, pal.ink, null, 0);
  drawWaveBand(ctx, w, h, 1452, 32, 235, 3.1, pal.primaryDark, pal.ink, 8);

  // Cream highlights inside the dark wave.
  ctx.save();
  ctx.strokeStyle = pal.cream;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (let i = 0; i < 5; i++) {
    const x0 = 90 + i * 82;
    ctx.beginPath();
    ctx.moveTo(x0, 1408 + Math.sin(i * 1.7) * 12);
    ctx.quadraticCurveTo(x0 + 22, 1392 + Math.sin(i * 1.7) * 12, x0 + 44, 1408 + Math.sin(i * 1.7) * 12);
    ctx.stroke();
  }
  ctx.restore();

  // Vertical wordmark.
  ctx.save();
  ctx.translate(cx + 6, 1218);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const size = fitFont(ctx, 'GRIPTAPE', 186, 1330, 900, 'italic');
  ctx.lineJoin = 'round';
  // Drop shadow.
  ctx.fillStyle = pal.ink;
  ctx.fillText('GRIPTAPE', 9, 12);
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = size * 0.17;
  ctx.strokeText('GRIPTAPE', 0, 0);
  ctx.fillStyle = pal.cream;
  ctx.fillText('GRIPTAPE', 0, 0);
  // Tag lines beside the wordmark (parallel to it).
  setFont(ctx, 34, 800, 'normal', SANS_FONT);
  ctx.fillStyle = pal.ink;
  ctx.fillText('S K A T E B O A R D S', 0, 122);
  ctx.fillStyle = pal.ink;
  ctx.fillText('M A R I S O L   B A Y', 0, -122);
  ctx.restore();

  // Nose marks.
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cNose = contrastInk(pal.primary, pal.ink, pal.cream);
  ctx.fillStyle = cNose;
  fitFont(ctx, 'EST. 1998', 40, 240, 800, 'normal', SANS_FONT);
  spacedText(ctx, 'EST. 1998', cx, 148, 4);
  ctx.fillStyle = pal.accent;
  star(ctx, cx - 128, 206, 17, 7, 5, 0.2);
  ctx.fill();
  star(ctx, cx + 128, 206, 17, 7, 5, -0.2);
  ctx.fill();
  ctx.restore();

  // Lower cream slab with specs (below the rear truck footprint).
  ctx.fillStyle = pal.ink;
  ctx.fillRect(0, 1700, w, 58);
  ctx.fillStyle = pal.cream;
  ctx.fillRect(0, 1707, w, 44);
  ctx.fillStyle = pal.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, '7 PLY MAPLE  ·  GRT-07  ·  8.0"', 28, 420, 800, 'normal', SANS_FONT);
  ctx.fillText('7 PLY MAPLE  ·  GRT-07  ·  8.0"', cx, 1730);

  // Bottom oval sticker.
  ctx.save();
  ctx.translate(cx, 1812);
  ctx.fillStyle = pal.ink;
  ctx.beginPath();
  ctx.ellipse(0, 0, 128, 84, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.ellipse(0, 0, 117, 73, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(0, 0, 104, 60, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = pal.onAccent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'LOW TIDE', 50, 200, 900, 'italic');
  ctx.fillText('LOW TIDE', 0, -16);
  setFont(ctx, 24, 800, 'normal', SANS_FONT);
  ctx.fillText('WHEELS · 54MM · 99A', 0, 26);
  ctx.restore();

  ctx.fillStyle = contrastInk(mixHex(pal.primaryDark, pal.ink, 0.2), pal.ink, pal.cream);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  setFont(ctx, 24, 800, 'normal', SANS_FONT);
  spacedText(ctx, 'GRIPTAPE SKATEBOARDS', cx, 1912, 3);
}

function drawDeckBands(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const cx = w * 0.5;
  ctx.fillStyle = pal.primary;
  ctx.fillRect(0, 0, w, h);

  // Big diagonal color-block zine bands.
  ctx.save();
  ctx.translate(cx, 1024);
  ctx.rotate(0.42);
  const stripe = (y: number, thick: number, color: string, outline: boolean): void => {
    ctx.fillStyle = color;
    ctx.fillRect(-1700, y, 3400, thick);
    if (outline) {
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 10;
      ctx.strokeRect(-1700, y, 3400, thick);
    }
  };
  stripe(-980, 300, pal.accent, true);
  stripe(-660, 54, pal.ink, false);
  stripe(-250, 230, pal.cream, true);
  stripe(110, 60, pal.ink, false);
  stripe(310, 300, pal.teal, true);
  stripe(660, 92, pal.accent, true);
  stripe(800, 180, pal.ink, false);
  ctx.restore();

  // Halftone corners.
  ctx.fillStyle = pal.cream;
  ctx.globalAlpha = 0.5;
  for (let gy = 0; gy < 9; gy++) {
    for (let gx = 0; gx < 12; gx++) {
      const x = 16 + gx * 42 + (gy % 2) * 21;
      const y = 86 + gy * 34;
      ctx.beginPath();
      ctx.arc(x, y, 8 - gy * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Top roundel.
  ctx.save();
  ctx.translate(cx, 344);
  ctx.fillStyle = pal.ink;
  ctx.beginPath();
  ctx.arc(0, 0, 186, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.arc(0, 0, 170, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(0, 0, 142, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = pal.onAccent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'GT', 168, 220, 900, 'italic');
  ctx.fillText('GT', 4, 4);
  ctx.restore();
  ctx.fillStyle = pal.accent;
  star(ctx, cx, 96, 34, 14, 5, 0);
  ctx.fill();

  // Central ink slab.
  ctx.fillStyle = pal.ink;
  roundRectPath(ctx, 52, 586, w - 104, 842, 34);
  ctx.fill();
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 10;
  roundRectPath(ctx, 72, 606, w - 144, 802, 24);
  ctx.stroke();
  ctx.strokeStyle = pal.cream;
  ctx.lineWidth = 3;
  roundRectPath(ctx, 88, 622, w - 176, 770, 18);
  ctx.stroke();

  // Dotted halftone inside the slab.
  ctx.save();
  ctx.fillStyle = pal.accent;
  ctx.globalAlpha = 0.28;
  for (let gy = 0; gy < 13; gy++) {
    for (let gx = 0; gx < 10; gx++) {
      ctx.beginPath();
      ctx.arc(108 + gx * 34 + (gy % 2) * 17, 650 + gy * 30, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Vertical wordmark on the slab.
  ctx.save();
  ctx.translate(cx, 1010);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const size = fitFont(ctx, 'GRIPTAPE', 180, 690, 900, 'italic');
  ctx.lineJoin = 'round';
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = Math.max(8, size * 0.075);
  ctx.strokeText('GRIPTAPE', 8, 8);
  ctx.fillStyle = pal.cream;
  ctx.fillText('GRIPTAPE', 0, 0);
  setFont(ctx, 32, 800, 'normal', SANS_FONT);
  ctx.fillStyle = pal.accent;
  spacedText(ctx, 'ZINE DEPT.  ·  MARISOL BAY', 0, 128, 3);
  ctx.restore();

  // Arrows / lightning marks.
  ctx.fillStyle = pal.cream;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 8;
  for (const sx of [118, 394]) {
    ctx.beginPath();
    ctx.moveTo(sx - 34, 1492);
    ctx.lineTo(sx + 16, 1548);
    ctx.lineTo(sx - 34, 1604);
    ctx.lineTo(sx - 34, 1572);
    ctx.lineTo(sx + 24, 1572);
    ctx.lineTo(sx + 24, 1524);
    ctx.lineTo(sx - 34, 1524);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = pal.accent;
  star(ctx, cx, 1550, 44, 18, 6, 0.3);
  ctx.fill();
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 7;
  ctx.stroke();

  // Checker band.
  const cy0 = 1684;
  const cell = w / 12;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = (i + row) % 2 === 0 ? pal.ink : pal.cream;
      ctx.fillRect(i * cell, cy0 + row * 30, cell + 1, 30);
    }
  }
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 8;
  ctx.strokeRect(-4, cy0, w + 8, 60);

  // Bottom accent block.
  ctx.fillStyle = pal.accent;
  ctx.fillRect(0, 1770, w, 104);
  ctx.fillStyle = pal.ink;
  ctx.fillRect(0, 1762, w, 10);
  ctx.fillRect(0, 1872, w, 10);
  ctx.fillStyle = pal.onAccent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'GRIPTAPE SKATEBOARDS', 54, 440, 900, 'italic');
  ctx.fillText('GRIPTAPE SKATEBOARDS', cx, 1822);
  // Small spec line tucked into the accent block under the banner.
  ctx.fillStyle = pal.onAccent;
  ctx.globalAlpha = 0.85;
  fitFont(ctx, '7 PLY MAPLE  ·  EST. 1998  ·  GRT-07', 22, 330, 800, 'normal', SANS_FONT);
  ctx.fillText('7 PLY MAPLE  ·  EST. 1998  ·  GRT-07', cx, 1860);
  ctx.globalAlpha = 1;
}

function drawDeckBurst(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const cx = w * 0.5;
  const cy = 900;
  ctx.fillStyle = pal.primary;
  ctx.fillRect(0, 0, w, h);

  // Sunburst wedges.
  ctx.save();
  ctx.translate(cx, cy);
  const wedges = 26;
  const radius = 2500;
  for (let i = 0; i < wedges; i++) {
    if (i % 2 === 0) {
      const a0 = (i / wedges) * Math.PI * 2 - 0.04;
      const a1 = ((i + 1) / wedges) * Math.PI * 2 - 0.04;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a0) * radius, Math.sin(a0) * radius);
      ctx.lineTo(Math.cos(a1) * radius, Math.sin(a1) * radius);
      ctx.closePath();
      ctx.fillStyle = i % 4 === 0 ? pal.accent : pal.primaryDark;
      ctx.fill();
    }
  }
  ctx.restore();

  // Top and bottom label slabs.
  ctx.fillStyle = pal.ink;
  ctx.fillRect(0, 0, w, 176);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(0, 176, w, 22);
  ctx.fillStyle = pal.cream;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'GRIPTAPE', 92, 400, 900, 'italic');
  ctx.fillText('GRIPTAPE', cx, 84);
  setFont(ctx, 24, 800, 'normal', SANS_FONT);
  ctx.fillStyle = pal.accent;
  spacedText(ctx, 'MARISOL BAY  ·  EST. 1998', cx, 146, 3);

  // Central roundel + ribbon.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = pal.ink;
  ctx.beginPath();
  ctx.arc(0, 0, 242, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.arc(0, 0, 216, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = pal.cream;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, 190, 0, Math.PI * 2);
  ctx.stroke();
  // Inner sun.
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.arc(0, 0, 150, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.accentLight;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a - 0.11) * 74, Math.sin(a - 0.11) * 74);
    ctx.lineTo(Math.cos(a) * 132, Math.sin(a) * 132);
    ctx.lineTo(Math.cos(a + 0.11) * 74, Math.sin(a + 0.11) * 74);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = pal.ink;
  ctx.beginPath();
  ctx.arc(0, 0, 68, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Vertical ribbon across the roundel.
  ctx.save();
  ctx.fillStyle = pal.ink;
  ctx.beginPath();
  ctx.moveTo(146, 388);
  ctx.lineTo(366, 430);
  ctx.lineTo(366, 1330);
  ctx.lineTo(146, 1412);
  ctx.lineTo(146, 1362);
  ctx.lineTo(182, 1340);
  ctx.lineTo(182, 470);
  ctx.lineTo(146, 436);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 9;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.translate(cx, 900);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const size = fitFont(ctx, 'GRIPTAPE', 152, 790, 900, 'italic');
  ctx.lineJoin = 'round';
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = size * 0.11;
  ctx.strokeText('GRIPTAPE', 0, 0);
  ctx.fillStyle = pal.cream;
  ctx.fillText('GRIPTAPE', 0, 0);
  ctx.restore();

  // Chevron zig-zag bands.
  const zig = (y0: number, height: number, color: string, outline: boolean): void => {
    ctx.beginPath();
    const teeth = 8;
    const step = w / teeth;
    ctx.moveTo(0, y0 + height * 0.5);
    for (let i = 0; i < teeth; i++) {
      ctx.lineTo(step * (i + 0.5), y0);
      ctx.lineTo(step * (i + 1), y0 + height * 0.5);
    }
    for (let i = teeth - 1; i >= 0; i--) {
      ctx.lineTo(step * (i + 0.5), y0 + height);
      ctx.lineTo(step * i, y0 + height * 0.5);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = pal.ink;
      ctx.lineWidth = 9;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  };
  zig(1500, 82, pal.ink, false);
  zig(1528, 70, pal.accent, true);
  zig(1578, 62, pal.cream, true);
  zig(1624, 56, pal.teal, true);
  zig(1666, 48, pal.primaryLight, true);

  // Bottom checker + badge.
  const checkerY = 1786;
  const cell = w / 14;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = (i + row) % 2 === 0 ? pal.cream : pal.ink;
      ctx.fillRect(i * cell, checkerY + row * 26, cell + 1, 26);
    }
  }
  ctx.fillStyle = pal.ink;
  ctx.fillRect(0, 1778, w, 8);
  ctx.fillRect(0, 1838, w, 8);

  ctx.save();
  ctx.translate(cx, 1934);
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.ellipse(0, 0, 156, 54, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.fillStyle = pal.onAccent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'LOW TIDE WHEELS', 38, 250, 900, 'italic');
  ctx.fillText('LOW TIDE WHEELS', 0, -2);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Grip tape top (nose at top).
// ---------------------------------------------------------------------------

export function drawGripTop(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const rnd = seededRandom(0x6a1f);
  const base = mixHex(pal.colors.grip, '#000000', 0.12);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // Large mottled patches for a worn, rubbery surface.
  for (let i = 0; i < 26; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = 60 + rnd() * 150;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const light = rnd() > 0.5;
    g.addColorStop(0, light ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Gritty speckle.
  speckle(ctx, w, h, rnd, 26000, ['#d9d2c4', '#8b8378', '#000000', '#ffffff'], 0.03, 0.16, 0.7, 2.1);

  // Faint ghost wordmark.
  ctx.save();
  ctx.translate(w * 0.5 + 4, h * 0.5);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'GRIPTAPE', 226, 1450, 900, 'italic');
  ctx.globalAlpha = 0.075;
  ctx.fillStyle = pal.cream;
  ctx.fillText('GRIPTAPE', 0, 0);
  ctx.restore();

  // Subtle grip seams.
  ctx.save();
  ctx.globalAlpha = 0.2;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.14, h * 0.11);
  ctx.lineTo(w * 0.14, h * 0.89);
  ctx.moveTo(w * 0.86, h * 0.11);
  ctx.lineTo(w * 0.86, h * 0.89);
  ctx.stroke();
  ctx.restore();

  // Printed nose badge.
  ctx.save();
  ctx.translate(w * 0.5, 290);
  ctx.fillStyle = pal.accent;
  roundRectPath(ctx, -58, -46, 116, 92, 20);
  ctx.fill();
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.fillStyle = pal.onAccent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  setFont(ctx, 54, 900, 'italic');
  ctx.fillText('GT', 2, -4);
  setFont(ctx, 17, 800, 'normal', SANS_FONT);
  ctx.fillText('7 PLY', 0, 30);
  ctx.restore();

  // Printed tail strip.
  ctx.save();
  ctx.fillStyle = pal.accent;
  ctx.fillRect(0, 1752, w, 60);
  ctx.fillStyle = pal.ink;
  ctx.fillRect(0, 1746, w, 7);
  ctx.fillRect(0, 1811, w, 7);
  ctx.fillStyle = pal.onAccent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitFont(ctx, 'GRIPTAPE  ·  7 PLY  ·  GRIPTAPE  ·  7 PLY', 30, 460, 900, 'normal', SANS_FONT);
  ctx.fillText('GRIPTAPE  ·  7 PLY  ·  GRIPTAPE  ·  7 PLY', w * 0.5, 1783);
  ctx.restore();

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pal.accent;
  ctx.globalAlpha = 0.85;
  setFont(ctx, 22, 800, 'normal', SANS_FONT);
  spacedText(ctx, 'MARISOL BAY', w * 0.5, 372, 4);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 7-ply maple edge (v runs across the deck thickness, bottom → top).
// ---------------------------------------------------------------------------

export function drawWoodEdge(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const plies = ['#ecd0a0', '#c7965c', '#e4bf88', '#b9864f', '#dfb67d', '#cf9f63', '#c3915a'];
  const band = h / plies.length;
  // Canvas bottom row maps to v=0 (bottom ply).
  for (let i = 0; i < plies.length; i++) {
    const y = h - (i + 1) * band;
    ctx.fillStyle = plies[i];
    ctx.fillRect(0, y, w, band + 1);
    // Grain streaks.
    const rnd = seededRandom(9100 + i * 17);
    ctx.save();
    ctx.globalAlpha = 0.14;
    for (let k = 0; k < 10; k++) {
      ctx.strokeStyle = k % 2 === 0 ? '#6b4a2a' : '#fff3d9';
      ctx.lineWidth = 0.8 + rnd() * 1.2;
      const gy = y + rnd() * band;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      for (let x = 0; x <= w; x += 16) {
        ctx.lineTo(x, gy + Math.sin(x * 0.05 + k * 1.7 + i) * 1.4 + (rnd() - 0.5) * 1.2);
      }
      ctx.stroke();
    }
    ctx.restore();
    // Glue line on top of each ply.
    ctx.fillStyle = 'rgba(46, 29, 16, 0.62)';
    ctx.fillRect(0, y - 1.5, w, 2.6);
    ctx.fillStyle = 'rgba(255, 240, 214, 0.25)';
    ctx.fillRect(0, y + 1.1, w, 1.1);
  }
  // Slight tint so custom decks harmonise with their palette.
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = pal.primary;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Clothing fabrics.
// ---------------------------------------------------------------------------

function heather(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette, count: number, seed: number): void {
  const rnd = seededRandom(seed);
  ctx.save();
  for (let i = 0; i < count; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const len = 3 + rnd() * 7;
    const vertical = rnd() > 0.35;
    ctx.globalAlpha = 0.04 + rnd() * 0.07;
    ctx.fillStyle = rnd() > 0.5 ? pal.shirtHeatherDark : pal.shirtHeatherLight;
    if (vertical) ctx.fillRect(x, y, 1.2, len);
    else ctx.fillRect(x, y, len, 1.2);
  }
  ctx.restore();
}

export function drawShirtTorso(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  ctx.fillStyle = pal.colors.shirt;
  ctx.fillRect(0, 0, w, h);
  heather(ctx, w, h, pal, 7000, 0x51a1);

  // Subtle vertical drape shading.
  for (const x of [0.16, 0.34, 0.66, 0.84]) {
    const g = ctx.createLinearGradient(x * w - 28, 0, x * w + 28, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.055)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x * w - 28, 0, 56, h);
  }

  // Coral chest stripes (canvas top = neck).
  const stripe = pal.shirtStripe;
  ctx.fillStyle = stripe;
  ctx.globalAlpha = 0.97;
  ctx.fillRect(0, h * 0.285, w, h * 0.112);
  ctx.fillRect(0, h * 0.248, w, h * 0.014);
  ctx.fillRect(0, h * 0.418, w, h * 0.013);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, h * 0.397, w, 3);
  ctx.fillRect(0, h * 0.431, w, 2);

  // Small chest print on the front (u = 0.5).
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pal.shirtPrint;
  ctx.globalAlpha = 0.92;
  fitFont(ctx, 'GRIPTAPE', 38, 150, 900, 'italic');
  ctx.fillText('GRIPTAPE', w * 0.5, h * 0.172);
  ctx.fillStyle = stripe;
  ctx.globalAlpha = 1;
  ctx.fillRect(w * 0.5 - 50, h * 0.2, 100, 5);
  ctx.restore();

  // Kangaroo pocket seam (front lower torso, u 0.33..0.67).
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.30)';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  const px0 = w * 0.335;
  const px1 = w * 0.665;
  const py0 = h * 0.782;
  const py1 = h * 0.902;
  ctx.beginPath();
  ctx.moveTo(px0, py1);
  ctx.lineTo(px0 + 14, py0 + 16);
  ctx.quadraticCurveTo(w * 0.5, py0 - 8, px1 - 14, py0 + 16);
  ctx.lineTo(px1, py1);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.20)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(px0 + 18, py0 + 36);
  ctx.lineTo(px0 + 46, py1 + 2);
  ctx.moveTo(px1 - 18, py0 + 36);
  ctx.lineTo(px1 - 46, py1 + 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.05)';
  ctx.beginPath();
  ctx.moveTo(px0 + 14, py0 + 16);
  ctx.quadraticCurveTo(w * 0.5, py0 - 8, px1 - 14, py0 + 16);
  ctx.lineTo(px1, py1);
  ctx.lineTo(px0, py1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Ribbed hem band at the bottom (v = 0..~0.095).
  const hemY = h * 0.905;
  ctx.fillStyle = pal.shirtHem;
  ctx.fillRect(0, hemY, w, h - hemY);
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.fillRect(0, hemY - 3, w, 5);
  ctx.save();
  ctx.globalAlpha = 0.24;
  for (let x = 0; x < w; x += 7) {
    ctx.fillStyle = x % 14 === 0 ? '#000000' : '#ffffff';
    ctx.fillRect(x, hemY + 4, 2, h - hemY);
  }
  ctx.restore();
}

export function drawShirtSleeve(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  ctx.fillStyle = pal.colors.shirt;
  ctx.fillRect(0, 0, w, h);
  heather(ctx, w, h, pal, 2200, 0x51b2);
  const stripe = pal.shirtStripe;
  ctx.fillStyle = stripe;
  ctx.globalAlpha = 0.97;
  ctx.fillRect(0, h * 0.235, w, h * 0.12);
  ctx.fillRect(0, h * 0.194, w, h * 0.016);
  ctx.fillRect(0, h * 0.375, w, h * 0.016);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, h * 0.355, w, 2);
}

export function drawPants(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const base = pal.colors.pants;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  // Twill weave.
  ctx.save();
  const light = mixHex(base, '#ffffff', 0.16);
  const dark = mixHex(base, '#000000', 0.28);
  for (let i = -h; i < w + h; i += 6) {
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.12;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.stroke();
    ctx.strokeStyle = dark;
    ctx.globalAlpha = 0.10;
    ctx.beginPath();
    ctx.moveTo(i + h, 0);
    ctx.lineTo(i, h);
    ctx.stroke();
  }
  ctx.restore();
  const rnd = seededRandom(0x7a11);
  speckle(ctx, w, h, rnd, 1700, [light, dark], 0.04, 0.1, 1, 2.4);
  // Outseam.
  ctx.fillStyle = dark;
  ctx.globalAlpha = 0.35;
  ctx.fillRect(w * 0.5 - 1.5, 0, 3, h);
  ctx.globalAlpha = 1;
}

export function drawShoeUpper(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  const base = pal.colors.shoes;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const rnd = seededRandom(0x5b03);
  const light = mixHex(base, '#ffffff', 0.22);
  const dark = mixHex(base, '#000000', 0.35);

  // Suede nap texture.
  speckle(ctx, w, h, rnd, 4200, [light, dark], 0.04, 0.11, 1, 2.6);

  // Canvas top = toe (v=1), bottom = heel (v=0).
  // Heel counter.
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.fillRect(0, h * 0.8, w, h * 0.2);
  ctx.strokeStyle = pal.shoeCream;
  ctx.globalAlpha = 0.32;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(0, h * 0.8);
  ctx.lineTo(w, h * 0.8);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  // Toe box shading.
  const g = ctx.createLinearGradient(0, 0, 0, h * 0.16);
  g.addColorStop(0, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h * 0.16);

  // Eyestay strip.
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(w * 0.395, 0, w * 0.21, h);
  ctx.strokeStyle = pal.shoeCream;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(w * 0.395, 0);
  ctx.lineTo(w * 0.395, h);
  ctx.moveTo(w * 0.605, 0);
  ctx.lineTo(w * 0.605, h);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  // Cream side stripes (both sides of the dome).
  const drawStripe = (mirror: boolean): void => {
    ctx.save();
    if (mirror) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = pal.shoeCream;
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(w * 0.29, h * 0.805);
    ctx.bezierCurveTo(w * 0.235, h * 0.63, w * 0.215, h * 0.47, w * 0.305, h * 0.3);
    ctx.stroke();
    ctx.strokeStyle = pal.coral;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.268, h * 0.79);
    ctx.bezierCurveTo(w * 0.22, h * 0.62, w * 0.2, h * 0.48, w * 0.278, h * 0.325);
    ctx.stroke();
    ctx.restore();
  };
  drawStripe(false);
  drawStripe(true);

  // Eyelets along the eyestay edges.
  ctx.fillStyle = pal.shoeCream;
  ctx.globalAlpha = 0.7;
  for (const x of [0.43, 0.57]) {
    for (let k = 0; k < 5; k++) {
      ctx.beginPath();
      ctx.arc(w * x, h * (0.31 + k * 0.085), 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Heel tab accent.
  ctx.fillStyle = pal.shoeCream;
  ctx.fillRect(w * 0.45, h * 0.862, w * 0.1, h * 0.028);
}

export function drawSock(ctx: CanvasRenderingContext2D, w: number, h: number, pal: Palette): void {
  ctx.fillStyle = pal.sockBase;
  ctx.fillRect(0, 0, w, h);
  const rib = mixHex(pal.sockBase, '#000000', 0.18);
  ctx.fillStyle = rib;
  ctx.globalAlpha = 0.22;
  for (let x = 0; x < w; x += 8) ctx.fillRect(x, 0, 2.5, h);
  ctx.globalAlpha = 1;
  // Stripes near the top of the sock (canvas top = v=1 = top).
  ctx.fillStyle = pal.sockStripe;
  ctx.fillRect(0, h * 0.12, w, h * 0.085);
  ctx.fillRect(0, h * 0.235, w, h * 0.045);
  // Bottom fades into the shoe.
  const g = ctx.createLinearGradient(0, h * 0.75, 0, h);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = g;
  ctx.fillRect(0, h * 0.75, w, h * 0.25);
}


