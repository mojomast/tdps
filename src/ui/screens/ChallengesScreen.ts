import type { ChallengeCard, DistrictId, UiBridge, UiMenuData } from '../../contracts';
import {
  CHALLENGE_KIND_LABELS,
  challengeKindLabel,
  clamp,
  formatChallengeProgress,
  formatChallengeTarget,
  formatChallengeValue,
  formatDate,
  formatDistrictName,
  formatPercent,
  formatScore,
  formatTime,
  progressFraction,
} from '../format';
import { clear, focusEl, h, setAttr, setClass, setStyle, setText } from '../dom';
import { ICONS, SCRIBBLE_UNDERLINE } from '../icons';
import type { ScreenView, UiActions } from '../types';

type FilterId = 'all' | DistrictId;

const DISTRICT_ACCENTS: Record<string, string> = {
  plaza: '#e5613f',
  park: '#1f8a8c',
  industrial: '#d79a2b',
  downtown: '#e3437a',
  waterfront: '#2f8f9a',
  any: '#f2b33d',
};

const KIND_ACCENTS: Record<string, string> = {
  score: '#f2b33d',
  grind: '#39b7b0',
  combo: '#e5613f',
  gap: '#e3437a',
  line: '#b9d44a',
  race: '#ff8a5c',
  precision: '#39b7b0',
  collectible: '#ffd166',
  explore: '#b9d44a',
  manual: '#f2b33d',
  trick: '#e3437a',
};

const STATUS_LABEL: Record<ChallengeCard['status'], string> = {
  locked: 'LOCKED',
  available: 'OPEN',
  active: 'ON DECK',
  completed: 'CLEARED',
};

/** The "Hit List": scrollable zine poster grid of all district challenges. */
export class ChallengesScreen implements ScreenView {
  readonly el: HTMLElement;
  private readonly headingEl: HTMLElement;
  private readonly summaryDoneEl: HTMLElement;
  private readonly summaryTotalEl: HTMLElement;
  private readonly summaryXpEl: HTMLElement;
  private readonly summaryLeftEl: HTMLElement;
  private readonly summaryBarEl: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly activeWrap: HTMLElement;
  private readonly activeNameEl: HTMLElement;
  private readonly activeProgEl: HTMLElement;
  private readonly activeCancelBtn: HTMLButtonElement;
  private readonly gridEl: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly emptyTitleEl: HTMLElement;
  private readonly emptyDescEl: HTMLElement;
  private readonly resultCountEl: HTMLElement;

  private data: UiMenuData | null = null;
  private filter: FilterId = 'all';
  private filters: { id: FilterId; label: string }[] = [{ id: 'all', label: 'ALL' }];
  private activeChallengeId: string | null = null;

