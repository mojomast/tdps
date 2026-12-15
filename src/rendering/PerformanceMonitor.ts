/**
 * GRIPTAPE — lightweight frame performance monitor.
 *
 * Reads counters from `renderer.info` (no GPU stalls, no timers) and keeps an
 * exponential moving average of frame time. Safe to import in node: the renderer
 * argument is only structurally typed.
 */

/** Structural subset of `THREE.WebGLRenderer` that the monitor reads. */
export interface RendererInfoLike {
  readonly info: {
    readonly render: {
      readonly calls: number;
      readonly triangles: number;
      readonly points?: number;
      readonly lines?: number;
    };
    readonly memory: {
      readonly textures: number;
      readonly geometries: number;
    };
    readonly programs?: readonly unknown[] | null;
  };
}

export interface PerfSnapshot {
  /** Smoothed frames per second (EMA of frame time, inverted). */
  fps: number;
  /** Smoothed frame duration in milliseconds. */
  frameMs: number;
  /** Last rendered frame's instant duration in milliseconds. */
  lastFrameMs: number;
  /** Draw calls issued in the most recent rendered frame. */
  drawCalls: number;
  /** Triangles submitted in the most recent rendered frame. */
  triangles: number;
  /** Points submitted in the most recent rendered frame (if reported). */
  points: number;
  /** Line primitives submitted in the most recent rendered frame (if reported). */
  lines: number;
  /** GPU textures tracked by the renderer. */
  textures: number;
  /** GPU geometries tracked by the renderer. */
  geometries: number;
  /** Number of compiled shader programs. */
  programs: number;
  /** Count of frames slower than `longFrameThresholdMs` since the last reset. */
  longFrames: number;
  /** Duration threshold used for `longFrames`, in milliseconds. */
  longFrameThresholdMs: number;
  /** Worst frame duration observed since reset, in milliseconds. */
  worstFrameMs: number;
  /** JS heap in use in MiB, or null when the browser does not expose it. */
  heapUsedMB: number | null;
  /** JS heap size limit in MiB, or null when unavailable. */
  heapLimitMB: number | null;
  /** Number of `update()` calls since the last reset. */
  frameCount: number;
  /** Total tracked wall time since the last reset, in seconds. */
  time: number;
}

export interface PerformanceMonitorOptions {
  /** EMA time constant in seconds (default 0.3). */
  smoothingTau?: number;
  /** Frame duration threshold in ms above which a frame counts as long (default ~33.4ms = below 30 FPS). */
  longFrameMs?: number;
}

export const PERF_DEFAULTS = Object.freeze({
  smoothingTau: 0.3,
  longFrameMs: 1000 / 30,
});

interface HeapPerformance extends Performance {
  readonly memory?: {
    readonly usedJSHeapSize: number;
    readonly totalJSHeapSize: number;
    readonly jsHeapSizeLimit: number;
  };
}

const BYTES_PER_MIB = 1024 * 1024;

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export class PerformanceMonitor {
  private readonly source: RendererInfoLike;
  private readonly smoothingTau: number;
  private readonly longFrameThresholdMs: number;

  /** EMA of frame duration in seconds; 0 means "not primed yet". */
  private emaSeconds = 0;
  private lastFrameSeconds = 0;
  private time = 0;
  private frameCount = 0;
  private longFrames = 0;
  private worstFrameMs = 0;

  constructor(source: RendererInfoLike, options: PerformanceMonitorOptions = {}) {
    this.source = source;
    const tau = options.smoothingTau;
    this.smoothingTau = typeof tau === 'number' && Number.isFinite(tau) && tau > 0
      ? tau
      : PERF_DEFAULTS.smoothingTau;
    const longMs = options.longFrameMs;
    this.longFrameThresholdMs = typeof longMs === 'number' && Number.isFinite(longMs) && longMs > 0
      ? longMs
      : PERF_DEFAULTS.longFrameMs;
  }

  /**
   * Feed one rendered frame's delta time (seconds). Call right after
   * `renderer.render(...)` so draw-call counters are fresh when queried.
   * Non-finite or non-positive deltas are ignored.
   */
  update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    // Clamp pathological stalls (tab switch, debugger pause) so one frame cannot
    // poison the running average for several seconds.
    const clamped = Math.min(dt, 0.5);
    this.frameCount += 1;
    this.time += clamped;
    this.lastFrameSeconds = clamped;
    const frameMs = clamped * 1000;
    if (frameMs > this.worstFrameMs) this.worstFrameMs = frameMs;
    if (frameMs > this.longFrameThresholdMs) this.longFrames += 1;
    if (this.emaSeconds === 0) {
      this.emaSeconds = clamped;
    } else {
      // Time-constant based smoothing: frame-rate independent, and a constant dt
      // input converges exactly to fps = 1 / dt.
      const alpha = 1 - Math.exp(-clamped / this.smoothingTau);
      this.emaSeconds += (clamped - this.emaSeconds) * alpha;
    }
  }

  /** Returns a fresh snapshot combining timing metrics and live renderer counters. */
  getSnapshot(): PerfSnapshot {
    const info = this.source.info;
    const render = info.render;
    const memory = info.memory;
    const heap = this.readHeap();
    const ema = this.emaSeconds;
    return {
      fps: ema > 0 ? 1 / ema : 0,
      frameMs: ema * 1000,
      lastFrameMs: this.lastFrameSeconds * 1000,
      drawCalls: render.calls,
      triangles: render.triangles,
      points: render.points ?? 0,
      lines: render.lines ?? 0,
      textures: memory.textures,
      geometries: memory.geometries,
      programs: info.programs ? info.programs.length : 0,
      longFrames: this.longFrames,
      longFrameThresholdMs: this.longFrameThresholdMs,
      worstFrameMs: this.worstFrameMs,
      heapUsedMB: heap ? round1(heap.usedJSHeapSize / BYTES_PER_MIB) : null,
      heapLimitMB: heap ? round1(heap.jsHeapSizeLimit / BYTES_PER_MIB) : null,
      frameCount: this.frameCount,
      time: this.time,
    };
  }

  /** Clears all accumulated timing metrics. Renderer counters remain live. */
  reset(): void {
    this.emaSeconds = 0;
    this.lastFrameSeconds = 0;
    this.time = 0;
    this.frameCount = 0;
    this.longFrames = 0;
    this.worstFrameMs = 0;
  }

  private readHeap(): HeapPerformance['memory'] | null {
    if (typeof performance === 'undefined') return null;
    const mem = (performance as HeapPerformance).memory;
    if (!mem || !Number.isFinite(mem.usedJSHeapSize) || !Number.isFinite(mem.jsHeapSizeLimit)) {
      return null;
    }
    return mem;
  }
}
