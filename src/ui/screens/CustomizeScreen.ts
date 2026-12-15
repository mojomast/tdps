import type { ProgressionView, UiBridge, UiMenuData } from '../../contracts';
import {
  CLOTHING_DEFAULTS,
  createEmptyProgression,
} from '../menuData';
import {
  clamp,
  formatDate,
  formatDistance,
  formatPlayTime,
  formatScore,
} from '../format';
import {
  clear,
  focusEl,
  h,
  setStyle,
  setText,
  setVar,
  withFocusPreserved,
} from '../dom';
import { ICONS, SCRIBBLE_UNDERLINE, SKATER_SILHOUETTE_SVG } from '../icons';
import type { ScreenView, UiActions } from '../types';

type ClothingPart = 'shirt' | 'pants' | 'shoes' | 'hat';

interface Swatch {
  name: string;
  color: string;
}

const CLOTHING_PALETTES: { part: ClothingPart; label: string; colors: Swatch[] }[] = [
  {
    part: 'shirt',
    label: 'SHIRT',
    colors: [
      { name: 'Coral', color: '#e5613f' },
      { name: 'Cream', color: '#f5ead6' },
      { name: 'Teal', color: '#1f8a8c' },
      { name: 'Marigold', color: '#f2b33d' },
      { name: 'Hot Pink', color: '#e3437a' },
      { name: 'Midnight', color: '#232c3a' },
      { name: 'Acid Lime', color: '#b9d44a' },
      { name: 'Sky', color: '#6fb3c4' },
    ],
  },
  {
    part: 'pants',
    label: 'PANTS',
    colors: [
      { name: 'Denim', color: '#33495c' },
      { name: 'Black', color: '#1f1b19' },
      { name: 'Khaki', color: '#b79b6c' },
      { name: 'Olive', color: '#5d6647' },
      { name: 'Rust', color: '#a8412f' },
      { name: 'Bone', color: '#d9c8a8' },
      { name: 'Charcoal', color: '#4a4542' },
    ],
  },
  {
    part: 'shoes',
    label: 'SHOES',
    colors: [
      { name: 'Cream', color: '#f5ead6' },
      { name: 'Ink', color: '#1f1b19' },
      { name: 'Coral', color: '#e5613f' },
      { name: 'Teal', color: '#1f8a8c' },
      { name: 'Marigold', color: '#f2b33d' },
      { name: 'Hot Pink', color: '#e3437a' },
      { name: 'Canvas White', color: '#fbf3e4' },
    ],
  },
  {
    part: 'hat',
    label: 'HAT',
    colors: [
      { name: 'Marigold', color: '#f2b33d' },
      { name: 'Coral', color: '#e5613f' },
      { name: 'Teal', color: '#1f8a8c' },
      { name: 'Cream', color: '#f5ead6' },
      { name: 'Ink', color: '#1f1b19' },
      { name: 'Hot Pink', color: '#e3437a' },
    ],
  },
];

const FALLBACK_DECK = { primary: '#e5613f', accent: '#f2b33d' };
const FALLBACK_WHEEL = '#f2b33d';

