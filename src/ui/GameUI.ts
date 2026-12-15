/**
 * GRIPTAPE — GameUI
 *
 * DOM/CSS overlay for GRIPTAPE: loading, title, pause, challenges, customize,
 * settings, controls, credits, in-game HUD, replay deck, tutorial panel,
 * challenge banners, toasts and the error panel.
 *
 * Owns `src/ui/**` and `src/styles.css`. Talks to the game only through the
 * frozen `UiBridge` contract (see src/contracts/index.ts).
 */
import type {
  AudioCue,
  GameSettings,
  HudState,
  SettingsStoreLike,
  UiBridge,
  UiMenuData,
} from '../contracts';
import { focusEl, setVar, withFocusPreserved } from './dom';
import { createFallbackMenuData, FALLBACK_SETTINGS, normalizeMenuData } from './menuData';
import { Hud } from './hud/Hud';
import { LoadingOverlay } from './components/LoadingOverlay';
import { ErrorOverlay } from './components/ErrorOverlay';
import { Toasts, type ToastTone } from './components/Toasts';
import { TitleScreen } from './screens/TitleScreen';
import { PauseScreen } from './screens/PauseScreen';
import { ChallengesScreen } from './screens/ChallengesScreen';
import { CustomizeScreen } from './screens/CustomizeScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { ControlsScreen } from './screens/ControlsScreen';
import { CreditsScreen } from './screens/CreditsScreen';
import type { BackTarget, MenuScreenName, ScreenName, ScreenView, UiActions } from './types';

export type { ScreenName } from './types';

