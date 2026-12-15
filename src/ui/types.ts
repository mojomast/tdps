import type { AudioCue, GameSettings, HudState, UiMenuData } from '../contracts';

export type ScreenName =
  | 'title'
  | 'none'
  | 'pause'
  | 'challenges'
  | 'settings'
  | 'controls'
  | 'customize'
  | 'credits';

export type MenuScreenName = Exclude<ScreenName, 'none'>;

/** Parent screen a nested menu returns to on Escape/Backspace. `null` = top level. */
export type BackTarget = 'title' | 'pause' | null;

/** Internal helpers GameUI hands to each screen. */
export interface UiActions {
  /** Internal navigation helper — opens a screen and remembers where Back/Escape returns. */
  openScreen(screen: MenuScreenName, backTo: BackTarget): void;
  /** Back button behaviour: same rules as Escape. */
  goBack(): void;
  /** Re-read `bridge.getMenuData()` and re-render the active screen. */
  refreshMenuData(): void;
  getLastHud(): HudState | null;
  getSettings(): Readonly<GameSettings>;
  playCue(cue: AudioCue): void;
}

export interface ScreenView {
  readonly el: HTMLElement;
  /** Refresh dynamic content from menu data (called on show + setMenuData). */
  update(data: UiMenuData): void;
  /** Called after the screen becomes visible; moves focus to heading/primary control. */
  onShow?(): void;
  onHide?(): void;
}
