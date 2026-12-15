/**
 * GRIPTAPE: OPERATION KICKFLIP — campaign catalogue + runtime.
 *
 * COORDINATE CONVENTION
 * ---------------------
 * `arena.center` is world-space. Every other arena point — `playerSpawn`,
 * `enemySpawns`, `collectibleSpawns`, `objective.position` and
 * `secret.position` — is an ARENA-LOCAL offset from `arena.center`:
 *
 *     world = arena.center + local
 *
 * For the four street districts the arena centre is the district centre from
 * `src/config/districts.ts` with `floorY = 0`, so arena-local offsets are also
 * district-local offsets. The Chapter 5 fortress arena sits on
 * `FORTRESS_ARENA_CENTER` with `floorY = FORTRESS_FLOOR_Y`; its local y offsets
 * are 0 because the centre already carries the floor height. Use
 * `toArenaWorld(arena, local)` whenever converting to player-space.
 *
 * This module owns campaign data only. Enemy archetypes, bosses, weapons and
 * modes live in their own modules; unlock ids are plain strings.
 */
import type {
  ArenaDefinition,
  ChapterDefinition,
  DistrictId,
  EnemyArchetypeId,
  GameEvent,
  MissionDefinition,
  MissionHudState,
  MissionObjectiveDef,
  MissionObjectiveType,
  MissionResult,
  MissionRewards,
  OperationModeId,
  RadioLine,
  UnlockRequirement,
  Vec3,
  WaveDef,
  WaveEntry,
} from '../contracts';
import { DISTRICTS } from '../config/districts';
import { FORTRESS_ARENA_CENTER, FORTRESS_FLOOR_Y, FORTRESS_RADIUS } from './constants';

// ---------------------------------------------------------------------------
// Constants & helpers
// ---------------------------------------------------------------------------

export const BOSS_IDS = [
  'fun-police-commissioner',
  'forklift-king',
  'senator-no-fun',
  'admiral-buzzkill',
  'supreme-director-null',
] as const;

export type CampaignBossId = (typeof BOSS_IDS)[number];

/** Every archetype id accepted by `EnemyArchetypeId`, in contract order. */
export const CAMPAIGN_ENEMY_ARCHETYPES: readonly EnemyArchetypeId[] = [
  'goon',
  'enforcer',
  'robot_guard',
  'drone',
  'shield_robot',
  'heavy_mech',
  'rival_skater',
  'jetpack',
  'rollerblade',
  'elite_agent',
  'boss',
];

/** Recurring radio cast. */
export const RADIO_SPEAKERS = {
  liberty: 'MAJOR LIBERTY',
  rook: 'ROOK',
  redTape: 'SGT. RED TAPE',
  shred: 'DISCIPLE OF SHRED',
} as const;

const { liberty: LIBERTY, rook: ROOK, redTape: RED_TAPE, shred: SHRED } = RADIO_SPEAKERS;

type StreetDistrictId = Exclude<DistrictId, 'park'>;
type CampaignDistrictId = DistrictId | 'fortress';

const DISTRICT_CENTERS: Record<DistrictId, Vec3> = (() => {
  const map = {} as Record<DistrictId, Vec3>;
  for (const district of DISTRICTS) {
    map[district.id] = { x: district.center.x, y: district.center.y, z: district.center.z };
  }
  return map;
})();

/** Arena-local point helper: x/z are horizontal offsets, y defaults to 0. */
function p(x: number, z: number, y = 0): Vec3 {
  return { x, y, z };
}

