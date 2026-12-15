/**
 * GRIPTAPE UI — original inline SVG iconography & illustration.
 * Everything here is static, trusted markup generated locally (no external assets).
 */

const wrap = (inner: string, extra = ''): string =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" ${extra}>${inner}</svg>`;

const STROKE = 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"';

export const ICONS = {
  play: wrap('<path d="M7 4.2 20.5 12 7 19.8Z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'),
  pause: wrap('<rect x="5.5" y="4.5" width="4.4" height="15" rx=".6" fill="currentColor"/><rect x="14.1" y="4.5" width="4.4" height="15" rx=".6" fill="currentColor"/>'),
  prev: wrap(`<path d="M6 5v14" ${STROKE}/><path d="M20 5.2 9.2 12 20 18.8Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>`),
  next: wrap(`<path d="M18 5v14" ${STROKE}/><path d="M4 5.2 14.8 12 4 18.8Z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>`),
  arrowLeft: wrap(`<path d="M20 12H4" ${STROKE}/><path d="m11 5-7 7 7 7" ${STROKE}/>`),
  arrowRight: wrap(`<path d="M4 12h16" ${STROKE}/><path d="m13 5 7 7-7 7" ${STROKE}/>`),
  lock: wrap(`<rect x="5" y="10.5" width="14" height="10" rx="1.4" fill="currentColor"/><path d="M8 10.5V7.6a4 4 0 0 1 8 0v2.9" ${STROKE}/>`),
  check: wrap(`<path d="m4.5 12.6 5 5L20 6.4" ${STROKE} stroke-width="3"/>`),
  star: wrap('<path d="m12 2.8 2.75 5.85 6.35.8-4.65 4.4 1.2 6.3L12 17.1 6.35 20.15l1.2-6.3L2.9 9.45l6.35-.8Z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>'),
  cassette: wrap(`<rect x="2.4" y="5.6" width="19.2" height="12.8" rx="1.4" ${STROKE}/><circle cx="8.2" cy="11.4" r="2.1" ${STROKE}/><circle cx="15.8" cy="11.4" r="2.1" ${STROKE}/><path d="M10.3 11.4h3.4M6 18.4l1.6-3h8.8l1.6 3" ${STROKE}/>`),
  pin: wrap(`<path d="M12 21.2s7-6.3 7-11.6A7 7 0 0 0 5 9.6c0 5.3 7 11.6 7 11.6Z" ${STROKE}/><circle cx="12" cy="9.6" r="2.4" fill="currentColor"/>`),
  bolt: wrap('<path d="M13.4 1.8 4.2 13.8h6L9.4 22.2 19.8 9.4h-6.4Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/>'),
  close: wrap(`<path d="M5 5l14 14M19 5 5 19" ${STROKE} stroke-width="2.8"/>`),
  replay: wrap(`<path d="M4.2 12a7.8 7.8 0 1 0 2.5-5.7" ${STROKE}/><path d="M4.2 4.4v5h5" ${STROKE}/>`),
  camera: wrap(`<path d="M3 7.6h4.2l1.9-2.8h5.8l1.9 2.8H21v11.2H3Z" ${STROKE}/><circle cx="12" cy="13.2" r="3.4" ${STROKE}/>`),
  restart: wrap(`<path d="M19.8 12a7.8 7.8 0 1 1-2.5-5.7" ${STROKE}/><path d="M19.8 4.4v5h-5" ${STROKE}/>`),
  speed: wrap(`<path d="M3.8 17.2a9 9 0 1 1 16.4 0" ${STROKE}/><path d="m12 14.2 4.6-5.2" ${STROKE}/><circle cx="12" cy="15.2" r="1.7" fill="currentColor"/>`),
  info: wrap(`<circle cx="12" cy="12" r="9" ${STROKE}/><path d="M12 11v6" ${STROKE}/><path d="M12 7.1v.7" ${STROKE} stroke-width="3"/>`),
  warning: wrap(`<path d="M12 3 2.6 20h18.8Z" ${STROKE}/><path d="M12 9.2v5" ${STROKE}/><path d="M12 17.1v.6" ${STROKE} stroke-width="3"/>`),
  sun: wrap(`<circle cx="12" cy="12" r="4" fill="currentColor"/><path d="M12 2.4v3M12 18.6v3M2.4 12h3M18.6 12h3M5.2 5.2l2.1 2.1M16.7 16.7l2.1 2.1M18.8 5.2l-2.1 2.1M7.3 16.7l-2.1 2.1" ${STROKE}/>`),
  tape: wrap(`<path d="M3 7.5h18v9H3Z" ${STROKE}/><path d="M6.5 7.5 8 4.8h8l1.5 2.7M8 16.5l-1 3h10l-1-3" ${STROKE}/><path d="M7 11h10M7 13.2h6" ${STROKE} stroke-width="1.6"/>`),
  flip: wrap(`<path d="M4 8.5h11.5a4.2 4.2 0 0 1 0 8.4H9" ${STROKE}/><path d="m8 5 3.5 3.5L8 12" ${STROKE}/><path d="m12.5 13.5 3.5 3.4-3.5 3.5" ${STROKE}/>`),
  wheel: wrap(`<circle cx="12" cy="12" r="8.5" ${STROKE}/><circle cx="12" cy="12" r="3" ${STROKE}/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3" ${STROKE}/>`),
} as const;

