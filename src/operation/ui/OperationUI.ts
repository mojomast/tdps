/**
 * GRIPTAPE — OPERATION KICKFLIP UI
 *
 * Owns the expansion's whole DOM/CSS presentation layer:
 *   - the title-screen CTA ("OPERATION KICKFLIP — LAND TRICKS. SAVE AMERICA.")
 *   - the comic-book mode select cover (six modes)
 *   - the five-chapter / fifteen-mission campaign dossier + mission briefings
 *   - the garage hub (10 stations, upgrades, trophies, tapes & videos, map)
 *   - the in-operation HUD (mission plate, weapon card, vitals, boss bar,
 *     style energy, abilities, radio subtitles, combo bursts, tints, crosshair)
 *   - wave upgrade picks, mission results and comic wipe transitions
 *
 * Module import is side-effect-free outside the browser: nothing touches
 * `document` / `window` until `new OperationUI(...)` is constructed.
 */
import './operation.css';
import type {
  AbilityId,
  GarageStationId,
  GarageUpgradeDef,
  MissionDefinition,
  MissionResult,
  OperationHudState,
  OperationModeId,
  OperationProgressionView,
  WeaponHudState,
} from '../../contracts/operation';
import { CHAPTERS, MISSIONS, MISSION_BY_ID, getChapter, getMission } from '../campaign';
import { OPERATION_MODES, WAVE_UPGRADE_DEFINITIONS } from '../modes';
import { getBoss } from '../bosses';
import {
  ABILITY_IDS,
  GARAGE_STATION_META,
  GARAGE_TABS,
  OPERATION_MODE_IDS,
  abilityIconSvg,
  abilityMeta,
  bossHealthPercent,
  buildModeCards,
  clamp,
  clamp01,
  crosshairSvg,
  eagleEmblemSvg,
  elementColor,
  elementLabel,
  escapeHtml,
  filterMissionsByChapter,
  fireModeLabel,
  formatHeatPercent,
  formatMultiplier,
  formatNumber,
  formatRadio,
  formatScore,
  formatStyleEnergy,
  formatStyleEnergyMax,
  formatTime,
  garageStations,
  globalMissionOrder,
  healthPercent,
  isBossDefeated,
  isMissionCompleted,
  isStyleDrainWarning,
  liveStyleRank,
  missionCast,
  missionCardState,
  missionLocationLabel,
  missionNumberLabel,
  missionRating,
  modeIconSvg,
  modeMissionPlate,
  nextMissionId,
  normalizeUpgradeChoice,
  objectivePercent,
  objectiveProgressText,
  prettifyId,
  rarityColor,
  rarityLabel,
  ratingColor,
  ratingLabel,
  resultHeadline,
  resultRewardLines,
  sanitizeColor,
  starburstSvg,
  styleEnergyPercent,
  timerReadout,
  uiIconSvg,
  waveSummary,
  weaponAmmoDisplay,
  weaponFamilyLabel,
  weaponThumbnailSvg,
  type GarageTab,
  type ModeCardView,
} from './helpers';

// ---------------------------------------------------------------------------
// Public callback surface
// ---------------------------------------------------------------------------

export interface OperationUiCallbacks {
  onSelectMode(mode: OperationModeId): void;
  onStartMission(id: string): void;
  onOpenWorkbench(weaponId?: string): void;
  onCloseWorkbench?(): void;
  onFastTravelGarage?(): void;
  onPurchaseUpgrade(id: string): void;
  onSelectUpgradeChoice(id: string): void;
  onContinueResult?(): void;
  onRetryMission?(): void;
  onNextMission?(id: string): void;
  onResume?(): void;
  onReturnToTitle?(): void;
  onCloseOverlay?(): void;
  onOpenCampaign?(): void;
  onOpenModeSelect?(): void;
  onOpenOperationPause?(): void;
  onStartRoute?(mode: 'freedom-run' | 'last-board-standing' | 'trick-or-die' | 'sandbox'): void;
  /** Optional: fired when a HUD ability slot is clicked (keys 1-5 are handled by Game). */
  onActivateAbility?(id: AbilityId): void;
  /** Optional: lets overlays pull fresh progression on open without an explicit updateProgression(). */
  getProgressionView?(): OperationProgressionView | null;
  /** Optional: short text describing the equipped loadout (shown by the mirror / deck bench). */
  getLoadoutSummary?(): string | null;
}

export interface OperationUiOptions {
  root: HTMLElement;
  host: import('../../contracts/operation').OperationHostBridge;
  callbacks: OperationUiCallbacks;
  storage?: Storage | null;
}

export interface OperationUiAbilityState {
  id: AbilityId;
  name?: string;
  keyHint?: string;
  color?: string;
  energyCost?: number;
  active?: boolean;
  activeRemaining?: number;
  cooldownRemaining?: number;
  affordable?: boolean;
  ready?: boolean;
}

export interface OperationUiUpdateOptions {
  abilities?: OperationUiAbilityState[] | null;
  reloadProgress?: number;
  radio?: unknown;
}

export interface OperationUiDebugState {
  disposed: boolean;
  overlay: string | null;
  overlayOpen: boolean;
  blocking: boolean;
  hudVisible: boolean;
  hudShown: boolean;
  titleCtaInjected: boolean;
  progressionLoaded: boolean;
  garageTab: GarageTab;
  campaignChapterId: string | null;
  focusedTestId: string | null;
  lastHud: {
    active: boolean;
    mode: OperationModeId;
    weaponId: string | null;
    missionTitle: string | null;
  } | null;
}

// ---------------------------------------------------------------------------
// Internal constants
// ---------------------------------------------------------------------------

type OverlayName = 'mode' | 'campaign' | 'briefing' | 'garage' | 'result' | 'upgrades';

const OVERLAY_NAMES: readonly OverlayName[] = ['mode', 'campaign', 'briefing', 'garage', 'result', 'upgrades'];

const OVERLAY_TESTID: Record<OverlayName, string> = {
  mode: 'operation-mode-select',
  campaign: 'operation-campaign',
  briefing: 'operation-briefing',
  garage: 'operation-garage',
  result: 'operation-result',
  upgrades: 'upgrade-choices',
};

const OVERLAY_PUBLIC: Record<OverlayName, string> = {
  mode: 'mode-select',
  campaign: 'campaign',
  briefing: 'briefing',
  garage: 'garage',
  result: 'result',
  upgrades: 'upgrade-choices',
};

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const DISPATCH_TICKER =
  '★ CONGRESS DECLARES KICKFLIPS "A CLEAR AND PRESENT DANGER" ★ MAYOR SAYS FUN IS FOR TOURISTS ★ GRAVITY UNDER FEDERAL REVIEW ★ LOCAL TEEN LANDS TRICK, SAVES AMERICA ★ FUN POLICE UNION DEMANDS OVERTIME FOR CITATIONS ★ ';

const ORDERED_MISSIONS: readonly MissionDefinition[] = globalMissionOrder(CHAPTERS, MISSIONS);

const GARAGE_ITEMS: readonly { id: string; kind: 'TAPE' | 'VIDEO'; freq: string; title: string; desc: string; duration: string; cta: string; toast: string }[] = [
  {
    id: 'tape-golden',
    kind: 'TAPE',
    freq: '101.3 FM · THE GOLDEN HOUR TAPE',
    title: 'Golden Hour Push',
    desc: 'Marisol Bay’s premier sunset-frequency skate soundtrack. Warm guitars, warm asphalt, zero civic compliance.',
    duration: 'SIDE A · 24:10',
    cta: 'PLAY TAPE',
    toast: '101.3 FM: NOW PLAYING — “Golden Hour Push.” Windows down, knees bent, laws optional.',
  },
  {
    id: 'tape-kick',
    kind: 'TAPE',
    freq: '88.5 KICK-FM · ANTI-GRAVITY HITS',
    title: 'Filibuster Flip',
    desc: 'Municipal protest songs mixed with anti-gravity bangers. The request line is currently under federal investigation.',
    duration: 'SIDE B · 19:45',
    cta: 'CRANK IT',
    toast: '88.5 KICK-FM: NOW PLAYING — “Filibuster Flip.” Request line still under investigation.',
  },
  {
    id: 'video-psa',
    kind: 'VIDEO',
    freq: 'CHANNEL 7 · PUBLIC SERVICE BROADCAST',
    title: 'Ollie Responsibly',
    desc: 'A thirty-second PSA from the Committee for Recreational Compliance. It teaches you the exact opposite of what it intends.',
    duration: 'REEL 01 · 0:30',
    cta: 'ROLL TAPE',
    toast: 'CHANNEL 7: “Ollie Responsibly.” Warning: contains 30 seconds of accidental skate-tutorial footage.',
  },
  {
    id: 'video-hearing',
    kind: 'VIDEO',
    freq: 'C-SPAN-ISH · SPECIAL COMMITTEE',
    title: 'Congress vs. The Kickflip',
    desc: 'A three-act hearing on whether rotating a wooden plank constitutes domestic terrorism. Spoiler: the plank wins.',
    duration: 'REEL 02 · 12:00',
    cta: 'WATCH HEARING',
    toast: 'C-SPAN-ISH: “Congress vs. The Kickflip.” Act II ends with a motion to subpoena the board. The board declines.',
  },
  {
    id: 'video-mayor',
    kind: 'VIDEO',
    freq: 'MAYOR’S BRIEFING ROOM · PRESS POOL',
    title: 'Why Fun Threatens National Security',
    desc: 'His Honor explains, with charts, why your kickflip is the reason the bridge toll went up.',
    duration: 'REEL 03 · 4:20',
    cta: 'TUNE IN',
    toast: 'MAYOR’S BRIEFING: “Fun is a gateway drug to enthusiasm.” Charts were harmed in the making of this broadcast.',
  },
];

const REEL_KIND_LABEL: Record<string, string> = { TAPE: 'TAPE', VIDEO: 'VIDEO' };

// ---------------------------------------------------------------------------
// Small local DOM/type helpers (never run at module scope)
// ---------------------------------------------------------------------------

interface MemoRecord {
  [key: string]: string | undefined;
}

type MissionCardResult = ReturnType<typeof missionCardState>;
type ModeCard = ModeCardView;

function isElement(value: unknown): value is Element {
  return !!value && typeof value === 'object' && typeof (value as Element).closest === 'function';
}

function prettifyModeIcon(def: ModeCard): string {
  return modeIconSvg(def.id);
}

function stationIconName(icon: string | undefined | null): string {
  const known = new Set(['wrench', 'deck', 'map', 'cassette', 'tv', 'mirror', 'skate', 'joystick', 'trophy', 'wall', 'star', 'bolt', 'shield', 'skull', 'flask', 'clock', 'check']);
  if (icon && known.has(icon)) return icon;
  if (icon === 'eagle') return 'eagle';
  return 'star';
}

function upgradeIconFor(rarity: string, rawIcon?: string): string {
  if (rawIcon) {
    const alias: Record<string, string> = {
      wrench: 'wrench', shield: 'shield', bolt: 'bolt', star: 'star', trophy: 'trophy', eagle: 'eagle',
      flame: 'bolt', heart: 'star', speed: 'bolt', gun: 'skull', crosshair: 'star', coin: 'star', clock: 'clock', deck: 'deck', skull: 'skull',
    };
    if (alias[rawIcon]) return uiIconSvg(alias[rawIcon]);
  }
  switch (rarity) {
    case 'uncommon':
      return uiIconSvg('shield');
    case 'rare':
      return uiIconSvg('bolt');
    case 'epic':
      return eagleEmblemSvg();
    case 'legendary':
      return uiIconSvg('trophy');
    case 'unconstitutionally-powerful':
      return eagleEmblemSvg();
    default:
      return uiIconSvg('star');
  }
}

// ===========================================================================
// OperationUI
// ===========================================================================

export class OperationUI {
  // --- environment / injected services --------------------------------------
  private readonly doc: Document;
  private readonly win: Window;
  private readonly host: OperationUiOptions['host'];
  private readonly callbacks: OperationUiCallbacks;

  // --- DOM roots --------------------------------------------------------------
  private readonly el: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly overlaysEl: HTMLElement;
  private readonly transitionsEl: HTMLElement;
  private readonly overlayEls: Record<OverlayName, HTMLElement>;
  private readonly refs: Record<string, HTMLElement> = {};

  // --- state ------------------------------------------------------------------
  private disposed = false;
  private activeOverlay: OverlayName | null = null;
  private savedFocus: HTMLElement | null = null;
  private keydownAttached = false;
  private progression: OperationProgressionView | null = null;
  private campaignChapterId: string | null = null;
  private briefingFromCampaign = false;
  private briefingAccept: (() => void) | null = null;
  private garageTab: GarageTab = 'hub';
  private garageReelId: string | null = null;
  private stationStatus: Partial<Record<GarageStationId, string>> = {};
  private resultHandlers: {
    onContinue?: () => void;
    onRetry?: () => void;
    onNextMission?: (missionId: string) => void;
  } | null = null;
  private resultMissionId: string | null = null;
  private resultNextId: string | null = null;
  private resultNextHandler: ((missionId: string) => void) | null = null;
  private upgradePicker: ((id: string) => void) | null = null;

  // --- HUD state --------------------------------------------------------------
  private lastHud: OperationHudState | null = null;
  private lastHudOpts: OperationUiUpdateOptions | null = null;
  private hudVisible = false;
  private hudShown = false;
  private lastWeaponId: string | null = null;
  private lastComboSignature = '';
  private lastComboHidden = true;
  private lastObjectivesSignature = '';

  // --- title CTA --------------------------------------------------------------
  private titleCta: HTMLButtonElement | null = null;
  private titleScreen: HTMLElement | null = null;
  private titleObserver: MutationObserver | null = null;
  private titleResizeObserver: ResizeObserver | null = null;

  // --- timers / animation -----------------------------------------------------
  private readonly timers = new Set<number>();
  private weaponAnimTimer: number | null = null;
  private scoreRaf: number | null = null;
  private transitionEl: HTMLElement | null = null;
  private transitionTimer: number | null = null;

  // --- memo caches ------------------------------------------------------------
  private readonly memoMap = new WeakMap<Element, MemoRecord>();

  constructor(options: OperationUiOptions) {
    const root = options?.root;
    if (!root || typeof root.appendChild !== 'function') {
      throw new Error('OperationUI requires a root HTMLElement');
    }
    const doc = root.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    if (!doc) throw new Error('OperationUI requires a DOM Document');
    this.doc = doc;
    this.win = (doc.defaultView ?? (typeof window !== 'undefined' ? window : null)) as Window;
    this.host = options.host;
    this.callbacks = options.callbacks;

    // 1) Host root
    this.el = doc.createElement('div');
    this.el.className = 'ok-root';
    this.el.setAttribute('data-testid', 'operation-kickflip-ui');
    this.el.innerHTML = `<div class="ok-overlays"></div><div class="ok-transitions" aria-hidden="true"></div>`;
    this.overlaysEl = this.el.querySelector<HTMLElement>('.ok-overlays') as HTMLElement;
    this.transitionsEl = this.el.querySelector<HTMLElement>('.ok-transitions') as HTMLElement;

    // 2) HUD (pre-built skeleton, hidden until setHudVisible(true) + active state)
    this.hudEl = doc.createElement('div');
    this.hudEl.className = 'ok-hud';
    this.hudEl.setAttribute('data-testid', 'operation-hud');
    this.hudEl.setAttribute('role', 'region');
    this.hudEl.setAttribute('aria-label', 'Operation Kickflip HUD');
    this.hudEl.hidden = true;
    this.hudEl.innerHTML = this.buildHudHtml();
    this.el.insertBefore(this.hudEl, this.el.firstChild);
    this.hudEl.querySelectorAll<HTMLElement>('[data-ref]').forEach((node) => {
      const key = node.getAttribute('data-ref');
      if (key) this.refs[key] = node;
    });
    this.bindHudEvents();

    // 3) Overlay shells (content is rendered on demand)
    this.overlayEls = {} as Record<OverlayName, HTMLElement>;
    for (const name of OVERLAY_NAMES) {
      const el = doc.createElement('section');
      el.className = `ok-overlay ok-overlay--${name}`;
      el.setAttribute('data-testid', OVERLAY_TESTID[name]);
      el.setAttribute('data-overlay', name);
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.hidden = true;
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
      el.addEventListener('click', (ev) => this.handleOverlayClick(ev, name));
      this.overlaysEl.appendChild(el);
      this.overlayEls[name] = el;
    }

    // 4) Attach to host
    root.appendChild(this.el);

    // 5) Title-screen CTA injection
    this.setupTitleCta();

    // Refresh progression lazily if the host already has it.
    this.refreshProgressionFromCallback();
  }

  // =========================================================================
  // Public API — title CTA / overlays
  // =========================================================================

  /** Open the comic-book mode select cover. */
  openModeSelect(): void {
    if (this.disposed) return;
    this.renderModeSelect();
    this.openOverlay('mode');
    this.playCue('ui_open');
  }

  /** Close every overlay without firing navigation callbacks. */
  hideOverlays(): void {
    if (this.disposed) return;
    this.closeOverlay({ restoreFocus: true, notify: false });
  }

  isOverlayOpen(): boolean {
    return this.activeOverlay !== null;
  }

  /** True while an overlay (or a forced blocking state, e.g. pending upgrades) is up. */
  isBlocking(forced?: boolean): boolean {
    return forced === true || this.activeOverlay !== null;
  }

  getActiveOverlay(): string | null {
    return this.activeOverlay ? OVERLAY_PUBLIC[this.activeOverlay] : null;
  }

  /** Open the campaign / mission select dossier. Same overlay as openCampaign(). */
  openMissionSelect(chapterId?: string): void {
    this.openCampaign(chapterId);
  }

