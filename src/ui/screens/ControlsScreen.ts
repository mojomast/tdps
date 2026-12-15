import type { UiBridge, UiMenuData } from '../../contracts';
import { INTERACTION, REPLAY, SCORING, TRICKS } from '../../config/tuning';
import { focusEl, h } from '../dom';
import { ICONS, SCRIBBLE_UNDERLINE } from '../icons';
import type { ScreenView, UiActions } from '../types';

interface ControlRow {
  keys: string[];
  label: string;
  detail?: string;
}

function keysNode(keys: string[]): HTMLElement {
  const wrap = h('span', { class: 'ct-row__keys' });
  for (const token of keys) {
    if (token === '+') wrap.appendChild(h('span', { class: 'ct-plus', text: '+' }));
    else wrap.appendChild(h('kbd', { class: 'ct-kbd', text: token }));
  }
  return wrap;
}

function controlList(rows: ControlRow[]): HTMLElement {
  const ul = h('ul', { class: 'ct-rows' });
  for (const row of rows) {
    ul.appendChild(
      h(
        'li',
        { class: 'ct-row' },
        keysNode(row.keys),
        h(
          'span',
          { class: 'ct-row__body' },
          h('b', { class: 'ct-row__label', text: row.label }),
          row.detail ? h('span', { class: 'ct-row__detail', text: row.detail }) : null,
        ),
      ),
    );
  }
  return ul;
}

const fmtSeconds = (s: number): string => `${s.toFixed(2).replace(/0$/, '')} s`;

/** Full skate-manual reference: keyboard/mouse, combos, grinds, gamepad, replay, tips. */
export class ControlsScreen implements ScreenView {
  readonly el: HTMLElement;

