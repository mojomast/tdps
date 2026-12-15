import { describe, expect, it } from 'vitest';
import type {
  ComponentCategory,
  ComponentDefinition,
  LoadoutPreset,
  WeaponCustomization,
  WeaponDefinition,
  WeaponStats,
} from '../src/contracts/operation';
import {
  ALL_COMPONENT_CATEGORIES,
  CHARM_CATALOG,
  COLOR_SCHEME_PRESETS,
  DECAL_CATALOG,
  FINISH_OPTIONS,
  HOTSPOT_SPECS,
  MAX_STICKERS,
  PAINT_REGIONS,
  PAINT_SWATCHES,
  PATTERN_OPTIONS,
  STICKER_CATALOG,
  STAT_ROWS,
  TAB_BY_ID,
  TAB_COUNT,
  TAB_IDS,
  TAB_KEY_MAP,
  UNDO_LIMIT,
  WORKBENCH_TABS,
  applyPaintBundle,
  categoryLabel,
  categoryTab,
  charmSvg,
  cloneDeep,
  collectUnlockedComponentIds,
  collectUnlockedWeaponIds,
  computeCollectionProgress,
  computeHotspots,
  createPresetEntry,
  createUndoHistory,
  cycleTab,
  decalSvg,
  deepEqual,
  describeComponentEffects,
  emblemArt,
  fallbackAppearance,
  filterArsenal,
  formatStatDelta,
  groupWeaponsByFamily,
  hashString,
  normalizeCustomization,
  normalizeHex,
  nextPresetNonce,
  okIcon,
  patternSvg,
  rarityRank,
  sanitizePresetName,
  sanitizeWeaponName,
  seededRandom,
  sortPresets,
  stickerSvg,
  tabForKey,
  unlockHint,
} from '../src/operation/workbench/helpers';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function stats(overrides: Partial<WeaponStats> = {}): WeaponStats {
  return {
    damage: 40,
    fireInterval: 0.25,
    pelletCount: 1,
    spreadRad: 0.02,
    range: 50,
    magazineSize: 12,
    reloadTime: 1.4,
    projectileSpeed: 0,
    splashRadius: 0,
    splashDamage: 0,
    element: 'none',
    chargeTime: 0,
    styleCost: 0,
    stylePerHit: 5,
    knockback: 2,
    pierce: 0,
    critMultiplier: 2,
    moveSpeedMul: 1,
    trickPowerMul: 1,
    fireMode: 'semi',
    ...overrides,
  };
}

function makeWeapon(id: string, name: string, family: WeaponDefinition['family'], rarity: WeaponDefinition['rarity'], unlockType: WeaponDefinition['unlock']['type'] = 'default', tagline = ''): WeaponDefinition {
  return {
    id,
    name,
    family,
    rarity,
    description: `${name} description`,
    tagline,
    baseStats: stats(),
    special: `${id}-special`,
    specialDescription: 'Does a thing.',
    unlock: { type: unlockType, description: `${name} unlock hint` },
    model: { silhouette: 'pistol', primary: '#e5613f', secondary: '#f2b33d', accent: '#1f8a8c', emissive: '#ffd166', length: 0.3, width: 0.1, height: 0.2, flags: [] },
    audioProfile: 'pop',
    vfxProfile: 'spark',
    compatibleCategories: ['holo', 'core'],
    upgradeTiers: [],
  };
}

const WEAPONS: WeaponDefinition[] = [
  makeWeapon('alpha', 'Alpha Avenger', 'sidearms', 'common', 'default', 'small and sassy'),
  makeWeapon('bravo', 'Bravo Blaster', 'rapid', 'rare', 'level', 'sprays opinions'),
  makeWeapon('charlie', 'Charlie Chopper', 'scatter', 'legendary', 'boss', 'loud and proud'),
  makeWeapon('delta', 'Delta Dreamer', 'sidearms', 'epic', 'currency', 'sleeps in class'),
  makeWeapon('echo', 'Echo Exciter', 'experimental', 'uncommon', 'challenge', 'zaps the vibes'),
];

function makeComponent(id: string, category: ComponentCategory, rarity: ComponentDefinition['rarity'] = 'common', unlockType: ComponentDefinition['unlock']['type'] = 'default'): ComponentDefinition {
  return {
    id,
    name: id.toUpperCase(),
    category,
    rarity,
    description: 'A part.',
    unlock: { type: unlockType, description: `${id} unlock` },
    effects: {},
  };
}

