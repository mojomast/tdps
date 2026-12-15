import { describe, expect, it } from 'vitest';
import {
  CHALLENGE_KIND_LABELS,
  challengeKindLabel,
  clamp,
  formatBalanceKind,
  formatCameraMode,
  formatChallengeProgress,
  formatChallengeTarget,
  formatChallengeValue,
  formatComboPhase,
  formatCountdown,
  formatDate,
  formatDistance,
  formatDistrictName,
  formatMode,
  formatMultiplier,
  formatPercent,
  formatPlayTime,
  formatScore,
  formatSettingValue,
  formatSignedScore,
  formatSpeed,
  formatSpeedMultiplier,
  formatStance,
  formatSurface,
  formatTime,
  formatTimePrecise,
  formatTrackMeta,
  formatTrickQuality,
  kmhToMph,
  nextTrackId,
  prevTrackId,
  progressFraction,
  trimNumber,
} from '../src/ui/format';
import {
  createEmptyProgression,
  createFallbackMenuData,
  FALLBACK_DISTRICTS,
  normalizeMenuData,
  VERSION_FALLBACK,
} from '../src/ui/menuData';
import type { UiMenuData } from '../src/contracts';

describe('formatScore / numbers', () => {
  it('adds thousands separators and rounds', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(7)).toBe('7');
    expect(formatScore(1234)).toBe('1,234');
    expect(formatScore(1234567)).toBe('1,234,567');
    expect(formatScore(999.6)).toBe('1,000');
    expect(formatScore(1000000)).toBe('1,000,000');
  });

  it('clamps negative / non-finite scores to zero', () => {
    expect(formatScore(-250)).toBe('0');
    expect(formatScore(Number.NaN)).toBe('0');
    expect(formatScore(Number.POSITIVE_INFINITY)).toBe('0');
  });

  it('formats signed scores and multipliers', () => {
    expect(formatSignedScore(3450)).toBe('+3,450');
    expect(formatSignedScore(-10)).toBe('+0');
    expect(formatMultiplier(1)).toBe('×1.0');
    expect(formatMultiplier(2.5)).toBe('×2.5');
    expect(formatMultiplier(12)).toBe('×12.0');
    expect(formatMultiplier(2.46)).toBe('×2.5');
    expect(formatMultiplier(Number.NaN)).toBe('×1.0');
    expect(formatTrickQuality(1.1)).toBe('×1.10');
    expect(formatTrickQuality(0.856)).toBe('×0.86');
  });

  it('trims trailing zeros without eating integer digits', () => {
    expect(trimNumber(1.5)).toBe('1.5');
    expect(trimNumber(2.0)).toBe('2');
    expect(trimNumber(100.0)).toBe('100');
    expect(trimNumber(0.25, 2)).toBe('0.25');
    expect(trimNumber(3.14159, 2)).toBe('3.14');
    expect(trimNumber(Number.NaN)).toBe('0');
  });

  it('clamps and computes progress fractions safely', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-2, 0, 1)).toBe(0);
    expect(clamp(Number.NaN, 0.2, 0.8)).toBe(0.2);
    expect(clamp(0.5, 0.2, 0.8)).toBe(0.5);
    expect(progressFraction(5, 10)).toBe(0.5);
    expect(progressFraction(12, 10)).toBe(1);
    expect(progressFraction(-3, 10)).toBe(0);
    expect(progressFraction(5, 0)).toBe(0);
    expect(progressFraction(Number.NaN, 10)).toBe(0);
    expect(formatPercent(0.734)).toBe('73%');
    expect(formatPercent(2)).toBe('100%');
  });
});