  constructor(
    private readonly bridge: UiBridge,
    private readonly actions: UiActions,
  ) {
    this.headingEl = h('h1', {
      class: 'gt-page__title',
      id: 'challenges-title',
      testid: 'challenges-heading',
      attrs: { tabindex: '-1' },
      text: 'CHALLENGES',
    });
    this.summaryDoneEl = h('b', { text: '0' });
    this.summaryTotalEl = h('span', { text: '/0' });
    this.summaryXpEl = h('b', { text: '0' });
    this.summaryLeftEl = h('span', { class: 'ch-summary__left', text: '0 ON DECK' });
    this.summaryBarEl = h('i', { attrs: { 'aria-hidden': 'true' } });

    this.tabsEl = h('div', {
      class: 'ch-tabs',
      testid: 'challenge-filters',
      attrs: { role: 'tablist', 'aria-label': 'Filter challenges by district' },
    });

    this.activeNameEl = h('strong', { class: 'ch-active__name', text: '' });
    this.activeProgEl = h('span', { class: 'ch-active__prog', text: '' });
    this.activeCancelBtn = h('button', {
      class: 'gt-btn gt-btn--sm gt-btn--ink',
      testid: 'challenge-cancel-top',
      attrs: { type: 'button', 'data-cue': 'ui_back' },
      on: { click: () => this.cancelActive() },
    }, 'CANCEL ACTIVE');
    this.activeWrap = h(
      'div',
      { class: 'ch-active', testid: 'challenges-active' },
      h('span', { class: 'ch-active__stamp', text: 'ON DECK' }),
      this.activeNameEl,
      this.activeProgEl,
      this.activeCancelBtn,
    );
    this.activeWrap.hidden = true;

    this.resultCountEl = h('span', { class: 'ch-count', text: '' });
    this.gridEl = h('div', { class: 'ch-grid', testid: 'challenge-grid' });
    this.emptyTitleEl = h('h2', { class: 'ch-empty__title', text: 'NOTHING POSTED HERE YET' });
    this.emptyDescEl = h('p', { class: 'ch-empty__desc', text: '' });
    this.emptyEl = h(
      'div',
      { class: 'ch-empty' },
      h('span', { class: 'ch-empty__stamp', text: 'EMPTY PAGE' }),
      this.emptyTitleEl,
      this.emptyDescEl,
    );
    this.emptyEl.hidden = true;

    this.el = h(
      'section',
      {
        class: 'gt-screen gt-page gt-page--challenges',
        testid: 'screen-challenges',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'challenges-title', 'data-screen': 'challenges' },
      },
      h(
        'header',
        { class: 'gt-page__top' },
        h(
          'div',
          { class: 'gt-page__masthead' },
          h(
            'button',
            {
              class: 'gt-btn gt-btn--paper gt-btn--sm gt-page__back',
              testid: 'btn-challenges-back',
              attrs: { type: 'button', 'data-cue': 'ui_back' },
              on: { click: () => this.actions.goBack() },
            },
            h('span', { class: 'gt-btn__icon', html: ICONS.arrowLeft, attrs: { 'aria-hidden': 'true' } }),
            'BACK',
          ),
          h(
            'div',
            { class: 'gt-page__titles' },
            h('span', { class: 'gt-kicker', text: 'GRIPTAPE FIELD GUIDE · THE HIT LIST' }),
            this.headingEl,
            h('span', { class: 'gt-page__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
          ),
          h(
            'div',
            { class: 'ch-summary', testid: 'challenges-summary', attrs: { 'aria-label': 'Challenge summary' } },
            h('span', { class: 'ch-summary__kicker', text: 'FIELD NOTES' }),
            h('div', { class: 'ch-summary__main' }, this.summaryDoneEl, this.summaryTotalEl, h('span', { class: 'ch-summary__label', text: 'CLEARED' })),
            h('div', { class: 'ch-summary__bar' }, this.summaryBarEl),
            h(
              'div',
              { class: 'ch-summary__row' },
              h('span', {}, 'XP EARNED ', this.summaryXpEl),
              this.summaryLeftEl,
            ),
          ),
        ),
        h('div', { class: 'ch-toolbar' }, this.tabsEl, this.activeWrap),
      ),
      h(
        'div',
        { class: 'gt-page__body ch-body' },
        h('div', { class: 'ch-body__head' }, h('span', { class: 'ch-body__title', text: 'THE HIT LIST' }), this.resultCountEl),
        this.gridEl,
        this.emptyEl,
        h(
          'p',
          { class: 'ch-body__foot' },
          'Clear challenges to earn XP, unlock deck graphics and climb the Marisol Bay ranks. ',
          h('kbd', { text: 'TAB' }),
          ' opens this board while skating — ',
          h('kbd', { text: 'ESC' }),
          ' goes back.',
        ),
      ),
    );
    this.el.hidden = true;
  }

  update(data: UiMenuData): void {
    this.data = data;
    if (this.filter !== 'all' && !data.districts.some((d) => d.id === this.filter)) this.filter = 'all';
    this.filters = [{ id: 'all', label: 'ALL' }, ...data.districts.map((d) => ({ id: d.id as FilterId, label: d.name }))];
    const active = data.challenges.find((c) => c.active || c.status === 'active') ?? null;
    this.activeChallengeId = active ? active.id : null;
    this.renderSummary();
    this.renderActive();
    this.renderTabs();
    this.renderGrid();
  }

  onShow(): void {
    focusEl(this.headingEl);
  }

  private districtName(id: ChallengeCard['districtId']): string {
    if (id === 'any') return 'ANY DISTRICT';
    const d = this.data?.districts.find((x) => x.id === id);
    return (d?.name || formatDistrictName(id)).toUpperCase();
  }

  private renderSummary(): void {
    const data = this.data;
    if (!data) return;
    const all = data.challenges;
    const done = all.filter((c) => c.status === 'completed').length;
    const active = all.filter((c) => c.status === 'active' || c.active).length;
    const xpEarned = all.reduce((sum, c) => sum + (c.status === 'completed' ? Math.max(0, c.xp) : 0), 0);
    const locked = all.filter((c) => c.status === 'locked').length;
    setText(this.summaryDoneEl, String(done));
    setText(this.summaryTotalEl, `/${all.length}`);
    setText(this.summaryXpEl, formatScore(xpEarned));
    setText(this.summaryLeftEl, active > 0 ? `${active} ON DECK` : locked > 0 ? `${locked} LOCKED` : 'BOARD CLEAR');
    setStyle(this.summaryBarEl, 'transform', `scaleX(${all.length ? clamp(done / all.length, 0, 1).toFixed(3) : '0'})`);
  }

  private renderActive(): void {
    const data = this.data;
    const card = data?.challenges.find((c) => c.id === this.activeChallengeId) ?? null;
    if (!card) {
      this.activeWrap.hidden = true;
      return;
    }
    this.activeWrap.hidden = false;
    setText(this.activeNameEl, card.name);
    setText(this.activeProgEl, `${formatChallengeProgress(card.kind, card.progress, card.target)} · ${formatPercent(progressFraction(card.progress, card.target))}`);
  }

  private renderTabs(): void {
    const data = this.data;
    if (!data) return;
    clear(this.tabsEl);
    const frag = document.createDocumentFragment();
    for (const f of this.filters) {
      const count = f.id === 'all' ? data.challenges.length : data.challenges.filter((c) => c.districtId === f.id).length;
      const selected = this.filter === f.id;
      const shortLabel = f.label.toUpperCase();
      const tab = h(
        'button',
        {
          class: `ch-tab${selected ? ' is-active' : ''}`,
          testid: `challenge-tab-${f.id}`,
          attrs: {
            type: 'button',
            role: 'tab',
            'aria-selected': String(selected),
            tabindex: selected ? '0' : '-1',
            'data-filter': f.id,
            title: f.label,
          },
          on: {
            click: () => this.setFilter(f.id),
            keydown: (ev) => this.onTabKey(ev, f.id),
          },
        },
        h('span', { class: 'ch-tab__label', text: shortLabel }),
        h('span', { class: 'ch-tab__count', text: String(count) }),
      );
      frag.appendChild(tab);
    }
    this.tabsEl.appendChild(frag);
  }

  private onTabKey(ev: KeyboardEvent, id: FilterId): void {
    const idx = this.filters.findIndex((f) => f.id === id);
    if (idx < 0) return;
    let nextIdx: number | null = null;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') nextIdx = (idx + 1) % this.filters.length;
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') nextIdx = (idx - 1 + this.filters.length) % this.filters.length;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = this.filters.length - 1;
    if (nextIdx === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    const next = this.filters[nextIdx];
    this.setFilter(next.id);
    const tab = Array.from(this.tabsEl.querySelectorAll<HTMLButtonElement>('.ch-tab')).find((b) => b.dataset.filter === next.id);
    focusEl(tab ?? null);
  }

  private syncTabs(): void {
    const tabs = this.tabsEl.querySelectorAll<HTMLButtonElement>('.ch-tab');
    for (const tab of tabs) {
      const selected = tab.dataset.filter === this.filter;
      setClass(tab, 'is-active', selected);
      setAttr(tab, 'aria-selected', String(selected));
      setAttr(tab, 'tabindex', selected ? '0' : '-1');
    }
  }

  private setFilter(id: FilterId): void {
    if (this.filter === id) return;
    this.filter = id;
    this.syncTabs();
    this.renderGrid();
  }

  private renderGrid(): void {
    const data = this.data;
    if (!data) return;
    const filter = this.filter;
    const list = filter === 'all' ? data.challenges : data.challenges.filter((c) => c.districtId === filter);
    setText(this.resultCountEl, `${list.length} ${list.length === 1 ? 'POSTER' : 'POSTERS'} · ${filter === 'all' ? 'ALL DISTRICTS' : this.districtName(filter)}`);
    clear(this.gridEl);
    if (list.length === 0) {
      this.gridEl.hidden = true;
      this.emptyEl.hidden = false;
      if (data.challenges.length === 0) {
        setText(this.emptyTitleEl, 'THE BOARD IS EMPTY');
        setText(this.emptyDescEl, 'No challenges are posted yet. Roll around Marisol Bay and check back after the next print run.');
      } else {
        setText(this.emptyTitleEl, 'NOTHING POSTED HERE YET');
        setText(this.emptyDescEl, 'No challenges in this district yet. Try another tab — or hit ALL to see the whole hit list.');
      }
      return;
    }
    this.emptyEl.hidden = true;
    this.gridEl.hidden = false;
    const frag = document.createDocumentFragment();
    for (const card of list) frag.appendChild(this.createCard(card));
    this.gridEl.appendChild(frag);
  }

  private createCard(card: ChallengeCard): HTMLElement {
    const status = card.status;
    const frac = progressFraction(card.progress, card.target);
    const kind = challengeKindLabel(card.kind);
    const kindColor = KIND_ACCENTS[card.kind] || CHALLENGE_KIND_LABELS.score;
    const distColor = DISTRICT_ACCENTS[card.districtId] || '#f2b33d';

    const pips = h('span', {
      class: 'ch-diff',
      attrs: { 'aria-label': `Difficulty ${card.difficulty} of 3`, title: `Difficulty ${card.difficulty}/3` },
    });
    for (let i = 1; i <= 3; i++) pips.appendChild(h('i', { class: i <= card.difficulty ? 'is-on' : '' }));

    const facts = h(
      'dl',
      { class: 'ch-card__facts' },
      h('div', {}, h('dt', { text: 'GOAL' }), h('dd', { text: formatChallengeTarget(card.kind, card.target) })),
      card.timeLimit
        ? h('div', {}, h('dt', { text: 'CLOCK' }), h('dd', { text: formatTime(card.timeLimit) }))
        : h('div', { class: 'is-muted' }, h('dt', { text: 'CLOCK' }), h('dd', { text: 'NO LIMIT' })),
      h('div', { class: 'is-xp' }, h('dt', { text: 'XP' }), h('dd', { text: `+${formatScore(card.xp)}` })),
    );

    // status line
    let statusNode: HTMLElement;
    if (status === 'locked') {
      statusNode = h(
        'div',
        { class: 'ch-card__status ch-card__status--locked' },
        h('span', { class: 'ch-card__lockicon', html: ICONS.lock, attrs: { 'aria-hidden': 'true' } }),
        h('span', { text: card.lockedReason || 'Clear the prerequisite challenge first.' }),
      );
    } else if (status === 'completed') {
      const best = card.best > 0 ? ` · BEST ${formatChallengeValue(card.kind, card.best)}` : '';
      const when = card.completedAt ? ` · ${formatDate(card.completedAt)}` : '';
      statusNode = h('div', { class: 'ch-card__status ch-card__status--completed' }, h('span', { text: `CLEARED${best}${when}` }));
    } else if (status === 'active') {
      statusNode = h('div', { class: 'ch-card__status ch-card__status--active' }, h('span', { text: `ON DECK · ${formatPercent(frac)} COMPLETE` }));
    } else {
      const best = card.best > 0 ? `BEST ${formatChallengeValue(card.kind, card.best)}` : 'NOT SKATED YET';
      statusNode = h('div', { class: 'ch-card__status ch-card__status--available' }, h('span', { text: best }));
    }

    let progressNode: HTMLElement | null = null;
    if (status === 'active') {
      progressNode = h(
        'div',
        { class: 'ch-card__progress' },
        h('div', { class: 'ch-card__bar' }, h('i', { style: `transform: scaleX(${frac.toFixed(3)})` })),
        h('span', { class: 'ch-card__progtext', text: `${formatChallengeProgress(card.kind, card.progress, card.target)} · ${formatPercent(frac)}` }),
      );
    }

    // action button
    let actionBtn: HTMLButtonElement;
    if (status === 'active') {
      actionBtn = h(
        'button',
        {
          class: 'gt-btn gt-btn--sm gt-btn--ink ch-card__btn',
          testid: 'challenge-cancel',
          title: 'Cancel the active challenge',
          attrs: { type: 'button', 'data-cue': 'ui_back', 'data-challenge-id': card.id },
          on: { click: () => this.cancelActive(card.id) },
        },
        'CANCEL',
      );
    } else if (status === 'locked') {
      actionBtn = h(
        'button',
        {
          class: 'gt-btn gt-btn--sm gt-btn--paper ch-card__btn',
          testid: `challenge-start-${card.id}`,
          title: card.lockedReason || 'Locked',
          attrs: { type: 'button', disabled: true, 'data-challenge-id': card.id },
        },
        h('span', { class: 'gt-btn__icon', html: ICONS.lock, attrs: { 'aria-hidden': 'true' } }),
        'LOCKED',
      );
    } else {
      actionBtn = h(
        'button',
        {
          class: `gt-btn gt-btn--sm ${status === 'completed' ? 'gt-btn--paper' : 'gt-btn--primary'} ch-card__btn`,
          testid: `challenge-start-${card.id}`,
          attrs: { type: 'button', 'data-cue': 'ui_select', 'data-challenge-id': card.id },
          on: { click: () => this.startChallenge(card.id) },
        },
        status === 'completed' ? 'RUN IT BACK' : 'START',
        h('span', { class: 'gt-btn__icon', html: ICONS.arrowRight, attrs: { 'aria-hidden': 'true' } }),
      );
    }

    const cardEl = h(
      'article',
      {
        class: `ch-card ch-card--${status}`,
        testid: `challenge-card-${card.id}`,
        attrs: {
          'data-status': status,
          'data-kind': card.kind,
          'data-district': card.districtId,
          'data-difficulty': card.difficulty,
          'aria-labelledby': `ch-name-${cssSafe(card.id)}`,
        },
      },
      h('span', { class: 'ch-card__tape', attrs: { 'aria-hidden': 'true' } }),
      h(
        'header',
        { class: 'ch-card__top' },
        h('span', { class: 'ch-kind', text: kind }),
        h('span', { class: 'ch-district', text: this.districtName(card.districtId) }),
        pips,
      ),
      h('h2', { class: 'ch-card__name', id: `ch-name-${cssSafe(card.id)}`, text: card.name }),
      h('p', { class: 'ch-card__desc', text: card.description || 'No description on file — figure it out on the board.' }),
      facts,
      progressNode,
      statusNode,
      h(
        'footer',
        { class: 'ch-card__foot' },
        h('span', { class: `ch-stamp ch-stamp--${status}`, text: STATUS_LABEL[status] }),
        actionBtn,
      ),
    );
    setStyle(cardEl, '--dist-accent', distColor);
    setStyle(cardEl, '--kind-accent', kindColor);
    return cardEl;
  }

  private startChallenge(id: string): void {
    try {
      this.bridge.startChallenge(id);
    } catch (err) {
      console.warn('[griptape-ui] startChallenge failed', err);
    }
  }

  private cancelActive(cardId?: string): void {
    const id = cardId ?? this.activeChallengeId;
    if (id) {
      const card = this.data?.challenges.find((c) => c.id === id);
      if (card) {
        card.active = false;
        if (card.status === 'active') card.status = 'available';
      }
    }
    this.activeChallengeId = null;
    try {
      this.bridge.cancelChallenge();
    } catch (err) {
      console.warn('[griptape-ui] cancelChallenge failed', err);
    }
    // Optimistic local refresh so the button state flips instantly.
    if (this.data) {
      const active = this.data.challenges.find((c) => c.active || c.status === 'active') ?? null;
      this.activeChallengeId = active ? active.id : null;
      this.renderSummary();
      this.renderActive();
      this.syncTabs();
      this.renderGrid();
    }
  }
}

function cssSafe(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}