const MENU_SCREENS: readonly MenuScreenName[] = [
  'title', 'pause', 'challenges', 'settings', 'controls', 'customize', 'credits',
];
const ALL_SCREENS: readonly ScreenName[] = ['none', ...MENU_SCREENS];
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export class GameUI {
  // --- DOM scaffolding ------------------------------------------------------
  private readonly uiEl: HTMLElement;
  private readonly hudLayer: HTMLElement;
  private readonly screenLayer: HTMLElement;
  private readonly hud: Hud;
  private readonly loading: LoadingOverlay;
  private readonly error: ErrorOverlay;
  private readonly toasts: Toasts;
  private readonly screens: Record<MenuScreenName, ScreenView>;
  private readonly settingsScreen: SettingsScreen;
  private readonly actions: UiActions;

  // --- State ----------------------------------------------------------------
  private screen: ScreenName = 'title';
  private backTo: BackTarget = null;
  private data: UiMenuData = createFallbackMenuData();
  private settings: Readonly<GameSettings> = FALLBACK_SETTINGS;
  private settingsStore: SettingsStoreLike | null = null;
  private unsubscribeSettings: (() => void) | null = null;
  private lastHud: HudState | null = null;
  private loadingVisible = true;
  private disposed = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly bridge: UiBridge,
  ) {
    // --- Shared actions passed to screens -----------------------------------
    this.actions = {
      openScreen: (screen, backTo) => this.openScreen(screen, backTo),
      goBack: () => this.goBack(),
      refreshMenuData: () => this.refreshMenuData(),
      getLastHud: () => this.lastHud,
      getSettings: () => this.settings,
      playCue: (cue) => this.playCue(cue),
    };

    // --- Toasts / error / loading -------------------------------------------
    this.toasts = new Toasts();
    this.error = new ErrorOverlay((visible) => {
      if (!visible && !this.loadingVisible && !this.disposed && this.screen !== 'none') {
        this.screens[this.screen].onShow?.();
      }
    });
    this.loading = new LoadingOverlay();

    // --- HUD ------------------------------------------------------------------
    this.hud = new Hud(
      this.bridge,
      (id) => {
        const card = this.data.challenges.find((c) => c.id === id);
        return card ? card.xp : null;
      },
      (visible) => {
        // While the challenge-complete banner is up, slide toasts underneath it.
        this.uiEl.classList.toggle('has-hud-banner', visible);
      },
    );
    this.hudLayer = document.createElement('div');
    this.hudLayer.className = 'gt-hud-layer';
    this.hudLayer.appendChild(this.hud.el);

    // --- Screens ----------------------------------------------------------------
    this.settingsScreen = new SettingsScreen(this.bridge, this.actions);
    this.screens = {
      title: new TitleScreen(this.bridge, this.actions),
      pause: new PauseScreen(this.bridge, this.actions),
      challenges: new ChallengesScreen(this.bridge, this.actions),
      customize: new CustomizeScreen(this.bridge, this.actions),
      settings: this.settingsScreen,
      controls: new ControlsScreen(this.bridge, this.actions),
      credits: new CreditsScreen(this.bridge, this.actions),
    };
    this.screenLayer = document.createElement('div');
    this.screenLayer.className = 'gt-screen-layer';
    for (const name of MENU_SCREENS) {
      const view = this.screens[name];
      view.el.hidden = name !== this.screen;
      this.screenLayer.appendChild(view.el);
    }

    // --- Root element -----------------------------------------------------------
    this.uiEl = document.createElement('div');
    this.uiEl.className = 'gt-ui';
    this.uiEl.dataset.screen = this.screen;
    this.uiEl.appendChild(this.hudLayer);
    this.uiEl.appendChild(this.screenLayer);
    this.uiEl.appendChild(this.loading.el);
    this.uiEl.appendChild(this.error.el);
    this.uiEl.appendChild(this.toasts.el);
    this.root.appendChild(this.uiEl);

    // Loading overlay starts visible and blocks interaction with the title behind it.
    this.setScreenLayerInert(true);

    // --- Settings binding ---------------------------------------------------------
    this.applySettings(FALLBACK_SETTINGS);
    try {
      const store = this.bridge.getSettings();
      this.settingsStore = store;
      this.applySettings(store.get());
      this.unsubscribeSettings = store.subscribe((s) => this.applySettings(s));
    } catch (err) {
      console.warn('[griptape-ui] settings store unavailable at boot', err);
    }

    // --- Global listeners (capture phase so menus win over gameplay input) -------
    this.uiEl.addEventListener('click', this.onDelegatedClick);
    window.addEventListener('keydown', this.onKeyDown, true);
  }

  // ===========================================================================
  // Public contract
  // ===========================================================================

  /**
   * Called every render frame while playing / replaying / paused. Only the HUD
   * is touched here; menu screens re-render on data / screen changes.
   */
  update(dt: number, hud: HudState): void {
    if (this.disposed) return;
    this.lastHud = hud;
    if (this.screen === 'none' || this.screen === 'pause') {
      this.hud.update(dt, hud);
    }
  }

  /**
   * Show a screen. Called by Game for flow transitions.
   * Sub-screens opened through the UI remember their parent (title / pause);
   * direct external calls inherit title/pause as parent when currently there,
   * otherwise they are top-level (Escape → bridge.resumeGame()).
   */
  showScreen(screen: ScreenName): void {
    if (this.disposed) return;
    if (!ALL_SCREENS.includes(screen)) {
      console.warn(`[griptape-ui] unknown screen "${String(screen)}"`);
      return;
    }
    if (screen === 'title' || screen === 'pause' || screen === 'none') {
      this.activate(screen, null);
      return;
    }
    const parent: BackTarget = this.screen === 'title' || this.screen === 'pause' ? this.screen : null;
    this.activate(screen, parent);
  }

  getScreen(): string {
    return this.screen;
  }

  /** True when a full menu screen (not 'none') is displayed. */
  isMenuOpen(): boolean {
    return this.screen !== 'none';
  }

  /** True when the HUD/gameplay screen (`none`) is active. */
  isGameplayScreen(): boolean {
    return this.screen === 'none';
  }

  /** Push fresh menu data (challenges, progression, music, districts...). */
  setMenuData(data: UiMenuData): void {
    if (this.disposed) return;
    this.data = normalizeMenuData(data);
    this.renderActive();
  }

  /** Update the loading overlay (0..1). Re-shows it if it was already hidden. */
  setLoading(progress: number, label: string): void {
    if (this.disposed) return;
    this.loadingVisible = true;
    this.loading.show();
    this.loading.set(progress, label);
    this.setScreenLayerInert(true);
    this.blurActive();
  }

  /** Fade out the loading overlay and reveal the title (or current screen). */
  hideLoading(): void {
    if (this.disposed) return;
    if (!this.loadingVisible) return;
    this.loadingVisible = false;
    this.setScreenLayerInert(false);
    if (this.screen !== 'none') {
      this.refreshMenuData();
      if (!this.error.isVisible) this.screens[this.screen].onShow?.();
    }
    this.loading.startHide(() => {
      /* overlay hidden itself; nothing else to do */
    });
  }

  /** Show a readable error panel over everything. */
  showError(message: string, detail?: string): void {
    if (this.disposed) return;
    this.error.show(message, detail);
  }

  /**
   * Slide a toast in (top-centre). Works on every screen.
   * `duration` follows the Game convention (seconds, e.g. 2.8); values >= 60
   * are treated as milliseconds (default 2600 ms).
   */
  toast(text: string, tone: ToastTone = 'info', duration = 2600): void {
    if (this.disposed) return;
    this.toasts.toast(text, tone, duration);
  }

  /** Optional diagnostics. */
  getDebugState(): { screen: string; focusedId: string | null } {
    const active = document.activeElement as HTMLElement | null;
    const focusedId = active
      ? active.getAttribute('data-testid') || active.id || active.tagName.toLowerCase()
      : null;
    return { screen: this.screen, focusedId };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown, true);
    this.uiEl.removeEventListener('click', this.onDelegatedClick);
    if (this.unsubscribeSettings) {
      try {
        this.unsubscribeSettings();
      } catch {
        /* ignore */
      }
      this.unsubscribeSettings = null;
    }
    this.hud.dispose();
    this.loading.destroy();
    this.error.destroy();
    this.toasts.destroy();
    this.uiEl.remove();
    try {
      this.root.style.removeProperty('--ui-scale');
    } catch {
      /* ignore */
    }
  }

  // ===========================================================================
  // Navigation
  // ===========================================================================

  private openScreen(screen: MenuScreenName, backTo: BackTarget): void {
    if (this.disposed) return;
    this.activate(screen, backTo);
  }

  private activate(screen: ScreenName, backTo: BackTarget): void {
    const previous = this.screen;
    if (screen === 'none' && previous === 'none') return; // already in gameplay: never reset transitions mid-run
    if (previous !== screen) {
      if (previous !== 'none') {
        const prevView = this.screens[previous];
        prevView.onHide?.();
        prevView.el.hidden = true;
      }
      this.screen = screen;
    }
    this.backTo = backTo;
    this.uiEl.dataset.screen = screen;

    const hudVisible = screen === 'none' || screen === 'pause';
    this.hud.setVisible(hudVisible);
    this.hud.setDimmed(screen === 'pause');

    if (screen === 'none') {
      this.blurActive();
      // Resuming from pause keeps the paused snapshot as baseline; entering gameplay from
      // any menu (title, sub-screens) starts clean so no stale popups can fire.
      this.hud.resetBaseline(previous === 'pause' ? this.lastHud : null);
      return;
    }

    const view = this.screens[screen];
    view.el.hidden = false;

    // Pull fresh menu data every time a menu screen is shown.
    this.refreshMenuData();

    if (this.loadingVisible) {
      this.setScreenLayerInert(true);
    } else {
      this.setScreenLayerInert(false);
      if (!this.error.isVisible) view.onShow?.();
    }
  }

  /** Escape / Backspace / on-screen BACK button. */
  private goBack(): void {
    if (this.disposed) return;
    const s = this.screen;
    if (s === 'none' || s === 'title') return;
    if (this.backTo === 'title') {
      this.playCue('ui_back');
      this.activate('title', null);
      return;
    }
    if (this.backTo === 'pause') {
      this.playCue('ui_back');
      this.activate('pause', null);
      return;
    }
    // Top-level pause / challenges / customize / settings / controls / credits:
    // hand control back to Game, which resumes the simulation and hides the UI.
    this.playCue('ui_back');
    try {
      this.bridge.resumeGame();
    } catch (err) {
      console.warn('[griptape-ui] resumeGame failed', err);
    }
  }

  private refreshMenuData(): void {
    try {
      const raw = this.bridge.getMenuData();
      this.data = normalizeMenuData(raw);
    } catch (err) {
      console.warn('[griptape-ui] getMenuData failed; keeping last data', err);
    }
    this.renderActive();
  }

  private renderActive(): void {
    if (this.screen === 'none') return;
    const view = this.screens[this.screen];
    withFocusPreserved(view.el, () => view.update(this.data));
  }

  // ===========================================================================
  // Keyboard handling (menus only; gameplay & replay keys belong to Game)
  // ===========================================================================

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (this.disposed) return;
    if (ev.defaultPrevented) return; // e.g. error panel handled Escape already
    if (this.error.isVisible) return;
    if (this.loadingVisible) return;
    if (this.screen === 'none') return; // gameplay + replay overlay: Game owns keys

    if (ev.key === 'Tab') {
      this.trapFocus(ev);
      return;
    }
    if (ev.key === 'Escape' || ev.key === 'Backspace') {
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (this.screen === 'title') {
        // Title: Escape is a no-op; swallow Backspace so the browser doesn't navigate away.
        if (ev.key === 'Backspace') ev.preventDefault();
        return;
      }
      if (ev.repeat) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.goBack();
    }
  };

  private trapFocus(ev: KeyboardEvent): void {
    if (this.screen === 'none') return;
    const root = this.screens[this.screen].el;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (el) => el.getClientRects().length > 0 && el.getAttribute('aria-hidden') !== 'true',
    );
    if (nodes.length === 0) {
      ev.preventDefault();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const idx = active ? nodes.indexOf(active) : -1;
    if (ev.shiftKey) {
      if (idx <= 0) {
        ev.preventDefault();
        focusEl(nodes[nodes.length - 1]);
      }
    } else if (idx === -1 || idx === nodes.length - 1) {
      ev.preventDefault();
      focusEl(nodes[0]);
    }
  }

  private blurActive(): void {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && this.uiEl.contains(active)) {
      try {
        active.blur();
      } catch {
        /* ignore */
      }
    }
  }

  private setScreenLayerInert(inert: boolean): void {
    if (inert) {
      this.screenLayer.setAttribute('inert', '');
      this.screenLayer.setAttribute('aria-hidden', 'true');
    } else {
      this.screenLayer.removeAttribute('inert');
      this.screenLayer.removeAttribute('aria-hidden');
    }
  }

  // ===========================================================================
  // Settings, audio cues
  // ===========================================================================

  private applySettings(settings: Readonly<GameSettings>): void {
    this.settings = { ...FALLBACK_SETTINGS, ...settings };
    const scale = Number.isFinite(this.settings.uiScale) ? Math.min(1.3, Math.max(0.8, this.settings.uiScale)) : 1;
    setVar(this.uiEl, '--ui-scale', String(scale));
    try {
      setVar(this.root, '--ui-scale', String(scale));
    } catch {
      /* ignore */
    }
    this.hud.setSettings(this.settings);
    this.settingsScreen.applySettings(this.settings);
  }

  private playCue(cue: AudioCue): void {
    try {
      this.bridge.getAudio().playCue(cue);
    } catch {
      /* audio may not be unlocked yet — UI cues are best-effort */
    }
  }

  private readonly onDelegatedClick = (ev: MouseEvent): void => {
    if (this.disposed) return;
    const target = ev.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const btn = target.closest('button');
    if (!btn || !this.uiEl.contains(btn)) return;
    if ((btn as HTMLButtonElement).disabled) return;
    const cue = (btn.getAttribute('data-cue') || 'ui_select') as AudioCue;
    this.playCue(cue);
  };
}
