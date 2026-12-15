import type { AudioTrackInfo, UiBridge, UiMenuData } from '../../contracts';
import { clear, focusEl, h, setText } from '../dom';
import { ICONS, SCRIBBLE_UNDERLINE } from '../icons';
import type { ScreenView, UiActions } from '../types';

/** House lineup shown only if the bridge has no track metadata yet. */
const HOUSE_TRACKS: Pick<AudioTrackInfo, 'title' | 'artist' | 'genre' | 'bpm'>[] = [
  { title: 'Wax Poetic', artist: 'The Marigold Four', genre: 'Skate Punk', bpm: 172 },
  { title: 'Sidewalk Radio', artist: '101.3 FM Crew', genre: 'Breakbeat', bpm: 136 },
  { title: 'Marigold Nights', artist: 'Poe & Co. Session', genre: 'Lo-Fi Hip-Hop', bpm: 86 },
  { title: 'Saltline', artist: 'Coral Bay Surf Club', genre: 'Alternative / Synth Rock', bpm: 118 },
];

const TECH: { name: string; role: string }[] = [
  { name: 'Three.js', role: 'WebGL2 rendering, geometry and golden-hour lighting' },
  { name: 'Rapier 3D', role: '@dimforge/rapier3d-compat — static world collision and spatial queries' },
  { name: 'Vite', role: 'Dev server and production bundling' },
  { name: 'TypeScript', role: 'Strict, contract-driven game and UI code' },
  { name: 'Web Audio API', role: 'Procedural sound effects, ambience and live-synthesized music' },
  { name: 'HTML · CSS · SVG', role: 'This DOM overlay, zine typography and hand-drawn ornament' },
];

const CREW: { role: string; name: string }[] = [
  { role: 'A GAME BY', name: 'GRIPTAPE Skate Co. · Marisol Bay, CA' },
  { role: 'DIRECTION & WORLD', name: 'Embarcadero Plaza to Coral Bay — built in code' },
  { role: 'DECK GRAPHICS', name: 'Curb Appeal Skates · Low Tide Wheels' },
  { role: 'BROADCAST HOME', name: 'Sidewalk Radio 101.3 FM' },
  { role: 'WAX & HARDWARE', name: 'Wax Poetic Wax · Marigold Hardware' },
  { role: 'LATE SHIFT FUEL', name: 'Poe & Co. Coffee · Grit & Gold Burgers' },
  { role: 'SPECIAL THANKS', name: 'Everyone who ever waxed a ledge for the crew.' },
];

/** Back page colophon: who made GRIPTAPE, how, and with what. */
export class CreditsScreen implements ScreenView {
  readonly el: HTMLElement;
  private readonly headingEl: HTMLElement;
  private readonly tracksEl: HTMLElement;
  private readonly versionEl: HTMLElement;
  private tracksSig = '';

