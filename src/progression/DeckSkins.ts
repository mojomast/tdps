import type { DeckSkin, WheelOption } from '../contracts';
import type { ProgressionState } from './ProgressionSystem';

/** A pure achievement predicate evaluated against the current progression state. */
export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  check(state: Readonly<ProgressionState>): boolean;
}

/**
 * Original GRIPTAPE deck graphics. Every design is unlocked by level only so
 * progression never depends on the challenge agent's ids. Deck `primary`,
 * `accent`, `grip` and `wheel` are fed straight into `PlayerRig.setColors`.
 */
export const DECK_SKINS: readonly DeckSkin[] = [
  {
    id: 'griptape-original',
    name: 'Griptape Original',
    description: 'Pale 7-ply, one coral slash, grip tape polished smooth by a thousand plaza sessions. The one in the window.',
    unlockLevel: 1,
    primary: '#e7dcc3',
    accent: '#e5613f',
    grip: '#1a1615',
    wheel: '#f5ead6',
  },
  {
    id: 'sunset-bleach',
    name: 'Sunset Bleach',
    description: 'A deck left on the boardwalk until the orange faded into cream. Smells faintly of salt and cheap sunscreen.',
    unlockLevel: 2,
    primary: '#f4a261',
    accent: '#ffe3c2',
    grip: '#2a2420',
    wheel: '#ffd166',
  },
  {
    id: 'tidewater-swirl',
    name: 'Tidewater Swirl',
    description: 'Teal poured over sea-foam, like the park bowl after a clean set rolls through. Built for transition lines.',
    unlockLevel: 3,
    primary: '#1f8a8c',
    accent: '#8fd0c8',
    grip: '#18303a',
    wheel: '#8fd0c8',
  },
  {
    id: 'marigold-bloom',
    name: 'Marigold Bloom',
    description: 'Marigold yellow split by a violet stem. The flower shop on Marigold Street sold out of these by noon.',
    unlockLevel: 4,
    primary: '#f2b33d',
    accent: '#7a3ea8',
    grip: '#211a16',
    wheel: '#ffd166',
  },
  {
    id: 'dockyard-rust',
    name: 'Dockyard Rust',
    description: 'Rust-red paint chipped over teal primer, exactly how the warehouse doors look at quitting time.',
    unlockLevel: 5,
    primary: '#a8412f',
    accent: '#2f8f9a',
    grip: '#1c1a18',
    wheel: '#e5613f',
  },
  {
    id: 'concrete-poet',
    name: 'Concrete Poet',
    description: 'Raw grey aggregate and a single ink stanza. For skaters who wax their ledges and read the plaques.',
    unlockLevel: 6,
    primary: '#b8b0a1',
    accent: '#1a1615',
    grip: '#2d2b28',
    wheel: '#f5ead6',
  },
  {
    id: 'coral-bay',
    name: 'Coral Bay',
    description: 'Coral underside, cream rails, seafoam wheels. Named after the pier, not the sunscreen, despite the rumors.',
    unlockLevel: 7,
    primary: '#e5613f',
    accent: '#f5ead6',
    grip: '#1a1615',
    wheel: '#8fd0c8',
  },
  {
    id: 'midnight-radio',
    name: 'Midnight Radio',
    description: 'Deep navy and hot-pink signal bars. Taped over the car stereo dial when the 101.3 late show comes on.',
    unlockLevel: 8,
    primary: '#18303a',
    accent: '#e3437a',
    grip: '#0f1214',
    wheel: '#7a3ea8',
  },
  {
    id: 'foam-and-fog',
    name: 'Foam & Fog',
    description: 'Morning fog caught between foam and sea glass. Quiet colours for the empty park before the groms arrive.',
    unlockLevel: 9,
    primary: '#9fc4c0',
    accent: '#f5ead6',
    grip: '#244656',
    wheel: '#8fd0c8',
  },
  {
    id: 'zine-cut',
    name: 'Zine Cut',
    description: 'Cream paper, black ink, one acid-lime strip. Cut from the centre spread of issue four with blunt scissors.',
    unlockLevel: 10,
    primary: '#f5ead6',
    accent: '#1a1615',
    grip: '#1a1615',
    wheel: '#b9d44a',
  },
  {
    id: 'gold-record',
    name: 'Gold Record',
    description: 'Gold leaf over ink, plated for the Marisol Bay Hall of Fame wall. Scratches instantly. Worth it.',
    unlockLevel: 12,
    primary: '#ffd166',
    accent: '#1a1615',
    grip: '#12100e',
    wheel: '#ffd166',
  },
];