describe('speed + distance units', () => {
  it('converts km/h to mph', () => {
    expect(kmhToMph(100)).toBeCloseTo(62.1371, 3);
    expect(kmhToMph(-5)).toBe(0);
    expect(kmhToMph(Number.NaN)).toBe(0);
  });

  it('formats metric speed', () => {
    expect(formatSpeed(0, 'metric')).toEqual({ value: '0', unit: 'km/h', numeric: 0 });
    expect(formatSpeed(36.4, 'metric')).toEqual({ value: '36', unit: 'km/h', numeric: 36 });
    expect(formatSpeed(36.6, 'metric')).toEqual({ value: '37', unit: 'km/h', numeric: 37 });
    expect(formatSpeed(-12, 'metric').value).toBe('0');
    expect(formatSpeed(Number.NaN, 'metric').value).toBe('0');
  });

  it('formats imperial speed in mph', () => {
    expect(formatSpeed(36, 'imperial')).toEqual({ value: '22', unit: 'mph', numeric: 22 });
    expect(formatSpeed(100, 'imperial')).toEqual({ value: '62', unit: 'mph', numeric: 62 });
    expect(formatSpeed(0, 'imperial').unit).toBe('mph');
  });

  it('formats distance per unit system', () => {
    expect(formatDistance(500, 'metric')).toBe('500 m');
    expect(formatDistance(1500, 'metric')).toBe('1.5 km');
    expect(formatDistance(100, 'imperial')).toBe('328 ft');
    expect(formatDistance(2000, 'imperial')).toBe('1.2 mi');
    expect(formatDistance(-4, 'metric')).toBe('0 m');
  });
});

describe('time formats', () => {
  it('formats m:ss clocks', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(9.9)).toBe('0:09');
    expect(formatTime(59.9)).toBe('0:59');
    expect(formatTime(60)).toBe('1:00');
    expect(formatTime(125)).toBe('2:05');
    expect(formatTime(3661)).toBe('61:01');
    expect(formatTime(-10)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
  });

  it('formats tenths (replay clock) with rounding carry', () => {
    expect(formatTimePrecise(0)).toBe('0:00.0');
    expect(formatTimePrecise(8.44)).toBe('0:08.4');
    expect(formatTimePrecise(8.46)).toBe('0:08.5');
    expect(formatTimePrecise(59.96)).toBe('1:00.0');
    expect(formatTimePrecise(125.67)).toBe('2:05.7');
    expect(formatTimePrecise(-3)).toBe('0:00.0');
  });

  it('formats countdowns (mm:ss above ten seconds, tenths below)', () => {
    expect(formatCountdown(75)).toBe('1:15');
    expect(formatCountdown(12.4)).toBe('0:13');
    expect(formatCountdown(10)).toBe('0:10');
    expect(formatCountdown(5.24)).toBe('5.2s');
    expect(formatCountdown(0)).toBe('0.0s');
    expect(formatCountdown(-1)).toBe('0.0s');
    expect(formatCountdown(Number.NaN)).toBe('0.0s');
  });

  it('formats play time and dates', () => {
    expect(formatPlayTime(0)).toBe('0s');
    expect(formatPlayTime(42.8)).toBe('42s');
    expect(formatPlayTime(125)).toBe('2m 05s');
    expect(formatPlayTime(3725)).toBe('1h 02m');
    expect(formatPlayTime(-5)).toBe('0s');
    expect(formatDate(Date.UTC(2026, 1, 12, 12, 0, 0))).toBe('12 FEB 2026');
    expect(formatDate(Date.UTC(2025, 11, 1, 12, 0, 0))).toBe('01 DEC 2025');
    expect(formatDate(undefined)).toBe('—');
    expect(formatDate(0)).toBe('—');
    expect(formatDate(Number.NaN)).toBe('—');
  });
});

