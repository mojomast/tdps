import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type {
  DistrictId,
  MissionDefinition,
  MissionResult,
  OperationMastery,
  OperationProgressionView,
  UnlockRequirement,
} from '../src/contracts';
import { GARAGE_STATION_POSITIONS } from '../src/operation/constants';
import { CHAPTERS, MISSIONS, MISSION_BY_ID, getChapter, getMission } from '../src/operation/campaign';
import { OPERATION_MODES, WAVE_UPGRADE_DEFINITIONS } from '../src/operation/modes';
import {
  ABILITY_IDS,
  ABILITY_META,
  FALLBACK_MODE_DEFINITIONS,
  GARAGE_STATION_META,
  GARAGE_STATION_ORDER,
  GARAGE_TABS,
  MODE_CARD_META,
  OPERATION_MODE_IDS,
  RARITY_COLORS,
  RARITY_LABELS,
  RATING_COLORS,
  ROUTE_MODE_IDS,
  abilityIconSvg,
  abilityMeta,
  bossHealthPercent,
  buildMissionStates,
  buildModeCards,
  clamp,
  clamp01,
  crosshairSvg,
  eagleEmblemSvg,
  elementColor,
  elementLabel,
  escapeHtml,
  filterMissionsByChapter,
  fireModeLabel,
  formatAmmo,
  formatCompactTime,
  formatHeatPercent,
  formatMultiplier,
  formatNumber,
  formatPercent,
  formatRadio,
  formatScore,
  formatStyleEnergy,
  formatStyleEnergyMax,
  formatTime,
  garageStations,
  globalMissionOrder,
  groupMissionsByChapter,
  healthPercent,
  isBossDefeated,
  isMissionCompleted,
  isOperationModeId,
  isRouteModeId,
  isStyleDrainWarning,
  liveStyleRank,
  meetsUnlockRequirement,
  missionCardState,
  missionCast,
  missionLocationLabel,
  missionLockReason,
  missionNumberLabel,
  missionRating,
  modeCardMeta,
  modeIconSvg,
  modeLabel,
  modeMissionPlate,
  nextMissionId,
  normalizeUpgradeChoice,
  objectivePercent,
  objectiveProgressText,
  prettifyId,
  rarityColor,
  rarityLabel,
  ratingColor,
  ratingLabel,
  resolveModeDefinition,
  resultHeadline,
  resultRewardLines,
  sanitizeColor,
  scoreRank,
  starburstSvg,
  styleEnergyPercent,
  timerReadout,
  uiIconSvg,
  waveSummary,
  weaponAmmoDisplay,
  weaponFamilyLabel,
  weaponThumbnailSvg,
} from '../src/operation/ui/helpers';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function completedResult(missionId: string, rating: MissionResult['rating'] = 'A'): MissionResult {
  return {
    missionId,
    success: true,
    rating,
    score: 42000,
    timeSeconds: 95,
    enemiesDefeated: 9,
    tricksLanded: 14,
    optionalCompleted: 1,
    optionalTotal: 2,
    rewards: { xp: 500, currency: 250, unlocks: [] },
    newUnlocks: [],
    secretFound: false,
  };
}

function makeView(
  partial: Partial<OperationProgressionView> = {},
  masteryPartial: Partial<OperationMastery> = {},
): OperationProgressionView {
  const mastery: OperationMastery = {
    skateXp: 0,
    skateLevel: 1,
    equipmentXp: {},
    districtReputation: {} as Record<DistrictId | 'fortress', number>,
    garageLevel: 1,
    unlockedUpgrades: [],
    currency: 0,
    styleRank: 1,
    totalEliminations: 0,
    totalStyleEarned: 0,
    missionsCompleted: {},
    bossesDefeated: [],
    collectedSecrets: [],
    ownedWeapons: ['liberty-belle'],
    ownedComponents: [],
    selectedMode: 'campaign',
    sandboxSettings: {
      difficulty: 'normal',
      infiniteResources: false,
      gravityMul: 1,
      timeScale: 1,
      enemyDensity: 1,
      invincible: false,
    },
    ...masteryPartial,
  };
  return {
    mastery,
    skateTitle: 'Sidewalk Regular',
    nextSkateXp: 120,
    unlockedMissionIds: [],
    completedChapterIds: [],
    defeatedBossIds: [],
    totalWeapons: 36,
    ownedWeapons: 1,
    totalComponents: 60,
    ownedComponents: 0,
    garageUpgrades: [],
    ...partial,
  };
}

const ORDERED = globalMissionOrder(CHAPTERS, MISSIONS);

function syntheticMission(overrides: Partial<MissionDefinition>): MissionDefinition {
  const base = MISSIONS[0];
  return { ...base, ...overrides };
}

// ---------------------------------------------------------------------------
// 1. Mode cards
// ---------------------------------------------------------------------------