function sameColor(a: string, b: string): boolean {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

function makeDeckVisual(primary: string, accent: string, extraClass = ''): HTMLElement {
  const el = h(
    'span',
    { class: `gt-deck-visual ${extraClass}`.trim(), attrs: { 'aria-hidden': 'true' } },
    h('span', { class: 'gt-deck-visual__brand', text: 'GRIP' }),
  );
  setVar(el, '--dk-primary', primary || FALLBACK_DECK.primary);
  setVar(el, '--dk-accent', accent || FALLBACK_DECK.accent);
  return el;
}

/** Locker room: deck graphics, wheel urethane, fit colors, live skater preview, stats + achievements. */
export class CustomizeScreen implements ScreenView {
  readonly el: HTMLElement;
  private readonly headingEl: HTMLElement;
  private readonly headLevelEl: HTMLElement;
  private readonly headTitleEl: HTMLElement;
  private readonly headXpFillEl: HTMLElement;
  private readonly headXpTextEl: HTMLElement;
  private readonly dynamicEl: HTMLElement;

  private data: UiMenuData | null = null;

  constructor(
    private readonly bridge: UiBridge,
    private readonly actions: UiActions,
  ) {
    this.headingEl = h('h1', {
      class: 'gt-page__title',
      id: 'customize-title',
      testid: 'customize-heading',
      attrs: { tabindex: '-1' },
      text: 'CUSTOMIZE',
    });
    this.headLevelEl = h('b', { class: 'cz-headpass__lv', text: 'LV 1' });
    this.headTitleEl = h('span', { class: 'cz-headpass__title', text: 'SIDEWALK REGULAR' });
    this.headXpFillEl = h('i', { attrs: { 'aria-hidden': 'true' } });
    this.headXpTextEl = h('span', { class: 'cz-headpass__xp', text: '0 / 120 XP' });
    this.dynamicEl = h('div', { class: 'cz-dynamic' });

    this.el = h(
      'section',
      {
        class: 'gt-screen gt-page gt-page--customize',
        testid: 'screen-customize',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'customize-title', 'data-screen': 'customize' },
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
              testid: 'btn-customize-back',
              attrs: { type: 'button', 'data-cue': 'ui_back' },
              on: { click: () => this.actions.goBack() },
            },
            h('span', { class: 'gt-btn__icon', html: ICONS.arrowLeft, attrs: { 'aria-hidden': 'true' } }),
            'BACK',
          ),
          h(
            'div',
            { class: 'gt-page__titles' },
            h('span', { class: 'gt-kicker', text: 'THE LOCKER ROOM · FIT CHECK & HARDWARE' }),
            this.headingEl,
            h('span', { class: 'gt-page__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
          ),
          h(
            'div',
            { class: 'cz-headpass' },
            h('span', { class: 'cz-headpass__kicker', text: 'SKATER PASS' }),
            h('div', { class: 'cz-headpass__row' }, this.headLevelEl, this.headTitleEl),
            h('div', { class: 'cz-headpass__bar' }, this.headXpFillEl),
            this.headXpTextEl,
          ),
        ),
      ),
      h('div', { class: 'gt-page__body cz-body' }, this.dynamicEl),
    );
    this.el.hidden = true;
  }

  update(data: UiMenuData): void {
    this.data = data;
    const p = data.progression;
    setText(this.headLevelEl, `LV ${Math.max(1, Math.round(p.level || 1))}`);
    setText(this.headTitleEl, (p.title || 'Sidewalk Regular').toUpperCase());
    setText(this.headXpTextEl, `${formatScore(p.xp)} XP · ${formatScore(p.xpIntoLevel)} / ${formatScore(p.xpForNext)} TO NEXT`);
    setStyle(this.headXpFillEl, 'transform', `scaleX(${clamp(p.levelProgress, 0, 1).toFixed(3)})`);
    this.render();
  }

  onShow(): void {
    focusEl(this.headingEl);
  }

  private getProgression(): ProgressionView {
    return this.data?.progression ?? createEmptyProgression();
  }

  private displayName(cardId: string): string {
    const c = this.data?.challenges.find((x) => x.id === cardId);
    return c?.name ?? cardId;
  }

  private render(): void {
    const data = this.data;
    if (!data) return;
    withFocusPreserved(this.dynamicEl, () => {
      clear(this.dynamicEl);
      const p = data.progression;
      const layout = h(
        'div',
        { class: 'cz-layout' },
        h(
          'div',
          { class: 'cz-left' },
          this.buildPoster(p),
          this.buildStats(p),
          this.buildAchievements(p),
        ),
        h(
          'div',
          { class: 'cz-right' },
          this.buildDecks(p),
          this.buildWheels(p),
          this.buildClothing(p),
        ),
      );
      this.dynamicEl.appendChild(layout);
    });
  }

  // -------------------------------------------------------------------------
  // Preview poster
  // -------------------------------------------------------------------------

  private buildPoster(p: ProgressionView): HTMLElement {
    const deck = p.decks.find((d) => d.equipped) ?? p.decks.find((d) => d.id === p.clothing.equippedDeckId) ?? p.decks[0] ?? null;
    const wheel = p.wheels.find((w) => w.equipped) ?? p.wheels.find((w) => w.id === p.clothing.equippedWheelId) ?? p.wheels[0] ?? null;
    const primary = deck?.primary || FALLBACK_DECK.primary;
    const accent = deck?.accent || FALLBACK_DECK.accent;
    const wheelColor = wheel?.color || p.clothing.equippedWheelId || FALLBACK_WHEEL;

    const poster = h(
      'aside',
      { class: 'cz-poster', attrs: { 'aria-label': 'Live outfit preview' } },
      h('span', { class: 'cz-poster__tape', attrs: { 'aria-hidden': 'true' } }, 'FIT CHECK'),
      h(
        'div',
        { class: 'cz-poster__stage' },
        h('span', { class: 'cz-poster__sun', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'cz-poster__halftone', attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'cz-poster__sil', html: SKATER_SILHOUETTE_SVG }),
        h('span', { class: 'cz-poster__sticker', attrs: { 'aria-hidden': 'true' } }, 'MARISOL', h('br'), 'BAY'),
        h('span', { class: 'cz-poster__stamp', attrs: { 'aria-hidden': 'true' } }, 'LOOKIN’', h('br'), 'FRESH'),
      ),
      h(
        'div',
        { class: 'cz-poster__setup' },
        makeDeckVisual(primary, accent, 'cz-poster__deck'),
        h(
          'div',
          { class: 'cz-poster__setupinfo' },
          h('span', { class: 'cz-poster__kicker', text: 'CURRENT SETUP' }),
          h('strong', { class: 'cz-poster__deckname', testid: 'equipped-deck-name', text: deck ? deck.name : 'No deck selected' }),
          h(
            'span',
            { class: 'cz-poster__wheels' },
            h('i', { class: 'cz-poster__wheelcolor', attrs: { 'aria-hidden': 'true' }, style: `--wheel-color: ${wheelColor}` }),
            h('span', { testid: 'equipped-wheel-name', text: wheel ? wheel.name : 'Stock wheels' }),
          ),
          h('span', { class: 'cz-poster__desc', text: deck?.description || 'Pick a deck graphic to make it yours.' }),
        ),
      ),
    );
    setVar(poster, '--sil-shirt', p.clothing.shirt || CLOTHING_DEFAULTS.shirt);
    setVar(poster, '--sil-pants', p.clothing.pants || CLOTHING_DEFAULTS.pants);
    setVar(poster, '--sil-shoes', p.clothing.shoes || CLOTHING_DEFAULTS.shoes);
    setVar(poster, '--sil-hat', p.clothing.hat || CLOTHING_DEFAULTS.hat);
    setVar(poster, '--sil-deck', primary);
    setVar(poster, '--sil-deck-accent', accent);
    setVar(poster, '--sil-wheel', wheel?.color || FALLBACK_WHEEL);
    return poster;
  }

  // -------------------------------------------------------------------------
  // Decks
  // -------------------------------------------------------------------------

  private requirementFor(deck: ProgressionView['decks'][number]): string {
    const parts: string[] = [];
    if (deck.unlockLevel > 1) parts.push(`REACH LEVEL ${deck.unlockLevel}`);
    if (deck.requiredChallenge) parts.push(`CLEAR “${this.displayName(deck.requiredChallenge)}”`);
    return parts.length ? parts.join(' · ') : 'LOCKED';
  }

  private buildDecks(p: ProgressionView): HTMLElement {
    const grid = h('div', { class: 'cz-decks', testid: 'deck-grid' });
    if (!p.decks.length) {
      grid.appendChild(h('p', { class: 'cz-panel__empty', text: 'No deck graphics loaded yet. Complete challenges to unlock graphics.' }));
    }
    for (const deck of p.decks) {
      const locked = !deck.unlocked;
      const equipped = deck.equipped;
      const btn = h(
        'button',
        {
          class: `cz-deck${equipped ? ' is-equipped' : ''}${locked ? ' is-locked' : ' is-available'}`,
          testid: `deck-option-${deck.id}`,
          attrs: {
            type: 'button',
            'aria-pressed': String(equipped),
            'aria-label': `${deck.name}${equipped ? ' (equipped)' : locked ? ` (locked — ${this.requirementFor(deck)})` : ' — equip deck'}`,
            'data-deck-id': deck.id,
            'data-equipped': String(equipped),
            'data-locked': String(locked),
          },
          on: { click: () => this.equipDeck(deck.id) },
        },
        h(
          'span',
          { class: 'cz-deck__stage' },
          makeDeckVisual(deck.primary, deck.accent),
          locked
            ? h('span', { class: 'cz-deck__lock', attrs: { 'aria-hidden': 'true' } }, h('span', { class: 'cz-deck__lockicon', html: ICONS.lock }))
            : null,
          equipped ? h('span', { class: 'cz-deck__riding', attrs: { 'aria-hidden': 'true' } }, 'RIDING') : null,
        ),
        h('span', { class: 'cz-deck__name', text: deck.name }),
        h(
          'span',
          { class: 'cz-deck__status' },
          equipped ? h('span', { class: 'cz-deck__status-eq' }, h('span', { class: 'cz-deck__ticon', html: ICONS.check, attrs: { 'aria-hidden': 'true' } }), 'RIDING') : null,
          !equipped && !locked ? 'EQUIP' : null,
          locked ? this.requirementFor(deck) : null,
        ),
        h('span', { class: 'cz-deck__desc', text: locked ? 'Locked graphic — see unlock criteria above.' : deck.description || 'Original GRIPTAPE graphic.' }),
      );
      if (locked) btn.disabled = true;
      grid.appendChild(btn);
    }
    return h(
      'section',
      { class: 'cz-panel cz-panel--decks', attrs: { 'aria-label': 'Deck graphics' } },
      h(
        'header',
        { class: 'cz-panel__head' },
        h('h2', { class: 'cz-panel__title', text: 'DECK GRAPHICS' }),
        h('span', { class: 'cz-panel__count', text: `${p.decks.filter((d) => d.unlocked).length}/${p.decks.length} UNLOCKED` }),
      ),
      grid,
    );
  }

  // -------------------------------------------------------------------------
  // Wheels
  // -------------------------------------------------------------------------

  private buildWheels(p: ProgressionView): HTMLElement {
    const grid = h('div', { class: 'cz-wheels', testid: 'wheel-grid' });
    if (!p.wheels.length) {
      grid.appendChild(h('p', { class: 'cz-panel__empty', text: 'No wheel colors loaded yet.' }));
    }
    for (const wheel of p.wheels) {
      const locked = !wheel.unlocked;
      const equipped = wheel.equipped;
      const disc = h(
        'span',
        { class: 'cz-wheel__disc', attrs: { 'aria-hidden': 'true' } },
        h('i', { class: 'cz-wheel__core' }),
      );
      setStyle(disc, '--wheel-color', wheel.color);
      const btn = h(
        'button',
        {
          class: `cz-wheel${equipped ? ' is-equipped' : ''}${locked ? ' is-locked' : ' is-available'}`,
          testid: `wheel-option-${wheel.id}`,
          attrs: {
            type: 'button',
            'aria-pressed': String(equipped),
            'aria-label': `${wheel.name} wheels${equipped ? ' (equipped)' : locked ? ` (locked — reach level ${wheel.unlockLevel})` : ' — equip wheels'}`,
            'data-wheel-id': wheel.id,
            'data-equipped': String(equipped),
            'data-locked': String(locked),
          },
          on: { click: () => this.equipWheel(wheel.id) },
        },
        h('span', { class: 'cz-wheel__discwrap' }, disc, locked ? h('span', { class: 'cz-wheel__lock', html: ICONS.lock, attrs: { 'aria-hidden': 'true' } }) : null),
        h('span', { class: 'cz-wheel__name', text: wheel.name }),
        h(
          'span',
          { class: 'cz-wheel__status' },
          equipped ? 'RIDING' : locked ? `LOCKED · LV ${wheel.unlockLevel}` : 'EQUIP',
        ),
      );
      if (locked) btn.disabled = true;
      grid.appendChild(btn);
    }
    return h(
      'section',
      { class: 'cz-panel cz-panel--wheels', attrs: { 'aria-label': 'Wheel colors' } },
      h(
        'header',
        { class: 'cz-panel__head' },
        h('h2', { class: 'cz-panel__title', text: 'WHEEL URETHANE' }),
        h('span', { class: 'cz-panel__count', text: `${p.wheels.filter((w) => w.unlocked).length}/${p.wheels.length} COLORS` }),
      ),
      grid,
    );
  }

  // -------------------------------------------------------------------------
  // Clothing
  // -------------------------------------------------------------------------

  private buildClothing(p: ProgressionView): HTMLElement {
    const rows = h('div', { class: 'cz-clothing', testid: 'clothing-options' });
    for (const group of CLOTHING_PALETTES) {
      const equippedColor = p.clothing[group.part] || CLOTHING_DEFAULTS[group.part];
      const palette = [...group.colors];
      if (!palette.some((c) => sameColor(c.color, equippedColor))) {
        palette.unshift({ name: 'Custom', color: equippedColor });
      }
      const currentName = palette.find((c) => sameColor(c.color, equippedColor))?.name ?? 'Custom';
      const swatches = h('div', {
        class: 'cz-swatches',
        attrs: { role: 'group', 'aria-label': `${group.label} color` },
      });
      palette.forEach((sw, idx) => {
        const selected = sameColor(sw.color, equippedColor);
        const btn = h(
          'button',
          {
            class: `cz-swatch${selected ? ' is-selected' : ''}`,
            testid: `clothing-${group.part}-${idx}`,
            title: sw.name,
            attrs: {
              type: 'button',
              'aria-pressed': String(selected),
              'aria-label': `${group.label}: ${sw.name}${selected ? ' (equipped)' : ''}`,
              'data-part': group.part,
              'data-color': sw.color,
            },
            on: { click: () => this.equipClothing(group.part, sw.color) },
          },
          selected ? h('span', { class: 'cz-swatch__check', html: ICONS.check, attrs: { 'aria-hidden': 'true' } }) : null,
        );
        setStyle(btn, '--sw', sw.color);
        swatches.appendChild(btn);
      });
      rows.appendChild(
        h(
          'div',
          { class: 'cz-fit-row', attrs: { 'data-part': group.part } },
          h(
            'div',
            { class: 'cz-fit-row__label' },
            h('span', { class: 'cz-fit-row__name', text: group.label }),
            h('span', { class: 'cz-fit-row__current' }, h('i', { style: `--sw: ${equippedColor}`, attrs: { 'aria-hidden': 'true' } }), currentName.toUpperCase()),
          ),
          swatches,
        ),
      );
    }
    return h(
      'section',
      { class: 'cz-panel cz-panel--clothing', attrs: { 'aria-label': 'Clothing colors' } },
      h(
        'header',
        { class: 'cz-panel__head' },
        h('h2', { class: 'cz-panel__title', text: 'FIT CHECK · CLOTHING' }),
        h('span', { class: 'cz-panel__count', text: 'TAP TO WEAR' }),
      ),
      rows,
    );
  }

  // -------------------------------------------------------------------------
  // Stats & achievements
  // -------------------------------------------------------------------------

  private buildStats(p: ProgressionView): HTMLElement {
    const units = this.actions.getSettings().units;
    const s = p.stats;
    const items: { label: string; value: string; testid?: string }[] = [
      { label: 'DISTANCE', value: formatDistance(s.totalDistance, units) },
      { label: 'TRICKS LANDED', value: formatScore(s.totalTricks) },
      { label: 'GRINDS', value: formatScore(s.totalGrinds) },
      { label: 'BAILS', value: formatScore(s.bailCount) },
      { label: 'TIME ROLLED', value: formatPlayTime(s.playSeconds) },
      { label: 'DISTRICTS', value: `${s.districtsVisited.length}/5` },
      { label: 'CHALLENGES', value: `${s.challengesCompleted}/${s.challengesTotal}` },
      { label: 'BEST COMBO', value: formatScore(s.bestCombo || p.bestCombo) },
      { label: 'BEST SCORE', value: formatScore(s.bestScore || p.bestScore) },
    ];
    const dl = h('dl', { class: 'cz-stats' });
    for (const it of items) {
      dl.appendChild(h('div', { class: 'cz-stats__item' }, h('dt', { text: it.label }), h('dd', { text: it.value })));
    }
    return h(
      'section',
      { class: 'cz-panel cz-panel--stats', attrs: { 'aria-label': 'Career stats' } },
      h(
        'header',
        { class: 'cz-panel__head' },
        h('h2', { class: 'cz-panel__title', text: 'STAT SHEET' }),
        h('span', { class: 'cz-panel__count', text: `TOTAL ${formatScore(p.xp)} XP` }),
      ),
      dl,
    );
  }

  private buildAchievements(p: ProgressionView): HTMLElement {
    const unlocked = p.achievements.filter((a) => a.unlocked).length;
    const list = h('ul', { class: 'cz-ach', testid: 'achievements-list' });
    if (!p.achievements.length) {
      list.appendChild(h('li', { class: 'cz-panel__empty', text: 'No achievements loaded yet. Keep skating and they will show up here.' }));
    }
    for (const ach of p.achievements) {
      list.appendChild(
        h(
          'li',
          {
            class: `cz-ach__item${ach.unlocked ? ' is-unlocked' : ' is-locked'}`,
            testid: `achievement-${ach.id}`,
            attrs: { 'data-unlocked': String(ach.unlocked) },
          },
          h(
            'span',
            { class: 'cz-ach__badge', attrs: { 'aria-hidden': 'true' } },
            h('span', { class: 'cz-ach__badgeicon', html: ach.unlocked ? ICONS.star : ICONS.lock }),
          ),
          h(
            'span',
            { class: 'cz-ach__body' },
            h('strong', { class: 'cz-ach__name', text: ach.name }),
            h('span', { class: 'cz-ach__desc', text: ach.description }),
          ),
          h(
            'span',
            { class: 'cz-ach__state', text: ach.unlocked ? (ach.unlockedAt ? `CLEARED ${formatDate(ach.unlockedAt)}` : 'CLEARED') : 'LOCKED' },
          ),
        ),
      );
    }
    return h(
      'section',
      { class: 'cz-panel cz-panel--ach', attrs: { 'aria-label': 'Achievements' } },
      h(
        'header',
        { class: 'cz-panel__head' },
        h('h2', { class: 'cz-panel__title', text: 'PATCH COLLECTION' }),
        h('span', { class: 'cz-panel__count', text: `${unlocked}/${p.achievements.length} EARNED` }),
      ),
      list,
    );
  }

  // -------------------------------------------------------------------------
  // Bridge actions (optimistic so clicks feel instant; bridge stays source of truth)
  // -------------------------------------------------------------------------

  private equipDeck(id: string): void {
    const p = this.data?.progression;
    const deck = p?.decks.find((d) => d.id === id);
    if (!p || !deck || !deck.unlocked || deck.equipped) return;
    try {
      this.bridge.equipDeck(id);
    } catch (err) {
      console.warn('[griptape-ui] equipDeck failed', err);
    }
    for (const d of p.decks) d.equipped = d.id === id;
    p.clothing.equippedDeckId = id;
    if (this.data) this.render();
  }

  private equipWheel(id: string): void {
    const p = this.data?.progression;
    const wheel = p?.wheels.find((w) => w.id === id);
    if (!p || !wheel || !wheel.unlocked || wheel.equipped) return;
    try {
      this.bridge.equipWheel(id);
    } catch (err) {
      console.warn('[griptape-ui] equipWheel failed', err);
    }
    for (const w of p.wheels) w.equipped = w.id === id;
    p.clothing.equippedWheelId = id;
    if (this.data) this.render();
  }

  private equipClothing(part: ClothingPart, color: string): void {
    const p = this.data?.progression;
    if (!p) return;
    if (sameColor(p.clothing[part], color)) return;
    const patch: { shirt?: string; pants?: string; shoes?: string; hat?: string } = {};
    patch[part] = color;
    try {
      this.bridge.equipClothing(patch);
    } catch (err) {
      console.warn('[griptape-ui] equipClothing failed', err);
    }
    p.clothing[part] = color;
    this.render();
  }
}
