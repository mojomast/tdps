import { describe, expect, it } from 'vitest';
import type {
  ComponentDefinition,
  GameEvent,
  MissionDefinition,
  MissionResult,
  UnlockRequirement,
  Vec3,
  WeaponDefinition,
} from '../src/contracts';
import { DISTRICTS } from '../src/config/districts';
import {
  BOSS_IDS,
  CAMPAIGN_ENEMY_ARCHETYPES,
  CHAPTERS,
  MISSION_BY_ID,
  MISSIONS,
  MISSIONS_BY_CHAPTER,
  RADIO_SPEAKERS,
  CampaignSystem,
  allRadioSpeakers,
  getChapter,
  getMission,
  missionsForChapter,
  parScoreFor,
  parTimeFor,
  parseSpinDegrees,
  spinDegreesFromRotation,
  toArenaWorld,
  validateCampaign,
} from '../src/operation/campaign';
import type { CampaignEvent, CampaignRuntime } from '../src/operation/campaign';
import { FORTRESS_ARENA_CENTER, FORTRESS_FLOOR_Y, FORTRESS_RADIUS } from '../src/operation/constants';
import {
  GARAGE_UPGRADES,
  OPERATION_SAVE_KEY,
  OperationProgression,
  SKATE_TITLES,
  createDefaultMastery,
  equipmentLevelForXp,
  requirementSatisfied,
  skateLevelForXp,
  skateTitleForLevel,
  totalSkateXpForLevel,
  xpForSkateLevel,
} from '../src/operation/progression';
import { COMPONENT_BY_ID, COMPONENT_DEFINITIONS } from '../src/operation/catalog/components';
import { WEAPON_BY_ID, WEAPON_DEFINITIONS } from '../src/operation/catalog/weapons';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

class FakeStorage implements Storage {
  private data = new Map<string, string>();

  get length(): number {
    return this.data.size;
  }

  clear(): void {
    this.data.clear();
  }

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
}

