import type { GameSettings, SettingsStoreLike } from '../contracts';

const STORAGE_KEY = 'griptape:settings:v1';

export const DEFAULT_SETTINGS: Readonly<GameSettings> = Object.freeze({
  mouseSensitivity: 1.0,
  invertY: false,
  fov: 95,
  motionIntensity: 0.8,
  cameraRoll: true,
  headBob: true,
  cameraShake: 1.0,
  viewmodelMovement: 1.0,
  motionBlur: 0.25,
  screenEffects: 1.0,
  slowMoIntensity: 1.0,
  showSpeedometer: true,
  showHints: true,
  showFps: false,
  quality: 'high',
  masterVolume: 0.8,
  musicVolume: 0.55,
  sfxVolume: 0.85,
  muted: false,
  units: 'metric',
  uiScale: 1.0,
});

function sanitize(raw: Partial<GameSettings> | null | undefined): GameSettings {
  const s: GameSettings = { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
  const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  s.mouseSensitivity = num(s.mouseSensitivity, DEFAULT_SETTINGS.mouseSensitivity, 0.2, 3);
  s.invertY = Boolean(s.invertY);
  s.fov = num(s.fov, DEFAULT_SETTINGS.fov, 72, 112);
  s.motionIntensity = num(s.motionIntensity, DEFAULT_SETTINGS.motionIntensity, 0, 1.5);
  s.cameraRoll = Boolean(s.cameraRoll);
  s.headBob = Boolean(s.headBob);
  s.cameraShake = num(s.cameraShake, DEFAULT_SETTINGS.cameraShake, 0, 1.5);
  s.viewmodelMovement = num(s.viewmodelMovement, DEFAULT_SETTINGS.viewmodelMovement, 0, 1.5);
  s.motionBlur = num(s.motionBlur, DEFAULT_SETTINGS.motionBlur, 0, 1);
  s.screenEffects = num(s.screenEffects, DEFAULT_SETTINGS.screenEffects, 0, 1);
  s.slowMoIntensity = num(s.slowMoIntensity, DEFAULT_SETTINGS.slowMoIntensity, 0, 1);
  s.showSpeedometer = Boolean(s.showSpeedometer);
  s.showHints = Boolean(s.showHints);
  s.showFps = Boolean(s.showFps);
  if (!['low', 'medium', 'high', 'ultra'].includes(s.quality)) s.quality = 'high';
  s.masterVolume = num(s.masterVolume, DEFAULT_SETTINGS.masterVolume, 0, 1);
  s.musicVolume = num(s.musicVolume, DEFAULT_SETTINGS.musicVolume, 0, 1);
  s.sfxVolume = num(s.sfxVolume, DEFAULT_SETTINGS.sfxVolume, 0, 1);
  s.muted = Boolean(s.muted);
  s.units = s.units === 'imperial' ? 'imperial' : 'metric';
  s.uiScale = num(s.uiScale, 1, 0.8, 1.3);
  return s;
}

export class SettingsStore implements SettingsStoreLike {
  private settings: GameSettings;
  private listeners = new Set<(s: Readonly<GameSettings>) => void>();
  private storage: Storage | null;

  constructor(storage?: Storage | null) {
    this.storage = storage === undefined ? safeLocalStorage() : storage;
    this.settings = sanitize(this.load());
  }

  private load(): Partial<GameSettings> | null {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Partial<GameSettings>) : null;
    } catch {
      return null;
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      /* storage unavailable — settings remain in memory */
    }
  }

  get(): Readonly<GameSettings> {
    return this.settings;
  }

  /** Choose a conservative initial preset without overwriting a saved preference. */
  useSoftwareDefaults(): void {
    if (!this.load()?.quality) this.settings = { ...this.settings, quality: 'low' };
  }

  set<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    if (this.settings[key] === value) return;
    this.settings = sanitize({ ...this.settings, [key]: value });
    this.save();
    for (const l of [...this.listeners]) l(this.settings);
  }

  subscribe(listener: (settings: Readonly<GameSettings>) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  reset(): void {
    this.settings = { ...DEFAULT_SETTINGS };
    this.save();
    for (const l of [...this.listeners]) l(this.settings);
  }
}

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const probe = '__griptape_probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return window.localStorage;
    }
  } catch {
    /* ignore */
  }
  return null;
}
