import type { AudioTrackInfo, UiBridge, UiMenuData } from '../../contracts';
import {
  clamp,
  formatPlayTime,
  formatScore,
  formatTrackMeta,
  nextTrackId,
  prevTrackId,
  progressFraction,
} from '../format';
import { focusEl, h, setAttr, setClass, setStyle, setText } from '../dom';
import { ICONS, SCRIBBLE_ARROW, SCRIBBLE_UNDERLINE } from '../icons';
import type { ScreenView, UiActions } from '../types';

/** Title screen: transparent overlay over the in-engine golden-hour orbit shot. */
export class TitleScreen implements ScreenView {
  readonly el: HTMLElement;
  private readonly btnFree: HTMLButtonElement;
  // pass
  private readonly passLevelEl: HTMLElement;
  private readonly passTitleEl: HTMLElement;
  private readonly passXpFillEl: HTMLElement;
  private readonly passXpTextEl: HTMLElement;
  private readonly passBestEl: HTMLElement;
  private readonly passDoneEl: HTMLElement;
  private readonly passTimeEl: HTMLElement;
  // music
  private readonly musicCard: HTMLElement;
  private readonly musicTitleBtn: HTMLButtonElement;
  private readonly musicMetaEl: HTMLElement;
  private readonly musicPlayBtn: HTMLButtonElement;
  private readonly musicPrevBtn: HTMLButtonElement;
  private readonly musicNextBtn: HTMLButtonElement;
  private readonly versionEl: HTMLElement;
  // state
  private tracks: AudioTrackInfo[] = [];
  private currentTrackId: string | null = null;
  private musicPlaying = false;