  /** Open the campaign dossier, optionally focused on one chapter. */
  openCampaign(chapterId?: string): void {
    if (this.disposed) return;
    this.showCampaign(chapterId, 'ui_open');
  }

  /** Show the comic dossier briefing for a mission. */
  showBriefing(missionId: string, onAccept?: () => void): void {
    if (this.disposed) return;
    this.briefingFromCampaign = this.activeOverlay === 'campaign';
    this.briefingAccept = typeof onAccept === 'function' ? onAccept : null;
    this.renderBriefing(missionId);
    this.openOverlay('briefing');
    this.playCue('ui_open');
  }

  /** Show the after-action report overlay. */
  showMissionResult(
    result: MissionResult,
    handlers?: { onContinue?: () => void; onRetry?: () => void; onNextMission?: (missionId: string) => void },
  ): void {
    if (this.disposed || !result) return;
    this.resultHandlers = handlers ? { ...handlers } : null;
    // NEXT MISSION only appears when an effective handler exists. When the caller
    // passes an explicit handlers object we treat its own onNextMission as
    // authoritative (an explicit `undefined`/absent key disables NEXT instead of
    // falling through to the generic callback).
    const hasOwnNext = !!handlers && Object.prototype.hasOwnProperty.call(handlers, 'onNextMission');
    const explicitNext = hasOwnNext ? handlers?.onNextMission : undefined;
    const fallbackNext = handlers ? undefined : this.callbacks.onNextMission;
    const nextFn = explicitNext ?? fallbackNext;
    this.resultNextHandler = typeof nextFn === 'function' ? nextFn : null;
    this.renderResult(result);
    this.openOverlay('result');
    this.playCue(result.success ? 'challenge_complete' : 'combo_lost');
  }

  /** Show the 3-card "pick one upgrade" modal (non-dismissible). */
  showUpgradeChoices(choices: string[], onPick: (id: string) => void): void {
    if (this.disposed) return;
    this.upgradePicker = typeof onPick === 'function' ? onPick : null;
    this.renderUpgradeChoices(Array.isArray(choices) ? choices : []);
    this.openOverlay('upgrades');
    this.playCue('ui_open');
  }

  /** Open the garage hub overlay on a chosen tab. */
  openGarageMenu(
    view?: OperationProgressionView | null,
    opts?: { mode?: 'hub' | 'upgrades' | 'trophies' | 'music' | 'map' },
  ): void {
    if (this.disposed) return;
    if (view !== undefined) {
      // An explicit view (including null = "no data / offline") is authoritative;
      // undefined asks the optional callback for the freshest snapshot.
      this.progression = view;
    } else {
      this.refreshProgressionFromCallback();
    }
    const requested = opts?.mode;
    const valid = GARAGE_TABS.some((t) => t.id === requested);
    this.garageTab = valid ? (requested as GarageTab) : 'hub';
    this.renderGarage();
    this.openOverlay('garage');
    this.playCue('ui_open');
  }

  /** Update cached progression and refresh open overlays. */
  setProgressionView(view: OperationProgressionView | null): void {
    this.progression = view ?? null;
    this.rerenderOpenDataOverlay();
  }

  /** Alias used by the orchestrator (OperationKickflip calls ui.updateProgression(view)). */
  updateProgression(view: OperationProgressionView | null): void {
    this.setProgressionView(view);
  }

  // =========================================================================
  // Public API — HUD / toast / transitions
  // =========================================================================

  setHudVisible(visible: boolean): void {
    this.hudVisible = !!visible;
    this.syncHudVisibility();
    // Paint immediately from the last snapshot instead of flashing stale DOM for a frame.
    if (this.hudShown && this.lastHud) this.updateHud(this.lastHud, this.lastHudOpts);
  }

  /**
   * Per-frame HUD refresh. `opts` is optional and carries live ability state
   * from the style system plus a fallback reload progress / radio payload.
   */
  update(dt: number, hud: OperationHudState, opts?: OperationUiUpdateOptions): void {
    if (this.disposed || !hud) return;
    void dt;
    this.lastHud = hud;
    if (opts) this.lastHudOpts = opts;
    this.syncHudVisibility();
    if (!this.hudShown) return;
    this.updateHud(hud, this.lastHudOpts);
  }

  /** Best-effort toast through the host bridge. */
  toast(text: string, tone: 'info' | 'success' | 'warning' = 'info', duration?: number): void {
    const clean = String(text ?? '').trim();
    if (!clean) return;
    try {
      if (duration === undefined) this.host.toast(clean, tone);
      else this.host.toast(clean, tone, duration);
    } catch {
      /* host toasts are best-effort */
    }
  }

  /** Full-screen comic panel wipe with a headline + optional subtitle. */
  showComicTransition(text: string, subtitle?: string, durationMs = 1600): void {
    if (this.disposed) return;
    const raw = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 1600;
    const ms = clamp(raw, 300, 8000);
    this.clearTransition();
    const wipe = this.doc.createElement('div');
    wipe.className = 'ok-comic-wipe';
    wipe.setAttribute('data-testid', 'comic-transition');
    wipe.setAttribute('role', 'status');
    wipe.setAttribute('aria-live', 'polite');
    wipe.setAttribute('aria-label', `${text}${subtitle ? '. ' + subtitle : ''}`);
    wipe.style.setProperty('--ok-wipe-ms', `${Math.round(ms)}ms`);
    const headline = escapeHtml(String(text ?? '').toUpperCase());
    const sub = subtitle ? `<p class="ok-comic-wipe__sub">${escapeHtml(subtitle)}</p>` : '';
    wipe.innerHTML =
      `<div class="ok-comic-wipe__panel ok-comic-wipe__panel--a" aria-hidden="true"></div>` +
      `<div class="ok-comic-wipe__panel ok-comic-wipe__panel--b" aria-hidden="true"></div>` +
      `<div class="ok-comic-wipe__panel ok-comic-wipe__panel--c" aria-hidden="true"></div>` +
      `<div class="ok-comic-wipe__content">` +
      `<span class="ok-comic-wipe__eyebrow">GRIPTAPE // OPERATION KICKFLIP</span>` +
      `<span class="ok-comic-wipe__text">${headline}</span>` +
      sub +
      `</div>`;
    this.transitionsEl.appendChild(wipe);
    this.transitionEl = wipe;
    this.transitionTimer = this.setTimer(() => {
      wipe.remove();
      if (this.transitionEl === wipe) {
        this.transitionEl = null;
        this.transitionTimer = null;
      }
    }, ms + 60);
    this.playCue('push', 0.7);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closeOverlay({ restoreFocus: false, notify: false });
    for (const id of this.timers) {
      try {
        this.win.clearTimeout(id);
      } catch {
        /* ignore */
      }
    }
    this.timers.clear();
    this.weaponAnimTimer = null;
    this.transitionTimer = null;
    this.cancelScoreAnimation();
    if (this.transitionEl) {
      this.transitionEl.remove();
      this.transitionEl = null;
    }
    if (this.keydownAttached) {
      this.win.removeEventListener('keydown', this.onOverlayKeyDown, true);
      this.keydownAttached = false;
    }
    try {
      this.titleObserver?.disconnect();
    } catch {
      /* ignore */
    }
    this.titleObserver = null;
    try {
      this.titleResizeObserver?.disconnect();
    } catch {
      /* ignore */
    }
    this.titleResizeObserver = null;
    try {
      this.doc.removeEventListener('DOMContentLoaded', this.onDomReady);
    } catch {
      /* ignore */
    }
    if (this.titleCta) {
      this.titleCta.remove();
      this.titleCta = null;
    }
    this.titleScreen = null;
    this.el.remove();
  }

  getDebugState(): OperationUiDebugState {
    const active = this.doc.activeElement as HTMLElement | null;
    const focusedTestId = active ? active.getAttribute('data-testid') ?? active.id ?? active.tagName.toLowerCase() : null;
    const hud = this.lastHud;
    return {
      disposed: this.disposed,
      overlay: this.getActiveOverlay(),
      overlayOpen: this.isOverlayOpen(),
      blocking: this.isBlocking(),
      hudVisible: this.hudVisible,
      hudShown: this.hudShown,
      titleCtaInjected: !!this.titleCta && this.titleCta.isConnected,
      progressionLoaded: !!this.progression,
      garageTab: this.garageTab,
      campaignChapterId: this.campaignChapterId,
      focusedTestId,
      lastHud: hud
        ? {
            active: !!hud.active,
            mode: hud.mode,
            weaponId: hud.weapon?.weaponId ?? null,
            missionTitle: hud.mission?.missionTitle ?? null,
          }
        : null,
    };
  }

  // =========================================================================
  // Title CTA injection
  // =========================================================================

  private readonly onDomReady = (): void => {
    this.tryInjectTitleCta();
  };

  private setupTitleCta(): void {
    this.tryInjectTitleCta();
    try {
      if (this.doc.readyState === 'loading') {
        this.doc.addEventListener('DOMContentLoaded', this.onDomReady, { once: true });
      }
    } catch {
      /* ignore */
    }
    const observeTarget = this.doc.body ?? this.doc.documentElement;
    if (observeTarget && typeof MutationObserver !== 'undefined') {
      try {
        this.titleObserver = new MutationObserver(() => {
          if (this.disposed) return;
          if (!this.titleCta || !this.titleCta.isConnected) this.tryInjectTitleCta();
        });
        this.titleObserver.observe(observeTarget, { childList: true, subtree: true });
      } catch {
        /* ignore */
      }
    }
    if (typeof ResizeObserver !== 'undefined') {
      try {
        this.titleResizeObserver = new ResizeObserver(() => {
          if (this.titleScreen && this.titleScreen.isConnected) this.updateTitleCtaLayout(this.titleScreen);
        });
      } catch {
        this.titleResizeObserver = null;
      }
    }
  }

  private buildTitleCta(): HTMLButtonElement {
    const btn = this.doc.createElement('button');
    btn.type = 'button';
    btn.className = 'ok-title-cta';
    btn.setAttribute('data-testid', 'btn-operation-kickflip');
    btn.setAttribute('data-ok-title-cta', '');
    btn.setAttribute('aria-label', 'OPERATION KICKFLIP — LAND TRICKS. SAVE AMERICA.');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.innerHTML =
      `<span class="ok-title-cta__burst" aria-hidden="true">${starburstSvg({ spikes: 16, className: 'ok-title-cta__burst-svg' })}<b>NEW!</b></span>` +
      `<span class="ok-title-cta__copy">` +
      `<span class="ok-title-cta__kicker"><i></i>GRIPTAPE PRESENTS · ISSUE #02<i></i></span>` +
      `<span class="ok-title-cta__title">` +
      `<span class="ok-title-cta__op">OPERATION KICKFLIP</span> ` +
      `<span class="ok-title-cta__dash">—</span> ` +
      `<span class="ok-title-cta__tag">LAND TRICKS. SAVE AMERICA.</span>` +
      `</span>` +
      `</span>` +
      `<span class="ok-title-cta__go" aria-hidden="true">${uiIconSvg('arrow')}</span>`;
    btn.addEventListener('click', () => {
      if (this.disposed) return;
      this.playCue('ui_open');
      this.openModeSelect();
    });
    return btn;
  }

  private tryInjectTitleCta(): void {
    if (this.disposed) return;
    let screen: HTMLElement | null = null;
    try {
      screen = this.doc.querySelector<HTMLElement>('[data-testid="screen-title"]');
    } catch {
      screen = null;
    }
    if (!screen) return;

    let cta = screen.querySelector<HTMLButtonElement>('[data-ok-title-cta]');
    if (!cta) {
      cta = this.buildTitleCta();
      const menu = screen.querySelector<HTMLElement>('.title-menu');
      const ctaRow = menu?.querySelector<HTMLElement>('.title-cta');
      if (menu && ctaRow && ctaRow.parentElement === menu) {
        // Sit right under the primary Free Skate CTA and above the secondary grid.
        menu.insertBefore(cta, ctaRow.nextSibling);
      } else if (menu) {
        menu.insertBefore(cta, menu.firstChild);
      } else {
        cta.classList.add('is-floating');
        (screen.querySelector<HTMLElement>('.title-hero') ?? screen).appendChild(cta);
      }
    }
    if (this.titleScreen !== screen) {
      try {
        this.titleResizeObserver?.disconnect();
        this.titleResizeObserver?.observe(screen);
      } catch {
        /* ignore */
      }
      this.titleScreen = screen;
    }
    this.titleCta = cta;
    this.updateTitleCtaLayout(screen);
  }

  private updateTitleCtaLayout(screen: HTMLElement): void {
    if (!this.titleCta) return;
    let width = 1280;
    let height = 720;
    try {
      const rect = screen.getBoundingClientRect();
      width = rect.width || this.win.innerWidth || 1280;
      height = rect.height || this.win.innerHeight || 720;
    } catch {
      /* ignore */
    }
    const compact = width < 1080 || height < 690;
    if (this.titleCta.classList.contains('is-compact') !== compact) {
      this.titleCta.classList.toggle('is-compact', compact);
    }
  }

  // =========================================================================
  // Progression helpers
  // =========================================================================

  private refreshProgressionFromCallback(): void {
    if (!this.callbacks?.getProgressionView) return;
    try {
      const view = this.callbacks.getProgressionView();
      if (view) this.progression = view;
    } catch {
      /* keep cached view */
    }
  }

  private rerenderOpenDataOverlay(): void {
    if (this.activeOverlay === 'campaign') {
      const focusKey = this.focusedTestIdWithin(this.overlayEls.campaign);
      this.renderCampaign(focusKey);
    } else if (this.activeOverlay === 'garage') {
      const focusKey = this.focusedTestIdWithin(this.overlayEls.garage);
      this.renderGarage(focusKey);
    }
  }

  // =========================================================================
  // Overlay infrastructure
  // =========================================================================

  private openOverlay(name: OverlayName): void {
    if (this.disposed) return;
    if (!this.activeOverlay) {
      const ae = this.doc.activeElement as HTMLElement | null;
      this.savedFocus = ae && ae !== this.doc.body ? ae : null;
    }
    if (this.activeOverlay && this.activeOverlay !== name) {
      const prev = this.activeOverlay;
      if (prev === 'result') {
        this.cancelScoreAnimation();
        this.resultHandlers = null;
        this.resultNextHandler = null;
        this.resultNextId = null;
        this.resultMissionId = null;
      } else if (prev === 'upgrades') {
        this.upgradePicker = null;
      } else if (prev === 'briefing') {
        this.briefingAccept = null;
      }
      this.hideOverlayEl(prev);
    }
    this.activeOverlay = name;
    const el = this.overlayEls[name];
    el.hidden = false;
    el.removeAttribute('inert');
    el.removeAttribute('aria-hidden');
    if (!this.keydownAttached) {
      this.win.addEventListener('keydown', this.onOverlayKeyDown, true);
      this.keydownAttached = true;
    }
    this.focusFirst(el);
  }

  private hideOverlayEl(name: OverlayName): void {
    const el = this.overlayEls[name];
    if (!el) return;
    el.hidden = true;
    el.setAttribute('inert', '');
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '';
    el.removeAttribute('aria-labelledby');
  }

  private closeOverlay(opts: { restoreFocus?: boolean; notify?: boolean } = {}): void {
    const name = this.activeOverlay;
    if (!name) return;
    this.activeOverlay = null;
    this.hideOverlayEl(name);
    if (this.keydownAttached) {
      this.win.removeEventListener('keydown', this.onOverlayKeyDown, true);
      this.keydownAttached = false;
    }
    this.cancelScoreAnimation();
    if (name === 'result') {
      this.resultHandlers = null;
      this.resultMissionId = null;
      this.resultNextId = null;
      this.resultNextHandler = null;
    }
    if (name === 'upgrades') this.upgradePicker = null;
    if (name === 'briefing') this.briefingAccept = null;
    if (opts.restoreFocus !== false) this.restoreFocus();
    if (opts.notify) this.safeCall(this.callbacks.onCloseOverlay);
  }

  private restoreFocus(): void {
    const saved = this.savedFocus;
    this.savedFocus = null;
    if (saved && saved.isConnected) {
      try {
        saved.focus({ preventScroll: true });
        return;
      } catch {
        /* fall through */
      }
    }
    if (this.titleCta && this.titleCta.isConnected) {
      try {
        this.titleCta.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }

  private focusables(root: HTMLElement): HTMLElement[] {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    return nodes.filter((node) => {
      if (node.hasAttribute('disabled')) return false;
      try {
        return node.getClientRects().length > 0;
      } catch {
        return true;
      }
    });
  }

  private focusNode(node: HTMLElement | null | undefined): boolean {
    if (!node) return false;
    if ((node as HTMLButtonElement).disabled) return false;
    try {
      node.focus({ preventScroll: true });
      return true;
    } catch {
      try {
        node.focus();
        return true;
      } catch {
        return false;
      }
    }
  }

  private focusFirst(root: HTMLElement, preferredSelector = '[data-ok-autofocus]'): void {
    let preferred: HTMLElement | null = null;
    try {
      preferred = root.querySelector<HTMLElement>(preferredSelector);
    } catch {
      preferred = null;
    }
    if (preferred && this.focusNode(preferred)) return;
    const nodes = this.focusables(root);
    if (nodes[0] && this.focusNode(nodes[0])) return;
    const sheet = root.querySelector<HTMLElement>('.ok-sheet');
    if (sheet) {
      if (!sheet.hasAttribute('tabindex')) sheet.setAttribute('tabindex', '-1');
      this.focusNode(sheet);
    }
  }

  private focusByTestId(root: HTMLElement, testId: string | null | undefined): boolean {
    if (!testId) return false;
    const nodes = root.querySelectorAll<HTMLElement>('[data-testid]');
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.getAttribute('data-testid') === testId) {
        return this.focusNode(node);
      }
    }
    return false;
  }

