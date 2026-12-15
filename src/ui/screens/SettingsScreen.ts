import type { GameSettings, QualityLevel, UiBridge, UiMenuData } from '../../contracts';
import { clamp, formatSettingValue } from '../format';
import { focusEl, h, setStyle, setText } from '../dom';
import { ICONS, SCRIBBLE_UNDERLINE } from '../icons';
import type { ScreenView, UiActions } from '../types';

type SettingKey = keyof GameSettings;

interface ControlBinding {
  key: SettingKey;
  kind: 'range' | 'checkbox' | 'select' | 'radio';
  input: HTMLInputElement | HTMLSelectElement;
  output: HTMLElement | null;
  radioValue?: string;
}

const QUALITY_OPTIONS: { value: QualityLevel; label: string }[] = [
  { value: 'low', label: 'LOW — BATTERY SAVER' },
  { value: 'medium', label: 'MEDIUM — BALANCED' },
  { value: 'high', label: 'HIGH — RECOMMENDED' },
  { value: 'ultra', label: 'ULTRA — FULL GLORY' },
];

/** Control room: every setting is bound live to the SettingsStore. */
export class SettingsScreen implements ScreenView {
  readonly el: HTMLElement;
  private readonly headingEl: HTMLElement;
  private readonly btnReset: HTMLButtonElement;
  private readonly bindings: ControlBinding[] = [];

