import type {
  GameSettings,
  HudChallengeState,
  HudState,
  HudTutorialState,
  MovementMode,
  UiBridge,
} from '../../contracts';
import { INTERACTION, SCORING } from '../../config/tuning';
import {
  challengeKindLabel,
  clamp,
  formatBalanceKind,
  formatChallengeProgress,
  formatComboPhase,
  formatCountdown,
  formatDistrictName,
  formatMode,
  formatMultiplier,
  formatScore,
  formatSignedScore,
  formatSpeed,
  formatStance,
  formatSurface,
  formatTrickQuality,
  progressFraction,
} from '../format';
import { forceReflow, h, setAttr, setClass, setHidden, setStyle, setText } from '../dom';
import { ICONS } from '../icons';
import { ReplayOverlay } from './ReplayOverlay';

const RING_R = 15;
const RING_C = 2 * Math.PI * RING_R;
const MAX_MARKERS = Math.max(1, INTERACTION.markerMaxCount);

type BurstKind = 'bank' | 'bail' | 'lost';

/**
 * In-game HUD. Built once, updated incrementally from `update(dt, hud)`:
 * text nodes only change when values change; transient feedback (bank bursts,
 * bails, trick pops, challenge banners) is driven by state transitions.
 */
export class Hud {
  readonly el: HTMLElement;
  private readonly replay: ReplayOverlay;

  // Top-left
  private readonly scoreEl: HTMLElement;
  private readonly bestComboEl: HTMLElement;
  // Top-right
  private readonly districtNameEl: HTMLElement;
  private readonly levelStampEl: HTMLElement;
  private readonly levelTitleEl: HTMLElement;
  private readonly levelFillEl: HTMLElement;
  private readonly challengeEl: HTMLElement;
  private readonly challengeKindEl: HTMLElement;
  private readonly challengeNameEl: HTMLElement;
  private readonly challengeTimeEl: HTMLElement;
  private readonly challengeFillEl: HTMLElement;
  private readonly challengeProgressEl: HTMLElement;
  private readonly challengeCancelEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly collectEl: HTMLElement;
  // Bottom-left
  private readonly markersEl: HTMLElement;
  private readonly pinsEl: HTMLElement;
  private readonly pinCountEl: HTMLElement;
  private readonly markerActiveEl: HTMLElement;
  private readonly feedEl: HTMLElement;
  // Bottom-centre
  private readonly trickEl: HTMLElement;
  private readonly trickNameEl: HTMLElement;
  private readonly trickQualityEl: HTMLElement;
  private readonly trickRingEl: SVGCircleElement;
  private readonly burstEl: HTMLElement;
  private readonly burstMainEl: HTMLElement;
  private readonly burstTagEl: HTMLElement;
  private readonly burstSubEl: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly comboPhaseEl: HTMLElement;
  private readonly comboTimerEl: HTMLElement;
  private readonly comboPtsEl: HTMLElement;
  private readonly comboMultEl: HTMLElement;
  private readonly comboEntriesEl: HTMLElement;
  private readonly balanceEl: HTMLElement;
  private readonly balanceKindEl: HTMLElement;
  private readonly balanceStateEl: HTMLElement;
  private readonly balanceBallEl: HTMLElement;
  private readonly chargeEl: HTMLElement;
  private readonly chargePctEl: HTMLElement;
  private readonly chargeFillEl: HTMLElement;
  // Bottom-right
  private readonly speedNumEl: HTMLElement;
  private readonly speedUnitEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  // Tutorial / hint / banner / flash
  private readonly tutorialEl: HTMLElement;
  private readonly tutorialKickerEl: HTMLElement;
  private readonly tutorialTitleEl: HTMLElement;
  private readonly tutorialTextEl: HTMLElement;
  private readonly tutorialDotsEl: HTMLElement;
  private readonly hintEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bannerNameEl: HTMLElement;
  private readonly bannerXpEl: HTMLElement;
  private readonly flashEl: HTMLElement;

  private readonly timers = new Map<string, number>();

  // Cached settings
  private settings: Readonly<GameSettings> | null = null;
  private units: 'metric' | 'imperial' = 'metric';
  private showFps = false;
  private showHints = true;

  // Visibility
  private visible = false;

  // Transition tracking
  private prevScore = 0;
  private prevComboActive = false;
  private prevMultiplier = 1;
  private prevComboScore = 0;
  private prevMode: MovementMode = 'ground';
  private prevChallengeId: string | null = null;
  private prevChallengeCompleted = false;
  private prevChallengeSnap: HudChallengeState | null = null;
  private readonly completedBannersShown = new Set<string>();
  private bannerVisible = false;

  // Count-up
  private displayScore = 0;

  // Cached signatures / incremental state
  private entriesSig = '';
  private feedSig = '';
  private seenFeedKeys = new Set<string>();
  private markersSig = '';
  private tutorialSig = '';
  private lastPlacedLabel: string | null = null;
  private lastTrickName: string | null = null;
  private lastRingOffset = -1;
  private lastChargePct = -1;
  private lastBalancePct = -1;
  private lastTimerFrac = -1;
  private lastChallengeFill = -1;
  private lastLevelFill = -1;
  private lastMultText = '';
  private lastSpeedText = '';
  private lastFpsText = '';
  private lastBalanceDanger = false;