export type IconName = keyof typeof ICONS;

// ---------------------------------------------------------------------------
// Marker scribbles (paint-pen underlines, arrows, circles)
// ---------------------------------------------------------------------------

/** Rough double-pass marker underline. Stroke color comes from CSS (`currentColor`). */
export const SCRIBBLE_UNDERLINE =
  '<svg class="gt-scribble" viewBox="0 0 300 22" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
  '<path d="M5 12 C 42 4, 78 17, 118 9 S 186 14, 226 7 S 272 12, 295 6" vector-effect="non-scaling-stroke"/>' +
  '<path class="gt-scribble__dry" d="M16 18 C 88 11, 150 20, 214 13 S 270 17, 290 13" vector-effect="non-scaling-stroke"/>' +
  '</svg>';

/** Curly marker arrow pointing right/down. */
export const SCRIBBLE_ARROW =
  '<svg class="gt-arrow-svg" viewBox="0 0 90 44" aria-hidden="true" focusable="false">' +
  '<path d="M4 10 C 26 34, 54 36, 80 24" vector-effect="non-scaling-stroke"/>' +
  '<path d="M64 16 C 70 19, 76 22, 84 24 C 76 28, 70 32, 66 38" vector-effect="non-scaling-stroke"/>' +
  '</svg>';

/** Hand-drawn star burst. */
export const SCRIBBLE_STAR =
  '<svg class="gt-star-svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false">' +
  '<path d="M50 8 61 36 91 38 68 58 76 88 50 72 24 88 32 58 9 38 39 36Z" vector-effect="non-scaling-stroke"/>' +
  '</svg>';

/**
 * Original skater illustration for the Customize "fit check" poster.
 * Shirt / pants / shoes / hat / deck / wheels are painted via CSS variables:
 * `--sil-shirt`, `--sil-pants`, `--sil-shoes`, `--sil-hat`, `--sil-deck`, `--sil-deck-accent`, `--sil-wheel`.
 */