  constructor(
    private readonly bridge: UiBridge,
    private readonly actions: UiActions,
  ) {
    this.headingEl = h('h1', {
      class: 'gt-page__title',
      id: 'credits-title',
      testid: 'credits-heading',
      attrs: { tabindex: '-1' },
      text: 'CREDITS',
    });
    this.tracksEl = h('ol', { class: 'cr-tracks', testid: 'credits-tracks' });
    this.versionEl = h('span', { class: 'cr-version', testid: 'credits-version', text: 'v1.0.0' });

    const statement = h(
      'section',
      { class: 'cr-card cr-card--statement', attrs: { 'aria-label': 'About GRIPTAPE' } },
      h('span', { class: 'cr-tape', attrs: { 'aria-hidden': 'true' } }, 'BACK PAGE'),
      h(
        'div',
        { class: 'cr-wordmark', attrs: { role: 'img', 'aria-label': 'GRIPTAPE' } },
        h('span', { text: 'GRIP' }),
        h('span', { class: 'is-accent', text: 'TAPE' }),
      ),
      h('span', { class: 'cr-scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
      h('p', { class: 'cr-lead' }, 'GRIPTAPE is an original first-person skateboarding game about speed, flow and creative lines in a golden-hour coastal city.'),
      h('p', { class: 'cr-copy' }, 'Every district, deck graphic, effect, sound and line of code was made for this project, with the Terry rider model extracted from the supplied Terry-Revised.blend. No stock art, no sample packs, no external runtime assets — just a small crew, a hot tape deck and five connected districts.'),
      h(
        'div',
        { class: 'cr-stamps' },
        h('span', { class: 'cr-stamp' }, h('b', { text: '100%' }), h('span', { text: 'IN-BUNDLE VISUALS' })),
        h('span', { class: 'cr-stamp cr-stamp--teal' }, h('b', { text: '100%' }), h('span', { text: 'PROCEDURAL AUDIO' })),
        h('span', { class: 'cr-stamp cr-stamp--ink' }, h('b', { text: '0' }), h('span', { text: 'EXTERNAL ASSETS' })),
      ),
    );

    const soundtrack = h(
      'section',
      { class: 'cr-card cr-card--tracks', attrs: { 'aria-labelledby': 'cr-h-tracks' } },
      h('h2', { class: 'cr-card__title', id: 'cr-h-tracks' }, h('span', { class: 'cr-card__icon', html: ICONS.cassette, attrs: { 'aria-hidden': 'true' } }), 'THE SOUNDTRACK'),
      this.tracksEl,
      h('p', { class: 'cr-note', text: 'Four original pieces, sequenced and synthesized live in your browser. No samples, no streams — just oscillators with attitude.' }),
    );

    const tech = h(
      'section',
      { class: 'cr-card cr-card--tech', attrs: { 'aria-labelledby': 'cr-h-tech' } },
      h('h2', { class: 'cr-card__title', id: 'cr-h-tech', text: 'BUILT WITH' }),
      h(
        'ul',
        { class: 'cr-tech' },
        ...TECH.map((t) =>
          h('li', { class: 'cr-tech__row' }, h('strong', { class: 'cr-tech__name', text: t.name }), h('span', { class: 'cr-tech__role', text: t.role })),
        ),
      ),
    );

    const attribution = h(
      'section',
      { class: 'cr-card cr-card--assets', attrs: { 'aria-labelledby': 'cr-h-assets' } },
      h('h2', { class: 'cr-card__title', id: 'cr-h-assets' }, h('span', { class: 'cr-card__icon', html: ICONS.info, attrs: { 'aria-hidden': 'true' } }), 'ASSET ATTRIBUTION'),
      h(
        'ul',
        { class: 'cr-plain' },
        h('li', {}, h('b', { text: 'No external runtime assets. ' }), 'Every texture, model, sound and font ships inside the bundle; GRIPTAPE makes zero network requests for art, audio, fonts or data.'),
        h('li', {}, h('b', { text: 'Visuals: ' }), 'Procedural Three.js geometry, code-drawn canvas textures, CSS halftones, tape strips and hand-authored SVG iconography — plus the Terry rider model, baked from the supplied Terry-Revised.blend into atlases and limb illustrations shipped in src/player/terry.'),
        h('li', {}, h('b', { text: 'Audio: ' }), '100% procedural — Web Audio synthesis for board sounds, ambience, UI cues and the four-track soundtrack.'),
        h('li', {}, h('b', { text: 'Typography: ' }), 'system and local fonts only (Impact / Haettenschweiler-style condensed display, Georgia editorial serif, local monospace). No webfont downloads.'),
        h('li', {}, h('b', { text: 'Libraries: ' }), 'Three.js (MIT), Rapier 3D (@dimforge/rapier3d-compat, Apache-2.0), Vite (MIT), TypeScript (Apache-2.0).'),
        h('li', {}, h('b', { text: 'Brands & places: ' }), 'GRIPTAPE, Marisol Bay and all crew names are original fiction. Any resemblance to your local spot is pure golden hour.'),
      ),
    );

    const crew = h(
      'section',
      { class: 'cr-card cr-card--crew', attrs: { 'aria-labelledby': 'cr-h-crew' } },
      h('h2', { class: 'cr-card__title', id: 'cr-h-crew', text: 'CREW & SHOUTS' }),
      h(
        'dl',
        { class: 'cr-crew' },
        ...CREW.map((c) => h('div', { class: 'cr-crew__row' }, h('dt', { text: c.role }), h('dd', { text: c.name }))),
      ),
    );

    const backRow = h(
      'div',
      { class: 'cr-foot' },
      h(
        'button',
        {
          class: 'gt-btn gt-btn--primary',
          testid: 'btn-credits-back',
          attrs: { type: 'button', 'data-cue': 'ui_back' },
          on: { click: () => this.actions.goBack() },
        },
        h('span', { class: 'gt-btn__icon', html: ICONS.arrowLeft, attrs: { 'aria-hidden': 'true' } }),
        'BACK TO THE TAPE',
      ),
      h('span', { class: 'cr-foot__copy', text: '© 1998–2026 GRIPTAPE SKATE CO. · MARISOL BAY · ONE ENDLESS GOLDEN HOUR' }),
      this.versionEl,
    );

    this.el = h(
      'section',
      {
        class: 'gt-screen gt-page gt-page--credits',
        testid: 'screen-credits',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'credits-title', 'data-screen': 'credits' },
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
              testid: 'btn-credits-topback',
              attrs: { type: 'button', 'data-cue': 'ui_back' },
              on: { click: () => this.actions.goBack() },
            },
            h('span', { class: 'gt-btn__icon', html: ICONS.arrowLeft, attrs: { 'aria-hidden': 'true' } }),
            'BACK',
          ),
          h(
            'div',
            { class: 'gt-page__titles' },
            h('span', { class: 'gt-kicker', text: 'COLOPHON · THE BACK PAGE · ISSUE #01' }),
            this.headingEl,
            h('span', { class: 'gt-page__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
          ),
          h('p', { class: 'cr-headnote', text: 'Made with hot tar, cold coffee and an unreasonable love for the sound of urethane on marble.' }),
        ),
      ),
      h(
        'div',
        { class: 'gt-page__body cr-body' },
        h(
          'div',
          { class: 'cr-layout' },
          h('div', { class: 'cr-col' }, statement, attribution, tech),
          h('div', { class: 'cr-col' }, soundtrack, crew, backRow),
        ),
      ),
    );
    this.el.hidden = true;

    this.renderTracks(null);
  }

