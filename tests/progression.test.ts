import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import {
  ACHIEVEMENT_DEFS,
  DECK_SKINS,
  DEFAULT_CLOTHING,
  DEFAULT_DECK_ID,
  DEFAULT_WHEEL_ID,
  LEVEL_TITLES,
  ProgressionSystem,
  SAVE_KEY,
  SAVE_VERSION,
  WHEEL_OPTIONS,
  levelForXp,
  totalXpForLevel,
  xpForLevel,
} from '../src/progression';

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

function makeProgression(storage: Storage | null = new FakeStorage()): {
  events: EventBus;
  progression: ProgressionSystem;
  storage: Storage | null;
} {
  const events = new EventBus();
  const progression = new ProgressionSystem(events, storage);
  progression.init();
  return { events, progression, storage };
}

it('persists the fastest line time across completions and save merges', () => {
  const { events, progression, storage } = makeProgression();
  const id = 'plaza-marble-warmup';
  for (const time of [14, 12, 19]) {
    events.emit('challenge:completed', { id, time, score: time, xp: 150, name: 'Marble Warm-Up' });
  }
  progression.setChallengeProgress([{ id, status: 'completed', attempts: 3, best: 18 }]);
  progression.save();
  expect(makeProgression(storage).progression.getState().challenges[id].best).toBe(12);
});

describe('progression level curve', () => {
  it('is monotonic and resolves every boundary', () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(250);
    expect(totalXpForLevel(1)).toBe(0);
    expect(totalXpForLevel(2)).toBe(250);

    for (let level = 2; level < 20; level++) {
      expect(xpForLevel(level + 1)).toBeGreaterThan(xpForLevel(level));
      expect(totalXpForLevel(level + 1)).toBeGreaterThan(totalXpForLevel(level));
    }

    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(totalXpForLevel(4) - 1)).toBe(3);
    expect(levelForXp(totalXpForLevel(4))).toBe(4);
    expect(levelForXp(totalXpForLevel(9))).toBe(9);
  });

  it('reports titles, progress and xp-to-next', () => {
    const { progression } = makeProgression();
    const levelOne = progression.getLevelInfo(0);
    expect(levelOne.level).toBe(1);
    expect(levelOne.title).toBe('Sidewalk Regular');
    expect(levelOne.progress).toBe(0);
    expect(levelOne.xpForNext).toBe(250);

    const levelFive = progression.getLevelInfo(totalXpForLevel(5));
    expect(levelFive.level).toBe(5);
    expect(levelFive.title).toBe('Rail Whisperer');
    expect(levelFive.xpIntoLevel).toBe(0);

    const half = progression.getLevelInfo(totalXpForLevel(5) + Math.round(xpForLevel(6) / 2));
    expect(half.level).toBe(5);
    expect(half.progress).toBeGreaterThan(0.4);
    expect(half.progress).toBeLessThan(0.6);

    const hall = progression.getLevelInfo(totalXpForLevel(LEVEL_TITLES.length));
    expect(hall.level).toBe(LEVEL_TITLES.length);
    expect(hall.title).toBe('Marisol Bay Hall of Fame');
  });

  it('adds XP and levels up immediately', () => {
    const { progression } = makeProgression();
    progression.addXp(totalXpForLevel(3));
    const state = progression.getState();
    expect(state.xp).toBe(totalXpForLevel(3));
    expect(state.level).toBe(3);
    expect(progression.getLevelInfo().title).toBe('Plaza Local');
  });
});