describe('mode cover helpers (6 modes)', () => {
  it('declares the six canonical modes in cover order', () => {
    expect(OPERATION_MODE_IDS).toEqual([
      'free',
      'campaign',
      'freedom-run',
      'last-board-standing',
      'trick-or-die',
      'sandbox',
    ]);
    expect(OPERATION_MODE_IDS).toHaveLength(6);
    expect(new Set(OPERATION_MODE_IDS).size).toBe(6);
    for (const id of OPERATION_MODE_IDS) {
      expect(isOperationModeId(id)).toBe(true);
      expect(MODE_CARD_META[id]).toBeDefined();
      expect(FALLBACK_MODE_DEFINITIONS[id]).toBeDefined();
    }
    expect(isOperationModeId('bogus')).toBe(false);
    expect(isOperationModeId(null)).toBe(false);
  });

  it('OPERATION_MODES defines all six modes with copy', () => {
    expect(OPERATION_MODES).toHaveLength(6);
    expect(OPERATION_MODES.map((m) => m.id).sort()).toEqual([...OPERATION_MODE_IDS].sort());
    for (const def of OPERATION_MODES) {
      expect(def.name.length).toBeGreaterThan(2);
      expect(def.tagline.length).toBeGreaterThan(4);
      expect(def.description.length).toBeGreaterThan(20);
      expect(def.bullets.length).toBeGreaterThan(0);
      expect(typeof def.combat).toBe('boolean');
    }
  });

  it('buildModeCards produces the six comic-cover cards with distinct poster names', () => {
    const cards = buildModeCards(OPERATION_MODES);
    expect(cards).toHaveLength(6);
    expect(cards.map((c) => c.displayName)).toEqual([
      'FREE SKATE',
      'OPERATION KICKFLIP',
      'FREEDOM RUN',
      'LAST BOARD STANDING',
      'TRICK OR DIE',
      'SANDBOX',
    ]);
    expect(cards.map((c) => c.meta.number)).toEqual(['01', '02', '03', '04', '05', '06']);
    expect(new Set(cards.map((c) => c.meta.accent)).size).toBe(6);
    expect(new Set(cards.map((c) => c.meta.actionLabel)).size).toBe(6);
    // Uses OPERATION_MODES copy, not just fallback copy.
    const campaign = cards.find((c) => c.id === 'campaign')!;
    const real = OPERATION_MODES.find((m) => m.id === 'campaign')!;
    expect(campaign.description).toBe(real.description);
    expect(campaign.bullets).toEqual(real.bullets);
    // Cover actions call onSelectMode(mode): campaign + free have no route, others do.
    expect(campaign.meta.route).toBeNull();
    expect(cards.find((c) => c.id === 'free')!.meta.route).toBeNull();
    for (const card of cards) {
      if (card.id === 'free' || card.id === 'campaign') continue;
      expect(card.meta.route).toBe(card.id);
      expect(isRouteModeId(card.meta.route)).toBe(true);
    }
    expect(ROUTE_MODE_IDS).toEqual(['freedom-run', 'last-board-standing', 'trick-or-die', 'sandbox']);
  });

  it('resolves definitions with graceful fallback', () => {
    expect(resolveModeDefinition('sandbox', OPERATION_MODES).name).toBe('Sandbox');
    expect(resolveModeDefinition('sandbox', null).id).toBe('sandbox');
    expect(resolveModeDefinition('free', [])).toEqual(FALLBACK_MODE_DEFINITIONS.free);
    // Tolerates a record-shaped source as well.
    const record = Object.fromEntries(OPERATION_MODES.map((m) => [m.id, m]));
    expect(resolveModeDefinition('freedom-run', record).name).toBe('Freedom Run');
    // Campaign is posted as OPERATION KICKFLIP on the cover and HUD plate.
    expect(modeLabel('campaign', OPERATION_MODES)).toBe('OPERATION KICKFLIP');
    expect(modeLabel('free', OPERATION_MODES)).toBe('FREE SKATE');
    expect(modeCardMeta('campaign').stamp.length).toBeGreaterThan(0);
    expect(modeCardMeta('campaign').displayName).toBe('OPERATION KICKFLIP');
  });

  it('mode icons render inline SVG for every mode', () => {
    for (const id of OPERATION_MODE_IDS) {
      const svg = modeIconSvg(id);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('</svg>');
    }
    expect(modeIconSvg('campaign')).toContain('polygon');
  });
});

// ---------------------------------------------------------------------------
// 2. Campaign: 5 chapters / 15 missions, grouping and lock rules
// ---------------------------------------------------------------------------

