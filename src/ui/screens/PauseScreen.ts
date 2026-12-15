import type { DistrictId, UiBridge, UiMenuData } from '../../contracts';
import {
  clamp,
  formatChallengeProgress,
  formatDistrictName,
  formatScore,
  formatTime,
  progressFraction,
} from '../format';
import { focusEl, h, setStyle, setText } from '../dom';
import { ICONS, SCRIBBLE_UNDERLINE } from '../icons';
import type { ScreenView, UiActions } from '../types';

/** Pause overlay: HUD stays visible dimmed behind it, run stats on a zine score sheet. */
export class PauseScreen implements ScreenView {
  readonly el: HTMLElement;
  private readonly btnResume: HTMLButtonElement;
  // stats
  private readonly statScoreEl: HTMLElement;
  private readonly statComboEl: HTMLElement;
  private readonly statDistrictEl: HTMLElement;
  private readonly statLevelEl: HTMLElement;
  private readonly statXpFillEl: HTMLElement;
  private readonly statChallengeWrap: HTMLElement;
  private readonly statChallengeNameEl: HTMLElement;
  private readonly statChallengeProgEl: HTMLElement;
  private readonly statChallengeFillEl: HTMLElement;
  private readonly statBestEl: HTMLElement;
  private readonly travelBtns = new Map<DistrictId, HTMLButtonElement>();

