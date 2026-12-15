/**
 * GRIPTAPE — local geometry helpers for the procedural skateboard + rider.
 * Owner: rig agent (src/player/**).
 */
import * as THREE from 'three';

/** Merge geometries (indexed or not) into a single non-indexed BufferGeometry. */
export function mergeGeos(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  let total = 0;
  for (const g of geos) {
    const ng = g.index ? g.toNonIndexed() : g;
    prepared.push(ng);
    const attr = ng.getAttribute('position');
    if (attr) total += attr.count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o3 = 0;
  let o2 = 0;
  let anyNormal = false;
  for (const ng of prepared) {
    const p = ng.getAttribute('position');
    if (!p) continue;
    const n = ng.getAttribute('normal');
    const u = ng.getAttribute('uv');
    if (n) anyNormal = true;
    const c = p.count;
    for (let i = 0; i < c; i++) {
      pos[o3] = p.getX(i);
      pos[o3 + 1] = p.getY(i);
      pos[o3 + 2] = p.getZ(i);
      if (n) {
        nor[o3] = n.getX(i);
        nor[o3 + 1] = n.getY(i);
        nor[o3 + 2] = n.getZ(i);
      }
      if (u) {
        uv[o2] = u.getX(i);
        uv[o2 + 1] = u.getY(i);
      }
      o3 += 3;
      o2 += 2;
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (!anyNormal) out.computeVertexNormals();
  return out;
}

type Triple = readonly [number, number, number];

/** Apply translation / XYZ euler rotation / scale to a geometry in place. */
export function xform(
  geo: THREE.BufferGeometry,
  position: Triple = [0, 0, 0],
  rotation: Triple = [0, 0, 0],
  scale: Triple | number = 1,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotation[0], rotation[1], rotation[2], 'XYZ'));
  const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(scale[0], scale[1], scale[2]);
  m.compose(new THREE.Vector3(position[0], position[1], position[2]), q, s);
  geo.applyMatrix4(m);
  return geo;
}

/** Lathe from [radius, y] pairs ordered bottom → top (outward normals). */
export function lathe(points: readonly (readonly [number, number])[], segments = 16): THREE.LatheGeometry {
  const pts = points.map((p) => new THREE.Vector2(Math.max(0.0008, p[0]), p[1]));
  return new THREE.LatheGeometry(pts, segments);
}

/**
 * Build a smooth lofted grid surface.
 * Rows are indexed 0..ringCount-1, columns 0..radial (with a duplicated seam
 * column for clean UVs). Vertex normals are smoothed and the seam normals are
 * welded. Winding is auto-detected so normals point away from `axisAt`.
 */
export function loftGrid(
  ringCount: number,
  radial: number,
  evalPoint: (i: number, j: number, target: THREE.Vector3) => void,
  axisAt: (i: number, target: THREE.Vector3) => void,
): THREE.BufferGeometry {
  const cols = radial + 1;
  const count = ringCount * cols;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const v = new THREE.Vector3();
  for (let i = 0; i < ringCount; i++) {
    for (let j = 0; j < cols; j++) {
      evalPoint(i, j, v);
      const k = i * cols + j;
      positions[k * 3] = v.x;
      positions[k * 3 + 1] = v.y;
      positions[k * 3 + 2] = v.z;
      uvs[k * 2] = j / radial;
      uvs[k * 2 + 1] = i / (ringCount - 1);
    }
  }

  // Auto winding check on a mid-surface quad.
  const mi = Math.floor((ringCount - 1) / 2);
  const mj = Math.max(1, Math.floor(radial / 4));
  const a = mi * cols + mj;
  const b = a + 1;
  const c = a + cols;
  const ax = new THREE.Vector3(positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]);
  const bx = new THREE.Vector3(positions[b * 3], positions[b * 3 + 1], positions[b * 3 + 2]);
  const cx = new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]);
  const axis = new THREE.Vector3();
  axisAt(mi, axis);
  const n = new THREE.Vector3().subVectors(bx, ax).cross(new THREE.Vector3().subVectors(cx, ax));
  const outward = new THREE.Vector3().subVectors(ax, axis);
  const flip = n.dot(outward) < 0;

  const indices: number[] = [];
  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const p0 = i * cols + j;
      const p1 = p0 + 1;
      const p2 = p0 + cols;
      const p3 = p2 + 1;
      if (flip) {
        indices.push(p0, p2, p1, p1, p2, p3);
      } else {
        indices.push(p0, p1, p2, p1, p3, p2);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Weld normals across the UV seam.
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < ringCount; i++) {
    const k0 = i * cols;
    const k1 = k0 + radial;
    const nx = nor.getX(k0) + nor.getX(k1);
    const ny = nor.getY(k0) + nor.getY(k1);
    const nz = nor.getZ(k0) + nor.getZ(k1);
    const l = Math.hypot(nx, ny, nz) || 1;
    nor.setXYZ(k0, nx / l, ny / l, nz / l);
    nor.setXYZ(k1, nx / l, ny / l, nz / l);
  }
  return geo;
}

/** Create a circle-like smooth Shape from an array of 2D points. */
export function shapeFromPoints(points: readonly (readonly [number, number])[]): THREE.Shape {
  const shape = new THREE.Shape();
  if (points.length === 0) return shape;
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  return shape;
}

/** Smooth Catmull-Rom resample of a closed 2D polygon. */
export function smoothClosedLoop(points: readonly (readonly [number, number])[], samplesPerSegment = 4): [number, number][] {
  const n = points.length;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  return out;
}