  constructor(
    bridge: UiBridge,
    private readonly resolveChallengeXp: (id: string) => number | null,
    private readonly onBannerChange?: (visible: boolean) => void,
  ) {
    this.replay = new ReplayOverlay(bridge);

    // --- top-left -----------------------------------------------------------
    this.scoreEl = h('span', { class: 'hud-score', testid: 'hud-score', text: '0' });
    this.bestComboEl = h('b', { class: 'hud-score-card__val', text: '0' });
    const topLeft = h(
      'section',
      { class: 'hud-tl', attrs: { 'aria-label': 'Score' } },
      h(
        'div',
        { class: 'hud-brand', attrs: { 'aria-label': 'GRIPTAPE' } },
        h('span', { class: 'hud-brand__mark', html: ICONS.bolt, attrs: { 'aria-hidden': 'true' } }),
        h('span', { text: 'GRIPTAPE' }),
      ),
      h(
        'div',
        { class: 'hud-score-card' },
        h('span', { class: 'hud-score-card__kicker', text: 'RUN SCORE' }),
        this.scoreEl,
        h(
          'div',
          { class: 'hud-score-card__row' },
          h('span', { class: 'hud-score-card__label', text: 'BEST COMBO' }),
          this.bestComboEl,
        ),
      ),
    );

    // --- top-right ----------------------------------------------------------
    this.districtNameEl = h('span', { class: 'hud-district__name', text: '' });
    this.levelStampEl = h('span', { class: 'hud-level__stamp', text: 'LV 1' });
    this.levelTitleEl = h('span', { class: 'hud-level__title', text: '' });
    this.levelFillEl = h('i', { attrs: { 'aria-hidden': 'true' } });
    const districtCard = h(
      'div',
      { class: 'hud-district' },
      h('span', { class: 'hud-district__kicker', text: 'MARISOL BAY · GOLDEN HOUR' }),
      this.districtNameEl,
      h(
        'div',
        { class: 'hud-level' },
        this.levelStampEl,
        h('div', { class: 'hud-level__mid' }, this.levelTitleEl, h('div', { class: 'hud-level__bar' }, this.levelFillEl)),
      ),
    );

    this.challengeKindEl = h('span', { class: 'hud-challenge__kind', text: 'SCORE' });
    this.challengeNameEl = h('span', { class: 'hud-challenge__name', text: '' });
    this.challengeTimeEl = h('span', { class: 'hud-challenge__time', text: '' });
    this.challengeFillEl = h('i', { attrs: { 'aria-hidden': 'true' } });
    this.challengeProgressEl = h('span', { class: 'hud-challenge__prog', text: '' });
    this.challengeCancelEl = h('span', { class: 'hud-challenge__cancel', text: 'TAB · CANCEL' });
    this.challengeEl = h(
      'article',
      { class: 'hud-challenge', testid: 'hud-challenge', attrs: { 'aria-live': 'off' } },
      h('span', { class: 'tape-chip hud-challenge__tape', attrs: { 'aria-hidden': 'true' } }),
      h(
        'div',
        { class: 'hud-challenge__head' },
        this.challengeKindEl,
        this.challengeNameEl,
        this.challengeTimeEl,
      ),
      h('div', { class: 'hud-challenge__bar' }, this.challengeFillEl),
      h('div', { class: 'hud-challenge__meta' }, this.challengeProgressEl, this.challengeCancelEl),
    );
    this.challengeEl.hidden = true;

    this.fpsEl = h('span', { class: 'hud-chip hud-fps', testid: 'hud-fps', text: '60 FPS' });
    this.fpsEl.hidden = true;
    this.collectEl = h('span', { class: 'hud-chip hud-collect', testid: 'hud-collect' },
      h('span', { class: 'hud-chip__icon', html: ICONS.tape, attrs: { 'aria-hidden': 'true' } }),
      h('span', { text: 'TAPES 0/0' }),
    );
    this.collectEl.hidden = true;

    const topRight = h(
      'section',
      { class: 'hud-tr', attrs: { 'aria-label': 'District and challenge' } },
      districtCard,
      this.challengeEl,
      h('div', { class: 'hud-tr__chips' }, this.fpsEl, this.collectEl),
    );

    // --- bottom-left --------------------------------------------------------
    this.pinsEl = h('span', { class: 'hud-markers__pins', attrs: { 'aria-hidden': 'true' } });
    this.pinCountEl = h('span', { class: 'hud-markers__count', text: `0/${MAX_MARKERS}` });
    this.markerActiveEl = h('span', { class: 'hud-markers__active', text: 'NO MARKER SET' });
    this.markersEl = h(
      'div',
      { class: 'hud-markers', testid: 'hud-markers' },
      h(
        'div',
        { class: 'hud-markers__row' },
        h('span', { class: 'hud-markers__label', text: 'SESSION' }),
        this.pinsEl,
        this.pinCountEl,
        this.markerActiveEl,
      ),
      h(
        'div',
        { class: 'hud-markers__hint' },
        h('kbd', { text: 'T' }),
        ' place · ',
        h('kbd', { text: 'R' }),
        ' return',
      ),
    );
    this.feedEl = h('ul', { class: 'hud-feed', testid: 'hud-feed', attrs: { 'aria-label': 'Recent tricks' } });
    this.feedEl.hidden = true;
    const bottomLeft = h('section', { class: 'hud-bl' }, this.markersEl, this.feedEl);

    // --- bottom-centre ------------------------------------------------------
    const ringSvg =
      `<svg class="hud-trick-pop__svg" viewBox="0 0 36 36" aria-hidden="true" focusable="false">` +
      `<circle cx="18" cy="18" r="${RING_R}" class="hud-ring-track"/>` +
      `<circle cx="18" cy="18" r="${RING_R}" class="hud-ring-fill" transform="rotate(-90 18 18)" ` +
      `stroke-dasharray="${RING_C.toFixed(3)}" stroke-dashoffset="${RING_C.toFixed(3)}"/>` +
      `</svg>`;
    this.trickNameEl = h('span', { class: 'hud-trick-pop__name', text: '' });
    this.trickQualityEl = h('span', { class: 'hud-trick-pop__q', text: '' });
    this.trickEl = h(
      'div',
      { class: 'hud-trick-pop', testid: 'hud-trick-pop' },
      h(
        'span',
        { class: 'hud-trick-pop__ring', attrs: { 'aria-hidden': 'true' } },
        h('span', { class: 'hud-trick-pop__ringart', html: ringSvg }),
        h('span', { class: 'hud-trick-pop__ringicon', html: ICONS.flip }),
      ),
      h('span', { class: 'hud-trick-pop__body' }, this.trickNameEl, this.trickQualityEl),
    );
    this.trickEl.hidden = true;
    this.trickRingEl = this.trickEl.querySelector('.hud-ring-fill') as SVGCircleElement;

    this.burstMainEl = h('span', { class: 'hud-burst__main', text: '' });
    this.burstTagEl = h('span', { class: 'hud-burst__tag', text: '' });
    this.burstSubEl = h('div', { class: 'hud-burst__sub', text: '' });
    this.burstEl = h(
      'div',
      { class: 'hud-burst', testid: 'hud-burst', attrs: { role: 'status', 'aria-live': 'polite' } },
      h('div', { class: 'hud-burst__row' }, this.burstMainEl, this.burstTagEl),
      this.burstSubEl,
    );

    this.comboPhaseEl = h('span', { class: 'hud-combo__phase', text: 'COMBO' });
    this.comboTimerEl = h('i', { attrs: { 'aria-hidden': 'true' } });
    this.comboPtsEl = h('span', { class: 'hud-combo__pts', testid: 'hud-combo-points', text: '0' });
    this.comboMultEl = h('span', { class: 'hud-combo__mult', testid: 'hud-combo-mult', text: '×1.0' });
    this.comboEntriesEl = h('div', { class: 'hud-combo__entries', testid: 'hud-combo-entries' });
    this.comboEl = h(
      'div',
      { class: 'hud-combo', testid: 'hud-combo' },
      h('div', { class: 'hud-combo__timer' }, this.comboTimerEl),
      h(
        'div',
        { class: 'hud-combo__head' },
        h('span', { class: 'hud-combo__phasewrap' }, h('span', { class: 'hud-combo__kicker', text: 'COMBO ·' }), this.comboPhaseEl),
        h('div', { class: 'hud-combo__main' }, this.comboPtsEl, this.comboMultEl),
      ),
      this.comboEntriesEl,
    );
    this.comboEl.hidden = true;
    this.lastMultText = '×1.0';

    this.balanceKindEl = h('span', { class: 'hud-balance__kind', text: 'BALANCE' });
    this.balanceStateEl = h('span', { class: 'hud-balance__state', text: 'HOLD IT' });
    this.balanceBallEl = h('span', { class: 'hud-balance__ball', attrs: { 'aria-hidden': 'true' } });
    this.balanceEl = h(
      'div',
      {
        class: 'hud-balance',
        testid: 'hud-balance',
        attrs: { role: 'meter', 'aria-label': 'Balance', 'aria-valuemin': '-1', 'aria-valuemax': '1', 'aria-valuenow': '0' },
      },
      h('div', { class: 'hud-balance__head' }, this.balanceKindEl, this.balanceStateEl),
      h(
        'div',
        { class: 'hud-balance__track' },
        h('span', { class: 'hud-balance__zone hud-balance__zone--mid', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'hud-balance__center', attrs: { 'aria-hidden': 'true' } }),
        this.balanceBallEl,
      ),
    );
    this.balanceEl.hidden = true;

    this.chargePctEl = h('span', { class: 'hud-charge__pct', text: '0%' });
    this.chargeFillEl = h('i', { class: 'hud-charge__fill', attrs: { 'aria-hidden': 'true' } });
    this.chargeEl = h(
      'div',
      { class: 'hud-charge', testid: 'hud-charge' },
      h('div', { class: 'hud-charge__head' }, h('span', { class: 'hud-charge__label', text: 'OLLIE CHARGE' }), this.chargePctEl),
      h(
        'div',
        { class: 'hud-charge__track' },
        this.chargeFillEl,
        h('span', { class: 'hud-charge__mark', style: 'left: 10%', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'hud-charge__mark', style: 'left: 62%', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'hud-charge__mark', style: 'left: 98%', attrs: { 'aria-hidden': 'true' } }),
      ),
    );
    this.chargeEl.hidden = true;

    const bottomCenter = h(
      'section',
      { class: 'hud-bottom-center', attrs: { 'aria-label': 'Combo' } },
      this.trickEl,
      this.burstEl,
      this.comboEl,
      this.balanceEl,
      this.chargeEl,
    );

    // --- bottom-right -------------------------------------------------------
    this.speedNumEl = h('span', { class: 'hud-speed__num', text: '0' });
    this.speedUnitEl = h('span', { class: 'hud-speed__unit', text: 'km/h' });
    this.metaEl = h('span', { class: 'hud-meta', text: '' });
    const bottomRight = h(
      'section',
      { class: 'hud-br', attrs: { 'aria-label': 'Speed' } },
      h(
        'div',
        { class: 'hud-speed-card' },
        h('span', { class: 'hud-speed-card__kicker', text: 'SPEED' }),
        h('div', { class: 'hud-speed', testid: 'hud-speed' }, this.speedNumEl, this.speedUnitEl),
        this.metaEl,
      ),
    );

    // --- tutorial -----------------------------------------------------------
    this.tutorialKickerEl = h('span', { class: 'hud-tutorial__kicker', text: '' });
    this.tutorialTitleEl = h('strong', { class: 'hud-tutorial__title', text: '' });
    this.tutorialTextEl = h('p', { class: 'hud-tutorial__text', text: '' });
    this.tutorialDotsEl = h('div', { class: 'hud-tutorial__dots', attrs: { 'aria-hidden': 'true' } });
    this.tutorialEl = h(
      'aside',
      { class: 'hud-tutorial', testid: 'hud-tutorial', attrs: { 'aria-label': 'Tutorial' } },
      h('span', { class: 'tape-chip hud-tutorial__tape', attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'hud-tutorial__stamp', text: 'NICE ONE!' }),
      this.tutorialKickerEl,
      this.tutorialTitleEl,
      this.tutorialTextEl,
      h(
        'button',
        {
          class: 'hud-tutorial__skip',
          testid: 'btn-skip-tutorial',
          attrs: { type: 'button', 'aria-label': 'Skip tutorial and start free skate' },
          on: { click: () => bridge.startFreeSkate() },
        },
        'SKIP TUTORIAL [BACKSPACE]',
      ),
      this.tutorialDotsEl,
    );
    this.tutorialEl.hidden = true;

    this.hintEl = h('div', { class: 'hud-hint', testid: 'hud-hint' });
    this.hintEl.hidden = true;

    // --- challenge complete banner -------------------------------------------
    this.bannerNameEl = h('strong', { class: 'hud-banner__name', text: '' });
    this.bannerXpEl = h('span', { class: 'hud-banner__xp', text: '' });
    this.bannerEl = h(
      'div',
      { class: 'hud-banner', testid: 'hud-banner', attrs: { role: 'status', 'aria-live': 'polite' } },
      h('span', { class: 'hud-banner__stamp', text: 'CHALLENGE COMPLETE' }),
      this.bannerNameEl,
      this.bannerXpEl,
    );
    this.bannerEl.hidden = true;

    this.flashEl = h('div', { class: 'hud-flash', attrs: { 'aria-hidden': 'true' } });

    this.el = h(
      'div',
      { class: 'gt-hud', testid: 'hud', attrs: { 'aria-label': 'In-game HUD' } },
      topLeft,
      topRight,
      bottomLeft,
      bottomCenter,
      bottomRight,
      this.tutorialEl,
      this.hintEl,
      this.bannerEl,
      this.flashEl,
      this.replay.el,
    );
    this.el.hidden = true;
  }