  constructor(
    private readonly bridge: UiBridge,
    private readonly actions: UiActions,
  ) {
    this.btnResume = h(
      'button',
      {
        class: 'gt-btn gt-btn--primary pause-menu__primary',
        testid: 'btn-resume',
        attrs: { type: 'button' },
        on: { click: () => this.bridge.resumeGame() },
      },
      h('span', { class: 'gt-btn__icon', html: ICONS.play, attrs: { 'aria-hidden': 'true' } }),
      'RESUME RUN',
    );
    const subBtn = (testid: string, label: string, onClick: () => void, cue = 'ui_open', cls = ''): HTMLButtonElement =>
      h(
        'button',
        {
          class: `gt-btn gt-btn--paper pause-menu__btn ${cls}`.trim(),
          testid,
          attrs: { type: 'button', 'data-cue': cue },
          on: { click: onClick },
        },
        label,
      );

    const districtIds: DistrictId[] = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'];
    const travelRow = h('div', { class: 'pause-travel__row' });
    for (const id of districtIds) {
      const btn = h(
        'button',
        {
          class: 'pause-travel__btn',
          testid: `btn-travel-${id}`,
          attrs: { type: 'button', 'data-cue': 'ui_select', title: 'Fast travel to this district (starts a fresh run there)' },
          on: { click: () => this.bridge.fastTravel(id) },
        },
        formatDistrictName(id),
      );
      this.travelBtns.set(id, btn);
      travelRow.appendChild(btn);
    }
    const travel = h(
      'div',
      { class: 'pause-travel', testid: 'pause-travel' },
      h('span', { class: 'pause-travel__label', text: 'FAST TRAVEL — FRESH RUN AT THE GATE' }),
      travelRow,
    );

    const menu = h(
      'nav',
      { class: 'pause-menu', attrs: { 'aria-label': 'Pause menu' } },
      this.btnResume,
      h(
        'div',
        { class: 'pause-menu__grid' },
        subBtn('btn-restart', 'RESTART RUN', () => this.bridge.restartRun(), 'ui_select'),
        subBtn('btn-pause-challenges', 'CHALLENGES', () => this.actions.openScreen('challenges', 'pause')),
        subBtn('btn-pause-customize', 'CUSTOMIZE', () => this.actions.openScreen('customize', 'pause')),
        subBtn('btn-pause-settings', 'SETTINGS', () => this.actions.openScreen('settings', 'pause')),
        subBtn('btn-pause-controls', 'CONTROLS', () => this.actions.openScreen('controls', 'pause')),
      ),
      travel,
      h(
        'button',
        {
          class: 'gt-btn gt-btn--ink pause-menu__btn pause-menu__title-btn',
          testid: 'btn-title',
          attrs: { type: 'button', 'data-cue': 'ui_back' },
          on: { click: () => this.bridge.returnToTitle() },
        },
        h('span', { class: 'gt-btn__icon', html: ICONS.arrowLeft, attrs: { 'aria-hidden': 'true' } }),
        'RETURN TO TITLE',
        h('span', { class: 'pause-menu__sub', text: 'ends this run · progress is saved' }),
      ),
    );

    // --- Run stats sheet ------------------------------------------------------
    this.statScoreEl = h('b', { class: 'pause-stat__big', testid: 'pause-score', text: '0' });
    this.statComboEl = h('b', { text: '0' });
    this.statDistrictEl = h('b', { text: '—' });
    this.statLevelEl = h('b', { text: 'LV 1' });
    this.statXpFillEl = h('i', { attrs: { 'aria-hidden': 'true' } });
    this.statBestEl = h('b', { text: '0' });
    this.statChallengeNameEl = h('strong', { class: 'pause-run__challenge-name', text: '' });
    this.statChallengeProgEl = h('span', { class: 'pause-run__challenge-prog', text: '' });
    this.statChallengeFillEl = h('i', { attrs: { 'aria-hidden': 'true' } });
    this.statChallengeWrap = h(
      'div',
      { class: 'pause-run__challenge' },
      h('span', { class: 'pause-run__challenge-kicker', text: 'ON DECK' }),
      this.statChallengeNameEl,
      h('div', { class: 'pause-run__challenge-bar' }, this.statChallengeFillEl),
      this.statChallengeProgEl,
    );

    const sheet = h(
      'aside',
      { class: 'pause-run', attrs: { 'aria-label': 'Current run stats' } },
      h('span', { class: 'pause-run__tape', attrs: { 'aria-hidden': 'true' } }, 'RUN SHEET'),
      h('span', { class: 'pause-run__kicker', text: 'MARISOL BAY · SESSION LOG' }),
      h('span', { class: 'pause-run__label', text: 'SCORE' }),
      this.statScoreEl,
      h(
        'dl',
        { class: 'pause-run__rows' },
        h('div', {}, h('dt', { text: 'BEST COMBO' }), h('dd', {}, this.statComboEl)),
        h('div', {}, h('dt', { text: 'DISTRICT' }), h('dd', {}, this.statDistrictEl)),
        h('div', {}, h('dt', { text: 'SKATER' }), h('dd', {}, this.statLevelEl)),
        h('div', {}, h('dt', { text: 'PERSONAL BEST' }), h('dd', {}, this.statBestEl)),
      ),
      h('div', { class: 'pause-run__xp' }, this.statXpFillEl),
      this.statChallengeWrap,
      h('span', { class: 'pause-run__note', text: 'Take five. The city is not going anywhere.' }),
    );

    this.el = h(
      'section',
      {
        class: 'gt-screen gt-pause',
        testid: 'screen-pause',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pause-heading', 'data-screen': 'pause' },
      },
      h('div', { class: 'gt-pause__scrim', attrs: { 'aria-hidden': 'true' } }),
      h('div', { class: 'gt-pause__halftone', attrs: { 'aria-hidden': 'true' } }),
      h(
        'div',
        { class: 'gt-pause__inner' },
        h(
          'div',
          { class: 'pause-main' },
          h(
            'div',
            { class: 'pause-head' },
            h('span', { class: 'pause-head__kicker', text: 'TAKE FIVE · RUN ON HOLD · TAPE PAUSED' }),
            h(
              'div',
              { class: 'pause-head__titlewrap' },
              h('span', { class: 'pause-head__bars', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i')),
              h('h1', { class: 'pause-head__title', id: 'pause-heading', text: 'PAUSED' }),
            ),
            h('span', { class: 'pause-head__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
            h('p', { class: 'pause-head__sub', text: 'Shake it off. Your line is right where you left it.' }),
          ),
          menu,
        ),
        sheet,
      ),
      h('div', { class: 'pause-foot', attrs: { 'aria-hidden': 'true' } }, h('span', { text: 'ESC — RESUME' }), h('span', { text: 'GRIPTAPE · MARISOL BAY' })),
    );
    this.el.hidden = true;
  }

  update(data: UiMenuData): void {
    const hunt = data.hunt;
    const finished = !!hunt?.result;
    this.btnResume.hidden = finished;
    setText(this.el.querySelector('.pause-head__title')!, hunt?.result?.toUpperCase() ?? 'PAUSED');
    setText(this.el.querySelector('.pause-head__kicker')!, hunt ? 'HUNTED  /  CIA PURSUIT' : 'MARISOL BAY');
    setText(this.el.querySelector('.pause-head__sub')!, hunt
      ? `${hunt.seconds.toFixed(1)}s survived  ·  ${hunt.repelled} agent${hunt.repelled === 1 ? '' : 's'} repelled  ·  ${hunt.lives} ${hunt.lives === 1 ? 'life' : 'lives'} left`
      : 'Your line is right where you left it.');
    setText(this.el.querySelector('.pause-foot span')!, finished ? 'ESC — TITLE' : 'ESC — RESUME');
    setText(this.el.querySelector('.pause-run__note')!, hunt ? 'R / R3 to pulse. Clean landings recharge it.' : 'Take five. The city is not going anywhere.');
    const p = data.progression;
    const hud = this.actions.getLastHud();
    setText(this.statBestEl, formatScore(p.bestScore));
    setText(this.statLevelEl, `LV ${Math.max(1, Math.round(p.level || 1))} · ${(p.title || 'Skater').toUpperCase()}`);
    setStyle(this.statXpFillEl, 'transform', `scaleX(${clamp(p.levelProgress, 0, 1).toFixed(3)})`);

    // Refresh travel button labels from live data and mark the current district.
    for (const d of data.districts) {
      const btn = this.travelBtns.get(d.id);
      if (!btn) continue;
      const label = d.name.toUpperCase();
      if (btn.textContent !== label) btn.textContent = label;
      if (d.id === data.currentDistrictId) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
      btn.disabled = Boolean(data.activeChallengeId);
      btn.title = data.activeChallengeId
        ? 'Finish or cancel the active challenge before travelling'
        : `Fast travel to ${d.name} — ${d.tagline}`;
    }

    if (hud) {
      setText(this.statScoreEl, formatScore(hud.score));
      setText(this.statComboEl, formatScore(hud.bestCombo));
      setText(this.statDistrictEl, (hud.districtName || formatDistrictName(hud.districtId)).toUpperCase());
      const ch = hud.challenge;
      if (ch && !ch.completed) {
        this.statChallengeWrap.hidden = false;
        setText(this.statChallengeNameEl, ch.name);
        setText(this.statChallengeProgEl, `${formatChallengeProgress(ch.kind, ch.progress, ch.target)}${typeof ch.timeLeft === 'number' ? ` · ${formatTime(ch.timeLeft)} LEFT` : ''}`);
        setStyle(this.statChallengeFillEl, 'transform', `scaleX(${progressFraction(ch.progress, ch.target).toFixed(3)})`);
      } else {
        this.statChallengeWrap.hidden = true;
      }
    } else {
      setText(this.statScoreEl, formatScore(p.bestScore));
      setText(this.statComboEl, formatScore(p.bestCombo));
      setText(this.statDistrictEl, formatDistrictName(data.currentDistrictId).toUpperCase());
      this.statChallengeWrap.hidden = true;
    }
  }

  onShow(): void {
    focusEl(this.btnResume.hidden ? this.el.querySelector<HTMLButtonElement>('[data-testid="btn-restart"]')! : this.btnResume);
  }
}