describe('campaign data (5 chapters · 15 missions)', () => {
  it('CHAPTERS defines the five satirical chapters in order', () => {
    expect(CHAPTERS).toHaveLength(5);
    expect([...CHAPTERS].sort((a, b) => a.number - b.number).map((c) => c.title)).toEqual([
      'Make Skating Legal Again',
      'Industrial Disagreement',
      'Democracy on Wheels',
      'Liberty or Deck',
      'The Final Amendment',
    ]);
    for (const chapter of CHAPTERS) {
      expect(chapter.locationName.length).toBeGreaterThan(2);
      expect(chapter.tagline.length).toBeGreaterThan(4);
      expect(chapter.description.length).toBeGreaterThan(10);
      expect(chapter.color).toMatch(/^#[0-9a-fA-F]{3,8}$/);
      expect(chapter.bossId.length).toBeGreaterThan(2);
      expect(chapter.missionIds).toHaveLength(3);
      expect(getChapter(chapter.id)?.id).toBe(chapter.id);
    }
    expect(getChapter('nope')).toBeNull();
  });

  it('MISSIONS defines 15 unique missions, 3 per chapter, all resolvable', () => {
    expect(MISSIONS).toHaveLength(15);
    expect(ORDERED).toHaveLength(15);
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(15);
    const groups = groupMissionsByChapter(CHAPTERS, MISSIONS);
    expect(groups).toHaveLength(5);
    for (const group of groups) {
      expect(group.missions).toHaveLength(3);
      expect(group.missions.map((m) => m.order)).toEqual([1, 2, 3]);
      for (const mission of group.missions) {
        expect(mission.chapterId).toBe(group.chapter.id);
        expect(mission.title.length).toBeGreaterThan(2);
        expect(mission.codename.length).toBeGreaterThan(2);
        expect(mission.briefing.length).toBeGreaterThan(20);
        expect(getMission(mission.id)?.id).toBe(mission.id);
        expect(MISSION_BY_ID[mission.id]).toBeDefined();
        expect(mission.objectives.length).toBeGreaterThan(0);
      }
    }
    expect(getMission('does-not-exist')).toBeNull();
  });

  it('filterMissionsByChapter returns sorted missions for a chapter only', () => {
    const shuffled = [...MISSIONS].reverse();
    const ch2 = filterMissionsByChapter(shuffled, 'ch2');
    expect(ch2.map((m) => m.id)).toEqual(['ch2-m1', 'ch2-m2', 'ch2-m3']);
    expect(ch2.every((m) => m.chapterId === 'ch2')).toBe(true);
    expect(filterMissionsByChapter(MISSIONS, 'nope')).toEqual([]);
  });

  it('nextMissionId walks the global order and stops at the end', () => {
    expect(nextMissionId(ORDERED, 'ch1-m1')).toBe('ch1-m2');
    expect(nextMissionId(ORDERED, 'ch1-m3')).toBe('ch2-m1');
    expect(nextMissionId(ORDERED, ORDERED[ORDERED.length - 1].id)).toBeNull();
    expect(nextMissionId(ORDERED, 'missing')).toBeNull();
  });

  it('mission labels, counts and cast helpers', () => {
    const m = getMission('ch1-m1')!;
    expect(missionNumberLabel(m)).toBe('01');
    expect(missionNumberLabel(null)).toBe('01');
    expect(missionLocationLabel(m)).toBe(m.locationName.toUpperCase());
    expect(missionLocationLabel(null)).toBe('MARISOL BAY');
    const cast = missionCast(m);
    expect(cast.length).toBeGreaterThan(0);
    expect(cast.length).toBeLessThanOrEqual(4);
    expect(new Set(cast.map((c) => c.speaker)).size).toBe(cast.length);
    expect(missionCast(null)).toEqual([]);
  });
});

describe('mission unlock / lock rules', () => {
  it('without progression: chapter 1 is an unlocked sequential chain, later chapters locked', () => {
    const states = buildMissionStates(ORDERED, null);
    expect(states).toHaveLength(15);
    const byId = Object.fromEntries(states.map((s) => [s.mission.id, s]));
    for (const id of ['ch1-m1', 'ch1-m2', 'ch1-m3']) {
      expect(byId[id].unlocked).toBe(true);
      expect(byId[id].locked).toBe(false);
      expect(byId[id].lockReason).toBeNull();
      expect(byId[id].actionLabel).toBe('START');
    }
    expect(byId['ch1-m3'].boss).toBe(true);
    const lockedChapter2 = states.filter((s) => s.mission.chapterId === 'ch2');
    expect(lockedChapter2.every((s) => s.locked)).toBe(true);
    for (const state of lockedChapter2) {
      expect(state.unlocked).toBe(false);
      expect(state.lockReason).toBeTruthy();
      expect(state.lockReason).toMatch(/COMPLETE CHAPTER 1|DEFEAT|COMPLETE/i);
    }
    const lockedLater = states.filter((s) => ['ch3', 'ch4', 'ch5'].includes(s.mission.chapterId));
    expect(lockedLater).toHaveLength(9);
    expect(lockedLater.every((s) => s.locked && s.lockReason)).toBe(true);
    // The final mission of every chapter is a boss mission.
    for (const chapter of CHAPTERS) {
      const last = ORDERED.find((m) => m.id === chapter.missionIds[chapter.missionIds.length - 1]);
      expect(last?.bossId).toBe(chapter.bossId);
      expect(byId[last!.id].boss).toBe(true);
    }
  });

  it('without progression: requirement "default" is always unlocked and explicit chapter requirements describe the lock', () => {
    const all: MissionDefinition[] = [
      syntheticMission({ id: 'a1', chapterId: 'alpha', order: 1, codename: 'ALPHA ONE', unlockRequirement: undefined }),
      syntheticMission({
        id: 'b1',
        chapterId: 'beta',
        order: 1,
        codename: 'BETA ONE',
        unlockRequirement: { type: 'default', description: 'Freebie' },
      }),
      syntheticMission({
        id: 'b2',
        chapterId: 'beta',
        order: 2,
        codename: 'BETA TWO',
        unlockRequirement: { type: 'level', level: 4, description: 'Reach Skate Level 4' },
      }),
      syntheticMission({
        id: 'c1',
        chapterId: 'gamma',
        order: 1,
        codename: 'GAMMA ONE',
        unlockRequirement: undefined,
      }),
    ];
    expect(missionLockReason(all[0], null, all)).toBeNull();
    expect(missionLockReason(all[1], null, all)).toBeNull();
    expect(missionLockReason(all[2], null, all)).toBe('Reach Skate Level 4');
    expect(missionLockReason(all[3], null, all)).toMatch(/COMPLETE CHAPTER 2/);
    // Without a list, a lone mission is treated as the first mission.
    expect(missionLockReason(all[3], null)).toBeNull();
  });

  it('meetsUnlockRequirement evaluates every requirement type', () => {
    const openReq: UnlockRequirement = { type: 'default', description: 'Open' };
    expect(meetsUnlockRequirement(openReq, null)).toBe(true);
    expect(meetsUnlockRequirement(undefined, null)).toBe(true);
    expect(meetsUnlockRequirement({ type: 'level', level: 3, description: 'Lv 3' }, null)).toBe(false);

    const view = makeView(
      { ownedWeapons: 4, ownedComponents: 6 },
      {
        skateLevel: 3,
        currency: 500,
        styleRank: 2,
        missionsCompleted: { 'ch1-m1': completedResult('ch1-m1') },
        bossesDefeated: ['fun-police-commissioner'],
      },
    );
    expect(meetsUnlockRequirement({ type: 'level', level: 3, description: '' }, view)).toBe(true);
    expect(meetsUnlockRequirement({ type: 'level', level: 4, description: '' }, view)).toBe(false);
    expect(meetsUnlockRequirement({ type: 'currency', cost: 500, description: '' }, view)).toBe(true);
    expect(meetsUnlockRequirement({ type: 'currency', cost: 501, description: '' }, view)).toBe(false);
    expect(meetsUnlockRequirement({ type: 'mission', missionId: 'ch1-m1', description: '' }, view)).toBe(true);
    expect(meetsUnlockRequirement({ type: 'mission', missionId: 'ch1-m2', description: '' }, view)).toBe(false);
    expect(meetsUnlockRequirement({ type: 'boss', bossId: 'fun-police-commissioner', description: '' }, view)).toBe(true);
    expect(meetsUnlockRequirement({ type: 'boss', bossId: 'forklift-king', description: '' }, view)).toBe(false);
    expect(meetsUnlockRequirement({ type: 'style-rank', level: 2, description: '' }, view)).toBe(true);
    expect(meetsUnlockRequirement({ type: 'collection', cost: 10, description: '' }, view)).toBe(true);
    expect(meetsUnlockRequirement({ type: 'collection', cost: 11, description: '' }, view)).toBe(false);
    expect(meetsUnlockRequirement({ type: 'challenge', description: '' }, view)).toBe(true);
  });

  it('with an empty progression view: first mission unlocked, rest gated sequentially', () => {
    const view = makeView();
    const states = buildMissionStates(ORDERED, view);
    const byId = Object.fromEntries(states.map((s) => [s.mission.id, s]));
    expect(byId['ch1-m1'].unlocked).toBe(true);
    expect(byId['ch1-m2'].locked).toBe(true);
    expect(byId['ch1-m2'].lockReason).toMatch(/COMPLETE .*WELCOME WAGON.* FIRST|Complete "Occupy the Pavement"/i);
    expect(byId['ch1-m3'].locked).toBe(true);
    expect(byId['ch2-m1'].locked).toBe(true);
    // Completed missions are replayable and carry their rating stamp.
    const doneView = makeView(
      { unlockedMissionIds: ['ch1-m1', 'ch1-m2'] },
      { missionsCompleted: { 'ch1-m1': completedResult('ch1-m1', 'S') } },
    );
    const doneStates = buildMissionStates(ORDERED, doneView);
    const doneById = Object.fromEntries(doneStates.map((s) => [s.mission.id, s]));
    expect(doneById['ch1-m1'].completed).toBe(true);
    expect(doneById['ch1-m1'].rating).toBe('S');
    expect(doneById['ch1-m1'].actionLabel).toBe('REPLAY');
    expect(doneById['ch1-m1'].unlocked).toBe(true);
    expect(doneById['ch1-m2'].unlocked).toBe(true);
    expect(doneById['ch1-m2'].actionLabel).toBe('START');
    expect(doneById['ch1-m3'].locked).toBe(true);
  });

  it('unlockedMissionIds is authoritative and explicit requirements still gate', () => {
    const view = makeView({ unlockedMissionIds: ['ch1-m1', 'ch1-m2', 'ch1-m3'] });
    expect(missionLockReason(ORDERED.find((m) => m.id === 'ch1-m3')!, view, ORDERED)).toBeNull();

    const levelReq: UnlockRequirement = { type: 'level', level: 9, description: 'Needs Skate Level 9' };
    const list: MissionDefinition[] = [
      syntheticMission({ id: 'x1', chapterId: 'x', order: 1, codename: 'X ONE', unlockRequirement: { type: 'default', description: '' } }),
      syntheticMission({ id: 'x2', chapterId: 'x', order: 2, codename: 'X TWO', unlockRequirement: levelReq }),
    ];
    // Listed as unlocked by progression → unlocked regardless.
    expect(missionLockReason(list[1], makeView({ unlockedMissionIds: ['x1', 'x2'] }), list)).toBeNull();
    // Not listed + explicit unmet requirement → requirement description wins.
    expect(missionLockReason(list[1], makeView({ unlockedMissionIds: ['x1'] }), list)).toBe('Needs Skate Level 9');
    // Requirement satisfied, previous mission done → sequential unlock.
    const strong = makeView(
      { unlockedMissionIds: [] },
      { skateLevel: 9, missionsCompleted: { x1: completedResult('x1') } },
    );
    expect(missionLockReason(list[1], strong, list)).toBeNull();
    // Requirement satisfied but previous not done → previous-mission reason.
    const strongNotDone = makeView({ unlockedMissionIds: [] }, { skateLevel: 9 });
    expect(missionLockReason(list[1], strongNotDone, list)).toMatch(/COMPLETE X ONE FIRST/);
  });

  it('set-style unlocked list without sequential completion still locks when the list says so', () => {
    const view = makeView({
      unlockedMissionIds: ['ch1-m1', 'ch1-m2'],
      mastery: {
        ...makeView().mastery,
        missionsCompleted: { 'ch1-m1': completedResult('ch1-m1') },
      },
    });
    // ch1-m2 is listed → unlocked; ch1-m3 is not listed and its requirement (ch1-m2) is unmet.
    const m3 = ORDERED.find((m) => m.id === 'ch1-m3')!;
    const reason = missionLockReason(m3, view, ORDERED);
    expect(reason).toBeTruthy();
    expect(reason).toBe(m3.unlockRequirement?.description ?? reason);
  });

  it('completion, boss and secret helpers read both mastery and view mirrors', () => {
    const view = makeView(
      { defeatedBossIds: ['forklift-king'], unlockedMissionIds: [] },
      {
        missionsCompleted: { 'ch1-m1': completedResult('ch1-m1', 'B') },
        bossesDefeated: ['fun-police-commissioner'],
        collectedSecrets: [MISSIONS[0].secret?.id ?? 'none'],
      },
    );
    expect(isMissionCompleted(view, 'ch1-m1')).toBe(true);
    expect(isMissionCompleted(view, 'ch1-m2')).toBe(false);
    expect(isMissionCompleted(null, 'ch1-m1')).toBe(false);
    expect(missionRating(view, 'ch1-m1')).toBe('B');
    expect(missionRating(view, 'ch1-m2')).toBeNull();
    expect(isBossDefeated(view, 'fun-police-commissioner')).toBe(true);
    expect(isBossDefeated(view, 'forklift-king')).toBe(true);
    expect(isBossDefeated(view, 'senator-no-fun')).toBe(false);
    expect(isBossDefeated(null, 'forklift-king')).toBe(false);

    const first = ORDERED[0];
    const unlockedView = makeView({ unlockedMissionIds: ['ch1-m1'] }, { collectedSecrets: [first.secret!.id] });
    const state = missionCardState(first, unlockedView, ORDERED);
    expect(state.secretFound).toBe(true);
    expect(state.unlocked).toBe(true);
    expect(state.lockReason).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 3. Formatting helpers
// ---------------------------------------------------------------------------

describe('formatting helpers', () => {
  it('formatTime returns mm:ss for all edge cases', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(5)).toBe('00:05');
    expect(formatTime(65)).toBe('01:05');
    expect(formatTime(75.9)).toBe('01:15');
    expect(formatTime(3599)).toBe('59:59');
    expect(formatTime(3600)).toBe('60:00');
    expect(formatTime(6005)).toBe('100:05');
    expect(formatTime(-12)).toBe('00:00');
    expect(formatTime(Number.NaN)).toBe('00:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('00:00');
  });

  it('formatCompactTime rounds up sub-second values', () => {
    expect(formatCompactTime(0)).toBe('0:00');
    expect(formatCompactTime(0.2)).toBe('0:01');
    expect(formatCompactTime(65)).toBe('1:05');
    expect(formatCompactTime(-3)).toBe('0:00');
    expect(formatCompactTime(Number.NaN)).toBe('0:00');
  });

  it('escapeHtml neutralises every dangerous character', () => {
    expect(escapeHtml(`<img src="x" onerror='alert(1)'> & more`)).toBe(
      '&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt; &amp; more',
    );
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(42)).toBe('42');
  });

  it('sanitizeColor only lets hex colours through', () => {
    expect(sanitizeColor('#ffd166', '#000')).toBe('#ffd166');
    expect(sanitizeColor('#abc', '#000')).toBe('#abc');
    expect(sanitizeColor('"><script>', '#f2b33d')).toBe('#f2b33d');
    expect(sanitizeColor('url(javascript:alert(1))', '#f2b33d')).toBe('#f2b33d');
    expect(sanitizeColor(null, '#123456')).toBe('#123456');
  });

  it('prettifyId and number formatting are deterministic', () => {
    expect(prettifyId('ch1-m1')).toBe('Ch1 M1');
    expect(prettifyId('forklift_king')).toBe('Forklift King');
    expect(prettifyId('bossForkliftKing')).toBe('Boss Forklift King');
    expect(prettifyId('')).toBe('');
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(-9876)).toBe('-9,876');
    expect(formatNumber(Number.NaN)).toBe('0');
    expect(formatScore(5400.9)).toBe('5,400');
    expect(formatScore(-50)).toBe('0');
  });

  it('clamp helpers guard non-finite input', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(Number.NaN, 2, 3)).toBe(2);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(9)).toBe(1);
    expect(clamp01(-2)).toBe(0);
  });

  it('formatPercent / healthPercent / bossHealthPercent clamp to 0..100', () => {
    expect(formatPercent(50, 200)).toBe(25);
    expect(formatPercent(300, 200)).toBe(100);
    expect(formatPercent(-5, 200)).toBe(0);
    expect(formatPercent(10, 0)).toBe(0);
    expect(formatPercent(Number.NaN, 10)).toBe(0);
    expect(healthPercent(75, 100)).toBe(75);
    expect(healthPercent(120, 100)).toBe(100);
    expect(bossHealthPercent({ health: 450, maxHealth: 1000 })).toBe(45);
    expect(bossHealthPercent({ health: 0, maxHealth: 1000 })).toBe(0);
    expect(bossHealthPercent(null)).toBe(0);
  });

  it('rating colours and labels cover S/A/B/C and fall back safely', () => {
    expect(ratingColor('S')).toBe(RATING_COLORS.S);
    expect(ratingColor('A')).toBe(RATING_COLORS.A);
    expect(ratingColor('B')).toBe(RATING_COLORS.B);
    expect(ratingColor('C')).toBe(RATING_COLORS.C);
    expect(ratingColor('s')).toBe(RATING_COLORS.S);
    expect(ratingColor('Z')).toBe(RATING_COLORS.C);
    expect(ratingColor(null)).toBe(RATING_COLORS.C);
    expect(new Set([RATING_COLORS.S, RATING_COLORS.A, RATING_COLORS.B, RATING_COLORS.C]).size).toBe(4);
    expect(ratingLabel('S')).toBe('SICKNASTY');
    expect(ratingLabel('A')).toBe('AWESOME');
    expect(ratingLabel('missing')).toBe('UNRATED');
  });

  it('style rank helpers map multipliers and scores', () => {
    expect(liveStyleRank({ multiplier: 1 })).toBe('D');
    expect(liveStyleRank({ multiplier: 1.3 })).toBe('C');
    expect(liveStyleRank({ multiplier: 2.2 })).toBe('B');
    expect(liveStyleRank({ multiplier: 3.2 })).toBe('A');
    expect(liveStyleRank({ multiplier: 4.8 })).toBe('S');
    expect(liveStyleRank(null)).toBe('D');
    expect(liveStyleRank({ multiplier: Number.NaN })).toBe('D');
    expect(scoreRank(0)).toBe('D');
    expect(scoreRank(15000)).toBe('C');
    expect(scoreRank(50000)).toBe('B');
    expect(scoreRank(120000)).toBe('A');
    expect(scoreRank(260000)).toBe('S');
  });

  it('rarity, element, weapon family and fire mode labels', () => {
    expect(rarityLabel('unconstitutionally-powerful')).toBe('UNCONSTITUTIONALLY POWERFUL');
    expect(rarityLabel('rare')).toBe(RARITY_LABELS.rare);
    expect(rarityLabel('bogus')).toBe('BOGUS');
    expect(rarityColor('legendary')).toBe(RARITY_COLORS.legendary);
    expect(rarityColor('bogus')).toBe(RARITY_COLORS.common);
    expect(elementLabel('freedom')).toBe('FREEDOM');
    expect(elementLabel('none')).toBe('KINETIC');
    expect(elementLabel('bogus')).toBe('BOGUS');
    expect(elementColor('fire')).toBe('#e5613f');
    expect(elementColor('bogus')).toBe('#8a7a68');
    expect(weaponFamilyLabel('sidearms')).toBe('SIDEARM');
    expect(weaponFamilyLabel('heavy')).toBe('HEAVY');
    expect(weaponFamilyLabel('mystery')).toBe('MYSTERY');
    expect(fireModeLabel('auto')).toBe('FULL AUTO');
    expect(fireModeLabel('charge')).toBe('CHARGE');
    expect(fireModeLabel('beam')).toBe('BEAM');
  });
});