  // -------------------------------------------------------------------------
  // Visibility / settings
  // -------------------------------------------------------------------------

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    setHidden(this.el, !visible);
  }

  isVisible(): boolean {
    return this.visible;
  }

  setDimmed(dimmed: boolean): void {
    setClass(this.el, 'is-dimmed', dimmed);
  }

  setSettings(settings: Readonly<GameSettings>): void {
    this.settings = settings;
    this.units = settings.units === 'imperial' ? 'imperial' : 'metric';
    this.showFps = !!settings.showFps;
    this.showHints = !!settings.showHints;
    setClass(this.el, 'hide-speed', !settings.showSpeedometer);
    if (!this.showFps) setHidden(this.fpsEl, true);
    if (!this.showHints || !this.hintEl.dataset.text) setHidden(this.hintEl, true);
    else setHidden(this.hintEl, false);
    this.lastSpeedText = '';
  }

  /** Reset transition trackers so resuming play never fires stale popups. */
  resetBaseline(hud: HudState | null): void {
    this.clearTransient();
    if (!hud) {
      this.prevScore = 0;
      this.displayScore = 0;
      this.prevComboActive = false;
      this.prevMultiplier = 1;
      this.prevComboScore = 0;
      this.prevMode = 'ground';
      this.prevChallengeId = null;
      this.prevChallengeCompleted = false;
      this.seenFeedKeys.clear();
      return;
    }
    this.prevScore = Math.max(0, hud.score);
    this.displayScore = this.prevScore;
    this.prevComboActive = !!hud.comboActive;
    this.prevMultiplier = hud.multiplier;
    this.prevComboScore = hud.comboScore;
    this.prevMode = hud.mode;
    this.prevChallengeId = hud.challenge?.id ?? null;
    this.prevChallengeCompleted = !!hud.challenge?.completed;
    this.prevChallengeSnap = hud.challenge ? { ...hud.challenge } : null;
    if (hud.challenge && !hud.challenge.completed) this.completedBannersShown.delete(hud.challenge.id);
    this.seenFeedKeys = new Set((hud.trickFeed ?? []).map((item) => `${item.id}:${item.at}`));
    this.lastPlacedLabel = hud.marker?.placedLabel ?? null;
  }

  private notifyBanner(visible: boolean): void {
    if (this.bannerVisible === visible) return;
    this.bannerVisible = visible;
    try {
      this.onBannerChange?.(visible);
    } catch {
      /* callback is cosmetic (toast offset) */
    }
  }

  private clearTransient(): void {
    for (const key of ['burst', 'banner', 'scoreBump', 'multPop', 'trickPop', 'tutorialStep', 'markersPulse', 'flash']) {
      const id = this.timers.get(key);
      if (id) {
        window.clearTimeout(id);
        this.timers.delete(key);
      }
    }
    this.burstEl.classList.remove('is-show');
    this.bannerEl.classList.remove('is-show');
    setHidden(this.bannerEl, true);
    this.notifyBanner(false);
    this.scoreEl.classList.remove('is-bump');
    this.comboMultEl.classList.remove('is-pop');
    this.trickEl.classList.remove('is-pop');
    this.tutorialEl.classList.remove('is-step-in');
    this.markersEl.classList.remove('is-pulse');
    this.flashEl.classList.remove('is-show');
  }

  private setTimer(key: string, fn: () => void, ms: number): void {
    const existing = this.timers.get(key);
    if (existing) window.clearTimeout(existing);
    const id = window.setTimeout(() => {
      this.timers.delete(key);
      fn();
    }, ms);
    this.timers.set(key, id);
  }

  private retrigger(el: HTMLElement, cls: string, key: string, ms: number): void {
    el.classList.remove(cls);
    forceReflow(el);
    el.classList.add(cls);
    this.setTimer(key, () => el.classList.remove(cls), ms);
  }

  private showBurst(kind: BurstKind, main: string, tag: string, sub: string): void {
    this.burstEl.classList.remove('is-bank', 'is-bail', 'is-lost', 'is-show');
    forceReflow(this.burstEl);
    this.burstEl.classList.add(`is-${kind}`, 'is-show');
    setText(this.burstMainEl, main);
    setText(this.burstTagEl, tag);
    setText(this.burstSubEl, sub);
    this.setTimer('burst', () => this.burstEl.classList.remove('is-show'), 1550);
  }

  private showBanner(name: string, id: string): void {
    const xp = this.resolveChallengeXp(id);
    setText(this.bannerNameEl, name);
    setText(this.bannerXpEl, xp !== null && xp > 0 ? `+${formatScore(xp)} XP` : 'CLEARED');
    this.bannerEl.classList.remove('is-show');
    forceReflow(this.bannerEl);
    setHidden(this.bannerEl, false);
    this.bannerEl.classList.add('is-show');
    this.notifyBanner(true);
    this.setTimer(
      'banner',
      () => {
        this.bannerEl.classList.remove('is-show');
        setHidden(this.bannerEl, true);
        this.notifyBanner(false);
      },
      4900,
    );
  }

  // -------------------------------------------------------------------------
  // Per-frame update
  // -------------------------------------------------------------------------

  update(dt: number, hud: HudState): void {
    if (!this.visible) return;
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);

    // --- replay overlay first (drives layout mode) ---------------------------
    const replayActive = this.replay.update(hud.replay ?? null);
    setClass(this.el, 'is-replay', replayActive);

    // --- transitions (must run before prev* values are overwritten) ---------
    const targetScore = Math.max(0, Number.isFinite(hud.score) ? hud.score : 0);
    const prevScoreBefore = this.prevScore;
    const prevMode = this.prevMode;
    const bailTriggered = hud.mode === 'bail' && prevMode !== 'bail';

    if (bailTriggered) {
      const hadCombo = this.prevComboActive || this.prevComboScore > 0;
      this.showBurst(
        'bail',
        'BAILED!',
        hadCombo ? 'COMBO LOST' : 'SHAKE IT OFF',
        hadCombo ? `−${SCORING.bailPenalty} PTS · RESET TO LAST SAFE SPOT` : 'RESET TO LAST SAFE SPOT',
      );
      this.retrigger(this.flashEl, 'is-show', 'flash', 520);
    }

    if (this.prevComboActive && !hud.comboActive) {
      if (targetScore > prevScoreBefore + 0.5) {
        const banked = targetScore - prevScoreBefore;
        this.showBurst(
          'bank',
          formatSignedScore(banked),
          'BANKED',
          `×${(Math.round(this.prevMultiplier * 10) / 10).toFixed(1)} COMBO · TOTAL ${formatScore(targetScore)}`,
        );
      } else if (!bailTriggered && this.prevComboScore > 0) {
        this.showBurst('lost', 'COMBO LOST', 'NO BANK', `${formatScore(this.prevComboScore)} PTS DROPPED`);
      }
    }

    if (targetScore > prevScoreBefore + 0.5) {
      this.retrigger(this.scoreEl, 'is-bump', 'scoreBump', 320);
    }

    // --- score count-up ------------------------------------------------------
    if (targetScore < this.displayScore || step === 0) {
      this.displayScore = targetScore;
    } else if (targetScore > this.displayScore) {
      const diff = targetScore - this.displayScore;
      this.displayScore += diff * (1 - Math.exp(-11 * step));
      if (targetScore - this.displayScore < 0.6) this.displayScore = targetScore;
    }
    const shownScore = this.displayScore >= targetScore ? targetScore : Math.round(this.displayScore);
    setText(this.scoreEl, formatScore(shownScore));
    setAttr(this.scoreEl, 'data-value', String(Math.round(targetScore)));
    setText(this.bestComboEl, formatScore(hud.bestCombo));

    // --- district / progression ---------------------------------------------
    setText(this.districtNameEl, hud.districtName || formatDistrictName(hud.districtId));
    const prog = hud.progression;
    if (prog) {
      setText(this.levelStampEl, `LV ${Math.max(1, Math.round(prog.level || 1))}`);
      setText(this.levelTitleEl, prog.title || 'SKATER');
      const lp = clamp(prog.progress, 0, 1);
      if (Math.abs(lp - this.lastLevelFill) > 0.004) {
        this.lastLevelFill = lp;
        setStyle(this.levelFillEl, 'transform', `scaleX(${lp.toFixed(3)})`);
      }
    }

    // --- active challenge tracker + completion banner ------------------------
    const cur = hud.challenge ?? null;
    if (cur) {
      if (!cur.completed && cur.active) this.completedBannersShown.delete(cur.id);
      const wasCompleted = this.prevChallengeId === cur.id && this.prevChallengeCompleted;
      if (cur.completed && !wasCompleted && !this.completedBannersShown.has(cur.id)) {
        this.completedBannersShown.add(cur.id);
        this.showBanner(cur.name, cur.id);
      }
      this.updateChallengeTracker(cur);
    } else {
      setHidden(this.challengeEl, true);
      // Game/ChallengeSystem drops the active challenge from the HUD on completion
      // (getHudChallenge() returns null). If it vanished right after hitting its goal,
      // celebrate it with the banner as well.
      const prev = this.prevChallengeSnap;
      if (
        prev &&
        !prev.completed &&
        prev.active &&
        prev.target > 0 &&
        prev.progress >= prev.target - 1e-6 &&
        !this.completedBannersShown.has(prev.id)
      ) {
        this.completedBannersShown.add(prev.id);
        this.showBanner(prev.name, prev.id);
      }
    }
    this.prevChallengeSnap = cur ? { ...cur } : null;

    // --- bottom-centre: active trick -----------------------------------------
    const trick = hud.currentTrick ?? null;
    if (trick) {
      setHidden(this.trickEl, false);
      setText(this.trickNameEl, trick.name);
      if (trick.name !== this.lastTrickName) {
        this.lastTrickName = trick.name;
        this.retrigger(this.trickEl, 'is-pop', 'trickPop', 420);
      }
      // Quality is only known once the trick completes; avoid a bogus
      // "CATCH ×0.00" while the flip is still rotating.
      const quality = Number.isFinite(trick.quality) ? trick.quality : 0;
      setText(this.trickQualityEl, quality > 0.01 ? `CATCH ${formatTrickQuality(quality)}` : 'IN THE AIR');
      const p = clamp(trick.progress, 0, 1);
      const offset = Math.round(RING_C * (1 - p) * 100) / 100;
      if (Math.abs(offset - this.lastRingOffset) > 0.05) {
        this.lastRingOffset = offset;
        this.trickRingEl.style.strokeDashoffset = String(offset);
      }
      setClass(this.trickEl, 'is-done', p >= 0.999);
    } else {
      if (this.lastTrickName !== null) {
        this.lastTrickName = null;
        this.lastRingOffset = -1;
      }
      setHidden(this.trickEl, true);
    }

    // --- bottom-centre: combo meter ------------------------------------------
    if (hud.comboActive) {
      setHidden(this.comboEl, false);
      setText(this.comboPhaseEl, formatComboPhase(hud.comboPhase));
      setText(this.comboPtsEl, formatScore(hud.comboScore));
      const multText = formatMultiplier(hud.multiplier);
      if (multText !== this.lastMultText) {
        const increased = hud.multiplier > this.prevMultiplier + 0.001 && this.prevComboActive;
        this.lastMultText = multText;
        setText(this.comboMultEl, multText);
        if (increased) this.retrigger(this.comboMultEl, 'is-pop', 'multPop', 300);
      }
      const tFrac = hud.comboTimerMax > 0 ? clamp(hud.comboTimer / hud.comboTimerMax, 0, 1) : 0;
      if (Math.abs(tFrac - this.lastTimerFrac) > 0.004) {
        this.lastTimerFrac = tFrac;
        setStyle(this.comboTimerEl, 'transform', `scaleX(${tFrac.toFixed(3)})`);
        setClass(this.comboEl, 'is-low', tFrac < 0.3 && hud.comboPhase === 'landing');
      }
      this.updateComboEntries(hud.comboEntries ?? []);
    } else {
      setHidden(this.comboEl, true);
      if (this.entriesSig !== '') {
        this.entriesSig = '';
        this.lastTimerFrac = -1;
      }
    }

    // --- balance gauge ---------------------------------------------------------
    const bal = hud.balance;
    if (bal && bal.visible) {
      setHidden(this.balanceEl, false);
      setText(this.balanceKindEl, formatBalanceKind(bal.kind));
      const v = clamp(bal.value, -1, 1);
      const dangerous = bal.danger >= 0.65 || Math.abs(v) >= 0.72;
      if (dangerous !== this.lastBalanceDanger) {
        this.lastBalanceDanger = dangerous;
        setClass(this.balanceEl, 'is-danger', dangerous);
        setText(this.balanceStateEl, dangerous ? 'DANGER!' : 'HOLD IT');
      }
      const pct = Math.round(((v + 1) / 2) * 1000) / 10;
      if (Math.abs(pct - this.lastBalancePct) > 0.15) {
        this.lastBalancePct = pct;
        setStyle(this.balanceBallEl, 'left', `${pct}%`);
      }
      setAttr(this.balanceEl, 'aria-valuenow', v.toFixed(2));
      setAttr(this.balanceEl, 'aria-valuetext', `${formatBalanceKind(bal.kind)} balance ${Math.round((v + 1) * 50)} percent`);
    } else {
      setHidden(this.balanceEl, true);
      this.lastBalanceDanger = false;
      this.lastBalancePct = -1;
    }

    // --- charge meter ------------------------------------------------------------
    const charge = clamp(Number.isFinite(hud.charge) ? hud.charge : 0, 0, 1);
    if (charge > 0.004) {
      setHidden(this.chargeEl, false);
      const pct = Math.round(charge * 100);
      if (pct !== this.lastChargePct) {
        this.lastChargePct = pct;
        setStyle(this.chargeFillEl, 'transform', `scaleX(${charge.toFixed(3)})`);
        setText(this.chargePctEl, `${pct}%`);
        setClass(this.chargeEl, 'is-full', charge >= 0.93);
      }
    } else {
      setHidden(this.chargeEl, true);
      this.lastChargePct = -1;
    }

    // --- speed ---------------------------------------------------------------------
    const readout = formatSpeed(hud.speedKmh, this.units);
    const speedKey = `${readout.value}|${readout.unit}`;
    if (speedKey !== this.lastSpeedText) {
      this.lastSpeedText = speedKey;
      setText(this.speedNumEl, readout.value);
      setText(this.speedUnitEl, readout.unit);
      setAttr(this.speedNumEl, 'data-unit', readout.unit);
      const fast = readout.unit === 'mph' ? readout.numeric >= 28 : readout.numeric >= 45;
      setClass(this.el, 'is-fast', fast);
    }
    const stance = formatStance(hud.stance);
    setText(this.metaEl, [formatMode(hud.mode), stance, formatSurface(hud.surface)].filter(Boolean).join(' · '));
    setAttr(this.el, 'data-mode', hud.mode);

    // --- FPS / collectibles chips ---------------------------------------------------
    if (this.showFps) {
      setHidden(this.fpsEl, false);
      const fps = Math.round(Number.isFinite(hud.fps) ? hud.fps : 0);
      const fpsText = `${fps} FPS`;
      if (fpsText !== this.lastFpsText) {
        this.lastFpsText = fpsText;
        setText(this.fpsEl, fpsText);
        setClass(this.fpsEl, 'is-good', fps >= 50);
        setClass(this.fpsEl, 'is-mid', fps >= 30 && fps < 50);
        setClass(this.fpsEl, 'is-low', fps < 30);
      }
    } else {
      setHidden(this.fpsEl, true);
    }
    const col = hud.collectibles;
    if (col && col.total > 0) {
      setHidden(this.collectEl, false);
      const colText = `TAPES ${Math.max(0, Math.round(col.collected))}/${Math.round(col.total)}`;
      setText(this.collectEl.lastElementChild ?? this.collectEl, colText);
    } else {
      setHidden(this.collectEl, true);
    }

    // --- session markers -------------------------------------------------------------
    this.updateMarkers(hud);

    // --- trick feed ------------------------------------------------------------------
    this.updateFeed(hud);

    // --- tutorial ----------------------------------------------------------------------
    this.updateTutorial(hud.tutorial ?? null);

    // --- hint ----------------------------------------------------------------------------
    const hintText = this.showHints && hud.hint ? hud.hint : '';
    if (hintText) {
      this.hintEl.dataset.text = hintText;
      setText(this.hintEl, hintText);
      setHidden(this.hintEl, false);
    } else {
      this.hintEl.dataset.text = '';
      setHidden(this.hintEl, true);
    }

    // --- store prev values -------------------------------------------------------------
    this.prevScore = targetScore;
    this.prevComboActive = !!hud.comboActive;
    this.prevMultiplier = hud.multiplier;
    this.prevComboScore = hud.comboScore;
    this.prevMode = hud.mode;
    this.prevChallengeId = cur?.id ?? null;
    this.prevChallengeCompleted = !!cur?.completed;
  }

  private updateChallengeTracker(cur: HudChallengeState): void {
    setHidden(this.challengeEl, false);
    setAttr(this.challengeEl, 'data-kind', cur.kind);
    setAttr(this.challengeEl, 'data-challenge-id', cur.id);
    setClass(this.challengeEl, 'is-complete', !!cur.completed);
    setText(this.challengeKindEl, challengeKindLabel(cur.kind));
    setText(this.challengeNameEl, cur.name);
    const frac = progressFraction(cur.progress, cur.target);
    const fill = cur.completed ? 1 : frac;
    if (Math.abs(fill - this.lastChallengeFill) > 0.004) {
      this.lastChallengeFill = fill;
      setStyle(this.challengeFillEl, 'transform', `scaleX(${fill.toFixed(3)})`);
    }
    setText(this.challengeProgressEl, formatChallengeProgress(cur.kind, cur.progress, cur.target));

    const hasTime = typeof cur.timeLeft === 'number' && Number.isFinite(cur.timeLeft) && !cur.completed;
    if (hasTime) {
      setHidden(this.challengeTimeEl, false);
      setText(this.challengeTimeEl, formatCountdown(cur.timeLeft as number));
      setClass(this.challengeTimeEl, 'is-low', (cur.timeLeft as number) <= 10);
    } else {
      setHidden(this.challengeTimeEl, true);
    }
    setText(this.challengeCancelEl, cur.completed ? '✓ CLEARED' : 'TAB · CANCEL');
  }

  private updateComboEntries(entries: readonly { name: string; points: number }[]): void {
    let sig = String(entries.length);
    for (const e of entries) sig += `|${e.name}:${e.points}`;
    if (sig === this.entriesSig) return;
    this.entriesSig = sig;
    const frag = document.createDocumentFragment();
    const shown = entries.slice(-4);
    const hiddenCount = entries.length - shown.length;
    if (hiddenCount > 0) {
      frag.appendChild(h('span', { class: 'hud-entry hud-entry--more', text: `+${hiddenCount} EARLIER` }));
    }
    for (let i = 0; i < shown.length; i++) {
      const e = shown[i];
      const chip = h(
        'span',
        { class: `hud-entry${i === shown.length - 1 ? ' is-last' : ''}` },
        h('span', { class: 'hud-entry__name', text: e.name }),
        h('span', { class: 'hud-entry__pts', text: `+${formatScore(e.points)}` }),
      );
      frag.appendChild(chip);
    }
    this.comboEntriesEl.replaceChildren(frag);
  }

  private updateMarkers(hud: HudState): void {
    const marker = hud.marker;
    if (!marker) {
      this.markersEl.hidden = true;
      return;
    }
    this.markersEl.hidden = false;
    const list = Array.isArray(marker.markers) ? marker.markers : [];
    const sig = `${marker.count}|${marker.placedLabel ?? ''}|${list.map((m) => `${m.id}:${m.label}`).join(',')}`;
    if (sig !== this.markersSig) {
      this.markersSig = sig;
      const frag = document.createDocumentFragment();
      const activeLabel = marker.placedLabel ? marker.placedLabel.toUpperCase() : null;
      for (let i = 0; i < MAX_MARKERS; i++) {
        const m = list[i];
        const cls = m ? `hud-pin is-filled${activeLabel && m.label.toUpperCase() === activeLabel ? ' is-active' : ''}` : 'hud-pin';
        frag.appendChild(h('span', { class: cls, title: m ? m.label : 'Empty slot' }));
      }
      this.pinsEl.replaceChildren(frag);
      setText(this.pinCountEl, `${clamp(Math.round(marker.count), 0, MAX_MARKERS)}/${MAX_MARKERS}`);
      setAttr(this.markersEl, 'data-count', String(marker.count));
      if (marker.placedLabel) {
        setText(this.markerActiveEl, `ACTIVE · ${marker.placedLabel.toUpperCase()}`);
      } else if (list.length > 0) {
        setText(this.markerActiveEl, `${list.length} SAVED`);
      } else {
        setText(this.markerActiveEl, 'NO MARKER SET');
      }
    }
    if (marker.placedLabel && marker.placedLabel !== this.lastPlacedLabel) {
      this.retrigger(this.markersEl, 'is-pulse', 'markersPulse', 760);
    }
    this.lastPlacedLabel = marker.placedLabel ?? null;
    const returning = typeof marker.returnFlash === 'number' && marker.returnFlash > 0.01;
    setClass(this.markersEl, 'is-return', returning);
  }

  private updateFeed(hud: HudState): void {
    const feed = Array.isArray(hud.trickFeed) ? hud.trickFeed : [];
    let sig = String(feed.length);
    for (const f of feed) sig += `|${f.id}:${f.at}:${f.points}`;
    if (sig === this.feedSig) return;
    this.feedSig = sig;

    if (feed.length === 0) {
      this.feedEl.hidden = true;
      return;
    }
    const newest = [...feed].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 5);
    const frag = document.createDocumentFragment();
    for (const item of newest) {
      const key = `${item.id}:${item.at}`;
      const isNew = !this.seenFeedKeys.has(key);
      this.seenFeedKeys.add(key);
      const li = h(
        'li',
        { class: `hud-feed__item${isNew ? ' is-new' : ''}` },
        h('span', { class: 'hud-feed__name', text: item.name }),
        h('span', { class: 'hud-feed__pts', text: `+${formatScore(item.points)}` }),
        item.quality && Math.abs(item.quality - 1) > 0.02
          ? h('span', { class: 'hud-feed__q', text: formatTrickQuality(item.quality) })
          : null,
      );
      frag.appendChild(li);
    }
    if (this.seenFeedKeys.size > 80) {
      const keep = new Set(newest.map((i) => `${i.id}:${i.at}`));
      this.seenFeedKeys = keep;
    }
    this.feedEl.replaceChildren(frag);
    this.feedEl.hidden = false;
  }

  private updateTutorial(tut: HudTutorialState | null): void {
    if (!tut || !tut.active) {
      this.tutorialEl.hidden = true;
      this.tutorialSig = '';
      return;
    }
    this.tutorialEl.hidden = false;
    const total = Math.max(1, tut.total || 1);
    const sig = `${tut.stepId}|${tut.stepIndex}|${total}|${tut.title}|${tut.instruction}|${tut.completed ? 1 : 0}`;
    if (sig !== this.tutorialSig) {
      this.tutorialSig = sig;
      const idx = clamp(tut.stepIndex, 0, total - 1);
      setText(this.tutorialKickerEl, tut.completed ? 'SKATE SCHOOL · COMPLETE' : `SKATE SCHOOL · STEP ${idx + 1} / ${total}`);
      setText(this.tutorialTitleEl, tut.title || 'TUTORIAL');
      setText(this.tutorialTextEl, tut.instruction || '');
      const dots = document.createDocumentFragment();
      for (let i = 0; i < total; i++) {
        const cls = i < idx || tut.completed ? 'is-done' : i === idx ? 'is-current' : '';
        dots.appendChild(h('span', { class: `hud-tutorial__dot ${cls}`.trim() }));
      }
      this.tutorialDotsEl.replaceChildren(dots);
      this.retrigger(this.tutorialEl, 'is-step-in', 'tutorialStep', 360);
    }
    setClass(this.tutorialEl, 'is-complete', !!tut.completed);
    const flashing = typeof tut.successFlash === 'number' && tut.successFlash > 0.01;
    setClass(this.tutorialEl, 'is-success', flashing || !!tut.completed);
  }

  // -------------------------------------------------------------------------

  dispose(): void {
    for (const id of this.timers.values()) window.clearTimeout(id);
    this.timers.clear();
    this.notifyBanner(false);
    this.replay.destroy();
    this.el.remove();
  }
}