export const SKATER_SILHOUETTE_SVG = `
<svg class="gt-silhouette" viewBox="0 0 240 300" role="img" aria-label="Skater fit preview">
  <ellipse cx="120" cy="286" rx="86" ry="9" fill="rgba(25,21,20,.2)"/>
  <!-- board -->
  <rect x="32" y="258" width="176" height="12" rx="6" fill="var(--sil-deck, #e5613f)" stroke="#191514" stroke-width="3"/>
  <rect x="78" y="261.5" width="84" height="5" rx="2.5" fill="var(--sil-deck-accent, #f2b33d)" stroke="#191514" stroke-width="1.4"/>
  <rect x="56" y="268" width="24" height="5" rx="1.5" fill="#191514"/>
  <rect x="160" y="268" width="24" height="5" rx="1.5" fill="#191514"/>
  <circle cx="64" cy="276" r="9" fill="var(--sil-wheel, #f2b33d)" stroke="#191514" stroke-width="3"/>
  <circle cx="64" cy="276" r="2.6" fill="#191514"/>
  <circle cx="176" cy="276" r="9" fill="var(--sil-wheel, #f2b33d)" stroke="#191514" stroke-width="3"/>
  <circle cx="176" cy="276" r="2.6" fill="#191514"/>
  <!-- shoes -->
  <path class="sil-shoe" d="M80 245 q-1-9 12-9 h13 q8 0 10 6 l2 11 h-41 q-3-4 4-8z"/>
  <path class="sil-shoe" d="M160 245 q1-9-12-9 h-13 q-8 0-10 6 l-2 11 h41 q3-4-4-8z"/>
  <path d="M80 250.5 h38 M122 250.5 h38" stroke="#191514" stroke-width="2.4" stroke-linecap="round" opacity=".65"/>
  <!-- pants -->
  <path class="sil-pants" d="M92 150 L150 150 L161 198 L153 248 L128 248 L121 196 L113 196 L104 248 L80 248 L81 198 Z"/>
  <path d="M99 174 q12 6 24 2 M132 176 q10 4 20-2" fill="none" stroke="#191514" stroke-width="2" stroke-linecap="round" opacity=".45"/>
  <path d="M121 196 L118 236" fill="none" stroke="#191514" stroke-width="2.2" stroke-linecap="round" opacity=".5"/>
  <!-- arms -->
  <path class="sil-shirt" d="M88 94 Q68 112 64 136 Q62 150 57 160 L69 166 Q75 142 98 112 Z"/>
  <circle class="sil-skin" cx="62" cy="169" r="7.5"/>
  <path class="sil-shirt" d="M152 94 Q174 110 178 134 Q180 148 186 158 L174 164 Q168 140 144 112 Z"/>
  <circle class="sil-skin" cx="181" cy="163" r="7.5"/>
  <!-- torso -->
  <path class="sil-shirt" d="M88 92 Q120 82 152 92 L160 154 Q120 166 80 154 Z"/>
  <path d="M103 104 q17 10 34 0" fill="none" stroke="#191514" stroke-width="2.4" stroke-linecap="round" opacity=".55"/>
  <circle cx="120" cy="128" r="10.5" fill="var(--sil-deck-accent, #f2b33d)" stroke="#191514" stroke-width="2.6"/>
  <path d="M121.5 120.5 115.5 129h4.2l-1.6 6.5 6.4-8.6h-4.4Z" fill="#191514"/>
  <!-- neck + head -->
  <rect class="sil-skin" x="111" y="74" width="18" height="16" rx="4"/>
  <circle class="sil-skin" cx="120" cy="61" r="19"/>
  <!-- sunglasses -->
  <rect x="105" y="58.5" width="13" height="6.5" rx="1.6" fill="#191514"/>
  <rect x="122" y="58.5" width="13" height="6.5" rx="1.6" fill="#191514"/>
  <path d="M118 61.5 h4" stroke="#191514" stroke-width="2.2"/>
  <path d="M114 73 q6 3.5 12 0" fill="none" stroke="#191514" stroke-width="2.2" stroke-linecap="round"/>
  <!-- hat -->
  <path class="sil-hat" d="M99 57 Q99 34 120 33 Q141 34 141 57 Z"/>
  <path class="sil-hat" d="M96 55 Q122 47 155 58 Q157 64 150 64 Q122 56 97 61 Z"/>
  <path d="M120 33 v22" stroke="#191514" stroke-width="1.8" opacity=".45"/>
  <circle cx="120" cy="34.5" r="3" fill="var(--sil-hat, #f2b33d)" stroke="#191514" stroke-width="2"/>
  <!-- outline pass for clothing (crisp zine linework) -->
  <path d="M80 245 q-1-9 12-9 h13 q8 0 10 6 l2 11 h-41 q-3-4 4-8z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
  <path d="M160 245 q1-9-12-9 h-13 q-8 0-10 6 l-2 11 h41 q3-4-4-8z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
  <path d="M92 150 L150 150 L161 198 L153 248 L128 248 L121 196 L113 196 L104 248 L80 248 L81 198 Z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
  <path d="M88 94 Q68 112 64 136 Q62 150 57 160 L69 166 Q75 142 98 112 Z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
  <path d="M152 94 Q174 110 178 134 Q180 148 186 158 L174 164 Q168 140 144 112 Z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
  <path d="M88 92 Q120 82 152 92 L160 154 Q120 166 80 154 Z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
  <circle cx="62" cy="169" r="7.5" fill="none" stroke="#191514" stroke-width="3"/>
  <circle cx="181" cy="163" r="7.5" fill="none" stroke="#191514" stroke-width="3"/>
  <rect x="111" y="74" width="18" height="16" rx="4" fill="none" stroke="#191514" stroke-width="3"/>
  <circle cx="120" cy="61" r="19" fill="none" stroke="#191514" stroke-width="3"/>
  <path d="M99 57 Q99 34 120 33 Q141 34 141 57 Z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
  <path d="M96 55 Q122 47 155 58 Q157 64 150 64 Q122 56 97 61 Z" fill="none" stroke="#191514" stroke-width="3" stroke-linejoin="round"/>
</svg>`;

/** Wordmark sun/tape ornament used in loading + credits. */
export const TAPE_REEL_SVG = `
<svg class="gt-reel" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
  <circle cx="60" cy="60" r="54" fill="none" stroke="currentColor" stroke-width="6"/>
  <circle cx="60" cy="60" r="38" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="7 6"/>
  <circle cx="60" cy="60" r="17" fill="currentColor"/>
  <circle cx="60" cy="24" r="6" fill="currentColor"/>
  <circle cx="91" cy="42" r="6" fill="currentColor"/>
  <circle cx="91" cy="78" r="6" fill="currentColor"/>
  <circle cx="60" cy="96" r="6" fill="currentColor"/>
  <circle cx="29" cy="78" r="6" fill="currentColor"/>
  <circle cx="29" cy="42" r="6" fill="currentColor"/>
</svg>`;