describe('challenge helpers', () => {
  it('labels every challenge kind', () => {
    expect(CHALLENGE_KIND_LABELS.score).toBe('SCORE');
    expect(CHALLENGE_KIND_LABELS.grind).toBe('GRIND');
    expect(CHALLENGE_KIND_LABELS.combo).toBe('COMBO');
    expect(CHALLENGE_KIND_LABELS.gap).toBe('GAP');
    expect(CHALLENGE_KIND_LABELS.line).toBe('LINE');
    expect(CHALLENGE_KIND_LABELS.race).toBe('RACE');
    expect(CHALLENGE_KIND_LABELS.precision).toBe('PRECISION');
    expect(CHALLENGE_KIND_LABELS.collectible).toBe('COLLECT');
    expect(CHALLENGE_KIND_LABELS.explore).toBe('EXPLORE');
    expect(CHALLENGE_KIND_LABELS.manual).toBe('MANUAL');
    expect(CHALLENGE_KIND_LABELS.trick).toBe('TRICK');
    expect(challengeKindLabel('score')).toBe('SCORE');
    expect(challengeKindLabel('manual')).toBe('MANUAL');
    expect(challengeKindLabel('mystery')).toBe('MYSTERY');
    expect(challengeKindLabel('')).toBe('CHALLENGE');
  });

  it('formats targets per kind', () => {
    expect(formatChallengeTarget('score', 5000)).toBe('5,000 PTS');
    expect(formatChallengeTarget('combo', 2500)).toBe('2,500 PTS');
    expect(formatChallengeTarget('grind', 5)).toBe('5s');
    expect(formatChallengeTarget('manual', 2.5)).toBe('2.5s');
    expect(formatChallengeTarget('gap', 6)).toBe('6 m');
    expect(formatChallengeTarget('line', 4)).toBe('4 CHECKPOINTS');
    expect(formatChallengeTarget('race', 6)).toBe('6 CHECKPOINTS');
    expect(formatChallengeTarget('collectible', 8)).toBe('8 TAPES');
    expect(formatChallengeTarget('explore', 5)).toBe('5 SPOTS');
    expect(formatChallengeTarget('precision', 3000)).toBe('3,000 PTS');
    expect(formatChallengeTarget('trick', 1)).toBe('LAND IT');
  });

  it('formats live progress compactly', () => {
    expect(formatChallengeValue('score', 2450)).toBe('2,450');
    expect(formatChallengeValue('grind', 1.84)).toBe('1.8s');
    expect(formatChallengeValue('gap', 3.21)).toBe('3.2m');
    expect(formatChallengeValue('collectible', 3)).toBe('3');
    expect(formatChallengeProgress('score', 2450, 5000)).toBe('2,450 / 5,000');
    expect(formatChallengeProgress('grind', 1.84, 5)).toBe('1.8s / 5.0s');
    expect(formatChallengeProgress('collectible', 3, 8)).toBe('3 / 8');
  });
});

describe('HUD vocabulary', () => {
  it('formats movement, stance, surfaces, balance and phases', () => {
    expect(formatMode('ground')).toBe('GROUND');
    expect(formatMode('air')).toBe('AIR');
    expect(formatMode('grind')).toBe('GRIND');
    expect(formatMode('manual')).toBe('MANUAL');
    expect(formatMode('bail')).toBe('BAIL');
    expect(formatStance('regular')).toBe('REGULAR');
    expect(formatStance('switch')).toBe('SWITCH');
    expect(formatStance('')).toBe('');
    expect(formatSurface('concrete')).toBe('CONCRETE');
    expect(formatSurface('metal')).toBe('STEEL');
    expect(formatSurface('coping')).toBe('COPING');
    expect(formatSurface('plastic')).toBe('SPORT SURFACE');
    expect(formatSurface('lava')).toBe('LAVA');
    expect(formatBalanceKind('50-50')).toBe('50-50');
    expect(formatBalanceKind('five-0')).toBe('5-0 GRIND');
    expect(formatBalanceKind('boardslide')).toBe('BOARDSLIDE');
    expect(formatBalanceKind('nose')).toBe('NOSE MANUAL');
    expect(formatBalanceKind('none')).toBe('BALANCE');
    expect(formatComboPhase('tricks')).toBe('TRICKS');
    expect(formatComboPhase('landing')).toBe('LAND IT');
    expect(formatComboPhase('none')).toBe('COMBO');
    expect(formatDistrictName('plaza')).toBe('Embarcadero Plaza');
    expect(formatDistrictName('waterfront')).toBe('Coral Bay Boardwalk');
    expect(formatDistrictName('any')).toBe('MARISOL BAY');
    expect(formatDistrictName('any', 'custom')).toBe('custom');
  });

  it('formats music + replay metadata', () => {
    const tracks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(nextTrackId(tracks, 'a')).toBe('b');
    expect(nextTrackId(tracks, 'c')).toBe('a');
    expect(nextTrackId(tracks, 'zzz')).toBe('a');
    expect(nextTrackId(tracks, null)).toBe('a');
    expect(nextTrackId([], 'a')).toBeNull();
    expect(prevTrackId(tracks, 'a')).toBe('c');
    expect(prevTrackId(tracks, 'c')).toBe('b');
    expect(prevTrackId(tracks, null)).toBe('c');
    expect(prevTrackId([], null)).toBeNull();
    expect(formatTrackMeta({ artist: 'Wax Poetic', genre: 'Skate Punk', bpm: 172 })).toBe('Wax Poetic · Skate Punk · 172 BPM');
    expect(formatTrackMeta({ artist: '', genre: 'Lo-Fi', bpm: 0 })).toBe('Lo-Fi');
    expect(formatSpeedMultiplier(1)).toBe('1×');
    expect(formatSpeedMultiplier(0.25)).toBe('0.25×');
    expect(formatSpeedMultiplier(0.5)).toBe('0.5×');
    expect(formatSpeedMultiplier(2)).toBe('2×');
    expect(formatSpeedMultiplier(Number.NaN)).toBe('1×');
    expect(formatCameraMode('follow')).toBe('FOLLOW');
    expect(formatCameraMode('orbit')).toBe('ORBIT');
  });

  it('formats setting readouts', () => {
    expect(formatSettingValue('mouseSensitivity', 1.25)).toBe('1.25×');
    expect(formatSettingValue('fov', 95)).toBe('95°');
    expect(formatSettingValue('motionIntensity', 0.8)).toBe('0.80');
    expect(formatSettingValue('masterVolume', 0.8)).toBe('80%');
    expect(formatSettingValue('musicVolume', 0.555)).toBe('56%');
    expect(formatSettingValue('sfxVolume', 2)).toBe('100%');
    expect(formatSettingValue('uiScale', 1.1)).toBe('110%');
  });
});