/** Wheel urethane colours, unlocked by level. Ids stay stable for saved equipment. */
export const WHEEL_OPTIONS: readonly WheelOption[] = [
  { id: 'cream', name: 'Cream', color: '#f5ead6', unlockLevel: 1 },
  { id: 'marigold', name: 'Marigold', color: '#ffd166', unlockLevel: 2 },
  { id: 'teal', name: 'Tidewater Teal', color: '#1f8a8c', unlockLevel: 3 },
  { id: 'coral', name: 'Coral', color: '#e5613f', unlockLevel: 4 },
  { id: 'lime', name: 'Zine Lime', color: '#b9d44a', unlockLevel: 6 },
  { id: 'pink', name: 'Neon Pink', color: '#e3437a', unlockLevel: 8 },
  { id: 'violet', name: 'Midnight Violet', color: '#7a3ea8', unlockLevel: 10 },
  { id: 'ink', name: 'Ink Black', color: '#1a1615', unlockLevel: 12 },
];

/**
 * Achievements are pure predicates over `ProgressionState`. Timestamps are
 * stored in `state.stats.achievements[id]` (Unix milliseconds) by the system so
 * predicates themselves stay deterministic and side-effect free.
 */
export const ACHIEVEMENT_DEFS: readonly AchievementDef[] = [
  {
    id: 'first-roll',
    name: 'First Roll',
    description: 'Travel 100 m across Marisol Bay.',
    check: (s) => s.stats.totalDistance >= 100,
  },
  {
    id: 'bag-of-tricks',
    name: 'Bag of Tricks',
    description: 'Land 25 tricks.',
    check: (s) => s.stats.totalTricks >= 25,
  },
  {
    id: 'coping-call',
    name: 'Coping Call',
    description: 'Finish 10 grinds.',
    check: (s) => s.stats.totalGrinds >= 10,
  },
  {
    id: 'bail-artist',
    name: 'Bail Artist',
    description: 'Bail 10 times. Style is a process.',
    check: (s) => s.stats.bailCount >= 10,
  },
  {
    id: 'combo-cooker',
    name: 'Combo Cooker',
    description: 'Bank a single combo worth 2,000 points.',
    check: (s) => s.bestCombo >= 2_000,
  },
  {
    id: 'score-hound',
    name: 'Score Hound',
    description: 'Reach a run score of 5,000 points.',
    check: (s) => s.bestScore >= 5_000,
  },
  {
    id: 'marisol-tourist',
    name: 'Marisol Tourist',
    description: 'Skate in three different districts.',
    check: (s) => s.stats.districtsVisited.length >= 3,
  },
  {
    id: 'five-district-flow',
    name: 'Five-District Flow',
    description: 'Visit every district in Marisol Bay.',
    check: (s) => s.stats.districtsVisited.length >= 5,
  },
  {
    id: 'local-legend',
    name: 'Local Legend',
    description: 'Reach level 5.',
    check: (s) => s.level >= 5,
  },
  {
    id: 'hall-of-fame-bound',
    name: 'Hall of Fame Bound',
    description: 'Reach level 8.',
    check: (s) => s.level >= 8,
  },
  {
    id: 'challenge-hunter',
    name: 'Challenge Hunter',
    description: 'Complete 5 challenges.',
    check: (s) => {
      let count = 0;
      for (const id of Object.keys(s.challenges)) {
        if (s.challenges[id]?.completedAt !== undefined) count++;
      }
      return count >= 5;
    },
  },
  {
    id: 'golden-hour',
    name: 'Golden Hour',
    description: 'Skate for 30 minutes of play time.',
    check: (s) => s.stats.playSeconds >= 1_800,
  },
];