function copyVec(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function streetArena(
  id: string,
  districtId: StreetDistrictId,
  name: string,
  radius: number,
  playerSpawn: Vec3,
  enemySpawns: Vec3[],
): ArenaDefinition {
  const center = DISTRICT_CENTERS[districtId];
  return {
    id,
    name,
    center: copyVec(center),
    radius,
    floorY: 0,
    districtId,
    preset: districtId,
    playerSpawn: copyVec(playerSpawn),
    enemySpawns: enemySpawns.map(copyVec),
  };
}

function fortressArena(
  id: string,
  name: string,
  playerSpawn: Vec3,
  enemySpawns: Vec3[],
): ArenaDefinition {
  return {
    id,
    name,
    center: copyVec(FORTRESS_ARENA_CENTER),
    radius: FORTRESS_RADIUS,
    floorY: FORTRESS_FLOOR_Y,
    // ArenaDefinition.districtId is a street DistrictId; the fortress is identified by preset/constants.
    preset: 'fortress',
    playerSpawn: copyVec(playerSpawn),
    enemySpawns: enemySpawns.map(copyVec),
  };
}

function objective(
  id: string,
  type: MissionObjectiveType,
  label: string,
  target: number,
  extra: Partial<Omit<MissionObjectiveDef, 'id' | 'type' | 'label' | 'target'>> = {},
): MissionObjectiveDef {
  return { id, type, label, target, ...extra };
}

function entry(archetypeId: EnemyArchetypeId, count: number, delay?: number): WaveEntry {
  return delay === undefined ? { archetypeId, count } : { archetypeId, count, delay };
}

function wave(id: string, label: string, entries: WaveEntry[]): WaveDef {
  return { id, label, entries };
}

function startLine(speaker: string, text: string, duration: number): RadioLine {
  return { speaker, text, duration, trigger: 'start' };
}

function timedLine(speaker: string, text: string, at: number, duration: number): RadioLine {
  return { speaker, text, duration, at };
}

function triggerLine(
  speaker: string,
  text: string,
  trigger: NonNullable<RadioLine['trigger']>,
  duration: number,
): RadioLine {
  return { speaker, text, duration, trigger };
}

function bossUnlock(bossId: string, description: string): UnlockRequirement {
  return { type: 'boss', bossId, description };
}

function defaultUnlock(description: string): UnlockRequirement {
  return { type: 'default', description };
}

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

export const CHAPTERS: ChapterDefinition[] = [
  {
    id: 'ch1',
    number: 1,
    title: 'Make Skating Legal Again',
    subtitle: 'Chapter 1: The Banhammer Falls',
    districtId: 'plaza',
    locationName: 'Embarcadero Plaza',
    description:
      'The Committee for Recreational Compliance outlawed skateboarding before breakfast. Hit the plaza, document the crackdown, recover the impounded decks and take back Rook\'s skate shop.',
    tagline: 'They banned fun before lunch. We ordered seconds.',
    color: '#e7b06a',
    missionIds: ['ch1-m1', 'ch1-m2', 'ch1-m3'],
    bossId: 'fun-police-commissioner',
    unlockRequirement: defaultUnlock('Available from the start of OPERATION KICKFLIP.'),
  },
  {
    id: 'ch2',
    number: 2,
    title: 'Industrial Disagreement',
    subtitle: 'Chapter 2: Overtime for the Unlicensed',
    districtId: 'industrial',
    locationName: 'Dockyard Works',
    description:
      'Dockyard workers are being detained for skating on their lunch break, and something experimental is locked in the trick warehouse. Break out the riders, ace the warehouse gauntlet and lift the Forklift King\'s cargo.',
    tagline: 'The only thing shipping out today is the rulebook.',
    color: '#b84a32',
    missionIds: ['ch2-m1', 'ch2-m2', 'ch2-m3'],
    bossId: 'forklift-king',
    unlockRequirement: bossUnlock(
      'fun-police-commissioner',
      'Defeat the Fun Police Commissioner in "Citation for the Commissioner".',
    ),
  },
  {
    id: 'ch3',
    number: 3,
    title: 'Democracy on Wheels',
    subtitle: 'Chapter 3: The Filibuster of Fun',
    districtId: 'downtown',
    locationName: 'Marigold Street',
    description:
      'Marigold Street has been bored into submission by Senator No Fun. Plaster the street in resistance propaganda, throw the people a block party they will never forget and run the Senator\'s motorcade off the road.',
    tagline: 'Every vote counts. Every kickflip counts double.',
    color: '#e05a7a',
    missionIds: ['ch3-m1', 'ch3-m2', 'ch3-m3'],
    bossId: 'senator-no-fun',
    unlockRequirement: bossUnlock(
      'forklift-king',
      'Defeat the Forklift King in "The Forklift King\'s Cargo".',
    ),
  },
  {
    id: 'ch4',
    number: 4,
    title: 'Liberty or Deck',
    subtitle: 'Chapter 4: Boardwalk Rebellion',
    districtId: 'waterfront',
    locationName: 'Coral Bay Boardwalk',
    description:
      'Admiral Buzzkill has turned Coral Bay into a no-fun maritime zone, confiscating trophies and chasing skaters into the surf. Recover the trophies, survive the coastal downhill escape and raise the flag over the pier.',
    tagline: 'Give me liberty or give me a fresh sheet of grip tape.',
    color: '#f08d62',
    missionIds: ['ch4-m1', 'ch4-m2', 'ch4-m3'],
    bossId: 'admiral-buzzkill',
    unlockRequirement: bossUnlock(
      'senator-no-fun',
      'Defeat Senator No Fun in "Filibuster at Full Speed".',
    ),
  },
  {
    id: 'ch5',
    number: 5,
    title: 'The Final Amendment',
    subtitle: 'Chapter 5: The Null Hypothesis',
    districtId: 'fortress',
    locationName: 'The Null Fortress',
    description:
      'Supreme Director Null watches the city from a floating fortress of impossible geometry. Traverse his gravity nodes, survive the ultimate trick gauntlet, defeat Null and recover the Constitution before fun is amended out of existence.',
    tagline: 'One floating fortress. Zero permission slips.',
    color: '#8b6bd9',
    missionIds: ['ch5-m1', 'ch5-m2', 'ch5-m3'],
    bossId: 'supreme-director-null',
    unlockRequirement: bossUnlock(
      'admiral-buzzkill',
      'Defeat Admiral Buzzkill in "Liberate the Boardwalk".',
    ),
  },
];

// ---------------------------------------------------------------------------
// Missions
// ---------------------------------------------------------------------------

export const MISSIONS: MissionDefinition[] = [
  // =========================================================================
  // Chapter 1 — Make Skating Legal Again (Embarcadero Plaza)
  // =========================================================================
  {
    id: 'ch1-m1',
    chapterId: 'ch1',
    order: 1,
    title: 'Occupy the Pavement',
    codename: 'WELCOME WAGON',
    districtId: 'plaza',
    locationName: 'Embarcadero Plaza — South Promenade',
    briefing:
      'The Fun Police declared skateboarding illegal at sunrise and left a welcome committee on the plaza. Find out what they are really up to: snap up three impound receipts, run off the welcome committee and land a couple of tricks while you are at it.',
    stamp: 'CITATION NOT FOUND',
    radio: [
      startLine(
        LIBERTY,
        'Listen up, rookie. The Committee for Recreational Compliance banned skateboards at sunrise. We are about to become a paperwork problem.',
        5,
      ),
      startLine(
        ROOK,
        'They tossed my shop\'s impound receipts all over the plaza. Grab three before the wind files them under "evidence".',
        5,
      ),
      triggerLine(
        ROOK,
        'Heads up! The welcome committee brought friends. Your board is for tricks, and the pointy end of liberty is for everything else.',
        'wave',
        4.6,
      ),
      timedLine(
        LIBERTY,
        'Those receipts prove the ban is a money grab. Three tags and the whole city can read the fine print.',
        22,
        4.2,
      ),
      triggerLine(
        LIBERTY,
        'Receipt confirmed. We have got them dead to rights on line one.',
        'objective',
        3.4,
      ),
      triggerLine(
        ROOK,
        'You are looking rough! Back off, breathe, and let the combo meter do the talking.',
        'low-health',
        3.4,
      ),
      triggerLine(
        SHRED,
        'Whoa, a banked combo! That is the good stuff. Keep stacking style, rookie!',
        'combo',
        3.6,
      ),
      triggerLine(
        SHRED,
        'YOOO! First mission, first legend! I am putting your name on a sticker right now!',
        'complete',
        4,
      ),
    ],
    objectives: [
      objective('tag-south', 'collect', 'Grab the impound receipt by the south rail', 1, {
        position: p(-7, 12),
        radius: 3,
      }),
      objective('tag-east', 'collect', 'Grab the impound receipt by the east planter', 1, {
        position: p(11, 3),
        radius: 3,
      }),
      objective('tag-fountain', 'collect', 'Grab the impound receipt by the fountain', 1, {
        position: p(0, -4),
        radius: 3.2,
      }),
      objective('clear-welcome', 'eliminate', 'Run off the Fun Police welcome committee', 5),
      objective('warmup-tricks', 'trick', 'Land 2 tricks to celebrate', 2),
    ],
    optionalObjectives: [
      objective('bank-1500', 'score', 'Bank 1,500 style points', 1500),
      objective('spin-180', 'spin', 'Land a clean 180 spin', 1, { trickId: 'spin-180' }),
    ],
    waves: [
      wave('ch1-m1-w1', 'Welcome Wagon', [entry('goon', 3), entry('goon', 1, 1.5)]),
      wave('ch1-m1-w2', 'Permit Patrol', [entry('goon', 2), entry('enforcer', 2)]),
    ],
    arena: streetArena('arena-ch1-m1', 'plaza', 'Embarcadero Plaza — Occupation Zone', 38, p(0, 18), [
      p(-6, 8),
      p(6, 8),
      p(0, 2),
      p(-12, 4),
      p(12, 4),
      p(0, -6),
    ]),
    rewards: {
      xp: 500,
      currency: 200,
      unlocks: ['the-small-amendment', 'holo-ammo-odometer'],
      ratingBonus: { s: 150, a: 75, b: 30 },
    },
    musicTrack: 'sidewalk-radio',
    modifiers: ['tutorial-hints'],
    unlockRequirement: defaultUnlock('Available from the start of OPERATION KICKFLIP.'),
    secret: { id: 'secret-ch1-m1', label: 'Golden Parking Cone', position: p(-15, -12), radius: 2.8 },
  },
  {
    id: 'ch1-m2',
    chapterId: 'ch1',
    order: 2,
    title: 'The Great Deck Heist',
    codename: 'LOST & FOUND',
    districtId: 'plaza',
    locationName: 'Embarcadero Plaza — East Planter Stash',
    briefing:
      'Rook\'s skate shop was raided and three prototype decks vanished into the plaza. Recover all three decks from their hiding spots, chase off the repo crew and grind the rails long enough to remind everyone what the plaza is for.',
    stamp: 'STOLEN? NEVER HEARD OF IT',
    radio: [
      startLine(
        ROOK,
        'They cleaned out my display wall! Three prototype decks, hidden around the plaza like Easter eggs for jerks.',
        5,
      ),
      startLine(
        LIBERTY,
        'Find those decks and the skaters will follow. A movement runs on grip tape and spite.',
        4.5,
      ),
      triggerLine(
        ROOK,
        'Repo squad inbound! They have got badges, batons, and zero cardio.',
        'wave',
        4,
      ),
      timedLine(
        RED_TAPE,
        'Please fill out Lost Property Form 88-C. Include the exact date, time, and emotional damage.',
        20,
        4.4,
      ),
      triggerLine(
        LIBERTY,
        'That is one deck back. Rook might actually smile.',
        'objective',
        3.4,
      ),
      triggerLine(
        ROOK,
        'Easy there! A bruised skater is a bad customer. Find some space and let your health tick back up.',
        'low-health',
        3.8,
      ),
      triggerLine(
        SHRED,
        'That combo was smoother than fresh grip tape. Bank another one for me!',
        'combo',
        3.6,
      ),
      triggerLine(
        SHRED,
        'Three decks recovered! That is a whole quiver of rebellion, baby!',
        'complete',
        3.8,
      ),
    ],
    objectives: [
      objective('board-west', 'collect', 'Recover the stolen deck behind the west benches', 1, {
        position: p(-13, 6),
        radius: 3.2,
      }),
      objective('board-east', 'collect', 'Recover the stolen deck under the east planter', 1, {
        position: p(13, -2),
        radius: 3.2,
      }),
      objective('board-north', 'collect', 'Recover the stolen deck taped under the north rail', 1, {
        position: p(-2, -15),
        radius: 3.2,
      }),
      objective('repo-crew', 'eliminate', 'Repossess the repo crew\'s confidence', 7),
      objective('grind-ledger', 'grind', 'Grind the plaza rails for 3 seconds total', 3),
    ],
    optionalObjectives: [
      objective('manual-style', 'manual', 'Hold a manual for 1.5 seconds', 1.5),
      objective('score-2500', 'score', 'Bank 2,500 style points', 2500),
    ],
    waves: [
      wave('ch1-m2-w1', 'Repo Men', [entry('enforcer', 2), entry('goon', 2)]),
      wave('ch1-m2-w2', 'Bad Faith Bunch', [
        entry('goon', 2),
        entry('enforcer', 2),
        entry('shield_robot', 1, 1.2),
      ]),
    ],
    arena: streetArena('arena-ch1-m2', 'plaza', 'Embarcadero Plaza — East Planter', 38, p(2, 18), [
      p(-4, 8),
      p(8, 6),
      p(14, -2),
      p(-10, 0),
      p(0, -8),
      p(10, -12),
    ]),
    rewards: {
      xp: 650,
      currency: 260,
      unlocks: ['boom-board', 'sound-vinyl-scratch'],
      ratingBonus: { s: 180, a: 90, b: 40 },
    },
    musicTrack: 'wax-poetic',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch1-m1',
      description: 'Complete "Occupy the Pavement".',
    },
    secret: { id: 'secret-ch1-m2', label: 'Rook\'s First Grip Tape Roll', position: p(15, 14), radius: 2.6 },
  },
  {
    id: 'ch1-m3',
    chapterId: 'ch1',
    order: 3,
    title: 'Citation for the Commissioner',
    codename: 'ROLL-UP DOOR',
    districtId: 'plaza',
    locationName: 'Embarcadero Plaza — Rook\'s Skate Shop Forecourt',
    briefing:
      'The Fun Police Commissioner has turned Rook\'s skate shop into his command post. Break his honor guard, defeat the Commissioner himself and reach the shop door to roll up the shutters. Once the shop is back, the garage headquarters is open for business.',
    stamp: 'ORDER OF THE BOOT',
    radio: [
      startLine(
        LIBERTY,
        'This is it. The Commissioner is hiding behind his honor guard at Rook\'s shop, citation book in hand.',
        5,
      ),
      startLine(
        ROOK,
        'He is using my shop as a command post! Clear him out and the garage HQ is ours!',
        4.6,
      ),
      triggerLine(
        RED_TAPE,
        'The Commissioner reminds you that resisting fun regulation is a felony. In triplicate. With a cover sheet.',
        'wave',
        4.6,
      ),
      triggerLine(
        SHRED,
        'There he is! The Commissioner! Big hat, small whistle energy. Drop him!',
        'boss',
        4,
      ),
      timedLine(
        LIBERTY,
        'Honor guard first, Commissioner second. Keep moving or he will cite you for loitering.',
        24,
        4,
      ),
      triggerLine(
        LIBERTY,
        'That is one objective down. The Commissioner is sweating through his epaulettes.',
        'objective',
        3.8,
      ),
      triggerLine(
        ROOK,
        'You are hurting! Circle out, find a breather, then come back swinging.',
        'low-health',
        3.4,
      ),
      triggerLine(
        SHRED,
        'Now THAT is a combo! The Commissioner had to fan himself with a ticket!',
        'combo',
        3.8,
      ),
      triggerLine(
        LIBERTY,
        'Commissioner down! The garage doors are open, Rookie. Welcome to OPERATION KICKFLIP.',
        'complete',
        4.8,
      ),
    ],
    objectives: [
      objective('defeat-commissioner', 'boss', 'Defeat the Fun Police Commissioner', 1),
      objective('thin-blue-line', 'eliminate', 'Shut down the Commissioner\'s honor guard', 8),
      objective('open-shop', 'reach', 'Reach Rook\'s skate shop door and reopen it', 1, {
        position: p(0, -14),
        radius: 4.5,
      }),
    ],
    optionalObjectives: [
      objective('score-4000', 'score', 'Bank 4,000 style points', 4000),
      objective('spin-360', 'spin', 'Land a clean 360 spin', 1, { trickId: 'spin-360' }),
    ],
    waves: [
      wave('ch1-m3-w1', 'Honor Guard', [entry('goon', 3), entry('enforcer', 2)]),
      wave('ch1-m3-w2', 'Riot Line', [entry('shield_robot', 2), entry('enforcer', 2), entry('goon', 1)]),
      wave('ch1-m3-w3', 'The Commissioner', [entry('enforcer', 1), entry('goon', 1), entry('boss', 1, 1)]),
    ],
    bossId: 'fun-police-commissioner',
    arena: streetArena('arena-ch1-m3', 'plaza', 'Embarcadero Plaza — Skate Shop Forecourt', 38, p(0, 20), [
      p(-8, 8),
      p(8, 8),
      p(0, 2),
      p(-14, 0),
      p(14, 0),
      p(0, -8),
      p(-6, -10),
      p(6, -10),
    ]),
    rewards: {
      xp: 1200,
      currency: 500,
      unlocks: ['uncle-slam', 'washingtons-revenge', 'presentation-camera-flash'],
      ratingBonus: { s: 300, a: 150, b: 60 },
    },
    musicTrack: 'wax-poetic',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch1-m2',
      description: 'Complete "The Great Deck Heist".',
    },
    secret: {
      id: 'secret-ch1-m3',
      label: 'Commissioner\'s Confiscated Gold Whistle',
      position: p(-16, 14),
      radius: 2.8,
    },
  },

  // =========================================================================
  // Chapter 2 — Industrial Disagreement (Dockyard Works)
  // =========================================================================
  {
    id: 'ch2-m1',
    chapterId: 'ch2',
    order: 1,
    title: 'Rescue on the Loading Dock',
    codename: 'FREE RANGE SKATERS',
    districtId: 'industrial',
    locationName: 'Dockyard Works — Loading Dock Pens',
    briefing:
      'Three skaters are locked in loading dock pens for "loitering with intent to ollie". Reach all three pens to free them, thin out the yard guards and keep the dock rails singing while you are there.',
    stamp: 'DETAINED FOR SKATING',
    radio: [
      startLine(
        LIBERTY,
        'Three skaters are penned up in Dockyard Works for the crime of loitering with intent to ollie.',
        5,
      ),
      startLine(
        ROOK,
        'Their boards are still in impound, but they are not going anywhere without their riders. Spring them.',
        5,
      ),
      triggerLine(
        SHRED,
        'Free my people! And while you are at it, free the snacks in the vending machine!',
        'wave',
        4.2,
      ),
      timedLine(
        RED_TAPE,
        'Detainee release requires Form 14-J, a notary, and a blood sample from a willing eagle.',
        26,
        4.6,
      ),
      triggerLine(
        LIBERTY,
        'One skater free! That is one more set of wheels on our side.',
        'objective',
        3.6,
      ),
      triggerLine(
        ROOK,
        'You are banged up! Back off behind the containers and catch your breath.',
        'low-health',
        3.6,
      ),
      triggerLine(
        SHRED,
        'Ooh, big combo energy! The dockworkers are chanting your name!',
        'combo',
        3.4,
      ),
      triggerLine(
        LIBERTY,
        'All three are free! Listen to that — twelve wheels of pure gratitude rolling out of here.',
        'complete',
        4.4,
      ),
    ],
    objectives: [
      objective('skater-alpha', 'collect', 'Free the skater locked in pen A', 1, {
        position: p(-18, 0),
        radius: 3.5,
      }),
      objective('skater-bravo', 'collect', 'Free the skater locked in pen B', 1, {
        position: p(15, 6),
        radius: 3.5,
      }),
      objective('skater-charlie', 'collect', 'Free the skater locked in pen C', 1, {
        position: p(2, -16),
        radius: 3.5,
      }),
      objective('yard-guards', 'eliminate', 'Clear 8 Dockyard guards', 8),
    ],
    optionalObjectives: [
      objective('grind-250', 'grind', 'Grind the dock rails for 2.5 seconds total', 2.5),
      objective('score-3000', 'score', 'Bank 3,000 style points', 3000),
    ],
    waves: [
      wave('ch2-m1-w1', 'Yard Patrol', [entry('goon', 3), entry('enforcer', 2)]),
      wave('ch2-m1-w2', 'Forklift Escorts', [
        entry('robot_guard', 2),
        entry('goon', 2),
        entry('enforcer', 1),
      ]),
      wave('ch2-m1-w3', 'Dockyard Lockdown', [
        entry('enforcer', 2),
        entry('robot_guard', 2),
        entry('shield_robot', 1, 1),
      ]),
    ],
    arena: streetArena('arena-ch2-m1', 'industrial', 'Dockyard Works — Loading Dock Pens', 40, p(-6, 18), [
      p(-10, 6),
      p(6, 8),
      p(14, 2),
      p(-16, -2),
      p(2, -6),
      p(16, -10),
    ]),
    rewards: {
      xp: 800,
      currency: 320,
      unlocks: ['heatwave', 'trick-airtime-amplifier'],
      ratingBonus: { s: 220, a: 110, b: 45 },
    },
    musicTrack: 'wax-poetic',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch1-m3',
      description: 'Complete "Citation for the Commissioner".',
    },
    secret: { id: 'secret-ch2-m1', label: 'Rusty Golden Padlock', position: p(-20, -14), radius: 2.8 },
  },
  {
    id: 'ch2-m2',
    chapterId: 'ch2',
    order: 2,
    title: 'Night Shift at the Trick Warehouse',
    codename: 'OVERTIME TRICKS',
    districtId: 'industrial',
    locationName: 'Dockyard Works — Trick Warehouse Floor',
    briefing:
      'The night-shift skaters hold their illicit sessions inside the Dockyard trick warehouse. Complete the warehouse curriculum — kickflips, a long grind, a patient manual and a fat banked score — while the overtime squad tries to shut the session down.',
    stamp: 'CLOCKED OUT, THROWN DOWN',
    radio: [
      startLine(
        ROOK,
        'Dockyard\'s trick warehouse is where the night shift skates in secret. Show them the curriculum.',
        5,
      ),
      startLine(
        SHRED,
        'Trick gauntlet! Kickflips, grinds, manuals, and one big banked number. Make the warehouse echo!',
        4.8,
      ),
      triggerLine(
        LIBERTY,
        'They are sending the heavy forklift mechs. Keep your wheels under you and your chin up.',
        'wave',
        4.4,
      ),
      timedLine(
        RED_TAPE,
        'Overtime has not been approved. Please stop doing tricks until the paperwork catches up.',
        26,
        4.4,
      ),
      triggerLine(
        SHRED,
        'First assignment checked off! The warehouse ghosts are taking notes.',
        'objective',
        3.8,
      ),
      triggerLine(
        ROOK,
        'Watch those mechs! Reset your line and grab some breathing room.',
        'low-health',
        3.4,
      ),
      triggerLine(
        SHRED,
        'That combo just clocked in for a promotion! Keep it rolling!',
        'combo',
        3.6,
      ),
      triggerLine(
        ROOK,
        'That is a masterclass. I am framing the security footage.',
        'complete',
        3.8,
      ),
    ],
    objectives: [
      objective('kickflip-2', 'trick', 'Land 2 kickflips on the warehouse floor', 2, {
        trickId: 'kickflip',
      }),
      objective('grind-4', 'grind', 'Grind 4 seconds across Dockyard steel', 4),
      objective('manual-3', 'manual', 'Hold a manual for 3 seconds total', 3),
      objective('score-4500', 'score', 'Bank 4,500 style points', 4500),
      objective('warehouse-mechs', 'eliminate', 'Scrap 8 warehouse enforcers', 8),
    ],
    optionalObjectives: [
      objective('tre-flip', 'trick', 'Land a 360 flip', 1, { trickId: '360-flip' }),
      objective('spin-360', 'spin', 'Land a clean 360 spin', 1, { trickId: 'spin-360' }),
    ],
    waves: [
      wave('ch2-m2-w1', 'After-Hours Crew', [entry('robot_guard', 2), entry('enforcer', 2)]),
      wave('ch2-m2-w2', 'Forklift Traffic', [
        entry('heavy_mech', 1),
        entry('robot_guard', 2),
        entry('goon', 2),
      ]),
      wave('ch2-m2-w3', 'Overtime Squad', [
        entry('heavy_mech', 1),
        entry('robot_guard', 2),
        entry('elite_agent', 1, 1),
        entry('shield_robot', 1, 1),
      ]),
    ],
    arena: streetArena('arena-ch2-m2', 'industrial', 'Dockyard Works — Trick Warehouse', 42, p(0, 20), [
      p(-12, 10),
      p(10, 12),
      p(0, 2),
      p(-18, -4),
      p(16, -6),
      p(0, -14),
      p(-8, -16),
    ]),
    rewards: {
      xp: 900,
      currency: 360,
      unlocks: ['frostbite', 'liberty-star'],
      ratingBonus: { s: 240, a: 120, b: 50 },
    },
    musicTrack: 'wax-poetic',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch2-m1',
      description: 'Complete "Rescue on the Loading Dock".',
    },
    secret: {
      id: 'secret-ch2-m2',
      label: 'Prototype Rocket Grip Tape',
      position: p(20, 18),
      radius: 2.8,
    },
  },
  {
    id: 'ch2-m3',
    chapterId: 'ch2',
    order: 3,
    title: 'The Forklift King\'s Cargo',
    codename: 'EXPERIMENTAL TECH',
    districtId: 'industrial',
    locationName: 'Dockyard Works — Container Yard Throne',
    briefing:
      'The self-crowned Forklift King is hoarding a crate of experimental anti-gravity tech and a small army of loyalists. Recover the crate, dismantle his crew and knock the King off his throne before he ships the future of fun overseas.',
    stamp: 'HEAVY LIFTING, LIGHT PAPERWORK',
    radio: [
      startLine(
        LIBERTY,
        'The Forklift King is hoarding a crate of experimental tech in Dockyard Works. He calls it "inventory".',
        5,
      ),
      startLine(
        ROOK,
        'That crate has got anti-gravity prototypes inside. Grab it before he lists it on the black market.',
        5,
      ),
      triggerLine(
        RED_TAPE,
        'His Majesty requests that you stand still while being flattened. Please assume the flattened position.',
        'wave',
        4.6,
      ),
      triggerLine(
        SHRED,
        'There is the King! He is huge! Hit him with everything and stay off the tines!',
        'boss',
        4.2,
      ),
      timedLine(
        LIBERTY,
        'His loyalists are stalling for time. Clear the yard and the King runs out of places to hide.',
        28,
        4.2,
      ),
      triggerLine(
        LIBERTY,
        'The crate is ours! Now finish what you started with His Rotund Majesty.',
        'objective',
        4,
      ),
      triggerLine(
        ROOK,
        'You are on your last legs! Get some distance and let your health recover.',
        'low-health',
        3.6,
      ),
      triggerLine(
        SHRED,
        'THAT combo had forklift-certified horsepower! Somebody get a camera!',
        'combo',
        3.8,
      ),
      triggerLine(
        LIBERTY,
        'King dethroned, tech secured. Next stop: Marigold Street.',
        'complete',
        3.8,
      ),
    ],
    objectives: [
      objective('defeat-forklift-king', 'boss', 'Defeat the Forklift King', 1),
      objective('tech-crate', 'collect', 'Recover the experimental tech crate', 1, {
        position: p(14, -12),
        radius: 3.8,
      }),
      objective('yard-riot', 'eliminate', 'Shut down 10 of the King\'s loyalists', 10),
    ],
    optionalObjectives: [
      objective('spin-360', 'spin', 'Land a clean 360 spin', 1, { trickId: 'spin-360' }),
      objective('score-6000', 'score', 'Bank 6,000 style points', 6000),
    ],
    waves: [
      wave('ch2-m3-w1', 'Pallet Pushers', [entry('robot_guard', 3), entry('enforcer', 2)]),
      wave('ch2-m3-w2', 'Dockyard Heavy', [
        entry('heavy_mech', 1),
        entry('shield_robot', 2),
        entry('goon', 2),
        entry('robot_guard', 1),
      ]),
      wave('ch2-m3-w3', 'The Forklift King', [
        entry('heavy_mech', 1),
        entry('robot_guard', 1),
        entry('boss', 1, 1),
      ]),
    ],
    bossId: 'forklift-king',
    arena: streetArena('arena-ch2-m3', 'industrial', 'Dockyard Works — Container Yard', 42, p(0, 22), [
      p(-10, 10),
      p(10, 10),
      p(0, 2),
      p(-16, 0),
      p(16, 0),
      p(0, -10),
      p(-8, -14),
      p(8, -14),
    ]),
    rewards: {
      xp: 1500,
      currency: 600,
      unlocks: ['capital-punishment', 'thunder-truck', 'power-cell-big-battery-bill'],
      ratingBonus: { s: 350, a: 175, b: 70 },
    },
    musicTrack: 'wax-poetic',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch2-m2',
      description: 'Complete "Night Shift at the Trick Warehouse".',
    },
    secret: {
      id: 'secret-ch2-m3',
      label: 'Gold-Plated Forklift Key',
      position: p(-20, 20),
      radius: 2.8,
    },
  },

  // =========================================================================
  // Chapter 3 — Democracy on Wheels (Marigold Street)
  // =========================================================================
  {
    id: 'ch3-m1',
    chapterId: 'ch3',
    order: 1,
    title: 'Sticker the Vote',
    codename: 'PAPER ROUTE',
    districtId: 'downtown',
    locationName: 'Marigold Street — South Gate to Palace Marquee',
    briefing:
      'Marigold Street thinks nobody is coming to save them. Change their minds the old-fashioned way: paste four resistance flyers from the south gate to the Palace marquee, swat the censor drones out of the sky and land a few kickflips for the evening news.',
    stamp: 'APPROVED BY NOBODY',
    radio: [
      startLine(
        LIBERTY,
        'Marigold Street thinks nobody is coming to save them. Let us change their minds, one sticker at a time.',
        5,
      ),
      startLine(
        SHRED,
        'Flyers up, drones down! Make the whole street look like a rebellion sleepover!',
        4.4,
      ),
      triggerLine(
        RED_TAPE,
        'Unlicensed postering is a Class 3 Fun Offense. The fine doubles for every sticker you lick.',
        'wave',
        4.8,
      ),
      timedLine(
        ROOK,
        'The Palace marquee is at the far north end. Work your way up the street and keep the drones off your back.',
        22,
        4.6,
      ),
      triggerLine(
        LIBERTY,
        'First flyer is up! I can hear the Committee grinding its teeth from here.',
        'objective',
        3.8,
      ),
      triggerLine(
        SHRED,
        'Hey, easy! Even rebels need a breather. Duck into an alley and heal up!',
        'low-health',
        3.6,
      ),
      triggerLine(
        SHRED,
        'Look at that combo! Marigold is going to put you on a mural!',
        'combo',
        3.6,
      ),
      triggerLine(
        ROOK,
        'The whole street is talking. By midnight they will be skating in the fountain.',
        'complete',
        4.2,
      ),
    ],
    objectives: [
      objective('flyer-south', 'collect', 'Paste the wake-up flyer at the south gate', 1, {
        position: p(0, 12),
        radius: 3.5,
      }),
      objective('flyer-mid', 'collect', 'Paste the flyer at the mid-street crossing', 1, {
        position: p(-4, 0),
        radius: 3.5,
      }),
      objective('flyer-east', 'collect', 'Paste the flyer by the bus shelter', 1, {
        position: p(9, -8),
        radius: 3.5,
      }),
      objective('flyer-palace', 'collect', 'Paste the flyer on the Palace marquee', 1, {
        position: p(0, -20),
        radius: 4,
      }),
      objective('censor-drones', 'eliminate', 'Clear 8 street enforcers and drones', 8),
    ],
    optionalObjectives: [
      objective('kickflip-2', 'trick', 'Land 2 kickflips', 2, { trickId: 'kickflip' }),
      objective('score-3500', 'score', 'Bank 3,500 style points', 3500),
    ],
    waves: [
      wave('ch3-m1-w1', 'Neon Patrol', [entry('goon', 3), entry('drone', 2)]),
      wave('ch3-m1-w2', 'Censor Cloud', [
        entry('drone', 3),
        entry('elite_agent', 1),
        entry('enforcer', 2),
      ]),
      wave('ch3-m1-w3', 'Marquee Security', [
        entry('enforcer', 2),
        entry('drone', 2),
        entry('elite_agent', 1, 1),
      ]),
    ],
    arena: streetArena('arena-ch3-m1', 'downtown', 'Marigold Street — Flyer Route', 40, p(0, 20), [
      p(-8, 10),
      p(8, 10),
      p(0, 2),
      p(-14, -2),
      p(14, -4),
      p(0, -10),
      p(-10, -14),
    ]),
    rewards: {
      xp: 1000,
      currency: 400,
      unlocks: ['constitutional-crisis', 'core-eco-governor'],
      ratingBonus: { s: 260, a: 130, b: 55 },
    },
    musicTrack: 'marigold-nights',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch2-m3',
      description: 'Complete "The Forklift King\'s Cargo".',
    },
    secret: { id: 'secret-ch3-m1', label: 'Neon Gouging Sticker', position: p(16, 16), radius: 2.8 },
  },
  {
    id: 'ch3-m2',
    chapterId: 'ch3',
    order: 2,
    title: 'The People Demand a Half-Pipe',
    codename: 'PUBLIC ACCESS',
    districtId: 'downtown',
    locationName: 'Marigold Street — Palace Plinth Block Party',
    briefing:
      'The city cancelled the Marigold block party for "lack of permits". Bring it back with a half-pipe, a boombox and zero paperwork: bank a huge score, hold a manual, spin a clean 360, land four tricks and bounce the party poopers out of the plaza.',
    stamp: 'CANCELLED? COUNTER-PROGRAMMED',
    radio: [
      startLine(
        SHRED,
        'The city cancelled the block party for "lack of permits"! We are bringing it back with a half-pipe, a boombox, and zero permits!',
        5.2,
      ),
      startLine(
        ROOK,
        'A good line is the best entertainment. Bank a big score, spin, manual, and make the Palace jealous.',
        5,
      ),
      triggerLine(
        LIBERTY,
        'Give Marigold a show they cannot fine. Here come the party poopers!',
        'wave',
        4.2,
      ),
      timedLine(
        RED_TAPE,
        'Attention: this gathering is an unlawful assembly of fun. I am stamping a strongly worded frown.',
        24,
        4.6,
      ),
      triggerLine(
        SHRED,
        'Check that off the setlist! The crowd is going wild!',
        'objective',
        3.6,
      ),
      triggerLine(
        ROOK,
        'They are swarming you! Pop out of there and let your health get back up.',
        'low-health',
        3.6,
      ),
      triggerLine(
        SHRED,
        'A banked combo! Somewhere a permit office just burst into tears!',
        'combo',
        3.8,
      ),
      triggerLine(
        LIBERTY,
        'Look at them cheer! The Senator\'s approval numbers just dropped through the floor.',
        'complete',
        4.2,
      ),
    ],
    objectives: [
      objective('bank-7000', 'score', 'Bank 7,000 style points', 7000),
      objective('manual-3', 'manual', 'Hold a manual for 3 seconds total', 3),
      objective('spin-360', 'spin', 'Land a clean 360 spin', 1, { trickId: 'spin-360' }),
      objective('any-4', 'trick', 'Land 4 tricks of any kind', 4),
      objective('block-party-crashers', 'eliminate', 'Remove 10 Fun Police party poopers', 10),
    ],
    optionalObjectives: [
      objective('spin-540', 'spin', 'Land a clean 540 spin', 1, { trickId: 'spin-540' }),
      objective('heelflip-2', 'trick', 'Land 2 heelflips', 2, { trickId: 'heelflip' }),
    ],
    waves: [
      wave('ch3-m2-w1', 'Party Poopers', [
        entry('rival_skater', 2),
        entry('rollerblade', 2),
        entry('goon', 2),
      ]),
      wave('ch3-m2-w2', 'Sound Ordinance', [
        entry('rollerblade', 2),
        entry('drone', 2),
        entry('elite_agent', 1),
        entry('enforcer', 2),
      ]),
      wave('ch3-m2-w3', 'Neon Riot', [
        entry('rival_skater', 2),
        entry('rollerblade', 2),
        entry('elite_agent', 1, 1),
        entry('enforcer', 2),
      ]),
    ],
    arena: streetArena('arena-ch3-m2', 'downtown', 'Marigold Street — Palace Plinth', 42, p(0, 22), [
      p(-10, 12),
      p(10, 12),
      p(0, 4),
      p(-16, 0),
      p(16, -2),
      p(0, -10),
      p(-8, -16),
      p(8, -16),
    ]),
    rewards: {
      xp: 1150,
      currency: 460,
      unlocks: ['eagle-eye', 'sound-gavel-bang', 'arcade-continue-screen'],
      ratingBonus: { s: 280, a: 140, b: 60 },
    },
    musicTrack: 'wax-poetic',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch3-m1',
      description: 'Complete "Sticker the Vote".',
    },
    secret: {
      id: 'secret-ch3-m2',
      label: 'Mayor\'s Secret Mixtape',
      position: p(-18, 18),
      radius: 2.8,
    },
  },
  {
    id: 'ch3-m3',
    chapterId: 'ch3',
    order: 3,
    title: 'Filibuster at Full Speed',
    codename: 'MOTORCADE',
    districtId: 'downtown',
    locationName: 'Marigold Street — Motorcade Route',
    briefing:
      'Senator No Fun is doing a victory lap in his armored motorcade. Catch the motorcade at three checkpoints down Marigold Street, outrun his guards and defeat the Senator before he filibusters fun into the next century.',
    stamp: 'YIELD TO NO ONE',
    radio: [
      startLine(
        LIBERTY,
        'Senator No Fun is doing a victory lap in his armored motorcade. Cut him off at three checkpoints and he is out of excuses.',
        5.2,
      ),
      startLine(
        RED_TAPE,
        'The Senator is late for a filibuster against recess. He insists that you are late for a hearing.',
        4.8,
      ),
      triggerLine(
        SHRED,
        'Advance team incoming! Jetpacks! Of course he brought jetpacks. Light them up!',
        'wave',
        4.2,
      ),
      triggerLine(
        SHRED,
        'There is the Senator\'s limo! Big podium energy. Catch him and take him down!',
        'boss',
        4.2,
      ),
      timedLine(
        LIBERTY,
        'He is heading for the Palace marquee! Keep your speed up and do not let the escort box you in.',
        24,
        4.6,
      ),
      triggerLine(
        LIBERTY,
        'Checkpoint hit! The motorcade is losing drivers fast. Keep chasing!',
        'objective',
        3.8,
      ),
      triggerLine(
        ROOK,
        'You are running on fumes! Find a gap, heal up, then get back on the chase.',
        'low-health',
        3.8,
      ),
      triggerLine(
        SHRED,
        'A combo at full speed?! That is illegal in forty-nine states and mandatory in Marisol Bay!',
        'combo',
        4,
      ),
      triggerLine(
        LIBERTY,
        'Motorcade grounded! Democracy never moved so fast.',
        'complete',
        3.4,
      ),
    ],
    objectives: [
      objective('defeat-senator', 'boss', 'Defeat Senator No Fun\'s motorcade', 1),
      objective('checkpoint-south', 'collect', 'Catch the motorcade at the south gate', 1, {
        position: p(0, 12),
        radius: 4,
      }),
      objective('checkpoint-bus', 'collect', 'Catch the motorcade at the bus stop', 1, {
        position: p(8, -2),
        radius: 4,
      }),
      objective('checkpoint-palace', 'collect', 'Catch the motorcade at the Palace marquee', 1, {
        position: p(0, -18),
        radius: 4.5,
      }),
      objective('motorcade-guard', 'eliminate', 'Outrun and outgun 10 motorcade guards', 10),
    ],
    optionalObjectives: [
      objective('spin-360', 'spin', 'Land a clean 360 spin', 1, { trickId: 'spin-360' }),
      objective('score-7000', 'score', 'Bank 7,000 style points', 7000),
    ],
    waves: [
      wave('ch3-m3-w1', 'Advance Team', [
        entry('drone', 2),
        entry('jetpack', 2),
        entry('enforcer', 2),
      ]),
      wave('ch3-m3-w2', 'Motorcade Escort', [
        entry('elite_agent', 2),
        entry('jetpack', 2),
        entry('shield_robot', 1),
        entry('enforcer', 1),
      ]),
      wave('ch3-m3-w3', 'Senator No Fun', [
        entry('elite_agent', 1),
        entry('jetpack', 1),
        entry('boss', 1, 1),
      ]),
    ],
    bossId: 'senator-no-fun',
    arena: streetArena('arena-ch3-m3', 'downtown', 'Marigold Street — Motorcade Route', 42, p(0, 24), [
      p(-8, 14),
      p(8, 14),
      p(0, 6),
      p(-14, 0),
      p(14, -2),
      p(0, -12),
      p(-6, -16),
      p(6, -16),
    ]),
    rewards: {
      xp: 1700,
      currency: 680,
      unlocks: ['liberty-circuit', 'the-debt-ceiling', 'momentum-downhill-dynamo'],
      ratingBonus: { s: 380, a: 190, b: 80 },
    },
    musicTrack: 'marigold-nights',
    modifiers: ['high-speed-chase'],
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch3-m2',
      description: 'Complete "The People Demand a Half-Pipe".',
    },
    secret: {
      id: 'secret-ch3-m3',
      label: 'Senator\'s Filibuster Flip-Flops',
      position: p(-17, -12),
      radius: 2.8,
    },
  },

  // =========================================================================
  // Chapter 4 — Liberty or Deck (Coral Bay Boardwalk)
  // =========================================================================
  {
    id: 'ch4-m1',
    chapterId: 'ch4',
    order: 1,
    title: 'Trophies of the Unfun',
    codename: 'HARDWARE HUNT',
    districtId: 'waterfront',
    locationName: 'Coral Bay Boardwalk — Pier Trophy Vault',
    briefing:
      'Admiral Buzzkill confiscated every trophy from the Coral Bay Games and stashed them along the boardwalk. Recover all three trophies, grind the boardwalk rails and clear out the vault security so the trophies can come home to the garage.',
    stamp: 'PARTICIPATION? DENIED.',
    radio: [
      startLine(
        ROOK,
        'The Admiral confiscated every trophy from the Coral Bay Games. They are stashed all along the boardwalk.',
        5,
      ),
      startLine(
        LIBERTY,
        'Those trophies belong to the skaters. Bring them home and the boardwalk will remember whose side it is on.',
        5,
      ),
      triggerLine(
        RED_TAPE,
        'Trophy release Form 9-K requires proof of ownership, which was confiscated with the trophies.',
        'wave',
        4.6,
      ),
      timedLine(
        SHRED,
        'Check the pier gate, the north boardwalk, and the sunset deck! And look out for jetpack patrols!',
        24,
        4.6,
      ),
      triggerLine(
        ROOK,
        'That is one trophy safe! The engraving alone is worth a fortune in bragging rights.',
        'objective',
        4,
      ),
      triggerLine(
        ROOK,
        'You are taking a beating! Duck behind the pier and let your health climb back up.',
        'low-health',
        3.8,
      ),
      triggerLine(
        SHRED,
        'That combo belongs in a trophy case of its own!',
        'combo',
        3.2,
      ),
      triggerLine(
        ROOK,
        'Every trophy accounted for! Wait till the groms see these polished up in the garage.',
        'complete',
        4.2,
      ),
    ],
    objectives: [
      objective('trophy-north', 'collect', 'Recover the North Boardwalk trophy', 1, {
        position: p(-12, 6),
        radius: 3.5,
      }),
      objective('trophy-pier', 'collect', 'Recover the Pier Gate trophy', 1, {
        position: p(8, -10),
        radius: 3.5,
      }),
      objective('trophy-sunset', 'collect', 'Recover the Sunset Deck trophy', 1, {
        position: p(-4, -20),
        radius: 3.5,
      }),
      objective('vault-security', 'eliminate', 'Clear 10 boardwalk security skaters', 10),
      objective('grind-3', 'grind', 'Grind 3 seconds along the boardwalk rails', 3),
    ],
    optionalObjectives: [
      objective('manual-3', 'manual', 'Hold a manual for 3 seconds total', 3),
      objective('score-5000', 'score', 'Bank 5,000 style points', 5000),
    ],
    waves: [
      wave('ch4-m1-w1', 'Vault Security', [
        entry('rollerblade', 3),
        entry('rival_skater', 2),
        entry('goon', 2),
      ]),
      wave('ch4-m1-w2', 'Jetpack Patrol', [
        entry('jetpack', 3),
        entry('rollerblade', 2),
        entry('enforcer', 2),
      ]),
      wave('ch4-m1-w3', 'Admiral\'s Elite', [
        entry('elite_agent', 2),
        entry('jetpack', 2),
        entry('rival_skater', 2),
        entry('shield_robot', 1, 1),
      ]),
    ],
    arena: streetArena('arena-ch4-m1', 'waterfront', 'Coral Bay Boardwalk — Trophy Vault', 42, p(0, 22), [
      p(-10, 12),
      p(10, 12),
      p(0, 4),
      p(-16, 0),
      p(16, -2),
      p(0, -8),
      p(-10, -16),
      p(10, -16),
    ]),
    rewards: {
      xp: 1300,
      currency: 520,
      unlocks: ['gravity-violation', 'manifest-destiny', 'elemental-gravity-well'],
      ratingBonus: { s: 300, a: 150, b: 65 },
    },
    musicTrack: 'saltline',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch3-m3',
      description: 'Complete "Filibuster at Full Speed".',
    },
    secret: {
      id: 'secret-ch4-m1',
      label: 'Solid Gold Skate Key',
      position: p(18, 18),
      radius: 2.8,
    },
  },
  {
    id: 'ch4-m2',
    chapterId: 'ch4',
    order: 2,
    title: 'Coast Down, Law Down',
    codename: 'DOWNHILL EXPRESS',
    districtId: 'waterfront',
    locationName: 'Coral Bay Boardwalk — North Gate to Sunset Deck',
    briefing:
      'The Admiral\'s pursuit squad is on your tail. Sprint the boardwalk from the north gate through the kite line and pier gate to the sunset escape point, shake off ten pursuers and bank a big score before the tide rolls in.',
    stamp: 'SPEED LIMIT? NO LIMIT.',
    radio: [
      startLine(
        LIBERTY,
        'The Admiral\'s pursuit squad is on your tail. Run the boardwalk gates from north to sunset and do not look back.',
        5.2,
      ),
      startLine(
        SHRED,
        'Downhill escape! Tuck, carve, spin, and let gravity do the paperwork!',
        4.2,
      ),
      triggerLine(
        ROOK,
        'They are dropping jets on you! Keep your line tight and your combo tighter!',
        'wave',
        4.2,
      ),
      timedLine(
        RED_TAPE,
        'You are exceeding the municipal fun limit. Pull over and complete Form 12-SPEED. In pen.',
        24,
        4.6,
      ),
      triggerLine(
        LIBERTY,
        'Gate cleared! Keep that speed up, the sunset deck is waiting.',
        'objective',
        3.6,
      ),
      triggerLine(
        ROOK,
        'They got you good! Find a ramp, break line of sight, and heal up.',
        'low-health',
        3.6,
      ),
      triggerLine(
        SHRED,
        'A combo at that speed?! Gravity is officially your co-pilot!',
        'combo',
        3.6,
      ),
      triggerLine(
        LIBERTY,
        'You lost them at the sunset deck! That is how you close a case file.',
        'complete',
        4,
      ),
    ],
    objectives: [
      objective('gate-north', 'collect', 'Blast through the north boardwalk gate', 1, {
        position: p(0, 16),
        radius: 4,
      }),
      objective('gate-kite', 'collect', 'Blast through the kite line gate', 1, {
        position: p(6, 4),
        radius: 4,
      }),
      objective('gate-pier', 'collect', 'Blast through the pier gate', 1, {
        position: p(-4, -10),
        radius: 4,
      }),
      objective('gate-sunset', 'collect', 'Reach the sunset escape point', 1, {
        position: p(0, -24),
        radius: 4.5,
      }),
      objective('score-6000', 'score', 'Bank 6,000 style points', 6000),
      objective('coastal-pursuit', 'eliminate', 'Shake off 10 pursuing officers', 10),
    ],
    optionalObjectives: [
      objective('spin-360', 'spin', 'Land a clean 360 spin at full speed', 1, {
        trickId: 'spin-360',
      }),
      objective('grind-4', 'grind', 'Grind 4 seconds during the escape', 4),
    ],
    waves: [
      wave('ch4-m2-w1', 'Pursuit Team', [
        entry('rollerblade', 3),
        entry('jetpack', 2),
        entry('enforcer', 2),
      ]),
      wave('ch4-m2-w2', 'Roadblock', [
        entry('enforcer', 2),
        entry('shield_robot', 2),
        entry('jetpack', 2),
        entry('elite_agent', 1),
      ]),
      wave('ch4-m2-w3', 'Sky Chase', [
        entry('jetpack', 3),
        entry('drone', 2),
        entry('elite_agent', 2),
        entry('rollerblade', 1),
      ]),
    ],
    arena: streetArena('arena-ch4-m2', 'waterfront', 'Coral Bay Boardwalk — Downhill Escape', 44, p(0, 26), [
      p(-10, 16),
      p(10, 16),
      p(0, 8),
      p(-16, 2),
      p(16, 0),
      p(0, -8),
      p(-8, -18),
      p(8, -18),
      p(0, -22),
    ]),
    rewards: {
      xp: 1450,
      currency: 580,
      unlocks: ['the-filibuster', 'taxpayer', 'elemental-cryo-coil'],
      ratingBonus: { s: 320, a: 160, b: 70 },
    },
    musicTrack: 'saltline',
    modifiers: ['downhill-rush'],
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch4-m1',
      description: 'Complete "Trophies of the Unfun".',
    },
    secret: {
      id: 'secret-ch4-m2',
      label: 'Admiral\'s Seashell Megaphone',
      position: p(-20, 16),
      radius: 2.8,
    },
  },
  {
    id: 'ch4-m3',
    chapterId: 'ch4',
    order: 3,
    title: 'Liberate the Boardwalk',
    codename: 'OPERATION BOARDWALK',
    districtId: 'waterfront',
    locationName: 'Coral Bay Boardwalk — Pier Tower',
    briefing:
      'Admiral Buzzkill\'s fleet has Coral Bay locked down. Break his beachhead, weather the jetstream squadron, defeat the Admiral himself and raise the liberty flag at the pier tower so every skater on the coast knows the boardwalk is free.',
    stamp: 'ANCHORS AWEIGH? MORE LIKE ANCHORS AWAY.',
    radio: [
      startLine(
        LIBERTY,
        'Admiral Buzzkill\'s fleet has Coral Bay locked down. Take the pier tower and raise our flag.',
        5,
      ),
      startLine(
        ROOK,
        'Every skater on this boardwalk is watching. Give them a reason to cheer.',
        4.4,
      ),
      triggerLine(
        RED_TAPE,
        'By order of the Admiral, the boardwalk is now a no-fun maritime zone. Please drown quietly.',
        'wave',
        4.8,
      ),
      triggerLine(
        SHRED,
        'That is the Admiral! He is all float, no fight! Send him back to the harbor!',
        'boss',
        4,
      ),
      timedLine(
        LIBERTY,
        'The flag is at the end of the pier. Clear the landing zone before you raise it.',
        26,
        4.2,
      ),
      triggerLine(
        LIBERTY,
        'That is one item off the Admiral\'s very long list of problems.',
        'objective',
        3.8,
      ),
      triggerLine(
        ROOK,
        'You are hurt! Break away from the jets and get your health back!',
        'low-health',
        3.4,
      ),
      triggerLine(
        SHRED,
        'That combo should be declared a national treasure!',
        'combo',
        3.4,
      ),
      triggerLine(
        LIBERTY,
        'The flag is flying over Coral Bay! One fortress left, Rookie. Rest up — we are going airborne.',
        'complete',
        5,
      ),
    ],
    objectives: [
      objective('defeat-admiral', 'boss', 'Defeat Admiral Buzzkill', 1),
      objective('liberation-force', 'eliminate', 'Defeat 12 of the Admiral\'s enforcers', 12),
      objective('raise-flag', 'reach', 'Raise the liberty flag at the pier tower', 1, {
        position: p(0, -26),
        radius: 4.5,
      }),
    ],
    optionalObjectives: [
      objective('spin-540', 'spin', 'Land a clean 540 spin', 1, { trickId: 'spin-540' }),
      objective('score-8000', 'score', 'Bank 8,000 style points', 8000),
    ],
    waves: [
      wave('ch4-m3-w1', 'Beachhead', [
        entry('rollerblade', 3),
        entry('enforcer', 2),
        entry('jetpack', 2),
      ]),
      wave('ch4-m3-w2', 'Jetstream Squadron', [
        entry('jetpack', 3),
        entry('elite_agent', 2),
        entry('shield_robot', 2),
        entry('drone', 2),
      ]),
      wave('ch4-m3-w3', 'Admiral Buzzkill', [
        entry('elite_agent', 2),
        entry('jetpack', 1),
        entry('boss', 1, 1),
      ]),
    ],
    bossId: 'admiral-buzzkill',
    arena: streetArena('arena-ch4-m3', 'waterfront', 'Coral Bay Boardwalk — Pier Tower', 44, p(0, 24), [
      p(-10, 14),
      p(10, 14),
      p(0, 6),
      p(-16, 0),
      p(16, 0),
      p(0, -10),
      p(-8, -18),
      p(8, -18),
    ]),
    rewards: {
      xp: 2000,
      currency: 800,
      unlocks: ['presidential-pardon', 'fourth-of-july', 'housing-eagle-talon-shroud'],
      ratingBonus: { s: 420, a: 210, b: 90 },
    },
    musicTrack: 'saltline',
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch4-m2',
      description: 'Complete "Coast Down, Law Down".',
    },
    secret: {
      id: 'secret-ch4-m3',
      label: 'Admiral\'s Golden Lifesaver',
      position: p(20, 10),
      radius: 2.8,
    },
  },

  // =========================================================================
  // Chapter 5 — The Final Amendment (The Null Fortress)
  // =========================================================================
  {
    id: 'ch5-m1',
    chapterId: 'ch5',
    order: 1,
    title: 'Impossible Is Just a Building Code',
    codename: 'NO PERMIT NEEDED',
    districtId: 'fortress',
    locationName: 'The Null Fortress — Outer Ring',
    briefing:
      'Welcome to Null\'s floating fortress, where the stairs go sideways and the gravity is a suggestion. Traverse to the east, west and north gravity nodes to crack the shield, disable the outer ring sentries and keep your board under your feet.',
    stamp: 'STRUCTURALLY UNSOUND',
    radio: [
      startLine(
        LIBERTY,
        'Welcome to Null\'s floating fortress, Rookie. Everything here is designed to be impossible. That is your cue.',
        5.2,
      ),
      startLine(
        SHRED,
        'Impossible obstacles? Please. You once kickflipped a moving bus. Allegedly.',
        4.2,
      ),
      triggerLine(
        RED_TAPE,
        'You are trespassing in restricted airspace. Form 0-Null has been pre-rejected on your behalf.',
        'wave',
        4.6,
      ),
      timedLine(
        LIBERTY,
        'Three gravity nodes: east, west, and north. Hit them all and the fortress shield starts to buckle.',
        26,
        4.6,
      ),
      triggerLine(
        LIBERTY,
        'Gravity node stabilized! One step closer to cracking this floating eyesore.',
        'objective',
        3.8,
      ),
      triggerLine(
        ROOK,
        'Whoa, you are fading! Back off the sentries and let your health come back.',
        'low-health',
        3.6,
      ),
      triggerLine(
        SHRED,
        'A combo on a floating fortress?! That is one small kickflip for you, one giant ollie for everybody!',
        'combo',
        4.2,
      ),
      triggerLine(
        LIBERTY,
        'Three gravity nodes stabilized! The fortress shield is cracking. Keep climbing.',
        'complete',
        4.2,
      ),
    ],
    objectives: [
      objective('node-east', 'reach', 'Traverse to the east gravity node', 1, {
        position: p(15, 4),
        radius: 3.2,
      }),
      objective('node-west', 'reach', 'Traverse to the west gravity node', 1, {
        position: p(-15, 4),
        radius: 3.2,
      }),
      objective('node-north', 'reach', 'Traverse to the north gravity node', 1, {
        position: p(0, -16),
        radius: 3.2,
      }),
      objective('fortress-sentries', 'eliminate', 'Disable 10 fortress sentries', 10),
    ],
    optionalObjectives: [
      objective('grind-3', 'grind', 'Grind 3 seconds on the fortress rails', 3),
      objective('score-6000', 'score', 'Bank 6,000 style points', 6000),
    ],
    waves: [
      wave('ch5-m1-w1', 'Outer Ring Patrol', [
        entry('robot_guard', 3),
        entry('drone', 2),
        entry('enforcer', 2),
      ]),
      wave('ch5-m1-w2', 'Gravity Guard', [
        entry('shield_robot', 2),
        entry('jetpack', 3),
        entry('robot_guard', 2),
        entry('heavy_mech', 1),
      ]),
      wave('ch5-m1-w3', 'Inner Gatekeepers', [
        entry('elite_agent', 2),
        entry('shield_robot', 2),
        entry('heavy_mech', 2),
        entry('jetpack', 1, 1),
      ]),
    ],
    arena: fortressArena('arena-ch5-m1', 'The Null Fortress — Outer Ring', p(0, 14), [
      p(-8, 8),
      p(8, 8),
      p(0, 2),
      p(-12, -2),
      p(12, -2),
      p(0, -10),
      p(-8, -14),
      p(8, -14),
    ]),
    rewards: {
      xp: 1800,
      currency: 720,
      unlocks: ['state-of-the-union', 'quantum-kickflip', 'momentum-rail-boost-flywheel'],
      ratingBonus: { s: 400, a: 200, b: 85 },
    },
    musicTrack: 'wax-poetic',
    modifiers: ['low-gravity'],
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch4-m3',
      description: 'Complete "Liberate the Boardwalk".',
    },
    secret: { id: 'secret-ch5-m1', label: 'Null\'s Spare Halo', position: p(-17, 10), radius: 2.6 },
  },
  {
    id: 'ch5-m2',
    chapterId: 'ch5',
    order: 2,
    title: 'The Ultimate Trick Gauntlet',
    codename: 'NULL PROOF',
    districtId: 'fortress',
    locationName: 'The Null Fortress — Gauntlet Chamber',
    briefing:
      'Null built a gauntlet to break the spirit of every skater in America: kickflips, a 360 flip, a clean 540 spin, a five-second grind, a four-second manual and a monstrous banked score. Clear the gauntlet guards and prove that style cannot be legislated.',
    stamp: 'TRICK OR DIE, LITERALLY',
    radio: [
      startLine(
        SHRED,
        'This is the one I have been waiting for! Kickflips, a tre, a 540, a long grind, a longer manual, and a monster score!',
        5.4,
      ),
      startLine(
        ROOK,
        'No pressure, but every skater in Marisol Bay is watching this feed. Land it clean.',
        4.4,
      ),
      triggerLine(
        LIBERTY,
        'Null\'s gauntlet guards are waking up. Use them as moving obstacles.',
        'wave',
        4.2,
      ),
      timedLine(
        SHRED,
        'Quick checklist: two kickflips down, a 360 flip, a 540 spin, grind five seconds, manual four. You got this!',
        26,
        5,
      ),
      triggerLine(
        SHRED,
        'Assignment crushed! The gauntlet is starting to look nervous.',
        'objective',
        3.8,
      ),
      triggerLine(
        ROOK,
        'Your health is low! Clear some space and let the board breathe.',
        'low-health',
        3.4,
      ),
      triggerLine(
        SHRED,
        'WHAT A COMBO! The leaderboard just fainted!',
        'combo',
        3.4,
      ),
      triggerLine(
        SHRED,
        'YOU BEAST! That was the cleanest gauntlet I have ever broadcast! One mission left!',
        'complete',
        4.6,
      ),
    ],
    objectives: [
      objective('kickflip-3', 'trick', 'Land 3 kickflips', 3, { trickId: 'kickflip' }),
      objective('tre-flip-1', 'trick', 'Land a 360 flip', 1, { trickId: '360-flip' }),
      objective('spin-540', 'spin', 'Land a clean 540 spin', 1, { trickId: 'spin-540' }),
      objective('grind-5', 'grind', 'Grind 5 seconds on fortress rails', 5),
      objective('manual-4', 'manual', 'Hold a manual for 4 seconds total', 4),
      objective('score-9000', 'score', 'Bank 9,000 style points', 9000),
      objective('gauntlet-guards', 'eliminate', 'Defeat 12 gauntlet guards', 12),
    ],
    optionalObjectives: [
      objective('heelflip-2', 'trick', 'Land 2 heelflips', 2, { trickId: 'heelflip' }),
      objective('score-11000', 'score', 'Bank 11,000 style points', 11000),
    ],
    waves: [
      wave('ch5-m2-w1', 'Gauntlet Warm-Up', [
        entry('rival_skater', 2),
        entry('robot_guard', 2),
        entry('drone', 2),
      ]),
      wave('ch5-m2-w2', 'Elite Floor', [
        entry('elite_agent', 3),
        entry('shield_robot', 2),
        entry('jetpack', 2),
      ]),
      wave('ch5-m2-w3', 'Heavy Metal Finale', [
        entry('heavy_mech', 2),
        entry('elite_agent', 2),
        entry('jetpack', 2),
        entry('shield_robot', 2, 1),
      ]),
    ],
    arena: fortressArena('arena-ch5-m2', 'The Null Fortress — Gauntlet Chamber', p(0, 14), [
      p(-8, 8),
      p(8, 8),
      p(0, 2),
      p(-12, -2),
      p(12, -2),
      p(0, -10),
      p(-8, -14),
      p(8, -14),
    ]),
    rewards: {
      xp: 2200,
      currency: 880,
      unlocks: ['the-federal-reserve', 'bald-eagle-9000', 'chemical-romance', 'presentation-comic-stamp'],
      ratingBonus: { s: 450, a: 225, b: 95 },
    },
    musicTrack: 'wax-poetic',
    modifiers: ['trick-gauntlet'],
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch5-m1',
      description: 'Complete "Impossible Is Just a Building Code".',
    },
    secret: {
      id: 'secret-ch5-m2',
      label: 'Golden Kickflip Trophy',
      position: p(16, 6),
      radius: 2.6,
    },
  },
  {
    id: 'ch5-m3',
    chapterId: 'ch5',
    order: 3,
    title: 'Null and Void',
    codename: 'KICKFLIP FOR AMERICA',
    districtId: 'fortress',
    locationName: 'The Null Fortress — Throne Vault',
    briefing:
      'Supreme Director Null is in the throne vault with the original Constitution and the last shred of American fun. Recover the Constitution from his vault, defeat Null and his inner circle and reach the freedom beacon to restore fun to the nation.',
    stamp: 'THE FINAL AMENDMENT',
    radio: [
      startLine(
        LIBERTY,
        'This is it, Rookie. Null is in the throne vault with the Constitution and the last shred of American fun.',
        5.2,
      ),
      startLine(
        ROOK,
        'We are all on the radio with you. Every skater, every shop, every kid who ever got a citation for ollieing.',
        5,
      ),
      triggerLine(
        RED_TAPE,
        'Supreme Director Null declares this mission... wait. My stamp is stuck. Is that hope? I am stamping APPROVED!',
        'wave',
        5.2,
      ),
      triggerLine(
        SHRED,
        'NULL! Big collar, zero style! Take back the Constitution and stick the landing of the century!',
        'boss',
        4.6,
      ),
      timedLine(
        LIBERTY,
        'The Constitution is in the west vault. The freedom beacon is behind Null\'s throne. Stay on your board!',
        28,
        4.8,
      ),
      triggerLine(
        LIBERTY,
        'That is one piece of the finale locked in. Hold the line, Rookie!',
        'objective',
        3.8,
      ),
      triggerLine(
        ROOK,
        'You are almost out! Find cover, catch your breath, and finish this!',
        'low-health',
        3.6,
      ),
      triggerLine(
        SHRED,
        'THAT combo just made history! Somebody carve it into a monument!',
        'combo',
        3.8,
      ),
      triggerLine(
        LIBERTY,
        'Null is null and void! Grab the Constitution and get to the beacon. America\'s favorite menace strikes again!',
        'complete',
        5.4,
      ),
    ],
    objectives: [
      objective('defeat-null', 'boss', 'Defeat Supreme Director Null', 1),
      objective('the-constitution', 'collect', 'Recover the original Constitution from Null\'s vault', 1, {
        position: p(-14, -4),
        radius: 3.5,
      }),
      objective('null-guard', 'eliminate', 'Defeat 14 of Null\'s inner circle', 14),
      objective('freedom-beacon', 'reach', 'Reach the freedom beacon and restore fun to America', 1, {
        position: p(0, -17),
        radius: 3.6,
      }),
    ],
    optionalObjectives: [
      objective('spin-540', 'spin', 'Land a clean 540 spin', 1, { trickId: 'spin-540' }),
      objective('score-12000', 'score', 'Bank 12,000 style points', 12000),
    ],
    waves: [
      wave('ch5-m3-w1', 'Inner Circle', [
        entry('elite_agent', 3),
        entry('shield_robot', 2),
        entry('jetpack', 2),
        entry('drone', 2),
      ]),
      wave('ch5-m3-w2', 'Null\'s Vanguard', [
        entry('heavy_mech', 2),
        entry('elite_agent', 3),
        entry('jetpack', 3),
        entry('shield_robot', 2),
      ]),
      wave('ch5-m3-w3', 'Supreme Director Null', [
        entry('elite_agent', 2),
        entry('heavy_mech', 1),
        entry('jetpack', 1),
        entry('boss', 1, 1),
      ]),
    ],
    bossId: 'supreme-director-null',
    arena: fortressArena('arena-ch5-m3', 'The Null Fortress — Throne Vault', p(0, 15), [
      p(-8, 9),
      p(8, 9),
      p(0, 3),
      p(-13, -1),
      p(13, -1),
      p(0, -9),
      p(-8, -14),
      p(8, -14),
    ]),
    rewards: {
      xp: 3000,
      currency: 1200,
      unlocks: ['the-constitution', 'big-government', 'freedom-dispenser'],
      ratingBonus: { s: 600, a: 300, b: 120 },
    },
    musicTrack: 'wax-poetic',
    modifiers: ['final-stand'],
    unlockRequirement: {
      type: 'mission',
      missionId: 'ch5-m2',
      description: 'Complete "The Ultimate Trick Gauntlet".',
    },
    secret: {
      id: 'secret-ch5-m3',
      label: 'Pen That Signed the No-Fun Act',
      position: p(17, 10),
      radius: 2.6,
    },
  },
];

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export const MISSION_BY_ID: Record<string, MissionDefinition> = Object.fromEntries(
  MISSIONS.map((mission) => [mission.id, mission]),
);

