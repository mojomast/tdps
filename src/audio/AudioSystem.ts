/**
 * GRIPTAPE — AudioSystem: the public `AudioPort` facade.
 *
 * Responsibilities
 *  - Lazy, gesture-safe Web Audio unlock (AudioContext + webkit fallback).
 *  - Master graph: music/sfx buses -> soft-knee compressor -> master gain ->
 *    destination. Settings (master/music/sfx volume, mute) are applied live.
 *  - Owns SfxEngine (one-shots + continuous board/wind/grind/slide layers),
 *    AmbienceEngine (district beds + sparse one-shots) and MusicEngine
 *    (4-track original procedural soundtrack with look-ahead scheduling).
 *  - Subscribes to EventBus gameplay events for physical one-shots (see
 *    AUTO_SUBSCRIBED_EVENTS). UI and any Game-specific cues are triggered
 *    manually through `playCue(cue, intensity?)` (see MANUAL_ONLY_CUES).
 *
 * Everything is a safe no-op before `unlock()` and in headless / Node
 * environments where AudioContext does not exist.
 */
import type {
  AudioCue,
  AudioListenerState,
  AudioPort,
  AudioTrackInfo,
  DistrictId,
  EventBusLike,
  GameSettings,
  SettingsStoreLike,
} from '../contracts';
import { AmbienceEngine } from './AmbienceEngine';
import { MusicEngine } from './MusicEngine';
import { SfxEngine } from './SfxEngine';
import {
  clamp,
  createNoiseBuffers,
  createReverbBuffer,
  createRng,
  smoothParam,
  type NoiseBuffers,
} from './synth';
import { TRACKS } from './tracks';

/**
 * Gameplay events AudioSystem reacts to automatically (subscribed in the
 * constructor). `game:paused` / `game:resumed` only duck movement layers and
 * pause ambience one-shot timers (music keeps playing).
 */
export const AUTO_SUBSCRIBED_EVENTS: readonly string[] = [
  'player:push',
  'player:jump',
  'player:land',
  'player:bail',
  'player:slide',
  'trick:started',
  'trick:completed',
  'grind:start',
  'grind:end',
  'manual:start',
  'combo:banked',
  'combo:lost',
  'session:markerPlaced',
  'session:markerReturned',
  'collectible:collected',
  'challenge:completed',
  'challenge:started',
  'tutorial:completed',
  'game:paused',
  'game:resumed',
];

/**
 * Cues that are never emitted from a GameEvent and therefore must be played
 * manually via `playCue()`: UI clicks/moves/opens from GameUI, wall/obstacle
 * bumps from Game, checkpoints from ChallengeSystem/Game, and the optional
 * subtle `trick_start` tick. (`ui:toast` intentionally has no sound.)
 *
 * All other AudioCue names still work when passed to `playCue()` directly, but
 * calling them manually in addition to emitting their GameEvent would double
 * the sound — the event subscriptions above are the single source of truth.
 */
export const MANUAL_ONLY_CUES: readonly AudioCue[] = [
  'ui_move',
  'ui_select',
  'ui_back',
  'ui_open',
  'ui_close',
  'bump',
  'checkpoint',
  'trick_start',
];

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof AudioContext !== 'undefined') return AudioContext as unknown as AudioContextCtor;
  if (typeof window !== 'undefined') {
    const w = window as Window & { webkitAudioContext?: AudioContextCtor };
    if (typeof w.webkitAudioContext === 'function') return w.webkitAudioContext;
  }
  return null;
}

function makeListenerSnapshot(): AudioListenerState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    speed: 0,
    grounded: false,
    surface: 'concrete',
    grinding: false,
    grindSurface: null,
    sliding: false,
    crouching: false,
    mode: 'ground',
    airTime: 0,
    districtId: null,
  };
}

export class AudioSystem implements AudioPort {
  private readonly events: EventBusLike;
  private readonly settings: SettingsStoreLike;

  private ctx: AudioContext | null = null;
  private buffers: NoiseBuffers | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  private sfxEngine: SfxEngine | null = null;
  private ambienceEngine: AmbienceEngine | null = null;
  private musicEngine: MusicEngine | null = null;
  // While a mode owns the soundtrack, route play/pause requests to that mode
  // instead of letting a delayed unlock or resume start a second scheduler.
  private externalMusic: boolean | null = null;