  constructor(
    private readonly bridge: UiBridge,
    private readonly actions: UiActions,
  ) {
    this.headingEl = h('h1', {
      class: 'gt-page__title',
      id: 'settings-title',
      testid: 'settings-heading',
      attrs: { tabindex: '-1' },
      text: 'SETTINGS',
    });

    const feel = h(
      'section',
      { class: 'st-panel', attrs: { 'aria-label': 'Board feel settings' } },
      this.panelHead('BOARD FEEL', 'CAMERA · MOTION · INPUT'),
      this.sliderField('mouseSensitivity', 'MOUSE SENSITIVITY', 0.2, 3, 0.05, 'Look speed while riding.'),
      this.toggleField('invertY', 'INVERT Y AXIS', 'Push the mouse forward to look up.'),
      this.sliderField('fov', 'FIELD OF VIEW', 72, 112, 1, 'Wider view, more speed in the corners.'),
      this.sliderField('motionIntensity', 'MOTION INTENSITY', 0, 1.5, 0.05, 'Scales FOV kick, roll and head bob. Zero calms everything.'),
      this.toggleField('cameraRoll', 'CAMERA ROLL', 'Lean the horizon into carves.'),
      this.toggleField('headBob', 'HEAD BOB', 'Footstep and push bounce.'),
      this.sliderField('cameraShake', 'CAMERA SHAKE', 0, 1.5, 0.05, 'Impact, recoil and ability shake (Operation Kickflip).'),
      this.sliderField('viewmodelMovement', 'VIEWMODEL MOVEMENT', 0, 1.5, 0.05, 'Sway and bob of the first-person arms and weapon.'),
      this.sliderField('motionBlur', 'SPEED BLUR', 0, 1, 0.05, 'Cosmetic motion smear at high speed and Overdrive.'),
      this.sliderField('screenEffects', 'COMIC SCREEN FX', 0, 1, 0.05, 'Slow-mo tint, Eagle Vision and comic halftone effects.'),
      this.sliderField('slowMoIntensity', 'SLOW-MOTION INTENSITY', 0, 1, 0.05, 'How deep Bullet Time / slow-mo dips the simulation and visuals.'),
    );

    const screen = h(
      'section',
      { class: 'st-panel', attrs: { 'aria-label': 'Screen and HUD settings' } },
      this.panelHead('SCREEN & HUD', 'UNITS · READOUTS · UI SCALE'),
      this.unitsField(),
      this.toggleField('showSpeedometer', 'SHOW SPEEDOMETER', 'Bottom-right speed and stance readout.'),
      this.toggleField('showHints', 'SHOW HINTS', 'Contextual one-liners from the HUD.'),
      this.toggleField('showFps', 'SHOW FPS COUNTER', 'Frame rate chip in the top-right corner.'),
      this.selectField('quality', 'GRAPHICS QUALITY', QUALITY_OPTIONS),
      this.sliderField('uiScale', 'UI SCALE', 0.8, 1.3, 0.01, 'Resize the entire HUD and menus.'),
    );

    const audio = h(
      'section',
      { class: 'st-panel', attrs: { 'aria-label': 'Audio settings' } },
      this.panelHead('AUDIO', 'PROCEDURAL SOUNDTRACK & SFX'),
      this.toggleField('muted', 'MUTE EVERYTHING', 'Silence music, ambience and sound effects.'),
      this.sliderField('masterVolume', 'MASTER VOLUME', 0, 1, 0.01, 'Overall output level.'),
      this.sliderField('musicVolume', 'MUSIC VOLUME', 0, 1, 0.01, 'Sidewalk Radio 101.3 and friends.'),
      this.sliderField('sfxVolume', 'SFX VOLUME', 0, 1, 0.01, 'Board, grinds, ambience and UI cues.'),
    );

    this.btnReset = h(
      'button',
      {
        class: 'gt-btn gt-btn--coral st-reset__btn',
        testid: 'settings-reset',
        attrs: { type: 'button', 'data-cue': 'ui_back' },
        on: { click: () => this.resetDefaults() },
      },
      h('span', { class: 'gt-btn__icon', html: ICONS.restart, attrs: { 'aria-hidden': 'true' } }),
      'RESET DEFAULTS',
    );
    const resetPanel = h(
      'section',
      { class: 'st-panel st-panel--reset', attrs: { 'aria-label': 'Reset settings' } },
      this.panelHead('FACTORY WAX', 'BACK TO SQUARE ONE'),
      h('p', { class: 'st-reset__copy', text: 'Put every slider, toggle and volume back to the original GRIPTAPE setup. Your saves and unlocked decks are untouched.' }),
      this.btnReset,
      h('p', { class: 'st-reset__hint' }, h('kbd', { text: 'ESC' }), ' returns to the previous screen · changes save instantly on this device.'),
    );

    this.el = h(
      'section',
      {
        class: 'gt-screen gt-page gt-page--settings',
        testid: 'screen-settings',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'settings-title', 'data-screen': 'settings' },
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
              testid: 'btn-settings-back',
              attrs: { type: 'button', 'data-cue': 'ui_back' },
              on: { click: () => this.actions.goBack() },
            },
            h('span', { class: 'gt-btn__icon', html: ICONS.arrowLeft, attrs: { 'aria-hidden': 'true' } }),
            'BACK',
          ),
          h(
            'div',
            { class: 'gt-page__titles' },
            h('span', { class: 'gt-kicker', text: 'TUNING SHEET · CONTROL ROOM' }),
            this.headingEl,
            h('span', { class: 'gt-page__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
          ),
          h(
            'div',
            { class: 'st-savechip' },
            h('span', { class: 'st-savechip__dot', attrs: { 'aria-hidden': 'true' } }),
            h('span', { text: 'LIVE · SAVED LOCALLY' }),
          ),
        ),
      ),
      h(
        'div',
        { class: 'gt-page__body st-body' },
        h(
          'div',
          { class: 'st-layout' },
          h('div', { class: 'st-col' }, feel, audio),
          h('div', { class: 'st-col' }, screen, resetPanel),
        ),
      ),
    );
    this.el.hidden = true;
  }

  update(_data: UiMenuData): void {
    /* settings are bound live to the settings store, not menu data */
  }

  onShow(): void {
    this.syncFromStore();
    focusEl(this.headingEl);
  }

  // -------------------------------------------------------------------------
  // Field builders
  // -------------------------------------------------------------------------

  private panelHead(title: string, sub: string): HTMLElement {
    return h(
      'header',
      { class: 'st-panel__head' },
      h('h2', { class: 'st-panel__title', text: title }),
      h('span', { class: 'st-panel__sub', text: sub }),
    );
  }

  private register(binding: ControlBinding): void {
    this.bindings.push(binding);
  }

  private sliderField(
    key: SettingKey,
    label: string,
    min: number,
    max: number,
    step: number,
    hint: string,
  ): HTMLElement {
    const id = `st-${key}`;
    const out = h('output', { class: 'st-field__value', attrs: { for: id, 'data-value-for': key } });
    const input = h('input', {
      class: 'st-range',
      id,
      testid: `setting-${key}`,
      attrs: {
        type: 'range',
        min: String(min),
        max: String(max),
        step: String(step),
        value: String(min),
        'data-setting': key,
        'data-setting-kind': 'range',
      },
      on: {
        input: () => {
          const v = Number(input.value);
          if (Number.isFinite(v)) this.setKey(key, v);
        },
      },
    });
    this.register({ key, kind: 'range', input, output: out });
    return h(
      'div',
      { class: 'st-field', attrs: { 'data-setting-row': key } },
      h(
        'div',
        { class: 'st-field__head' },
        h('label', { class: 'st-field__label', attrs: { for: id }, text: label }),
        out,
      ),
      input,
      h('span', { class: 'st-field__hint', text: hint }),
    );
  }

  private toggleField(key: SettingKey, label: string, hint: string): HTMLElement {
    const id = `st-${key}`;
    const input = h('input', {
      class: 'gt-toggle__input',
      id,
      testid: `setting-${key}`,
      attrs: { type: 'checkbox', 'data-setting': key, 'data-setting-kind': 'toggle' },
      on: {
        change: () => this.setKey(key, input.checked),
      },
    });
    this.register({ key, kind: 'checkbox', input, output: null });
    return h(
      'div',
      { class: 'st-field st-field--toggle', attrs: { 'data-setting-row': key } },
      h(
        'label',
        { class: 'gt-toggle', attrs: { for: id } },
        h(
          'span',
          { class: 'gt-toggle__copy' },
          h('span', { class: 'st-field__label', text: label }),
          h('span', { class: 'st-field__hint', text: hint }),
        ),
        input,
        h(
          'span',
          { class: 'gt-toggle__switch', attrs: { 'aria-hidden': 'true' } },
          h('span', { class: 'gt-toggle__txt gt-toggle__txt--on', text: 'ON' }),
          h('span', { class: 'gt-toggle__txt gt-toggle__txt--off', text: 'OFF' }),
          h('i', { class: 'gt-toggle__knob' }),
        ),
      ),
    );
  }

  private unitsField(): HTMLElement {
    const makeOption = (value: 'metric' | 'imperial', label: string, sub: string): HTMLElement => {
      const input = h('input', {
        class: 'gt-seg__input',
        testid: `setting-units-${value}`,
        attrs: { type: 'radio', name: 'gt-setting-units', value, 'data-setting': 'units', 'data-setting-kind': 'radio' },
        on: {
          change: () => {
            if (input.checked) this.setKey('units', value);
          },
        },
      });
      this.register({ key: 'units', kind: 'radio', input, output: null, radioValue: value });
      return h('label', { class: 'gt-seg__opt' }, input, h('span', { class: 'gt-seg__face' }, h('b', { text: label }), h('i', { text: sub })));
    };
    return h(
      'div',
      { class: 'st-field st-field--units', attrs: { 'data-setting-row': 'units' } },
      h('div', { class: 'st-field__head' }, h('span', { class: 'st-field__label', text: 'SPEED UNITS' }), h('span', { class: 'st-field__value', text: 'KM/H · MPH' })),
      h(
        'div',
        { class: 'gt-seg', attrs: { role: 'radiogroup', 'aria-label': 'Speed units' } },
        makeOption('metric', 'KM/H', 'METRIC'),
        makeOption('imperial', 'MPH', 'IMPERIAL'),
      ),
      h('span', { class: 'st-field__hint', text: 'HUD speedometer and distance stats.' }),
    );
  }

  private selectField(key: SettingKey, label: string, options: { value: string; label: string }[]): HTMLElement {
    const id = `st-${key}`;
    const select = h('select', {
      class: 'st-select',
      id,
      testid: `setting-${key}`,
      attrs: { 'data-setting': key, 'data-setting-kind': 'select' },
      on: {
        change: () => this.setKey(key, select.value as never),
      },
    });
    for (const opt of options) select.appendChild(h('option', { text: opt.label, attrs: { value: opt.value } }));
    this.register({ key, kind: 'select', input: select, output: null });
    return h(
      'div',
      { class: 'st-field', attrs: { 'data-setting-row': key } },
      h('div', { class: 'st-field__head' }, h('label', { class: 'st-field__label', attrs: { for: id }, text: label })),
      h('div', { class: 'st-selectwrap' }, select, h('span', { class: 'st-selectwrap__arrow', attrs: { 'aria-hidden': 'true' } }, '▾')),
      h('span', { class: 'st-field__hint', text: 'Shadows, render resolution and effects density.' }),
    );
  }

  // -------------------------------------------------------------------------
  // Store binding
  // -------------------------------------------------------------------------

  private getStore() {
    return this.bridge.getSettings();
  }

  private setKey(key: SettingKey, value: GameSettings[SettingKey]): void {
    try {
      const store = this.getStore();
      // The key/value pair is correlated at every call site; TS cannot express that across the union.
      store.set(key, value);
      this.applySettings(store.get());
    } catch (err) {
      console.warn('[griptape-ui] settings.set failed', err);
    }
  }

  private resetDefaults(): void {
    try {
      const store = this.getStore();
      store.reset();
      this.applySettings(store.get());
    } catch (err) {
      console.warn('[griptape-ui] settings.reset failed', err);
    }
  }

  private syncFromStore(): void {
    try {
      this.applySettings(this.getStore().get());
    } catch (err) {
      console.warn('[griptape-ui] settings.get failed', err);
    }
  }

  /** Reflect store values into every control (also called on external changes). */
  applySettings(settings: Readonly<GameSettings>): void {
    for (const b of this.bindings) {
      const value = settings[b.key];
      if (b.kind === 'range') {
        const input = b.input as HTMLInputElement;
        const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
        const str = String(Math.round(num * 1000) / 1000);
        if (input.value !== str) input.value = str;
        const min = Number(input.min);
        const max = Number(input.max);
        const pct = max > min ? clamp((num - min) / (max - min), 0, 1) * 100 : 0;
        setStyle(input, '--fill', `${pct.toFixed(2)}%`);
        if (b.output) setText(b.output, formatSettingValue(b.key, value));
      } else if (b.kind === 'checkbox') {
        const input = b.input as HTMLInputElement;
        const checked = Boolean(value);
        if (input.checked !== checked) input.checked = checked;
      } else if (b.kind === 'select') {
        b.input.value = String(value);
      } else if (b.kind === 'radio') {
        const input = b.input as HTMLInputElement;
        const checked = value === b.radioValue;
        if (input.checked !== checked) input.checked = checked;
      }
    }
  }
}