export const CHAPTER_BY_ID: Record<string, ChapterDefinition> = Object.fromEntries(
  CHAPTERS.map((chapter) => [chapter.id, chapter]),
);

export const MISSIONS_BY_CHAPTER: Record<string, MissionDefinition[]> = Object.fromEntries(
  CHAPTERS.map((chapter) => [
    chapter.id,
    chapter.missionIds
      .map((id) => MISSION_BY_ID[id])
      .filter((mission): mission is MissionDefinition => Boolean(mission)),
  ]),
);

export function getMission(id: string): MissionDefinition | null {
  return MISSION_BY_ID[id] ?? null;
}

export function getChapter(id: string): ChapterDefinition | null {
  return CHAPTER_BY_ID[id] ?? null;
}

export function missionsForChapter(chapterId: string): MissionDefinition[] {
  return [...(MISSIONS_BY_CHAPTER[chapterId] ?? [])];
}

/** Every distinct radio speaker across the campaign, in first-appearance order. */
export const allRadioSpeakers: string[] = (() => {
  const seen = new Set<string>();
  const speakers: string[] = [];
  for (const mission of MISSIONS) {
    for (const line of mission.radio) {
      if (!seen.has(line.speaker)) {
        seen.add(line.speaker);
        speakers.push(line.speaker);
      }
    }
  }
  return speakers;
})();