  private unlocked = false;
  private unlocking: Promise<void> | null = null;
  private disposed = false;

  private gamePaused = false;
  private hidden = false;
  private visibilityHandler: (() => void) | null = null;

  private readonly unsubscribers: Array<() => void> = [];
  private settingsUnsub: (() => void) | null = null;

  private readonly listenerState: AudioListenerState = makeListenerSnapshot();
  private hasListener = false;
  private lastDistrict: DistrictId | null = null;

  constructor(events: EventBusLike, settings: SettingsStoreLike) {
    this.events = events;
    this.settings = settings;

    // Settings changes apply live (even before unlock: they are re-applied at unlock).
    this.settingsUnsub = settings.subscribe((s) => this.applySettings(s, false));
    this.bindEvents();
  }

  // -------------------------------------------------------------------------
  // Unlock lifecycle
  // -------------------------------------------------------------------------

  get isUnlocked(): boolean {
    return this.unlocked && !this.disposed && this.ctx !== null;
  }

  /**
   * Creates the AudioContext + full node graph on first call (must originate
   * from a user gesture) and resumes it. Safe to call repeatedly and safe in
   * environments without Web Audio (resolves as a no-op, isUnlocked stays false).
   */
  async unlock(): Promise<void> {
    if (this.disposed) return;
    if (this.ctx) {
      if (this.ctx.state !== 'running') {
        try {
          await this.ctx.resume();
        } catch {
          /* autoplay policy: retry on next gesture */
        }
      }
      return;
    }
    if (this.unlocking) return this.unlocking;
    const pending = this.doUnlock();
    this.unlocking = pending;
    try {
      await pending;
    } finally {
      if (this.unlocking === pending) this.unlocking = null;
    }
  }

  private async doUnlock(): Promise<void> {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      try {
        ctx = new Ctor();
      } catch {
        return;
      }
    }
    if (this.disposed) {
      this.closeContext(ctx);
      return;
    }
    this.ctx = ctx;
    try {
      this.buildGraph(ctx);
    } catch {
      // Never leave a half-built graph behind.
      this.teardownGraph();
      this.ctx = null;
      this.closeContext(ctx);
      return;
    }
    this.unlocked = true;

    // Apply current settings without a ramp so the first sound has the right level.
    this.applySettings(this.settings.get(), true);

    if (this.sfxEngine) this.sfxEngine.setListenerState(this.hasListener ? this.listenerState : null);
    if (this.ambienceEngine) this.ambienceEngine.setDistrict(this.lastDistrict);

    if (typeof document !== 'undefined' && !this.visibilityHandler) {
      this.visibilityHandler = () => this.onVisibilityChange();
      document.addEventListener('visibilitychange', this.visibilityHandler);
      this.hidden = Boolean(document.hidden);
    }
    this.applyPausedState();