  constructor(
    private readonly bridge: UiBridge,
    private readonly actions: UiActions,
  ) {
    this.btnFree = h(
      'button',
      {
        class: 'gt-btn gt-btn--primary title-cta__primary',
        testid: 'btn-free-skate',
        attrs: { type: 'button', 'aria-label': 'Start Free Skate' },
        on: { click: () => this.bridge.startFreeSkate() },
      },
      h('span', { class: 'title-cta__num', text: '01' }),
      h('span', { class: 'title-cta__label', text: 'START FREE SKATE' }),
      h('span', { class: 'gt-btn__icon title-cta__go', html: ICONS.arrowRight, attrs: { 'aria-hidden': 'true' } }),
    );

    const secondaryDefs: { id: string; label: string; testid: string; cue: string; onClick: () => void }[] = [
      { id: 'tutorial', label: 'TUTORIAL', testid: 'btn-tutorial', cue: 'ui_select', onClick: () => this.bridge.startTutorial() },
      { id: 'challenges', label: 'CHALLENGES', testid: 'btn-challenges', cue: 'ui_open', onClick: () => this.actions.openScreen('challenges', 'title') },
      { id: 'customize', label: 'CUSTOMIZE', testid: 'btn-customize', cue: 'ui_open', onClick: () => this.actions.openScreen('customize', 'title') },
      { id: 'settings', label: 'SETTINGS', testid: 'btn-settings', cue: 'ui_open', onClick: () => this.actions.openScreen('settings', 'title') },
      { id: 'controls', label: 'CONTROLS', testid: 'btn-controls', cue: 'ui_open', onClick: () => this.actions.openScreen('controls', 'title') },
      { id: 'credits', label: 'CREDITS', testid: 'btn-credits', cue: 'ui_open', onClick: () => this.actions.openScreen('credits', 'title') },
    ];
    const menu = h(
      'nav',
      { class: 'title-menu', attrs: { 'aria-label': 'Main menu' } },
      h(
        'div',
        { class: 'title-cta' },
        this.btnFree,
        h('span', { class: 'title-cta__scribble', html: SCRIBBLE_ARROW, attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'title-cta__note', text: 'no rules · just roll' }),
      ),
      h(
        'div',
        { class: 'title-cta__grid' },
        ...secondaryDefs.map((def, i) =>
          h(
            'button',
            {
              class: 'gt-btn gt-btn--paper title-cta__btn',
              testid: def.testid,
              attrs: { type: 'button', 'data-cue': def.cue, 'data-menu': def.id },
              on: { click: def.onClick },
            },
            h('span', { class: 'title-cta__num', text: `0${i + 2}` }),
            h('span', { class: 'title-cta__label', text: def.label }),
          ),
        ),
      ),
    );

    // --- Skater pass (progression badge) -------------------------------------
    this.passLevelEl = h('span', { class: 'title-pass__lv', text: '1' });
    this.passTitleEl = h('strong', { class: 'title-pass__title', text: 'SIDEWALK REGULAR' });
    this.passXpFillEl = h('i', { attrs: { 'aria-hidden': 'true' } });
    this.passXpTextEl = h('span', { class: 'title-pass__xptext', text: '0 / 120 XP' });
    this.passBestEl = h('b', { text: '0' });
    this.passDoneEl = h('b', { text: '0/0' });
    this.passTimeEl = h('b', { text: '0s' });
    const passCard = h(
      'aside',
      { class: 'title-pass', testid: 'title-progression', attrs: { 'aria-label': 'Skater progression' } },
      h('span', { class: 'title-pass__tape', attrs: { 'aria-hidden': 'true' } }),
      h(
        'div',
        { class: 'title-pass__stamp' },
        h('span', { class: 'title-pass__lvlabel', text: 'LV' }),
        this.passLevelEl,
      ),
      h(
        'div',
        { class: 'title-pass__body' },
        h('span', { class: 'title-pass__kicker', text: 'SKATER PASS · MARISOL BAY' }),
        this.passTitleEl,
        h('div', { class: 'title-pass__xp' }, h('div', { class: 'title-pass__xpbar' }, this.passXpFillEl), this.passXpTextEl),
        h(
          'div',
          { class: 'title-pass__stats' },
          h('div', {}, h('span', { text: 'BEST SCORE' }), this.passBestEl),
          h('div', {}, h('span', { text: 'CHALLENGES' }), this.passDoneEl),
          h('div', {}, h('span', { text: 'TIME ROLLED' }), this.passTimeEl),
        ),
      ),
    );

    // --- Now playing strip ------------------------------------------------------
    this.musicTitleBtn = h('button', {
      class: 'title-music__title',
      testid: 'title-music-title',
      title: 'Click for the next track',
      attrs: { type: 'button' },
      on: { click: () => this.cycleTrack(1) },
    }, '—');
    this.musicMetaEl = h('span', { class: 'title-music__meta', text: 'AWAITING THE TAPE DECK' });
    this.musicPlayBtn = h(
      'button',
      {
        class: 'title-music__play',
        testid: 'title-music-play',
        attrs: { type: 'button', 'aria-label': 'Play music', 'aria-pressed': 'false' },
        on: { click: () => this.togglePlay() },
      },
      h('span', { class: 'title-music__ico title-music__ico--play', html: ICONS.play, attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: 'title-music__ico title-music__ico--pause', html: ICONS.pause, attrs: { 'aria-hidden': 'true' } }),
    );
    this.musicPrevBtn = h('button', {
      class: 'title-music__btn',
      testid: 'title-music-prev',
      title: 'Previous track',
      attrs: { type: 'button', 'aria-label': 'Previous track' },
      on: { click: () => this.cycleTrack(-1) },
    }, h('span', { class: 'gt-btn__icon', html: ICONS.prev, attrs: { 'aria-hidden': 'true' } }));
    this.musicNextBtn = h('button', {
      class: 'title-music__btn',
      testid: 'title-music-next',
      title: 'Next track',
      attrs: { type: 'button', 'aria-label': 'Next track' },
      on: { click: () => this.cycleTrack(1) },
    }, h('span', { class: 'gt-btn__icon', html: ICONS.next, attrs: { 'aria-hidden': 'true' } }));
    this.musicCard = h(
      'div',
      { class: 'title-music', testid: 'title-music' },
      h('span', { class: 'title-music__grip', attrs: { 'aria-hidden': 'true' } }),
      h('div', { class: 'title-music__controls' }, this.musicPrevBtn, this.musicPlayBtn, this.musicNextBtn),
      h(
        'div',
        { class: 'title-music__info' },
        h(
          'span',
          { class: 'title-music__kicker' },
          h('span', { class: 'title-music__vu', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'), h('i'), h('i')),
          'NOW PLAYING · 101.3 FM',
        ),
        this.musicTitleBtn,
        this.musicMetaEl,
      ),
      h('span', { class: 'title-music__cassette', html: ICONS.cassette, attrs: { 'aria-hidden': 'true' } }),
    );

    this.versionEl = h('span', { class: 'title-foot__ver', testid: 'title-version', text: 'v1.0.0' });

    this.el = h(
      'section',
      {
        class: 'gt-screen gt-title',
        testid: 'screen-title',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'title-heading', 'data-screen': 'title' },
      },
      h('div', { class: 'gt-title__vignette', attrs: { 'aria-hidden': 'true' } }),
      h('div', { class: 'gt-title__scan', attrs: { 'aria-hidden': 'true' } }),
      h(
        'div',
        { class: 'gt-title__osd', attrs: { 'aria-hidden': 'true' } },
        h('span', { class: 'gt-title__osd-play' }, h('i'), 'PLAY'),
        h('span', { text: 'SP' }),
        h('span', { text: '6:42 PM' }),
      ),
      h(
        'div',
        { class: 'gt-title__main' },
        h(
          'div',
          { class: 'title-hero' },
          h(
            'div',
            { class: 'title-kicker' },
            h('span', { class: 'title-kicker__sun', html: ICONS.sun, attrs: { 'aria-hidden': 'true' } }),
            h('span', { text: 'ISSUE #01 · THE GOLDEN HOUR TAPE' }),
          ),
          h(
            'div',
            { class: 'title-wordmark-wrap' },
            h('div', { class: 'title-tape', attrs: { 'aria-hidden': 'true' } }),
            h('div', { class: 'title-halftone', attrs: { 'aria-hidden': 'true' } }),
            h(
              'h1',
              { class: 'title-wordmark', id: 'title-heading', testid: 'title-wordmark', attrs: { 'aria-label': 'GRIPTAPE' } },
              h('span', { class: 'wm-grip', text: 'GRIP', attrs: { 'aria-hidden': 'true' } }),
              h('span', { class: 'wm-tape', text: 'TAPE', attrs: { 'aria-hidden': 'true' } }),
            ),
            h('span', { class: 'title-underline', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
            h(
              'span',
              { class: 'title-sticker-round', attrs: { 'aria-hidden': 'true' } },
              h('span', { text: 'EST. 1998' }),
              h('b', { text: 'GRIP' }),
              h('span', { text: 'SKATE CO.' }),
            ),
          ),
          h(
            'p',
            { class: 'title-tagline' },
            h('span', { class: 'title-tagline__main', text: 'FIRST-PERSON SKATEBOARDING' }),
            h('span', { class: 'title-tagline__sub' }, '★ MARISOL BAY — GOLDEN HOUR ★'),
          ),
          h('p', { class: 'title-blurb', text: 'Five districts. One endless golden hour. Cruise, trick, grind and flow — no rules, just lines.' }),
          menu,
        ),
        h('aside', { class: 'title-side', attrs: { 'aria-label': 'Skater pass and music' } }, passCard, this.musicCard),
      ),
      h(
        'footer',
        { class: 'title-foot' },
        h('span', { class: 'title-foot__flavor' }, h('i', { attrs: { 'aria-hidden': 'true' } }), 'MARISOL BAY · 6:42 PM · 24°C · WAX ON'),
        h('span', { class: 'title-foot__copy', text: '© 1998–2026 GRIPTAPE SKATE CO. · 100% PROCEDURAL' }),
        this.versionEl,
      ),
    );

    this.applyMusic();
  }

  update(data: UiMenuData): void {
    this.applyPass(data);
    this.tracks = data.tracks;
    this.currentTrackId = data.currentTrackId;
    this.musicPlaying = data.musicPlaying;
    this.applyMusic();
    setText(this.versionEl, `v${data.version}`);
  }

  onShow(): void {
    focusEl(this.btnFree);
  }

  private applyPass(data: UiMenuData): void {
    const p = data.progression;
    const done = data.challenges.length
      ? data.challenges.filter((c) => c.status === 'completed').length
      : p.stats.challengesCompleted;
    const total = data.challenges.length || p.stats.challengesTotal;
    setText(this.passLevelEl, String(Math.max(1, Math.round(p.level || 1))));
    setText(this.passTitleEl, (p.title || 'Sidewalk Regular').toUpperCase());
    const frac = clamp(Number.isFinite(p.levelProgress) ? p.levelProgress : progressFraction(p.xpIntoLevel, p.xpForNext), 0, 1);
    setStyle(this.passXpFillEl, 'transform', `scaleX(${frac.toFixed(3)})`);
    setText(this.passXpTextEl, `${formatScore(p.xpIntoLevel)} / ${formatScore(p.xpForNext)} XP`);
    setText(this.passBestEl, formatScore(p.bestScore));
    setText(this.passDoneEl, `${done}/${total}`);
    setText(this.passTimeEl, formatPlayTime(p.stats.playSeconds));
  }

  private currentTrack(): AudioTrackInfo | null {
    if (!this.tracks.length) return null;
    return this.tracks.find((t) => t.id === this.currentTrackId) ?? this.tracks[0];
  }

  private applyMusic(): void {
    const track = this.currentTrack();
    const hasTracks = this.tracks.length > 0;
    setClass(this.musicCard, 'is-playing', this.musicPlaying && !!track);
    setClass(this.musicCard, 'is-empty', !track);
    setAttr(this.musicCard, 'data-track-id', track ? track.id : '');
    if (track) {
      setText(this.musicTitleBtn, track.title);
      setAttr(this.musicTitleBtn, 'aria-label', `Now playing: ${track.title} by ${track.artist}. Click for the next track.`);
      const meta1 = h('span', { class: 'title-music__meta-line', text: track.artist || 'Unknown Artist' });
      const meta2 = h('span', {
        class: 'title-music__meta-line',
        text: formatTrackMeta({ artist: '', genre: track.genre, bpm: track.bpm }),
      });
      this.musicMetaEl.replaceChildren(meta1, meta2);
      setAttr(this.musicMetaEl, 'title', formatTrackMeta(track));
    } else {
      setText(this.musicTitleBtn, 'NO SIGNAL');
      setAttr(this.musicTitleBtn, 'aria-label', 'No tracks available');
      this.musicMetaEl.replaceChildren(h('span', { class: 'title-music__meta-line', text: 'AWAITING THE TAPE DECK' }));
      setAttr(this.musicMetaEl, 'title', '');
    }
    setAttr(this.musicPlayBtn, 'aria-label', this.musicPlaying ? 'Pause music' : 'Play music');
    setAttr(this.musicPlayBtn, 'aria-pressed', String(this.musicPlaying));
    this.musicPlayBtn.disabled = !hasTracks;
    this.musicPrevBtn.disabled = !hasTracks;
    this.musicNextBtn.disabled = !hasTracks;
    this.musicTitleBtn.disabled = !hasTracks;
  }

  private togglePlay(): void {
    if (!this.tracks.length) return;
    this.musicPlaying = !this.musicPlaying;
    this.applyMusic();
    try {
      this.bridge.toggleMusic();
    } catch (err) {
      console.warn('[griptape-ui] toggleMusic failed', err);
    }
  }

  private cycleTrack(dir: 1 | -1): void {
    if (!this.tracks.length) return;
    const next = dir > 0 ? nextTrackId(this.tracks, this.currentTrackId) : prevTrackId(this.tracks, this.currentTrackId);
    if (!next) return;
    this.currentTrackId = next;
    this.applyMusic();
    try {
      this.bridge.selectMusicTrack(next);
    } catch (err) {
      console.warn('[griptape-ui] selectMusicTrack failed', err);
    }
  }
}