// ---------------------------------------------------------------------------
// Arena / rating helpers
// ---------------------------------------------------------------------------

/** Convert an arena-local offset into world space: `center + local`. */
export function toArenaWorld(arena: ArenaDefinition, local: Vec3): Vec3 {
  return {
    x: arena.center.x + local.x,
    y: arena.floorY + local.y,
    z: arena.center.z + local.z,
  };
}

function isFiniteVec(v: Vec3 | null | undefined): v is Vec3 {
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function distance3(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Total enemy count in a wave. */
export function waveEnemyCount(wave: WaveDef): number {
  let total = 0;
  for (const e of wave.entries) {
    if (Number.isFinite(e.count) && e.count > 0) total += Math.floor(e.count);
  }
  return total;
}

/** Total enemy count across every wave of a mission. */
export function missionEnemyCount(mission: MissionDefinition): number {
  let total = 0;
  for (const w of mission.waves) total += waveEnemyCount(w);
  return total;
}

/** Highest required `score` objective target (0 when none). */
export function requiredScoreTarget(mission: MissionDefinition): number {
  let best = 0;
  for (const o of mission.objectives) {
    if (o.type === 'score' && Number.isFinite(o.target)) best = Math.max(best, o.target);
  }
  return best;
}

/** Score par used by the rating heuristic. */
export function parScoreFor(mission: MissionDefinition): number {
  return Math.max(requiredScoreTarget(mission), 500 + missionEnemyCount(mission) * 100);
}

/** Time par (seconds) used by the rating heuristic. */
export function parTimeFor(mission: MissionDefinition): number {
  return 50 + missionEnemyCount(mission) * 4 + Math.round(requiredScoreTarget(mission) / 100);
}

/** Currency bonus granted for a rating (C grants nothing). */
export function ratingCurrencyBonus(rewards: MissionRewards, rating: MissionResult['rating']): number {
  const bonus = rewards.ratingBonus;
  if (!bonus) return 0;
  const raw = rating === 'S' ? bonus.s : rating === 'A' ? bonus.a : rating === 'B' ? bonus.b : 0;
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

/** Extract a spin size in degrees from text such as `spin-540` or `Backside 360`. */
export function parseSpinDegrees(text: string | undefined | null): number | null {
  if (!text) return null;
  const match = /\d{3,4}/.exec(text);
  if (!match) return null;
  const value = Number(match[0]);
  if (!Number.isFinite(value) || value < 180) return null;
  return Math.round(value / 180) * 180;
}

/**
 * Interpret a `trick:landed.rotation` value. The physics layer uses radians,
 * but small degree values are tolerated: anything above 16.5 is treated as
 * degrees (540 degrees = 9.42 rad, so 16.5 is a safe separator).
 */
export function spinDegreesFromRotation(rotation: number): number | null {
  if (!Number.isFinite(rotation)) return null;
  const abs = Math.abs(rotation);
  if (abs <= 0.001) return null;
  const degrees = abs > 16.5 ? abs : (abs * 180) / Math.PI;
  const snapped = Math.round(degrees / 180) * 180;
  return snapped >= 180 ? snapped : null;
}

/**
 * Deterministic S/A/B/C rating from health, optional objectives, time and score.
 * Total is 0..8 points: health (0-2) + optional (0-2) + time (0-2) + score (0-2).
 * S >= 7, A >= 5, B >= 3, otherwise C.
 */
export function computeMissionRating(
  mission: MissionDefinition,
  runtime: Pick<CampaignRuntime, 'elapsed' | 'score' | 'optionalCompleted' | 'optionalTotal'>,
  healthFactor = 1,
): MissionResult['rating'] {
  const health = Number.isFinite(healthFactor) ? Math.min(1, Math.max(0, healthFactor)) : 1;
  const healthPts = health >= 0.75 ? 2 : health >= 0.4 ? 1 : 0;
  const optTotal = Math.max(0, runtime.optionalTotal);
  const optDone = Math.max(0, runtime.optionalCompleted);
  const optPts = optTotal === 0 ? 1 : optDone >= optTotal ? 2 : optDone > 0 ? 1 : 0;
  const parTime = parTimeFor(mission);
  const elapsed = Number.isFinite(runtime.elapsed) && runtime.elapsed >= 0 ? runtime.elapsed : Number.POSITIVE_INFINITY;
  const timePts = elapsed <= parTime * 0.75 ? 2 : elapsed <= parTime ? 1 : 0;
  const parScore = parScoreFor(mission);
  const score = Number.isFinite(runtime.score) && runtime.score > 0 ? runtime.score : 0;
  const scorePts = score >= parScore * 1.25 ? 2 : score >= parScore * 0.8 ? 1 : 0;
  const total = healthPts + optPts + timePts + scorePts;
  if (total >= 7) return 'S';
  if (total >= 5) return 'A';
  if (total >= 3) return 'B';
  return 'C';
}

function cloneRewards(rewards: MissionRewards): MissionRewards {
  return {
    xp: rewards.xp,
    currency: rewards.currency,
    unlocks: [...rewards.unlocks],
    ...(rewards.ratingBonus ? { ratingBonus: { ...rewards.ratingBonus } } : {}),
  };
}

function cloneResult(result: MissionResult): MissionResult {
  return {
    ...result,
    rewards: cloneRewards(result.rewards),
    newUnlocks: [...result.newUnlocks],
  };
}

// ---------------------------------------------------------------------------
// CampaignSystem types
// ---------------------------------------------------------------------------

export type CampaignStatus = 'active' | 'ready' | 'completed' | 'failed' | 'aborted';

export interface CampaignObjectiveState {
  id: string;
  type: MissionObjectiveType;
  label: string;
  description?: string;
  progress: number;
  target: number;
  completed: boolean;
  optional: boolean;
  /** Spin objectives carry the degree threshold in `trickId` (e.g. `spin-360`). */
  trickId?: string;
}

/** Mutable snapshot of the active mission run, returned by `startMission`/`getActive`. */
export interface CampaignRuntime {
  missionId: string;
  chapterId: string;
  status: CampaignStatus;
  elapsed: number;
  objectives: CampaignObjectiveState[];
  optionalObjectives: CampaignObjectiveState[];
  /** Index of the current (or most recently cleared) wave, 0-based. */
  waveIndex: number;
  wavesCleared: number;
  requiredWaves: number;
  /** True once `advanceWave()` handed the current wave to the Game. */
  waveSpawned: boolean;
  enemiesAlive: number;
  enemiesDefeated: number;
  bossId: string | null;
  bossDefeated: boolean;
  tricksLanded: number;
  score: number;
  optionalCompleted: number;
  optionalTotal: number;
  secretFound: boolean;
  secretId: string | null;
  /** Number of timed (`at`) radio lines already queued. */
  radioCursor: number;
}

export interface EnemyDefeatInfo {
  archetypeId: EnemyArchetypeId;
  bossId?: string;
  score: number;
  position?: Vec3;
}

export interface MissionCompletionOptions {
  /** Player health remaining as a 0..1 factor (defaults to 1). */
  healthFactor?: number;
}

export interface CampaignRadioState {
  speaker: string;
  text: string;
  remaining: number;
}

export interface CampaignSystemOptions {
  onRadio?: (line: RadioLine | null) => void;
  onEvent?: (event: CampaignEvent) => void;
  onToast?: (text: string, tone: 'info' | 'success' | 'warning', duration: number) => void;
}

export type CampaignEvent =
  | { type: 'mission:started'; missionId: string }
  | { type: 'mission:restarted'; missionId: string }
  | {
      type: 'mission:objective-completed';
      missionId: string;
      objectiveId: string;
      label: string;
      optional: boolean;
    }
  | {
      type: 'mission:wave-started';
      missionId: string;
      waveIndex: number;
      waveId: string;
      waveLabel: string;
    }
  | {
      type: 'mission:wave-cleared';
      missionId: string;
      waveIndex: number;
      wavesCleared: number;
      waveCount: number;
    }
  | {
      type: 'mission:enemy-defeated';
      missionId: string;
      archetypeId: EnemyArchetypeId;
      bossId?: string;
      score: number;
      enemiesDefeated: number;
    }
  | { type: 'mission:boss-defeated'; missionId: string; bossId: string }
  | { type: 'mission:secret-found'; missionId: string; secretId: string; label: string }
  | { type: 'mission:ready'; missionId: string }
  | { type: 'mission:completed'; missionId: string; result: MissionResult }
  | { type: 'mission:failed'; missionId: string; result: MissionResult }
  | { type: 'mission:aborted'; missionId: string }
  | { type: 'radio'; line: RadioLine | null }
  | { type: 'toast'; text: string; tone: 'info' | 'success' | 'warning'; duration: number };

// ---------------------------------------------------------------------------
// CampaignSystem
// ---------------------------------------------------------------------------

/**
 * Mission runtime: objectives, waves, radio queue, secrets, boss tracking and
 * result/rating computation.
 *
 * Typical Game loop:
 *   const run = campaign.startMission('ch1-m1', { playerPosition });
 *   const wave = campaign.advanceWave();          // spawn wave.entries
 *   // each frame:
 *   campaign.update(dt);
 *   campaign.handleGameEvent(event);              // forward GameEvents
 *   campaign.updatePlayerPosition(playerPos);     // reach/collect/secret checks
 *   // on enemy death:
 *   campaign.onEnemyDefeated({ archetypeId, bossId, score });
 *   // when every spawned enemy of the wave is dead:
 *   campaign.onWaveCleared();                     // then advanceWave() for the next wave
 *   // when isReadyToComplete() is true:
 *   const result = campaign.complete({ healthFactor });
 *
 * `getCurrentWave()` never mutates state; `advanceWave()` additionally marks
 * the wave as spawned and returns null until that wave is cleared, so calling
 * it twice cannot double-spawn. Wave radio/boss lines are announced when a
 * wave becomes current, so either API keeps the radio timeline coherent.
 */
export class CampaignSystem {
  private readonly onRadio?: (line: RadioLine | null) => void;
  private readonly onEvent?: (event: CampaignEvent) => void;
  private readonly onToast?: (text: string, tone: 'info' | 'success' | 'warning', duration: number) => void;

  private mission: MissionDefinition | null = null;
  private runtime: CampaignRuntime | null = null;
  private lastResult: MissionResult | null = null;
  private currentMissionId: string | null = null;

  private radioQueue: Array<{ line: RadioLine; duration: number }> = [];
  private activeRadio: { line: RadioLine; startedAt: number; endsAt: number } | null = null;
  private emittedRadio: RadioLine | null = null;
  private timedLines: Array<{ index: number; at: number }> = [];
  private firedRadioLines = new Set<number>();
  private announcedWaveIndex = -1;
  /** True once the current wave had a spawn hand-off, live enemies or a defeat. */
  private waveEngaged = false;

  constructor(options: CampaignSystemOptions = {}) {
    this.onRadio = options.onRadio;
    this.onEvent = options.onEvent;
    this.onToast = options.onToast;
  }

  // --- lifecycle -----------------------------------------------------------

  /**
   * Start a mission (replacing any active run). Returns the mutable runtime
   * snapshot, or null for an unknown mission id.
   */
  startMission(missionId: string, ctx: { playerPosition?: Vec3 } = {}): CampaignRuntime | null {
    const mission = getMission(missionId);
    if (!mission) return null;

    this.clearRadio();
    this.mission = mission;
    this.currentMissionId = mission.id;
    this.radioQueue = [];
    this.firedRadioLines = new Set<number>();
    this.announcedWaveIndex = -1;
    this.waveEngaged = false;

    const timed: Array<{ index: number; at: number }> = [];
    mission.radio.forEach((line, index) => {
      if (
        line.trigger === undefined
        && typeof line.at === 'number'
        && Number.isFinite(line.at)
        && line.at >= 0
      ) {
        timed.push({ index, at: line.at });
      }
    });
    timed.sort((a, b) => a.at - b.at || a.index - b.index);
    this.timedLines = timed;

    const runtime: CampaignRuntime = {
      missionId: mission.id,
      chapterId: mission.chapterId,
      status: 'active',
      elapsed: 0,
      objectives: mission.objectives.map((def) => this.createObjectiveState(def, false)),
      optionalObjectives: mission.optionalObjectives.map((def) => this.createObjectiveState(def, true)),
      waveIndex: 0,
      wavesCleared: 0,
      requiredWaves: mission.waves.length,
      waveSpawned: false,
      enemiesAlive: 0,
      enemiesDefeated: 0,
      bossId: mission.bossId ?? null,
      bossDefeated: false,
      tricksLanded: 0,
      score: 0,
      optionalCompleted: 0,
      optionalTotal: mission.optionalObjectives.length,
      secretFound: false,
      secretId: mission.secret?.id ?? null,
      radioCursor: 0,
    };
    this.runtime = runtime;

    this.emit({ type: 'mission:started', missionId: mission.id });
    this.enqueueTriggerLines('start', true);
    this.announceCurrentWave();
    this.pumpRadio();
    if (ctx.playerPosition) this.updatePlayerPosition(ctx.playerPosition);
    this.refreshStatus();
    return runtime;
  }

  /** Clear the active run and the last result. */
  reset(): void {
    this.clearRadio();
    this.mission = null;
    this.runtime = null;
    this.lastResult = null;
    this.currentMissionId = null;
    this.radioQueue = [];
    this.timedLines = [];
    this.firedRadioLines = new Set<number>();
    this.announcedWaveIndex = -1;
    this.waveEngaged = false;
  }

  /** Abort an active/ready run. Returns true when a run was aborted. */
  abort(): boolean {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return false;
    if (runtime.status !== 'active' && runtime.status !== 'ready') return false;
    runtime.status = 'aborted';
    this.clearRadio();
    this.emit({ type: 'mission:aborted', missionId: mission.id });
    this.runtime = null;
    this.mission = null;
    this.radioQueue = [];
    this.announcedWaveIndex = -1;
    this.waveEngaged = false;
    return true;
  }

  /** Restart the current (or most recently started) mission from scratch. */
  restart(ctx: { playerPosition?: Vec3 } = {}): CampaignRuntime | null {
    const missionId = this.currentMissionId ?? this.runtime?.missionId ?? null;
    if (!missionId) return null;
    const runtime = this.startMission(missionId, ctx);
    if (runtime) this.emit({ type: 'mission:restarted', missionId });
    return runtime;
  }

  getActive(): CampaignRuntime | null {
    return this.runtime;
  }

  getActiveMission(): MissionDefinition | null {
    return this.mission;
  }

  getLastResult(): MissionResult | null {
    return this.lastResult ? cloneResult(this.lastResult) : null;
  }

  // --- time & radio --------------------------------------------------------

  /** Advance the mission clock, survive objectives, timed radio and radio queue. */
  update(dt: number): void {
    const runtime = this.runtime;
    if (!runtime) return;
    if (runtime.status !== 'active' && runtime.status !== 'ready') return;
    if (!Number.isFinite(dt) || dt <= 0) return;

    runtime.elapsed += dt;

    while (
      runtime.radioCursor < this.timedLines.length
      && runtime.elapsed >= this.timedLines[runtime.radioCursor].at - 1e-9
    ) {
      const cursor = runtime.radioCursor;
      runtime.radioCursor = cursor + 1;
      this.enqueueRadioIndex(this.timedLines[cursor].index);
    }
    this.pumpRadio();

    if (runtime.status === 'active') {
      for (const state of runtime.objectives) {
        if (state.type === 'survive') this.advanceObjective(state, dt);
      }
      for (const state of runtime.optionalObjectives) {
        if (state.type === 'survive') this.advanceObjective(state, dt);
      }
      this.refreshStatus();
    }
  }

  /** Currently playing radio line (optionally evaluated at mission-clock `now`). */
  getRadio(now?: number): CampaignRadioState | null {
    const runtime = this.runtime;
    const active = this.activeRadio;
    if (!runtime || !active) return null;
    const clock = typeof now === 'number' && Number.isFinite(now) ? now : runtime.elapsed;
    const remaining = active.endsAt - clock;
    if (remaining <= 1e-9) return null;
    return { speaker: active.line.speaker, text: active.line.text, remaining };
  }

  /** Manually fire a trigger-based radio line (e.g. `low-health` from the Game). */
  triggerRadio(trigger: NonNullable<RadioLine['trigger']>): void {
    const runtime = this.runtime;
    if (!runtime) return;
    if (runtime.status === 'completed' || runtime.status === 'failed' || runtime.status === 'aborted') return;
    if (trigger === 'wave' || trigger === 'objective' || trigger === 'combo' || trigger === 'low-health') {
      this.enqueueTriggerLines(trigger, false);
    } else {
      this.enqueueTriggerLines(trigger, true);
    }
    this.pumpRadio();
  }

  // --- waves ---------------------------------------------------------------

  /** The wave that is currently live (uncleared), or null. Does not mutate state. */
  getCurrentWave(): WaveDef | null {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return null;
    if (runtime.status === 'completed' || runtime.status === 'failed' || runtime.status === 'aborted') return null;
    if (runtime.wavesCleared !== runtime.waveIndex) return null;
    if (runtime.waveIndex < 0 || runtime.waveIndex >= mission.waves.length) return null;
    return mission.waves[runtime.waveIndex] ?? null;
  }

  /** Alias of `getCurrentWave()` for Game loops that ask for the next wave. */
  getNextWave(): WaveDef | null {
    return this.getCurrentWave();
  }

  /** Alias of `getCurrentWave()` (spawn-order style API). */
  getWaveToSpawn(): WaveDef | null {
    return this.getCurrentWave();
  }

  /**
   * Hand the current wave to the Game for spawning. Returns null when the
   * current wave is already spawned, all waves are cleared, or no mission is
   * active. Call `onWaveCleared()` (or `syncWaves(0, true)`) when it is dead.
   */
  advanceWave(): WaveDef | null {
    const runtime = this.runtime;
    const wave = this.getCurrentWave();
    if (!runtime || !wave) return null;
    if (runtime.waveSpawned) return null;
    if (this.waveEngaged) return null;
    runtime.waveSpawned = true;
    this.waveEngaged = true;
    this.announceCurrentWave();
    if (runtime.enemiesAlive <= 0) runtime.enemiesAlive = waveEnemyCount(wave);
    return wave;
  }

  /** Call when every enemy of the current wave is dead. */
  onWaveCleared(): boolean {
    return this.clearCurrentWave(false);
  }

  private clearCurrentWave(force: boolean): boolean {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return false;
    if (runtime.status !== 'active' && runtime.status !== 'ready') return false;
    if (runtime.wavesCleared !== runtime.waveIndex) return false;
    if (runtime.wavesCleared >= runtime.requiredWaves) return false;
    // Guard against clearing a wave twice (or clearing the next wave before it
    // was spawned/touched) unless the caller explicitly forces the clear.
    if (!force && !runtime.waveSpawned && !this.waveEngaged) return false;

    const clearedIndex = runtime.waveIndex;
    runtime.wavesCleared += 1;
    runtime.waveSpawned = false;
    this.waveEngaged = false;
    runtime.enemiesAlive = 0;
    if (runtime.wavesCleared >= runtime.requiredWaves) {
      runtime.waveIndex = Math.max(0, runtime.requiredWaves - 1);
    } else {
      runtime.waveIndex = runtime.wavesCleared;
    }

    this.emit({
      type: 'mission:wave-cleared',
      missionId: mission.id,
      waveIndex: clearedIndex,
      wavesCleared: runtime.wavesCleared,
      waveCount: runtime.requiredWaves,
    });

    if (runtime.wavesCleared < runtime.requiredWaves) {
      this.toast(`Wave cleared (${runtime.wavesCleared}/${runtime.requiredWaves})`, 'info', 2.2);
      this.announceCurrentWave();
    } else {
      this.toast('All waves cleared', 'info', 2.2);
    }

    this.refreshStatus();
    return true;
  }

  /**
   * Synchronise the live-enemy count from the Game. When `waveCleared` is true
   * (or the current wave was spawned via `advanceWave()` and alive hits zero)
   * the current wave is marked cleared.
   */
  syncWaves(enemiesAlive: number, waveCleared = false): void {
    const runtime = this.runtime;
    if (!runtime) return;
    if (Number.isFinite(enemiesAlive)) {
      runtime.enemiesAlive = Math.max(0, Math.floor(enemiesAlive));
      if (runtime.enemiesAlive > 0) this.waveEngaged = true;
    }
    if (waveCleared) {
      this.clearCurrentWave(true);
    } else if (runtime.waveSpawned && runtime.enemiesAlive === 0) {
      this.clearCurrentWave(false);
    }
  }

  // --- enemy / boss / trick handling ---------------------------------------

  /** Register a defeated enemy: score, eliminate objectives, wave census, boss hook. */
  onEnemyDefeated(info: EnemyDefeatInfo): void {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return;
    if (runtime.status !== 'active' && runtime.status !== 'ready') return;
    if (!info) return;

    this.waveEngaged = true;
    const score = Number.isFinite(info.score) && info.score > 0 ? info.score : 0;
    runtime.enemiesDefeated += 1;
    runtime.enemiesAlive = Math.max(0, runtime.enemiesAlive - 1);
    this.emit({
      type: 'mission:enemy-defeated',
      missionId: mission.id,
      archetypeId: info.archetypeId,
      ...(info.bossId ? { bossId: info.bossId } : {}),
      score,
      enemiesDefeated: runtime.enemiesDefeated,
    });

    if (score > 0) this.addScore(score);
    for (const state of [...runtime.objectives, ...runtime.optionalObjectives]) {
      if (state.type === 'eliminate' && !state.completed) this.advanceObjective(state, 1);
    }

    const bossId = info.bossId ?? (info.archetypeId === 'boss' ? runtime.bossId ?? undefined : undefined);
    if (bossId) this.onBossDefeated(bossId);
    this.refreshStatus();
  }

  /** Alias of `onEnemyDefeated` (spawn-system naming). */
  requestEnemyDefeat(info: EnemyDefeatInfo): void {
    this.onEnemyDefeated(info);
  }

  /** Register the mission boss's defeat. Idempotent; only the mission's boss counts. */
  onBossDefeated(bossId: string): boolean {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission || runtime.status !== 'active') return false;
    if (!bossId || runtime.bossId !== bossId || runtime.bossDefeated) return false;

    runtime.bossDefeated = true;
    for (const state of [...runtime.objectives, ...runtime.optionalObjectives]) {
      if (state.type === 'boss' && !state.completed) {
        this.advanceObjective(state, state.target, 'max');
      }
    }
    this.emit({ type: 'mission:boss-defeated', missionId: mission.id, bossId });
    this.toast('Boss defeated!', 'success', 3);
    this.enqueueTriggerLines('boss', true);
    this.pumpRadio();
    this.refreshStatus();
    return true;
  }

  /** Add score from any source (enemy, combo, trick). Syncs score objectives. */
  addScore(points: number): void {
    const runtime = this.runtime;
    if (!runtime) return;
    if (!Number.isFinite(points) || points <= 0) return;
    runtime.score += points;
    for (const state of [...runtime.objectives, ...runtime.optionalObjectives]) {
      if (state.type === 'score' && !state.completed) {
        this.advanceObjective(state, runtime.score, 'max');
      }
    }
  }

  /** Direct trick registration for callers that do not replay a full GameEvent. */
  recordTrick(points = 0): void {
    const runtime = this.runtime;
    if (!runtime || (runtime.status !== 'active' && runtime.status !== 'ready')) return;
    runtime.tricksLanded += 1;
    if (Number.isFinite(points) && points > 0) this.addScore(points);
    this.refreshStatus();
  }

  /**
   * Translate standard GameEvents into objective progress:
   * - `trick:completed`  → trick objectives (by trickId / definitionId / name, or any) + tricksLanded;
   *                        rotation tricks feed spin objectives; gap tricks feed gap objectives.
   * - `trick:landed`     → clean rotation spins (radians or degrees) feed spin objectives.
   * - `player:land`      → clean landing with airTime >= 0.35s feeds gap objectives.
   * - `combo:banked`     → score (comboScore, else points × multiplier) feeds score objectives.
   * - `grind:end` / `manual:end` → successful durations accumulate into grind/manual objectives.
   * - `collectible:collected` → the mission secret when its id matches.
   */
  handleGameEvent(event: GameEvent): void {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return;
    if (runtime.status !== 'active' && runtime.status !== 'ready') return;
    if (!event || typeof event.type !== 'string') return;

    switch (event.type) {
      case 'trick:completed': {
        runtime.tricksLanded += 1;
        // Only true rotation tricks feed spin objectives: a "360 flip" is a
        // flip trick, not a 360 spin.
        const rotationDegrees = event.category === 'rotation'
          ? parseSpinDegrees(`${event.definitionId ?? ''} ${event.trickId ?? ''} ${event.name ?? ''}`) ?? 360
          : null;
        this.progressTrickObjectives(event.trickId, event.definitionId, event.name, rotationDegrees);
        if (event.category === 'gap') this.progressGapObjectives(1);
        break;
      }
      case 'trick:landed': {
        if (event.clean) {
          const degrees = spinDegreesFromRotation(event.rotation);
          if (degrees !== null) this.progressSpinObjectives(degrees);
        }
        break;
      }
      case 'player:land': {
        if (
          event.clean
          && Number.isFinite(event.airTime)
          && event.airTime >= 0.35
        ) {
          this.progressGapObjectives(1);
        }
        break;
      }
      case 'combo:banked': {
        const gain = comboGain(event);
        if (gain > 0) this.addScore(gain);
        if (gain >= 1000) {
          this.enqueueTriggerLines('combo', false);
          this.pumpRadio();
        }
        break;
      }
      case 'grind:end': {
        if (event.success && Number.isFinite(event.duration) && event.duration > 0) {
          this.progressTimedObjectives('grind', event.duration);
        }
        break;
      }
      case 'manual:end': {
        if (event.success && Number.isFinite(event.duration) && event.duration > 0) {
          this.progressTimedObjectives('manual', event.duration);
        }
        break;
      }
      case 'collectible:collected': {
        if (mission.secret && event.id === mission.secret.id) {
          this.recordSecret(mission.secret.id);
        }
        break;
      }
      default:
        break;
    }
    this.refreshStatus();
  }

  // --- space (reach / collect / secret) ------------------------------------

  /** Check reach/collect objectives and the hidden secret against a world-space player position. */
  updatePlayerPosition(position: Vec3): void {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return;
    if (runtime.status !== 'active' && runtime.status !== 'ready') return;
    if (!isFiniteVec(position)) return;

    for (const state of [...runtime.objectives, ...runtime.optionalObjectives]) {
      if (state.completed) continue;
      if (state.type !== 'collect' && state.type !== 'reach') continue;
      const def = this.findObjectiveDef(state.id);
      if (!def || !def.position || !isFiniteVec(def.position)) continue;
      const radius = Number.isFinite(def.radius) && (def.radius as number) > 0 ? (def.radius as number) : 3;
      const target = toArenaWorld(mission.arena, def.position);
      if (distance3(position, target) <= radius) {
        this.advanceObjective(state, state.target, 'max');
      }
    }

    const secret = mission.secret;
    if (secret && !runtime.secretFound) {
      const target = toArenaWorld(mission.arena, secret.position);
      if (distance3(position, target) <= secret.radius) {
        this.recordSecret(secret.id);
      }
    }
    this.refreshStatus();
  }

  /** Record the mission's hidden secret. Returns true if newly found. */
  recordSecret(id: string): boolean {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission || !mission.secret || runtime.secretFound) return false;
    if (id !== mission.secret.id) return false;
    if (runtime.status === 'failed' || runtime.status === 'aborted') return false;
    runtime.secretFound = true;
    this.emit({
      type: 'mission:secret-found',
      missionId: mission.id,
      secretId: mission.secret.id,
      label: mission.secret.label,
    });
    this.toast(`Secret found: ${mission.secret.label}`, 'success', 3);
    return true;
  }

  // --- completion ----------------------------------------------------------

  /** True when all required objectives, waves and (if present) the boss are done. */
  isReadyToComplete(): boolean {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return false;
    if (runtime.status === 'completed') return true;
    if (runtime.status === 'failed' || runtime.status === 'aborted') return false;
    if (runtime.wavesCleared < runtime.requiredWaves) return false;
    if (runtime.bossId !== null && !runtime.bossDefeated) return false;
    return runtime.objectives.every((o) => o.completed);
  }

  canComplete(): boolean {
    return this.isReadyToComplete();
  }

  /**
   * Finish the active mission. Succeeds only when `isReadyToComplete()` holds
   * and `success` is not false; otherwise produces a failed result with zero
   * rewards and status `failed`. Rating rewards (base currency + S/A/B bonus)
   * are already included in `result.rewards.currency`.
   */
  complete(
    successOrOptions: boolean | MissionCompletionOptions = true,
    maybeOptions: MissionCompletionOptions = {},
  ): MissionResult {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) {
      throw new Error('CampaignSystem.complete() called with no active mission');
    }
    if (runtime.status === 'completed' && this.lastResult) {
      return cloneResult(this.lastResult);
    }

    const requestedSuccess = typeof successOrOptions === 'boolean' ? successOrOptions : true;
    const options = typeof successOrOptions === 'boolean' ? maybeOptions : successOrOptions;
    this.refreshStatus();

    const optionalCompleted = runtime.optionalObjectives.filter((o) => o.completed).length;
    const optionalTotal = runtime.optionalTotal;
    const ready = this.isReadyToComplete() && (runtime.status === 'ready' || runtime.status === 'active');
    const success = requestedSuccess && ready;

    if (!success) {
      const result: MissionResult = {
        missionId: mission.id,
        success: false,
        rating: 'C',
        score: Math.round(runtime.score),
        timeSeconds: round2(runtime.elapsed),
        enemiesDefeated: runtime.enemiesDefeated,
        tricksLanded: runtime.tricksLanded,
        optionalCompleted,
        optionalTotal,
        rewards: { xp: 0, currency: 0, unlocks: [] },
        newUnlocks: [],
        secretFound: runtime.secretFound,
      };
      runtime.status = 'failed';
      this.lastResult = result;
      this.emit({ type: 'mission:failed', missionId: mission.id, result });
      this.toast('Mission failed', 'warning', 3);
      return cloneResult(result);
    }

    const rating = computeMissionRating(mission, runtime, options?.healthFactor ?? 1);
    const bonus = ratingCurrencyBonus(mission.rewards, rating);
    const rewards: MissionRewards = {
      xp: Math.max(0, Math.floor(mission.rewards.xp)),
      currency: Math.max(0, Math.floor(mission.rewards.currency)) + bonus,
      unlocks: [...mission.rewards.unlocks],
      ...(mission.rewards.ratingBonus ? { ratingBonus: { ...mission.rewards.ratingBonus } } : {}),
    };
    const result: MissionResult = {
      missionId: mission.id,
      success: true,
      rating,
      score: Math.round(runtime.score),
      timeSeconds: round2(runtime.elapsed),
      enemiesDefeated: runtime.enemiesDefeated,
      tricksLanded: runtime.tricksLanded,
      optionalCompleted,
      optionalTotal,
      rewards,
      newUnlocks: [...rewards.unlocks],
      secretFound: runtime.secretFound,
    };
    runtime.status = 'completed';
    this.lastResult = result;
    this.emit({ type: 'mission:completed', missionId: mission.id, result });
    this.toast(`Mission complete — Rating ${rating}`, 'success', 3.2);
    return cloneResult(result);
  }

  // --- HUD -----------------------------------------------------------------

  /**
   * Render-ready HUD snapshot for the active mission, or null when idle.
   * `boss` and `comboAnnouncement` are intentionally null placeholders — the
   * Game/EnemySystem owns live boss health and combo announcements.
   */
  getHudState(mode: OperationModeId = 'campaign'): MissionHudState | null {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return null;
    const chapter = getChapter(mission.chapterId);
    const wave = this.getCurrentWave();
    const objectives: MissionHudState['objectives'] = [];
    for (const state of runtime.objectives) {
      objectives.push({
        id: state.id,
        label: state.label,
        progress: state.progress,
        target: state.target,
        completed: state.completed,
        optional: false,
      });
    }
    for (const state of runtime.optionalObjectives) {
      objectives.push({
        id: state.id,
        label: state.label,
        progress: state.progress,
        target: state.target,
        completed: state.completed,
        optional: true,
      });
    }
    return {
      mode,
      missionId: mission.id,
      missionTitle: mission.title,
      chapterTitle: chapter?.title ?? '',
      stamp: mission.stamp,
      timeSeconds: round2(runtime.elapsed),
      objectives,
      waveLabel: wave ? wave.label : null,
      waveIndex: runtime.waveIndex,
      waveCount: runtime.requiredWaves,
      enemiesRemaining: runtime.enemiesAlive,
      boss: null,
      radio: this.getRadio(),
      comboAnnouncement: null,
      score: Math.round(runtime.score),
      pendingUpgradeChoices: null,
    };
  }

  // --- internals -----------------------------------------------------------

  private createObjectiveState(def: MissionObjectiveDef, optional: boolean): CampaignObjectiveState {
    const target = Number.isFinite(def.target) && def.target > 0 ? def.target : 1;
    return {
      id: def.id,
      type: def.type,
      label: def.label,
      ...(def.description !== undefined ? { description: def.description } : {}),
      progress: 0,
      target,
      completed: false,
      optional,
      ...(def.trickId !== undefined ? { trickId: def.trickId } : {}),
    };
  }

  private findObjectiveDef(id: string): MissionObjectiveDef | null {
    const mission = this.mission;
    if (!mission) return null;
    return (
      mission.objectives.find((o) => o.id === id)
      ?? mission.optionalObjectives.find((o) => o.id === id)
      ?? null
    );
  }

  private advanceObjective(
    state: CampaignObjectiveState,
    amount: number,
    mode: 'add' | 'max' = 'add',
  ): boolean {
    if (state.completed) return false;
    if (!Number.isFinite(amount)) return false;
    if (mode === 'add' && amount <= 0) return false;
    const next = mode === 'max' ? Math.max(state.progress, amount) : state.progress + amount;
    state.progress = Math.min(state.target, Math.max(0, next));
    if (state.progress >= state.target - 1e-9) {
      state.progress = state.target;
      state.completed = true;
      this.onObjectiveCompleted(state);
      return true;
    }
    return false;
  }

  private onObjectiveCompleted(state: CampaignObjectiveState): void {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return;
    if (state.optional) {
      runtime.optionalCompleted = runtime.optionalObjectives.filter((o) => o.completed).length;
      this.emit({
        type: 'mission:objective-completed',
        missionId: mission.id,
        objectiveId: state.id,
        label: state.label,
        optional: true,
      });
      this.toast(`Optional objective complete: ${state.label}`, 'info', 2.4);
    } else {
      this.emit({
        type: 'mission:objective-completed',
        missionId: mission.id,
        objectiveId: state.id,
        label: state.label,
        optional: false,
      });
      this.toast(`Objective complete: ${state.label}`, 'success', 2.6);
    }
    this.enqueueTriggerLines('objective', false);
    this.pumpRadio();
  }

  private normalizeTrick(value: string): string {
    return value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  }

  private progressTrickObjectives(
    trickId: string | undefined,
    definitionId: string | undefined,
    name: string | undefined,
    rotationDegrees: number | null,
  ): void {
    const runtime = this.runtime;
    if (!runtime) return;
    const candidates = [trickId, definitionId, name]
      .filter((v): v is string => typeof v === 'string' && v.length > 0)
      .map((v) => this.normalizeTrick(v));
    for (const state of runtime.objectives) {
      if (state.type !== 'trick' || state.completed) continue;
      if (this.trickMatches(state, candidates)) this.advanceObjective(state, 1);
    }
    for (const state of runtime.optionalObjectives) {
      if (state.type !== 'trick' || state.completed) continue;
      if (this.trickMatches(state, candidates)) this.advanceObjective(state, 1);
    }
    if (rotationDegrees !== null) this.progressSpinObjectives(rotationDegrees);
  }

  private trickMatches(state: CampaignObjectiveState, candidates: string[]): boolean {
    if (!state.trickId) return true;
    const wanted = this.normalizeTrick(state.trickId);
    return candidates.some((candidate) => candidate === wanted);
  }

  private progressSpinObjectives(degrees: number): void {
    const runtime = this.runtime;
    if (!runtime || !Number.isFinite(degrees)) return;
    for (const state of [...runtime.objectives, ...runtime.optionalObjectives]) {
      if (state.type !== 'spin' || state.completed) continue;
      const required = parseSpinDegrees(state.trickId) ?? 180;
      if (degrees + 1 >= required) this.advanceObjective(state, 1);
    }
  }

  private progressGapObjectives(amount: number): void {
    const runtime = this.runtime;
    if (!runtime) return;
    for (const state of [...runtime.objectives, ...runtime.optionalObjectives]) {
      if (state.type === 'gap' && !state.completed) this.advanceObjective(state, amount);
    }
  }

  private progressTimedObjectives(type: 'grind' | 'manual', duration: number): void {
    const runtime = this.runtime;
    if (!runtime) return;
    for (const state of [...runtime.objectives, ...runtime.optionalObjectives]) {
      if (state.type === type && !state.completed) this.advanceObjective(state, duration);
    }
  }

  private refreshStatus(): void {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return;
    if (runtime.status !== 'active') return;
    if (!this.isReadyToComplete()) return;
    runtime.status = 'ready';
    this.emit({ type: 'mission:ready', missionId: mission.id });
    this.toast('All objectives complete — mission ready!', 'success', 2.8);
    this.enqueueTriggerLines('complete', true);
    this.pumpRadio();
  }

  private announceCurrentWave(): void {
    const runtime = this.runtime;
    const mission = this.mission;
    if (!runtime || !mission) return;
    const wave = this.getCurrentWave();
    if (!wave) return;
    if (this.announcedWaveIndex === runtime.waveIndex) return;
    this.announcedWaveIndex = runtime.waveIndex;
    runtime.enemiesAlive = waveEnemyCount(wave);
    this.emit({
      type: 'mission:wave-started',
      missionId: mission.id,
      waveIndex: runtime.waveIndex,
      waveId: wave.id,
      waveLabel: wave.label,
    });
    this.enqueueTriggerLines('wave', false);
    if (wave.entries.some((e) => e.archetypeId === 'boss')) {
      this.enqueueTriggerLines('boss', true);
    }
    this.pumpRadio();
  }

  // --- radio timeline ------------------------------------------------------

  private enqueueRadioIndex(index: number): void {
    const mission = this.mission;
    if (!mission || this.firedRadioLines.has(index)) return;
    const line = mission.radio[index];
    if (!line) return;
    this.firedRadioLines.add(index);
    const duration = Number.isFinite(line.duration) && line.duration > 0 ? line.duration : 3.5;
    this.radioQueue.push({ line, duration });
  }

  /** Queue a trigger's radio lines: `all` queues every unfired one, otherwise just the next. */
  private enqueueTriggerLines(trigger: NonNullable<RadioLine['trigger']>, all: boolean): void {
    const mission = this.mission;
    if (!mission) return;
    for (let i = 0; i < mission.radio.length; i++) {
      const line = mission.radio[i];
      if (line.trigger !== trigger || this.firedRadioLines.has(i)) continue;
      this.enqueueRadioIndex(i);
      if (!all) break;
    }
  }

  private pumpRadio(): void {
    const runtime = this.runtime;
    if (!runtime) return;
    const now = runtime.elapsed;
    if (this.activeRadio && now >= this.activeRadio.endsAt - 1e-9) {
      this.activeRadio = null;
    }
    if (!this.activeRadio) {
      const next = this.radioQueue.shift();
      if (next) {
        this.activeRadio = { line: next.line, startedAt: now, endsAt: now + next.duration };
      }
    }
    const current = this.activeRadio?.line ?? null;
    if (current !== this.emittedRadio) {
      this.emittedRadio = current;
      this.emitRadio(current);
    }
  }

  private clearRadio(): void {
    this.radioQueue = [];
    this.activeRadio = null;
    if (this.emittedRadio !== null) {
      this.emittedRadio = null;
      this.emitRadio(null);
    }
  }

  private emitRadio(line: RadioLine | null): void {
    if (this.onRadio) {
      try {
        this.onRadio(line);
      } catch (error) {
        console.error('[CampaignSystem] onRadio callback failed', error);
      }
    }
    this.emit({ type: 'radio', line });
  }

  private emit(event: CampaignEvent): void {
    if (!this.onEvent) return;
    try {
      this.onEvent(event);
    } catch (error) {
      console.error('[CampaignSystem] onEvent callback failed', error);
    }
  }

  private toast(text: string, tone: 'info' | 'success' | 'warning', duration: number): void {
    if (this.onToast) {
      try {
        this.onToast(text, tone, duration);
      } catch (error) {
        console.error('[CampaignSystem] onToast callback failed', error);
      }
    }
    this.emit({ type: 'toast', text, tone, duration });
  }
}