    try {
      await ctx.resume();
    } catch {
      /* autoplay policy: context remains suspended until the next unlock() gesture */
    }
  }

  private buildGraph(ctx: AudioContext): void {
    const settings = this.settings.get();

    const master = ctx.createGain();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 24;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.22;
    compressor.connect(master);
    master.connect(ctx.destination);

    const musicGain = ctx.createGain();
    musicGain.gain.value = clamp(settings.musicVolume, 0, 1);
    musicGain.connect(compressor);

    const sfxGain = ctx.createGain();
    sfxGain.gain.value = clamp(settings.sfxVolume, 0, 1);
    sfxGain.connect(compressor);

    const ambienceGain = ctx.createGain();
    ambienceGain.gain.value = 0.9;
    ambienceGain.connect(sfxGain);

    master.gain.value = settings.muted ? 0 : clamp(settings.masterVolume, 0, 1);

    this.master = master;
    this.compressor = compressor;
    this.musicGain = musicGain;
    this.sfxGain = sfxGain;
    this.ambienceGain = ambienceGain;

    this.buffers = createNoiseBuffers(ctx, createRng(0x6e6f6973));
    const reverb = createReverbBuffer(ctx, 1.8, 2.6, createRng(0x72657662));

    this.sfxEngine = new SfxEngine(ctx, sfxGain, this.buffers, createRng(0x73667831));
    this.ambienceEngine = new AmbienceEngine(ctx, ambienceGain, this.buffers, createRng(0x616d6231));
    this.musicEngine = new MusicEngine(ctx, musicGain, this.buffers, reverb);
  }

  private teardownGraph(): void {
    if (this.sfxEngine) {
      this.sfxEngine.dispose();
      this.sfxEngine = null;
    }
    if (this.ambienceEngine) {
      this.ambienceEngine.dispose();
      this.ambienceEngine = null;
    }
    if (this.musicEngine) {
      this.musicEngine.dispose();
      this.musicEngine = null;
    }
    const nodes: Array<AudioNode | null> = [
      this.ambienceGain, this.sfxGain, this.musicGain, this.compressor, this.master,
    ];
    for (const n of nodes) {
      if (!n) continue;
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.ambienceGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.compressor = null;
    this.master = null;
    this.buffers = null;
  }

  private closeContext(ctx: AudioContext): void {
    try {
      const result = ctx.close();
      if (result && typeof result.catch === 'function') result.catch(() => undefined);
    } catch {
      /* ignore */
    }
  }

  private applySettings(s: Readonly<GameSettings>, immediate: boolean): void {
    if (!this.ctx || !this.master || !this.musicGain || !this.sfxGain) return;
    const master = s.muted ? 0 : clamp(Number.isFinite(s.masterVolume) ? s.masterVolume : 0, 0, 1);
    const music = clamp(Number.isFinite(s.musicVolume) ? s.musicVolume : 0, 0, 1);
    const sfx = clamp(Number.isFinite(s.sfxVolume) ? s.sfxVolume : 0, 0, 1);
    if (immediate) {
      this.master.gain.value = master;
      this.musicGain.gain.value = music;
      this.sfxGain.gain.value = sfx;
    } else {
      const now = this.ctx.currentTime;
      smoothParam(this.master.gain, master, now, 0.035);
      smoothParam(this.musicGain.gain, music, now, 0.035);
      smoothParam(this.sfxGain.gain, sfx, now, 0.035);
    }
  }

  // -------------------------------------------------------------------------
  // Pause / visibility (duck movement layers, pause ambience one-shot timer)
  // -------------------------------------------------------------------------

  private isPaused(): boolean {
    return this.gamePaused || this.hidden;
  }

  private setGamePaused(paused: boolean): void {
    if (this.gamePaused === paused) return;
    this.gamePaused = paused;
    this.applyPausedState();
  }

  private applyPausedState(): void {
    if (this.sfxEngine) this.sfxEngine.setPaused(this.isPaused());
  }

  private onVisibilityChange(): void {
    this.hidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;
    this.applyPausedState();
  }

  // -------------------------------------------------------------------------
  // Gameplay event subscriptions (auto one-shots)
  // -------------------------------------------------------------------------

  private ready(): boolean {
    return !this.disposed && this.unlocked && this.sfxEngine !== null;
  }

  private bindEvents(): void {
    const ev = this.events;
    this.unsubscribers.push(
      ev.on('player:push', (e) => {
        if (!this.ready()) return;
        const speed = Number.isFinite(e.speed) ? e.speed : 5;
        this.sfxEngine!.playCue('push', clamp(0.45 + speed / 14, 0.45, 1.1));
      }),
      ev.on('player:jump', (e) => {
        if (!this.ready()) return;
        const charge = Number.isFinite(e.charge) ? e.charge : 0.5;
        this.sfxEngine!.playCue('pop', 0.62 + 0.38 * clamp(charge, 0, 1));
      }),
      ev.on('player:land', (e) => {
        if (!this.ready()) return;
        const impact = Number.isFinite(e.impact) ? e.impact : 4;
        const intensity = clamp(0.3 + impact / 11, 0.3, 1.15) * (e.clean ? 1 : 0.85);
        this.sfxEngine!.playLand(intensity, e.surface);
      }),
      ev.on('player:bail', (e) => {
        if (!this.ready()) return;
        const impact = Number.isFinite(e.impact) ? e.impact : 6;
        this.sfxEngine!.playCue('bail', clamp(0.55 + impact / 14, 0.55, 1.2));
      }),
      ev.on('player:slide', (e) => {
        if (!this.ready()) return;
        const speed = Number.isFinite(e.speed) ? e.speed : 8;
        this.sfxEngine!.playCue('slide', clamp(0.45 + speed / 14, 0.45, 1.15));
      }),
      ev.on('trick:started', (e) => {
        if (!this.ready()) return;
        // Flips / shoves get the full flick whoosh; grabs, ollies, rotations & gaps stay subtle.
        const intensity =
          e.category === 'flip' || e.category === 'shove' ? 1
            : e.category === 'gap' ? 0.6
              : e.category === 'grab' ? 0.42
                : 0.3;
        this.sfxEngine!.playCue('flip', intensity);
      }),
      ev.on('trick:completed', (e) => {
        if (!this.ready()) return;
        const quality = Number.isFinite(e.quality) ? e.quality : 1;
        this.sfxEngine!.playCue('catch', clamp(0.45 + (quality - 0.8) * 1.1, 0.45, 0.95));
      }),
      ev.on('grind:start', (e) => {
        if (!this.ready()) return;
        const speed = Number.isFinite(e.speed) ? e.speed : 8;
        this.sfxEngine!.playGrindStart(
          e.surface,
          clamp(0.5 + speed / 18, 0.5, 1.15),
          speed,
        );
      }),
      ev.on('grind:end', (e) => {
        if (!this.ready()) return;
        this.sfxEngine!.playGrindEnd(e.success ? 0.95 : 0.75);
      }),
      ev.on('manual:start', () => {
        if (!this.ready()) return;
        this.sfxEngine!.playCue('manual_start', 0.85);
      }),
      ev.on('combo:banked', (e) => {
        if (!this.ready()) return;
        const mult = Number.isFinite(e.multiplier) ? e.multiplier : 1;
        const pts = Number.isFinite(e.points) ? e.points : 0;
        this.sfxEngine!.playCue('combo_bank', clamp(0.55 + mult / 10 + pts / 8000, 0.55, 1.15));
      }),
      ev.on('combo:lost', (e) => {
        if (!this.ready()) return;
        const pts = Number.isFinite(e.points) ? e.points : 0;
        this.sfxEngine!.playCue('combo_lost', clamp(0.62 + pts / 6000, 0.62, 1.1));
      }),
      ev.on('session:markerPlaced', () => {
        if (!this.ready()) return;
        this.sfxEngine!.playCue('marker_place', 0.9);
      }),
      ev.on('session:markerReturned', () => {
        if (!this.ready()) return;
        this.sfxEngine!.playCue('marker_return', 0.9);
      }),
      ev.on('collectible:collected', () => {
        if (!this.ready()) return;
        this.sfxEngine!.playCue('collectible', 0.95);
      }),
      ev.on('challenge:completed', () => {
        if (!this.ready()) return;
        this.sfxEngine!.playCue('challenge_complete', 1);
      }),
      ev.on('challenge:started', () => {
        if (!this.ready()) return;
        this.sfxEngine!.playCue('challenge_start', 0.92);
      }),
      ev.on('tutorial:completed', () => {
        if (!this.ready()) return;
        this.sfxEngine!.playCue('challenge_complete', 0.82);
      }),
      ev.on('game:paused', () => this.setGamePaused(true)),
      ev.on('game:resumed', () => this.setGamePaused(false)),
    );
  }

  // -------------------------------------------------------------------------
  // AudioPort + listener / frame update
  // -------------------------------------------------------------------------

  /** Plays a one-shot cue. `intensity` is clamped to 0.05..1.5 (1 = normal). */
  playCue(cue: AudioCue, intensity = 1): void {
    if (!this.ready()) return;
    this.sfxEngine!.playCue(cue, intensity);
  }

  /** Called each frame by Game with the interpolated listener snapshot. */
  setListenerState(state: AudioListenerState): void {
    const l = this.listenerState;
    const p = state.position;
    const v = state.velocity;
    if (p) {
      l.position.x = p.x;
      l.position.y = p.y;
      l.position.z = p.z;
    }
    if (v) {
      l.velocity.x = v.x;
      l.velocity.y = v.y;
      l.velocity.z = v.z;
    }
    l.speed = Number.isFinite(state.speed) ? state.speed : 0;
    l.grounded = Boolean(state.grounded);
    l.surface = state.surface;
    l.grinding = Boolean(state.grinding);
    l.grindSurface = state.grindSurface ?? null;
    l.sliding = Boolean(state.sliding);
    l.crouching = Boolean(state.crouching);
    l.mode = state.mode;
    l.airTime = Number.isFinite(state.airTime) ? state.airTime : 0;
    l.districtId = state.districtId ?? null;
    this.hasListener = true;
    this.lastDistrict = l.districtId;

    if (!this.ctx) return;
    if (this.sfxEngine) this.sfxEngine.setListenerState(l);
    if (this.ambienceEngine) this.ambienceEngine.setDistrict(l.districtId);
  }

  /** Called every rendered frame. Advances continuous layers, ambience timers and music look-ahead. */
  update(dt: number): void {
    if (!this.isUnlocked || this.disposed) return;
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25);
    if (this.sfxEngine) this.sfxEngine.update(step);
    if (this.ambienceEngine) this.ambienceEngine.update(step, this.isPaused());
    if (this.musicEngine) this.musicEngine.update(step);
  }

  // -------------------------------------------------------------------------
  // Music transport
  // -------------------------------------------------------------------------

  getTracks(): AudioTrackInfo[] {
    return TRACKS.map((t) => ({ ...t.info }));
  }

  /**
   * Currently selected track (defaults to the first track before unlock and
   * keeps returning the selection even while music is paused).
   */
  getCurrentTrack(): AudioTrackInfo | null {
    if (this.musicEngine) return this.musicEngine.getCurrentTrack();
    return TRACKS.length > 0 ? { ...TRACKS[0].info } : null;
  }

  isMusicPlaying(): boolean {
    return this.externalMusic ?? (this.musicEngine !== null && this.musicEngine.isPlaying());
  }

  setExternalMusic(enabled: boolean): void {
    if (enabled === (this.externalMusic !== null)) return;
    if (enabled) {
      this.externalMusic = this.isMusicPlaying();
      this.musicEngine?.pause();
    } else {
      const resume = this.externalMusic;
      this.externalMusic = null;
      if (resume) this.playMusic();
    }
  }

  /** Starts/resumes music. Call after `await unlock()` so autoplay policy is respected. */
  playMusic(): void {
    if (this.externalMusic !== null) { this.externalMusic = true; return; }
    if (!this.ready() || !this.musicEngine) return;
    this.musicEngine.play();
  }

  pauseMusic(): void {
    if (this.externalMusic !== null) { this.externalMusic = false; return; }
    if (!this.musicEngine) return;
    this.musicEngine.pause();
  }

  toggleMusic(): void {
    if (this.externalMusic !== null) { this.externalMusic = !this.externalMusic; return; }
    if (!this.ready() || !this.musicEngine) return;
    this.musicEngine.toggle();
  }

  /** Selects a track by id; if music is playing it crossfades to the new track. */
  selectTrack(id: string): void {
    if (!this.ready() || !this.musicEngine) return;
    this.musicEngine.select(id);
  }

  nextTrack(): void {
    if (!this.ready() || !this.musicEngine) return;
    this.musicEngine.next();
  }

  previousTrack(): void {
    if (!this.ready() || !this.musicEngine) return;
    this.musicEngine.previous();
  }

  // -------------------------------------------------------------------------
  // Teardown
  // -------------------------------------------------------------------------

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unlocked = false;

    for (const unsub of this.unsubscribers) {
      try {
        unsub();
      } catch {
        /* ignore */
      }
    }
    this.unsubscribers.length = 0;

    if (this.settingsUnsub) {
      try {
        this.settingsUnsub();
      } catch {
        /* ignore */
      }
      this.settingsUnsub = null;
    }

    if (this.visibilityHandler && typeof document !== 'undefined') {
      try {
        document.removeEventListener('visibilitychange', this.visibilityHandler);
      } catch {
        /* ignore */
      }
      this.visibilityHandler = null;
    }

    this.teardownGraph();
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) this.closeContext(ctx);
  }
}