  update(data: UiMenuData): void {
    setText(this.versionEl, `v${data.version}`);
    this.renderTracks(data.tracks.length ? data.tracks : null);
  }

  onShow(): void {
    focusEl(this.headingEl);
  }

  private renderTracks(tracks: readonly AudioTrackInfo[] | null): void {
    const useFallback = !tracks || tracks.length === 0;
    const list = useFallback ? HOUSE_TRACKS : tracks;
    const sig = list.map((t) => `${t.title}|${t.artist}|${t.genre}|${t.bpm}`).join('~') + (useFallback ? '|fb' : '');
    if (sig === this.tracksSig) return;
    this.tracksSig = sig;
    clear(this.tracksEl);
    list.forEach((t, i) => {
      const bpm = Number.isFinite(t.bpm) && t.bpm > 0 ? `${Math.round(t.bpm)} BPM` : '';
      this.tracksEl.appendChild(
        h(
          'li',
          { class: 'cr-track' },
          h('span', { class: 'cr-track__num', text: String(i + 1).padStart(2, '0') }),
          h(
            'span',
            { class: 'cr-track__body' },
            h('strong', { class: 'cr-track__title', text: t.title }),
            h('span', { class: 'cr-track__artist', text: `by ${t.artist}` }),
          ),
          h('span', { class: 'cr-track__meta' }, h('span', { text: t.genre }), bpm ? h('b', { text: bpm }) : null),
        ),
      );
    });
    if (useFallback) {
      this.tracksEl.appendChild(
        h('li', { class: 'cr-tracks__note', text: 'House lineup — live track metadata loads with the audio system.' }),
      );
    }
  }
}