  private focusedTestIdWithin(root: HTMLElement): string | null {
    const active = this.doc.activeElement as HTMLElement | null;
    if (!active || !root.contains(active)) return null;
    return active.getAttribute('data-testid') ?? active.id ?? null;
  }

  private trapFocus(ev: KeyboardEvent): void {
    const name = this.activeOverlay;
    if (!name) return;
    const root = this.overlayEls[name];
    const nodes = this.focusables(root);
    if (nodes.length === 0) {
      ev.preventDefault();
      return;
    }
    const active = this.doc.activeElement as HTMLElement | null;
    const idx = active ? nodes.indexOf(active) : -1;
    if (ev.shiftKey) {
      if (idx <= 0) {
        ev.preventDefault();
        this.focusNode(nodes[nodes.length - 1]);
      }
    } else if (idx === -1 || idx === nodes.length - 1) {
      ev.preventDefault();
      this.focusNode(nodes[0]);
    }
  }

  /** Capture-phase Escape/Backspace/Tab handling; attached only while an overlay is open. */
  private readonly onOverlayKeyDown = (ev: KeyboardEvent): void => {
    if (this.disposed || !this.activeOverlay) return;
    if (ev.key === 'Tab') {
      this.trapFocus(ev);
      return;
    }
    if (ev.key === 'Escape' || ev.key === 'Backspace') {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName ? target.tagName.toLowerCase() : '';
      const typing =
        tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable === true;
      if (typing && ev.key === 'Backspace') return; // never hijack typing
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat) return;
      this.backFromOverlay();
      return;
    }
    const target = ev.target as HTMLElement | null;
    const tag = target?.tagName ? target.tagName.toLowerCase() : '';
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable === true;
    if (typing) return;
    // Swallow gameplay hotkeys while a modal overlay owns the screen.
    ev.stopPropagation();
  };

  private backFromOverlay(): void {
    const name = this.activeOverlay;
    if (!name) return;
    switch (name) {
      case 'mode':
        this.playCue('ui_back');
        this.closeOverlay({ notify: true });
        break;
      case 'campaign':
        this.playCue('ui_back');
        this.closeOverlay({ notify: true });
        break;
      case 'briefing':
        this.backFromBriefing();
        break;
      case 'garage':
        this.closeGarage();
        break;
      case 'result':
        this.continueFromResult();
        break;
      case 'upgrades':
        this.nudgeUpgradeModal();
        break;
    }
  }

  private handleOverlayClick(ev: MouseEvent, name: OverlayName): void {
    if (this.activeOverlay !== name) return;
    const target = ev.target;
    if (!isElement(target)) return;
    const closeBtn = target.closest('[data-ok-close]');
    if (closeBtn) {
      ev.preventDefault();
      this.backFromOverlay();
      return;
    }
    if (target.hasAttribute('data-ok-scrim')) {
      if (name === 'upgrades') {
        this.nudgeUpgradeModal();
      } else if (name === 'result') {
        // Result is modal until the player chooses an outcome.
      } else {
        this.backFromOverlay();
      }
    }
  }

  private nudgeUpgradeModal(): void {
    const sheet = this.overlayEls.upgrades.querySelector<HTMLElement>('.ok-sheet');
    if (sheet) {
      // Remove/reflow/re-add to retrigger the shake; the class stays on so the
      // base sheet-in animation does not replay afterward.
      sheet.classList.remove('is-nudged');
      void sheet.offsetWidth;
      sheet.classList.add('is-nudged');
    }
    this.playCue('ui_back');
  }

  private closeGarage(): void {
    this.playCue('ui_back');
    this.closeOverlay({ restoreFocus: false, notify: false });
    if (this.callbacks.onResume) this.safeCall(this.callbacks.onResume);
    else if (this.callbacks.onCloseOverlay) this.safeCall(this.callbacks.onCloseOverlay);
  }

  private continueFromResult(): void {
    const handler = this.resultHandlers?.onContinue ?? this.callbacks.onContinueResult;
    this.playCue('ui_back');
    if (handler) {
      this.closeOverlay({ restoreFocus: false });
      this.safeCall(handler);
    } else {
      this.closeOverlay({ notify: true });
    }
  }

  private backFromBriefing(): void {
    const fromCampaign = this.briefingFromCampaign;
    this.playCue('ui_back');
    if (fromCampaign) {
      this.showCampaign(this.campaignChapterId ?? undefined, 'ui_back');
    } else {
      this.closeOverlay({ notify: true });
    }
  }

  // =========================================================================
  // Mode select
  // =========================================================================

  private modeCardHtml(card: ModeCard): string {
    const m = card.meta;
    const isSandbox = card.id === 'sandbox';
    const bullets = (card.bullets ?? [])
      .slice(0, 3)
      .map((b) => `<li>${escapeHtml(b)}</li>`)
      .join('');
    const extraButton = isSandbox
      ? `<button type="button" class="ok-btn ok-btn--ghost" data-testid="sandbox-settings-toggle" data-action="sandbox-toggle" aria-expanded="false" aria-controls="ok-sandbox-panel">SANDBOX SETTINGS</button>`
      : '';
    const sandboxPanel = isSandbox
      ? `<div class="ok-sandbox-panel" id="ok-sandbox-panel" data-testid="sandbox-settings" hidden>` +
        `<span class="ok-sandbox-panel__title">SANDBOX DEFAULTS · TUNE LIVE IN-GAME</span>` +
        `<div class="ok-sandbox-panel__grid">` +
        `<div class="ok-sandbox-panel__row"><span>DIFFICULTY</span><b>EASY → ABSURD</b></div>` +
        `<div class="ok-sandbox-panel__row"><span>GRAVITY</span><b>×1.0</b></div>` +
        `<div class="ok-sandbox-panel__row"><span>TIME SCALE</span><b>×1.0</b></div>` +
        `<div class="ok-sandbox-panel__row"><span>ENEMY DENSITY</span><b>×1.0</b></div>` +
        `<div class="ok-sandbox-panel__row"><span>RESOURCES</span><b>STANDARD</b></div>` +
        `<div class="ok-sandbox-panel__row"><span>INVINCIBLE</span><b>OFF</b></div>` +
        `</div>` +
        `<p class="ok-sandbox-panel__note">Starts on your Sandbox Mastery defaults. Gravity, time scale, density and cheats can be tuned live once deployed.</p>` +
        `</div>`
      : '';
    return (
      `<article class="ok-modecard ok-modecard--${m.accent} ok-modecard--${card.id}" data-mode-card="${card.id}">` +
      `<div class="ok-modecard__top">` +
      `<span class="ok-modecard__num">${m.number}</span>` +
      `<span class="ok-modecard__stamp">${escapeHtml(m.stamp)}</span>` +
      `</div>` +
      `<div class="ok-modecard__icon" aria-hidden="true">${prettifyModeIcon(card)}</div>` +
      `<div class="ok-modecard__kicker">${escapeHtml(m.kicker)}</div>` +
      `<h3 class="ok-modecard__name">${escapeHtml(card.displayName)}</h3>` +
      `<p class="ok-modecard__tag">${escapeHtml(card.tagline)}</p>` +
      `<p class="ok-modecard__desc">${escapeHtml(card.description)}</p>` +
      `<ul class="ok-modecard__bullets">${bullets}</ul>` +
      `<div class="ok-modecard__actions">` +
      `<button type="button" class="ok-btn ok-btn--mode" data-testid="mode-${card.id}" data-action="mode-start" data-mode="${card.id}" aria-label="${escapeHtml(`${m.actionLabel}: ${card.displayName}`)}">` +
      `<span>${escapeHtml(m.actionLabel)}</span>${uiIconSvg('arrow')}` +
      `</button>` +
      extraButton +
      `</div>` +
      sandboxPanel +
      `</article>`
    );
  }

  private modeSelectHtml(): string {
    const cards = buildModeCards(OPERATION_MODES);
    const ticker = escapeHtml(DISPATCH_TICKER);
    const cardsHtml = cards.map((c) => this.modeCardHtml(c)).join('');
    return (
      `<div class="ok-overlay__scrim" data-ok-scrim></div>` +
      `<div class="ok-sheet ok-sheet--mode" role="document">` +
      `<header class="ok-cover">` +
      `<div class="ok-cover__ticker" aria-hidden="true"><div class="ok-ticker"><span>${ticker}</span><span>${ticker}</span></div></div>` +
      `<div class="ok-cover__mast">` +
      `<div class="ok-cover__brand">` +
      `<span class="ok-cover__presents">GRIPTAPE PRESENTS · ISSUE #02 · 25¢ · APPROVED BY NOBODY</span>` +
      `<h2 id="ok-mode-heading" class="ok-cover__title"><span class="ok-cover__brandword">GRIPTAPE</span> <span class="ok-cover__mainword">OPERATION KICKFLIP</span></h2>` +
      `<p class="ok-cover__tagline">LAND TRICKS. SAVE AMERICA.</p>` +
      `</div>` +
      `<div class="ok-cover__eagle" aria-hidden="true">${eagleEmblemSvg()}</div>` +
      `<div class="ok-cover__burst" aria-hidden="true">${starburstSvg({ spikes: 18, outer: 'var(--ok-star, #ffd166)', inner: 'var(--ok-coral, #e5613f)' })}<b>NEW!</b><small>IT'S PATRIOTIC</small></div>` +
      `<button type="button" class="ok-close" data-testid="mode-select-close" data-ok-close aria-label="Close mode select">${uiIconSvg('close')}</button>` +
      `</div>` +
      `</header>` +
      `<div class="ok-sheet__body ok-mode__body"><div class="ok-mode__grid">${cardsHtml}</div></div>` +
      `<footer class="ok-sheet__foot ok-mode__foot">` +
      `<span class="ok-foot__note"><kbd>ENTER</kbd> select · <kbd>ESC</kbd> back to the mean streets · issue #02 of 06</span>` +
      `<span class="ok-foot__stamp">★ APPROVED BY NOBODY ★</span>` +
      `</footer>` +
      `</div>`
    );
  }

  private renderModeSelect(): void {
    const el = this.overlayEls.mode;
    el.setAttribute('aria-labelledby', 'ok-mode-heading');
    el.innerHTML = this.modeSelectHtml();
    el.querySelectorAll<HTMLButtonElement>('[data-action="mode-start"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode') as OperationModeId | null;
        if (mode && (OPERATION_MODE_IDS as readonly string[]).includes(mode)) this.handleModeStart(mode);
      });
    });
    const toggle = el.querySelector<HTMLButtonElement>('[data-action="sandbox-toggle"]');
    const panel = el.querySelector<HTMLElement>('#ok-sandbox-panel');
    if (toggle && panel) {
      toggle.addEventListener('click', () => {
        const next = panel.hidden;
        panel.hidden = !next;
        toggle.setAttribute('aria-expanded', String(next));
        this.playCue('ui_click');
      });
    }
  }

  private handleModeStart(mode: OperationModeId): void {
    this.playCue('ui_select');
    if (mode === 'campaign') {
      // Game may open the campaign map from onSelectMode('campaign'); otherwise we do it.
      this.safeCall(() => this.callbacks.onSelectMode('campaign'));
      if (this.disposed) return;
      if (this.activeOverlay !== 'campaign') this.showCampaign(this.campaignChapterId ?? undefined, null);
      return;
    }
    this.closeOverlay({ restoreFocus: false });
    this.safeCall(() => this.callbacks.onSelectMode(mode));
  }

  // =========================================================================
  // Campaign / mission select
  // =========================================================================

  private validChapterId(chapterId: string | null | undefined): string | null {
    if (!chapterId) return null;
    return getChapter(chapterId) ? chapterId : null;
  }

  private pickDefaultChapter(view: OperationProgressionView | null): string {
    const firstId = CHAPTERS[0]?.id ?? 'ch1';
    if (!view) return firstId;
    for (const chapter of [...CHAPTERS].sort((a, b) => a.number - b.number)) {
      const missions = filterMissionsByChapter(ORDERED_MISSIONS, chapter.id);
      const states = missions.map((m) => missionCardState(m, view, ORDERED_MISSIONS));
      if (states.some((s) => s.unlocked && !s.completed)) return chapter.id;
    }
    return firstId;
  }

  private showCampaign(chapterId: string | undefined, cue: string | null): void {
    this.refreshProgressionFromCallback();
    const view = this.progression;
    const requested = this.validChapterId(chapterId) ?? this.validChapterId(this.campaignChapterId);
    this.campaignChapterId = requested ?? this.pickDefaultChapter(view);
    this.renderCampaign();
    this.openOverlay('campaign');
    if (cue) this.playCue(cue);
  }

  private chapterCompletion(
    chapterId: string,
    view: OperationProgressionView | null,
  ): { done: number; total: number; unlocked: boolean } {
    const missions = filterMissionsByChapter(ORDERED_MISSIONS, chapterId);
    const done = missions.filter((m) => isMissionCompleted(view, m.id)).length;
    let unlocked = false;
    if (view) {
      const states = missions.map((m) => missionCardState(m, view, ORDERED_MISSIONS));
      unlocked = states.some((s) => s.unlocked) || (view.completedChapterIds ?? []).includes(chapterId);
    } else {
      unlocked = (CHAPTERS[0]?.id ?? 'ch1') === chapterId;
    }
    return { done, total: missions.length || chapterIdMissionCount(chapterId), unlocked };
  }

  private missionCardHtml(mission: MissionDefinition, state: MissionCardResult, accent: string, view: OperationProgressionView | null): string {
    const rating = state.rating ?? missionRating(view, mission.id);
    const info = chapterCompletionCounts(mission);
    const mods = (mission.modifiers ?? [])
      .map((mod) => `<span class="ok-chip ok-chip--mod">${escapeHtml(prettifyId(mod))}</span>`)
      .join('');
    const ratingHtml = rating
      ? `<div class="ok-mission__ratingstamp" data-rating="${escapeHtml(rating)}" style="background:${ratingColor(rating)}" aria-label="Completed with rating ${escapeHtml(rating)}"><b>${escapeHtml(rating)}</b><span>RATED</span></div>`
      : '';
    const bossHtml = state.boss ? `<span class="ok-mission__bossbadge">BOSS FIGHT</span>` : '';
    let secretHtml = '';
    if (mission.secret) {
      if (state.secretFound) {
        secretHtml = `<p class="ok-mission__secret is-found">SECRET FOUND: ${escapeHtml(mission.secret.label)}</p>`;
      } else {
        secretHtml = `<p class="ok-mission__secret">SECRET: hidden off the main line — sniff around ${escapeHtml(prettifyId(mission.districtId))}</p>`;
      }
    }
    const lockHtml = state.locked
      ? `<div class="ok-mission__lock">${uiIconSvg('lock')}<span>${escapeHtml(state.lockReason ?? 'LOCKED')}</span></div>`
      : '';
    const buttonLabel = state.locked ? 'LOCKED' : state.actionLabel;
    const cls = `ok-mission ${state.locked ? 'is-locked' : 'is-unlocked'} ${state.completed ? 'is-done' : ''} ${state.boss ? 'has-boss' : ''}`;
    return (
      `<article class="${cls}" data-mission-id="${escapeHtml(mission.id)}" data-locked="${state.locked ? 'true' : 'false'}" style="--ok-ch:${sanitizeColor(accent, '#e5613f')}">` +
      ratingHtml +
      `<div class="ok-mission__stripe">` +
      `<span class="ok-mission__order">${escapeHtml(missionNumberLabel(mission))}</span>` +
      `<span class="ok-mission__stamp">${escapeHtml(mission.stamp || 'CLASSIFIED')}</span>` +
      bossHtml +
      `</div>` +
      `<span class="ok-mission__codename">${escapeHtml(mission.codename || mission.id)}</span>` +
      `<h4 class="ok-mission__title">${escapeHtml(mission.title)}</h4>` +
      `<div class="ok-mission__meta">` +
      `<span>◆ ${escapeHtml(missionLocationLabel(mission))}</span>` +
      `<span>◈ ${escapeHtml(prettifyId(mission.districtId).toUpperCase())}</span>` +
      `<span>${info.required} REQUIRED · ${info.optional} OPTIONAL</span>` +
      `</div>` +
      (mods ? `<div class="ok-mission__mods">${mods}</div>` : '') +
      secretHtml +
      lockHtml +
      `<div class="ok-mission__actions">` +
      `<button type="button" class="ok-btn" data-testid="mission-${escapeHtml(mission.id)}" data-mission-open="${escapeHtml(mission.id)}" ${state.locked ? 'disabled aria-disabled="true"' : ''}>` +
      `<span>${buttonLabel}</span>${state.locked ? uiIconSvg('lock') : uiIconSvg('arrow')}` +
      `</button>` +
      `</div>` +
      `</article>`
    );
  }

  private campaignHtml(view: OperationProgressionView | null): string {
    const activeId = this.campaignChapterId ?? CHAPTERS[0]?.id ?? 'ch1';
    const chaptersSorted = [...CHAPTERS].sort((a, b) => a.number - b.number);
    const missionsDone = ORDERED_MISSIONS.filter((m) => isMissionCompleted(view, m.id)).length;
    const bossesDone = chaptersSorted.filter((c) => isBossDefeated(view, c.bossId)).length;
    const totalMissions = ORDERED_MISSIONS.length || 15;

    const tabs = chaptersSorted
      .map((ch) => {
        const comp = this.chapterCompletion(ch.id, view);
        const selected = ch.id === activeId;
        const cleared = comp.unlocked && comp.total > 0 && comp.done >= comp.total;
        const seal = cleared ? 'CLEARED' : comp.unlocked ? `${comp.done}/${comp.total}` : 'LOCKED';
        const accent = sanitizeColor(ch.color, '#e5613f');
        return (
          `<button type="button" role="tab" class="ok-chapter-tab" id="ok-camp-tab-${escapeHtml(ch.id)}" data-testid="chapter-tab-${escapeHtml(ch.id)}" data-chapter-tab="${escapeHtml(ch.id)}" ` +
          `aria-selected="${selected ? 'true' : 'false'}" aria-controls="ok-camp-panel-${escapeHtml(ch.id)}" tabindex="${selected ? '0' : '-1'}" ${selected ? 'data-ok-autofocus' : ''} style="--ok-ch:${accent}">` +
          `<span class="ok-chapter-tab__no">${ch.number}</span>` +
          `<span class="ok-chapter-tab__txt"><span class="ok-chapter-tab__name">${escapeHtml(ch.title)}</span><span class="ok-chapter-tab__loc">${escapeHtml(ch.locationName)}</span></span>` +
          `<span class="ok-chapter-tab__seal ${comp.unlocked ? '' : 'ok-chapter-tab__seal--locked'}">${escapeHtml(seal)}</span>` +
          `</button>`
        );
      })
      .join('');

    const panels = chaptersSorted
      .map((ch) => {
        const selected = ch.id === activeId;
        const accent = sanitizeColor(ch.color, '#e5613f');
        const missions = filterMissionsByChapter(ORDERED_MISSIONS, ch.id);
        const states = missions.map((m) => missionCardState(m, view, ORDERED_MISSIONS));
        const defeat = isBossDefeated(view, ch.bossId);
        const boss = ch.bossId ? getBoss(ch.bossId) : null;
        const bossName = boss?.name ?? (ch.bossId ? prettifyId(ch.bossId) : 'UNKNOWN THREAT');
        const bossTitle = boss?.title ?? 'Chapter Boss';
        const cards = states.length
          ? states.map((s) => this.missionCardHtml(s.mission, s, accent, view)).join('')
          : `<div class="ok-camp__empty">No mission dossiers declassified for this chapter yet.</div>`;
        return (
          `<section class="ok-chapter" id="ok-camp-panel-${escapeHtml(ch.id)}" role="tabpanel" aria-labelledby="ok-camp-tab-${escapeHtml(ch.id)}" data-chapter-panel="${escapeHtml(ch.id)}" style="--ok-ch:${accent}" ${selected ? '' : 'hidden'}>` +
          `<header class="ok-chapter__banner">` +
          `<div class="ok-chapter__no" aria-hidden="true"><span>CHAPTER</span><b>${ch.number}</b></div>` +
          `<div class="ok-chapter__titlewrap">` +
          `<span class="ok-chapter__loc"><i></i>${escapeHtml(ch.locationName)}${ch.subtitle ? ' · ' + escapeHtml(ch.subtitle) : ''}</span>` +
          `<h3 class="ok-chapter__title">${escapeHtml(ch.title)}</h3>` +
          `<p class="ok-chapter__tagline">“${escapeHtml(ch.tagline)}”</p>` +
          `<p class="ok-chapter__desc">${escapeHtml(ch.description)}</p>` +
          `</div>` +
          `<aside class="ok-chapter__boss ${defeat ? 'is-defeated' : ''}" aria-label="Chapter boss">` +
          `<span class="ok-chapter__boss-kicker">CHAPTER BOSS</span>` +
          `<b>${escapeHtml(bossName)}</b>` +
          `<small>${escapeHtml(bossTitle)}</small>` +
          (defeat ? `<span class="ok-chapter__boss-stamp">DEFEATED</span>` : '') +
          `</aside>` +
          `</header>` +
          `<div class="ok-missions">${cards}</div>` +
          `</section>`
        );
      })
      .join('');

    const viewChip = view
      ? `<span><b>LV ${Math.max(1, Math.round(view.mastery?.skateLevel ?? 1))}</b>${escapeHtml(String(view.skateTitle || 'SKATER').toUpperCase())}</span>`
      : `<span><b>FREE</b>SKATE AMERICA</span>`;

    return (
      `<div class="ok-overlay__scrim" data-ok-scrim></div>` +
      `<div class="ok-sheet ok-sheet--campaign" role="document">` +
      `<header class="ok-sheet__head ok-camp__head">` +
      `<div class="ok-sheet__titles">` +
      `<span class="ok-kicker">GRIPTAPE FIELD MANUAL · WAR ROOM</span>` +
      `<h2 id="ok-camp-heading" class="ok-sheet__title">CAMPAIGN: OPERATION KICKFLIP</h2>` +
      `<p class="ok-sheet__sub">Fifteen missions. Five bosses with opinions. One Constitution that just learned a kickflip.</p>` +
      `</div>` +
      `<div class="ok-camp__progress" data-ref="campProgress" aria-label="Campaign progress">` +
      `<span><b>${view ? missionsDone : '–'}/${totalMissions}</b>MISSIONS</span><i></i>` +
      `<span><b>${view ? bossesDone : '–'}/${chaptersSorted.length}</b>BOSSES</span><i></i>` +
      viewChip +
      `</div>` +
      `<button type="button" class="ok-close" data-testid="campaign-close" data-ok-close aria-label="Close campaign">${uiIconSvg('close')}</button>` +
      `</header>` +
      `<nav class="ok-camp__tabs" role="tablist" aria-label="Chapters">${tabs}</nav>` +
      `<div class="ok-sheet__body ok-camp__body" data-ref="campBody">${panels}</div>` +
      `<footer class="ok-sheet__foot">` +
      `<span class="ok-foot__note">Pick a dossier to read the briefing · <kbd>←</kbd> <kbd>→</kbd> switch chapters</span>` +
      `<div class="ok-foot__actions">` +
      `<button type="button" class="ok-btn ok-btn--ghost" data-testid="campaign-modes">MODE SELECT</button>` +
      `<button type="button" class="ok-btn ok-btn--ghost" data-ok-close>CLOSE</button>` +
      `</div>` +
      `</footer>` +
      `</div>`
    );
  }

  private renderCampaign(focusKey?: string | null): void {
    const el = this.overlayEls.campaign;
    const view = this.progression;
    const chapterIds = new Set(CHAPTERS.map((c) => c.id));
    if (!this.campaignChapterId || !chapterIds.has(this.campaignChapterId)) {
      this.campaignChapterId = this.pickDefaultChapter(view);
    }
    el.setAttribute('aria-labelledby', 'ok-camp-heading');
    el.innerHTML = this.campaignHtml(view);

    // Chapter tabs
    const tabs = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-chapter-tab]'));
    const selectChapter = (chapterId: string): void => {
      if (!chapterIds.has(chapterId) || chapterId === this.campaignChapterId) return;
      this.campaignChapterId = chapterId;
      this.playCue('ui_click');
      this.renderCampaign(`chapter-tab-${chapterId}`);
    };
    tabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => {
        const id = tab.getAttribute('data-chapter-tab');
        if (id) selectChapter(id);
      });
      tab.addEventListener('keydown', (ev) => {
        let nextIdx = -1;
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx < 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        const nextId = tabs[nextIdx]?.getAttribute('data-chapter-tab');
        if (nextId) selectChapter(nextId);
      });
    });

    // Mission cards + buttons
    el.querySelectorAll<HTMLElement>('[data-mission-id]').forEach((card) => {
      card.addEventListener('click', (ev) => {
        const target = ev.target;
        if (isElement(target) && target.closest('button')) return;
        if (card.getAttribute('data-locked') === 'true') return;
        const id = card.getAttribute('data-mission-id');
        if (id) this.openBriefingFromCampaign(id);
      });
    });
    el.querySelectorAll<HTMLButtonElement>('[data-mission-open]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (btn.disabled) return;
        const id = btn.getAttribute('data-mission-open');
        if (id) this.openBriefingFromCampaign(id);
      });
    });

    const modesBtn = el.querySelector<HTMLButtonElement>('[data-testid="campaign-modes"]');
    modesBtn?.addEventListener('click', () => {
      this.playCue('ui_click');
      this.openModeSelect();
    });

    if (this.activeOverlay === 'campaign') {
      if (focusKey && this.focusByTestId(el, focusKey)) return;
      this.focusFirst(el);
    } else if (focusKey) {
      // Re-render while hidden (e.g. progression push after close): do nothing.
    }
  }

  private openBriefingFromCampaign(missionId: string): void {
    const mission = getMission(missionId);
    if (!mission) {
      this.playCue('ui_back');
      return;
    }
    // Only unlocked missions open a briefing.
    const state = missionCardState(mission, this.progression, ORDERED_MISSIONS);
    if (state.locked) {
      this.playCue('ui_back');
      this.toast(state.lockReason ?? 'Mission locked.', 'warning', 2.6);
      return;
    }
    this.campaignChapterId = mission.chapterId;
    this.playCue('ui_select');
    this.showBriefing(missionId);
  }

  // =========================================================================
  // Briefing dossier
  // =========================================================================

  private renderBriefing(missionId: string): void {
    const el = this.overlayEls.briefing;
    el.setAttribute('aria-labelledby', 'ok-brief-heading');
    const mission = getMission(missionId) ?? MISSION_BY_ID[missionId] ?? null;
    if (!mission) {
      el.innerHTML =
        `<div class="ok-overlay__scrim" data-ok-scrim></div>` +
        `<div class="ok-sheet ok-sheet--briefing" role="document">` +
        `<header class="ok-brief__head"><div class="ok-brief__titlewrap"><span class="ok-kicker">GRIPTAPE FIELD MANUAL</span><h2 id="ok-brief-heading">DOSSIER MISSING</h2></div>` +
        `<button type="button" class="ok-close" data-testid="briefing-close" data-ok-close aria-label="Close briefing">${uiIconSvg('close')}</button></header>` +
        `<div class="ok-sheet__body ok-brief__body"><div class="ok-brief__main"><div class="ok-brief__empty">That mission dossier has been redacted, misfiled or eaten by the Mayor.<br>Try another operation.</div></div></div>` +
        `<footer class="ok-sheet__foot ok-brief__foot"><button type="button" class="ok-btn ok-btn--ghost" data-testid="briefing-back" data-ok-close>BACK TO MISSIONS</button>` +
        `<button type="button" class="ok-btn ok-btn--primary ok-btn--launch" data-testid="btn-launch-mission" disabled>LAUNCH MISSION</button></footer>` +
        `</div>`;
      return;
    }
    const view = this.progression;
    const state = missionCardState(mission, view, ORDERED_MISSIONS);
    const chapter = getChapter(mission.chapterId);
    const accent = sanitizeColor(chapter?.color, '#e5613f');
    const boss = mission.bossId ? getBoss(mission.bossId) : null;
    const objectives = mission.objectives ?? [];
    const optional = mission.optionalObjectives ?? [];

    const objHtml = objectives.length
      ? objectives
          .map(
            (o, i) =>
              `<li><b>${String(i + 1).padStart(2, '0')}</b><span>${escapeHtml(o.label)}</span>${o.target > 1 ? `<em>×${formatNumber(o.target)}</em>` : ''}</li>`,
          )
          .join('')
      : `<li><b>—</b><span>Survive and look good doing it.</span></li>`;
    const optHtml = optional.length
      ? optional
          .map(
            (o, i) =>
              `<li><b>${String(i + 1).padStart(2, '0')}</b><span>${escapeHtml(o.label)}</span>${o.target > 1 ? `<em>×${formatNumber(o.target)}</em>` : ''}</li>`,
          )
          .join('')
      : `<li><b>—</b><span>No optional objectives. Suspiciously generous.</span></li>`;

    const secret = mission.secret
      ? state.secretFound
        ? `<p class="ok-brief__secret">SECRET RECOVERED: ${escapeHtml(mission.secret.label)}</p>`
        : `<p class="ok-brief__secret">SECRET HINT: something is hidden in ${escapeHtml(missionLocationLabel(mission))}. Check the corners, ledges and anything glowing suspiciously.</p>`
      : '';

    const mods = (mission.modifiers ?? []).map((mod) => `<span class="ok-chip ok-chip--mod">${escapeHtml(prettifyId(mod))}</span>`).join('');
    const cast = missionCast(mission);
    const radioHtml = cast.length
      ? cast
          .map(
            (line) =>
              `<div class="ok-brief__radio-item"><span class="ok-brief__speaker">${escapeHtml(line.speaker)}</span><p>${escapeHtml(line.text)}</p></div>`,
          )
          .join('')
      : `<div class="ok-brief__radio-item"><span class="ok-brief__speaker">RADIO</span><p>Radio silence. That is either good news or a very elaborate ambush.</p></div>`;

    const rewards = mission.rewards;
    const bonus = rewards?.ratingBonus;
    const bonusHtml = bonus
      ? `<div class="ok-brief__pay-row"><span>RATING BONUS</span><b>S +$${formatNumber(bonus.s)} · A +$${formatNumber(bonus.a)} · B +$${formatNumber(bonus.b)}</b></div>`
      : '';
    const unlocksHtml = (rewards?.unlocks ?? []).length
      ? `<div class="ok-brief__pay-row"><span>UNLOCKS</span><b>${escapeHtml((rewards.unlocks ?? []).map((u) => prettifyId(u).toUpperCase()).join(', '))}</b></div>`
      : '';
    const bossHtml = mission.bossId
      ? `<div class="ok-brief__boss" data-testid="briefing-boss">` +
        `<span class="ok-brief__boss-ico" aria-hidden="true">${uiIconSvg('skull')}</span>` +
        `<div class="ok-brief__boss-txt">` +
        `<span>BOSS WARNING · CHAPTER THREAT</span>` +
        `<b>${escapeHtml(boss?.name ?? prettifyId(mission.bossId))}${boss?.title ? ' — ' + escapeHtml(boss.title) : ''}</b>` +
        `<small>${escapeHtml(boss?.tagline ?? boss?.description ?? 'A multi-phase problem that requires tricks, guns and poor impulse control.')}</small>` +
        `</div>` +
        `</div>`
      : '';
    const rating = state.rating ?? missionRating(view, mission.id);
    const ratingHtml = rating
      ? `<div class="ok-brief__rating" aria-label="Best rating ${escapeHtml(rating)}"><b>${escapeHtml(rating)}</b><span>BEST</span></div>`
      : '';

    el.innerHTML =
      `<div class="ok-overlay__scrim" data-ok-scrim></div>` +
      `<div class="ok-sheet ok-sheet--briefing" role="document" style="--ok-ch:${accent}">` +
      `<div class="ok-brief__tape" aria-hidden="true"></div>` +
      `<header class="ok-brief__head">` +
      `<div class="ok-brief__stampwrap"><span class="ok-brief__stamp">${escapeHtml(mission.stamp || 'CLASSIFIED')}</span><span class="ok-brief__op">OP ${escapeHtml(missionNumberLabel(mission))} · ${escapeHtml(chapter ? `CHAPTER ${chapter.number}` : mission.chapterId.toUpperCase())}</span></div>` +
      `<div class="ok-brief__titlewrap">` +
      `<span class="ok-kicker">${escapeHtml(chapter ? `${chapter.title} · ${chapter.locationName}` : 'OPERATION KICKFLIP DOSSIER')}</span>` +
      `<h2 id="ok-brief-heading">${escapeHtml(mission.title)}</h2>` +
      `<span class="ok-brief__loc">◆ ${escapeHtml(mission.codename || mission.id)} · ${escapeHtml(missionLocationLabel(mission))}</span>` +
      `</div>` +
      ratingHtml +
      `<button type="button" class="ok-close" data-testid="briefing-close" data-ok-close aria-label="Close briefing">${uiIconSvg('close')}</button>` +
      `</header>` +
      `<div class="ok-sheet__body ok-brief__body">` +
      `<div class="ok-brief__main">` +
      `<section class="ok-brief__dossier"><span class="ok-brief__label">SITUATION REPORT</span><p class="ok-brief__text">${escapeHtml(mission.briefing)}</p>${mods ? `<div class="ok-brief__mods">${mods}</div>` : ''}</section>` +
      `<div class="ok-brief__cols">` +
      `<section class="ok-brief__box"><h3>PRIMARY OBJECTIVES</h3><ul class="ok-brief__list">${objHtml}</ul></section>` +
      `<section class="ok-brief__box ok-brief__box--optional"><h3>OPTIONAL // BONUS</h3><ul class="ok-brief__list">${optHtml}</ul>${secret}</section>` +
      `</div>` +
      bossHtml +
      `<section class="ok-brief__radio"><h3>RADIO CHATTER</h3>${radioHtml}</section>` +
      `</div>` +
      `<aside class="ok-brief__side">` +
      `<div class="ok-brief__poster" aria-hidden="true">${eagleEmblemSvg()}<b>YOUR COUNTRY NEEDS A KICKFLIP</b><span>OPERATION KICKFLIP · ISSUE #02</span></div>` +
      `<section class="ok-brief__pay"><h3>PAYOUT</h3>` +
      `<div class="ok-brief__pay-row ok-brief__pay-row--xp"><span>SKATE XP</span><b>+${formatNumber(rewards?.xp ?? 0)} XP</b></div>` +
      `<div class="ok-brief__pay-row ok-brief__pay-row--cash"><span>LIBERTY BUCKS</span><b>+$${formatNumber(rewards?.currency ?? 0)}</b></div>` +
      bonusHtml +
      unlocksHtml +
      `</section>` +
      `<span class="ok-brief__sticker">★ DECLASSIFIED ★</span>` +
      `</aside>` +
      `</div>` +
      `<footer class="ok-sheet__foot ok-brief__foot">` +
      `<button type="button" class="ok-btn ok-btn--ghost" data-testid="briefing-back" data-ok-close>${this.briefingFromCampaign ? 'BACK TO MISSIONS' : 'CLOSE DOSSIER'}</button>` +
      `<span class="ok-foot__note">${state.locked ? escapeHtml(state.lockReason ?? 'LOCKED') : 'Launching deploys you straight into the arena.'}</span>` +
      `<button type="button" class="ok-btn ok-btn--primary ok-btn--launch" data-testid="btn-launch-mission" ${state.locked ? 'disabled aria-disabled="true"' : 'data-ok-autofocus'}>` +
      `<span>LAUNCH MISSION</span>${state.locked ? uiIconSvg('lock') : uiIconSvg('arrow')}` +
      `</button>` +
      `</footer>` +
      `</div>`;

    const launch = el.querySelector<HTMLButtonElement>('[data-testid="btn-launch-mission"]');
    launch?.addEventListener('click', () => {
      if (!mission || launch.disabled) return;
      const accept = this.briefingAccept;
      this.playCue('challenge_start');
      this.closeOverlay({ restoreFocus: false });
      this.safeCall(() => this.callbacks.onStartMission(mission.id));
      if (accept) this.safeCall(accept);
    });
  }

  // =========================================================================
  // Upgrade choices modal
  // =========================================================================

  private renderUpgradeChoices(choices: string[]): void {
    const el = this.overlayEls.upgrades;
    el.setAttribute('aria-labelledby', 'ok-upgrade-heading');
    const list = choices.length ? choices : [];
    const defs = WAVE_UPGRADE_DEFINITIONS as unknown as readonly unknown[];
    const cards = list
      .map((id, i) => {
        const def = normalizeUpgradeChoice(id, defs);
        const rarity = def.rarity;
        const icon = upgradeIconFor(rarity, def.icon === 'star' ? undefined : def.icon);
        return (
          `<article class="ok-upgrade-pick" data-rarity="${escapeHtml(rarity)}" data-upgrade-card="${escapeHtml(id)}">` +
          `<span class="ok-upgrade-pick__rarity">${escapeHtml(rarityLabel(rarity))}</span>` +
          `<span class="ok-upgrade-pick__icon" aria-hidden="true">${icon}</span>` +
          `<h3 class="ok-upgrade-pick__name">${escapeHtml(def.name)}</h3>` +
          (def.tagline ? `<p class="ok-upgrade-pick__tag">“${escapeHtml(def.tagline)}”</p>` : '') +
          `<p class="ok-upgrade-pick__desc">${escapeHtml(def.description)}</p>` +
          `<button type="button" class="ok-btn" data-testid="upgrade-${escapeHtml(id)}" data-upgrade-pick="${escapeHtml(id)}" ${i === 0 ? 'data-ok-autofocus' : ''}>` +
          `<span>TAKE IT</span>${uiIconSvg('arrow')}` +
          `</button>` +
          `</article>`
        );
      })
      .join('');
    el.innerHTML =
      `<div class="ok-overlay__scrim ok-scrim--upgrade" data-ok-scrim></div>` +
      `<div class="ok-sheet ok-sheet--upgrades" role="document">` +
      `<header class="ok-upgrades-modal__head">` +
      `<span class="ok-kicker">WAVE CLEARED · FIELD PROMOTION</span>` +
      `<h2 id="ok-upgrade-heading" class="ok-sheet__title">PICK ONE UPGRADE</h2>` +
      `<p class="ok-sheet__sub">The Pentagon hates all three of these. Choose wisely — there is no refund desk in the apocalypse.</p>` +
      `</header>` +
      `<div class="ok-upgrades-modal__grid">${cards || `<div class="ok-empty-panel"><b>NO UPGRADES AVAILABLE</b></div>`}</div>` +
      `<footer class="ok-upgrades-modal__foot"><span>Choose a card to continue the wave · <kbd>ESC</kbd> is not a strategy</span></footer>` +
      `</div>`;

    el.querySelectorAll<HTMLButtonElement>('[data-upgrade-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-upgrade-pick');
        if (!id) return;
        const picker = this.upgradePicker;
        this.playCue('ui_select');
        this.closeOverlay({ restoreFocus: false });
        if (picker) this.safeCall(() => picker(id));
      });
    });
  }

  // =========================================================================
  // Mission result overlay
  // =========================================================================

  private renderResult(result: MissionResult): void {
    const el = this.overlayEls.result;
    el.setAttribute('aria-labelledby', 'ok-result-heading');
    const mission = getMission(result.missionId);
    const head = resultHeadline(result);
    const nextId = mission ? nextMissionId(ORDERED_MISSIONS, mission.id) : null;
    this.resultMissionId = mission?.id ?? null;
    this.resultNextId = this.resultNextHandler && nextId ? nextId : null;

    const rewardLines = resultRewardLines(result);
    const rewardsHtml = rewardLines.length
      ? rewardLines
          .map((line) => `<li data-tone="${line.tone}"><span>${escapeHtml(line.label)}</span><b>${escapeHtml(line.value)}</b></li>`)
          .join('')
      : `<li data-tone="xp"><span>REWARDS</span><b>GLORY ONLY</b></li>`;
    const unlocks = [...new Set([...(result.newUnlocks ?? [])])];
    const unlocksHtml = unlocks.length
      ? `<div class="ok-result__unlockchips">${unlocks
          .map((u) => `<span class="ok-result__unlockchip">★ ${escapeHtml(prettifyId(u).toUpperCase())}</span>`)
          .join('')}</div>`
      : `<p class="ok-result__none">No new unlocks. The status quo remains technically legal.</p>`;

    const garageBtn = this.callbacks.onFastTravelGarage
      ? `<button type="button" class="ok-btn ok-btn--ghost" data-testid="result-garage">RETURN TO GARAGE</button>`
      : '';
    const titleBtn = this.callbacks.onReturnToTitle
      ? `<button type="button" class="ok-btn ok-btn--ghost" data-testid="result-title">RETURN TO TITLE</button>`
      : '';
    const nextBtn = this.resultNextId
      ? `<button type="button" class="ok-btn ok-btn--primary" data-testid="result-next" data-ok-autofocus><span>NEXT MISSION</span>${uiIconSvg('arrow')}</button>`
      : '';
    const footerNote =
      head.tone === 'success'
        ? 'Democracy is temporarily winning. Take five.'
        : 'The revolution will resume after these messages.';

    el.innerHTML =
      `<div class="ok-overlay__scrim ok-scrim--result" data-ok-scrim></div>` +
      `<div class="ok-sheet ok-sheet--result" role="document" data-tone="${head.tone}">` +
      `<div class="ok-result__burst" aria-hidden="true">${starburstSvg({ spikes: 22, outer: 'var(--ok-star, #ffd166)', inner: 'var(--ok-coral, #e5613f)' })}</div>` +
      `<header class="ok-result__head">` +
      `<span class="ok-kicker">AFTER-ACTION REPORT · ${head.tone === 'success' ? 'OPERATION SUCCESS' : 'OPERATION FAILED'} · ${escapeHtml(mission?.codename ?? result.missionId)}</span>` +
      `<h2 id="ok-result-heading" class="ok-result__title">${escapeHtml(head.title)}</h2>` +
      `<p class="ok-result__sub">${escapeHtml(head.subtitle)}</p>` +
      `</header>` +
      `<div class="ok-result__hero">` +
      `<div class="ok-result__rating" data-rating="${escapeHtml(result.rating)}" style="--ok-result-rating:${ratingColor(result.rating)}" aria-label="Rating ${escapeHtml(result.rating)}: ${escapeHtml(ratingLabel(result.rating))}"><span>RATING</span><b>${escapeHtml(result.rating)}</b><small>${escapeHtml(ratingLabel(result.rating))}</small></div>` +
      `<div class="ok-result__scorewrap">` +
      `<span class="ok-kicker">FINAL SCORE · ${escapeHtml(mission?.title ?? 'RUN')}</span>` +
      `<div class="ok-result__score" data-testid="result-score">0</div>` +
      `<span class="ok-result__stamp">${escapeHtml(head.stamp)}</span>` +
      `</div>` +
      `<div class="ok-result__stats">` +
      `<div><span>TIME</span><b>${escapeHtml(formatTime(result.timeSeconds))}</b></div>` +
      `<div><span>ENEMIES</span><b>${formatNumber(result.enemiesDefeated)}</b></div>` +
      `<div><span>TRICKS</span><b>${formatNumber(result.tricksLanded)}</b></div>` +
      `<div><span>OPTIONAL</span><b>${Math.max(0, Math.round(result.optionalCompleted))}/${Math.max(0, Math.round(result.optionalTotal))}</b></div>` +
      `<div><span>SECRET</span><b>${result.secretFound ? 'FOUND' : '—'}</b></div>` +
      `</div>` +
      `</div>` +
      `<div class="ok-sheet__body ok-result__body">` +
      `<section class="ok-result__panel"><h3>SPOILS OF LIBERTY</h3><ul class="ok-result__rewards">${rewardsHtml}</ul></section>` +
      `<section class="ok-result__panel"><h3>NEW UNLOCKS</h3>${unlocksHtml}</section>` +
      `</div>` +
      `<footer class="ok-sheet__foot ok-result__foot">` +
      `<span class="ok-foot__note">${escapeHtml(footerNote)}</span>` +
      `<div class="ok-foot__actions">` +
      `<button type="button" class="ok-btn ok-btn--ghost" data-testid="result-retry">RETRY</button>` +
      garageBtn +
      titleBtn +
      `<button type="button" class="ok-btn ok-btn--ghost" data-testid="result-continue" ${this.resultNextId ? '' : 'data-ok-autofocus'}>CONTINUE</button>` +
      nextBtn +
      `</div>` +
      `</footer>` +
      `</div>`;

    const retryBtn = el.querySelector<HTMLButtonElement>('[data-testid="result-retry"]');
    retryBtn?.addEventListener('click', () => {
      const handler = this.resultHandlers?.onRetry ?? this.callbacks.onRetryMission;
      this.playCue('ui_select');
      if (handler) {
        this.closeOverlay({ restoreFocus: false });
        this.safeCall(handler);
      } else {
        this.closeOverlay({ notify: true });
      }
    });
    const continueBtn = el.querySelector<HTMLButtonElement>('[data-testid="result-continue"]');
    continueBtn?.addEventListener('click', () => {
      const handler = this.resultHandlers?.onContinue ?? this.callbacks.onContinueResult;
      this.playCue('ui_select');
      if (handler) {
        this.closeOverlay({ restoreFocus: false });
        this.safeCall(handler);
      } else {
        this.closeOverlay({ notify: true });
      }
    });
    const nextBtnEl = el.querySelector<HTMLButtonElement>('[data-testid="result-next"]');
    nextBtnEl?.addEventListener('click', () => {
      const handler = this.resultNextHandler;
      const id = this.resultNextId ?? this.resultMissionId;
      this.playCue('ui_select');
      if (handler && id) {
        this.closeOverlay({ restoreFocus: false });
        this.safeCall(() => handler(id));
      }
    });
    const garage = el.querySelector<HTMLButtonElement>('[data-testid="result-garage"]');
    garage?.addEventListener('click', () => {
      this.playCue('ui_select');
      this.closeOverlay({ restoreFocus: false });
      if (this.callbacks.onFastTravelGarage) this.safeCall(this.callbacks.onFastTravelGarage);
    });
    const title = el.querySelector<HTMLButtonElement>('[data-testid="result-title"]');
    title?.addEventListener('click', () => {
      this.playCue('ui_back');
      this.closeOverlay({ restoreFocus: false });
      if (this.callbacks.onReturnToTitle) this.safeCall(this.callbacks.onReturnToTitle);
    });

    // openOverlay('result') runs immediately after this; the first animation
    // frame fires once the overlay is active, so the count-up animates in view.
    this.startScoreCountUp(el, result.score);
  }

  private startScoreCountUp(root: HTMLElement, finalScore: number): void {
    const node = root.querySelector<HTMLElement>('[data-testid="result-score"]');
    if (!node) return;
    this.cancelScoreAnimation();
    const target = Math.max(0, Number.isFinite(finalScore) ? finalScore : 0);
    const raf = (this.win as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number }).requestAnimationFrame;
    const caf = (this.win as unknown as { cancelAnimationFrame?: (id: number) => void }).cancelAnimationFrame;
    if (typeof raf !== 'function' || typeof caf !== 'function') {
      node.textContent = formatScore(target);
      return;
    }
    let startTime: number | null = null;
    const duration = 850;
    const tick = (now: number): void => {
      if (this.disposed || this.activeOverlay !== 'result') return;
      if (startTime === null) startTime = now;
      const t = clamp01((now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      node.textContent = formatScore(Math.round(target * eased));
      if (t < 1) {
        this.scoreRaf = raf(tick);
      } else {
        node.textContent = formatScore(target);
        this.scoreRaf = null;
      }
    };
    this.scoreRaf = raf(tick);
  }

  private cancelScoreAnimation(): void {
    if (this.scoreRaf !== null) {
      try {
        const caf = (this.win as unknown as { cancelAnimationFrame?: (id: number) => void }).cancelAnimationFrame;
        if (typeof caf === 'function') caf(this.scoreRaf);
      } catch {
        /* ignore */
      }
      this.scoreRaf = null;
    }
  }

  // =========================================================================
  // Garage hub
  // =========================================================================

  private isUpgradeOwned(upgrade: GarageUpgradeDef, view: OperationProgressionView | null): boolean {
    if (!view) return false;
    const purchased = (upgrade as unknown as { purchased?: boolean }).purchased === true;
    return purchased || (view.mastery?.unlockedUpgrades ?? []).includes(upgrade.id);
  }

  private renderGarage(focusKey?: string | null): void {
    const el = this.overlayEls.garage;
    const view = this.progression;
    el.setAttribute('aria-labelledby', 'ok-garage-heading');

    const lv = Math.max(1, Math.round(view?.mastery?.garageLevel ?? 1));
    const currency = view?.mastery?.currency ?? 0;
    const upgrades = view?.garageUpgrades ?? [];
    const ownedUpgrades = upgrades.filter((u) => this.isUpgradeOwned(u, view));
    const statsHtml = view
      ? `<span class="ok-stat-pill"><b>LV ${lv}</b> GARAGE</span>` +
        `<span class="ok-stat-pill"><b>$${formatNumber(currency)}</b> LIBERTY BUCKS</span>` +
        `<span class="ok-stat-pill"><b>${ownedUpgrades.length}/${upgrades.length}</b> UPGRADES</span>`
      : `<span class="ok-stat-pill"><b>LV ${lv}</b> GARAGE</span>`;

    const tabsHtml = GARAGE_TABS.map((tab) => {
      const selected = tab.id === this.garageTab;
      return (
        `<button type="button" role="tab" class="ok-garage-tab" id="ok-garage-tab-${tab.id}" data-testid="garage-tab-${tab.id}" data-garage-tab="${tab.id}" aria-selected="${selected ? 'true' : 'false'}" aria-controls="ok-garage-panel" tabindex="${selected ? '0' : '-1'}" ${selected ? 'data-ok-autofocus' : ''}>` +
        `<b>${tab.kicker}</b>${escapeHtml(tab.label)}` +
        `</button>`
      );
    }).join('');

    let bodyHtml = '';
    switch (this.garageTab) {
      case 'upgrades':
        bodyHtml = this.garageUpgradesHtml(view);
        break;
      case 'trophies':
        bodyHtml = this.garageTrophiesHtml(view);
        break;
      case 'music':
        bodyHtml = this.garageMusicHtml();
        break;
      case 'map':
        bodyHtml = this.garageMapHtml(view);
        break;
      case 'hub':
      default:
        bodyHtml = this.garageHubHtml(view, lv, ownedUpgrades.length, upgrades.length);
        break;
    }

    const footerHtml =
      `<span class="ok-foot__note">${view ? 'HOME IS WHERE THE BOARD IS.' : 'FIELD DATA OFFLINE — FLOOR PLAN ONLY.'}</span>` +
      `<div class="ok-foot__actions">` +
      (this.callbacks.onReturnToTitle
        ? `<button type="button" class="ok-btn ok-btn--ghost" data-testid="garage-title">TITLE</button>`
        : '') +
      (this.callbacks.onFastTravelGarage
        ? `<button type="button" class="ok-btn ok-btn--ghost" data-testid="garage-fast-travel">FAST TRAVEL TO GARAGE</button>`
        : '') +
      `<button type="button" class="ok-btn ok-btn--primary" data-testid="garage-resume"><span>RESUME</span>${uiIconSvg('arrow')}</button>` +
      `</div>`;

    el.innerHTML =
      `<div class="ok-overlay__scrim" data-ok-scrim></div>` +
      `<div class="ok-sheet ok-sheet--garage" role="document">` +
      `<header class="ok-sheet__head ok-garage__head">` +
      `<div class="ok-sheet__titles">` +
      `<span class="ok-kicker">MARISOL BAY HQ · EST. 1998 · NO PERMITS PULLED</span>` +
      `<h2 id="ok-garage-heading" class="ok-sheet__title">THE GARAGE</h2>` +
      `<p class="ok-sheet__sub">Ten stations, one roll-up door and a country to win back before dinner.</p>` +
      `</div>` +
      `<div class="ok-garage__stats">${statsHtml}</div>` +
      `<button type="button" class="ok-close" data-testid="garage-close" data-ok-close aria-label="Close garage">${uiIconSvg('close')}</button>` +
      `</header>` +
      `<nav class="ok-garage__tabs" role="tablist" aria-label="Garage sections">${tabsHtml}</nav>` +
      `<div class="ok-sheet__body ok-garage__body" id="ok-garage-panel" role="tabpanel" aria-labelledby="ok-garage-tab-${this.garageTab}">${bodyHtml}</div>` +
      `<footer class="ok-sheet__foot ok-garage__foot">${footerHtml}</footer>` +
      `</div>`;

    this.bindGarage(el);
    if (this.activeOverlay === 'garage') {
      if (focusKey && this.focusByTestId(el, focusKey)) return;
      this.focusFirst(el);
    }
  }

  private bindGarage(el: HTMLElement): void {
    // Tabs
    const tabs = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-garage-tab]'));
    const selectTab = (tab: GarageTab, focus = true): void => {
      if (!GARAGE_TABS.some((t) => t.id === tab)) return;
      this.garageTab = tab;
      this.playCue('ui_click');
      this.renderGarage(focus ? `garage-tab-${tab}` : null);
    };
    tabs.forEach((tab, idx) => {
      tab.addEventListener('click', () => {
        const id = tab.getAttribute('data-garage-tab') as GarageTab | null;
        if (id) selectTab(id);
      });
      tab.addEventListener('keydown', (ev) => {
        let nextIdx = -1;
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') nextIdx = (idx + 1) % tabs.length;
        else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') nextIdx = (idx - 1 + tabs.length) % tabs.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = tabs.length - 1;
        if (nextIdx < 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        const nextId = tabs[nextIdx]?.getAttribute('data-garage-tab') as GarageTab | null;
        if (nextId) selectTab(nextId);
      });
    });

    // Stations
    el.querySelectorAll<HTMLButtonElement>('[data-station-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-station-action') as GarageStationId | null;
        if (id) this.handleStationAction(id, btn);
      });
    });

    // Garage upgrades
    el.querySelectorAll<HTMLButtonElement>('[data-garage-buy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const id = btn.getAttribute('data-garage-buy');
        if (!id) return;
        this.playCue('ui_select');
        this.safeCall(() => this.callbacks.onPurchaseUpgrade(id));
        this.refreshProgressionFromCallback();
        this.renderGarage(`garage-upgrade-${id}`);
      });
    });

    // Reels (tapes & videos)
    el.querySelectorAll<HTMLButtonElement>('[data-reel-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-reel-id');
        if (!id) return;
        const reel = GARAGE_ITEMS.find((r) => r.id === id);
        if (!reel) return;
        this.garageReelId = id;
        this.playCue('ui_select');
        const prefix = reel.kind === 'TAPE' ? 'TAPE DECK' : 'TV';
        this.toast(`${prefix} · ${reel.toast}`, 'info', 3.4);
        this.renderGarage(`garage-reel-${id}`);
      });
    });

    // Map links
    const openMap = (chapterId?: string): void => {
      this.playCue('ui_click');
      if (chapterId) this.campaignChapterId = chapterId;
      if (this.callbacks.onOpenCampaign) {
        this.hideOverlays();
        this.safeCall(this.callbacks.onOpenCampaign);
      } else {
        this.showCampaign(chapterId ?? this.campaignChapterId ?? undefined, 'ui_open');
      }
    };
    const mapAll = el.querySelector<HTMLButtonElement>('[data-testid="garage-open-campaign"]');
    mapAll?.addEventListener('click', () => openMap());
    el.querySelectorAll<HTMLButtonElement>('[data-map-chapter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-map-chapter') ?? undefined;
        openMap(id);
      });
    });

    // Footer actions
    const resume = el.querySelector<HTMLButtonElement>('[data-testid="garage-resume"]');
    resume?.addEventListener('click', () => {
      this.closeGarage();
    });
    const title = el.querySelector<HTMLButtonElement>('[data-testid="garage-title"]');
    title?.addEventListener('click', () => {
      this.playCue('ui_back');
      this.closeOverlay({ restoreFocus: false });
      if (this.callbacks.onReturnToTitle) this.safeCall(this.callbacks.onReturnToTitle);
    });
    const travel = el.querySelector<HTMLButtonElement>('[data-testid="garage-fast-travel"]');
    travel?.addEventListener('click', () => {
      this.playCue('ui_select');
      this.closeOverlay({ restoreFocus: false });
      if (this.callbacks.onFastTravelGarage) this.safeCall(this.callbacks.onFastTravelGarage);
    });
  }

  private garageHubHtml(
    view: OperationProgressionView | null,
    lv: number,
    ownedCount: number,
    totalUpgrades: number,
  ): string {
    const installed = totalUpgrades > 0 ? Math.round((ownedCount / totalUpgrades) * 100) : 0;
    const heroTitle = view ? `GARAGE EVOLUTION · LEVEL ${lv}` : `HOME BASE · LEVEL ${lv}`;
    const heroSmall = view
      ? `${ownedCount}/${totalUpgrades} UPGRADES INSTALLED · ${view.ownedWeapons ?? 0}/${view.totalWeapons ?? 0} WEAPONS · ${view.ownedComponents ?? 0}/${view.totalComponents ?? 0} PARTS`
      : 'STATIONS ONLINE · PROGRESSION FEEDS IN WHEN THE SAVE LOADS';
    const stations = garageStations()
      .map((st) => {
        const meta = GARAGE_STATION_META[st.id];
        const status = this.stationStatus[st.id];
        const iconName = stationIconName(st.icon);
        const iconHtml = iconName === 'eagle' ? eagleEmblemSvg() : uiIconSvg(iconName);
        const buttonTestId = st.id === 'workbench' ? 'garage-open-workbench' : `garage-station-${st.id}`;
        return (
          `<article class="ok-station ok-station--${st.id} ${status ? 'is-active' : ''}" data-station="${st.id}">` +
          `<div class="ok-station__top"><span class="ok-station__kicker">${escapeHtml(meta?.kicker ?? 'STATION')}</span><span class="ok-station__ico" aria-hidden="true">${iconHtml}</span></div>` +
          `<h3>${escapeHtml(meta?.label ?? st.label)}</h3>` +
          `<p>${escapeHtml(meta?.description ?? st.description)}</p>` +
          (status ? `<div class="ok-station__status" role="status">${escapeHtml(status)}</div>` : '') +
          `<div class="ok-station__foot">` +
          `<button type="button" class="ok-btn" data-testid="${buttonTestId}" data-station-action="${st.id}"><span>${escapeHtml(meta?.actionLabel ?? st.actionLabel)}</span>${uiIconSvg('arrow')}</button>` +
          `</div>` +
          `</article>`
        );
      })
      .join('');
    return (
      `<div class="ok-garage-hero">` +
      `<div class="ok-garage-hero__lv">` +
      `<span class="ok-garage-hero__badge" aria-hidden="true"><span>LV</span><b>${lv}</b></span>` +
      `<div class="ok-garage-hero__lvtxt">` +
      `<strong>${escapeHtml(heroTitle)}</strong>` +
      `<small>${escapeHtml(heroSmall)}</small>` +
      `<div class="ok-garage-hero__bar" aria-hidden="true"><i style="width:${installed}%"></i></div>` +
      `</div>` +
      `</div>` +
      `<p class="ok-garage-hero__quote">“A shrine to bad decisions and good grip tape. Ten stations, zero permits.”</p>` +
      `</div>` +
      `<div class="ok-stations">${stations}</div>`
    );
  }

  private handleStationAction(id: GarageStationId, btn: HTMLButtonElement): void {
    const meta = GARAGE_STATION_META[id];
    if (!meta) return;
    switch (meta.kind) {
      case 'workbench':
        this.playCue('ui_select');
        this.hideOverlays();
        this.safeCall(() => this.callbacks.onOpenWorkbench());
        return;
      case 'campaign':
        this.playCue('ui_click');
        if (this.callbacks.onOpenCampaign) {
          this.hideOverlays();
          this.safeCall(this.callbacks.onOpenCampaign);
        } else {
          this.showCampaign(this.campaignChapterId ?? undefined, 'ui_open');
        }
        return;
      case 'tab': {
        const tab = meta.tab ?? 'trophies';
        this.garageTab = tab;
        this.playCue('ui_click');
        this.renderGarage(`garage-tab-${tab}`);
        return;
      }
      case 'toast':
      default: {
        let text = meta.toastText ?? `${meta.label}: nothing to report.`;
        if (id === 'mirror') {
          let loadout: string | null | undefined = null;
          try {
            loadout = this.callbacks.getLoadoutSummary?.();
          } catch {
            loadout = null;
          }
          if (loadout) text = `${text} Equipped: ${loadout}`;
        }
        if (id === 'display-wall') {
          const view = this.progression;
          if (view) {
            text = `DISPLAY WALL: ${view.ownedWeapons ?? 0}/${view.totalWeapons ?? 0} weapons and ${view.ownedComponents ?? 0}/${view.totalComponents ?? 0} components mounted. The wall is running out of pegs.`;
          }
        }
        this.stationStatus[id] = text;
        this.playCue('ui_select');
        this.toast(text, 'info', 3.2);
        // Update the card in place (cheap, keeps focus on the station button).
        const card = btn.closest('.ok-station');
        if (card) {
          card.classList.add('is-active');
          let statusEl = card.querySelector<HTMLElement>('.ok-station__status');
          if (!statusEl) {
            statusEl = this.doc.createElement('div');
            statusEl.className = 'ok-station__status';
            statusEl.setAttribute('role', 'status');
            const foot = card.querySelector<HTMLElement>('.ok-station__foot');
            if (foot) card.insertBefore(statusEl, foot);
            else card.appendChild(statusEl);
          }
          statusEl.textContent = text;
        }
      }
    }
  }

  private garageUpgradesHtml(view: OperationProgressionView | null): string {
    if (!view) {
      return (
        `<div class="ok-garage__sectionhead"><div><h3>GARAGE UPGRADES</h3><p>Bolt-ons that turn a hideout into a headquarters.</p></div></div>` +
        `<div class="ok-empty-panel"><b>SUPPLY CLERK IS OUT TO LUNCH</b>Garage upgrades unlock once Operation progression is connected.<br>Then bring Liberty Bucks and a can-do attitude.</div>`
      );
    }
    const upgrades = view.garageUpgrades ?? [];
    const currency = view.mastery?.currency ?? 0;
    // Garage upgrades gate on the skater's level (same rule as progression.purchaseGarageUpgrade).
    const skateLevel = view.mastery?.skateLevel ?? 1;
    const cards = upgrades
      .map((u) => {
        const owned = this.isUpgradeOwned(u, view);
        const levelOk = skateLevel >= (u.requiresLevel ?? 1);
        const afford = currency >= (u.cost ?? 0);
        let label = 'BUY';
        const enabled = !owned && levelOk && afford;
        if (owned) label = 'OWNED';
        else if (!levelOk) label = `LV ${u.requiresLevel} REQUIRED`;
        else if (!afford) label = `NEED $${formatNumber((u.cost ?? 0) - currency)}`;
        const stateCls = owned ? 'is-owned' : levelOk && afford ? 'is-affordable' : 'is-locked';
        const rawIcon = String(u.icon ?? '');
        const iconHtml = rawIcon && /[^\x20-\x7E]/.test(rawIcon)
          ? `<span class="ok-upgrade-card__emoji">${escapeHtml(rawIcon)}</span>`
          : uiIconSvg(stationIconName(rawIcon));
        return (
          `<article class="ok-upgrade-card ${stateCls}" data-upgrade-id="${escapeHtml(u.id)}">` +
          `<span class="ok-upgrade-card__ico" aria-hidden="true">${iconHtml}</span>` +
          `<div class="ok-upgrade-card__txt">` +
          `<h4>${escapeHtml(u.name)}</h4>` +
          `<p>${escapeHtml(u.description)}</p>` +
          `<span class="ok-upgrade-card__effect">${escapeHtml(u.effect ?? '')}</span>` +
          `</div>` +
          `<div class="ok-upgrade-card__buy">` +
          `<span class="ok-upgrade-card__cost">${owned ? 'INSTALLED' : '$' + formatNumber(u.cost ?? 0)}</span>` +
          `<small>REQ SKATE LV ${u.requiresLevel ?? 1} · GARAGE LV ${lvForUpgrades(view)}</small>` +
          `<button type="button" class="ok-btn ok-btn--small" data-testid="garage-upgrade-${escapeHtml(u.id)}" data-garage-buy="${escapeHtml(u.id)}" ${enabled ? '' : 'disabled aria-disabled="true"'}>${escapeHtml(label)}</button>` +
          `</div>` +
          `</article>`
        );
      })
      .join('');
    const body = cards || `<div class="ok-empty-panel"><b>NO UPGRADES IN STOCK</b>The supply depot is suspiciously empty.</div>`;
    return (
      `<div class="ok-garage__sectionhead">` +
      `<div><h3>GARAGE UPGRADES</h3><p>Bolt-ons that turn a hideout into a headquarters. Effects apply instantly and forever.</p></div>` +
      `<span class="ok-garage__wallet">WALLET <b>$${formatNumber(currency)}</b></span>` +
      `</div>` +
      `<div class="ok-upgrades-grid">${body}</div>`
    );
  }

  private garageTrophiesHtml(view: OperationProgressionView | null): string {
    if (!view) {
      return (
        `<div class="ok-garage__sectionhead"><div><h3>TROPHY SHELF</h3><p>Boss badges, laminated mission stamps and a participation ribbon.</p></div></div>` +
        `<div class="ok-empty-panel"><b>THE SHELF IS STILL EMPTY</b>No field record loaded yet. Complete missions to fill this shelf with proof of patriotism.</div>`
      );
    }
    const m = view.mastery;
    const chaptersSorted = [...CHAPTERS].sort((a, b) => a.number - b.number);
    const ratings = ORDERED_MISSIONS.map((mission) => ({
      mission,
      rating: missionRating(view, mission.id),
      completed: isMissionCompleted(view, mission.id),
    }));
    const ratingCount = ratings.filter((r) => r.completed).length;
    const bossCount = chaptersSorted.filter((c) => isBossDefeated(view, c.bossId)).length;
    const nextXp = Math.max(1, view.nextSkateXp || 1);
    const xp = Math.max(0, m.skateXp ?? 0);

    const bossBadges = chaptersSorted
      .map((ch) => {
        const boss = getBoss(ch.bossId);
        const earned = isBossDefeated(view, ch.bossId);
        return (
          `<div class="ok-boss-badge ${earned ? 'is-earned' : ''}" data-boss-badge="${escapeHtml(ch.bossId)}" title="${escapeHtml(earned ? boss?.defeatLine ?? 'Defeated' : 'Not yet defeated')}">` +
          `<span class="ok-boss-badge__ico" aria-hidden="true">${uiIconSvg(earned ? 'trophy' : 'lock')}</span>` +
          `<div class="ok-boss-badge__txt">` +
          `<b>${escapeHtml(boss?.name ?? prettifyId(ch.bossId))}</b>` +
          `<span>CH ${ch.number} · ${earned ? 'DEFEATED' : 'STILL PLOTTING'}</span>` +
          `</div>` +
          `</div>`
        );
      })
      .join('');

    const stamps = ratings
      .map(({ mission, rating, completed }) => {
        const stampColor = rating ? ratingColor(rating) : undefined;
        return (
          `<div class="ok-stamp-cell ${completed ? 'is-done' : ''}" title="${escapeHtml(`${mission.codename} — ${mission.title}`)}">` +
          `<span>${escapeHtml(mission.codename)}</span>` +
          `<b style="${stampColor ? `background:${stampColor}` : ''}">${completed ? escapeHtml(rating ?? '✓') : '–'}</b>` +
          `</div>`
        );
      })
      .join('');

    return (
      `<div class="ok-garage__sectionhead"><div><h3>TROPHIES & PROOF</h3><p>Boss badges, mission stamps and a collection the Pentagon would like back.</p></div></div>` +
      `<div class="ok-trophy-summary">` +
      `<div class="ok-trophy-stat"><span>SKATE PASS</span><b>LV ${Math.max(1, Math.round(m.skateLevel ?? 1))}</b><small>${escapeHtml(String(view.skateTitle || 'SKATER').toUpperCase())} · ${formatNumber(xp)} XP · ${view.nextSkateXp > 0 ? formatNumber(nextXp) + ' TO NEXT LV' : 'MAX LEVEL'}</small></div>` +
      `<div class="ok-trophy-stat"><span>MISSIONS CLEARED</span><b>${ratingCount}/${ORDERED_MISSIONS.length}</b><small>${ratingCount ? 'RATINGS ON FILE' : 'NO DOSSIERS STAMPED'}</small></div>` +
      `<div class="ok-trophy-stat"><span>BOSSES DEFEATED</span><b>${bossCount}/${chaptersSorted.length}</b><small>${bossCount === chaptersSorted.length ? 'ALL THREATS NEUTRALIZED' : 'DEMOCRACY IN PROGRESS'}</small></div>` +
      `<div class="ok-trophy-stat"><span>COLLECTION</span><b>${view.ownedWeapons ?? 0}/${view.totalWeapons ?? 0} · ${view.ownedComponents ?? 0}/${view.totalComponents ?? 0}</b><small>WEAPONS · COMPONENTS</small></div>` +
      `</div>` +
      `<div class="ok-trophy-cols">` +
      `<section class="ok-trophy-panel"><h4>BOSS BADGES</h4><div class="ok-boss-badges">${bossBadges}</div></section>` +
      `<section class="ok-trophy-panel"><h4>MISSION STAMPS</h4><div class="ok-stamp-grid">${stamps}</div></section>` +
      `</div>`
    );
  }

  private garageMusicHtml(): string {
    const current = this.garageReelId ? GARAGE_ITEMS.find((r) => r.id === this.garageReelId) : null;
    const cards = GARAGE_ITEMS.map((reel) => {
      const now = this.garageReelId === reel.id;
      const kindLabel = REEL_KIND_LABEL[reel.kind] ?? reel.kind;
      return (
        `<article class="ok-reel ${now ? 'is-nowplaying' : ''}" data-reel="${escapeHtml(reel.id)}">` +
        `<div class="ok-reel__top">` +
        `<span class="ok-reel__kind ${reel.kind === 'VIDEO' ? 'ok-reel__kind--video' : ''}">${kindLabel === 'TAPE' ? '▣ TAPE' : '▶ VIDEO'}</span>` +
        `<span class="ok-reel__freq">${escapeHtml(reel.freq)}</span>` +
        `</div>` +
        `<h4>${escapeHtml(reel.title)}</h4>` +
        `<p>${escapeHtml(reel.desc)}</p>` +
        (now ? `<div class="ok-reel__now" role="status">${reel.kind === 'TAPE' ? '♪ NOW PLAYING' : '● ON AIR'} — ${escapeHtml(reel.title)}</div>` : '') +
        `<div class="ok-reel__foot">` +
        `<button type="button" class="ok-btn" data-testid="garage-reel-${escapeHtml(reel.id)}" data-reel-id="${escapeHtml(reel.id)}"><span>${now ? 'PLAYING' : escapeHtml(reel.cta)}</span>${uiIconSvg('arrow')}</button>` +
        `<span class="ok-reel__duration">${escapeHtml(reel.duration)}</span>` +
        `</div>` +
        `</article>`
      );
    }).join('');
    return (
      `<div class="ok-garage__sectionhead">` +
      `<div><h3>TAPES & VIDEOS</h3><p>The garage stereo and a CRT that only receives propaganda.</p></div>` +
      `<span class="ok-garage__wallet">${current ? `ON AIR · ${escapeHtml(current.title.toUpperCase())}` : 'PICK A REEL'}</span>` +
      `</div>` +
      `<div class="ok-reels">${cards}</div>`
    );
  }

  private garageMapHtml(view: OperationProgressionView | null): string {
    const chaptersSorted = [...CHAPTERS].sort((a, b) => a.number - b.number);
    const rows = chaptersSorted
      .map((ch) => {
        const comp = this.chapterCompletion(ch.id, view);
        const accent = sanitizeColor(ch.color, '#e5613f');
        const boss = ch.bossId ? getBoss(ch.bossId) : null;
        const defeated = isBossDefeated(view, ch.bossId);
        return (
          `<div class="ok-map-chapter" style="--ok-ch:${accent}">` +
          `<span class="ok-map-chapter__no" aria-hidden="true">${ch.number}</span>` +
          `<div class="ok-map-chapter__txt">` +
          `<b>${escapeHtml(ch.title)}</b>` +
          `<span>${escapeHtml(ch.locationName)} · ${comp.done}/${comp.total} MISSIONS · BOSS: ${escapeHtml(boss?.name ?? prettifyId(ch.bossId))} (${defeated ? 'DOWN' : 'ACTIVE'})</span>` +
          `</div>` +
          `<button type="button" class="ok-btn ok-btn--small" data-testid="garage-map-chapter-${escapeHtml(ch.id)}" data-map-chapter="${escapeHtml(ch.id)}"><span>VIEW</span>${uiIconSvg('arrow')}</button>` +
          `</div>`
        );
      })
      .join('');
    return (
      `<div class="ok-garage__sectionhead">` +
      `<div><h3>OPERATION MAP</h3><p>Five chapters. Pick a front and go make paperwork problems.</p></div>` +
      `<button type="button" class="ok-btn ok-btn--primary" data-testid="garage-open-campaign" data-ok-autofocus><span>OPEN FULL MISSION MAP</span>${uiIconSvg('arrow')}</button>` +
      `</div>` +
      `<div class="ok-map-chapters">${rows || `<div class="ok-empty-panel"><b>MAP REDACTED</b>No chapters on file.</div>`}</div>`
    );
  }

  // =========================================================================
  // HUD construction
  // =========================================================================

  private buildHudHtml(): string {
    const abilities = ABILITY_IDS.map((id) => {
      const meta = abilityMeta(id);
      return (
        `<button type="button" class="ok-ability" data-testid="ability-${id}" data-ability="${id}" style="--ok-ab-color:${meta.color}" aria-label="${escapeHtml(meta.name)} — ${meta.cost} style energy (key ${meta.keyHint})">` +
        `<span class="ok-ability__top"><span class="ok-ability__key">${escapeHtml(meta.keyHint)}</span><span class="ok-ability__cost">${meta.cost}</span></span>` +
        `<span class="ok-ability__icon" aria-hidden="true">${abilityIconSvg(id)}</span>` +
        `<span class="ok-ability__name">${escapeHtml(meta.short)}</span>` +
        `<span class="ok-ability__overlay" data-ref="abilityOverlay-${id}" hidden></span>` +
        `</button>`
      );
    }).join('');

    return (
      `<div class="ok-hud__frame" aria-hidden="true"></div>` +
      `<div class="ok-hud__grain" aria-hidden="true"></div>` +

      // Top-left mission plate
      `<div class="ok-hud__tl">` +
      `<section class="ok-plate" aria-label="Mission status">` +
      `<div class="ok-plate__top"><span class="ok-plate__mode" data-ref="hudMode">OPERATION KICKFLIP</span><span class="ok-plate__stamp" data-ref="hudStamp">CASE FILE</span></div>` +
      `<div class="ok-plate__title" data-ref="hudTitle">STAND BY</div>` +
      `<div class="ok-plate__chapter" data-ref="hudChapter">MARISOL BAY</div>` +
      `<div class="ok-plate__meta">` +
      `<span class="ok-plate__timer" data-ref="hudTimer">${uiIconSvg('clock')}<b data-ref="hudTime">00:00</b></span>` +
      `<span class="ok-plate__timeleft" data-ref="hudTimeLeft" hidden></span>` +
      `<span class="ok-plate__score">SCORE <b data-ref="hudScore">0</b></span>` +
      `<span class="ok-plate__rank" data-ref="hudRank" data-rank="D" aria-label="Style rank">D</span>` +
      `</div>` +
      `<div class="ok-plate__wave" data-ref="hudWave" hidden></div>` +
      `<ul class="ok-plate__objs" data-ref="hudObjectives" aria-label="Objectives"></ul>` +
      `</section>` +
      `</div>` +

      // Top-right weapon card
      `<div class="ok-hud__tr">` +
      `<section class="ok-weapon" data-ref="hudWeapon" aria-label="Equipped weapon" hidden>` +
      `<div class="ok-weapon__art" data-ref="hudWeaponArt" aria-hidden="true"></div>` +
      `<div class="ok-weapon__info">` +
      `<div class="ok-weapon__name" data-ref="hudWeaponName"></div>` +
      `<div class="ok-weapon__chips">` +
      `<span class="ok-chip ok-chip--rarity" data-ref="hudWeaponRarity"></span>` +
      `<span class="ok-chip ok-chip--family" data-ref="hudWeaponFamily"></span>` +
      `<span class="ok-chip ok-chip--element" data-ref="hudWeaponElement"></span>` +
      `</div>` +
      `<div class="ok-weapon__special" data-ref="hudWeaponSpecial"></div>` +
      `</div>` +
      `<div class="ok-weapon__ammo"><span class="ok-weapon__ammo-big" data-ref="hudAmmo">0</span><span class="ok-weapon__ammo-mag">/ <b data-ref="hudMag">0</b></span></div>` +
      `<div class="ok-weapon__reload" data-ref="hudReload" hidden><i data-ref="hudReloadFill"></i><span>RELOADING</span></div>` +
      `<div class="ok-weapon__charge" data-ref="hudCharge" hidden><i data-ref="hudChargeFill"></i><span>CHARGE</span></div>` +
      `<div class="ok-weapon__next" data-ref="hudNextWeapon"></div>` +
      `</section>` +
      `</div>` +

      // Left vitals
      `<div class="ok-hud__left">` +
      `<div class="ok-vitals" data-ref="hudVitals" role="img" aria-label="Health 100 of 100, shield 0">` +
      `<svg class="ok-vitals__svg" viewBox="0 0 88 88" aria-hidden="true">` +
      `<circle class="ok-vitals__track" cx="44" cy="44" r="38"></circle>` +
      `<circle class="ok-vitals__shield" data-ref="hudShieldArc" cx="44" cy="44" r="38"></circle>` +
      `<circle class="ok-vitals__track ok-vitals__track--in" cx="44" cy="44" r="30"></circle>` +
      `<circle class="ok-vitals__health" data-ref="hudHealthArc" cx="44" cy="44" r="30"></circle>` +
      `</svg>` +
      `<div class="ok-vitals__center"><b data-ref="hudHealthNum">100</b><span>HP</span></div>` +
      `<div class="ok-vitals__shieldnum" aria-hidden="true"><i></i><b data-ref="hudShieldNum">0</b> SHIELD</div>` +
      `</div>` +
      `</div>` +

      // Right boss/wave
      `<div class="ok-hud__right">` +
      `<section class="ok-boss" data-ref="hudBoss" aria-label="Boss health" hidden>` +
      `<div class="ok-boss__head"><span class="ok-boss__kicker">TARGET ACQUIRED</span><span class="ok-boss__phase" data-ref="hudBossPhase"></span></div>` +
      `<div class="ok-boss__name" data-ref="hudBossName"></div>` +
      `<div class="ok-boss__title" data-ref="hudBossTitle"></div>` +
      `<div class="ok-boss__bar" data-ref="hudBossBar" role="progressbar" aria-label="Boss health" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"><i data-ref="hudBossFill"></i></div>` +
      `<div class="ok-boss__foot"><span data-ref="hudBossPhaseName"></span><b data-ref="hudBossHp">100%</b></div>` +
      `</section>` +
      `<div class="ok-wavecard" data-ref="hudWaveCard" hidden>` +
      `<span class="ok-wavecard__kicker">WAVE STATUS</span>` +
      `<b class="ok-wavecard__title" data-ref="hudWaveTitle"></b>` +
      `<span class="ok-wavecard__detail" data-ref="hudWaveDetail"></span>` +
      `</div>` +
      `</div>` +

      // Crosshair
      `<div class="ok-hud__crosshair" data-ref="hudCrosshair" aria-hidden="true" hidden></div>` +

      // Combo burst
      `<div class="ok-hud__combo" data-testid="combo-announcement" data-ref="hudCombo" role="status" aria-live="polite" hidden><span class="ok-hud__combo-text" data-ref="hudComboText"></span></div>` +

      // Bottom-centre: radio subtitles (in flow so they never cover the drain warning), style, abilities
      `<div class="ok-hud__bc">` +
      `<div class="ok-hud__radio" data-ref="hudRadio" role="status" aria-live="polite" hidden>` +
      `<div class="ok-hud__radio-speaker" data-ref="hudRadioSpeaker"></div>` +
      `<div class="ok-hud__radio-body"><p data-ref="hudRadioText"></p><span class="ok-hud__radio-time" data-ref="hudRadioTime"></span></div>` +
      `<i class="ok-hud__radio-bar" data-ref="hudRadioBar" aria-hidden="true"></i>` +
      `</div>` +
      `<div class="ok-drain" data-ref="hudDrain" role="status" hidden><span>MOVE TO SURVIVE</span><small>STYLE DRAINING</small></div>` +
      `<div class="ok-style" data-ref="hudStyle">` +
      `<div class="ok-style__top">` +
      `<span class="ok-style__label">STYLE ENERGY</span>` +
      `<span class="ok-style__mult" data-ref="hudMult">×1.0</span>` +
      `<span class="ok-style__heat" aria-hidden="true"><i data-ref="hudHeat"></i></span>` +
      `<span class="ok-style__num"><b data-ref="hudEnergy">0</b><em>/</em><span data-ref="hudEnergyMax">100</span></span>` +
      `<span class="ok-style__rank" data-ref="hudBcRank" data-rank="D" aria-label="Style rank">D</span>` +
      `</div>` +
      `<div class="ok-style__bar" data-ref="hudEnergyBar" role="progressbar" aria-label="Style energy" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i data-ref="hudEnergyFill"></i><span class="ok-style__seg" aria-hidden="true"></span></div>` +
      `</div>` +
      `<div class="ok-abilities" data-ref="hudAbilities" role="group" aria-label="Style abilities">${abilities}</div>` +
      `<div class="ok-hud__hint" data-ref="hudHint" role="status" hidden></div>` +
      `</div>` +

      // Controls legend
      `<div class="ok-hud__controls" aria-hidden="true"><kbd>1-5</kbd> ABILITIES · <kbd>LMB</kbd> FIRE · <kbd>R</kbd> RELOAD · <kbd>H</kbd> GARAGE</div>`
    );
  }

  private bindHudEvents(): void {
    const abilities = this.refs.hudAbilities;
    abilities?.addEventListener('click', (ev) => {
      const target = ev.target;
      if (!isElement(target)) return;
      const btn = target.closest<HTMLElement>('[data-ability]');
      if (!btn || !abilities.contains(btn)) return;
      const id = btn.getAttribute('data-ability') as AbilityId | null;
      if (!id) return;
      this.activateAbility(id);
    });
  }

  private activateAbility(id: AbilityId): void {
    if (this.disposed) return;
    let handled = false;
    if (this.callbacks.onActivateAbility) {
      handled = true;
      this.safeCall(() => this.callbacks.onActivateAbility?.(id));
    }
    try {
      const Ctor = (this.win as unknown as { CustomEvent?: typeof CustomEvent }).CustomEvent;
      if (typeof Ctor === 'function') {
        this.el.dispatchEvent(new Ctor('operation:activate-ability', { detail: { id }, bubbles: true, cancelable: true }));
      }
    } catch {
      /* CustomEvent unavailable */
    }
    if (!handled) this.playCue('ui_click');
  }

  // =========================================================================
  // HUD updates
  // =========================================================================

  private syncHudVisibility(): void {
    const show = !this.disposed && this.hudVisible && !!this.lastHud?.active;
    this.hudShown = show;
    if (this.hudEl.hidden === show) {
      this.hudEl.hidden = !show;
      if (show) {
        // Force re-entry of transient HUD pieces.
        this.lastWeaponId = null;
        this.lastComboHidden = true;
        this.lastComboSignature = '';
        this.lastObjectivesSignature = '';
      }
    }
  }

  private updateHud(hud: OperationHudState, opts: OperationUiUpdateOptions | null): void {
    const r = this.refs;
    const mission = hud.mission;
    const mode = hud.mode;

    // --- Frame tint classes -------------------------------------------------
    this.setClass(this.hudEl, 'is-slowmo', hud.timeScale < 0.85);
    this.setClass(this.hudEl, 'is-overdrive', hud.overdrive > 0.05);
    this.setClass(this.hudEl, 'is-eagle', hud.eagleVision === true);
    this.setClass(this.hudEl, 'is-gravity', hud.gravityMul < 0.85 || hud.gravityMul > 1.15);
    this.setClass(this.hudEl, 'is-trick-or-die', mode === 'trick-or-die');
    this.setClass(this.hudEl, 'is-sandbox', hud.sandbox === true);

    // --- Mission plate ------------------------------------------------------
    const plate = modeMissionPlate(mode, mission?.missionTitle, OPERATION_MODES);
    this.setText(r.hudMode, plate.mode);
    this.setText(r.hudTitle, plate.title);
    const stamp = (mission?.stamp || (hud.sandbox ? 'UNLIMITED EXPERIMENTS' : 'OPEN SESSION')).toUpperCase();
    this.setText(r.hudStamp, stamp);
    const chapterFallback =
      mode === 'freedom-run'
        ? 'ENDLESS DOWNHILL ARCADE'
        : mode === 'last-board-standing'
          ? 'WAVE SURVIVAL · HOLD THE LINE'
          : mode === 'trick-or-die'
            ? 'STYLE IS LIFE · KEEP MOVING'
            : mode === 'sandbox'
              ? 'LAB RAT DIVISION'
              : 'MARISOL BAY';
    this.setText(r.hudChapter, (mission?.chapterTitle || chapterFallback).toUpperCase());

    const time = timerReadout(mission?.timeSeconds ?? 0, mission?.timeLimit ?? null);
    this.setText(r.hudTime, formatTime(mission?.timeSeconds ?? 0));
    this.setClass(r.hudTimer, 'is-urgent', time.urgent || time.overtime);
    const leftText = time.remainingText ? (time.overtime ? `OT ${time.remainingText}` : `−${time.remainingText}`) : '';
    this.setText(r.hudTimeLeft, leftText);
    this.setHidden(r.hudTimeLeft, !time.remainingText);
    this.setClass(r.hudTimeLeft, 'is-overtime', time.overtime);
    this.setText(r.hudScore, formatScore(mission?.score ?? 0));

    const rank = liveStyleRank(hud.style);
    this.setText(r.hudRank, rank);
    this.setAttr(r.hudRank, 'data-rank', rank);
    this.setStyle(r.hudRank, '--ok-rank-color', ratingColor(rank));

    const wave = waveSummary(mission);
    if (wave) {
      this.setHtml(r.hudWave, `<b>${escapeHtml(wave.title)}</b><span>${escapeHtml(wave.detail)}</span>`);
      this.setHidden(r.hudWave, false);
    } else {
      this.setHidden(r.hudWave, true);
    }

    // Objectives
    const objectives = mission?.objectives ?? [];
    const objSig = objectives
      .map((o) => `${o.id}|${o.label}|${o.progress}|${o.target}|${o.completed ? 1 : 0}|${o.optional ? 1 : 0}`)
      .join('~');
    if (objSig !== this.lastObjectivesSignature) {
      this.lastObjectivesSignature = objSig;
      if (objectives.length) {
        r.hudObjectives.innerHTML = objectives
          .map((o) => {
            const pct = objectivePercent(o.progress, o.target);
            const cls = `ok-plate__obj ${o.completed ? 'is-done' : ''} ${o.optional ? 'is-optional' : ''}`;
            return (
              `<li class="${cls}" data-objective-id="${escapeHtml(o.id)}">` +
              `<span class="ok-plate__obj-check" aria-hidden="true">${uiIconSvg('check')}</span>` +
              `<span class="ok-plate__obj-label">${escapeHtml(o.label)}</span>` +
              `<span class="ok-plate__obj-val">${escapeHtml(objectiveProgressText(o))}</span>` +
              `<span class="ok-plate__obj-track" aria-hidden="true"><i style="width:${pct}%"></i></span>` +
              `</li>`
            );
          })
          .join('');
      } else {
        r.hudObjectives.innerHTML = '';
      }
    }
    this.setHidden(r.hudObjectives, objectives.length === 0);

    // --- Weapon card --------------------------------------------------------
    const weapon = hud.weapon;
    if (weapon) {
      this.setHidden(r.hudWeapon, false);
      this.updateWeapon(weapon, opts);
    } else {
      this.setHidden(r.hudWeapon, true);
      this.setHidden(r.hudCrosshair, true);
      this.lastWeaponId = null;
    }

    // --- Vitals -------------------------------------------------------------
    const maxHp = Math.max(1, Number.isFinite(hud.playerMaxHealth) ? hud.playerMaxHealth : 100);
    const hp = clamp(Number.isFinite(hud.playerHealth) ? hud.playerHealth : 0, 0, maxHp);
    const shield = Math.max(0, Number.isFinite(hud.shield) ? hud.shield : 0);
    const hpPct = healthPercent(hp, maxHp);
    const hpRounded = Math.round(hp);
    const shieldRounded = Math.round(shield);
    this.setText(r.hudHealthNum, String(hpRounded));
    this.setText(r.hudShieldNum, String(shieldRounded));
    this.setStyle(r.hudHealthArc, 'stroke-dashoffset', (188.5 * (1 - hpPct / 100)).toFixed(2));
    const shieldFrac = clamp01(shield / 100);
    this.setStyle(r.hudShieldArc, 'stroke-dashoffset', (238.76 * (1 - shieldFrac)).toFixed(2));
    this.setClass(r.hudVitals, 'is-low', hpPct <= 30 && hp > 0);
    this.setClass(r.hudVitals, 'is-shielded', shield > 0);
    this.setAttr(r.hudVitals, 'aria-label', `Health ${hpRounded} of ${Math.round(maxHp)}, shield ${shieldRounded}`);

    // --- Right: boss / wave -------------------------------------------------
    const boss = mission?.boss ?? null;
    if (boss && (boss.maxHealth > 0 || boss.health > 0)) {
      this.setHidden(r.hudBoss, false);
      this.setHidden(r.hudWaveCard, true);
      const bossPct = bossHealthPercent(boss);
      // EnemyHud reports a 1-based phase number; treat 0/absent as phase 1.
      this.setText(r.hudBossPhase, `PHASE ${Math.max(1, Math.floor(Number(boss.phase) || 1))}`);
      this.setText(r.hudBossName, (boss.name || 'BOSS').toUpperCase());
      this.setText(r.hudBossTitle, (boss.title || 'ARMORED MENACE').toUpperCase());
      this.setStyle(r.hudBossFill, 'width', `${bossPct}%`);
      this.setAttr(r.hudBossBar, 'aria-valuenow', String(bossPct));
      this.setText(r.hudBossPhaseName, (boss.phaseName || 'FINAL STAND').toUpperCase());
      this.setText(r.hudBossHp, `${bossPct}%`);
    } else {
      this.setHidden(r.hudBoss, true);
      if (wave) {
        this.setHidden(r.hudWaveCard, false);
        this.setText(r.hudWaveTitle, wave.title);
        this.setText(r.hudWaveDetail, wave.detail);
      } else {
        this.setHidden(r.hudWaveCard, true);
      }
    }

    // --- Radio subtitles ----------------------------------------------------
    const radio = formatRadio(mission?.radio ?? null);
    if (radio) {
      this.setHidden(r.hudRadio, false);
      this.setText(r.hudRadioSpeaker, radio.speaker);
      this.setText(r.hudRadioText, radio.text);
      this.setText(r.hudRadioTime, `RADIO · ${radio.remaining} LEFT`);
      this.setStyle(r.hudRadioBar, 'transform', `scaleX(${clamp01(radio.progress / 100).toFixed(2)})`);
    } else {
      this.setHidden(r.hudRadio, true);
    }

    // --- Combo announcement -------------------------------------------------
    const combo = mission?.comboAnnouncement ?? null;
    if (combo && combo.text && combo.remaining > 0) {
      const tier = clamp(Math.floor(combo.tier || 1), 1, 5);
      const sig = `${combo.text}|${tier}`;
      const wasHidden = this.lastComboHidden || this.lastComboSignature !== sig;
      if (wasHidden) {
        this.lastComboSignature = sig;
        this.lastComboHidden = false;
        r.hudComboText.textContent = combo.text.toUpperCase();
        r.hudCombo.setAttribute('data-tier', String(tier));
        r.hudCombo.classList.remove('is-animating');
        void r.hudCombo.offsetWidth;
        r.hudCombo.classList.add('is-animating');
      }
      this.setHidden(r.hudCombo, false);
    } else {
      if (!this.lastComboHidden) {
        this.lastComboHidden = true;
        this.lastComboSignature = '';
        r.hudCombo.classList.remove('is-animating');
      }
      this.setHidden(r.hudCombo, true);
    }

    // --- Style energy -------------------------------------------------------
    const style = hud.style;
    const energy = Math.max(0, Math.round(Number.isFinite(style?.energy) ? style.energy : 0));
    const maxEnergy = Math.max(1, Math.round(Number.isFinite(style?.maxEnergy) ? style.maxEnergy : 100));
    const energyPct = styleEnergyPercent(style);
    const mult = Number.isFinite(style?.multiplier) ? Number(style.multiplier) : 1;
    const heatPct = formatHeatPercent(style?.heat ?? 0);
    this.setText(r.hudEnergy, formatStyleEnergy(style));
    this.setText(r.hudEnergyMax, formatStyleEnergyMax(style));
    this.setText(r.hudMult, formatMultiplier(mult));
    this.setStyle(r.hudHeat, 'width', `${heatPct}%`);
    this.setStyle(r.hudEnergyFill, 'width', `${energyPct}%`);
    this.setAttr(r.hudEnergyBar, 'aria-valuemax', String(maxEnergy));
    this.setAttr(r.hudEnergyBar, 'aria-valuenow', String(Math.min(energy, maxEnergy)));
    this.setText(r.hudBcRank, rank);
    this.setAttr(r.hudBcRank, 'data-rank', rank);
    this.setStyle(r.hudBcRank, '--ok-rank-color', ratingColor(rank));
    const hot = (style?.heat ?? 0) >= 0.75 || mult >= 3;
    this.setClass(r.hudStyle, 'is-hot', hot);
    this.setClass(r.hudStyle, 'is-empty', energy <= 0);
    this.setHidden(r.hudDrain, !isStyleDrainWarning(mode, style));

    // --- Ability bar --------------------------------------------------------
    this.updateAbilities(hud, opts);

    // --- Hint ---------------------------------------------------------------
    const hint = (hud.hint ?? '').trim();
    this.setText(r.hudHint, hint);
    this.setHidden(r.hudHint, !hint);
  }

  private updateWeapon(weapon: WeaponHudState, opts: OperationUiUpdateOptions | null): void {
    const r = this.refs;
    const el = r.hudWeapon;
    const weaponId = weapon.weaponId || weapon.weaponName || 'weapon';
    const switched = this.lastWeaponId !== null && this.lastWeaponId !== weaponId;
    if (this.lastWeaponId !== weaponId) {
      this.lastWeaponId = weaponId;
      const artSig = `${weaponId}|${weapon.appearance?.primary ?? ''}|${weapon.appearance?.secondary ?? ''}|${weapon.appearance?.accent ?? ''}|${weapon.appearance?.emissive ?? ''}|${weapon.rarity ?? ''}`;
      this.setHtml(r.hudWeaponArt, weaponThumbnailSvg(weapon), `art|${artSig}`);
      this.setHtml(r.hudCrosshair, crosshairSvg(weapon), `xh|${weapon.family ?? ''}|${weapon.weaponId ?? ''}`);
      this.setHidden(r.hudCrosshair, false);
      // Rarity class + chip
      const rarity = weapon.rarity ?? 'common';
      const rarityClasses = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'unconstitutionally-powerful'];
      for (const rc of rarityClasses) this.setClass(el, `is-rarity-${rc}`, rc === rarity);
      this.setAttr(el, 'data-rarity', rarity);
      this.setText(r.hudWeaponRarity, rarityLabel(rarity));
      this.setStyle(r.hudWeaponRarity, '--ok-chip-color', rarityColor(rarity));
      this.setText(r.hudWeaponFamily, weaponFamilyLabel(weapon.family));
      this.setText(r.hudWeaponElement, elementLabel(weapon.element));
      this.setStyle(r.hudWeaponElement, '--ok-chip-color', elementColor(weapon.element));
      const special = prettifyId(weapon.special).toUpperCase();
      const fire = fireModeLabel(weapon.fireMode);
      this.setText(r.hudWeaponSpecial, special ? `${fire} · ${special}` : fire);
      if (switched) {
        el.classList.remove('is-switching');
        void el.offsetWidth;
        el.classList.add('is-switching');
        if (this.weaponAnimTimer !== null) {
          try {
            this.win.clearTimeout(this.weaponAnimTimer);
          } catch {
            /* ignore */
          }
          this.timers.delete(this.weaponAnimTimer);
        }
        this.weaponAnimTimer = this.setTimer(() => {
          el.classList.remove('is-switching');
          this.weaponAnimTimer = null;
        }, 420);
      }
    }

    this.setText(r.hudWeaponName, (weapon.weaponName || 'WEAPON').toUpperCase());

    // Ammo
    const ammo = weaponAmmoDisplay(weapon);
    this.setText(r.hudAmmo, ammo.ammoText);
    this.setText(r.hudMag, ammo.magText);
    this.setClass(el, 'is-low-ammo', ammo.low && !weapon.reloading);

    // Reload bar
    const reloading = weapon.reloading === true;
    const reloadProgress = clamp01(
      Number.isFinite(opts?.reloadProgress) && opts?.reloadProgress !== undefined && opts.reloadProgress > 0
        ? Number(opts.reloadProgress)
        : Number.isFinite(weapon.reloadProgress)
          ? weapon.reloadProgress
          : 0,
    );
    this.setHidden(r.hudReload, !reloading);
    this.setStyle(r.hudReloadFill, 'width', reloading ? `${Math.round(reloadProgress * 100)}%` : '0%');

    // Charge bar
    const charge = clamp01(Number.isFinite(weapon.charge) ? weapon.charge : 0);
    const showCharge = charge > 0.005 || weapon.fireMode === 'charge' || weapon.fireMode === 'continuous';
    this.setHidden(r.hudCharge, !showCharge);
    this.setStyle(r.hudChargeFill, 'width', `${Math.round(charge * 100)}%`);

    // Next weapon hint
    const nextName = (weapon.nextWeaponName || '').trim();
    this.setHtml(
      r.hudNextWeapon,
      nextName ? `NEXT ▸ <b>${escapeHtml(nextName.toUpperCase())}</b>` : 'LAST WEAPON IN THE RACK',
    );
  }

  private updateAbilities(hud: OperationHudState, opts: OperationUiUpdateOptions | null): void {
    const r = this.refs;
    const container = r.hudAbilities;
    if (!container) return;
    const live = Array.isArray(opts?.abilities) ? opts?.abilities ?? null : null;
    const liveMap = new Map<AbilityId, OperationUiAbilityState>();
    if (live) {
      for (const item of live) {
        if (item && item.id) liveMap.set(item.id, item);
      }
    }
    const style = hud.style;
    const energy = style?.energy ?? 0;

    for (const id of ABILITY_IDS) {
      const meta = abilityMeta(id);
      const btn = container.querySelector<HTMLButtonElement>(`[data-ability="${id}"]`);
      if (!btn) continue;
      const overlay = this.refs[`abilityOverlay-${id}`];
      const state = liveMap.get(id);
      const activeRemaining = state
        ? Math.max(0, Number(state.activeRemaining ?? 0))
        : Math.max(0, Number(style?.active?.[id] ?? 0));
      const cooldownRemaining = state
        ? activeRemaining > 0
          ? 0
          : Math.max(0, Number(state.cooldownRemaining ?? 0))
        : Math.max(0, Number(style?.cooldowns?.[id] ?? 0));
      const isActive = activeRemaining > 0;
      const isCooling = !isActive && cooldownRemaining > 0;
      const affordable = state ? state.affordable !== false : energy >= meta.cost;
      const ready = !isActive && !isCooling && affordable;

      this.setClass(btn, 'is-active', isActive);
      this.setClass(btn, 'is-cooling', isCooling);
      this.setClass(btn, 'is-unaffordable', !affordable);

      let overlayState = 'ready';
      if (isActive) {
        overlayState = `active|${activeRemaining.toFixed(1)}`;
      } else if (isCooling) {
        overlayState = `cool|${Math.ceil(cooldownRemaining)}`;
      }
      if (overlay) {
        if (isActive) {
          this.setHtml(overlay, `<b>${activeRemaining.toFixed(1)}s</b>`, `ov|${overlayState}`);
          this.setHidden(overlay, false);
        } else if (isCooling) {
          this.setHtml(overlay, `<b>${Math.ceil(cooldownRemaining)}</b><span>COOLDOWN</span>`, `ov|${overlayState}`);
          this.setHidden(overlay, false);
        } else {
          this.setHidden(overlay, true);
        }
      }
      const aria = `${meta.name} — ${meta.cost} style energy (key ${meta.keyHint})${isActive ? ' — ACTIVE' : isCooling ? ' — COOLDOWN' : ready ? ' — READY' : ' — NOT ENOUGH STYLE'}`;
      this.setAttr(btn, 'aria-label', aria);
    }
  }

  // =========================================================================
  // Memoized DOM writers
  // =========================================================================

  private memo(el: Element | null | undefined, key: string, value: string, apply: () => void): void {
    if (!el) return;
    let rec = this.memoMap.get(el);
    if (!rec) {
      rec = {};
      this.memoMap.set(el, rec);
    }
    if (rec[key] === value) return;
    rec[key] = value;
    apply();
  }

  private setText(el: Element | null | undefined, text: string): void {
    this.memo(el, 'text', text, () => {
      if (el) el.textContent = text;
    });
  }

  private setHtml(el: Element | null | undefined, html: string, keySuffix?: string): void {
    this.memo(el, keySuffix ? `html|${keySuffix}` : 'html', html, () => {
      if (el) el.innerHTML = html;
    });
  }

  private setClass(el: Element | null | undefined, cls: string, on: boolean): void {
    this.memo(el, `class:${cls}`, on ? '1' : '0', () => {
      if (el) el.classList.toggle(cls, on);
    });
  }

  private setStyle(el: HTMLElement | null | undefined, prop: string, value: string): void {
    this.memo(el, `style:${prop}`, value, () => {
      if (el) el.style.setProperty(prop, value);
    });
  }

  private setAttr(el: Element | null | undefined, name: string, value: string): void {
    this.memo(el, `attr:${name}`, value, () => {
      if (el) el.setAttribute(name, value);
    });
  }

  private setHidden(el: HTMLElement | null | undefined, hidden: boolean): void {
    this.memo(el, 'hidden', hidden ? '1' : '0', () => {
      if (el) el.hidden = hidden;
    });
  }

  // =========================================================================
  // Misc helpers
  // =========================================================================

  private playCue(cue: string, intensity?: number): void {
    try {
      if (intensity === undefined) this.host.playCue(cue);
      else this.host.playCue(cue, intensity);
    } catch {
      /* audio is best-effort */
    }
  }

  private safeCall(fn: (() => void) | null | undefined): void {
    if (typeof fn !== 'function') return;
    try {
      fn();
    } catch (err) {
      // Never let a host callback crash the overlay lifecycle.
      try {
        console.warn('[operation-ui] callback failed', err);
      } catch {
        /* ignore */
      }
    }
  }

  private setTimer(fn: () => void, ms: number): number {
    const id = this.win.setTimeout(() => {
      this.timers.delete(id);
      if (!this.disposed) fn();
    }, Math.max(0, ms));
    this.timers.add(id);
    return id;
  }

  private clearTransition(): void {
    if (this.transitionTimer !== null) {
      try {
        this.win.clearTimeout(this.transitionTimer);
      } catch {
        /* ignore */
      }
      this.timers.delete(this.transitionTimer);
      this.transitionTimer = null;
    }
    if (this.transitionEl) {
      this.transitionEl.remove();
      this.transitionEl = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Module-private mission helpers (pure)
// ---------------------------------------------------------------------------

function chapterIdMissionCount(chapterId: string): number {
  const chapter = CHAPTERS.find((c) => c.id === chapterId);
  return chapter ? chapter.missionIds.length : 0;
}

function chapterCompletionCounts(mission: MissionDefinition): { required: number; optional: number } {
  return {
    required: mission.objectives?.length ?? 0,
    optional: mission.optionalObjectives?.length ?? 0,
  };
}

function lvForUpgrades(view: OperationProgressionView | null): number {
  return Math.max(1, Math.round(view?.mastery?.garageLevel ?? 1));
}