type ComboBankedEvent = Extract<GameEvent, { type: 'combo:banked' }>;

function comboGain(event: ComboBankedEvent): number {
  const comboScore = Number.isFinite(event.comboScore) && event.comboScore > 0 ? event.comboScore : 0;
  const points = Number.isFinite(event.points) && event.points > 0 ? event.points : 0;
  const multiplier = Number.isFinite(event.multiplier) && event.multiplier > 0 ? event.multiplier : 1;
  const total = Number.isFinite(event.total) && event.total > 0 ? event.total : 0;
  if (comboScore > 0) return comboScore;
  if (points > 0) return points * multiplier;
  return total;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sameVec(a: Vec3, b: Vec3, epsilon = 1e-6): boolean {
  return Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon && Math.abs(a.z - b.z) <= epsilon;
}

function horizontalLength(v: Vec3): number {
  return Math.sqrt(v.x * v.x + v.z * v.z);
}

/**
 * Audit the campaign catalogue. Returns a list of human-readable issues;
 * an empty array means the campaign is internally consistent and every
 * mission/chapter is reachable.
 */
export function validateCampaign(): string[] {
  const issues: string[] = [];
  const issue = (message: string): void => {
    issues.push(message);
  };

  const validDistrictIds = new Set<string>(DISTRICTS.map((d) => d.id));
  const validPresets = new Set(['plaza', 'industrial', 'downtown', 'waterfront', 'fortress', 'garage', 'open']);
  const validArchetypes = new Set<string>(CAMPAIGN_ENEMY_ARCHETYPES);
  const validObjectiveTypes: MissionObjectiveType[] = [
    'eliminate', 'trick', 'score', 'grind', 'manual', 'gap', 'spin', 'collect', 'survive', 'reach', 'boss',
  ];
  const validTriggers = new Set<string>(['start', 'wave', 'boss', 'objective', 'complete', 'low-health', 'combo']);
  const bossIdSet = new Set<string>(BOSS_IDS);

  if (CHAPTERS.length !== 5) issue(`Expected 5 chapters, found ${CHAPTERS.length}.`);
  if (MISSIONS.length !== 15) issue(`Expected 15 missions, found ${MISSIONS.length}.`);

  // --- chapters ---
  const seenChapterIds = new Set<string>();
  const chapterBosses = new Set<string>();
  CHAPTERS.forEach((chapter, index) => {
    const tag = `Chapter ${chapter.id || index}`;
    if (!isNonEmptyString(chapter.id)) issue(`${tag}: missing id.`);
    if (seenChapterIds.has(chapter.id)) issue(`${tag}: duplicate chapter id.`);
    seenChapterIds.add(chapter.id);
    const expectedId = `ch${index + 1}`;
    if (chapter.id !== expectedId) issue(`${tag}: expected id ${expectedId}.`);
    if (chapter.number !== index + 1) issue(`${tag}: expected number ${index + 1}, found ${chapter.number}.`);
    for (const field of ['title', 'subtitle', 'locationName', 'description', 'tagline'] as const) {
      if (!isNonEmptyString(chapter[field])) issue(`${tag}: ${field} is empty.`);
    }
    if (!HEX_COLOR.test(chapter.color ?? '')) issue(`${tag}: invalid color "${chapter.color}".`);
    if (!bossIdSet.has(chapter.bossId)) issue(`${tag}: unknown bossId "${chapter.bossId}".`);
    if (chapterBosses.has(chapter.bossId)) issue(`${tag}: duplicate bossId "${chapter.bossId}".`);
    chapterBosses.add(chapter.bossId);
    if (chapter.districtId !== 'fortress' && !validDistrictIds.has(chapter.districtId)) {
      issue(`${tag}: invalid districtId "${chapter.districtId}".`);
    }
    if (!Array.isArray(chapter.missionIds) || chapter.missionIds.length !== 3) {
      issue(`${tag}: expected 3 missionIds.`);
    }

    const req = chapter.unlockRequirement;
    if (index === 0) {
      if (req && req.type !== 'default') issue(`${tag}: first chapter must use a default unlock requirement.`);
    } else if (!req || req.type !== 'boss') {
      issue(`${tag}: chapter must unlock via a boss requirement.`);
    } else {
      const prevBoss = CHAPTERS[index - 1].bossId;
      if (req.bossId !== prevBoss) {
        issue(`${tag}: boss requirement should reference "${prevBoss}", found "${req.bossId}".`);
      }
      if (!chapterBosses.has(req.bossId ?? '')) issue(`${tag}: boss requirement references unreachable boss "${req.bossId}".`);
    }
  });

  // --- missions ---
  const seenMissionIds = new Set<string>();
  const seenArenaIds = new Set<string>();
  const seenSecrets = new Set<string>();
  const claimedUnlocks = new Map<string, string>();
  let secretCount = 0;

  MISSIONS.forEach((mission, index) => {
    const tag = `Mission ${mission.id || index}`;
    if (!isNonEmptyString(mission.id)) issue(`${tag}: missing id.`);
    if (seenMissionIds.has(mission.id)) issue(`${tag}: duplicate mission id.`);
    seenMissionIds.add(mission.id);

    const chapter = CHAPTER_BY_ID[mission.chapterId];
    if (!chapter) issue(`${tag}: unknown chapterId "${mission.chapterId}".`);
    if (![1, 2, 3].includes(mission.order)) issue(`${tag}: order must be 1..3, found ${mission.order}.`);
    const expectedChapterIndex = chapter ? CHAPTERS.indexOf(chapter) : Math.floor(index / 3);
    if (mission.order !== (index % 3) + 1) issue(`${tag}: missions must be ordered 1,2,3 per chapter in sequence.`);
    if (chapter && chapter.missionIds[mission.order - 1] !== mission.id) {
      issue(`${tag}: chapter ${chapter.id} missionIds slot ${mission.order} does not match.`);
    }
    if (expectedChapterIndex !== Math.floor(index / 3)) {
      issue(`${tag}: chapter ordering inconsistent with chapter list.`);
    }

    for (const field of ['title', 'codename', 'locationName', 'briefing', 'stamp', 'musicTrack'] as const) {
      if (!isNonEmptyString(mission[field])) issue(`${tag}: ${field} is empty.`);
    }
    if (mission.districtId !== 'fortress' && !validDistrictIds.has(mission.districtId)) {
      issue(`${tag}: invalid districtId "${mission.districtId}".`);
    }
    if (chapter && mission.districtId !== chapter.districtId) {
      issue(`${tag}: districtId "${mission.districtId}" does not match chapter district "${chapter.districtId}".`);
    }

    // Sequential unlock chain.
    const req = mission.unlockRequirement;
    if (index === 0) {
      if (req && req.type !== 'default') issue(`${tag}: the first mission must be default-unlocked.`);
    } else {
      const prev = MISSIONS[index - 1];
      if (!req || req.type !== 'mission') {
        issue(`${tag}: must unlock via a mission requirement.`);
      } else if (req.missionId !== prev.id) {
        issue(`${tag}: should require previous mission "${prev.id}", found "${req.missionId}".`);
      }
    }

    // Boss mapping.
    const isFinale = mission.order === 3;
    if (isFinale) {
      if (!mission.bossId || !bossIdSet.has(mission.bossId)) {
        issue(`${tag}: boss mission needs a valid bossId, found "${mission.bossId}".`);
      } else if (chapter && mission.bossId !== chapter.bossId) {
        issue(`${tag}: bossId "${mission.bossId}" does not match chapter boss "${chapter.bossId}".`);
      }
      if (!BOSS_IDS.includes((mission.bossId ?? '') as CampaignBossId)) {
        issue(`${tag}: bossId "${mission.bossId}" is not in BOSS_IDS.`);
      }
    } else if (mission.bossId) {
      issue(`${tag}: bossId is only allowed on chapter finales (order 3).`);
    }

    // Radio.
    validateRadio(mission, tag, validTriggers, issue);

    // Objectives.
    const allObjectives = [...mission.objectives, ...(mission.optionalObjectives ?? [])];
    const objectiveIds = new Set<string>();
    if (!Array.isArray(mission.objectives) || mission.objectives.length === 0) {
      issue(`${tag}: needs at least one required objective.`);
    }
    if (!Array.isArray(mission.optionalObjectives) || mission.optionalObjectives.length === 0) {
      issue(`${tag}: needs at least one optional objective.`);
    }
    for (const def of allObjectives) {
      const otag = `${tag} objective ${def.id}`;
      if (!isNonEmptyString(def.id)) issue(`${otag}: missing id.`);
      if (objectiveIds.has(def.id)) issue(`${otag}: duplicate objective id.`);
      objectiveIds.add(def.id);
      if (!validObjectiveTypes.includes(def.type)) issue(`${otag}: invalid type "${def.type}".`);
      if (!isNonEmptyString(def.label)) issue(`${otag}: empty label.`);
      if (!isFiniteNumber(def.target) || def.target <= 0) issue(`${otag}: target must be > 0.`);
      if (def.type === 'collect' || def.type === 'reach') {
        if (!isFiniteVec(def.position)) issue(`${otag}: ${def.type} needs a finite position.`);
        else if (horizontalLength(def.position) > mission.arena.radius) {
          issue(`${otag}: position is outside the arena radius.`);
        }
        if (!isFiniteNumber(def.radius) || def.radius <= 0) issue(`${otag}: ${def.type} needs a positive radius.`);
      }
      if (def.type === 'spin' && parseSpinDegrees(def.trickId) === null) {
        issue(`${otag}: spin objectives need a degree-encoded trickId such as "spin-360".`);
      }
      if (def.type === 'boss' && !isFinale) issue(`${otag}: boss objective used in a non-boss mission.`);
      if (isFinale && !allObjectives.some((o) => o.type === 'boss')) {
        // Reported once per mission below.
      }
    }
    if (isFinale && mission.bossId && !mission.objectives.some((o) => o.type === 'boss')) {
      issue(`${tag}: boss mission needs a required "boss" objective.`);
    }

    // Arena.
    validateArena(mission, tag, validPresets, validDistrictIds, seenArenaIds, issue);

    // Waves.
    if (!Array.isArray(mission.waves) || mission.waves.length < 2 || mission.waves.length > 3) {
      issue(`${tag}: expected 2-3 waves, found ${mission.waves?.length ?? 0}.`);
    }
    const waveIds = new Set<string>();
    (mission.waves ?? []).forEach((w, wi) => {
      if (!isNonEmptyString(w.id)) issue(`${tag} wave ${wi}: missing id.`);
      if (waveIds.has(w.id)) issue(`${tag} wave ${w.id}: duplicate wave id.`);
      waveIds.add(w.id);
      if (!isNonEmptyString(w.label)) issue(`${tag} wave ${w.id}: empty label.`);
      if (!Array.isArray(w.entries) || w.entries.length === 0) {
        issue(`${tag} wave ${w.id}: needs at least one entry.`);
        return;
      }
      if (w.upgradeChoices && !Array.isArray(w.upgradeChoices)) {
        issue(`${tag} wave ${w.id}: upgradeChoices must be an array.`);
      }
      let bossEntries = 0;
      w.entries.forEach((e, ei) => {
        if (!validArchetypes.has(e.archetypeId)) {
          issue(`${tag} wave ${w.id}: invalid archetypeId "${e.archetypeId}".`);
        }
        if (!Number.isInteger(e.count) || e.count < 1) {
          issue(`${tag} wave ${w.id}: entry ${ei} count must be a positive integer.`);
        }
        if (e.delay !== undefined && (!isFiniteNumber(e.delay) || e.delay < 0)) {
          issue(`${tag} wave ${w.id}: entry ${ei} delay must be >= 0.`);
        }
        if (e.archetypeId === 'boss') bossEntries += 1;
      });
      if (bossEntries > 0) {
        const lastWave = wi === mission.waves.length - 1;
        const bossCount = w.entries.filter((e) => e.archetypeId === 'boss').reduce((s, e) => s + e.count, 0);
        const lastEntry = w.entries[w.entries.length - 1];
        if (!isFinale || !lastWave) issue(`${tag} wave ${w.id}: boss may only appear in the final wave of a boss mission.`);
        else if (bossCount !== 1 || lastEntry?.archetypeId !== 'boss') {
          issue(`${tag} wave ${w.id}: final boss wave must end with exactly one boss entry.`);
        }
      }
    });
    if (isFinale) {
      const lastWave = mission.waves?.[mission.waves.length - 1];
      if (!lastWave || !lastWave.entries.some((e) => e.archetypeId === 'boss')) {
        issue(`${tag}: boss mission final wave must contain the boss.`);
      }
    }

    // Secret.
    if (mission.secret) {
      secretCount += 1;
      const s = mission.secret;
      if (!isNonEmptyString(s.id) || !s.id.startsWith('secret-')) issue(`${tag}: secret id must start with "secret-".`);
      if (seenSecrets.has(s.id)) issue(`${tag}: duplicate secret id "${s.id}".`);
      seenSecrets.add(s.id);
      if (!isNonEmptyString(s.label)) issue(`${tag}: secret label is empty.`);
      if (!isFiniteVec(s.position)) issue(`${tag}: secret position is not finite.`);
      else if (horizontalLength(s.position) > mission.arena.radius) issue(`${tag}: secret is outside the arena radius.`);
      if (!isFiniteNumber(s.radius) || s.radius <= 0) issue(`${tag}: secret radius must be > 0.`);
    }

    // Rewards.
    const rewards = mission.rewards;
    if (!rewards) {
      issue(`${tag}: missing rewards.`);
    } else {
      if (!isFiniteNumber(rewards.xp) || rewards.xp <= 0) issue(`${tag}: rewards.xp must be > 0.`);
      if (!isFiniteNumber(rewards.currency) || rewards.currency < 0) issue(`${tag}: rewards.currency must be >= 0.`);
      if (!Array.isArray(rewards.unlocks)) issue(`${tag}: rewards.unlocks must be an array.`);
      for (const unlockId of rewards.unlocks ?? []) {
        if (!isNonEmptyString(unlockId) || !KEBAB.test(unlockId)) {
          issue(`${tag}: unlock id "${unlockId}" must be kebab-case.`);
          continue;
        }
        const previousOwner = claimedUnlocks.get(unlockId);
        if (previousOwner) issue(`${tag}: unlock "${unlockId}" already awarded by ${previousOwner}.`);
        claimedUnlocks.set(unlockId, mission.id);
      }
      const bonus = rewards.ratingBonus;
      if (!bonus || !isFiniteNumber(bonus.s) || !isFiniteNumber(bonus.a) || !isFiniteNumber(bonus.b)) {
        issue(`${tag}: ratingBonus must define numeric s, a and b values.`);
      } else if (!(bonus.s > bonus.a && bonus.a > bonus.b && bonus.b >= 0)) {
        issue(`${tag}: ratingBonus must satisfy s > a > b >= 0.`);
      }
    }

    if (mission.modifiers !== undefined) {
      if (!Array.isArray(mission.modifiers) || mission.modifiers.some((m) => !isNonEmptyString(m))) {
        issue(`${tag}: modifiers must be non-empty strings.`);
      }
    }
  });

  // Chapter/mission cross references.
  CHAPTERS.forEach((chapter) => {
    const orders = new Set<number>();
    for (const id of chapter.missionIds ?? []) {
      const mission = MISSION_BY_ID[id];
      if (!mission) {
        issue(`Chapter ${chapter.id}: unknown mission id "${id}".`);
        continue;
      }
      if (mission.chapterId !== chapter.id) issue(`Chapter ${chapter.id}: mission ${id} belongs to ${mission.chapterId}.`);
      if (mission.districtId !== chapter.districtId) issue(`Chapter ${chapter.id}: mission ${id} district mismatch.`);
      orders.add(mission.order);
    }
    for (const order of [1, 2, 3]) {
      if (!orders.has(order)) issue(`Chapter ${chapter.id}: missing mission with order ${order}.`);
    }
  });

  // Reachability via unlock requirements (fixed point).
  const reachableMissions = new Set<string>();
  const defeatedBosses = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const mission of MISSIONS) {
      if (reachableMissions.has(mission.id)) continue;
      const req = mission.unlockRequirement;
      let ok = false;
      if (!req || req.type === 'default') ok = true;
      else if (req.type === 'mission') ok = !!req.missionId && reachableMissions.has(req.missionId);
      else if (req.type === 'boss') ok = !!req.bossId && defeatedBosses.has(req.bossId);
      if (ok) {
        reachableMissions.add(mission.id);
        changed = true;
        if (mission.bossId) defeatedBosses.add(mission.bossId);
      }
    }
  }
  for (const mission of MISSIONS) {
    if (!reachableMissions.has(mission.id)) issue(`Mission ${mission.id}: unreachable through unlock requirements.`);
  }
  for (const chapter of CHAPTERS) {
    for (const id of chapter.missionIds ?? []) {
      if (!reachableMissions.has(id)) issue(`Chapter ${chapter.id}: mission ${id} is unreachable.`);
    }
    if (chapter.number > 1 && chapter.unlockRequirement?.type === 'boss') {
      const bossId = chapter.unlockRequirement.bossId ?? '';
      const bossMission = MISSIONS.find((m) => m.bossId === bossId);
      if (!bossMission || !reachableMissions.has(bossMission.id)) {
        issue(`Chapter ${chapter.id}: boss "${bossId}" has no reachable boss mission.`);
      }
    }
  }

  if (secretCount < 3) issue(`Expected secrets in several missions, found ${secretCount}.`);
  if (allRadioSpeakers.length < 4) issue(`Expected at least 4 recurring radio speakers, found ${allRadioSpeakers.length}.`);
  if (MISSION_BY_ID[MISSIONS[0]?.id] !== MISSIONS[0]) {
    issue('MISSION_BY_ID lookup table is out of sync with MISSIONS.');
  }
  if (Object.keys(MISSIONS_BY_CHAPTER).length !== CHAPTERS.length) {
    issue('MISSIONS_BY_CHAPTER lookup table is out of sync with CHAPTERS.');
  }

  return issues;
}