describe('menu data fallback + normalization', () => {
  it('creates independent fallback structures', () => {
    const a = createFallbackMenuData();
    const b = createFallbackMenuData();
    expect(a.challenges).toEqual([]);
    expect(a.districts).toHaveLength(5);
    expect(a.version).toBe(VERSION_FALLBACK);
    expect(a.progression.level).toBe(1);
    a.districts[0].name = 'Mutated';
    a.progression.stats.districtsVisited.push('plaza');
    expect(b.districts[0].name).not.toBe('Mutated');
    expect(b.progression.stats.districtsVisited).toEqual([]);
    const p1 = createEmptyProgression();
    const p2 = createEmptyProgression();
    p1.clothing.shirt = '#000000';
    expect(p2.clothing.shirt).not.toBe('#000000');
  });

  it('normalizes null / partial data into complete safe data', () => {
    const empty = normalizeMenuData(null);
    expect(empty.districts).toHaveLength(5);
    expect(empty.challenges).toEqual([]);
    expect(empty.tracks).toEqual([]);
    expect(empty.musicPlaying).toBe(false);
    expect(empty.currentDistrictId).toBe('plaza');
    expect(empty.version).toBe(VERSION_FALLBACK);

    const raw = {
      version: '2.3.4',
      musicPlaying: true,
      currentDistrictId: 'park',
      tracks: [
        { id: 'wax', title: 'Wax Poetic', artist: 'The Marigold Four', genre: 'Skate Punk', bpm: 172, duration: 140, description: '' },
        { id: '', title: 'Broken', artist: 'x', genre: 'y', bpm: 100, duration: 0, description: '' },
      ],
      districts: [{ id: 'plaza', name: 'Plaza Renamed', tagline: 'tag' }, { id: 'not-a-district', name: 'Nope', tagline: '' }],
      challenges: [
        {
          id: 'c1',
          name: 'Morning Warm-Up',
          description: 'Bank 5,000 points',
          kind: 'score',
          districtId: 'plaza',
          difficulty: 9,
          target: 5000,
          xp: 250,
          status: 'completed',
          best: 5200,
          completedAt: 1739361600000,
          active: false,
          progress: 5200,
        },
        {
          id: 'c2',
          name: 'Locked Line',
          description: '',
          kind: 'made-up-kind',
          districtId: 'bogus',
          difficulty: 0,
          target: -4,
          xp: -10,
          status: 'locked',
          active: false,
        },
        { id: 'c3', name: 'Active Grind', kind: 'grind', districtId: 'park', target: 5, status: 'active', active: true, progress: 2, xp: 100 },
        { id: '', name: 'No id' },
        'garbage',
      ],
      progression: {
        xp: 900,
        level: 3,
        title: 'Plaza Local',
        levelProgress: 1.9,
        xpIntoLevel: 100,
        xpForNext: 240,
        decks: [{ id: 'd1', name: 'Coral Classic', description: 'x', unlockLevel: 1, primary: '#e5613f', accent: '#f2b33d', unlocked: true, equipped: true }, { name: 'bad' }],
        wheels: [{ id: 'w1', name: 'Marigold', color: '#f2b33d', unlockLevel: 1, unlocked: true, equipped: true }],
        clothing: { shirt: '#123456' },
        stats: { totalDistance: 1200, totalTricks: 30, districtsVisited: ['plaza', 'park', 'atlantis'] },
        achievements: [{ id: 'a1', name: 'First Roll', description: 'Push once', unlocked: true, unlockedAt: 1700000000000 }],
      },
    } as unknown as Partial<UiMenuData>;

    const data = normalizeMenuData(raw);
    expect(data.version).toBe('2.3.4');
    expect(data.musicPlaying).toBe(true);
    expect(data.currentDistrictId).toBe('park');
    expect(data.tracks).toHaveLength(1);
    expect(data.tracks[0].id).toBe('wax');
    expect(data.currentTrackId).toBeNull(); // unknown id is dropped rather than faked

    // districts keep given entries and backfill the missing ones
    expect(data.districts).toHaveLength(5);
    expect(data.districts.find((d) => d.id === 'plaza')?.name).toBe('Plaza Renamed');
    expect(data.districts.some((d) => d.id === 'waterfront')).toBe(true);

    // challenge cards
    expect(data.challenges).toHaveLength(3);
    const c1 = data.challenges[0];
    expect(c1).toMatchObject({ id: 'c1', kind: 'score', difficulty: 3, status: 'completed', xp: 250, target: 5000 });
    expect(c1.completedAt).toBe(1739361600000);
    const c2 = data.challenges[1];
    expect(c2.kind).toBe('score'); // unknown kind falls back
    expect(c2.districtId).toBe('any');
    expect(c2.difficulty).toBe(1);
    expect(c2.target).toBe(0);
    expect(c2.xp).toBe(0);
    expect(c2.status).toBe('locked');
    expect(c2.lockedReason).toBeTruthy();
    const c3 = data.challenges[2];
    expect(c3.status).toBe('active');
    expect(c3.active).toBe(true);
    expect(c3.districtId).toBe('park');
    expect(c3.lockedReason).toBeUndefined();

    // progression sanitization
    const p = data.progression;
    expect(p.level).toBe(3);
    expect(p.levelProgress).toBe(1);
    expect(p.decks).toHaveLength(1);
    expect(p.wheels).toHaveLength(1);
    expect(p.clothing.shirt).toBe('#123456');
    expect(p.clothing.pants).toBeTruthy();
    expect(p.clothing.shoes).toBeTruthy();
    expect(p.clothing.hat).toBeTruthy();
    expect(p.stats.districtsVisited).toEqual(['plaza', 'park']);
    expect(p.stats.totalDistance).toBe(1200);
    expect(p.achievements).toHaveLength(1);
    // stats reconciled with the actual card list
    expect(p.stats.challengesTotal).toBe(3);
    expect(p.stats.challengesCompleted).toBe(1);
  });

  it('falls back to built-in districts when the provided list is invalid', () => {
    const data = normalizeMenuData({ districts: [{ id: 'bogus', name: 'Nope', tagline: '' }] } as unknown as Partial<UiMenuData>);
    expect(data.districts).toHaveLength(5);
    expect(data.districts.map((d) => d.id)).toEqual(FALLBACK_DISTRICTS.map((d) => d.id));
  });

  it('keeps a known current track id and drops unknown ones', () => {
    const tracks = [{ id: 't1', title: 'One', artist: 'A', genre: 'G', bpm: 120, duration: 100, description: '' }];
    const withKnown = normalizeMenuData({ tracks, currentTrackId: 't1' } as Partial<UiMenuData>);
    expect(withKnown.currentTrackId).toBe('t1');
    const withUnknown = normalizeMenuData({ tracks, currentTrackId: 'nope' } as Partial<UiMenuData>);
    expect(withUnknown.currentTrackId).toBeNull();
  });
});