// ---------------------------------------------------------------------------
// 4. Objectives & HUD text helpers
// ---------------------------------------------------------------------------

describe('objective and HUD text helpers', () => {
  it('objectivePercent clamps progress and handles zero targets', () => {
    expect(objectivePercent(0, 10)).toBe(0);
    expect(objectivePercent(5, 10)).toBe(50);
    expect(objectivePercent(10, 10)).toBe(100);
    expect(objectivePercent(25, 10)).toBe(100);
    expect(objectivePercent(-4, 10)).toBe(0);
    expect(objectivePercent(1, 0)).toBe(100);
    expect(objectivePercent(0, 0)).toBe(0);
    expect(objectivePercent(Number.NaN, 10)).toBe(0);
    expect(objectivePercent(3, Number.NaN)).toBe(100);
    expect(objectivePercent(1, 3)).toBe(33);
  });

  it('objectiveProgressText caps at target and groups thousands', () => {
    expect(objectiveProgressText({ progress: 3, target: 10 })).toBe('3 / 10');
    expect(objectiveProgressText({ progress: 12, target: 10 })).toBe('10 / 10');
    expect(objectiveProgressText({ progress: 12000, target: 25000 })).toBe('12,000 / 25,000');
    expect(objectiveProgressText({ progress: -2, target: 5 })).toBe('0 / 5');
    expect(objectiveProgressText({ progress: 4, target: 1 })).toBe('1 / 1');
  });

  it('formatAmmo and weaponAmmoDisplay handle finite and infinite weapons', () => {
    expect(formatAmmo(12, 12)).toEqual({ text: '12', infinite: false });
    expect(formatAmmo(0, 12)).toEqual({ text: '0', infinite: false });
    expect(formatAmmo(7.9, 12)).toEqual({ text: '7', infinite: false });
    expect(formatAmmo(Number.POSITIVE_INFINITY, 0)).toEqual({ text: 'INF', infinite: true });
    expect(formatAmmo(5, 0)).toEqual({ text: 'INF', infinite: true });
    expect(formatAmmo(-4, 10)).toEqual({ text: '0', infinite: false });
    expect(formatAmmo(Number.NaN, 10)).toEqual({ text: 'INF', infinite: true });

    const empty = weaponAmmoDisplay(null);
    expect(empty.infinite).toBe(true);
    expect(empty.ammoText).toBe('INF');
    expect(empty.percent).toBe(100);
    expect(empty.low).toBe(false);

    const normal = weaponAmmoDisplay({ ammo: 8, magazineSize: 12 });
    expect(normal).toMatchObject({ ammoText: '8', magText: '12', infinite: false, low: false });
    expect(normal.percent).toBe(67);

    const low = weaponAmmoDisplay({ ammo: 2, magazineSize: 12 });
    expect(low.low).toBe(true);
    expect(low.ammoText).toBe('2');

    const styleWeapon = weaponAmmoDisplay({ ammo: Number.POSITIVE_INFINITY, magazineSize: 0 });
    expect(styleWeapon).toMatchObject({ ammoText: 'INF', magText: '∞', infinite: true, low: false });
  });

  it('style energy formatting helpers', () => {
    const full = { energy: 87.6, maxEnergy: 120 };
    expect(formatStyleEnergy(full)).toBe('88');
    expect(formatStyleEnergyMax(full)).toBe('120');
    expect(styleEnergyPercent(full)).toBe(73);
    expect(formatStyleEnergy(null)).toBe('0');
    expect(formatStyleEnergyMax(null)).toBe('100');
    expect(styleEnergyPercent(null)).toBe(0);
    expect(formatStyleEnergy({ energy: -5, maxEnergy: 100 })).toBe('0');
    expect(formatMultiplier(2.345)).toBe('×2.3');
    expect(formatMultiplier(1)).toBe('×1.0');
    expect(formatMultiplier(Number.NaN)).toBe('×1.0');
    expect(formatMultiplier(-3)).toBe('×0.0');
    expect(formatHeatPercent(0.456)).toBe(46);
    expect(formatHeatPercent(2)).toBe(100);
    expect(formatHeatPercent(-1)).toBe(0);
    expect(formatHeatPercent(Number.NaN)).toBe(0);
  });

  it('isStyleDrainWarning only fires in Trick or Die while stationary', () => {
    expect(isStyleDrainWarning('trick-or-die', { moving: false })).toBe(true);
    expect(isStyleDrainWarning('trick-or-die', { moving: true })).toBe(false);
    expect(isStyleDrainWarning('campaign', { moving: false })).toBe(false);
    expect(isStyleDrainWarning('trick-or-die', null)).toBe(false);
  });

  it('timerReadout handles elapsed, limited, urgent and overtime states', () => {
    const plain = timerReadout(65);
    expect(plain).toMatchObject({ text: '01:05', remainingText: null, remaining: null, urgent: false, overtime: false });
    expect(timerReadout(65, null).remainingText).toBeNull();
    expect(timerReadout(65, 0).remainingText).toBeNull();

    const normal = timerReadout(40, 120);
    expect(normal.text).toBe('00:40 / 02:00');
    expect(normal.remainingText).toBe('01:20');
    expect(normal.remaining).toBe(80);
    expect(normal.urgent).toBe(false);
    expect(normal.overtime).toBe(false);

    const urgent = timerReadout(100, 120);
    expect(urgent.remainingText).toBe('00:20');
    expect(urgent.urgent).toBe(true);
    expect(urgent.overtime).toBe(false);

    const over = timerReadout(130, 120);
    expect(over.overtime).toBe(true);
    expect(over.urgent).toBe(false);
    expect(over.remaining).toBe(0);
    expect(over.remainingText).toBe('+00:10');
  });

  it('waveSummary describes waves, pluralises enemies and detects clear arenas', () => {
    expect(waveSummary(null)).toBeNull();
    expect(waveSummary({ waveLabel: null, waveIndex: 0, waveCount: 0, enemiesRemaining: 0 })).toBeNull();
    const first = waveSummary({ waveLabel: 'Dock Riot', waveIndex: 0, waveCount: 4, enemiesRemaining: 1 });
    expect(first?.title).toBe('WAVE 1/4 · DOCK RIOT');
    expect(first?.detail).toBe('1 ENEMY REMAINING');
    const clear = waveSummary({ waveLabel: null, waveIndex: 1, waveCount: 4, enemiesRemaining: 0 });
    expect(clear?.title).toBe('WAVE 2/4');
    expect(clear?.detail).toBe('AREA CLEAR');
    const many = waveSummary({ waveLabel: 'Rooftop Rumble', waveIndex: 9, waveCount: 3, enemiesRemaining: 7 });
    expect(many?.title).toBe('WAVE 3/3 · ROOFTOP RUMBLE');
    expect(many?.detail).toBe('7 ENEMIES REMAINING');
  });

  it('formatRadio trims, uppercases speakers and computes remaining time', () => {
    expect(formatRadio(null)).toBeNull();
    expect(formatRadio({ speaker: 'ROOK', text: '   ', remaining: 2 })).toBeNull();
    const radio = formatRadio({ speaker: '  rook  ', text: '  Watch the ledge!  ', remaining: 3.2 });
    expect(radio).toEqual({ speaker: 'ROOK', text: 'Watch the ledge!', remaining: '0:04', progress: 40 });
    const long = formatRadio({ speaker: 'LIBERTY', text: 'Long speech', remaining: 20 });
    expect(long?.remaining).toBe('0:20');
    expect(long?.progress).toBe(100);
    expect(formatRadio({ speaker: '', text: 'Hello', remaining: 0 })?.speaker).toBe('RADIO');
  });

  it('modeMissionPlate uses the poster name for campaign and falls back to taglines', () => {
    const campaign = modeMissionPlate('campaign', 'Occupy the Pavement', OPERATION_MODES);
    expect(campaign.mode).toBe('OPERATION KICKFLIP');
    expect(campaign.title).toBe('OCCUPY THE PAVEMENT');
    const idle = modeMissionPlate('freedom-run', '', OPERATION_MODES);
    expect(idle.mode).toBe('FREEDOM RUN');
    expect(idle.title).toBe(resolveModeDefinition('freedom-run', OPERATION_MODES).tagline.toUpperCase());
    expect(modeMissionPlate('sandbox', null, null).mode).toBe('SANDBOX');
  });

  it('ability slots cover the five keys with positive costs', () => {
    expect(ABILITY_IDS).toHaveLength(5);
    expect(ABILITY_IDS.map((id) => ABILITY_META[id].keyHint)).toEqual(['1', '2', '3', '4', '5']);
    for (const id of ABILITY_IDS) {
      const meta = abilityMeta(id);
      expect(meta.cost).toBeGreaterThan(0);
      expect(meta.color).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(meta.name.length).toBeGreaterThan(3);
      const svg = abilityIconSvg(id);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('</svg>');
    }
    expect(abilityMeta('bullet-time').cost).toBe(30);
    expect(abilityMeta('american-dream').cost).toBe(70);
  });

  it('SVG generators produce self-contained, injection-safe markup', () => {
    const starburst = starburstSvg({ spikes: 12 });
    expect(starburst).toContain('<polygon');
    expect(starburstSvg({ className: 'x"><script>' })).not.toContain('<script>');
    expect(eagleEmblemSvg()).toContain('viewBox="0 0 140 100"');
    expect(uiIconSvg('close')).toContain('<svg');
    expect(uiIconSvg('unknown-icon')).toBe(uiIconSvg('star'));

    const thumb = weaponThumbnailSvg({
      family: 'heavy',
      rarity: 'legendary',
      appearance: {
        primary: '#ff0000',
        secondary: '#00ff00',
        accent: 'not-a-color"><script>alert(1)</script>',
        emissive: '#0000ff',
      },
    });
    expect(thumb.startsWith('<svg')).toBe(true);
    expect(thumb).toContain('#ff0000');
    expect(thumb).not.toContain('<script>');
    expect(thumb).not.toContain('not-a-color');
    // Every weapon family renders without throwing.
    for (const family of ['sidearms', 'rapid', 'scatter', 'pulse', 'precision', 'heavy', 'elemental', 'experimental', 'legendary'] as const) {
      expect(weaponThumbnailSvg({ family }).startsWith('<svg')).toBe(true);
      expect(crosshairSvg({ family }).startsWith('<svg')).toBe(true);
    }
    expect(weaponThumbnailSvg(null).startsWith('<svg')).toBe(true);
    expect(crosshairSvg(null).startsWith('<svg')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5. Results & rewards
// ---------------------------------------------------------------------------

describe('result and reward helpers', () => {
  const baseResult: MissionResult = {
    missionId: 'ch1-m1',
    success: true,
    rating: 'A',
    score: 64000,
    timeSeconds: 125,
    enemiesDefeated: 11,
    tricksLanded: 22,
    optionalCompleted: 1,
    optionalTotal: 2,
    rewards: { xp: 1200, currency: 600, unlocks: ['weapon:liberty-belle'], ratingBonus: { s: 500, a: 300, b: 100 } },
    newUnlocks: ['weapon:liberty-belle', 'mod:chrome-dome'],
    secretFound: false,
  };

  it('resultHeadline handles success ratings and failure', () => {
    expect(resultHeadline({ success: true, rating: 'S' }).title).toBe('MISSION COMPLETE');
    expect(resultHeadline({ success: true, rating: 'S' }).tone).toBe('success');
    expect(resultHeadline({ success: true, rating: 'A' }).stamp).toBe('RADICAL!');
    const failed = resultHeadline({ success: false, rating: 'C' });
    expect(failed.title).toBe('MISSION FAILED');
    expect(failed.tone).toBe('failed');
    expect(failed.stamp.length).toBeGreaterThan(0);
  });

  it('resultRewardLines lists XP, currency, rating bonus, unlocks and secrets', () => {
    const lines = resultRewardLines(baseResult);
    const byLabel = Object.fromEntries(lines.map((l) => [l.label, l]));
    expect(byLabel['SKATE XP']).toMatchObject({ value: '+1,200 XP', tone: 'xp' });
    // rewards.currency already includes the A-tier bonus (+300): the currency
    // line shows the base 300 and the bonus is itemised once alongside it.
    expect(byLabel['LIBERTY BUCKS']).toMatchObject({ value: '+$300', tone: 'currency' });
    expect(byLabel['A RATING BONUS']).toMatchObject({ value: '+$300', tone: 'bonus' });
    // Unlocks from rewards + newUnlocks are deduped.
    const unlockLines = lines.filter((l) => l.tone === 'unlock');
    expect(unlockLines).toHaveLength(2);
    expect(unlockLines.map((l) => l.value).sort()).toEqual(['MOD CHROME DOME', 'WEAPON LIBERTY BELLE']);
    expect(lines.some((l) => l.tone === 'secret')).toBe(false);

    const withSecret = resultRewardLines({ ...baseResult, rating: 'S', secretFound: true });
    expect(withSecret.find((l) => l.tone === 'secret')).toMatchObject({ label: 'CONTRABAND SECRET', value: 'RECOVERED' });
    expect(withSecret.find((l) => l.label === 'S RATING BONUS')?.value).toBe('+$500');
    expect(withSecret.find((l) => l.label === 'LIBERTY BUCKS')?.value).toBe('+$100');
  });

  it('failed or bonus-less results omit rating bonuses safely', () => {
    const failed = resultRewardLines({ ...baseResult, success: false, rewards: { xp: 100, currency: 25, unlocks: [] }, newUnlocks: [] });
    expect(failed.find((l) => l.label === 'LIBERTY BUCKS')?.value).toBe('+$25');
    expect(failed.some((l) => l.tone === 'bonus')).toBe(false);
    const plain = resultRewardLines({
      ...baseResult,
      rewards: { xp: 10, currency: 5, unlocks: [] },
      newUnlocks: [],
    });
    expect(plain.map((l) => l.label)).toEqual(['SKATE XP', 'LIBERTY BUCKS']);
  });
});

// ---------------------------------------------------------------------------
// 6. Garage stations and wave upgrades
// ---------------------------------------------------------------------------

describe('garage hub helpers (10 stations)', () => {
  it('orders all ten stations from constants and assigns labels/actions', () => {
    const expectedIds = Object.keys(GARAGE_STATION_POSITIONS);
    expect(expectedIds).toHaveLength(10);
    expect(GARAGE_STATION_ORDER).toEqual(expectedIds);
    expect(garageStations()).toHaveLength(10);
    for (const station of garageStations()) {
      expect(station.label.length).toBeGreaterThan(2);
      expect(station.description.length).toBeGreaterThan(8);
      expect(station.actionLabel.length).toBeGreaterThan(2);
      expect(typeof station.icon).toBe('string');
      expect(GARAGE_STATION_META[station.id]).toBeDefined();
    }
    const stations = Object.fromEntries(garageStations().map((s) => [s.id, s]));
    expect(stations.workbench.kind).toBe('workbench');
    expect(stations['mission-map'].kind).toBe('campaign');
    expect(stations['trophy-shelf'].kind).toBe('tab');
    expect(stations['trophy-shelf'].tab).toBe('trophies');
    expect(stations['music-player'].kind).toBe('toast');
    expect(stations['music-player'].toastText).toBeTruthy();
    expect(stations.television.kind).toBe('toast');
    expect(stations['display-wall'].kind).toBe('tab');
  });

  it('garage tabs include the five sections used by openGarageMenu options', () => {
    expect(GARAGE_TABS.map((t) => t.id)).toEqual(['hub', 'upgrades', 'trophies', 'music', 'map']);
    expect(GARAGE_TABS.every((t) => t.label.length > 0 && t.kicker.length > 0)).toBe(true);
  });
});

describe('wave upgrade definitions (modes)', () => {
  it('exposes the three-card pool with unique ids and rarities', () => {
    expect(WAVE_UPGRADE_DEFINITIONS.length).toBeGreaterThanOrEqual(3);
    const ids = WAVE_UPGRADE_DEFINITIONS.map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const def of WAVE_UPGRADE_DEFINITIONS) {
      expect(def.name.length).toBeGreaterThan(2);
      expect(def.description.length).toBeGreaterThan(8);
      expect(RARITY_COLORS[def.rarity]).toBeTruthy();
    }
  });

  it('normalizes definitions from arrays or records and falls back for unknown ids', () => {
    const first = WAVE_UPGRADE_DEFINITIONS[0];
    const view = normalizeUpgradeChoice(first.id, WAVE_UPGRADE_DEFINITIONS);
    expect(view.id).toBe(first.id);
    expect(view.name).toBe(first.name);
    expect(view.description).toBe(first.description);
    expect(view.rarity).toBe(first.rarity);

    const record = Object.fromEntries(WAVE_UPGRADE_DEFINITIONS.map((u) => [u.id, u]));
    expect(normalizeUpgradeChoice(first.id, record).name).toBe(first.name);

    const fallback = normalizeUpgradeChoice('mystery-box', WAVE_UPGRADE_DEFINITIONS);
    expect(fallback.id).toBe('mystery-box');
    expect(fallback.name).toBe('Mystery Box');
    expect(fallback.rarity).toBe('common');
    expect(fallback.description.length).toBeGreaterThan(4);

    for (const id of WAVE_UPGRADE_DEFINITIONS.slice(0, 3).map((u) => u.id)) {
      const pick = normalizeUpgradeChoice(id, WAVE_UPGRADE_DEFINITIONS);
      expect(pick.name).not.toContain('Mystery');
      expect(RARITY_LABELS[pick.rarity]).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// 7. OperationUI module — DOM-free import & source invariants
// ---------------------------------------------------------------------------

describe('OperationUI module (DOM-free import & contract guards)', () => {
  const uiSource = readFileSync(new URL('../src/operation/ui/OperationUI.ts', import.meta.url), 'utf8');
  const cssSource = readFileSync(new URL('../src/operation/ui/operation.css', import.meta.url), 'utf8');

  it('imports cleanly in Node without a DOM and exports OperationUI', async () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    const mod = await import('../src/operation/ui/OperationUI');
    expect(typeof mod.OperationUI).toBe('function');
    // Constructing without a root element fails cleanly instead of touching document.
    expect(() => new mod.OperationUI({} as never)).toThrow(/root/i);
  });

  it('imports its stylesheet and declares required overlay test ids', () => {
    expect(uiSource).toContain("import './operation.css'");
    for (const testId of [
      'operation-mode-select',
      'operation-campaign',
      'operation-briefing',
      'operation-garage',
      'operation-result',
      'operation-hud',
      'upgrade-choices',
      'btn-operation-kickflip',
      'combo-announcement',
      'btn-launch-mission',
      'garage-open-workbench',
      'mode-select-close',
      'campaign-close',
      'briefing-back',
      'garage-close',
      'garage-resume',
    ]) {
      expect(uiSource, `missing testid ${testId}`).toContain(testId);
    }
  });

  it('template test ids cover six mode buttons, missions, upgrades, stations and ability slots', () => {
    expect(uiSource).toContain('data-testid="mode-${card.id}"');
    expect(uiSource).toContain('data-testid="mission-${escapeHtml(mission.id)}"');
    expect(uiSource).toContain('data-testid="upgrade-${escapeHtml(id)}"');
    expect(uiSource).toContain('`garage-station-${st.id}`');
    expect(uiSource).toContain('data-testid="garage-upgrade-${escapeHtml(u.id)}"');
    expect(uiSource).toContain('data-testid="ability-${id}"');
    // TitleScreen owns the menu button; OperationUI keeps a reference for focus return.
    expect(uiSource).toContain('[data-testid="btn-operation-kickflip"]');
    expect(uiSource).toContain('data-testid="result-next"');
    expect(uiSource).toContain('data-testid="result-retry"');
    expect(uiSource).toContain('data-testid="result-continue"');
  });

  it('operation.css layers above GameUI (z-index 30) and hides [hidden] overlays', () => {
    const rootZ = /\.ok-root\s*\{[^}]*z-index:\s*(\d+)/.exec(cssSource);
    expect(rootZ, 'missing .ok-root z-index').not.toBeNull();
    expect(Number(rootZ![1])).toBeGreaterThanOrEqual(40);
    const overlayZ = /\.ok-overlay\s*\{[^}]*z-index:\s*(\d+)/.exec(cssSource);
    expect(overlayZ, 'missing .ok-overlay z-index').not.toBeNull();
    expect(Number(overlayZ![1])).toBeGreaterThanOrEqual(50);
    expect(cssSource).toMatch(/\.ok-root \[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
    expect(cssSource).toContain('@media (prefers-reduced-motion: reduce)');
    expect(cssSource).toContain('.ok-comic-wipe');
    expect(cssSource).toContain('.ok-modecard');
    expect(cssSource).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(cssSource).not.toContain('@import');
  });

  it('HUD show requires both setHudVisible(true) and an active HUD state', () => {
    expect(uiSource).toContain('this.hudVisible && !!this.lastHud?.active');
    expect(uiSource).toContain('isBlocking(forced?: boolean)');
  });

  it('workbench station button uses the documented garage-open-workbench test id', () => {
    expect(uiSource).toContain("'garage-open-workbench'");
    expect(uiSource).toContain('data-testid="${buttonTestId}"');
  });
});