function validateRadio(
  mission: MissionDefinition,
  tag: string,
  validTriggers: Set<string>,
  issue: (message: string) => void,
): void {
  if (!Array.isArray(mission.radio) || mission.radio.length < 3) {
    issue(`${tag}: needs at least 3 radio lines.`);
    return;
  }
  let hasStart = false;
  let hasComplete = false;
  mission.radio.forEach((line, i) => {
    const ltag = `${tag} radio[${i}]`;
    if (!isNonEmptyString(line.speaker)) issue(`${ltag}: empty speaker.`);
    if (!isNonEmptyString(line.text)) issue(`${ltag}: empty text.`);
    if (!isFiniteNumber(line.duration) || line.duration <= 0) issue(`${ltag}: duration must be > 0.`);
    if (line.trigger !== undefined) {
      if (!validTriggers.has(line.trigger)) issue(`${ltag}: invalid trigger "${line.trigger}".`);
      if (line.at !== undefined) issue(`${ltag}: use either trigger or at, not both.`);
    } else if (!isFiniteNumber(line.at) || line.at < 0) {
      issue(`${ltag}: needs a trigger or a non-negative at time.`);
    }
    if (line.trigger === 'start') hasStart = true;
    if (line.trigger === 'complete') hasComplete = true;
  });
  if (!hasStart) issue(`${tag}: needs at least one start-trigger radio line.`);
  if (!hasComplete) issue(`${tag}: needs a complete-trigger radio line.`);
}

