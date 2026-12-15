import type { UiBridge, UiMenuData } from '../../contracts';
import { formatPlayTime, formatScore, nextTrackId, prevTrackId } from '../format';
import { focusEl, h, setAttr, setText } from '../dom';
import { ICONS } from '../icons';
import type { ScreenView, UiActions } from '../types';
import './title.css';

const icon = (html: string) => h('span', { class: 'cover-icon', html, attrs: { 'aria-hidden': 'true' } });
const line = (path: string) => icon(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="${path}"/></svg>`);

export class TitleScreen implements ScreenView {
  readonly el: HTMLElement;
  private readonly free: HTMLButtonElement;
  private readonly level = h('strong');
  private readonly rank = h('b');
  private readonly xp = h('small');
  private readonly fill = h('i');
  private readonly pass = h('aside', { testid: 'title-progression', class: 'cover-pass' },
    this.level, h('div', {}, this.rank, h('div', {}, this.fill), this.xp));
  private readonly track = h('button', { testid: 'title-music-title', title: 'Next track', on: { click: () => this.cycle(1) } });
  private readonly artist = h('span');
  private readonly play = h('button', { testid: 'title-music-play', on: { click: () => this.bridge.toggleMusic() } });
  private data?: UiMenuData;

  constructor(private readonly bridge: UiBridge, actions: UiActions) {
    const mode = (id: string, label: string, glyph: HTMLElement, click: () => void) => h('button', {
      class: 'cover-mode', testid: `btn-${id}`, attrs: { type: 'button', 'aria-label': id === 'free-skate' ? 'Start Free Skate' : label }, on: { click },
    }, glyph, h('span', { text: label }), id === 'hunted' && h('b', { text: 'NEW' }), icon(ICONS.arrowRight));
    this.free = mode('free-skate', 'Free Skate', line('M2 9q1 4 5 4h10q4 0 5-4M7 16v1m10-1v1'), () => bridge.startFreeSkate());
    const secondary = (id: 'challenges' | 'customize' | 'tutorial' | 'controls' | 'settings' | 'credits', glyph: HTMLElement) =>
      h('button', { testid: `btn-${id}`, attrs: { 'data-cue': 'ui_open' }, on: {
        click: () => id === 'tutorial' ? bridge.startTutorial() : actions.openScreen(id, 'title'),
      } }, glyph, id);
    const menu = h('nav', { class: 'cover-menu', attrs: { 'aria-label': 'Main menu' } },
      this.free,
      mode('hunted', 'Hunted', line('M12 2v5m0 10v5M2 12h5m10 0h5M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 12h.1'), () => bridge.startHunted()),
      mode('operation-kickflip', 'Operation Kickflip', icon(ICONS.bolt), () => bridge.openOperation()),
      h('div', { class: 'cover-links' },
        secondary('tutorial', line('M2 9 12 4l10 5-10 5zM6 12v5q6 4 12 0v-5m4-3v7')),
        secondary('challenges', line('M7 4h10v5a5 5 0 0 1-10 0zM7 6H3q0 6 5 6m9-6h4q0 6-5 6m-4 2v6m-4 0h8')),
        secondary('customize', line('M8 4 2 7l2 5 3-1v9h10v-9l3 1 2-5-6-3q-4 6-8 0Z')),
        secondary('settings', line('M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4h4v4H8zM14 10h4v4h-4zM6 16h4v4H6z')),
        secondary('controls', line('M7 6h10q3 0 4 5l1 6q-1 4-6-1H8q-5 5-6 1l1-6q1-5 4-5ZM6 11h4m-2-2v4m7-1h.2M18 10h.2')),
        secondary('credits', icon(ICONS.info))));
    const items = [...menu.querySelectorAll('button')];
    menu.onkeydown = e => {
      const delta = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0;
      if (!delta) return;
      e.preventDefault();
      focusEl(items[(items.indexOf(e.target as HTMLButtonElement) + delta + items.length) % items.length]);
    };
    const skip = (dir: 1 | -1) => h('button', { testid: `title-music-${dir > 0 ? 'next' : 'prev'}`,
      attrs: { 'aria-label': dir > 0 ? 'Next track' : 'Previous track' }, on: { click: () => this.cycle(dir) } }, icon(dir > 0 ? ICONS.next : ICONS.prev));
    this.el = h('section', { class: 'gt-screen cover', testid: 'screen-title', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'title-heading', 'data-screen': 'title' } },
      h('div', { class: 'cover-art' }), h('div', { class: 'cover-rider' }),
      h('main', { class: 'cover-main' },
        h('div', { class: 'cover-locale' }, icon(ICONS.sun), 'Marisol Bay', h('i'), 'Skate Co.'),
        h('h1', { id: 'title-heading', testid: 'title-wordmark' }, 'GRIP', h('span', { text: 'TAPE' })), menu),
      this.pass,
      h('footer', {},
        h('div', { class: 'cover-music', testid: 'title-music' }, icon(ICONS.cassette),
          h('div', {}, this.track, this.artist), skip(-1), this.play, skip(1)),
        h('div', { class: 'cover-keys' }, h('kbd', {}, '↑'), h('kbd', {}, '↓'), 'Navigate', h('kbd', {}, 'Enter'), 'Select')));
  }

  onShow() { focusEl(this.free); }

  update(data: UiMenuData) {
    this.data = data;
    const p = data.progression;
    setText(this.level, `LV ${p.level}`);
    setText(this.rank, p.title);
    setText(this.xp, `${formatScore(p.xpIntoLevel)} / ${formatScore(p.xpForNext)} XP`);
    this.fill.style.transform = `scaleX(${p.levelProgress})`;
    this.pass.title = `Best: ${formatScore(p.bestScore)} · ${p.stats.challengesCompleted}/${p.stats.challengesTotal} challenges · ${formatPlayTime(p.stats.playSeconds)}`;
    const song = data.tracks.find(t => t.id === data.currentTrackId) ?? data.tracks[0];
    setText(this.track, song?.title ?? 'No signal');
    setText(this.artist, song?.artist ?? '');
    setAttr(this.play, 'aria-label', data.musicPlaying ? 'Pause music' : 'Play music');
    setAttr(this.play, 'aria-pressed', String(data.musicPlaying));
    this.play.innerHTML = data.musicPlaying ? ICONS.pause : ICONS.play;
  }

  private cycle(dir: number) {
    if (!this.data) return;
    const { tracks, currentTrackId } = this.data;
    const id = (dir > 0 ? nextTrackId : prevTrackId)(tracks, currentTrackId);
    if (id) this.bridge.selectMusicTrack(id);
  }
}