describe('deck, wheel and clothing unlocks', () => {
  it('ships at least ten decks with a valid default', () => {
    expect(DECK_SKINS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(DECK_SKINS.map((deck) => deck.id)).size).toBe(DECK_SKINS.length);
    const original = DECK_SKINS.find((deck) => deck.id === DEFAULT_DECK_ID);
    expect(original).toBeDefined();
    expect(original?.name).toBe('Griptape Original');
    expect(original?.unlockLevel).toBe(1);
    expect(/^#[0-9a-fA-F]{6}$/.test(original?.primary ?? '')).toBe(true);
    expect(/^#[0-9a-fA-F]{6}$/.test(original?.accent ?? '')).toBe(true);
  });

  it('locks and unlocks decks by level', () => {
    const { progression } = makeProgression();
    const initial = progression.getView();
    expect(initial.decks.find((deck) => deck.id === DEFAULT_DECK_ID)?.unlocked).toBe(true);
    expect(initial.decks.find((deck) => deck.id === DEFAULT_DECK_ID)?.equipped).toBe(true);
    expect(initial.decks.filter((deck) => deck.unlocked).length).toBe(1);

    expect(progression.equipDeck('sunset-bleach')).toBe(false);
    expect(progression.equipDeck('missing-deck')).toBe(false);

    progression.addXp(totalXpForLevel(2));
    const unlocked = progression.getView().decks.find((deck) => deck.id === 'sunset-bleach');
    expect(unlocked?.unlocked).toBe(true);
    expect(progression.equipDeck('sunset-bleach')).toBe(true);
    expect(progression.getState().equippedDeckId).toBe('sunset-bleach');
    expect(progression.getView().decks.find((deck) => deck.id === 'sunset-bleach')?.equipped).toBe(true);
  });

  it('validates wheel ids and levels', () => {
    const { progression } = makeProgression();
    expect(WHEEL_OPTIONS.length).toBeGreaterThanOrEqual(6);
    expect(progression.getView().wheels.find((wheel) => wheel.id === DEFAULT_WHEEL_ID)?.equipped).toBe(true);
    expect(progression.equipWheel('marigold')).toBe(false);
    expect(progression.equipWheel('bogus')).toBe(false);

    progression.addXp(totalXpForLevel(2));
    expect(progression.equipWheel('marigold')).toBe(true);
    expect(progression.getState().equippedWheelId).toBe('marigold');
    expect(progression.getView().wheels.find((wheel) => wheel.id === 'marigold')?.equipped).toBe(true);
  });

  it('accepts hex clothing colours and rejects injection', () => {
    const { progression } = makeProgression();
    expect(progression.equipClothing({ shirt: '#123456', hat: '#abc' })).toBe(true);
    expect(progression.getState().clothing.shirt).toBe('#123456');
    expect(progression.getState().clothing.hat).toBe('#abc');

    const pants = progression.getState().clothing.pants;
    expect(progression.equipClothing({ pants: 'red' })).toBe(false);
    expect(progression.equipClothing({ pants: 'url(javascript:alert(1))' })).toBe(false);
    expect(progression.equipClothing({ pants: '#12345g' })).toBe(false);
    expect(progression.getState().clothing.pants).toBe(pants);

    expect(progression.equipClothing({ pants: '#ABCDEF' })).toBe(true);
    expect(progression.getState().clothing.pants).toBe('#ABCDEF');
    expect(progression.getState().clothing.shoes).toBe(DEFAULT_CLOTHING.shoes);
  });
});

describe('event-driven stats and challenge XP', () => {
  it('grants XP from banked combos once and records bests', () => {
    const { events, progression } = makeProgression();
    events.emit('combo:banked', {
      type: 'combo:banked',
      points: 1000,
      multiplier: 4,
      total: 4000,
      comboScore: 1000,
      trickCount: 3,
    });

    const state = progression.getState();
    expect(state.xp).toBe(40);
    expect(state.bestScore).toBe(4000);
    expect(state.bestCombo).toBe(1000);
    expect(state.stats.totalTricks).toBe(0);
  });

  it('counts tricks, grinds, bails and districts', () => {
    const { events, progression } = makeProgression();
    const trick = {
      type: 'trick:completed' as const,
      trickId: 'kickflip',
      name: 'Kickflip',
      definitionId: 'kickflip',
      category: 'flip' as const,
      points: 100,
      quality: 1,
    };
    events.emit('trick:completed', trick);
    events.emit('trick:completed', { ...trick, trickId: 'heelflip', name: 'Heelflip' });

    events.emit('grind:end', {
      type: 'grind:end',
      targetId: 'rail-1',
      duration: 2.1,
      distance: 12,
      success: true,
      position: { x: 0, y: 0, z: 0 },
      speed: 8,
      reason: 'ended',
    });
    events.emit('grind:end', {
      type: 'grind:end',
      targetId: 'rail-2',
      duration: 0.2,
      distance: 100,
      success: false,
      position: { x: 0, y: 0, z: 0 },
      speed: 2,
      reason: 'bail',
    });

    events.emit('player:bail', { type: 'player:bail', reason: 'impact', impact: 12, position: { x: 0, y: 0, z: 0 } });
    events.emit('player:bail', { type: 'player:bail', reason: 'rotation', impact: 3, position: { x: 0, y: 0, z: 0 } });
    events.emit('district:entered', { type: 'district:entered', districtId: 'plaza', name: 'Embarcadero Plaza' });
    events.emit('district:entered', { type: 'district:entered', districtId: 'plaza', name: 'Embarcadero Plaza' });

    const state = progression.getState();
    expect(state.stats.totalTricks).toBe(2);
    expect(state.stats.totalGrinds).toBe(1);
    expect(state.stats.totalDistance).toBe(12);
    expect(state.stats.bailCount).toBe(2);
    expect(state.stats.districtsVisited).toEqual(['plaza']);
  });

  it('stores challenge bests and only grants challenge XP once', () => {
    const { events, progression } = makeProgression();
    events.emit('challenge:completed', {
      type: 'challenge:completed',
      id: 'plaza-slope',
      name: 'Slope Sesh',
      xp: 300,
      score: 1500,
      time: 30,
    });
    const first = progression.getState();
    expect(first.xp).toBe(300);
    expect(first.challenges['plaza-slope'].best).toBe(1500);
    const completedAt = first.challenges['plaza-slope'].completedAt;
    expect(completedAt).toBeGreaterThan(0);

    events.emit('challenge:completed', {
      type: 'challenge:completed',
      id: 'plaza-slope',
      name: 'Slope Sesh',
      xp: 300,
      score: 2500,
      time: 31,
    });
    const second = progression.getState();
    expect(second.xp).toBe(300);
    expect(second.challenges['plaza-slope'].best).toBe(2500);
    expect(second.challenges['plaza-slope'].completedAt).toBe(completedAt);
    expect(progression.getView(10).stats.challengesCompleted).toBe(1);
  });

  it('unlocks achievements through ticks and exposes achievement views', () => {
    const { progression } = makeProgression();
    expect(ACHIEVEMENT_DEFS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(ACHIEVEMENT_DEFS.map((def) => def.id)).size).toBe(ACHIEVEMENT_DEFS.length);

    progression.addDistance(100);
    progression.tick(5);
    const state = progression.getState();
    expect(state.stats.playSeconds).toBe(5);
    expect(state.stats.achievements['first-roll']).toBeGreaterThan(0);

    const view = progression.getView(22);
    const firstRoll = view.achievements.find((achievement) => achievement.id === 'first-roll');
    expect(firstRoll?.unlocked).toBe(true);
    expect(firstRoll?.unlockedAt).toBeGreaterThan(0);
    expect(view.canEquip).toBe(true);
  });
});

describe('persistence', () => {
  it('round-trips a save through fake storage', () => {
    const storage = new FakeStorage();
    const { progression } = makeProgression(storage);
    progression.addXp(totalXpForLevel(4));
    progression.equipDeck('tidewater-swirl');
    progression.equipWheel('teal');
    progression.equipClothing({ shirt: '#ffd166' });
    progression.recordRun(1234, 567);
    progression.markDistrictVisited('plaza');
    progression.addDistance(321);
    progression.save();

    const raw = storage.getItem(SAVE_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw ?? '{}') as { version?: number };
    expect(parsed.version).toBe(SAVE_VERSION);

    const reloaded = new ProgressionSystem(new EventBus(), storage);
    reloaded.init();
    const state = reloaded.getState();
    expect(state.xp).toBe(totalXpForLevel(4));
    expect(state.level).toBe(4);
    expect(state.bestScore).toBe(1234);
    expect(state.bestCombo).toBe(567);
    expect(state.equippedDeckId).toBe('tidewater-swirl');
    expect(state.equippedWheelId).toBe('teal');
    expect(state.clothing.shirt).toBe('#ffd166');
    expect(state.stats.totalDistance).toBe(321);
    expect(state.stats.districtsVisited).toEqual(['plaza']);

    const view = reloaded.getView();
    expect(view.decks.find((deck) => deck.id === 'tidewater-swirl')?.equipped).toBe(true);
    expect(view.wheels.find((wheel) => wheel.id === 'teal')?.equipped).toBe(true);
  });

  it('recovers from corrupt JSON', () => {
    const storage = new FakeStorage();
    storage.setItem(SAVE_KEY, '{ definitely not json');
    const { progression } = makeProgression(storage);
    expect(progression.getState().xp).toBe(0);
    expect(progression.getState().level).toBe(1);
    expect(progression.getState().equippedDeckId).toBe(DEFAULT_DECK_ID);
    expect(progression.getState().equippedWheelId).toBe(DEFAULT_WHEEL_ID);
  });

  it('sanitises partial and hostile old saves', () => {
    const storage = new FakeStorage();
    storage.setItem(SAVE_KEY, JSON.stringify({
      version: 0,
      xp: totalXpForLevel(4),
      equippedDeckId: 'sunset-bleach',
      equippedWheelId: 'not-a-wheel',
      clothing: { shirt: '#123456', pants: 'javascript:alert(1)' },
      challenges: {
        valid: { best: 50, completedAt: 111 },
        badBest: { best: 'oops', completedAt: -5 },
      },
      collected: { valid: ['tape', 'tape', 42] },
      stats: {
        totalTricks: 7,
        totalDistance: -4,
        districtsVisited: ['plaza', 'wrong', 'plaza'],
        achievements: { 'first-roll': 12345, unknown: 99 },
      },
    }));

    const { progression } = makeProgression(storage);
    const state = progression.getState();
    expect(state.xp).toBe(totalXpForLevel(4));
    expect(state.level).toBe(4);
    expect(state.equippedDeckId).toBe('sunset-bleach');
    expect(state.equippedWheelId).toBe(DEFAULT_WHEEL_ID);
    expect(state.clothing.shirt).toBe('#123456');
    expect(state.clothing.pants).toBe(DEFAULT_CLOTHING.pants);
    expect(state.challenges['valid'].best).toBe(50);
    expect(state.challenges['valid'].completedAt).toBe(111);
    expect(state.challenges['badBest'].best).toBe(0);
    expect(state.challenges['badBest'].completedAt).toBeUndefined();
    expect(state.collected['valid']).toEqual(['tape']);
    expect(state.stats.totalTricks).toBe(7);
    expect(state.stats.totalDistance).toBe(0);
    expect(state.stats.districtsVisited).toEqual(['plaza']);
    expect(state.stats.achievements['first-roll']).toBe(12345);
    expect(state.stats.achievements['unknown']).toBeUndefined();
  });

  it('ignores saves from a newer version', () => {
    const storage = new FakeStorage();
    storage.setItem(SAVE_KEY, JSON.stringify({ version: SAVE_VERSION + 1, xp: 99999 }));
    const { progression } = makeProgression(storage);
    expect(progression.getState().xp).toBe(0);
  });

  it('clears storage on resetProgress', () => {
    const storage = new FakeStorage();
    const { progression } = makeProgression(storage);
    progression.addXp(300);
    expect(storage.getItem(SAVE_KEY)).toBeTruthy();
    progression.resetProgress();
    const state = progression.getState();
    expect(state.xp).toBe(0);
    expect(state.level).toBe(1);
    expect(state.equippedDeckId).toBe(DEFAULT_DECK_ID);
    expect(state.equippedWheelId).toBe(DEFAULT_WHEEL_ID);
    expect(storage.getItem(SAVE_KEY)).toBeNull();
  });
});

describe('challenge merges and subscriptions', () => {
  it('merges challenge progress without downgrading completion or best', () => {
    const { progression } = makeProgression();
    progression.setChallengeProgress(
      [{ id: 'c1', status: 'completed', best: 100, completedAt: 111, attempts: 1 }],
      { c1: ['a'] },
    );
    let state = progression.getState();
    expect(state.challenges['c1'].best).toBe(100);
    expect(state.challenges['c1'].completedAt).toBe(111);
    expect(state.collected['c1']).toEqual(['a']);

    progression.setChallengeProgress(
      [{ id: 'c1', status: 'active', best: 50, completedAt: 222, attempts: 2 }],
      { c1: ['a', 'b', 'b'] },
    );
    state = progression.getState();
    expect(state.challenges['c1'].best).toBe(100);
    expect(state.challenges['c1'].completedAt).toBe(111);
    expect(state.collected['c1']).toEqual(['a', 'b']);

    progression.setChallengeProgress([{ id: 'c1', status: 'completed', best: 250, attempts: 3 }]);
    state = progression.getState();
    expect(state.challenges['c1'].best).toBe(250);
    expect(state.challenges['c1'].completedAt).toBe(111);

    progression.setChallengeProgress([{ id: 'c2', status: 'completed', best: 1, attempts: 1 }]);
    expect(progression.getState().challenges['c2'].completedAt).toBeGreaterThan(0);
    expect(progression.getView().stats.challengesCompleted).toBe(2);
  });

  it('notifies subscribers on meaningful changes and unsubscribes cleanly', () => {
    const { progression } = makeProgression();
    const xpValues: number[] = [];
    const unsubscribe = progression.subscribe((state) => xpValues.push(state.xp));

    progression.addXp(250);
    progression.equipDeck('sunset-bleach');
    expect(xpValues.length).toBeGreaterThanOrEqual(2);
    expect(xpValues[xpValues.length - 1]).toBe(250);

    unsubscribe();
    progression.addXp(10);
    expect(xpValues[xpValues.length - 1]).toBe(250);
  });

  it('does not crash without localStorage', () => {
    expect(() => {
      const events = new EventBus();
      const progression = new ProgressionSystem(events, null);
      progression.init();
      progression.addXp(50);
      progression.tick(1);
      progression.save();
      progression.dispose();
    }).not.toThrow();

    expect(() => {
      const progression = new ProgressionSystem(new EventBus());
      progression.init();
      progression.dispose();
    }).not.toThrow();
  });

  it('stops consuming events after dispose', () => {
    const { events, progression } = makeProgression();
    progression.dispose();
    const before = progression.getState().xp;
    events.emit('combo:banked', {
      type: 'combo:banked',
      points: 1000,
      multiplier: 1,
      total: 1000,
      comboScore: 1000,
      trickCount: 1,
    });
    expect(progression.getState().xp).toBe(before);
  });
});