  constructor(
    private readonly bridge: UiBridge,
    private readonly actions: UiActions,
  ) {
    const heading = h('h1', {
      class: 'gt-page__title',
      id: 'controls-title',
      testid: 'controls-heading',
      attrs: { tabindex: '-1' },
      text: 'CONTROLS',
    });

    const rolling = h(
      'section',
      { class: 'ct-card ct-card--rolling', attrs: { 'aria-labelledby': 'ct-h-rolling' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-rolling' }, h('span', { class: 'ct-card__num', text: '01' }), 'ROLLING & CARVING'),
      controlList([
        { keys: ['W', '/', 'â†‘'], label: 'Push / accelerate', detail: 'Hold to keep pushing. Each push adds speed up to cruise pace.' },
        { keys: ['S', '/', 'â†“'], label: 'Brake', detail: 'Scrub speed smoothly â€” hold while steering for a powerslide stop.' },
        { keys: ['A', 'D'], label: 'Carve left / right', detail: 'Momentum-based carving. In the air A/D give gentle air control.' },
        { keys: ['Shift'], label: 'Powerslide', detail: 'Drop grip and drift the wheels through a corner.' },
        { keys: ['Space'], label: 'Crouch, charge & pop', detail: 'Hold to compress, release to ollie. Longer charge = higher pop.' },
        { keys: ['Mouse'], label: 'Look around', detail: 'Free-look camera. The horizon never spins with the board.' },
        { keys: ['N'], label: 'Switch stance', detail: 'Flip regular / goofy stance without stopping.' },
        { keys: ['Esc'], label: 'Pause / release mouse', detail: 'Opens the pause menu and frees your cursor.' },
      ]),
    );

    const air = h(
      'section',
      { class: 'ct-card ct-card--air', attrs: { 'aria-labelledby': 'ct-h-air' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-air' }, h('span', { class: 'ct-card__num', text: '02' }), 'AIR TRICKS & COMBOS'),
      controlList([
        { keys: ['LMB'], label: 'Kickflip', detail: 'Board flips along its long axis under your feet.' },
        { keys: ['RMB'], label: 'Heelflip', detail: 'The mirror flip â€” toeside pop in the air.' },
        { keys: ['MMB', '/', 'B'], label: 'Pop Shove-it', detail: 'No steer = Pop Shove-it. Steer while popping = Frontside Shove-it.' },
        { keys: ['LMB', '+', 'MMB'], label: '360 Flip', detail: `Kickflip + Shove-it together or within the ${fmtSeconds(TRICKS.comboInputWindow)} combo window.` },
        { keys: ['RMB', '+', 'MMB'], label: 'Varial Kickflip', detail: 'Heelflip + Shove-it together or inside the combo window.' },
        { keys: ['Q', 'E'], label: 'Spin left / right', detail: 'Frontside / backside 180, 360 or 540. Landing a 180 rolls away switch.' },
        { keys: ['G'], label: 'Indy Grab (hold in air)', detail: 'Add steer or brake while holding to tuck into a Melon Grab.' },
      ]),
    );

    const grind = h(
      'section',
      { class: 'ct-card ct-card--grind', attrs: { 'aria-labelledby': 'ct-h-grind' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-grind' }, h('span', { class: 'ct-card__num', text: '03' }), 'GRINDS, MANUALS & BALANCE'),
      controlList([
        { keys: ['F'], label: 'Lock onto a rail', detail: 'Near a rail in the air or on a ledge: defaults to 50-50.' },
        { keys: ['F', '+', 'A'], label: 'Boardslide', detail: 'Hold A as you lock on.' },
        { keys: ['F', '+', 'D'], label: 'Crooked Grind', detail: 'Hold D as you lock on.' },
        { keys: ['F', '+', 'C'], label: '5-0 Grind', detail: 'Hold C as you lock on.' },
        { keys: ['F', '+', 'X'], label: 'Nosegrind', detail: 'Hold X as you lock on.' },
        { keys: ['Space'], label: 'Pop out of a grind', detail: 'Push off the rail with speed.' },
        { keys: ['C'], label: 'Manual', detail: 'Hold on the ground to balance on the back wheels. Release to drop.' },
        { keys: ['X'], label: 'Nose Manual', detail: 'Hold on the ground to balance on the front wheels.' },
        { keys: ['A', 'D'], label: 'Correct balance', detail: 'Steer against the tilt. If the ball hits the red, you bail.' },
      ]),
    );

    const session = h(
      'section',
      { class: 'ct-card ct-card--session', attrs: { 'aria-labelledby': 'ct-h-session' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-session' }, h('span', { class: 'ct-card__num', text: '04' }), 'SESSION, REPLAY & SYSTEM'),
      controlList([
        { keys: ['T'], label: 'Place session marker', detail: `Self-authored checkpoint anywhere. Up to ${INTERACTION.markerMaxCount}; the oldest recycles.` },
        { keys: ['R'], label: 'Return to active marker', detail: 'Instant retry from your last marker.' },
        { keys: ['V'], label: 'Replay', detail: `Watch the last ${REPLAY.bufferSeconds} seconds on the in-game VHS deck.` },
        { keys: ['P'], label: 'First / third-person camera', detail: 'Cut between the head camera and a spring-arm orbit camera. Mouse orbits in third person and re-centres while rolling.' },
        { keys: ['Tab'], label: 'Challenges board', detail: 'Open the hit list to start, track or cancel a challenge.' },
        { keys: ['H'], label: 'Restart tutorial', detail: 'Jump back into Skate School at any time.' },
        { keys: ['Esc'], label: 'Pause', detail: 'Also cancels an active challenge from the Challenges board.' },
      ]),
    );

    const gamepadRows: ControlRow[] = [
      { keys: ['LS / D-pad'], label: 'Carve on ground, spin in air, balance on grinds/manuals' },
      { keys: ['RS'], label: 'Orbit camera (eases back behind your line)' },
      { keys: ['A'], label: 'Ollie: hold to crouch, release to pop' },
      { keys: ['X'], label: 'Flip tricks: neutral/Left Kickflip, Right Heelflip, Down Pop Shove-it, Up 360 Flip, Down-Left Varial Kickflip' },
      { keys: ['B'], label: 'Grab: hold; Left = Melon, neutral/Right = Indy' },
      { keys: ['Y'], label: 'Grind: Up Nosegrind, Down 5-0, Left Boardslide, Right Crooked, neutral 50-50' },
      { keys: ['LB'], label: 'Fast spin left in air / Powerslide on ground' },
      { keys: ['RB'], label: 'Fast spin right in air / Brake on ground' },
      { keys: ['LT'], label: 'Hold Manual (or flick LS Up then Down; Down then Up = Nose Manual)' },
      { keys: ['RT'], label: 'Switch stance' },
      { keys: ['L3 / R3'], label: 'Place / return session marker' },
      { keys: ['Start / Back'], label: 'Pause / Challenges board' },
    ];
    const gamepad = h(
      'section',
      { class: 'ct-card ct-card--gamepad', attrs: { 'aria-labelledby': 'ct-h-pad' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-pad' }, h('span', { class: 'ct-card__num', text: '05' }), 'GAMEPAD: THPS XBOX LAYOUT'),
      controlList(gamepadRows),
      h('p', { class: 'ct-card__note', text: 'THPS style: no push button. The skater auto-rolls at cruise speed while grounded - steer with LS, ollie with A, flip with X, grab with B and grind with Y. Carve or powerslide (LB) around 360s on the ground, and spin 360s in the air with LS or LB/RB. The camera follows your direction of travel like Tony Hawk and eases back after right-stick camera peeks.' }),
    );

    const comboDefs: { name: string; formula: string; note: string }[] = [
      { name: '360 FLIP', formula: 'LMB + MMB', note: 'Kickflip + Pop Shove-it' },
      { name: 'VARIAL KICKFLIP', formula: 'RMB + MMB', note: 'Heelflip + Pop Shove-it' },
      { name: 'FRONTSIDE SHOVE-IT', formula: 'MMB / B + STEER', note: 'Steer while popping the shove-it' },
      { name: 'MELON GRAB', formula: 'G + STEER / BRAKE', note: 'Indy by default, Melon with the tweak' },
      { name: 'GRIND MIX-UP', formula: 'F + A / D / C / X', note: 'Boardslide / Crooked / 5-0 / Nosegrind on entry' },
      { name: 'MANUAL LINK', formula: 'LAND â†’ C / X', note: 'Drop straight into a manual before the combo banks' },
    ];
    const combos = h(
      'section',
      { class: 'ct-card ct-card--combos', attrs: { 'aria-labelledby': 'ct-h-combos' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-combos' }, h('span', { class: 'ct-card__num', text: '06' }), 'ADVANCED COMBOS Â· CHEAT SHEET'),
      h(
        'div',
        { class: 'ct-combos' },
        ...comboDefs.map((c) =>
          h(
            'div',
            { class: 'ct-combo' },
            h('span', { class: 'ct-combo__formula', text: c.formula }),
            h('strong', { class: 'ct-combo__name', text: c.name }),
            h('span', { class: 'ct-combo__note', text: c.note }),
          ),
        ),
      ),
    );

    const speeds = REPLAY.slowMoTimes.map((t) => `${t}Ã—`).join(' / ');
    const replayCard = h(
      'section',
      { class: 'ct-card ct-card--replay', attrs: { 'aria-labelledby': 'ct-h-replay' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-replay' }, h('span', { class: 'ct-card__num', text: '07' }), 'THE REPLAY DECK'),
      h(
        'ul',
        { class: 'ct-plain' },
        h('li', {}, h('b', { text: 'Timeline â€” ' }), 'click or drag the tape on the replay deck to scrub anywhere in the clip.'),
        h('li', {}, h('b', { text: 'Play / Pause & Restart â€” ' }), 'Space rolls or pauses the clip; R jumps back to the top.'),
        h('li', {}, h('b', { text: 'Speed â€” ' }), `B cycles slow-mo speeds (${speeds}).`),
        h('li', {}, h('b', { text: 'Camera â€” ' }), '1 / 2 / 3 pick Follow cam, orbiting third-person cam or Free cam. WASD / QE steer orbit and free cameras.'),
        h('li', {}, h('b', { text: 'Skip â€” ' }), 'â† / â†’ jump 2 seconds back or forward.'),
        h('li', {}, h('b', { text: 'Exit â€” ' }), 'V or Esc leaves the replay and snaps straight back to your live run.'),
      ),
      h('p', { class: 'ct-card__note' }, 'Press ', h('kbd', { text: 'V' }), ' during a run to open the replay deck; every control on the deck is also clickable with the mouse.'),
    );

    const tips: { title: string; text: string }[] = [
      { title: 'POP LATE, LAND CLEAN', text: 'Ollie charge tops out around 0.62 s. Let go just before the lip and keep the board under your feet.' },
      { title: 'BANK THE COMBO', text: `After a clean landing the combo sits in landing grace, then banks on its own (about ${SCORING.comboBankDelay} s).` },
      { title: 'BAILS COST STYLE', text: `A missed flip or a balance fail wipes the combo and takes ${SCORING.bailPenalty} points off your score.` },
      { title: 'WAX IS FREE', text: `Place a marker with T before a heavy line, then hit R for an instant retry (up to ${INTERACTION.markerMaxCount} markers).` },
      { title: 'KEEP IT STEADY', text: 'Drop Motion Intensity to 0 in Settings for a rock-steady horizon.' },
      { title: 'LINK IT UP', text: 'Flip â†’ grind â†’ manual â†’ spin. Every new entry grows the multiplier by +0.5, up to 12Ã—.' },
    ];
    const tipsCard = h(
      'section',
      { class: 'ct-card ct-card--tips', attrs: { 'aria-labelledby': 'ct-h-tips' } },
      h('h2', { class: 'ct-card__title', id: 'ct-h-tips' }, h('span', { class: 'ct-card__num', text: '08' }), 'MARGIN NOTES Â· PRO TIPS'),
      h(
        'div',
        { class: 'ct-tips' },
        ...tips.map((tip, i) =>
          h(
            'div',
            { class: 'ct-tip' },
            h('span', { class: 'ct-tip__pin', text: String(i + 1).padStart(2, '0') }),
            h('strong', { class: 'ct-tip__title', text: tip.title }),
            h('p', { class: 'ct-tip__text', text: tip.text }),
          ),
        ),
      ),
    );

    this.el = h(
      'section',
      {
        class: 'gt-screen gt-page gt-page--controls',
        testid: 'screen-controls',
        attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'controls-title', 'data-screen': 'controls' },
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
              testid: 'btn-controls-back',
              attrs: { type: 'button', 'data-cue': 'ui_back' },
              on: { click: () => this.actions.goBack() },
            },
            h('span', { class: 'gt-btn__icon', html: ICONS.arrowLeft, attrs: { 'aria-hidden': 'true' } }),
            'BACK',
          ),
          h(
            'div',
            { class: 'gt-page__titles' },
            h('span', { class: 'gt-kicker', text: 'GRIPTAPE SKATE MANUAL Â· ISSUE 01 Â· HOW TO ROLL' }),
            heading,
            h('span', { class: 'gt-page__scribble', html: SCRIBBLE_UNDERLINE, attrs: { 'aria-hidden': 'true' } }),
          ),
          h(
            'p',
            { class: 'ct-headnote' },
            'Default keyboard & mouse layout, air combos, grinds, gamepad map and the replay deck â€” pinned to the wall of every crew room.',
          ),
        ),
      ),
      h(
        'div',
        { class: 'gt-page__body ct-body' },
        h(
          'div',
          { class: 'ct-layout' },
          h('div', { class: 'ct-col' }, rolling, grind, session, gamepad),
          h('div', { class: 'ct-col' }, air, combos, replayCard, tipsCard),
        ),
      ),
    );
    this.el.hidden = true;
  }

  update(_data: UiMenuData): void {
    /* static reference page */
  }

  onShow(): void {
    focusEl(this.el.querySelector<HTMLElement>('#controls-title'));
  }
}