function defaultCustomization(): WeaponCustomization {
  return {
    paint: { primary: '#e5613f', secondary: '#f2b33d', accent: '#1f8a8c', emissive: '#ffd166', finish: 'metallic', pattern: 'stripes', wear: 0.2, reactive: false },
    modules: { core: 'core-1' },
    stickers: [{ id: 'send-it', x: 0.4, y: 0.6, rotation: 12, scale: 1 }],
    charmId: 'liberty-star',
    decalId: 'decal-stripes',
    upgradeTier: 1,
    name: 'Old Faithful',
  };
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

describe('WORKBENCH_TABS', () => {
  it('declares exactly 10 tabs in station order', () => {
    expect(WORKBENCH_TABS).toHaveLength(10);
    expect(TAB_COUNT).toBe(10);
    expect(TAB_IDS).toEqual(['arsenal', 'customization', 'energy', 'tricks', 'appearance', 'paint', 'stickers', 'charms', 'presets', 'collection']);
    expect(new Set(TAB_IDS).size).toBe(10);
  });

  it('maps keys 1-9 then 0 to the ten tabs', () => {
    expect(Object.keys(TAB_KEY_MAP)).toHaveLength(10);
    expect(tabForKey('1')).toBe('arsenal');
    expect(tabForKey('6')).toBe('paint');
    expect(tabForKey('9')).toBe('presets');
    expect(tabForKey('0')).toBe('collection');
    expect(tabForKey('x')).toBeNull();
  });

  it('gives every tab a label, kicker, key and icon', () => {
    for (const tab of WORKBENCH_TABS) {
      expect(tab.label.length).toBeGreaterThan(2);
      expect(tab.kicker.length).toBeGreaterThan(2);
      expect(tab.key).toMatch(/^[0-9]$/);
      expect(okIcon(tab.icon)).toContain('<svg');
      expect(TAB_BY_ID[tab.id]).toBe(tab);
    }
  });

  it('cycles forward and wraps around', () => {
    expect(cycleTab('arsenal', 1)).toBe('customization');
    expect(cycleTab('collection', 1)).toBe('arsenal');
    expect(cycleTab('arsenal', -1)).toBe('collection');
    expect(cycleTab('paint', -1)).toBe('appearance');
  });
});

// ---------------------------------------------------------------------------
// Catalogs
// ---------------------------------------------------------------------------

describe('paint booth catalogs', () => {
  it('has finishes, patterns, regions and swatches', () => {
    expect(FINISH_OPTIONS.map((f) => f.id)).toEqual(['matte', 'metallic', 'pearlescent', 'chrome', 'carbon', 'neon']);
    expect(PATTERN_OPTIONS.map((p) => p.id)).toEqual(['none', 'stripes', 'stars', 'camo', 'eagle', 'flames', 'halftone', 'grid', 'lightning']);
    expect(PAINT_REGIONS.map((r) => r.id)).toEqual(['primary', 'secondary', 'accent', 'emissive']);
    expect(PAINT_SWATCHES.length).toBeGreaterThanOrEqual(16);
    for (const sw of PAINT_SWATCHES) expect(normalizeHex(sw.hex)).toBe(sw.hex.toLowerCase());
    expect(new Set(PAINT_SWATCHES.map((s) => s.hex)).size).toBe(PAINT_SWATCHES.length);
  });

  it('color schemes are complete and applyPaintBundle only touches paint', () => {
    expect(COLOR_SCHEME_PRESETS.length).toBeGreaterThanOrEqual(6);
    for (const scheme of COLOR_SCHEME_PRESETS) {
      expect(normalizeHex(scheme.primary)).not.toBeNull();
      expect(normalizeHex(scheme.secondary)).not.toBeNull();
      expect(normalizeHex(scheme.accent)).not.toBeNull();
      expect(normalizeHex(scheme.emissive)).not.toBeNull();
      expect(FINISH_OPTIONS.some((f) => f.id === scheme.finish)).toBe(true);
      expect(PATTERN_OPTIONS.some((p) => p.id === scheme.pattern)).toBe(true);
    }
    const base = defaultCustomization();
    const next = applyPaintBundle(base.paint, COLOR_SCHEME_PRESETS[0]);
    expect(next.primary).toBe(COLOR_SCHEME_PRESETS[0].primary);
    expect(next.finish).toBe(COLOR_SCHEME_PRESETS[0].finish);
    expect(next.wear).toBe(base.paint.wear);
    expect(next.reactive).toBe(base.paint.reactive);
    expect(base.paint.primary).toBe('#e5613f');
  });

  it('patternSvg returns standalone SVG for every pattern with the palette applied', () => {
    for (const pattern of PATTERN_OPTIONS) {
      const svg = patternSvg(pattern.id, { primary: '#112233', secondary: '#445566', accent: '#778899', emissive: '#aabbcc' });
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('</svg>');
      expect(svg).toContain('#112233');
      expect(svg).toContain('viewBox="0 0 160 100"');
    }
    expect(patternSvg('none', {})).toContain('<rect width="160" height="100"');
    expect(patternSvg('stars', {})).toContain('<polygon');
    expect(patternSvg('flames', {})).toContain('<path');
  });
});

describe('sticker / charm / decal catalogs', () => {
  it('stickers are unique, have copy and render to SVG', () => {
    expect(STICKER_CATALOG.length).toBeGreaterThanOrEqual(12);
    expect(new Set(STICKER_CATALOG.map((s) => s.id)).size).toBe(STICKER_CATALOG.length);
    for (const sticker of STICKER_CATALOG) {
      expect(sticker.name.length).toBeGreaterThan(1);
      expect(sticker.blurb.length).toBeGreaterThan(8);
      const svg = stickerSvg(sticker, 48);
      expect(svg).toContain('width="48"');
      expect(svg).toContain('<svg');
    }
    expect(MAX_STICKERS).toBe(12);
  });

  it('charms include the classic crew and render keychain art', () => {
    expect(CHARM_CATALOG.length).toBeGreaterThanOrEqual(12);
    expect(new Set(CHARM_CATALOG.map((c) => c.id)).size).toBe(CHARM_CATALOG.length);
    const names = CHARM_CATALOG.map((c) => `${c.name} ${c.id} ${c.blurb}`.toLowerCase()).join(' | ');
    for (const needle of ['eagle', 'star', 'guitar', 'hotdog', 'bell', 'cassette']) {
      expect(names).toContain(needle);
    }
    for (const charm of CHARM_CATALOG) {
      const svg = charmSvg(charm);
      expect(svg).toContain('ok-charm-svg');
      expect(svg).toContain('<circle');
    }
  });

  it('decals render and emblems never come back empty', () => {
    expect(DECAL_CATALOG.length).toBeGreaterThanOrEqual(6);
    for (const decal of DECAL_CATALOG) {
      expect(decalSvg(decal)).toContain('<svg');
    }
    for (const id of STICKER_CATALOG.map((s) => s.emblem)) {
      expect(emblemArt(id, '#112233', '#445566').length).toBeGreaterThan(20);
    }
    expect(emblemArt('unknown-emblem', '#fff', '#000')).toContain('<polygon');
  });
});

// ---------------------------------------------------------------------------
// Undo / redo history
// ---------------------------------------------------------------------------

describe('createUndoHistory', () => {
  it('pushes, undoes and redoes snapshots', () => {
    const h = createUndoHistory({ n: 0, label: 'a' });
    expect(h.canUndo()).toBe(false);
    expect(h.undo()).toBeNull();
    expect(h.push({ n: 1, label: 'b' })).toBe(true);
    expect(h.push({ n: 2, label: 'c' })).toBe(true);
    expect(h.current.n).toBe(2);
    expect(h.undoDepth()).toBe(2);
    expect(h.undo()?.n).toBe(1);
    expect(h.redoDepth()).toBe(1);
    expect(h.undo()?.n).toBe(0);
    expect(h.undo()).toBeNull();
    expect(h.redo()?.n).toBe(1);
    expect(h.redo()?.n).toBe(2);
    expect(h.redo()).toBeNull();
  });

  it('clears the redo stack when a new snapshot is pushed after undo', () => {
    const h = createUndoHistory(0);
    h.push(1);
    h.push(2);
    expect(h.undo()).toBe(1);
    expect(h.redoDepth()).toBe(1);
    h.push(9);
    expect(h.redoDepth()).toBe(0);
    expect(h.canRedo()).toBe(false);
    expect(h.current).toBe(9);
  });

  it('ignores no-op pushes (deep equal)', () => {
    const h = createUndoHistory({ a: [1, 2], b: { c: 3 } });
    expect(h.push({ a: [1, 2], b: { c: 3 } })).toBe(false);
    expect(h.undoDepth()).toBe(0);
    expect(h.push({ a: [1, 2], b: { c: 4 } })).toBe(true);
    expect(h.undoDepth()).toBe(1);
  });

  it('deep-clones on the way in and out so callers cannot corrupt history', () => {
    const mine = { list: [1], nested: { ok: true } };
    const h = createUndoHistory(mine);
    mine.list.push(2);
    mine.nested.ok = false;
    expect(h.current).toEqual({ list: [1], nested: { ok: true } });
    const cur = h.current;
    cur.list.push(99);
    expect(h.current.list).toEqual([1]);
    const snapshot = h.current;
    snapshot.list.push(3);
    h.push(snapshot);
    snapshot.list.push(4);
    expect(h.current.list).toEqual([1, 3]);
  });

  it('caps history at the limit, dropping the oldest entries', () => {
    const h = createUndoHistory(0, 5);
    for (let i = 1; i <= 20; i++) h.push(i);
    expect(h.undoDepth()).toBe(5);
    expect(h.current).toBe(20);
    const values: number[] = [];
    let v: number | null;
    while ((v = h.undo()) !== null) values.push(v);
    expect(values).toEqual([19, 18, 17, 16, 15]);
  });

  it('defaults to a 40-step cap', () => {
    expect(UNDO_LIMIT).toBe(40);
    const h = createUndoHistory(0);
    expect(h.limit).toBe(40);
    for (let i = 1; i <= 60; i++) h.push(i);
    expect(h.undoDepth()).toBe(40);
  });

  it('reset clears both stacks', () => {
    const h = createUndoHistory(1);
    h.push(2);
    h.push(3);
    h.undo();
    h.reset(100);
    expect(h.current).toBe(100);
    expect(h.undoDepth()).toBe(0);
    expect(h.redoDepth()).toBe(0);
    expect(h.undo()).toBeNull();
  });

  it('works with WeaponCustomization snapshots', () => {
    const base = defaultCustomization();
    const h = createUndoHistory(base);
    const edited = cloneDeep(base);
    edited.paint.primary = '#000000';
    edited.paint.finish = 'chrome';
    h.push(edited);
    const undone = h.undo();
    expect(undone?.paint.primary).toBe('#e5613f');
    expect(undone?.paint.finish).toBe('metallic');
    expect(h.current).toEqual(base);
  });
});

describe('cloneDeep / deepEqual', () => {
  it('clones nested structures and compares semantically', () => {
    const a: { x: [number, { y: number }]; z: null | number } = { x: [1, { y: 2 }], z: null };
    const b = cloneDeep(a);
    expect(b).not.toBe(a);
    expect(b.x).not.toBe(a.x);
    expect(deepEqual(a, b)).toBe(true);
    b.x[1].y = 3;
    expect(deepEqual(a, b)).toBe(false);
    b.x[1].y = 2;
    (b as typeof b).z = 5;
    expect(deepEqual(a, b)).toBe(false);
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual(null, undefined)).toBe(false);
    expect(deepEqual(Number.NaN, Number.NaN)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Stat formatting
// ---------------------------------------------------------------------------

describe('formatStatDelta', () => {
  it('returns neutral for equal values', () => {
    const d = formatStatDelta(10, 10);
    expect(d.text).toBe('\u00b10');
    expect(d.direction).toBe('same');
    expect(d.tone).toBe('neutral');
    expect(d.delta).toBe(0);
  });

  it('formats positive and negative percent deltas', () => {
    const up = formatStatDelta(55, 50);
    expect(up.text).toBe('+10%');
    expect(up.direction).toBe('up');
    expect(up.tone).toBe('good');
    const down = formatStatDelta(40, 50);
    expect(down.text).toBe('-20%');
    expect(down.direction).toBe('down');
    expect(down.tone).toBe('bad');
  });

  it('inverts tone for lower-is-better stats (reload, spread)', () => {
    const fasterReload = formatStatDelta(1.0, 1.5, { invert: true });
    expect(fasterReload.direction).toBe('down');
    expect(fasterReload.tone).toBe('good');
    expect(fasterReload.text).toBe('-33%');
    const widerSpread = formatStatDelta(0.04, 0.02, { invert: true });
    expect(widerSpread.tone).toBe('bad');
    expect(widerSpread.text).toBe('+100%');
  });

  it('supports flat mode and digit control', () => {
    const flat = formatStatDelta(15, 12, { mode: 'flat' });
    expect(flat.text).toBe('+3');
    const decimals = formatStatDelta(12.5, 10, { mode: 'flat', digits: 2 });
    expect(decimals.text).toBe('+2.5');
    const pct = formatStatDelta(12.5, 10, { digits: 1 });
    expect(pct.text).toBe('+25.0%');
  });

  it('falls back to flat formatting when the base is zero and tolerates junk input', () => {
    const fromZero = formatStatDelta(4, 0);
    expect(fromZero.pct).toBeNull();
    expect(fromZero.text).toBe('+4');
    expect(fromZero.tone).toBe('good');
    const junk = formatStatDelta(Number.NaN, 10);
    expect(junk.direction).toBe('down');
    expect(formatStatDelta(10, 10, { tolerance: 0.5 }).direction).toBe('same');
  });

  it('rounds tiny percent changes up to at least 1% rather than showing +0%', () => {
    const tiny = formatStatDelta(40.2, 40);
    expect(tiny.direction).toBe('up');
    expect(tiny.text).toBe('+1%');
  });
});

describe('STAT_ROWS', () => {
  it('covers the nine numeric stats with labels, bars and formatters', () => {
    expect(STAT_ROWS).toHaveLength(9);
    expect(STAT_ROWS.map((r) => r.key)).toEqual(['damage', 'fireRate', 'magazine', 'reload', 'spread', 'range', 'styleGain', 'trickPower', 'moveSpeed']);
    const s = stats({ damage: 42, fireInterval: 0.2, magazineSize: 18, reloadTime: 1.5, spreadRad: Math.PI / 180 * 2, range: 60, stylePerHit: 7, trickPowerMul: 1.1, moveSpeedMul: 0.95 });
    const byKey = Object.fromEntries(STAT_ROWS.map((r) => [r.key, r]));
    expect(byKey.damage.extract(s)).toBe(42);
    expect(byKey.damage.format(42)).toBe('42');
    expect(byKey.fireRate.extract(s)).toBeCloseTo(300, 5);
    expect(byKey.fireRate.format(300)).toBe('300 rpm');
    expect(byKey.magazine.extract(s)).toBe(18);
    expect(byKey.reload.extract(s)).toBe(1.5);
    expect(byKey.reload.format(1.5)).toBe('1.5s');
    expect(byKey.reload.invert).toBe(true);
    expect(byKey.spread.extract(s)).toBeCloseTo(2, 5);
    expect(byKey.spread.format(2)).toBe('2\u00b0');
    expect(byKey.spread.invert).toBe(true);
    expect(byKey.range.format(60)).toBe('60m');
    expect(byKey.styleGain.extract(s)).toBe(7);
    expect(byKey.trickPower.format(1.1)).toBe('\u00d71.1');
    expect(byKey.moveSpeed.format(0.95)).toBe('\u00d70.95');
  });

  it('handles zero fire interval without dividing by zero', () => {
    const fireRate = STAT_ROWS.find((r) => r.key === 'fireRate')!;
    const value = fireRate.extract(stats({ fireInterval: 0 }));
    expect(Number.isFinite(value)).toBe(true);
    expect(fireRate.format(value)).toBe('600 rpm');
  });
});

// ---------------------------------------------------------------------------
// Weapon name sanitisation
// ---------------------------------------------------------------------------

describe('sanitizeWeaponName', () => {
  it('trims, collapses whitespace and strips control characters and angle brackets', () => {
    expect(sanitizeWeaponName('  Old   Faithful  ')).toBe('Old Faithful');
    expect(sanitizeWeaponName('Bad<script>\nName')).toBe('Badscript Name');
    expect(sanitizeWeaponName('Tab\tby\u0000zero')).toBe('Tab by zero');
  });

  it('falls back when empty or only whitespace', () => {
    expect(sanitizeWeaponName('')).toBe('Unnamed Ripper');
    expect(sanitizeWeaponName('    ')).toBe('Unnamed Ripper');
    expect(sanitizeWeaponName(null)).toBe('Unnamed Ripper');
    expect(sanitizeWeaponName(undefined, 'Fallback')).toBe('Fallback');
    expect(sanitizeWeaponName('<>', 'Plan B')).toBe('Plan B');
  });

  it('clips to 28 characters by default and trims the clipped result', () => {
    const long = 'Supercalifragilistic Freedom Dispenser Deluxe';
    const out = sanitizeWeaponName(long);
    expect(Array.from(out).length).toBeLessThanOrEqual(28);
    expect(out.startsWith('Supercalifragilistic')).toBe(true);
    expect(out.endsWith(' ')).toBe(false);
    expect(sanitizeWeaponName('abcdefghij', 'x', 5)).toBe('abcde');
    expect(Array.from(sanitizeWeaponName('\u{1F525}'.repeat(40))).length).toBe(28);
  });

  it('preserves normal punctuation and unicode', () => {
    expect(sanitizeWeaponName('Li\u2019l Stinger! #1')).toBe('Li\u2019l Stinger! #1');
  });

  it('sanitizePresetName mirrors the behaviour with a preset fallback', () => {
    expect(sanitizePresetName('   ')).toBe('Untitled Banger');
    expect(sanitizePresetName('  Boardwalk   Special ')).toBe('Boardwalk Special');
  });
});

// ---------------------------------------------------------------------------
// Unlock sets / arsenal filtering
// ---------------------------------------------------------------------------

describe('unlock collection', () => {
  it('unions catalog defaults, explicit unlocked lists and progression ownership', () => {
    const comps = [makeComponent('core-1', 'core', 'common', 'default'), makeComponent('core-2', 'core', 'rare', 'level'), makeComponent('holo-1', 'holo', 'epic', 'mission')];
    const w = collectUnlockedWeaponIds(WEAPONS, { unlockedWeapons: ['bravo'], progressionOwned: ['charlie', 'nope'] });
    expect([...w].sort()).toEqual(['alpha', 'bravo', 'charlie']);
    const c = collectUnlockedComponentIds(comps, { unlockedComponents: ['core-2'], progressionOwned: ['holo-1'] });
    expect([...c].sort()).toEqual(['core-1', 'core-2', 'holo-1']);
    expect(collectUnlockedWeaponIds(WEAPONS).size).toBe(1);
    expect(collectUnlockedComponentIds(comps).size).toBe(1);
  });
});

describe('filterArsenal', () => {
  const owned = ['alpha', 'bravo'];

  it('returns everything with default arguments', () => {
    expect(filterArsenal(WEAPONS).map((w) => w.id)).toEqual(['alpha', 'bravo', 'charlie', 'delta', 'echo']);
    expect(filterArsenal([], 'x')).toEqual([]);
  });

  it('filters by family and rarity', () => {
    expect(filterArsenal(WEAPONS, '', 'sidearms').map((w) => w.id)).toEqual(['alpha', 'delta']);
    expect(filterArsenal(WEAPONS, '', 'all', 'legendary').map((w) => w.id)).toEqual(['charlie']);
    expect(filterArsenal(WEAPONS, '', 'sidearms', 'epic').map((w) => w.id)).toEqual(['delta']);
    expect(filterArsenal(WEAPONS, '', 'rapid', 'legendary')).toEqual([]);
  });

  it('matches case-insensitive multi-token queries across name, tagline and special', () => {
    expect(filterArsenal(WEAPONS, 'AVENGER').map((w) => w.id)).toEqual(['alpha']);
    expect(filterArsenal(WEAPONS, 'sidearms').map((w) => w.id)).toEqual(['alpha', 'delta']);
    expect(filterArsenal(WEAPONS, 'loud proud').map((w) => w.id)).toEqual(['charlie']);
    expect(filterArsenal(WEAPONS, 'opinions').map((w) => w.id)).toEqual(['bravo']);
    expect(filterArsenal(WEAPONS, 'zzz')).toEqual([]);
    expect(filterArsenal(WEAPONS, '   ').length).toBe(5);
  });

  it('applies ownership filters against the owned id list', () => {
    expect(filterArsenal(WEAPONS, '', 'all', 'all', owned, 'owned').map((w) => w.id)).toEqual(['alpha', 'bravo']);
    expect(filterArsenal(WEAPONS, '', 'all', 'all', owned, 'locked').map((w) => w.id)).toEqual(['charlie', 'delta', 'echo']);
    expect(filterArsenal(WEAPONS, '', 'all', 'all', owned, 'all').length).toBe(5);
    expect(filterArsenal(WEAPONS, '', 'all', 'all', new Set(owned), 'owned').length).toBe(2);
  });

  it('treats missing ownership data as not owned', () => {
    expect(filterArsenal(WEAPONS, '', 'all', 'all', null, 'owned')).toEqual([]);
    expect(filterArsenal(WEAPONS, '', 'all', 'all', null, 'locked').length).toBe(5);
  });

  it('combines query, family, rarity and ownership', () => {
    expect(filterArsenal(WEAPONS, 'a', 'sidearms', 'all', owned, 'owned').map((w) => w.id)).toEqual(['alpha']);
    expect(filterArsenal(WEAPONS, 'dreamer', 'sidearms', 'epic', owned, 'locked').map((w) => w.id)).toEqual(['delta']);
    expect(filterArsenal(WEAPONS, 'blaster', 'rapid', 'rare', owned, 'owned').map((w) => w.id)).toEqual(['bravo']);
    expect(filterArsenal(WEAPONS, 'blaster', 'rapid', 'rare', owned, 'locked')).toEqual([]);
  });

  it('groups weapons by family in canonical order', () => {
    const groups = groupWeaponsByFamily(WEAPONS);
    expect(groups.map((g) => g.family)).toEqual(['sidearms', 'rapid', 'scatter', 'experimental']);
    expect(groups[0].weapons.map((w) => w.id)).toEqual(['alpha', 'delta']);
  });
});

// ---------------------------------------------------------------------------
// Unlock hints / rarity / categories
// ---------------------------------------------------------------------------

describe('metadata helpers', () => {
  it('ranks rarities and labels families/categories', () => {
    expect(rarityRank('common')).toBe(0);
    expect(rarityRank('legendary')).toBe(4);
    expect(rarityRank('unconstitutionally-powerful')).toBe(5);
    expect(rarityRank('bogus')).toBe(0);
    expect(categoryLabel('holo')).toBe('Holo Sight');
    expect(categoryLabel('core', { core: 'Reactor Core (peer)' })).toBe('Reactor Core (peer)');
    expect(categoryLabel('core', {})).toBe('Core');
    expect(categoryTab('holo')).toBe('energy');
    expect(categoryTab('combo')).toBe('tricks');
    expect(categoryTab('sound')).toBe('appearance');
    expect(categoryTab('charm')).toBe('charms');
    expect(ALL_COMPONENT_CATEGORIES).toHaveLength(15);
  });

  it('synthesizes unlock hints when descriptions are missing', () => {
    expect(unlockHint({ type: 'level', level: 4, description: '' })).toBe('Reach Skate Level 4.');
    expect(unlockHint({ type: 'currency', cost: 250, description: '' })).toBe('Buy it for $250.');
    expect(unlockHint({ type: 'default', description: '' })).toBe('Standard issue.');
    expect(unlockHint({ type: 'boss', bossId: 'forklift-king', description: 'Take the forklift keys.' })).toBe('Take the forklift keys.');
    expect(unlockHint(null)).toBe('Standard issue.');
  });

  it('builds player-readable effect chips', () => {
    const summary = describeComponentEffects({
      damageMul: 1.2,
      fireRateMul: 0.85,
      magazineAdd: 4,
      reloadMul: 0.8,
      spreadMul: 1.3,
      element: 'fire',
      kickflipCharge: 8,
      comboGuard: 1,
      slowMoOnChain: 0.6,
      special: 'ricochet',
      notes: ['Kickflips now reload.'],
      cosmetic: { pattern: 'flames', glowColor: '#ff0000' },
    });
    expect(summary.boosts).toContain('+20% damage');
    expect(summary.boosts).toContain('+4 rounds magazine');
    expect(summary.boosts).toContain('-20% reload time');
    expect(summary.boosts).toContain('Element: Fire');
    expect(summary.boosts).toContain('+8 kickflip charge');
    expect(summary.boosts).toContain('+1 combo guard');
    expect(summary.boosts).toContain('+0.6 s slow-mo on chain');
    expect(summary.tradeoffs).toContain('-15% fire rate');
    expect(summary.tradeoffs).toContain('+30% spread');
    expect(summary.notes).toContain('Special rule: ricochet');
    expect(summary.notes).toContain('Kickflips now reload.');
    expect(summary.notes).toContain('Pattern: flames');
    expect(describeComponentEffects({})).toEqual({ boosts: [], tradeoffs: [], notes: [] });
    expect(describeComponentEffects(null)).toEqual({ boosts: [], tradeoffs: [], notes: [] });
    expect(describeComponentEffects({ damageMul: 1.00001, element: 'none' }).boosts).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Hotspots
// ---------------------------------------------------------------------------

describe('computeHotspots', () => {
  it('produces seven hotspots covering all specified categories', () => {
    const spots = computeHotspots('liberty-belle');
    expect(spots).toHaveLength(7);
    expect(spots.map((s) => s.id)).toEqual(['holo', 'core', 'muzzle', 'housing', 'light', 'charm', 'sticker']);
    expect(new Set(spots.map((s) => s.category))).toEqual(new Set(['holo', 'core', 'elemental', 'housing', 'lighting', 'charm', 'decal']));
    expect(HOTSPOT_SPECS.map((s) => s.id)).toEqual(spots.map((s) => s.id));
  });

  it('is deterministic for the same weapon id', () => {
    expect(computeHotspots('liberty-belle')).toEqual(computeHotspots('liberty-belle'));
    expect(computeHotspots('')).toEqual(computeHotspots(''));
    expect(computeHotspots('unknown-weapon')).toHaveLength(7);
  });

  it('jitters deterministically across different weapons', () => {
    const a = computeHotspots('liberty-belle');
    const b = computeHotspots('pocket-patriot');
    const same = a.every((spot, i) => spot.position.x === b[i].position.x && spot.position.y === b[i].position.y && spot.position.z === b[i].position.z);
    expect(same).toBe(false);
  });

  it('keeps positions and fallback screen anchors inside safe bounds', () => {
    for (const id of ['liberty-belle', 'pocket-patriot', 'a', 'zzz-top', '']) {
      for (const spot of computeHotspots(id)) {
        expect(spot.position.x).toBeGreaterThanOrEqual(-0.96);
        expect(spot.position.x).toBeLessThanOrEqual(0.96);
        expect(spot.position.y).toBeGreaterThanOrEqual(-0.92);
        expect(spot.position.y).toBeLessThanOrEqual(0.92);
        expect(spot.position.z).toBeGreaterThanOrEqual(-0.9);
        expect(spot.position.z).toBeLessThanOrEqual(0.9);
        expect(spot.screen.x).toBeGreaterThanOrEqual(8);
        expect(spot.screen.x).toBeLessThanOrEqual(92);
        expect(spot.screen.y).toBeGreaterThanOrEqual(8);
        expect(spot.screen.y).toBeLessThanOrEqual(92);
        expect(spot.radius).toBeGreaterThan(0.14);
        expect(spot.radius).toBeLessThan(0.21);
        expect(spot.label.length).toBeGreaterThan(3);
        expect(spot.shortLabel.length).toBeGreaterThan(2);
        expect(spot.hint.length).toBeGreaterThan(10);
        expect(['arsenal', 'customization', 'energy', 'tricks', 'appearance', 'paint', 'stickers', 'charms', 'presets', 'collection']).toContain(spot.tab);
        expect(categoryTab(spot.category)).toBe(spot.tab);
      }
    }
  });

  it('expects holo on the upper left and muzzle on the right', () => {
    const spots = computeHotspots('liberty-belle');
    const byId = Object.fromEntries(spots.map((s) => [s.id, s]));
    expect(byId.holo.position.x).toBeLessThan(0);
    expect(byId.holo.position.y).toBeGreaterThan(0.2);
    expect(byId.muzzle.position.x).toBeGreaterThan(0.6);
    expect(byId.charm.position.y).toBeLessThan(0);
    expect(byId.sticker.position.z).toBeGreaterThan(0.4);
  });
});

// ---------------------------------------------------------------------------
// Hashing / seeded RNG / colors
// ---------------------------------------------------------------------------

describe('hashString / seededRandom / colors', () => {
  it('hashes deterministically and seeds repeatable streams', () => {
    expect(hashString('griptape')).toBe(hashString('griptape'));
    expect(hashString('griptape')).not.toBe(hashString('griptapE'));
    expect(hashString('')).toBe(0x811c9dc5);
    const r1 = seededRandom('seed');
    const r2 = seededRandom('seed');
    const seq1 = Array.from({ length: 5 }, () => r1());
    const seq2 = Array.from({ length: 5 }, () => r2());
    expect(seq1).toEqual(seq2);
    for (const v of seq1) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    expect(seededRandom(42)().valueOf()).not.toBeUndefined();
  });

  it('normalises hex colors and shades them', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex(' #F2B33D ')).toBe('#f2b33d');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex(null)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Collection progress
// ---------------------------------------------------------------------------

describe('computeCollectionProgress', () => {
  const comps = [
    makeComponent('core-1', 'core', 'common'),
    makeComponent('core-2', 'core', 'rare'),
    makeComponent('holo-1', 'holo', 'legendary'),
    makeComponent('housing-1', 'housing', 'epic', 'level'),
  ];

  it('counts weapons, components and rarity breakdowns', () => {
    const p = computeCollectionProgress(WEAPONS, comps, ['alpha', 'ghost'], ['core-1', 'ghost-comp']);
    expect(p.weapons).toEqual({ owned: 1, total: 5, pct: 20 });
    expect(p.components).toEqual({ owned: 1, total: 4, pct: 25 });
    const byRarity = Object.fromEntries(p.byRarity.map((r) => [r.rarity, r]));
    expect(byRarity.common).toMatchObject({ weaponsOwned: 1, weaponsTotal: 1, componentsOwned: 1, componentsTotal: 1 });
    expect(byRarity.legendary).toMatchObject({ weaponsOwned: 0, weaponsTotal: 1, componentsOwned: 0, componentsTotal: 1 });
    expect(byRarity.epic).toMatchObject({ weaponsOwned: 0, weaponsTotal: 1, componentsOwned: 0, componentsTotal: 1 });
    expect(byRarity['unconstitutionally-powerful']).toMatchObject({ weaponsOwned: 0, weaponsTotal: 0 });
    expect(p.missingLegendaries.components.map((c) => c.id)).toEqual(['holo-1']);
    expect(p.missingLegendaries.weapons.map((w) => w.id)).toEqual(['charlie']);
  });

  it('handles empty catalogs without dividing by zero', () => {
    const p = computeCollectionProgress([], [], [], []);
    expect(p.weapons).toEqual({ owned: 0, total: 0, pct: 0 });
    expect(p.components).toEqual({ owned: 0, total: 0, pct: 0 });
    expect(p.byRarity).toHaveLength(6);
  });
});

// ---------------------------------------------------------------------------
// Customization normalisation
// ---------------------------------------------------------------------------

describe('normalizeCustomization', () => {
  const fallback = defaultCustomization();

  it('returns the fallback clone for garbage input', () => {
    expect(normalizeCustomization(null, fallback)).toEqual(fallback);
    expect(normalizeCustomization('nope', fallback)).toEqual(fallback);
    expect(normalizeCustomization(42, fallback)).toEqual(fallback);
    const out = normalizeCustomization(null, fallback);
    out.paint.primary = '#000000';
    expect(fallback.paint.primary).toBe('#e5613f');
  });

  it('keeps valid fields and repairs invalid ones', () => {
    const out = normalizeCustomization(
      {
        paint: { primary: '#ABC', secondary: 'not-a-color', accent: '#112233', emissive: '#445566', finish: 'chrome', pattern: 'stars', wear: 4, reactive: true },
        modules: { core: 'core-2', holo: null, bogus: 'x', lighting: 12 },
        stickers: [
          { id: 'send-it', x: 2, y: -1, rotation: 400, scale: 9 },
          { id: 'not-a-sticker', x: 0.2, y: 0.3, rotation: 0, scale: 1 },
          { id: 'send-it', x: 0.2, y: 0.3, rotation: 0, scale: 1 },
          null,
        ],
        charmId: 'brass-eagle',
        decalId: 'missing-decal',
        upgradeTier: 2.9,
        name: '  Big   Iron  ',
      },
      fallback,
    );
    expect(out.paint).toEqual({ primary: '#aabbcc', secondary: '#f2b33d', accent: '#112233', emissive: '#445566', finish: 'chrome', pattern: 'stars', wear: 1, reactive: true });
    expect(out.modules).toEqual({ core: 'core-2', holo: null });
    expect(out.stickers).toEqual([
      { id: 'send-it', x: 1, y: 0, rotation: 180, scale: 3 },
      { id: 'send-it', x: 0.2, y: 0.3, rotation: 0, scale: 1 },
    ]);
    expect(out.charmId).toBe('brass-eagle');
    expect(out.decalId).toBe('decal-stripes');
    expect(out.upgradeTier).toBe(2);
    expect(out.name).toBe('Big Iron');
  });

  it('caps stickers at twelve', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: STICKER_CATALOG[i % STICKER_CATALOG.length].id, x: 0.5, y: 0.5, rotation: i, scale: 1 }));
    const out = normalizeCustomization({ ...fallback, stickers: many }, fallback);
    expect(out.stickers).toHaveLength(MAX_STICKERS);
  });

  it('accepts invalid finish/pattern strings by falling back', () => {
    const out = normalizeCustomization({ paint: { finish: 'glitter', pattern: 'plaid' } }, fallback);
    expect(out.paint.finish).toBe('metallic');
    expect(out.paint.pattern).toBe('stripes');
  });
});

describe('fallbackAppearance', () => {
  it('maps customization + weapon defaults into WeaponAppearance', () => {
    const app = fallbackAppearance(defaultCustomization(), WEAPONS[0]);
    expect(app.primary).toBe('#e5613f');
    expect(app.finish).toBe('metallic');
    expect(app.charmId).toBe('liberty-star');
    expect(app.decalId).toBe('decal-stripes');
    expect(app.holoId).toBeNull();
    const bare = fallbackAppearance({ paint: { ...defaultCustomization().paint, reactive: true }, modules: { holo: 'holo-1', lighting: 'l-1', housing: 'h-1' }, stickers: [], charmId: null, decalId: null, upgradeTier: 0, name: 'x' });
    expect(bare.holoId).toBe('holo-1');
    expect(bare.lightingId).toBe('l-1');
    expect(bare.housingId).toBe('h-1');
    expect(bare.reactive).toBe(true);
    expect(normalizeHex(bare.primary)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

describe('preset helpers', () => {
  const custom = defaultCustomization();

  it('creates sanitized preset entries with deterministic ids', () => {
    const a = createPresetEntry('  Night   Shift  ', 'alpha', custom, 1700000000000, 0);
    const b = createPresetEntry('  Night   Shift  ', 'alpha', custom, 1700000000000, 0);
    expect(a).toEqual(b);
    expect(a.name).toBe('Night Shift');
    expect(a.weaponId).toBe('alpha');
    expect(a.favorite).toBe(false);
    expect(a.customization).toEqual(custom);
    expect(a.customization).not.toBe(custom);
    const empty = createPresetEntry('', 'alpha', custom, 5, 1);
    expect(empty.name).toBe('Untitled Banger');
    expect(empty.id).not.toBe(a.id);
  });

  it('picks a collision-free nonce for presets created in the same millisecond', () => {
    const now = 1700000000000;
    const p0 = createPresetEntry('A', 'alpha', custom, now, 0);
    const p1 = createPresetEntry('B', 'alpha', custom, now, 1);
    expect(nextPresetNonce([p0], now)).toBe(1);
    expect(nextPresetNonce([p0, p1], now)).toBe(2);
    expect(nextPresetNonce([], now)).toBe(0);
  });

  it('sorts favorites first then newest first without mutating input', () => {
    const base = { weaponId: 'alpha', customization: custom };
    const presets: LoadoutPreset[] = [
      { ...base, id: 'old-fav', name: 'Old Fav', createdAt: 100, favorite: true },
      { ...base, id: 'new', name: 'New', createdAt: 300 },
      { ...base, id: 'mid', name: 'Mid', createdAt: 200 },
      { ...base, id: 'new-fav', name: 'New Fav', createdAt: 400, favorite: true },
    ];
    const before = presets.map((p) => p.id);
    const sorted = sortPresets(presets);
    expect(sorted.map((p) => p.id)).toEqual(['new-fav', 'old-fav', 'new', 'mid']);
    expect(presets.map((p) => p.id)).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// Workbench module import safety (no DOM)
// ---------------------------------------------------------------------------

describe('Workbench module without DOM', () => {
  it('imports cleanly in a node environment and guards the constructor', async () => {
    expect(typeof document).toBe('undefined');
    const mod = await import('../src/operation/workbench/Workbench');
    expect(typeof mod.Workbench).toBe('function');
    expect(() => new mod.Workbench({ root: {} as HTMLElement })).toThrow(/DOM/i);
  });

  it('re-exports the tab/undo helpers from the Workbench entry point', async () => {
    const mod = await import('../src/operation/workbench/Workbench');
    expect(mod.WORKBENCH_TABS).toHaveLength(10);
    expect(typeof mod.createUndoHistory).toBe('function');
    expect(typeof mod.computeHotspots).toBe('function');
    expect(typeof mod.formatStatDelta).toBe('function');
    expect(typeof mod.filterArsenal).toBe('function');
    expect(typeof mod.sanitizeWeaponName).toBe('function');
  });

  it('throws for a missing root even when a DOM-like guard is bypassed', async () => {
    const mod = await import('../src/operation/workbench/Workbench');
    expect(() => new mod.Workbench(undefined as unknown as ConstructorParameters<typeof mod.Workbench>[0])).toThrow();
  });
});

// ---------------------------------------------------------------------------
// DOM-less smoke test: a tiny fake DOM proves the overlay builds, every tab
// renders, edits flow through undo/redo + persistence, and WebGL failure
// degrades to the 2D schematic without throwing.
// ---------------------------------------------------------------------------

interface FakeNode {
  tagName: string;
  children: FakeNode[];
  parentNode: FakeNode | null;
  attributes: Map<string, string>;
  listeners: Map<string, ((ev: unknown) => void)[]>;
  classList: { set: Set<string>; add(...c: string[]): void; remove(...c: string[]): void; toggle(c: string, force?: boolean): void; contains(c: string): boolean };
  style: { setProperty(k: string, v: string): void; getPropertyValue(k: string): string; [k: string]: unknown };
  className: string;
  textContent: string;
  innerHTML: string;
  hidden: boolean;
  value: string;
  disabled: boolean;
  tabIndex: number;
  id: string;
  width: number;
  height: number;
  offsetLeft: number;
  offsetTop: number;
  offsetWidth: number;
  offsetHeight: number;
  clientWidth: number;
  clientHeight: number;
  scrollTop: number;
  firstChild: FakeNode | null;
  appendChild(c: FakeNode): FakeNode;
  removeChild(c: FakeNode): FakeNode;
  replaceChildren(...c: FakeNode[]): void;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  hasAttribute(k: string): boolean;
  addEventListener(type: string, fn: (ev: unknown) => void): void;
  removeEventListener(type: string, fn: (ev: unknown) => void): void;
  focus(): void;
  blur(): void;
  contains(node: unknown): boolean;
  closest(sel: string): FakeNode | null;
  querySelector(sel: string): FakeNode | null;
  querySelectorAll(sel: string): FakeNode[];
  scrollIntoView(): void;
  setPointerCapture(): void;
  releasePointerCapture(): void;
  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number };
  getContext(kind: string): unknown;
  [k: string]: unknown;
}

/** Permissive 2D context stub so canvas-texture generators run under Node. */
function makeMock2dContext(canvas: FakeNode): unknown {
  const gradient = { addColorStop: () => undefined };
  const base: Record<string, unknown> = {
    canvas,
    measureText: (text: unknown) => ({ width: String(text ?? '').length * 8 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createConicGradient: () => gradient,
    createPattern: () => null,
    getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      return () => undefined;
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  });
}

function createFakeDom(): { document: Record<string, unknown>; window: Record<string, unknown>; restore: () => void } {
  let activeElement: FakeNode | null = null;

  const matchesSimple = (node: FakeNode, part: string): boolean => {
    const attrs: [string, string | null][] = [];
    let rest = part.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_m, k: string, v: string | undefined) => {
      attrs.push([k, v ?? null]);
      return '';
    });
    const classes: string[] = [];
    rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_m, c: string) => {
      classes.push(c);
      return '';
    });
    const tag = rest.trim();
    if (tag && tag !== '*' && node.tagName.toLowerCase() !== tag.toLowerCase()) return false;
    for (const c of classes) if (!node.classList.contains(c)) return false;
    for (const [k, v] of attrs) {
      if (!node.hasAttribute(k)) return false;
      if (v !== null && node.getAttribute(k) !== v) return false;
    }
    return true;
  };

  const matchesChain = (node: FakeNode, parts: string[]): boolean => {
    if (!matchesSimple(node, parts[parts.length - 1])) return false;
    let cursor: FakeNode | null = node.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
      let found = false;
      while (cursor) {
        if (matchesSimple(cursor, parts[i])) {
          found = true;
          cursor = cursor.parentNode;
          break;
        }
        cursor = cursor.parentNode;
      }
      if (!found) return false;
    }
    return true;
  };

  const queryAll = (root: FakeNode, selector: string): FakeNode[] => {
    const groups = selector
      .split(',')
      .map((s) => s.trim().split(/\s+/))
      .filter((g) => g.length > 0);
    const out: FakeNode[] = [];
    const walk = (node: FakeNode): void => {
      for (const child of node.children) {
        if (groups.some((g) => matchesChain(child, g))) out.push(child);
        walk(child);
      }
    };
    walk(root);
    return out;
  };

  const makeNode = (tag: string, text?: string): FakeNode => {
    const cls = new Set<string>();
    const props = new Map<string, string>();
    const node: FakeNode = {
      tagName: tag.toUpperCase(),
      children: [],
      parentNode: null,
      attributes: new Map(),
      listeners: new Map(),
      classList: {
        set: cls,
        add(...c: string[]) {
          for (const x of c) for (const piece of String(x).split(/\s+/)) if (piece) cls.add(piece);
        },
        remove(...c: string[]) {
          for (const x of c) cls.delete(x);
        },
        toggle(c: string, force?: boolean) {
          const on = force === undefined ? !cls.has(c) : Boolean(force);
          if (on) cls.add(c);
          else cls.delete(c);
          return on;
        },
        contains(c: string) {
          return cls.has(c);
        },
      },
      style: {
        setProperty(k: string, v: string) {
          props.set(k, String(v));
        },
        getPropertyValue(k: string) {
          return props.get(k) ?? '';
        },
      },
      get className() {
        return [...cls].join(' ');
      },
      set className(v: string) {
        cls.clear();
        for (const piece of String(v ?? '').split(/\s+/)) if (piece) cls.add(piece);
      },
      textContent: text ?? '',
      innerHTML: '',
      hidden: false,
      value: '',
      disabled: false,
      tabIndex: 0,
      id: '',
      width: 300,
      height: 150,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 100,
      offsetHeight: 20,
      clientWidth: 900,
      clientHeight: 430,
      scrollTop: 0,
      get firstChild() {
        return node.children[0] ?? null;
      },
      appendChild(c: FakeNode) {
        c.parentNode = node;
        node.children.push(c);
        return c;
      },
      removeChild(c: FakeNode) {
        const i = node.children.indexOf(c);
        if (i >= 0) node.children.splice(i, 1);
        c.parentNode = null;
        return c;
      },
      replaceChildren(...c: FakeNode[]) {
        for (const old of node.children) old.parentNode = null;
        node.children = [];
        for (const child of c) node.appendChild(child);
      },
      setAttribute(k: string, v: string) {
        node.attributes.set(k, String(v));
        if (k === 'id') node.id = String(v);
        if (k === 'tabindex') node.tabIndex = Number(v);
      },
      getAttribute(k: string) {
        return node.attributes.has(k) ? (node.attributes.get(k) as string) : null;
      },
      hasAttribute(k: string) {
        return node.attributes.has(k);
      },
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = node.listeners.get(type) ?? [];
        list.push(fn);
        node.listeners.set(type, list);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        const list = node.listeners.get(type) ?? [];
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      focus() {
        activeElement = node;
      },
      blur() {
        if (activeElement === node) activeElement = body;
      },
      contains(other: unknown) {
        let cursor = other as FakeNode | null;
        while (cursor) {
          if (cursor === node) return true;
          cursor = cursor.parentNode;
        }
        return false;
      },
      closest(sel: string) {
        let cursor: FakeNode | null = node;
        const parts = sel.split(',').map((s) => s.trim().split(/\s+/));
        while (cursor) {
          if (parts.some((p) => matchesChain(cursor as FakeNode, p))) return cursor;
          cursor = cursor.parentNode;
        }
        return null;
      },
      querySelector(sel: string) {
        return queryAll(node, sel)[0] ?? null;
      },
      querySelectorAll(sel: string) {
        return queryAll(node, sel);
      },
      scrollIntoView() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 320, height: 160, right: 320, bottom: 160 };
      },
      getContext(kind: string) {
        return kind === '2d' ? makeMock2dContext(node) : null;
      },
    };
    return node;
  };

  const body = makeNode('body');
  const doc: Record<string, unknown> = {
    body,
    documentElement: makeNode('html'),
    createElement: (tag: string) => makeNode(tag),
    createTextNode: (text: string) => makeNode('#text', String(text)),
    addEventListener: () => {},
    removeEventListener: () => {},
    contains: (node: unknown) => (node === body ? true : body.contains(node)),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  Object.defineProperty(doc, 'activeElement', {
    get: () => activeElement ?? body,
    set: (v: FakeNode | null) => {
      activeElement = v;
    },
  });
  const win: Record<string, unknown> = {
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id: number) => clearTimeout(id),
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    devicePixelRatio: 1,
  };
  const g = globalThis as Record<string, unknown>;
  const prevDoc = g.document;
  const prevWin = g.window;
  g.document = doc;
  g.window = win;
  return {
    document: doc,
    window: win,
    restore: () => {
      g.document = prevDoc;
      g.window = prevWin;
    },
  };
}

describe('Workbench DOM smoke test (fake DOM, no WebGL)', () => {
  it('builds the overlay, renders all 10 stations, edits/undo/save/preset flows and falls back without WebGL', async () => {
    const dom = createFakeDom();
    try {
      const mod = await import('../src/operation/workbench/Workbench');
      const helpers = await import('../src/operation/workbench/helpers');
      const components = await import('../src/operation/catalog/components');
      const makeEl = dom.document.createElement as (tag: string) => FakeNode;
      const rootNode = makeEl('div');
      const root = rootNode as unknown as HTMLElement;
      const events: string[] = [];
      const saves: unknown[] = [];
      let closes = 0;
      let storageSaves = 0;
      const fakeStorage = {
        getItem: () => null,
        setItem: () => {
          storageSaves++;
        },
        removeItem: () => {},
      } as unknown as Storage;

      const wb = new mod.Workbench({
        root,
        storage: fakeStorage,
        onAudio: (cue) => events.push(cue),
        onSave: (state) => saves.push(state),
        onClose: () => {
          closes++;
        },
        unlockedWeapons: ['liberty-belle', 'pocket-patriot'],
      });
      const wbAny = wb as unknown as Record<string, any>;

      // --- initial state -----------------------------------------------------
      expect(wb.isOpen()).toBe(false);
      expect(wb.getState()).toMatchObject({ open: false, viewMode: '3d', compareMode: 'off', dirty: false, undoDepth: 0, redoDepth: 0, randomizeCount: 0 });
      expect(wb.getState().selectedWeaponId.length).toBeGreaterThan(0);

      // --- open in a WebGL-less environment -> graceful 2D fallback ----------
      const warnings: unknown[][] = [];
      const origWarn = console.warn;
      const origError = console.error;
      console.warn = (...args: unknown[]) => {
        warnings.push(args);
      };
      console.error = () => {};
      try {
        wb.open('liberty-belle');
      } finally {
        console.warn = origWarn;
        console.error = origError;
      }
      expect(wb.isOpen()).toBe(true);
      expect(wb.getState()).toMatchObject({ open: true, selectedWeaponId: 'liberty-belle', viewMode: 'fallback', dirty: false });
      expect(wbAny.overlay.hidden).toBe(false);
      expect(wbAny.panelBodyEl.children.length).toBeGreaterThan(0);
      expect(events).toContain('ui_open');
      expect(wbAny.fallbackEl.hidden).toBe(false);

      // --- every tab renders real content ------------------------------------
      for (const tab of helpers.WORKBENCH_TABS) {
        wbAny.switchTab(tab.id);
        expect(wb.getState().activeTab).toBe(tab.id);
        expect(wbAny.panelBodyEl.children.length).toBe(1);
        const measure = (n: FakeNode): number => n.textContent.length + n.innerHTML.length + n.attributes.size * 4 + n.children.reduce((sum, c) => sum + measure(c), 0);
        expect(measure(wbAny.panelBodyEl)).toBeGreaterThan(300);
        expect(wbAny.tabButtons.size).toBe(10);
        // No dead controls: every rendered button has a click/pointer handler and every field has an input/change handler.
        for (const button of rootNode.querySelectorAll('button')) {
          const hasHandler = (button.listeners.get('click')?.length ?? 0) > 0 || (button.listeners.get('pointerdown')?.length ?? 0) > 0;
          expect(hasHandler, `button without handler: .${button.className}`).toBe(true);
        }
        for (const field of rootNode.querySelectorAll('input, select')) {
          const hasHandler = ['input', 'change', 'keydown'].some((t) => (field.listeners.get(t)?.length ?? 0) > 0);
          expect(hasHandler, `field without handler: .${field.className}`).toBe(true);
        }
      }

      // --- arsenal: locked preview + equip gating -----------------------------
      const lockedWeapon = wbAny.weapons.find((w: WeaponDefinition) => !wbAny.ownedWeapons.has(w.id));
      expect(lockedWeapon).toBeTruthy();
      wbAny.selectWeapon('pocket-patriot');
      expect(wb.getState().selectedWeaponId).toBe('pocket-patriot');
      wbAny.selectWeapon(lockedWeapon.id);
      expect(wb.getState().selectedWeaponId).toBe(lockedWeapon.id); // locked preview is allowed
      wbAny.equipWeapon(lockedWeapon.id);
      expect(wbAny.loadout.activeWeaponId).not.toBe(lockedWeapon.id); // locked cannot be equipped
      wbAny.selectWeapon('liberty-belle');
      wbAny.equipWeapon('liberty-belle');
      expect(wbAny.loadout.activeWeaponId).toBe('liberty-belle');

      // --- module equip + undo/redo + dirty tracking --------------------------
      const ownedUsable = components.COMPONENT_DEFINITIONS.find((c: ComponentDefinition) => wbAny.compatibleIds.has(c.id) && wbAny.ownedComponents.has(c.id) && c.category !== 'decal' && c.category !== 'charm');
      expect(ownedUsable).toBeTruthy();
      const comp = ownedUsable as ComponentDefinition;
      wbAny.toggleModule(comp);
      expect(wbAny.working.modules[comp.category]).toBe(comp.id);
      expect(wb.getState()).toMatchObject({ dirty: true, undoDepth: 1, redoDepth: 0, selectedModuleCategory: comp.category });
      wbAny.undo();
      expect(wb.getState()).toMatchObject({ dirty: false, undoDepth: 0, redoDepth: 1 });
      expect(wbAny.working.modules[comp.category] ?? null).toBeNull();
      wbAny.redo();
      expect(wbAny.working.modules[comp.category]).toBe(comp.id);
      expect(wb.getState()).toMatchObject({ dirty: true, undoDepth: 1, redoDepth: 0 });

      // locked component cannot be fitted
      const lockedComp = components.COMPONENT_DEFINITIONS.find((c: ComponentDefinition) => wbAny.compatibleIds.has(c.id) && !wbAny.ownedComponents.has(c.id) && c.category !== 'decal' && c.category !== 'charm');
      if (lockedComp) {
        const before = JSON.stringify(wbAny.working.modules);
        wbAny.toggleModule(lockedComp);
        expect(JSON.stringify(wbAny.working.modules)).toBe(before);
      }

      // --- paint booth live edits + schemes + finishes ------------------------
      wbAny.switchTab('paint');
      wbAny.setPaintRegionColor('primary', '#112233');
      expect(wbAny.working.paint.primary).toBe('#112233');
      const depthBeforeLive = wb.getState().undoDepth;
      wbAny.updateLive((draft: WeaponCustomization) => {
        draft.paint.wear = 0.75;
      });
      expect(wbAny.working.paint.wear).toBe(0.75);
      expect(wb.getState().undoDepth).toBe(depthBeforeLive); // not committed yet
      expect(wbAny.livePanelUpdater).toBeTypeOf('function');
      wbAny.livePanelUpdater();
      wbAny.finishLiveEdit(false);
      expect(wb.getState().undoDepth).toBe(depthBeforeLive + 1);
      wbAny.applyScheme(helpers.COLOR_SCHEME_PRESETS[0]);
      expect(wbAny.working.paint.primary).toBe(helpers.COLOR_SCHEME_PRESETS[0].primary);
      wbAny.setFinish('chrome');
      expect(wbAny.working.paint.finish).toBe('chrome');
      wbAny.setPattern('stars');
      expect(wbAny.working.paint.pattern).toBe('stars');

      // --- stickers: place, move, remove, cap --------------------------------
      wbAny.switchTab('stickers');
      expect(wbAny.placeSticker('send-it', 0.4, 0.5)).toBe(true);
      expect(wbAny.working.stickers).toHaveLength(1);
      expect(wbAny.working.stickers[0]).toMatchObject({ id: 'send-it', x: 0.4, y: 0.5 });
      wbAny.selectedPlacementIndex = 0;
      wbAny.updateLive((draft: WeaponCustomization) => {
        draft.stickers[0].rotation = 45;
        draft.stickers[0].scale = 1.4;
      });
      wbAny.livePanelUpdater();
      wbAny.finishLiveEdit(false);
      expect(wbAny.working.stickers[0].rotation).toBe(45);
      for (let i = 0; i < 14; i++) wbAny.placeSticker(helpers.STICKER_CATALOG[i % helpers.STICKER_CATALOG.length].id, 0.2 + (i % 5) * 0.1, 0.3);
      expect(wbAny.working.stickers.length).toBe(12);
      wbAny.removeSticker(0);
      expect(wbAny.working.stickers.length).toBe(11);
      wbAny.clearStickers();
      expect(wbAny.working.stickers).toHaveLength(0);

      // --- charms + decals (ownership-gated) ----------------------------------
      wbAny.switchTab('charms');
      wbAny.toggleCharm('lucky-urethane'); // default-unlocked stat charm
      expect(wbAny.working.charmId).toBe('lucky-urethane');
      wbAny.toggleCharm('lot-royalty'); // novelty charm (no catalog component)
      expect(wbAny.working.charmId).toBe('lot-royalty');
      wbAny.toggleDecal('decal-stripes');
      expect(wbAny.working.decalId).toBe('decal-stripes');
      wbAny.toggleDecal('decal-stripes');
      expect(wbAny.working.decalId).toBeNull();

      // --- presets: save, apply, favorite, rename, overwrite, delete ----------
      wbAny.switchTab('presets');
      wbAny.savePresetFromInput('  Boardwalk   Banger ');
      expect(wbAny.loadout.presets).toHaveLength(1);
      const preset = wbAny.loadout.presets[0];
      expect(preset.name).toBe('Boardwalk Banger');
      wbAny.togglePresetFavorite(preset.id);
      expect(preset.favorite).toBe(true);
      wbAny.startRenamePreset(preset.id);
      expect(wbAny.subview).toBe('rename-preset');
      wbAny.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
      expect(wbAny.subview).toBeNull(); // Escape cancels the rename subview instead of closing
      expect(wb.isOpen()).toBe(true);
      wbAny.startRenamePreset(preset.id);
      wbAny.commitRenamePreset(preset.id, 'Renamed Banger');
      expect(preset.name).toBe('Renamed Banger');
      wbAny.applyScheme(helpers.COLOR_SCHEME_PRESETS[1]);
      wbAny.overwritePresetWithCurrent(preset.id);
      expect(preset.customization.paint.primary).toBe(helpers.COLOR_SCHEME_PRESETS[1].primary);
      wbAny.applyScheme(helpers.COLOR_SCHEME_PRESETS[2]);
      wbAny.applyPresetToBench(preset);
      expect(wbAny.working.paint.primary).toBe(helpers.COLOR_SCHEME_PRESETS[1].primary);

      // --- compare, randomize, defaults, name editing -------------------------
      wbAny.cycleCompare();
      expect(wb.getState().compareMode).toBe('split');
      wbAny.cycleCompare();
      expect(wb.getState().compareMode).toBe('overlay');
      wbAny.cycleCompare();
      expect(wb.getState().compareMode).toBe('off');
      wbAny.randomizeAppearance();
      expect(wb.getState().randomizeCount).toBe(1);
      const firstRandom = JSON.stringify(wbAny.working.paint);
      wbAny.randomizeAppearance();
      expect(wb.getState().randomizeCount).toBe(2);
      expect(JSON.stringify(wbAny.working.paint)).not.toBe(firstRandom);
      wbAny.resetToDefaults();
      wbAny.nameInput.value = '  <b>Liberty</b>   Prime  ';
      wbAny.onNameInput();
      expect(wbAny.working.name).toBe('bLiberty/b Prime');
      wbAny.nameInput.value = 'Liberty Prime';
      wbAny.onNameCommit();
      expect(wbAny.working.name).toBe('Liberty Prime');

      // --- hotspots + keyboard shortcuts --------------------------------------
      wbAny.activateHotspot('charm');
      expect(wb.getState()).toMatchObject({ activeTab: 'charms', selectedModuleCategory: 'charm' });
      wbAny.onKeyDown({ key: '3', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
      expect(wb.getState().activeTab).toBe('energy');
      wbAny.onKeyDown({ key: '0', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
      expect(wb.getState().activeTab).toBe('collection');
      wbAny.onKeyDown({ key: ']', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
      expect(wb.getState().activeTab).toBe('arsenal');
      const undoDepthBeforeKey = wb.getState().undoDepth;
      wbAny.onKeyDown({ key: 'z', ctrlKey: true, preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
      expect(wb.getState().undoDepth).toBe(Math.max(0, undoDepthBeforeKey - 1));

      // --- save persists, clears dirty, notifies onSave ------------------------
      const savesBefore = saves.length;
      wbAny.save();
      expect(wb.getState().dirty).toBe(false);
      expect(wb.getState().lastSavedAt).toBeTypeOf('number');
      expect(saves.length).toBeGreaterThan(savesBefore);
      expect(storageSaves).toBeGreaterThan(0);
      expect(wbAny.loadout.customizations['liberty-belle'].name).toBe(wbAny.working.name);

      // --- update / resize / compare in fallback mode do not throw ------------
      expect(() => wb.update(0.016)).not.toThrow();
      expect(() => wb.onResize()).not.toThrow();
      expect(() => wbAny.resetView()).not.toThrow();

      // --- Escape closes, auto-stashes dirty edits, fires onClose ------------
      wbAny.setFinish('neon');
      expect(wb.getState().dirty).toBe(true);
      wbAny.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} } as KeyboardEvent);
      expect(wb.isOpen()).toBe(false);
      expect(closes).toBe(1);
      expect(wbAny.overlay.hidden).toBe(true);
      expect(wb.getState().dirty).toBe(false); // auto-stashed on close
      expect(wbAny.loadout.customizations['liberty-belle'].paint.finish).toBe('neon');

      // --- reopen works and dispose cleans up ----------------------------------
      wb.open();
      expect(wb.isOpen()).toBe(true);
      wb.close();
      expect(() => wb.dispose()).not.toThrow();
      expect(wbAny.overlay.parentNode).toBeNull();
      expect(warnings.length).toBeGreaterThan(0); // WebGL fallback warning was logged once
    } finally {
      dom.restore();
    }
  });

  it('builds the full 3D garage scene graph, weapon models, compare rigs and hotspot anchors without a GPU', async () => {
    const dom = createFakeDom();
    try {
      const THREE = await import('three');
      const mod = await import('../src/operation/workbench/Workbench');
      const makeEl = dom.document.createElement as (tag: string) => FakeNode;
      const root = makeEl('div') as unknown as HTMLElement;
      const wb = new mod.Workbench({ root, storage: null });
      const wbAny = wb as unknown as Record<string, any>;

      // Assemble the scene exactly like initScene() does, minus the WebGL renderer.
      const scene = new THREE.Scene();
      const env = wbAny.buildEnvironment(scene);
      wbAny.buildTurntable(scene, env.ringMat, env.platterGlow);
      wbAny.env = env;
      wbAny.scene = scene;
      wbAny.camera = new THREE.PerspectiveCamera(36, 2, 0.1, 60);
      wbAny.raycaster = new THREE.Raycaster();
      wbAny.raycaster.layers.set(1);
      wbAny.hitGeo = new THREE.SphereGeometry(1, 10, 8);
      wbAny.viewportEl.clientWidth = 320;
      wbAny.viewportEl.clientHeight = 160;
      wbAny.sceneInitialized = true;
      wbAny.viewMode = '3d';

      // Environment richness checks: lamps, dust, flag, TV, terminal, neon, turntable.
      expect(env.lamps.length).toBe(3);
      expect(env.flag.mesh.geometry.attributes.position.count).toBeGreaterThan(100);
      expect(env.dust.points.geometry.attributes.position.count).toBe(170);
      expect(env.tv.ctx).toBeTruthy();
      expect(env.terminal.lines.length).toBeGreaterThanOrEqual(8);
      let meshCount = 0;
      scene.traverse((o) => {
        if ((o as { isMesh?: boolean }).isMesh) meshCount++;
      });
      expect(meshCount).toBeGreaterThan(120); // bench, pegboard, tools, shelf, trophies, TV, terminal, lamps, props...
      expect(wbAny.turntableRoot).toBeTruthy();
      expect(wbAny.weaponPivot).toBeTruthy();
      expect(wbAny.turntableRotors.length).toBe(2);

      // Build the real catalog weapon model + fit + anchors + stickers.
      wbAny.rebuildModels();
      expect(wbAny.currentModel).toBeTruthy();
      expect(wbAny.currentFit).toBeTruthy();
      expect(wbAny.anchors.length).toBe(7);
      expect(wbAny.currentFit.scale).toBeGreaterThan(0);
      expect(wbAny.pivotBaseY).toBeGreaterThan(0.4);
      const holoAnchor = wbAny.anchors[0].anchor as { position: { x: number; y: number; z: number } };
      expect(Number.isFinite(holoAnchor.position.x + holoAnchor.position.y + holoAnchor.position.z)).toBe(true);

      // Camera framing + animation passes run cleanly.
      wbAny.frameCameraGoal();
      wbAny.updateCamera(0.016, true);
      wbAny.camera.updateMatrixWorld(true);
      for (let i = 0; i < 6; i++) {
        wbAny.updateCamera(0.016, false);
        wbAny.animateEnvironment(0.05);
      }
      scene.updateMatrixWorld(true);
      wbAny.camera.updateMatrixWorld(true);

      // Every hotspot anchor projects on-screen and is hit by the hover raycast.
      const rect = wbAny.canvasEl.getBoundingClientRect();
      for (const entry of wbAny.anchors) {
        const p = new THREE.Vector3();
        entry.anchor.getWorldPosition(p);
        p.project(wbAny.camera);
        const sx = rect.left + (p.x * 0.5 + 0.5) * rect.width;
        const sy = rect.top + (-p.y * 0.5 + 0.5) * rect.height;
        const hit = wbAny.raycastHotspotAt(sx, sy);
        expect(hit?.id).toBe(entry.descriptor.id);
      }

      // Comparison rigs: split frames both models, overlay shows a wireframe ghost.
      wbAny.setCompareMode('split');
      expect(wbAny.currentModel).toBeTruthy();
      expect(wbAny.beforeModel).toBeTruthy();
      expect(wbAny.beforeFit).toBeTruthy();
      expect(wbAny.slotCurrent.position.x).toBeGreaterThan(0.5);
      expect(wbAny.slotBefore.position.x).toBeLessThan(-0.5);
      expect(wbAny.currentFit.scale).toBeGreaterThan(wbAny.beforeFit.scale * 0.9); // both span ~1.95 → similar scale
      wbAny.setCompareMode('overlay');
      let ghostMeshes = 0;
      let wireMeshes = 0;
      wbAny.beforeModel.traverse((o: { isMesh?: boolean; material?: { wireframe?: boolean } }) => {
        if (o.isMesh) {
          ghostMeshes++;
          if (o.material && o.material.wireframe) wireMeshes++;
        }
      });
      expect(ghostMeshes).toBeGreaterThan(0);
      expect(wireMeshes).toBe(ghostMeshes);
      expect(wbAny.slotBefore.position.x).toBe(0);
      wbAny.setCompareMode('off');
      expect(wbAny.beforeModel).toBeNull();
      expect(wbAny.beforeFit).toBeNull();

      // Live appearance edits rebuild paint/modules/stickers on the real model.
      wbAny.applyChange((draft: WeaponCustomization) => {
        draft.paint.primary = '#102030';
        draft.charmId = 'lucky-urethane';
        draft.decalId = 'decal-stripes';
        draft.modules.core = null;
        draft.stickers.push({ id: 'send-it', x: 0.5, y: 0.5, rotation: 12, scale: 1.1 });
      });
      wbAny.syncStickerPlanes();
      expect(wbAny.stickerLayer).toBeTruthy();
      expect(wbAny.stickerLayer.children.length).toBe(1);
      const beforeGroup = wbAny.anchors[0].descriptor.id;
      expect(beforeGroup).toBe('holo');
      wbAny.updateLive((draft: WeaponCustomization) => {
        draft.paint.wear = 0.6;
        draft.stickers[0].x = 0.3;
      });
      if (wbAny.livePanelUpdater) wbAny.livePanelUpdater();
      wbAny.finishLiveEdit(false);

      // Switching weapons disposes the old peer model and builds the new one.
      wbAny.selectWeapon('pocket-patriot');
      expect(wbAny.currentModel).toBeTruthy();
      expect(wbAny.anchors.length).toBe(7);
      const otherAnchor = wbAny.anchors[0].anchor.position;
      expect(Number.isFinite(otherAnchor.x + otherAnchor.y + otherAnchor.z)).toBe(true);

      // Renderer-less disposal of the scene graph must not throw.
      expect(() => wbAny.disposeScene()).not.toThrow();
      expect(wbAny.sceneInitialized).toBe(false);
      expect(wbAny.currentModel).toBeNull();
      expect(() => wb.dispose()).not.toThrow();
    } finally {
      dom.restore();
    }
  });
});