function dist(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function makeSystem() {
  const radios: Array<{ speaker: string; text: string } | null> = [];
  const events: CampaignEvent[] = [];
  const toasts: Array<{ text: string; tone: string }> = [];
  const system = new CampaignSystem({
    onRadio: (line) => radios.push(line ? { speaker: line.speaker, text: line.text } : null),
    onEvent: (ev) => events.push(ev),
    onToast: (text, tone) => toasts.push({ text, tone }),
  });
  return { system, radios, events, toasts };
}

function active(system: CampaignSystem): CampaignRuntime {
  const runtime = system.getActive();
  if (!runtime) throw new Error('No active campaign runtime');
  return runtime;
}

function objectiveState(system: CampaignSystem, id: string) {
  const runtime = active(system);
  return [...runtime.objectives, ...runtime.optionalObjectives].find((o) => o.id === id);
}

/** Advance the current wave, defeat every enemy in it and clear it. */
function killWave(system: CampaignSystem, mission: MissionDefinition, scorePerEnemy = 100): void {
  const wave = system.advanceWave();
  expect(wave).not.toBeNull();
  if (!wave) return;
  for (const entry of wave.entries) {
    for (let i = 0; i < entry.count; i++) {
      const isBoss = entry.archetypeId === 'boss';
      system.onEnemyDefeated({
        archetypeId: entry.archetypeId,
        score: isBoss ? 500 : scorePerEnemy,
        ...(isBoss ? { bossId: mission.bossId } : {}),
      });
    }
  }
  expect(system.onWaveCleared()).toBe(true);
}

/** Drive every non-kill objective (and optionally optional/secret) to completion. */
function satisfyObjectives(
  system: CampaignSystem,
  mission: MissionDefinition,
  opts: { optional?: boolean; secret?: boolean } = {},
): void {
  const all = [...mission.objectives, ...(opts.optional ? mission.optionalObjectives : [])];
  for (const def of all) {
    const state = objectiveState(system, def.id);
    if (!state || state.completed) continue;
    switch (def.type) {
      case 'collect':
      case 'reach': {
        expect(def.position).toBeDefined();
        system.updatePlayerPosition(toArenaWorld(mission.arena, def.position as Vec3));
        break;
      }
      case 'trick': {
        const id = def.trickId ?? 'kickflip';
        for (let i = 0; i < def.target; i++) {
          system.handleGameEvent({
            type: 'trick:completed',
            trickId: id,
            name: id.replace(/-/g, ' '),
            definitionId: id,
            category: 'flip',
            points: 100,
            quality: 1,
          });
        }
        break;
      }
      case 'spin': {
        const degrees = parseSpinDegrees(def.trickId) ?? 180;
        for (let i = 0; i < def.target; i++) {
          system.handleGameEvent({
            type: 'trick:landed',
            trickId: `spin-${degrees}`,
            name: `Spin ${degrees}`,
            clean: true,
            rotation: (degrees * Math.PI) / 180,
          });
        }
        break;
      }
      case 'grind': {
        const half = def.target / 2;
        system.handleGameEvent({
          type: 'grind:end',
          targetId: 'rail',
          duration: half,
          distance: 4,
          success: true,
          position: { x: 0, y: 0, z: 0 },
          speed: 8,
          reason: 'popped',
        });
        const after = objectiveState(system, def.id);
        if (after && !after.completed) {
          system.handleGameEvent({
            type: 'grind:end',
            targetId: 'rail',
            duration: half,
            distance: 4,
            success: true,
            position: { x: 0, y: 0, z: 0 },
            speed: 8,
            reason: 'popped',
          });
        }
        break;
      }
      case 'manual': {
        system.handleGameEvent({ type: 'manual:end', kind: 'manual', duration: def.target, success: true });
        break;
      }
      case 'score': {
        const missing = def.target - state.progress;
        if (missing > 0) {
          system.handleGameEvent({
            type: 'combo:banked',
            points: missing,
            multiplier: 1,
            total: missing,
            comboScore: missing,
            trickCount: 1,
          });
        }
        break;
      }
      case 'gap': {
        system.handleGameEvent({
          type: 'player:land',
          impact: 0.2,
          clean: true,
          surface: 'concrete',
          position: { x: 0, y: 0, z: 0 },
          airTime: 0.6,
          rotationResidual: 0,
        });
        break;
      }
      case 'survive': {
        system.update(def.target + 0.1);
        break;
      }
      case 'eliminate':
      case 'boss':
        break;
    }
  }
  if (opts.secret && mission.secret) {
    system.updatePlayerPosition(toArenaWorld(mission.arena, mission.secret.position));
  }
}

/** Start a mission, clear all waves, satisfy objectives, and complete it. */
function runMission(
  system: CampaignSystem,
  missionId: string,
  opts: { optional?: boolean; secret?: boolean; preSeconds?: number; healthFactor?: number } = {},
): MissionResult {
  const mission = getMission(missionId);
  expect(mission).not.toBeNull();
  if (!mission) throw new Error(`Unknown mission ${missionId}`);
  const runtime = system.startMission(missionId);
  expect(runtime).not.toBeNull();
  if (opts.preSeconds) system.update(opts.preSeconds);
  for (const _wave of mission.waves) {
    void _wave;
    killWave(system, mission);
  }
  satisfyObjectives(system, mission, { optional: opts.optional, secret: opts.secret });
  expect(system.isReadyToComplete()).toBe(true);
  return system.complete({ healthFactor: opts.healthFactor ?? 1 });
}

/** Build a synthetic successful result for a mission (campaign-style rewards). */
function syntheticResult(missionId: string, overrides: Partial<MissionResult> = {}): MissionResult {
  const mission = getMission(missionId);
  if (!mission) throw new Error(`Unknown mission ${missionId}`);
  const rating = overrides.rating ?? 'S';
  const bonusTable = mission.rewards.ratingBonus ?? { s: 0, a: 0, b: 0 };
  const bonus = rating === 'S' ? bonusTable.s : rating === 'A' ? bonusTable.a : rating === 'B' ? bonusTable.b : 0;
  const rewards = overrides.rewards ?? {
    xp: mission.rewards.xp,
    currency: mission.rewards.currency + bonus,
    unlocks: [...mission.rewards.unlocks],
    ratingBonus: { ...bonusTable },
  };
  return {
    missionId,
    success: true,
    rating,
    score: 3000,
    timeSeconds: 60,
    enemiesDefeated: 10,
    tricksLanded: 6,
    optionalCompleted: 2,
    optionalTotal: 2,
    rewards,
    newUnlocks: [...rewards.unlocks],
    secretFound: false,
    ...overrides,
  };
}

function req(type: UnlockRequirement['type'], extra: Partial<UnlockRequirement> = {}): UnlockRequirement {
  return { type, description: `${type} requirement`, ...extra } as UnlockRequirement;
}

function makeWeapon(id: string, unlock: UnlockRequirement): WeaponDefinition {
  return {
    id,
    name: id,
    family: 'sidearms',
    rarity: 'common',
    description: '',
    tagline: '',
    baseStats: {} as WeaponDefinition['baseStats'],
    special: '',
    specialDescription: '',
    unlock,
    model: {} as WeaponDefinition['model'],
    audioProfile: '',
    vfxProfile: '',
    compatibleCategories: [],
    upgradeTiers: [],
  };
}

function makeComponent(
  id: string,
  unlock: UnlockRequirement,
  category: ComponentDefinition['category'] = 'holo',
): ComponentDefinition {
  return { id, name: id, category, rarity: 'common', description: '', unlock, effects: {} };
}

// ---------------------------------------------------------------------------
// 1. Campaign data validation
// ---------------------------------------------------------------------------

describe('campaign data', () => {
  it('has 5 chapters (ch1..ch5) with 3 ordered missions each', () => {
    expect(CHAPTERS).toHaveLength(5);
    expect(MISSIONS).toHaveLength(15);
    CHAPTERS.forEach((chapter, index) => {
      expect(chapter.id).toBe(`ch${index + 1}`);
      expect(chapter.number).toBe(index + 1);
      expect(chapter.missionIds).toHaveLength(3);
      expect(chapter.title.length).toBeGreaterThan(4);
      expect(chapter.subtitle.length).toBeGreaterThan(4);
      expect(chapter.tagline.length).toBeGreaterThan(4);
      expect(chapter.description.length).toBeGreaterThan(20);
      expect(chapter.color).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(BOSS_IDS).toContain(chapter.bossId);
      const missions = missionsForChapter(chapter.id);
      expect(missions.map((m) => m.id)).toEqual(chapter.missionIds);
      expect(missions.map((m) => m.order)).toEqual([1, 2, 3]);
      expect(missions.every((m) => m.chapterId === chapter.id)).toBe(true);
      expect(missions.every((m) => m.districtId === chapter.districtId)).toBe(true);
      expect(getChapter(chapter.id)).toBe(chapter);
      expect(MISSIONS_BY_CHAPTER[chapter.id]).toHaveLength(3);
    });
    expect(getChapter('nope')).toBeNull();
    expect(missionsForChapter('nope')).toEqual([]);
  });

  it('uses the expected original chapter titles and districts', () => {
    expect(CHAPTERS.map((c) => c.title)).toEqual([
      'Make Skating Legal Again',
      'Industrial Disagreement',
      'Democracy on Wheels',
      'Liberty or Deck',
      'The Final Amendment',
    ]);
    expect(CHAPTERS.map((c) => c.districtId)).toEqual([
      'plaza',
      'industrial',
      'downtown',
      'waterfront',
      'fortress',
    ]);
    expect(CHAPTERS.map((c) => c.bossId)).toEqual([...BOSS_IDS]);
  });

  it('maps bosses to finale missions 3, 6, 9, 12 and 15 only', () => {
    const bossMissions = MISSIONS.filter((m) => m.bossId);
    expect(bossMissions.map((m) => m.id)).toEqual(['ch1-m3', 'ch2-m3', 'ch3-m3', 'ch4-m3', 'ch5-m3']);
    expect(MISSIONS.map((m, i) => ({ i: i + 1, bossId: m.bossId ?? null })).filter((x) => x.bossId)).toEqual([
      { i: 3, bossId: 'fun-police-commissioner' },
      { i: 6, bossId: 'forklift-king' },
      { i: 9, bossId: 'senator-no-fun' },
      { i: 12, bossId: 'admiral-buzzkill' },
      { i: 15, bossId: 'supreme-director-null' },
    ]);
    for (const mission of MISSIONS) {
      const chapter = getChapter(mission.chapterId);
      const isFinale = mission.order === 3;
      if (isFinale) {
        expect(mission.bossId).toBe(chapter?.bossId);
        const lastWave = mission.waves[mission.waves.length - 1];
        const lastEntry = lastWave.entries[lastWave.entries.length - 1];
        expect(lastEntry.archetypeId).toBe('boss');
        expect(lastEntry.count).toBe(1);
        expect(mission.objectives.some((o) => o.type === 'boss')).toBe(true);
      } else {
        expect(mission.bossId).toBeUndefined();
        for (const w of mission.waves) {
          expect(w.entries.some((e) => e.archetypeId === 'boss')).toBe(false);
        }
      }
    }
  });

  it('chains unlocks sequentially across missions and via bosses across chapters', () => {
    MISSIONS.forEach((mission, index) => {
      if (index === 0) {
        expect(mission.unlockRequirement?.type).toBe('default');
      } else {
        expect(mission.unlockRequirement).toMatchObject({
          type: 'mission',
          missionId: MISSIONS[index - 1].id,
        });
      }
    });
    CHAPTERS.forEach((chapter, index) => {
      if (index === 0) {
        expect(chapter.unlockRequirement?.type).toBe('default');
      } else {
        expect(chapter.unlockRequirement).toMatchObject({
          type: 'boss',
          bossId: CHAPTERS[index - 1].bossId,
        });
      }
    });

    // Fixed-point reachability: every mission and chapter unlock is achievable.
    const reachable = new Set<string>();
    const bosses = new Set<string>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const m of MISSIONS) {
        if (reachable.has(m.id)) continue;
        const r = m.unlockRequirement;
        const ok = !r || r.type === 'default'
          || (r.type === 'mission' && !!r.missionId && reachable.has(r.missionId))
          || (r.type === 'boss' && !!r.bossId && bosses.has(r.bossId));
        if (ok) {
          reachable.add(m.id);
          changed = true;
          if (m.bossId) bosses.add(m.bossId);
        }
      }
    }
    expect(reachable.size).toBe(15);
    for (const chapter of CHAPTERS) {
      for (const id of chapter.missionIds) expect(reachable.has(id)).toBe(true);
    }
  });

  it('passes validateCampaign() with zero issues', () => {
    expect(validateCampaign()).toEqual([]);
  });

  it('exposes consistent lookup tables', () => {
    expect(Object.keys(MISSION_BY_ID)).toHaveLength(15);
    for (const mission of MISSIONS) {
      expect(getMission(mission.id)).toBe(mission);
      expect(MISSION_BY_ID[mission.id]).toBe(mission);
      expect(getMission(`missing-${mission.id}`)).toBeNull();
    }
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(15);
    expect(new Set(MISSIONS.map((m) => m.arena.id)).size).toBe(15);
    expect(new Set(MISSIONS.map((m) => `${m.chapterId}:${m.order}`)).size).toBe(15);
  });

  it('has 2-3 waves per mission using only valid enemy archetypes', () => {
    for (const mission of MISSIONS) {
      expect(mission.waves.length).toBeGreaterThanOrEqual(2);
      expect(mission.waves.length).toBeLessThanOrEqual(3);
      const waveIds = new Set<string>();
      for (const w of mission.waves) {
        expect(waveIds.has(w.id)).toBe(false);
        waveIds.add(w.id);
        expect(w.label.length).toBeGreaterThan(0);
        expect(w.entries.length).toBeGreaterThan(0);
        for (const e of w.entries) {
          expect(CAMPAIGN_ENEMY_ARCHETYPES).toContain(e.archetypeId);
          expect(Number.isInteger(e.count)).toBe(true);
          expect(e.count).toBeGreaterThan(0);
          if (e.delay !== undefined) expect(e.delay).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it('keeps every street arena at a real district centre with safe offsets', () => {
    const districtById = new Map(DISTRICTS.map((d) => [d.id, d]));
    for (const mission of MISSIONS) {
      const arena = mission.arena;
      expect(Number.isFinite(arena.center.x)).toBe(true);
      expect(Number.isFinite(arena.center.y)).toBe(true);
      expect(Number.isFinite(arena.center.z)).toBe(true);
      expect(arena.radius).toBeGreaterThan(10);
      expect(arena.enemySpawns.length).toBeGreaterThanOrEqual(2);
      if (mission.districtId === 'fortress') {
        expect(arena.center).toEqual(FORTRESS_ARENA_CENTER);
        expect(arena.floorY).toBe(FORTRESS_FLOOR_Y);
        expect(arena.radius).toBe(FORTRESS_RADIUS);
        expect(arena.preset).toBe('fortress');
        expect(arena.districtId).toBeUndefined();
        // Local spawn offset converted to world sits on the fortress floor.
        const worldSpawn = toArenaWorld(arena, arena.playerSpawn);
        expect(worldSpawn.y).toBe(FORTRESS_FLOOR_Y);
        expect(dist(worldSpawn, arena.center)).toBeLessThanOrEqual(FORTRESS_RADIUS);
      } else {
        const district = districtById.get(mission.districtId as Exclude<typeof mission.districtId, 'fortress'>);
        expect(district).toBeDefined();
        expect(arena.center).toEqual(district!.center);
        expect(arena.center.y).toBe(0);
        expect(arena.floorY).toBe(0);
        expect(arena.radius).toBeLessThanOrEqual(district!.radius);
        expect(arena.districtId).toBe(mission.districtId);
        expect(arena.preset).toBe(mission.districtId);
      }
      // playerSpawn and enemySpawns are finite offsets inside the arena radius.
      for (const spawn of [arena.playerSpawn, ...arena.enemySpawns]) {
        expect(Number.isFinite(spawn.x)).toBe(true);
        expect(Number.isFinite(spawn.y)).toBe(true);
        expect(Number.isFinite(spawn.z)).toBe(true);
        expect(Math.hypot(spawn.x, spawn.z)).toBeLessThanOrEqual(arena.radius);
      }
      // Collect/reach objectives and secrets stay inside the arena.
      for (const def of [...mission.objectives, ...mission.optionalObjectives]) {
        if (def.type === 'collect' || def.type === 'reach') {
          expect(def.position).toBeDefined();
          const pos = def.position as Vec3;
          expect(Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z)).toBe(true);
          expect(Math.hypot(pos.x, pos.z)).toBeLessThanOrEqual(arena.radius);
          expect(def.radius).toBeGreaterThan(0);
        }
      }
      if (mission.secret) {
        const s = mission.secret;
        expect(Math.hypot(s.position.x, s.position.z)).toBeLessThanOrEqual(arena.radius);
        expect(s.radius).toBeGreaterThan(0);
      }
    }
    // Street missions use their existing district centres from DISTRICTS.
    expect(getMission('ch1-m1')?.arena.center).toEqual({ x: 0, y: 0, z: 0 });
    expect(getMission('ch2-m1')?.arena.center).toEqual({ x: 108, y: 0, z: 14 });
    expect(getMission('ch3-m1')?.arena.center).toEqual({ x: 0, y: 0, z: -104 });
    expect(getMission('ch4-m1')?.arena.center).toEqual({ x: 0, y: 0, z: 104 });
  });

  it('toArenaWorld adds the centre on x/z and the floor height on y', () => {
    const industrial = getMission('ch2-m1')!;
    expect(toArenaWorld(industrial.arena, { x: -18, y: 0, z: 0 })).toEqual({ x: 90, y: 0, z: 14 });
    const fortress = getMission('ch5-m1')!;
    expect(toArenaWorld(fortress.arena, { x: 0, y: 0, z: 14 })).toEqual({
      x: FORTRESS_ARENA_CENTER.x,
      y: FORTRESS_FLOOR_Y,
      z: FORTRESS_ARENA_CENTER.z + 14,
    });
  });

  it('ships original, non-empty briefings, stamps, radio lines and recurring cast', () => {
    const titles = new Set<string>();
    const codenames = new Set<string>();
    const stamps = new Set<string>();
    for (const mission of MISSIONS) {
      expect(mission.title.trim().length).toBeGreaterThan(3);
      expect(mission.codename.trim().length).toBeGreaterThan(2);
      expect(mission.briefing.trim().length).toBeGreaterThan(60);
      expect(mission.stamp.trim().length).toBeGreaterThan(3);
      expect(mission.locationName.trim().length).toBeGreaterThan(3);
      expect(mission.musicTrack.trim().length).toBeGreaterThan(2);
      titles.add(mission.title);
      codenames.add(mission.codename);
      stamps.add(mission.stamp);

      expect(mission.radio.length).toBeGreaterThanOrEqual(6);
      let startLines = 0;
      let completeLines = 0;
      let timed = 0;
      for (const line of mission.radio) {
        expect(line.speaker.trim().length).toBeGreaterThan(0);
        expect(line.text.trim().length).toBeGreaterThan(10);
        expect(line.duration).toBeGreaterThan(0);
        expect(line.trigger !== undefined || line.at !== undefined).toBe(true);
        if (line.trigger === 'start') startLines++;
        if (line.trigger === 'complete') completeLines++;
        if (line.at !== undefined) timed++;
      }
      expect(startLines).toBeGreaterThanOrEqual(1);
      expect(completeLines).toBeGreaterThanOrEqual(1);
      expect(timed).toBeGreaterThanOrEqual(1);
    }
    expect(titles.size).toBe(15);
    expect(codenames.size).toBe(15);
    expect(stamps.size).toBe(15);
    expect(allRadioSpeakers).toHaveLength(4);
    expect(allRadioSpeakers[0]).toBe(RADIO_SPEAKERS.liberty);
    expect(allRadioSpeakers).toEqual(expect.arrayContaining([
      RADIO_SPEAKERS.liberty,
      RADIO_SPEAKERS.rook,
      RADIO_SPEAKERS.redTape,
      RADIO_SPEAKERS.shred,
    ]));
  });

  it('defines optional objectives, rating bonuses and several hidden secrets', () => {
    const secretIds = new Set<string>();
    const unlockIds = new Set<string>();
    for (const mission of MISSIONS) {
      expect(mission.objectives.length).toBeGreaterThan(0);
      expect(mission.optionalObjectives.length).toBeGreaterThanOrEqual(1);
      expect(mission.objectives.every((o) => o.type !== 'boss' || mission.bossId !== undefined)).toBe(true);
      const ids = new Set([...mission.objectives, ...mission.optionalObjectives].map((o) => o.id));
      expect(ids.size).toBe(mission.objectives.length + mission.optionalObjectives.length);
      for (const def of [...mission.objectives, ...mission.optionalObjectives]) {
        expect(def.target).toBeGreaterThan(0);
        expect(def.label.trim().length).toBeGreaterThan(0);
      }
      const bonus = mission.rewards.ratingBonus;
      expect(bonus).toBeDefined();
      expect(bonus!.s).toBeGreaterThan(bonus!.a);
      expect(bonus!.a).toBeGreaterThan(bonus!.b);
      expect(bonus!.b).toBeGreaterThan(0);
      expect(mission.rewards.xp).toBeGreaterThan(0);
      expect(mission.rewards.unlocks.length).toBeGreaterThan(0);
      for (const id of mission.rewards.unlocks) {
        expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        expect(unlockIds.has(id)).toBe(false);
        unlockIds.add(id);
      }
      expect(mission.secret).toBeDefined();
      expect(mission.secret!.id.startsWith('secret-')).toBe(true);
      expect(secretIds.has(mission.secret!.id)).toBe(false);
      secretIds.add(mission.secret!.id);
    }
    expect(secretIds.size).toBe(15);
    // Headline weapons/components are represented in rewards.
    expect(unlockIds.has('boom-board')).toBe(true);
    expect(unlockIds.has('heatwave')).toBe(true);
    expect(unlockIds.has('gravity-violation')).toBe(true);
    expect(unlockIds.has('the-constitution')).toBe(true);
    expect(unlockIds.has('holo-ammo-odometer')).toBe(true);
  });

  it('computes deterministic par values and spin helpers', () => {
    const m = getMission('ch1-m1')!;
    expect(parScoreFor(m)).toBe(500 + 8 * 100);
    expect(parTimeFor(m)).toBe(50 + 8 * 4);
    expect(parseSpinDegrees('spin-180')).toBe(180);
    expect(parseSpinDegrees('spin-360')).toBe(360);
    expect(parseSpinDegrees('frontside-540')).toBe(540);
    expect(parseSpinDegrees('kickflip')).toBeNull();
    expect(parseSpinDegrees(undefined)).toBeNull();
    expect(spinDegreesFromRotation(Math.PI)).toBe(180);
    expect(spinDegreesFromRotation(Math.PI * 2)).toBe(360);
    expect(spinDegreesFromRotation(Math.PI * 3)).toBe(540);
    expect(spinDegreesFromRotation(540)).toBe(540);
    expect(spinDegreesFromRotation(0)).toBeNull();
    expect(spinDegreesFromRotation(Number.NaN)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. CampaignSystem runtime
// ---------------------------------------------------------------------------

describe('CampaignSystem lifecycle and radio', () => {
  it('starts a mission, emits start radio, advances time and expires radio lines', () => {
    const { system, radios, events } = makeSystem();
    expect(system.getActive()).toBeNull();
    expect(system.getHudState()).toBeNull();
    expect(system.startMission('does-not-exist')).toBeNull();

    const runtime = system.startMission('ch1-m1');
    expect(runtime).not.toBeNull();
    expect(system.getActive()).toBe(runtime);
    expect(runtime!.status).toBe('active');
    expect(runtime!.elapsed).toBe(0);
    expect(runtime!.waveIndex).toBe(0);
    expect(runtime!.wavesCleared).toBe(0);
    expect(runtime!.requiredWaves).toBe(2);
    expect(runtime!.score).toBe(0);
    expect(runtime!.optionalTotal).toBe(2);
    expect(runtime!.secretId).toBe('secret-ch1-m1');

    // Start lines are emitted through onRadio synchronously at mission start.
    expect(radios[0]?.speaker).toBe(RADIO_SPEAKERS.liberty);
    expect(radios[0]?.text).toContain('rookie');
    expect(events.some((e) => e.type === 'mission:started' && e.missionId === 'ch1-m1')).toBe(true);
    expect(events.some((e) => e.type === 'mission:wave-started' && e.waveIndex === 0)).toBe(true);

    // Active radio line ticks down with mission time.
    const first = system.getRadio();
    expect(first).not.toBeNull();
    expect(first!.remaining).toBeCloseTo(5, 5);
    system.update(2);
    expect(system.getRadio()!.remaining).toBeCloseTo(3, 5);
    expect(system.getActive()!.elapsed).toBe(2);

    // Finishing the first line starts the second queued start line.
    system.update(3.5);
    const second = system.getRadio();
    expect(second).not.toBeNull();
    expect(second!.speaker).toBe(RADIO_SPEAKERS.rook);
    expect(second!.remaining).toBeCloseTo(5, 5);

    // Drain the rest of the start/wave queue; an onRadio(null) signals silence.
    system.update(5);
    expect(system.getRadio()!.speaker).toBe(RADIO_SPEAKERS.rook);
    expect(system.getRadio()!.text).toContain('welcome committee');
    system.update(5);
    expect(system.getRadio()).toBeNull();
    expect(radios[radios.length - 1]).toBeNull();

    // Timed line at 22s fires once elapsed crosses it.
    const countBefore = radios.length;
    system.update(9); // elapsed = 24.5
    const timed = system.getRadio();
    expect(timed).not.toBeNull();
    expect(timed!.speaker).toBe(RADIO_SPEAKERS.liberty);
    expect(timed!.text).toContain('money grab');
    expect(radios.length).toBe(countBefore + 1);
    expect(active(system).radioCursor).toBe(1);

    // Triggers deliver remaining lines once.
    system.update(10);
    expect(system.getRadio()).toBeNull();
    system.triggerRadio('low-health');
    expect(system.getRadio()?.speaker).toBe(RADIO_SPEAKERS.rook);
    expect(system.getRadio()?.text).toContain('breathe');
    system.update(10);
    expect(system.getRadio()).toBeNull();
    system.triggerRadio('low-health');
    expect(system.getRadio()).toBeNull();

    // Invalid dt is ignored.
    const elapsed = system.getActive()!.elapsed;
    system.update(0);
    system.update(-3);
    system.update(Number.NaN);
    expect(system.getActive()!.elapsed).toBe(elapsed);
  });

  it('updates player position objectives and secrets through arena-local offsets', () => {
    const { system } = makeSystem();
    // Spawning on a collect objective completes it immediately via ctx.playerPosition.
    const runtime = system.startMission('ch1-m1', { playerPosition: { x: -7, y: 0, z: 12 } });
    expect(runtime).not.toBeNull();
    expect(objectiveState(system, 'tag-south')!.completed).toBe(true);

    // Non-origin district: world position must be centre + local offset.
    const industrial = getMission('ch2-m1')!;
    const ind = makeSystem();
    ind.system.startMission('ch2-m1', { playerPosition: { x: -18, y: 0, z: 0 } });
    expect(objectiveState(ind.system, 'skater-alpha')!.completed).toBe(false);
    ind.system.updatePlayerPosition({ x: 108, y: 0, z: 14 });
    expect(objectiveState(ind.system, 'skater-alpha')!.completed).toBe(false);
    const worldAlpha = toArenaWorld(industrial.arena, { x: -18, y: 0, z: 0 });
    ind.system.updatePlayerPosition(worldAlpha);
    expect(objectiveState(ind.system, 'skater-alpha')!.completed).toBe(true);

    // Fortress: world target includes floorY.
    const fortressMission = getMission('ch5-m1')!;
    const fort = makeSystem();
    fort.system.startMission('ch5-m1');
    const nodeNorth = fortressMission.objectives.find((o) => o.id === 'node-north')!;
    const wrongY = toArenaWorld(fortressMission.arena, nodeNorth.position as Vec3);
    wrongY.y = 0;
    fort.system.updatePlayerPosition(wrongY);
    expect(objectiveState(fort.system, 'node-north')!.completed).toBe(false);
    fort.system.updatePlayerPosition(toArenaWorld(fortressMission.arena, nodeNorth.position as Vec3));
    expect(objectiveState(fort.system, 'node-north')!.completed).toBe(true);

    // Secret proximity + recordSecret + collectible event.
    system.updatePlayerPosition({ x: 100, y: 0, z: 100 });
    expect(system.recordSecret('wrong-secret')).toBe(false);
    expect(runtime!.secretFound).toBe(false);
    system.updatePlayerPosition({ x: -15, y: 0, z: -12 });
    expect(runtime!.secretFound).toBe(true);
    expect(system.recordSecret('secret-ch1-m1')).toBe(false); // already recorded
    expect(system.getHudState()?.objectives.find((o) => o.id === 'tag-north')).toBeUndefined();

    const second = makeSystem();
    second.system.startMission('ch1-m2');
    second.system.handleGameEvent({ type: 'collectible:collected', id: 'secret-ch1-m2', challengeId: 'x', position: { x: 0, y: 0, z: 0 } });
    expect(second.system.getActive()!.secretFound).toBe(true);
    expect(second.events.some((e) => e.type === 'mission:secret-found' && e.secretId === 'secret-ch1-m2')).toBe(true);
  });

  it('progresses trick, grind, manual, score and spin objectives from GameEvents', () => {
    const { system, events } = makeSystem();
    const mission = getMission('ch2-m2')!;
    system.startMission('ch2-m2');

    // Wrong tricks do not count toward the kickflip objective.
    system.handleGameEvent({
      type: 'trick:completed',
      trickId: 'heelflip',
      name: 'Heelflip',
      definitionId: 'heelflip',
      category: 'flip',
      points: 120,
      quality: 1,
    });
    expect(active(system).tricksLanded).toBe(1);
    expect(objectiveState(system, 'kickflip-2')!.progress).toBe(0);

    // trickId, definitionId and display name all match.
    system.handleGameEvent({
      type: 'trick:completed',
      trickId: 'custom-alias',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip',
      points: 150,
      quality: 1,
    });
    system.handleGameEvent({
      type: 'trick:completed',
      trickId: 'kickflip',
      name: 'Kickflip',
      definitionId: 'kickflip-def',
      category: 'flip',
      points: 150,
      quality: 1,
    });
    expect(objectiveState(system, 'kickflip-2')!.completed).toBe(true);
    expect(active(system).tricksLanded).toBe(3);

    // Grind accumulates successful durations only.
    system.handleGameEvent({
      type: 'grind:end', targetId: 'r', duration: 2, distance: 5, success: true,
      position: { x: 0, y: 0, z: 0 }, speed: 7, reason: 'popped',
    });
    expect(objectiveState(system, 'grind-4')!.progress).toBeCloseTo(2, 5);
    system.handleGameEvent({
      type: 'grind:end', targetId: 'r', duration: 9, distance: 5, success: false,
      position: { x: 0, y: 0, z: 0 }, speed: 7, reason: 'bail',
    });
    expect(objectiveState(system, 'grind-4')!.progress).toBeCloseTo(2, 5);
    system.handleGameEvent({
      type: 'grind:end', targetId: 'r', duration: 2, distance: 5, success: true,
      position: { x: 0, y: 0, z: 0 }, speed: 7, reason: 'popped',
    });
    expect(objectiveState(system, 'grind-4')!.completed).toBe(true);
    expect(events.some((e) => e.type === 'mission:objective-completed' && e.objectiveId === 'grind-4')).toBe(true);

    // Manual accumulates successful durations; failed manuals are ignored.
    system.handleGameEvent({ type: 'manual:end', kind: 'manual', duration: 3, success: true });
    expect(objectiveState(system, 'manual-3')!.completed).toBe(true);

    // combo:banked adds comboScore (or points * multiplier) and feeds score objectives.
    const before = active(system).score;
    system.handleGameEvent({ type: 'combo:banked', points: 500, multiplier: 2, total: 5000, comboScore: 0, trickCount: 3 });
    expect(active(system).score).toBe(before + 1000);
    system.handleGameEvent({ type: 'combo:banked', points: 750, multiplier: 2, total: 6500, comboScore: 1500, trickCount: 4 });
    expect(active(system).score).toBe(before + 2500);
    expect(objectiveState(system, 'score-4500')!.progress).toBe(before + 2500);

    // 360 flip optional objective via definitionId.
    system.handleGameEvent({
      type: 'trick:completed',
      trickId: '360-flip',
      name: '360 Flip',
      definitionId: '360-flip',
      category: 'flip',
      points: 400,
      quality: 1,
    });
    expect(objectiveState(system, 'tre-flip')!.completed).toBe(true);
    expect(active(system).optionalCompleted).toBe(1);

    // Spin optional (360): a 180 does nothing, a clean 360 in radians completes it.
    system.handleGameEvent({ type: 'trick:landed', trickId: 'fs-180', name: 'FS 180', clean: true, rotation: Math.PI });
    expect(objectiveState(system, 'spin-360')!.completed).toBe(false);
    system.handleGameEvent({ type: 'trick:landed', trickId: 'fs-360', name: 'FS 360', clean: false, rotation: Math.PI * 2 });
    expect(objectiveState(system, 'spin-360')!.completed).toBe(false);
    system.handleGameEvent({ type: 'trick:landed', trickId: 'fs-360', name: 'FS 360', clean: true, rotation: Math.PI * 2 });
    expect(objectiveState(system, 'spin-360')!.completed).toBe(true);
    expect(active(system).optionalCompleted).toBe(2);
  });

  it('recognises rotation tricks and degree-valued rotations for spin objectives', () => {
    // ch3-m2 requires a 360 spin and optionally a 540 spin.
    const a = makeSystem();
    a.system.startMission('ch3-m2');
    a.system.handleGameEvent({
      type: 'trick:completed',
      trickId: 'backside-360',
      name: 'Backside 360',
      definitionId: 'backside-360',
      category: 'rotation',
      points: 600,
      quality: 1,
    });
    expect(objectiveState(a.system, 'spin-360')!.completed).toBe(true);
    expect(objectiveState(a.system, 'spin-540')!.completed).toBe(false);

    // 540 degrees supplied directly as a number also counts for both.
    const b = makeSystem();
    b.system.startMission('ch3-m2');
    b.system.handleGameEvent({ type: 'trick:landed', trickId: 'bs-540', name: 'BS 540', clean: true, rotation: 540 });
    expect(objectiveState(b.system, 'spin-360')!.completed).toBe(true);
    expect(objectiveState(b.system, 'spin-540')!.completed).toBe(true);
  });
});

describe('CampaignSystem waves, enemies, bosses and completion', () => {
  it('runs the wave flow with advanceWave/onWaveCleared and rejects double calls', () => {
    const { system, events } = makeSystem();
    const mission = getMission('ch1-m1')!;
    const runtime = system.startMission('ch1-m1')!;
    expect(system.getCurrentWave()!.id).toBe('ch1-m1-w1');
    expect(runtime.enemiesAlive).toBe(4);

    const first = system.advanceWave();
    expect(first!.id).toBe('ch1-m1-w1');
    expect(runtime.waveSpawned).toBe(true);
    // Cannot advance twice without clearing.
    expect(system.advanceWave()).toBeNull();

    // Defeating enemies decrements the live count and adds score/eliminations.
    system.onEnemyDefeated({ archetypeId: 'goon', score: 100 });
    expect(runtime.enemiesAlive).toBe(3);
    expect(runtime.enemiesDefeated).toBe(1);
    expect(runtime.score).toBe(100);
    expect(objectiveState(system, 'clear-welcome')!.progress).toBe(1);
    // Double-clearing before the wave is done is rejected once cleared.
    expect(system.onWaveCleared()).toBe(true);
    expect(system.onWaveCleared()).toBe(false);
    expect(runtime.wavesCleared).toBe(1);
    expect(runtime.waveIndex).toBe(1);
    expect(runtime.waveSpawned).toBe(false);
    expect(events.filter((e) => e.type === 'mission:wave-cleared')).toHaveLength(1);

    const second = system.advanceWave();
    expect(second!.id).toBe('ch1-m1-w2');
    expect(runtime.enemiesAlive).toBe(4);
    expect(system.getCurrentWave()!.id).toBe('ch1-m1-w2');
  });

  it('auto-clears spawned waves through syncWaves when live enemies hit zero', () => {
    const { system } = makeSystem();
    system.startMission('ch2-m1');
    const runtime = active(system);
    expect(system.getCurrentWave()!.id).toBe('ch2-m1-w1');
    // Not spawned yet: syncWaves(0) must not clear the wave.
    system.syncWaves(0);
    expect(runtime.wavesCleared).toBe(0);
    expect(system.advanceWave()!.id).toBe('ch2-m1-w1');
    system.syncWaves(5);
    expect(runtime.enemiesAlive).toBe(5);
    expect(runtime.wavesCleared).toBe(0);
    system.syncWaves(0); // clears wave 0
    expect(runtime.wavesCleared).toBe(1);
    expect(runtime.waveIndex).toBe(1);
    expect(runtime.enemiesAlive).toBe(5); // next wave announced with its enemy count
    // Next wave is not marked spawned, so syncWaves(0) leaves it alone.
    system.syncWaves(0);
    expect(runtime.wavesCleared).toBe(1);
    const next = system.advanceWave();
    expect(next!.id).toBe('ch2-m1-w2');
    system.syncWaves(0, true);
    expect(runtime.wavesCleared).toBe(2);
    expect(system.advanceWave()!.id).toBe('ch2-m1-w3');
    system.syncWaves(0);
    expect(runtime.wavesCleared).toBe(3);
    expect(system.getCurrentWave()).toBeNull();
    expect(system.advanceWave()).toBeNull();
  });

  it('completes ch1-m1 with an S rating, bonuses, rewards and events', () => {
    const { system, events, toasts, radios } = makeSystem();
    const mission = getMission('ch1-m1')!;
    system.startMission('ch1-m1');
    expect(system.isReadyToComplete()).toBe(false);

    // Let the opening radio conversation finish first.
    for (let i = 0; i < 7; i++) system.update(5);
    expect(system.getRadio()).toBeNull();

    // Clear both waves, then satisfy the required objectives first.
    killWave(system, mission);
    killWave(system, mission);
    satisfyObjectives(system, mission, { optional: false });
    const runtime = active(system);
    expect(runtime.status).toBe('ready');
    expect(runtime.optionalCompleted).toBe(0);

    // The 'complete' radio line was queued when the mission became ready; after
    // the earlier objective line expires it takes over the radio slot.
    system.update(4);
    expect(radios.some((r) => r?.speaker === RADIO_SPEAKERS.shred && r.text.includes('First mission'))).toBe(true);

    // Optional objectives and the secret can still be finished while ready.
    satisfyObjectives(system, mission, { optional: true, secret: true });
    expect(system.isReadyToComplete()).toBe(true);
    const result = system.complete({ healthFactor: 1 });

    expect(result.success).toBe(true);
    expect(result.missionId).toBe('ch1-m1');
    expect(result.rating).toBe('S');
    expect(result.optionalCompleted).toBe(2);
    expect(result.optionalTotal).toBe(2);
    expect(result.secretFound).toBe(true);
    expect(result.enemiesDefeated).toBe(8);
    expect(result.tricksLanded).toBeGreaterThanOrEqual(2);
    expect(result.timeSeconds).toBe(39);
    expect(runtime.status).toBe('completed');

    // S rating bonus is baked into rewards.currency exactly once.
    const bonus = mission.rewards.ratingBonus!;
    expect(result.rewards.xp).toBe(mission.rewards.xp);
    expect(result.rewards.currency).toBe(mission.rewards.currency + bonus.s);
    expect(result.rewards.unlocks).toEqual(mission.rewards.unlocks);
    expect(result.rewards.unlocks).not.toBe(mission.rewards.unlocks);
    expect(result.newUnlocks).toEqual(mission.rewards.unlocks);
    expect(result.rewards.ratingBonus).toEqual(bonus);

    // Result stored and returned defensively (mutating returned copy is safe).
    result.newUnlocks.push('tampered');
    expect(system.getLastResult()!.newUnlocks).toEqual(mission.rewards.unlocks);
    expect(system.complete()).toEqual(system.getLastResult());

    // Events and toasts fired along the way.
    const types = events.map((e) => e.type);
    expect(types).toContain('mission:completed');
    expect(types).toContain('mission:ready');
    expect(types).toContain('mission:wave-cleared');
    expect(types.filter((t) => t === 'mission:objective-completed').length).toBeGreaterThanOrEqual(7);
    expect(types).toContain('mission:secret-found');
    expect(types).not.toContain('mission:boss-defeated');
    expect(toasts.length).toBeGreaterThan(0);
    // update() after completion does not advance the clock.
    const frozen = runtime.elapsed;
    system.update(10);
    expect(runtime.elapsed).toBe(frozen);
  });

  it('rates slower, wounded and incomplete-optional runs lower and pays matching bonuses', () => {
    const mission = getMission('ch1-m1')!;
    const bonus = mission.rewards.ratingBonus!;

    // Wounded (0.5), all optional objectives, very slow → B (1 + 2 + 0 + 1 = 4).
    const b = makeSystem();
    const bResult = runMission(b.system, 'ch1-m1', { optional: true, secret: false, preSeconds: 500, healthFactor: 0.5 });
    expect(bResult.success).toBe(true);
    expect(bResult.optionalCompleted).toBe(2);
    expect(bResult.rating).toBe('B');
    expect(bResult.rewards.currency).toBe(mission.rewards.currency + bonus.b);
    expect(mission.rewards.currency + bonus.b).toBeLessThan(mission.rewards.currency + bonus.s);

    // Wounded (0.2), no optional, slow, low score → C with no currency bonus.
    const c = makeSystem();
    c.system.startMission('ch1-m1');
    // Only clear the waves (8 kills = 800 score) and required objectives, slowly.
    c.system.update(500);
    for (const _w of mission.waves) {
      void _w;
      killWave(c.system, mission);
    }
    satisfyObjectives(c.system, mission, { optional: false });
    expect(c.system.isReadyToComplete()).toBe(true);
    const cResult = c.system.complete({ healthFactor: 0.2 });
    expect(cResult.rating).toBe('C');
    expect(cResult.rewards.currency).toBe(mission.rewards.currency);
    expect(cResult.optionalCompleted).toBe(0);

    // Clean, fast, wounded-free run without optional objectives but with a
    // modest extra combo → A (2 + 0 + 2 + 1 = 5) and the "A" bonus.
    const a = makeSystem();
    a.system.startMission('ch1-m1');
    killWave(a.system, mission);
    killWave(a.system, mission);
    a.system.handleGameEvent({ type: 'combo:banked', points: 300, multiplier: 1, total: 0, comboScore: 300, trickCount: 1 });
    satisfyObjectives(a.system, mission, { optional: false });
    expect(a.system.isReadyToComplete()).toBe(true);
    const aResult = a.system.complete({ healthFactor: 1 });
    expect(aResult.optionalCompleted).toBe(0);
    expect(aResult.rating).toBe('A');
    expect(aResult.rewards.currency).toBe(mission.rewards.currency + bonus.a);
  });

  it('fails gracefully when complete() is called before requirements are met', () => {
    const { system, events } = makeSystem();
    expect(() => system.complete()).toThrow();
    system.startMission('ch1-m1');
    expect(system.isReadyToComplete()).toBe(false);
    const failed = system.complete();
    expect(failed.success).toBe(false);
    expect(failed.rating).toBe('C');
    expect(failed.rewards).toEqual({ xp: 0, currency: 0, unlocks: [] });
    expect(failed.newUnlocks).toEqual([]);
    expect(active(system).status).toBe('failed');
    expect(system.isReadyToComplete()).toBe(false);
    expect(events.some((e) => e.type === 'mission:failed')).toBe(true);
    // Further events/updates are ignored once failed.
    system.update(10);
    expect(active(system).elapsed).toBe(0);
    system.handleGameEvent({
      type: 'trick:completed', trickId: 'kickflip', name: 'Kickflip', definitionId: 'kickflip', category: 'flip', points: 100, quality: 1,
    });
    expect(active(system).tricksLanded).toBe(0);
  });

  it('requires waves to be cleared even when all objectives are done', () => {
    const { system } = makeSystem();
    const mission = getMission('ch1-m1')!;
    system.startMission('ch1-m1');
    system.advanceWave();
    // Defeat enough enemies for the eliminate objective without clearing the wave.
    for (let i = 0; i < 5; i++) system.onEnemyDefeated({ archetypeId: 'goon', score: 100 });
    satisfyObjectives(system, mission, { optional: true });
    expect(active(system).objectives.every((o) => o.completed)).toBe(true);
    expect(active(system).wavesCleared).toBe(0);
    expect(system.isReadyToComplete()).toBe(false);
    expect(system.complete(true).success).toBe(false);
    expect(active(system).status).toBe('failed');
  });

  it('runs a boss mission: boss wave radio, boss defeat requirement and completion', () => {
    const { system, radios, events } = makeSystem();
    const mission = getMission('ch1-m3')!;
    const runtime = system.startMission('ch1-m3')!;
    expect(runtime.bossId).toBe('fun-police-commissioner');
    expect(runtime.bossDefeated).toBe(false);

    killWave(system, mission); // wave 1
    killWave(system, mission); // wave 2

    // Wave 3 contains the boss as the last entry.
    const bossWave = system.advanceWave()!;
    expect(bossWave.id).toBe('ch1-m3-w3');
    expect(bossWave.entries[bossWave.entries.length - 1].archetypeId).toBe('boss');
    expect(events.some((e) => e.type === 'mission:wave-started' && e.waveIndex === 2)).toBe(true);
    // The boss line is queued when the boss wave starts and plays once the earlier lines finish.
    for (let i = 0; i < 8; i++) system.update(6);
    expect(radios.some((r) => r?.speaker === RADIO_SPEAKERS.shred && r.text.includes('Commissioner'))).toBe(true);

    // Defeat every non-boss enemy in the boss wave.
    for (const entry of bossWave.entries) {
      if (entry.archetypeId === 'boss') continue;
      for (let i = 0; i < entry.count; i++) system.onEnemyDefeated({ archetypeId: entry.archetypeId, score: 100 });
    }
    satisfyObjectives(system, mission, { optional: true, secret: true });
    expect(objectiveState(system, 'defeat-commissioner')!.completed).toBe(false);
    expect(system.isReadyToComplete()).toBe(false);

    // Clearing the wave without the boss does not make the mission ready.
    expect(system.onWaveCleared()).toBe(true);
    expect(runtime.wavesCleared).toBe(3);
    expect(runtime.bossDefeated).toBe(false);
    expect(system.isReadyToComplete()).toBe(false);
    expect(system.advanceWave()).toBeNull();

    // Wrong boss ids are ignored; the chapter boss completes the boss objective.
    expect(system.onBossDefeated('forklift-king')).toBe(false);
    expect(system.onBossDefeated('fun-police-commissioner')).toBe(true);
    expect(system.onBossDefeated('fun-police-commissioner')).toBe(false);
    expect(runtime.bossDefeated).toBe(true);
    expect(objectiveState(system, 'defeat-commissioner')!.completed).toBe(true);
    expect(events.some((e) => e.type === 'mission:boss-defeated' && e.bossId === 'fun-police-commissioner')).toBe(true);
    expect(system.isReadyToComplete()).toBe(true);

    const result = system.complete(true);
    expect(result.success).toBe(true);
    expect(result.rating).toBe('S');
    expect(system.getLastResult()).toEqual(result);
  });

  it('accepts boss defeat via onEnemyDefeated({archetypeId:"boss", bossId}) in either order', () => {
    const mission = getMission('ch2-m3')!;
    const { system } = makeSystem();
    system.startMission('ch2-m3');
    // Boss defeated before the final wave is cleared.
    killWave(system, mission);
    killWave(system, mission);
    const wave = system.advanceWave()!;
    const bossEntry = wave.entries.find((e) => e.archetypeId === 'boss')!;
    system.onEnemyDefeated({ archetypeId: 'boss', bossId: 'forklift-king', score: 900 });
    for (const entry of wave.entries) {
      if (entry.archetypeId === 'boss') continue;
      for (let i = 0; i < entry.count; i++) system.onEnemyDefeated({ archetypeId: entry.archetypeId, score: 150 });
    }
    satisfyObjectives(system, mission, { optional: true, secret: true });
    // Boss is dead and objectives are done, but the wave has not been reported cleared yet.
    expect(active(system).bossDefeated).toBe(true);
    expect(system.isReadyToComplete()).toBe(false);
    expect(bossEntry.count).toBe(1);
    expect(system.onWaveCleared()).toBe(true);
    expect(system.isReadyToComplete()).toBe(true);
    const result = system.complete();
    expect(result.success).toBe(true);
    expect(result.rewards.unlocks).toEqual(mission.rewards.unlocks);
  });

  it('mirrors the Game loop: syncWaves auto-clear, advanceWave chaining and boss double-notification', () => {
    const { system } = makeSystem();
    const mission = getMission('ch1-m3')!;
    system.startMission('ch1-m3');
    let wave = system.advanceWave();
    let guard = 0;
    while (wave) {
      expect(guard++).toBeLessThan(10);
      // Frame with live enemies: must not clear the wave.
      system.syncWaves(wave.entries.reduce((n, e) => n + e.count, 0));
      expect(system.advanceWave()).toBeNull();
      for (const entry of wave.entries) {
        for (let i = 0; i < entry.count; i++) {
          const isBoss = entry.archetypeId === 'boss';
          const bossId = isBoss ? mission.bossId : undefined;
          if (isBoss && bossId) expect(system.onBossDefeated(bossId)).toBe(true);
          system.onEnemyDefeated({ archetypeId: entry.archetypeId, bossId, score: isBoss ? 500 : 100 });
        }
      }
      // Next frame: live count is zero → wave auto-clears → next wave can spawn.
      system.syncWaves(0);
      wave = system.advanceWave();
    }
    expect(active(system).wavesCleared).toBe(3);
    expect(active(system).bossDefeated).toBe(true);
    expect(active(system).enemiesDefeated).toBe(13);
    satisfyObjectives(system, mission, { optional: true, secret: true });
    expect(system.isReadyToComplete()).toBe(true);
    const result = system.complete({ healthFactor: 0.9 });
    expect(result.success).toBe(true);
    expect(result.rating).toBe('S');
    expect(result.enemiesDefeated).toBe(13);
    expect(result.rewards.currency).toBe(mission.rewards.currency + mission.rewards.ratingBonus!.s);
  });

  it('supports abort, restart and reset', () => {
    const { system, events, radios } = makeSystem();
    expect(system.abort()).toBe(false);
    expect(system.restart()).toBeNull();
    expect(() => system.reset()).not.toThrow();

    system.startMission('ch1-m1');
    system.update(4);
    system.advanceWave();
    system.onEnemyDefeated({ archetypeId: 'goon', score: 100 });
    expect(system.abort()).toBe(true);
    expect(system.getActive()).toBeNull();
    expect(system.getHudState()).toBeNull();
    expect(events.some((e) => e.type === 'mission:aborted')).toBe(true);
    expect(radios[radios.length - 1]).toBeNull();
    // Aborting again is a no-op.
    expect(system.abort()).toBe(false);

    // Restart returns a fresh run of the same mission.
    const restarted = system.restart();
    expect(restarted).not.toBeNull();
    expect(restarted!.missionId).toBe('ch1-m1');
    expect(restarted!.elapsed).toBe(0);
    expect(restarted!.score).toBe(0);
    expect(restarted!.status).toBe('active');
    expect(restarted!.wavesCleared).toBe(0);
    expect(restarted!.objectives.every((o) => !o.completed && o.progress === 0)).toBe(true);
    expect(events.some((e) => e.type === 'mission:restarted' && e.missionId === 'ch1-m1')).toBe(true);
    expect(system.getCurrentWave()!.id).toBe('ch1-m1-w1');

    // Restart during an active run also resets progress.
    system.advanceWave();
    system.onEnemyDefeated({ archetypeId: 'goon', score: 250 });
    expect(active(system).score).toBe(250);
    const again = system.restart();
    expect(again!.score).toBe(0);

    // Complete a mission, then reset clears active + lastResult + restart target.
    const result = runMission(system, 'ch1-m1');
    expect(result.success).toBe(true);
    expect(system.getLastResult()).not.toBeNull();
    // abort() on a completed run is rejected.
    expect(system.abort()).toBe(false);
    system.reset();
    expect(system.getActive()).toBeNull();
    expect(system.getLastResult()).toBeNull();
    expect(system.getHudState()).toBeNull();
    expect(system.restart()).toBeNull();
  });

  it('builds MissionHudState from live runtime data', () => {
    const { system } = makeSystem();
    system.startMission('ch2-m2');
    const hud = system.getHudState('campaign')!;
    expect(hud.mode).toBe('campaign');
    expect(hud.missionId).toBe('ch2-m2');
    expect(hud.missionTitle).toBe('Night Shift at the Trick Warehouse');
    expect(hud.chapterTitle).toBe('Industrial Disagreement');
    expect(hud.stamp).toBe('CLOCKED OUT, THROWN DOWN');
    expect(hud.timeSeconds).toBe(0);
    expect(hud.waveIndex).toBe(0);
    expect(hud.waveCount).toBe(3);
    expect(hud.waveLabel).toBe('After-Hours Crew');
    expect(hud.enemiesRemaining).toBe(4);
    expect(hud.boss).toBeNull();
    expect(hud.comboAnnouncement).toBeNull();
    expect(hud.pendingUpgradeChoices).toBeNull();
    expect(hud.score).toBe(0);
    expect(hud.radio).not.toBeNull();
    expect(hud.radio!.speaker).toBe(RADIO_SPEAKERS.rook);
    expect(hud.objectives).toHaveLength(7);
    expect(hud.objectives.filter((o) => o.optional)).toHaveLength(2);
    expect(hud.objectives.find((o) => o.id === 'kickflip-2')).toMatchObject({
      label: 'Land 2 kickflips on the warehouse floor',
      progress: 0,
      target: 2,
      completed: false,
      optional: false,
    });

    system.update(1.5);
    system.advanceWave();
    system.onEnemyDefeated({ archetypeId: 'enforcer', score: 100 });
    system.handleGameEvent({
      type: 'trick:completed', trickId: 'kickflip', name: 'Kickflip', definitionId: 'kickflip', category: 'flip', points: 100, quality: 1,
    });
    system.getHudState('freedom-run' as const);
    const updated = system.getHudState('campaign')!;
    expect(updated.timeSeconds).toBeCloseTo(1.5, 5);
    expect(updated.enemiesRemaining).toBe(3);
    expect(updated.score).toBe(100);
    expect(updated.objectives.find((o) => o.id === 'kickflip-2')!.progress).toBe(1);
    expect(updated.radio!.remaining).toBeCloseTo(3.5, 5);
    expect(system.getHudState('freedom-run')!.mode).toBe('freedom-run');
  });

  it('tracks recordTrick, addScore and combo-triggered radio', () => {
    const { system, radios } = makeSystem();
    system.startMission('ch1-m2');
    system.recordTrick(250);
    expect(active(system).tricksLanded).toBe(1);
    expect(active(system).score).toBe(250);
    system.addScore(500);
    expect(active(system).score).toBe(750);
    system.addScore(Number.NaN);
    system.addScore(-20);
    expect(active(system).score).toBe(750);

    // Drain the opening radio queue, then bank a big combo to trigger the combo line.
    for (let i = 0; i < 6; i++) system.update(5);
    expect(system.getRadio()).toBeNull();
    system.handleGameEvent({ type: 'combo:banked', points: 400, multiplier: 3, total: 0, comboScore: 1200, trickCount: 4 });
    expect(active(system).score).toBe(1950);
    expect(system.getRadio()?.speaker).toBe(RADIO_SPEAKERS.shred);
    expect(system.getRadio()?.text).toContain('combo');
    expect(radios.some((r) => r?.text.includes('combo'))).toBe(true);
  });

  it('keeps playable data separate: a fresh run starts clean after a completed one', () => {
    const { system } = makeSystem();
    const first = runMission(system, 'ch1-m1', { optional: true, secret: true });
    expect(first.success).toBe(true);
    const second = system.startMission('ch1-m1');
    expect(second).not.toBeNull();
    expect(second!.status).toBe('active');
    expect(second!.score).toBe(0);
    expect(second!.secretFound).toBe(false);
    expect(second!.wavesCleared).toBe(0);
    expect(second!.bossId).toBeNull();
    // Last result persists until the next completion/reset.
    expect(system.getLastResult()!.missionId).toBe('ch1-m1');
    // Previous run's runtime object is no longer active.
    expect(system.getActive()).toBe(second);
  });
});

// ---------------------------------------------------------------------------
// 3. OperationProgression
// ---------------------------------------------------------------------------

describe('OperationProgression basics', () => {
  it('creates sanitised defaults', () => {
    const defaults = createDefaultMastery();
    expect(defaults).toEqual({
      skateXp: 0,
      skateLevel: 1,
      equipmentXp: {},
      districtReputation: { plaza: 0, park: 0, industrial: 0, downtown: 0, waterfront: 0, fortress: 0 },
      garageLevel: 1,
      unlockedUpgrades: [],
      currency: 0,
      styleRank: 0,
      totalEliminations: 0,
      totalStyleEarned: 0,
      missionsCompleted: {},
      bossesDefeated: [],
      collectedSecrets: [],
      ownedWeapons: [],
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
    });
    // Fresh objects every call (no shared references).
    const a = createDefaultMastery();
    a.sandboxSettings.gravityMul = 2;
    a.bossesDefeated.push('x');
    expect(createDefaultMastery().sandboxSettings.gravityMul).toBe(1);
    expect(createDefaultMastery().bossesDefeated).toEqual([]);

    const progression = new OperationProgression(null);
    expect(progression.getMastery()).toEqual(defaults);
    expect(progression.getMastery()).not.toBe(defaults);
    expect(OPERATION_SAVE_KEY).toBe('griptape:operation:v1');
  });

  it('levels up skate XP along a monotonic curve and unlocks titles up to Uncle Sam\'s Favorite Menace', () => {
    expect(xpForSkateLevel(1)).toBe(250);
    expect(xpForSkateLevel(2)).toBeGreaterThan(xpForSkateLevel(1));
    expect(xpForSkateLevel(13)).toBeGreaterThan(xpForSkateLevel(12));
    expect(xpForSkateLevel(25)).toBe(0);
    expect(totalSkateXpForLevel(1)).toBe(0);
    expect(totalSkateXpForLevel(2)).toBe(250);
    expect(totalSkateXpForLevel(3)).toBe(250 + xpForSkateLevel(2));
    expect(totalSkateXpForLevel(26)).toBe(totalSkateXpForLevel(25));
    for (let level = 2; level <= 25; level++) {
      expect(xpForSkateLevel(level - 1)).toBeGreaterThan(0);
      expect(skateLevelForXp(totalSkateXpForLevel(level) - 1)).toBe(level - 1);
      expect(skateLevelForXp(totalSkateXpForLevel(level))).toBe(level);
    }
    expect(skateLevelForXp(-50)).toBe(1);
    expect(skateLevelForXp(0)).toBe(1);
    expect(skateTitleForLevel(1)).toBe('Sidewalk Regular');
    expect(skateTitleForLevel(2)).toBe('Curb Apprentice');
    expect(skateTitleForLevel(12)).toBe('Uncle Sam\'s Favorite Menace');
    expect(skateTitleForLevel(25)).toBe('Uncle Sam\'s Favorite Menace');
    expect(skateTitleForLevel(99)).toBe(SKATE_TITLES[SKATE_TITLES.length - 1]);
    expect(SKATE_TITLES[SKATE_TITLES.length - 1]).toBe('Uncle Sam\'s Favorite Menace');

    const p = new OperationProgression(null);
    const before = p.getView();
    expect(before.skateTitle).toBe('Sidewalk Regular');
    expect(before.nextSkateXp).toBe(xpForSkateLevel(1));

    const first = p.addXp(100, 'test');
    expect(first).toEqual({ leveledUp: false, newLevel: 1 });
    const second = p.addXp(150, 'test');
    expect(second).toEqual({ leveledUp: true, newLevel: 2 });
    expect(p.getMastery().skateXp).toBe(250);
    expect(p.getMastery().skateLevel).toBe(2);
    expect(p.getView().skateTitle).toBe('Curb Apprentice');
    expect(p.getView().nextSkateXp).toBe(totalSkateXpForLevel(3) - 250);

    // Invalid amounts do nothing.
    expect(p.addXp(0)).toEqual({ leveledUp: false, newLevel: 2 });
    expect(p.addXp(-100)).toEqual({ leveledUp: false, newLevel: 2 });
    expect(p.addXp(Number.NaN)).toEqual({ leveledUp: false, newLevel: 2 });
    expect(p.getMastery().skateXp).toBe(250);

    // Big jump reaches the top title.
    const jump = p.addXp(totalSkateXpForLevel(12) - 250);
    expect(jump.leveledUp).toBe(true);
    expect(jump.newLevel).toBe(12);
    expect(p.getView().skateTitle).toBe('Uncle Sam\'s Favorite Menace');
    const maxed = p.addXp(totalSkateXpForLevel(25));
    expect(maxed.newLevel).toBe(25);
    expect(p.getView().nextSkateXp).toBe(0);
  });

  it('tracks equipment XP and levels per weapon', () => {
    const p = new OperationProgression(null);
    expect(equipmentLevelForXp(0)).toBe(1);
    expect(equipmentLevelForXp(199)).toBe(1);
    expect(equipmentLevelForXp(200)).toBe(2);
    expect(equipmentLevelForXp(800)).toBe(3);
    expect(equipmentLevelForXp(1800)).toBe(4);
    expect(equipmentLevelForXp(1e12)).toBe(20);

    expect(p.addEquipmentXp('liberty-belle', 150)).toEqual({ leveledUp: false, level: 1 });
    expect(p.getMastery().equipmentXp['liberty-belle']).toBe(150);
    expect(p.addEquipmentXp('liberty-belle', 50)).toEqual({ leveledUp: true, level: 2 });
    expect(p.addEquipmentXp('liberty-belle', 0)).toEqual({ leveledUp: false, level: 2 });
    expect(p.addEquipmentXp('', 500)).toEqual({ leveledUp: false, level: 1 });
    expect(p.addEquipmentXp('eagle-one', 1800)).toEqual({ leveledUp: true, level: 4 });
    expect(p.getEquipmentLevel('eagle-one')).toBe(4);
    expect(p.getEquipmentLevel('unknown')).toBe(1);
  });

  it('handles currency and spending', () => {
    const p = new OperationProgression(null);
    expect(p.addCurrency(500)).toBe(500);
    expect(p.addCurrency(0)).toBe(500);
    expect(p.addCurrency(-100)).toBe(500);
    expect(p.addCurrency(Number.POSITIVE_INFINITY)).toBe(500);
    expect(p.addCurrency(25.9)).toBe(525);
    expect(p.spendCurrency(0)).toBe(false);
    expect(p.spendCurrency(-5)).toBe(false);
    expect(p.spendCurrency(600)).toBe(false);
    expect(p.getMastery().currency).toBe(525);
    expect(p.spendCurrency(525)).toBe(true);
    expect(p.getMastery().currency).toBe(0);
    expect(p.spendCurrency(1)).toBe(false);
  });

  it('records style, eliminations, secrets and district reputation', () => {
    const p = new OperationProgression(null);
    expect(p.recordStyle(120)).toBe(120);
    expect(p.recordStyle(80)).toBe(200);
    expect(p.recordStyle(-10)).toBe(200);
    expect(p.getMastery().styleRank).toBe(200);
    expect(p.getMastery().totalStyleEarned).toBe(200);

    expect(p.recordElimination()).toBe(1);
    expect(p.recordElimination(4)).toBe(5);
    expect(p.recordElimination(0)).toBe(5);
    expect(p.recordElimination(Number.NaN)).toBe(5);

    expect(p.recordSecret('secret-ch1-m1')).toBe(true);
    expect(p.recordSecret('secret-ch1-m1')).toBe(false);
    expect(p.recordSecret('__proto__')).toBe(false);
    expect(p.getMastery().collectedSecrets).toEqual(['secret-ch1-m1']);

    expect(p.addReputation('plaza', 12)).toBe(12);
    expect(p.addReputation('fortress', 7)).toBe(7);
    expect(p.addReputation('plaza', -100)).toBe(0);
    // Unknown district is ignored.
    expect(p.addReputation('atlantis' as never, 50)).toBe(0);
    expect(p.getMastery().districtReputation.park).toBe(0);
  });
});

describe('OperationProgression unlocks and catalogues', () => {
  const weapons: WeaponDefinition[] = [
    makeWeapon('starter-gun', req('default')),
    makeWeapon('level-gun', req('level', { level: 2 })),
    makeWeapon('mission-gun', req('mission', { missionId: 'ch1-m1' })),
    makeWeapon('second-mission-gun', req('mission', { missionId: 'ch1-m2' })),
    makeWeapon('boss-gun', req('boss', { bossId: 'fun-police-commissioner' })),
    makeWeapon('shop-gun', req('currency', { cost: 1000 })),
    makeWeapon('style-gun', req('style-rank', { level: 10 })),
    makeWeapon('challenge-gun', req('challenge', { challengeId: 'ch1-m2' })),
    makeWeapon('secret-gun', req('collection', { description: 'Discover every hidden secret collectible in Marisol Bay.' })),
  ];
  const components: ComponentDefinition[] = [
    makeComponent('starter-holo', req('default')),
    makeComponent('level-holo', req('level', { level: 3 })),
    makeComponent('shop-holo', req('currency', { cost: 500 })),
    makeComponent('boss-holo', req('boss', { bossId: 'fun-police-commissioner' })),
    makeComponent('lighting-a', req('collection', { description: 'Unlock all lighting and presentation components.' }), 'lighting'),
    makeComponent('presentation-b', req('collection', { description: 'Unlock all lighting and presentation components.' }), 'presentation'),
  ];

  it('syncs default unlocks and evaluates each requirement type', () => {
    const storage = new FakeStorage();
    const p = new OperationProgression(storage, { weapons, components });
    // Nothing is owned before the catalog sync.
    expect(p.ownsWeapon('starter-gun')).toBe(false);
    expect(p.isWeaponUnlocked(weapons[0])).toBe(true); // default requirement evaluates true
    const first = p.syncUnlockedCatalog(weapons, components);
    expect(first.newWeapons).toEqual(['starter-gun']);
    expect(first.newComponents).toEqual(['starter-holo']);
    expect(p.ownsWeapon('starter-gun')).toBe(true);
    expect(p.ownsComponent('starter-holo')).toBe(true);
    expect(p.syncUnlockedCatalog(weapons, components)).toEqual({ newWeapons: [], newComponents: [] });

    // level
    expect(p.isWeaponUnlocked(weapons[1])).toBe(false);
    p.addXp(totalSkateXpForLevel(2));
    expect(p.isWeaponUnlocked(weapons[1])).toBe(true);
    expect(p.ownsWeapon('level-gun')).toBe(false); // not yet synced into owned list
    expect(p.syncUnlockedCatalog(weapons, components).newWeapons).toEqual(['level-gun']);
    expect(p.isComponentUnlocked(components[1])).toBe(false); // level 3 needed
    p.addXp(totalSkateXpForLevel(3) - p.getMastery().skateXp);
    const level3 = p.syncUnlockedCatalog(weapons, components);
    expect(level3.newComponents).toEqual(['level-holo']);

    // mission + boss
    expect(p.isWeaponUnlocked(weapons[2])).toBe(false);
    expect(p.isWeaponUnlocked(weapons[4])).toBe(false);
    const missionBefore = p.isWeaponUnlocked(weapons[7]);
    expect(missionBefore).toBe(false); // challenge-gun needs ch1-m2
    p.recordMissionResult(syntheticResult('ch1-m1'));
    expect(p.ownsWeapon('mission-gun')).toBe(true);
    expect(p.ownsWeapon('boss-gun')).toBe(false);
    expect(p.isWeaponUnlocked(weapons[3])).toBe(false); // ch1-m2 not done yet
    expect(p.isWeaponUnlocked(weapons[7])).toBe(false); // challenge ch1-m2 still pending
    p.recordMissionResult(syntheticResult('ch1-m3'));
    expect(p.ownsWeapon('boss-gun')).toBe(true);
    expect(p.ownsComponent('boss-holo')).toBe(true);
    // Recording ch1-m3 alone does not complete ch1-m2, so its mission reward stays locked.
    expect(p.isWeaponUnlocked(weapons[3])).toBe(false);
    expect(p.ownsWeapon('second-mission-gun')).toBe(false);
    expect(p.isWeaponUnlocked(weapons[7])).toBe(false);
    p.recordMissionResult(syntheticResult('ch1-m2'));
    expect(p.ownsWeapon('second-mission-gun')).toBe(true);

    // challenge (backed by a recorded mission id): satisfied once ch1-m2 is completed.
    expect(p.isWeaponUnlocked(weapons[7])).toBe(true);
    // The post-reward catalog sync already added the newly satisfied weapon.
    expect(p.ownsWeapon('challenge-gun')).toBe(true);
    // requirementSatisfied checks challengeId against completed mission results.
    expect(requirementSatisfied(p.getMastery(), weapons[7].unlock)).toBe(true);

    // style-rank
    expect(p.isWeaponUnlocked(weapons[6])).toBe(false);
    p.recordStyle(10);
    expect(p.isWeaponUnlocked(weapons[6])).toBe(true);

    // collection: all secrets
    expect(p.isWeaponUnlocked(weapons[8])).toBe(false);
    for (const m of MISSIONS) p.recordSecret(m.secret!.id);
    expect(p.isWeaponUnlocked(weapons[8])).toBe(true);
    expect(p.ownsWeapon('secret-gun')).toBe(false);
    expect(p.syncUnlockedCatalog(weapons, components).newWeapons).toContain('secret-gun');

    // collection: all lighting/presentation components owned
    expect(p.isComponentUnlocked(components[4])).toBe(false);
    expect(p.canUnlock(components[4])).toBe(false);
    p.unlockComponent('lighting-a');
    p.unlockComponent('presentation-b');
    expect(p.isComponentUnlocked(components[4])).toBe(true);
    // Explicitly owned parts are not reported as new by the sync and never duplicate.
    expect(p.syncUnlockedCatalog(weapons, components).newComponents).not.toContain('lighting-a');
    expect(p.getMastery().ownedComponents.filter((id) => id === 'lighting-a')).toHaveLength(1);
  });

  it('handles currency purchases and passive claims via canUnlock/tryPurchaseUnlock', () => {
    const p = new OperationProgression(new FakeStorage(), { weapons, components });
    p.syncUnlockedCatalog(weapons, components);
    expect(p.canUnlock(weapons[5])).toBe(false);
    expect(p.tryPurchaseUnlock(weapons[5])).toBe(false);
    p.addCurrency(1500);
    // Currency items are never auto-unlocked by isWeaponUnlocked.
    expect(p.isWeaponUnlocked(weapons[5])).toBe(false);
    expect(p.canUnlock(weapons[5])).toBe(true);
    expect(p.tryPurchaseUnlock(weapons[5])).toBe(true);
    expect(p.ownsWeapon('shop-gun')).toBe(true);
    expect(p.isWeaponUnlocked(weapons[5])).toBe(true);
    expect(p.getMastery().currency).toBe(500);
    expect(p.canUnlock(weapons[5])).toBe(false);
    expect(p.tryPurchaseUnlock(weapons[5])).toBe(false);

    // Component purchase at exactly the remaining balance.
    expect(p.tryPurchaseUnlock(components[2])).toBe(true);
    expect(p.ownsComponent('shop-holo')).toBe(true);
    expect(p.getMastery().currency).toBe(0);

    // Passive requirements can be claimed for free once satisfied.
    expect(p.canUnlock(weapons[2])).toBe(false); // mission ch1-m1 not done
    p.recordMissionResult(syntheticResult('ch1-m1'));
    // recordMissionResult already synced it into ownedWeapons.
    expect(p.ownsWeapon('mission-gun')).toBe(true);
    expect(p.canUnlock(weapons[2])).toBe(false); // already owned
    expect(p.tryPurchaseUnlock(weapons[2])).toBe(false);

    // A satisfied requirement that has not yet been synced can be claimed for free.
    const claim = new OperationProgression(null);
    const gated = makeWeapon('gated-gun', req('level', { level: 2 }));
    expect(claim.canUnlock(gated)).toBe(false);
    expect(claim.tryPurchaseUnlock(gated)).toBe(false);
    claim.addXp(totalSkateXpForLevel(2));
    expect(claim.isWeaponUnlocked(gated)).toBe(true);
    expect(claim.ownsWeapon('gated-gun')).toBe(false);
    expect(claim.canUnlock(gated)).toBe(true);
    expect(claim.tryPurchaseUnlock(gated)).toBe(true);
    expect(claim.ownsWeapon('gated-gun')).toBe(true);
    expect(claim.canUnlock(gated)).toBe(false);
    expect(claim.tryPurchaseUnlock(gated)).toBe(false);
  });

  it('reconciles mixed reward ids once real catalogues are supplied', () => {
    const storage = new FakeStorage();
    // Without catalogues, reward ids are provisionally owned as weapons.
    const blind = new OperationProgression(storage);
    const res = syntheticResult('ch1-m1');
    const out = blind.recordMissionResult(res);
    expect(out.newUnlocks).toEqual(['the-small-amendment', 'holo-ammo-odometer']);
    expect(blind.ownsWeapon('the-small-amendment')).toBe(true);
    expect(blind.ownsWeapon('holo-ammo-odometer')).toBe(true);
    expect(blind.ownsComponent('holo-ammo-odometer')).toBe(false);

    // Syncing real catalogues moves the component id to ownedComponents.
    const synced = blind.syncUnlockedCatalog(WEAPON_DEFINITIONS, COMPONENT_DEFINITIONS);
    expect(blind.ownsWeapon('holo-ammo-odometer')).toBe(false);
    expect(blind.ownsComponent('holo-ammo-odometer')).toBe(true);
    expect(blind.ownsWeapon('the-small-amendment')).toBe(true);
    expect(WEAPON_BY_ID['the-small-amendment']).toBeDefined();
    expect(COMPONENT_BY_ID['holo-ammo-odometer']).toBeDefined();
    // Real default weapons/components are added on sync, plus level-2 items
    // (ch1-m1's 500 XP already reached skate level 2).
    const defaultWeapons = WEAPON_DEFINITIONS.filter((w) => w.unlock.type === 'default').map((w) => w.id).sort();
    expect(defaultWeapons).toEqual(['freedom-machine', 'liberty-belle']);
    expect([...synced.newWeapons].sort()).toEqual([...defaultWeapons, 'pocket-patriot'].sort());
    expect(synced.newComponents).toContain('holo-liberty-reticle');
    expect(synced.newComponents).toContain('arcade-pixel-confetti'); // level 2
    expect(blind.ownsWeapon('pocket-patriot')).toBe(true);
    // Synced defaults are not reported as new on subsequent syncs.
    expect(blind.syncUnlockedCatalog(WEAPON_DEFINITIONS, COMPONENT_DEFINITIONS)).toEqual({ newWeapons: [], newComponents: [] });
  });

  it('aligns every campaign reward id with the real weapon/component catalogues', () => {
    // Every unlock id awarded by a mission exists in one of the real catalogues.
    for (const mission of MISSIONS) {
      for (const id of mission.rewards.unlocks) {
        expect(Boolean(WEAPON_BY_ID[id]) || Boolean(COMPONENT_BY_ID[id]), `missing catalogue entry for ${id}`).toBe(true);
      }
    }
    // Real catalogues reference our mission ids and boss ids.
    for (const weapon of WEAPON_DEFINITIONS) {
      const u = weapon.unlock;
      if (u.type === 'mission' && u.missionId) expect(getMission(u.missionId), `${weapon.id} -> ${u.missionId}`).not.toBeNull();
      if (u.type === 'boss' && u.bossId) expect(BOSS_IDS).toContain(u.bossId);
    }
    for (const component of COMPONENT_DEFINITIONS) {
      const u = component.unlock;
      if (u.type === 'mission' && u.missionId) expect(getMission(u.missionId), `${component.id} -> ${u.missionId}`).not.toBeNull();
      if (u.type === 'boss' && u.bossId) expect(BOSS_IDS).toContain(u.bossId);
    }

    // End-to-end: first mission completed through CampaignSystem + real catalogues.
    const storage = new FakeStorage();
    const progression = new OperationProgression(storage);
    const firstSync = progression.syncUnlockedCatalog(WEAPON_DEFINITIONS, COMPONENT_DEFINITIONS);
    const defaultWeaponIds = WEAPON_DEFINITIONS.filter((w) => w.unlock.type === 'default').map((w) => w.id);
    expect(defaultWeaponIds).toEqual(['liberty-belle', 'freedom-machine']);
    expect([...firstSync.newWeapons].sort()).toEqual([...defaultWeaponIds].sort());
    expect(firstSync.newComponents).toContain('holo-liberty-reticle');
    expect(progression.isWeaponUnlocked(WEAPON_BY_ID['liberty-belle'])).toBe(true);
    expect(progression.ownsWeapon('liberty-belle')).toBe(true);
    // reward id sanity: the headliners are real catalogue entries
    expect(WEAPON_BY_ID['the-small-amendment']).toBeDefined();
    expect(COMPONENT_BY_ID['holo-ammo-odometer']).toBeDefined();

    const { system } = makeSystem();
    const result = runMission(system, 'ch1-m1', { optional: true, secret: true });
    expect(result.success).toBe(true);
    const outcome = progression.recordMissionResult(result, { weaponIds: ['liberty-belle'] });
    expect(outcome.leveledUp).toBe(true); // 500 XP crosses level 2 at 250
    expect(outcome.currencyEarned).toBe(result.rewards.currency);
    expect(outcome.newUnlocks).toContain('the-small-amendment');
    expect(outcome.newUnlocks).toContain('holo-ammo-odometer');
    expect(progression.ownsWeapon('the-small-amendment')).toBe(true);
    expect(progression.ownsComponent('holo-ammo-odometer')).toBe(true);
    expect(progression.ownsWeapon('holo-ammo-odometer')).toBe(false);
    // Collection sync happened after rewards: level-2 item becomes owned via requirement.
    expect(outcome.masteryUnlocked).toContain('arcade-pixel-confetti');
    expect(progression.ownsComponent('arcade-pixel-confetti')).toBe(true);
    // Weapons unlocked by a mission/boss requirement only arrive once satisfied.
    expect(progression.ownsWeapon('washingtons-revenge')).toBe(false); // needs ch1-m3
    expect(progression.ownsWeapon('uncle-slam')).toBe(false); // needs boss fun-police-commissioner
    expect(progression.getMastery().equipmentXp['liberty-belle']).toBe(Math.round(result.rewards.xp * 0.25));
    expect(progression.getMastery().missionsCompleted['ch1-m1']?.success).toBe(true);
    expect(progression.getView(WEAPON_DEFINITIONS.length, COMPONENT_DEFINITIONS.length).unlockedMissionIds).toEqual(['ch1-m1', 'ch1-m2']);
  });

  it('evaluates catalogue-aware collection meta-requirements without recursion', () => {
    const storage = new FakeStorage();
    const p = new OperationProgression(storage, { weapons, components });
    p.syncUnlockedCatalog(weapons, components);
    // "Own every weapon": catalog has 9 synthetic weapons; owning all satisfies it.
    const allWeaponsReq = req('collection', { description: 'Own every weapon in the arsenal.' });
    const everyWeapon = makeWeapon('arsenal-gun', allWeaponsReq);
    const catalog = [...weapons, everyWeapon];
    expect(p.isWeaponUnlocked(everyWeapon)).toBe(false);
    for (const w of weapons) p.unlockWeapon(w.id);
    expect(p.isWeaponUnlocked(everyWeapon)).toBe(true);
    expect(p.ownsWeapon('arsenal-gun')).toBe(false);
    expect(p.syncUnlockedCatalog(catalog, components).newWeapons).toContain('arsenal-gun');
    expect(p.ownsWeapon('arsenal-gun')).toBe(true);

    // "Own at least 80 different components" checks the owned component count.
    const countReq = req('collection', { description: 'Own at least 80 different components.' });
    const countComp = makeComponent('collector-holo', countReq);
    expect(p.isComponentUnlocked(countComp)).toBe(false);
    for (let i = 0; i < 80; i++) p.unlockComponent(`filler-${i}`);
    expect(p.isComponentUnlocked(countComp)).toBe(true);

    // "Earn an S rating on all 15 campaign missions" checks stored S ratings.
    const sReq = req('collection', { description: 'Earn an S rating on all 15 campaign missions.' });
    const sGun = makeWeapon('s-rank-gun', sReq);
    expect(p.isWeaponUnlocked(sGun)).toBe(false);
    for (const m of MISSIONS) p.recordMissionResult(syntheticResult(m.id, { rating: 'S' }));
    expect(p.isWeaponUnlocked(sGun)).toBe(true);
  });
});

describe('OperationProgression mission results', () => {
  it('applies first-time rewards, unlocks, bosses, reputation and equipment XP', () => {
    const storage = new FakeStorage();
    const p = new OperationProgression(storage);
    // Complete the earlier chapter missions first so the chapter can finish.
    p.recordMissionResult(syntheticResult('ch1-m1'));
    p.recordMissionResult(syntheticResult('ch1-m2'));
    const before = p.getMastery();
    const beforeXp = before.skateXp;
    const beforeCurrency = before.currency;
    const beforePlaza = before.districtReputation.plaza;
    const beforeLevel = before.skateLevel;
    expect(p.getView().completedChapterIds).toEqual([]);

    const { system } = makeSystem();
    const mission = getMission('ch1-m3')!;
    const result = runMission(system, 'ch1-m3', { optional: true, secret: true });
    expect(result.success).toBe(true);
    expect(result.rating).toBe('S');
    expect(result.secretFound).toBe(true);

    const out = p.recordMissionResult(result, { weaponIds: ['liberty-belle', 'boom-board'] });
    const mastery = p.getMastery();
    const bonus = mission.rewards.ratingBonus!;
    expect(out.currencyEarned).toBe(mission.rewards.currency + bonus.s);
    expect(mastery.currency).toBe(beforeCurrency + mission.rewards.currency + bonus.s);
    expect(mastery.skateXp).toBe(beforeXp + mission.rewards.xp);
    expect(mastery.skateLevel).toBe(skateLevelForXp(mastery.skateXp));
    expect(out.leveledUp).toBe(mastery.skateLevel > beforeLevel);
    expect(out.leveledUp).toBe(true);
    expect(out.newUnlocks).toEqual(mission.rewards.unlocks);
    for (const id of mission.rewards.unlocks) expect(mastery.ownedWeapons).toContain(id);
    expect(new Set(mastery.ownedWeapons).size).toBe(mastery.ownedWeapons.length);
    expect(mastery.missionsCompleted['ch1-m3']).toMatchObject({ success: true, rating: 'S', secretFound: true });
    expect(mastery.bossesDefeated).toEqual(['fun-police-commissioner']);
    expect(mastery.collectedSecrets).toEqual(['secret-ch1-m3']);
    expect(mastery.districtReputation.plaza).toBe(beforePlaza + 20); // S rating
    expect(mastery.selectedMode).toBe('campaign');
    expect(mastery.equipmentXp['liberty-belle']).toBe(Math.round(mission.rewards.xp * 0.25));
    expect(mastery.equipmentXp['boom-board']).toBe(Math.round(mission.rewards.xp * 0.25));
    expect(out.masteryUnlocked).toEqual([]);

    // Persisted automatically on mutation.
    const raw = storage.getItem(OPERATION_SAVE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!);
    expect(parsed.version).toBe(1);
    expect(parsed.mastery.currency).toBe(mastery.currency);

    // View reflects campaign progression.
    const view = p.getView();
    expect(view.completedChapterIds).toEqual(['ch1']);
    expect(view.defeatedBossIds).toEqual(['fun-police-commissioner']);
    expect(view.unlockedMissionIds).toEqual(['ch1-m1', 'ch1-m2', 'ch1-m3', 'ch2-m1']);
    expect(view.skateTitle).toBe(skateTitleForLevel(mastery.skateLevel));
    expect(view.nextSkateXp).toBeGreaterThan(0);
  });

  it('adds the rating bonus only when the result did not already include it', () => {
    const mission = getMission('ch1-m2')!;
    const bonus = mission.rewards.ratingBonus!;

    // Base-only rewards (hand-built result): bonus added once.
    const a = new OperationProgression(null);
    const baseOnly = syntheticResult('ch1-m2', {
      rating: 'A',
      rewards: {
        xp: mission.rewards.xp,
        currency: mission.rewards.currency,
        unlocks: [...mission.rewards.unlocks],
        ratingBonus: { ...bonus },
      },
    });
    const outA = a.recordMissionResult(baseOnly);
    expect(outA.currencyEarned).toBe(mission.rewards.currency + bonus.a);
    expect(a.getMastery().currency).toBe(mission.rewards.currency + bonus.a);

    // Campaign-style rewards (bonus already baked in): not doubled.
    const b = new OperationProgression(null);
    const baked = syntheticResult('ch1-m2', { rating: 'A' });
    expect(baked.rewards.currency).toBe(mission.rewards.currency + bonus.a);
    const outB = b.recordMissionResult(baked);
    expect(outB.currencyEarned).toBe(mission.rewards.currency + bonus.a);
    expect(b.getMastery().currency).toBe(mission.rewards.currency + bonus.a);

    // C rating has no bonus.
    const c = new OperationProgression(null);
    const cResult = syntheticResult('ch1-m2', { rating: 'C' });
    const outC = c.recordMissionResult(cResult);
    expect(outC.currencyEarned).toBe(mission.rewards.currency);
  });

  it('reduces XP/currency to 35% on repeats and never duplicates unlocks or bosses', () => {
    const storage = new FakeStorage();
    const p = new OperationProgression(storage);
    const mission = getMission('ch1-m2')!;
    const { system } = makeSystem();

    const first = runMission(system, 'ch1-m2', { optional: true, secret: true });
    const out1 = p.recordMissionResult(first);
    expect(out1.newUnlocks).toEqual(mission.rewards.unlocks);
    const afterFirst = p.getMastery();
    const firstXp = afterFirst.skateXp;
    const firstCurrency = afterFirst.currency;
    const firstRep = afterFirst.districtReputation.plaza;
    const firstEquip = afterFirst.equipmentXp['liberty-belle'] ?? 0;

    // Second, faster, higher-scoring S run.
    const second = runMission(system, 'ch1-m2', { optional: true, secret: true });
    const better = { ...second, score: second.score + 5000, timeSeconds: 1 };
    const out2 = p.recordMissionResult(better, { weaponIds: ['liberty-belle'] });
    const afterSecond = p.getMastery();
    const expectedCurrency = Math.round(first.rewards.currency * 0.35);
    const expectedXp = Math.round(first.rewards.xp * 0.35);
    expect(out2.currencyEarned).toBe(expectedCurrency);
    expect(out2.newUnlocks).toEqual([]);
    expect(out2.leveledUp).toBe(false);
    expect(afterSecond.currency).toBe(firstCurrency + expectedCurrency);
    expect(afterSecond.skateXp).toBe(firstXp + expectedXp);
    expect(afterSecond.districtReputation.plaza).toBe(firstRep + Math.round(20 * 0.35));
    expect(afterSecond.equipmentXp['liberty-belle']).toBe(firstEquip + Math.max(1, Math.round(expectedXp * 0.25)));
    expect(afterSecond.ownedWeapons.filter((id) => id === 'boom-board')).toHaveLength(1);
    expect(afterSecond.bossesDefeated).toEqual([]);
    expect(afterSecond.collectedSecrets).toEqual(['secret-ch1-m2']);
    // Best result is kept (higher score for the same rating).
    expect(afterSecond.missionsCompleted['ch1-m2']?.score).toBe(better.score);
    expect(afterSecond.missionsCompleted['ch1-m2']?.timeSeconds).toBe(1);

    // A worse repeat does not overwrite the stored best result.
    const worse = syntheticResult('ch1-m2', { rating: 'B', score: 10, timeSeconds: 999, secretFound: false });
    p.recordMissionResult(worse);
    expect(p.getMastery().missionsCompleted['ch1-m2']?.rating).toBe('S');
    expect(p.getMastery().missionsCompleted['ch1-m2']?.score).toBe(better.score);
  });

  it('ignores failed results and unknown missions', () => {
    const p = new OperationProgression(new FakeStorage());
    const before = JSON.stringify(p.getMastery());
    const failed = p.recordMissionResult(syntheticResult('ch1-m1', {
      success: false,
      rating: 'C',
      rewards: { xp: 100, currency: 50, unlocks: ['x'] },
      newUnlocks: ['x'],
    }));
    expect(failed).toEqual({ newUnlocks: [], currencyEarned: 0, leveledUp: false, masteryUnlocked: [] });
    const unknown = p.recordMissionResult(syntheticResult('ch1-m1', { missionId: 'does-not-exist' }));
    expect(unknown).toEqual({ newUnlocks: [], currencyEarned: 0, leveledUp: false, masteryUnlocked: [] });
    expect(JSON.stringify(p.getMastery())).toBe(before);
  });

  it('completeMission is an alias and respects explicit defeatedBossId/weaponIds options', () => {
    const p = new OperationProgression(null);
    const out = p.completeMission(syntheticResult('ch1-m1'), { defeatedBossId: 'custom-boss', weaponIds: ['liberty-belle'] });
    expect(out.newUnlocks.length).toBeGreaterThan(0);
    expect(p.getMastery().bossesDefeated).toContain('custom-boss');
    expect(p.getMastery().equipmentXp['liberty-belle']).toBeGreaterThan(0);
    expect(p.getMastery().missionsCompleted['ch1-m1']?.success).toBe(true);
  });

  it('chains chapter progress and unlocks sequentially across all 15 missions', () => {
    const p = new OperationProgression(new FakeStorage());
    const { system } = makeSystem();
    for (let i = 0; i < MISSIONS.length; i++) {
      const mission = MISSIONS[i];
      expect(p.getView().unlockedMissionIds).toContain(mission.id);
      const result = runMission(system, mission.id, { optional: true, secret: true });
      expect(result.success).toBe(true);
      expect(result.rating).toBe('S');
      const out = p.recordMissionResult(result);
      expect(out.newUnlocks).toEqual(mission.rewards.unlocks);
      if (mission.bossId) expect(p.getMastery().bossesDefeated).toContain(mission.bossId);
      if (mission.order === 3) {
        expect(p.getView().completedChapterIds).toContain(mission.chapterId);
      }
      if (i + 1 < MISSIONS.length) {
        expect(p.getView().unlockedMissionIds).toContain(MISSIONS[i + 1].id);
      }
    }
    const mastery = p.getMastery();
    expect(Object.keys(mastery.missionsCompleted)).toHaveLength(15);
    expect(mastery.bossesDefeated).toEqual([...BOSS_IDS]);
    expect(mastery.collectedSecrets).toHaveLength(15);
    expect(p.getView().completedChapterIds).toEqual(['ch1', 'ch2', 'ch3', 'ch4', 'ch5']);
    expect(p.getView().unlockedMissionIds).toHaveLength(15);
    expect(mastery.selectedMode).toBe('campaign');
    // Every mission reward unlock is owned exactly once across both lists.
    const owned = [...mastery.ownedWeapons, ...mastery.ownedComponents];
    for (const m of MISSIONS) {
      for (const id of m.rewards.unlocks) expect(owned).toContain(id);
    }
    expect(new Set(owned).size).toBe(owned.length);
    // Reputation accumulated in every district including the fortress.
    expect(mastery.districtReputation.plaza).toBeGreaterThan(0);
    expect(mastery.districtReputation.industrial).toBeGreaterThan(0);
    expect(mastery.districtReputation.downtown).toBeGreaterThan(0);
    expect(mastery.districtReputation.waterfront).toBeGreaterThan(0);
    expect(mastery.districtReputation.fortress).toBeGreaterThan(0);
  });
});

describe('OperationProgression garage, sandbox, view and persistence', () => {
  it('ships at least eight garage upgrades covering the required stations', () => {
    expect(GARAGE_UPGRADES.length).toBeGreaterThanOrEqual(8);
    const ids = GARAGE_UPGRADES.map((u) => u.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const required of [
      'garage-workbench',
      'garage-trophy-shelf',
      'garage-practice-ramp',
      'garage-music-system',
      'garage-display-wall',
      'garage-mission-intel',
      'garage-armor-rack',
      'garage-arcade-cabinet',
    ]) {
      expect(ids).toContain(required);
    }
    for (const u of GARAGE_UPGRADES) {
      expect(u.name.length).toBeGreaterThan(2);
      expect(u.description.length).toBeGreaterThan(10);
      expect(u.effect.length).toBeGreaterThan(10);
      expect(u.cost).toBeGreaterThan(0);
      expect(u.requiresLevel).toBeGreaterThanOrEqual(1);
      expect(u.icon.length).toBeGreaterThan(0);
    }
  });

  it('buys garage upgrades only when level and currency requirements are met', () => {
    const p = new OperationProgression(new FakeStorage());
    expect(p.getMastery().garageLevel).toBe(1);
    expect(p.purchaseGarageUpgrade('no-such-upgrade')).toBe(false);
    expect(p.purchaseGarageUpgrade('garage-workbench')).toBe(false); // no currency

    p.addCurrency(1000);
    const before = p.getGarageUpgrades();
    expect(before).toHaveLength(GARAGE_UPGRADES.length);
    expect(before.find((u) => u.id === 'garage-workbench')).toMatchObject({
      purchased: false, affordable: true, levelMet: true, cost: 400, requiresLevel: 1,
    });
    expect(before.find((u) => u.id === 'garage-practice-ramp')).toMatchObject({
      purchased: false, affordable: true, levelMet: false,
    });

    expect(p.purchaseGarageUpgrade('garage-workbench')).toBe(true);
    expect(p.getMastery().currency).toBe(600);
    expect(p.getMastery().garageLevel).toBe(2);
    expect(p.getMastery().unlockedUpgrades).toEqual(['garage-workbench']);
    expect(p.purchaseGarageUpgrade('garage-workbench')).toBe(false); // already owned
    expect(p.getGarageUpgrades().find((u) => u.id === 'garage-workbench')?.purchased).toBe(true);

    // Level 2 required for the practice ramp.
    expect(p.purchaseGarageUpgrade('garage-practice-ramp')).toBe(false);
    p.addXp(totalSkateXpForLevel(2));
    expect(p.getMastery().skateLevel).toBe(2);
    expect(p.purchaseGarageUpgrade('garage-practice-ramp')).toBe(true);
    expect(p.getMastery().currency).toBe(100);
    expect(p.getMastery().garageLevel).toBe(3);

    // Not enough currency for the next level-2 upgrade.
    expect(p.purchaseGarageUpgrade('garage-trophy-shelf')).toBe(false);
    p.addCurrency(500);
    expect(p.purchaseGarageUpgrade('garage-trophy-shelf')).toBe(true);
    expect(p.getMastery().currency).toBe(0);
    expect(p.getMastery().garageLevel).toBe(4);

    // View exposes the static garage upgrade definitions.
    const view = p.getView();
    expect(view.garageUpgrades).toHaveLength(GARAGE_UPGRADES.length);
    expect(view.garageUpgrades[0].id).toBe(GARAGE_UPGRADES[0].id);
    expect(view.mastery.garageLevel).toBe(4);
    expect(view.mastery.unlockedUpgrades).toEqual(['garage-workbench', 'garage-practice-ramp', 'garage-trophy-shelf']);
  });

  it('updates sandbox settings with clamping and validates mode selection', () => {
    const p = new OperationProgression(new FakeStorage());
    expect(p.getMastery().selectedMode).toBe('campaign');
    expect(p.setSelectedMode('sandbox')).toBe(true);
    expect(p.getMastery().selectedMode).toBe('sandbox');
    expect(p.setSelectedMode('bogus-mode' as never)).toBe(false);
    expect(p.getMastery().selectedMode).toBe('sandbox');
    expect(p.setSelectedMode('freedom-run')).toBe(true);
    expect(p.getMastery().selectedMode).toBe('freedom-run');

    const updated = p.updateSandbox({
      difficulty: 'absurd',
      infiniteResources: true,
      gravityMul: 0.25,
      timeScale: 9,
      enemyDensity: -4,
      invincible: true,
    });
    expect(updated).toEqual({
      difficulty: 'absurd',
      infiniteResources: true,
      gravityMul: 0.25,
      timeScale: 3,
      enemyDensity: 0,
      invincible: true,
    });
    // Partial patches preserve untouched fields and ignore invalid values.
    const second = p.updateSandbox({ difficulty: 'nightmare' as never, gravityMul: 99, timeScale: 0 });
    expect(second.difficulty).toBe('absurd');
    expect(second.infiniteResources).toBe(true);
    expect(second.gravityMul).toBe(5);
    expect(second.timeScale).toBe(0.1);
    expect(second.enemyDensity).toBe(0);
    expect(second.invincible).toBe(true);
    const third = p.updateSandbox({ invincible: false, gravityMul: -2 });
    expect(third.invincible).toBe(false);
    expect(third.gravityMul).toBe(0);
  });

  it('computes view counts for weapons, components, chapters and bosses', () => {
    const p = new OperationProgression(null);
    const empty = p.getView(36, 110);
    expect(empty.totalWeapons).toBe(36);
    expect(empty.ownedWeapons).toBe(0);
    expect(empty.totalComponents).toBe(110);
    expect(empty.ownedComponents).toBe(0);
    expect(empty.unlockedMissionIds).toEqual(['ch1-m1']);
    expect(empty.completedChapterIds).toEqual([]);
    expect(empty.defeatedBossIds).toEqual([]);
    expect(empty.garageUpgrades).toHaveLength(GARAGE_UPGRADES.length);

    p.unlockWeapon('freedom-machine');
    p.unlockWeapon('boom-board');
    p.unlockWeapon('freedom-machine'); // duplicate ignored
    p.unlockComponent('holo-ammo-odometer');
    p.unlockComponent('presentation-comic-stamp');
    const view = p.getView(36, 110);
    expect(view.ownedWeapons).toBe(2);
    expect(view.ownedComponents).toBe(2);
    expect(view.totalWeapons).toBe(36);
    expect(view.totalComponents).toBe(110);
    expect(p.unlockWeapon('__proto__')).toBe(false);
    expect(p.unlockComponent('')).toBe(false);
  });

  it('round-trips all state through storage', () => {
    const storage = new FakeStorage();
    const p = new OperationProgression(storage);
    const { system } = makeSystem();
    p.recordMissionResult(syntheticResult('ch1-m1'));
    const result = runMission(system, 'ch1-m3', { optional: true, secret: true });
    p.recordMissionResult(result, { weaponIds: ['liberty-belle'] });
    p.addCurrency(777);
    p.addXp(640, 'test');
    p.addEquipmentXp('liberty-belle', 450);
    p.recordStyle(33);
    p.recordElimination(9);
    p.recordSecret('secret-extra');
    p.addReputation('waterfront', 15);
    p.recordMissionResult(syntheticResult('ch1-m2'));
    p.purchaseGarageUpgrade('garage-workbench');
    p.setSelectedMode('sandbox');
    p.updateSandbox({ difficulty: 'hard', gravityMul: 0.5, timeScale: 1.5, enemyDensity: 2, invincible: true, infiniteResources: true });

    const snapshot = JSON.parse(JSON.stringify(p.getMastery()));
    const loaded = new OperationProgression(storage);
    expect(loaded.getMastery()).toEqual(snapshot);
    expect(loaded.getMastery()).toEqual(p.getMastery());
    expect(loaded.getView().unlockedMissionIds).toEqual(p.getView().unlockedMissionIds);
    expect(loaded.getView().completedChapterIds).toEqual(['ch1']);
    expect(loaded.getView().defeatedBossIds).toEqual(['fun-police-commissioner']);
    expect(loaded.getMastery().selectedMode).toBe('sandbox');
    expect(loaded.getMastery().sandboxSettings.difficulty).toBe('hard');

    // Explicit load() also works and is stable.
    expect(loaded.load()).toBe(true);
    expect(loaded.getMastery()).toEqual(snapshot);
  });

  it('falls back to defaults for corrupted, non-object or newer-version saves', () => {
    const defaults = createDefaultMastery();
    for (const bad of ['{not json', '', '[]', '42', 'null', '"string"']) {
      const storage = new FakeStorage();
      storage.setItem(OPERATION_SAVE_KEY, bad);
      const p = new OperationProgression(storage);
      expect(p.getMastery()).toEqual(defaults);
    }
    // Newer save version is ignored (defaults remain).
    const storage = new FakeStorage();
    storage.setItem(OPERATION_SAVE_KEY, JSON.stringify({
      version: 99,
      mastery: { skateXp: 99999, currency: 5000 },
    }));
    const p = new OperationProgression(storage);
    expect(p.getMastery()).toEqual(defaults);
    expect(p.load()).toBe(false);

    // Storage that throws on read is treated as empty.
    const throwing: Storage = {
      get length() { return 0; },
      clear() { /* noop */ },
      getItem() { throw new Error('denied'); },
      key() { return null; },
      removeItem() { /* noop */ },
      setItem() { throw new Error('quota'); },
    };
    const t = new OperationProgression(throwing);
    expect(t.getMastery()).toEqual(defaults);
    expect(() => t.addCurrency(100)).not.toThrow();
    expect(t.getMastery().currency).toBe(100);
  });

  it('sanitises untrusted saved fields and recomputes derived values', () => {
    const storage = new FakeStorage();
    storage.setItem(OPERATION_SAVE_KEY, JSON.stringify({
      version: 1,
      mastery: {
        skateXp: 9999,
        skateLevel: 1, // stale: recomputed from skateXp
        equipmentXp: { 'liberty-belle': 400, bad: -5, '__proto__': 99, 'boom-board': 'nope' },
        districtReputation: { plaza: 12, park: -3, fortress: 4, bogus: 100 },
        garageLevel: 99, // recomputed from upgrades
        unlockedUpgrades: ['not-real', 'garage-workbench', 'garage-workbench', 42],
        currency: -50,
        styleRank: -10,
        totalEliminations: -3,
        totalStyleEarned: 'lots',
        missionsCompleted: {
          'ch1-m1': {
            missionId: 'ch1-m1', success: true, rating: 'Z', score: 1200, timeSeconds: -5,
            enemiesDefeated: 8, tricksLanded: 3, optionalCompleted: 1, optionalTotal: 2,
            rewards: { xp: 500, currency: 350, unlocks: ['freedom-machine', 'freedom-machine', 9] },
            newUnlocks: ['freedom-machine'], secretFound: true,
          },
          'ch1-m2': { missionId: 'ch1-m2', success: false, rating: 'S' },
          'ch1-m3': 'garbage',
        },
        bossesDefeated: ['fun-police-commissioner', 'fun-police-commissioner', '__proto__'],
        collectedSecrets: ['secret-ch1-m1', 'secret-ch1-m1'],
        ownedWeapons: ['boom-board', 'boom-board', 'constructor', 7],
        ownedComponents: ['holo-ammo-odometer'],
        selectedMode: 'warp-speed',
        sandboxSettings: {
          difficulty: 'nightmare',
          infiniteResources: 'yes',
          gravityMul: 99,
          timeScale: 0,
          enemyDensity: -3,
          invincible: true,
        },
      },
    }));
    const p = new OperationProgression(storage);
    const m = p.getMastery();
    expect(m.skateXp).toBe(9999);
    expect(m.skateLevel).toBe(skateLevelForXp(9999));
    expect(m.equipmentXp).toEqual({ 'liberty-belle': 400 });
    expect(m.districtReputation).toEqual({ plaza: 12, park: 0, industrial: 0, downtown: 0, waterfront: 0, fortress: 4 });
    expect(m.unlockedUpgrades).toEqual(['garage-workbench']);
    expect(m.garageLevel).toBe(2);
    expect(m.currency).toBe(0);
    expect(m.styleRank).toBe(0);
    expect(m.totalEliminations).toBe(0);
    expect(m.totalStyleEarned).toBe(0);
    expect(Object.keys(m.missionsCompleted)).toEqual(['ch1-m1']);
    expect(m.missionsCompleted['ch1-m1']).toMatchObject({
      missionId: 'ch1-m1', success: true, rating: 'C', score: 1200, timeSeconds: 0,
      rewards: { xp: 500, currency: 350, unlocks: ['freedom-machine'] },
      newUnlocks: ['freedom-machine'], secretFound: true,
    });
    expect(m.missionsCompleted['ch1-m1'].rewards.ratingBonus).toBeUndefined();
    expect(m.bossesDefeated).toEqual(['fun-police-commissioner']);
    expect(m.collectedSecrets).toEqual(['secret-ch1-m1']);
    expect(m.ownedWeapons).toEqual(['boom-board']);
    expect(m.ownedComponents).toEqual(['holo-ammo-odometer']);
    expect(m.selectedMode).toBe('campaign');
    expect(m.sandboxSettings).toEqual({
      difficulty: 'normal',
      infiniteResources: false,
      gravityMul: 5,
      timeScale: 0.1,
      enemyDensity: 0,
      invincible: true,
    });
    // Unlocked missions derive from sanitised completed results.
    expect(p.getView().unlockedMissionIds).toEqual(['ch1-m1', 'ch1-m2']);
  });

  it('resets state and clears the save slot', () => {
    const storage = new FakeStorage();
    const p = new OperationProgression(storage);
    p.addXp(5000);
    p.addCurrency(900);
    p.recordMissionResult(syntheticResult('ch1-m1'));
    p.unlockWeapon('extra-gun');
    expect(storage.getItem(OPERATION_SAVE_KEY)).not.toBeNull();

    p.reset();
    expect(p.getMastery()).toEqual(createDefaultMastery());
    expect(storage.getItem(OPERATION_SAVE_KEY)).toBeNull();
    expect(new OperationProgression(storage).getMastery()).toEqual(createDefaultMastery());
    // The instance stays usable after reset.
    expect(p.addCurrency(50)).toBe(50);
    expect(storage.getItem(OPERATION_SAVE_KEY)).not.toBeNull();
  });
});