function validateArena(
  mission: MissionDefinition,
  tag: string,
  validPresets: Set<string>,
  validDistrictIds: Set<string>,
  seenArenaIds: Set<string>,
  issue: (message: string) => void,
): void {
  const arena = mission.arena;
  if (!arena) {
    issue(`${tag}: missing arena.`);
    return;
  }
  if (!isNonEmptyString(arena.id)) issue(`${tag}: arena id is empty.`);
  if (seenArenaIds.has(arena.id)) issue(`${tag}: duplicate arena id "${arena.id}".`);
  seenArenaIds.add(arena.id);
  if (!isNonEmptyString(arena.name)) issue(`${tag}: arena name is empty.`);
  if (!isFiniteVec(arena.center)) issue(`${tag}: arena center must be finite.`);
  if (!isFiniteNumber(arena.radius) || arena.radius <= 0) issue(`${tag}: arena radius must be > 0.`);
  if (!isFiniteNumber(arena.floorY)) issue(`${tag}: arena floorY must be finite.`);
  if (!validPresets.has(arena.preset)) issue(`${tag}: invalid arena preset "${arena.preset}".`);

  const isFortress = mission.districtId === 'fortress';
  if (isFortress) {
    if (arena.districtId !== undefined) issue(`${tag}: fortress mission arena must omit districtId (not a street district).`);
    if (arena.preset !== 'fortress') issue(`${tag}: fortress mission arena must use preset "fortress".`);
    if (!sameVec(arena.center, FORTRESS_ARENA_CENTER)) issue(`${tag}: fortress arena must use FORTRESS_ARENA_CENTER.`);
    if (arena.floorY !== FORTRESS_FLOOR_Y) issue(`${tag}: fortress arena floorY must equal FORTRESS_FLOOR_Y.`);
    if (arena.radius !== FORTRESS_RADIUS) issue(`${tag}: fortress arena radius must equal FORTRESS_RADIUS.`);
  } else {
    const district = DISTRICTS.find((d) => d.id === mission.districtId);
    if (!district) {
      issue(`${tag}: unknown district "${mission.districtId}".`);
    } else {
      if (arena.districtId !== mission.districtId) issue(`${tag}: arena districtId must match mission districtId.`);
      if (arena.preset !== mission.districtId) issue(`${tag}: arena preset must match mission districtId.`);
      if (arena.floorY !== 0) issue(`${tag}: street arena floorY must be 0.`);
      if (!sameVec(arena.center, district.center)) issue(`${tag}: street arena center must equal the district center.`);
      if (arena.radius > district.radius) issue(`${tag}: arena radius exceeds district radius.`);
    }
  }
  if (!validDistrictIds.has(mission.districtId) && mission.districtId !== 'fortress') {
    // already reported above; kept for clarity
  }

  if (!isFiniteVec(arena.playerSpawn)) {
    issue(`${tag}: arena playerSpawn must be finite.`);
  } else if (horizontalLength(arena.playerSpawn) > arena.radius) {
    issue(`${tag}: arena playerSpawn is outside the arena radius.`);
  }
  if (!Array.isArray(arena.enemySpawns) || arena.enemySpawns.length < 2) {
    issue(`${tag}: arena needs at least 2 enemySpawns.`);
  } else {
    arena.enemySpawns.forEach((spawn, i) => {
      if (!isFiniteVec(spawn)) issue(`${tag}: enemySpawns[${i}] must be finite.`);
      else if (horizontalLength(spawn) > arena.radius) issue(`${tag}: enemySpawns[${i}] is outside the arena radius.`);
    });
  }
  if (arena.collectibleSpawns) {
    arena.collectibleSpawns.forEach((spawn, i) => {
      if (!isFiniteVec(spawn)) issue(`${tag}: collectibleSpawns[${i}] must be finite.`);
      else if (horizontalLength(spawn) > arena.radius) issue(`${tag}: collectibleSpawns[${i}] is outside the arena radius.`);
    });
  }
  if (arena.platforms) {
    arena.platforms.forEach((platform, i) => {
      if (!isFiniteVec(platform.offset) || !isFiniteVec(platform.size)) {
        issue(`${tag}: platforms[${i}] must have finite offset and size.`);
      } else if (horizontalLength(platform.offset) > arena.radius) {
        issue(`${tag}: platforms[${i}] offset is outside the arena radius.`);
      }
    });
  }
}
