import type { DistrictId, EventBusLike, HudMarkerState, SpawnPose, Vec3 } from '../contracts';
import { INTERACTION } from '../config/tuning';
import { clamp01 } from '../core/math';

/** Self-authored checkpoint stored for the current free-skate session. */
export interface SessionMarker {
  id: string;
  /** Stable marker slot 0..max-1; labels cycle with it. */
  index: number;
  label: string;
  position: Vec3;
  yaw: number;
  districtId: DistrictId | null;
  /** Unix milliseconds. */
  createdAt: number;
}

const DISTRICT_IDS: readonly DistrictId[] = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'];
/** Seconds for the HUD return flash to fade from 1 to 0. */
const RETURN_FLASH_SECONDS = 1.4;
const MAX_ALLOWED_MARKERS = 12;

function isDistrictId(value: unknown): value is DistrictId {
  return typeof value === 'string' && DISTRICT_IDS.includes(value as DistrictId);
}

function copyPosition(position: Readonly<Vec3>): Vec3 {
  return { x: position.x, y: position.y, z: position.z };
}

function copyMarker(marker: SessionMarker): SessionMarker {
  return {
    id: marker.id,
    index: marker.index,
    label: marker.label,
    position: copyPosition(marker.position),
    yaw: marker.yaw,
    districtId: marker.districtId,
    createdAt: marker.createdAt,
  };
}

/**
 * Up to `maxMarkers` personal checkpoints. When full, the oldest marker is
 * silently recycled and the new marker takes the next label slot
 * ("Marker 1".."Marker N" round-robin). The newest placement becomes active.
 *
 * `notifyReturned` marks the marker as most recently used and raises the HUD
 * flash; call the optional `tick(dt)` once per render/sim step to decay it.
 */
export class SessionMarkerSystem {
  private readonly events: EventBusLike;
  private readonly maxMarkers: number;
  private markers: SessionMarker[] = [];
  private activeId: string | null = null;
  private nextIndex = 0;
  private serial = 0;
  private returnFlash = 0;

  constructor(events: EventBusLike, maxMarkers: number = INTERACTION.markerMaxCount) {
    this.events = events;
    const safeMax = Number.isFinite(maxMarkers) ? Math.floor(maxMarkers) : INTERACTION.markerMaxCount;
    this.maxMarkers = Math.max(1, Math.min(MAX_ALLOWED_MARKERS, safeMax));
  }

  place(pose: SpawnPose, districtId?: DistrictId | null): SessionMarker | null {
    const { position, yaw } = pose;
    if (
      !position ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y) ||
      !Number.isFinite(position.z) ||
      !Number.isFinite(yaw)
    ) {
      return null;
    }

    if (this.markers.length >= this.maxMarkers) {
      // Oldest placement leaves; no removed event for automatic recycling.
      this.markers.shift();
    }

    let index = this.nextIndex % this.maxMarkers;
    for (let offset = 0; offset < this.maxMarkers; offset++) {
      const candidate = (this.nextIndex + offset) % this.maxMarkers;
      if (!this.markers.some((marker) => marker.index === candidate)) {
        index = candidate;
        break;
      }
    }
    this.nextIndex = (index + 1) % this.maxMarkers;

    const resolvedDistrict = districtId === undefined
      ? (isDistrictId(pose.districtId) ? pose.districtId : null)
      : (isDistrictId(districtId) ? districtId : null);

    const marker: SessionMarker = {
      id: `marker-${++this.serial}`,
      index,
      label: `Marker ${index + 1}`,
      position: copyPosition(position),
      yaw,
      districtId: resolvedDistrict,
      createdAt: Date.now(),
    };

    this.markers.push(marker);
    this.activeId = marker.id;
    this.events.emit('session:markerPlaced', {
      type: 'session:markerPlaced',
      markerId: marker.id,
      index: marker.index,
      position: copyPosition(marker.position),
      label: marker.label,
    });
    return copyMarker(marker);
  }

  getMarkers(): readonly SessionMarker[] {
    return this.markers.map(copyMarker);
  }

  getActive(): SessionMarker | null {
    const marker = this.markers.find((candidate) => candidate.id === this.activeId);
    return marker ? copyMarker(marker) : null;
  }

  setActive(id: string): boolean {
    const marker = this.markers.find((candidate) => candidate.id === id);
    if (!marker) return false;
    this.activeId = marker.id;
    return true;
  }

  /** Select the next (or previous) marker cyclically and make it active. */
  cycle(direction: 1 | -1 = 1): SessionMarker | null {
    if (this.markers.length === 0) return null;
    let index = this.markers.findIndex((marker) => marker.id === this.activeId);
    if (index < 0) index = 0;
    const step = direction < 0 ? -1 : 1;
    const next = (index + step + this.markers.length) % this.markers.length;
    const marker = this.markers[next];
    this.activeId = marker.id;
    return copyMarker(marker);
  }

  getSpawn(id?: string): SpawnPose | null {
    const marker = id === undefined
      ? this.markers.find((candidate) => candidate.id === this.activeId)
      : this.markers.find((candidate) => candidate.id === id);
    if (!marker) return null;
    return {
      position: copyPosition(marker.position),
      yaw: marker.yaw,
      ...(marker.districtId !== null ? { districtId: marker.districtId } : {}),
      label: marker.label,
    };
  }

  notifyReturned(marker: SessionMarker): void {
    if (!marker || typeof marker.id !== 'string') return;
    const stored = this.markers.find((candidate) => candidate.id === marker.id);
    if (stored) {
      this.activeId = stored.id;
    }
    const position = stored ? stored.position : marker.position;
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) {
      return;
    }
    this.returnFlash = 1;
    this.events.emit('session:markerReturned', {
      type: 'session:markerReturned',
      markerId: marker.id,
      position: copyPosition(position),
    });
  }

  remove(id: string): void {
    const index = this.markers.findIndex((marker) => marker.id === id);
    if (index < 0) return;
    this.markers.splice(index, 1);
    if (this.activeId === id) {
      this.activeId = this.markers.length > 0 ? this.markers[this.markers.length - 1].id : null;
    }
    this.events.emit('session:markerRemoved', { type: 'session:markerRemoved', markerId: id });
  }

  clear(): void {
    this.markers = [];
    this.activeId = null;
    this.nextIndex = 0;
    this.returnFlash = 0;
  }

  getHudState(returnFlash?: number): HudMarkerState {
    const flash = returnFlash !== undefined && Number.isFinite(returnFlash)
      ? clamp01(returnFlash)
      : this.returnFlash;
    const active = this.markers.find((candidate) => candidate.id === this.activeId);
    return {
      count: this.markers.length,
      placedLabel: active ? active.label : null,
      returnFlash: flash,
      markers: this.markers.map((marker) => ({
        id: marker.id,
        label: marker.label,
        districtId: marker.districtId,
      })),
    };
  }

  /** Decay the return flash. Optional extra API for Game's render loop. */
  tick(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0 || this.returnFlash <= 0) return;
    this.returnFlash = Math.max(0, this.returnFlash - dt / RETURN_FLASH_SECONDS);
  }
}
