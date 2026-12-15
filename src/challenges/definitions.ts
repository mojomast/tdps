import type {
  ChallengeCheckpoint,
  ChallengeDefinition,
  CollectibleDef,
  DistrictId,
  SpawnPose,
  Vec3,
} from '../contracts';
import { DISTRICTS } from '../config/districts';

/**
 * Data-driven challenge catalogue.
 *
 * All challenge positions are authored in district-local coordinates and
 * translated by the district centre from `src/config/districts.ts`. Places are
 * deliberately kept in open, forgiving street/plaza space (local offset usually
 * well under 35 m) with generous trigger radii so they survive small layout
 * changes in the district builds.
 */

type WorldDistrict = Exclude<ChallengeDefinition['districtId'], 'any'>;

const CENTERS: Record<DistrictId, Vec3> = (() => {
  const map = {} as Record<DistrictId, Vec3>;
  for (const district of DISTRICTS) {
    map[district.id] = { x: district.center.x, y: district.center.y, z: district.center.z };
  }
  return map;
})();

/** District-local point → world point. */
function world(districtId: WorldDistrict, x: number, y: number, z: number): Vec3 {
  const c = CENTERS[districtId];
  return { x: c.x + x, y: c.y + y, z: c.z + z };
}

function start(
  districtId: WorldDistrict,
  x: number,
  z: number,
  yaw: number,
  label: string,
): SpawnPose {
  return { position: world(districtId, x, 0, z), yaw, districtId, label };
}

/** Elevated spawn (decks, stage tops) where the ground is above y = 0. */
function startAt(
  districtId: WorldDistrict,
  x: number,
  y: number,
  z: number,
  yaw: number,
  label: string,
): SpawnPose {
  return { position: world(districtId, x, y, z), yaw, districtId, label };
}

function checkpoint(
  districtId: WorldDistrict,
  id: string,
  x: number,
  z: number,
  label: string,
  radius = 3.2,
): ChallengeCheckpoint {
  // Checkpoint centres sit at riding height so a gate ring can be drawn around
  // the player's chest without sinking into the pavement.
  return { id, position: world(districtId, x, 1.2, z), radius, label };
}

function collectible(
  districtId: WorldDistrict,
  id: string,
  x: number,
  z: number,
  label: string,
): CollectibleDef {
  return { id, position: world(districtId, x, 0, z), label };
}

const HALF_PI = Math.PI / 2;
const PI = Math.PI;

/**
 * Build the complete 25-challenge catalogue. A fresh array (with fresh plain
 * objects) is returned on every call so callers cannot mutate shared data.
 */
export function buildChallengeDefinitions(): ChallengeDefinition[] {
  return [
    // ---------------------------------------------------------------------
    // Embarcadero Plaza — warm-up lines, banking, first rail and a stair gap
    // ---------------------------------------------------------------------
    {
      id: 'plaza-marble-warmup',
      name: 'Marble Warm-Up',
      description:
        'Thread three open marble lanes: the south promenade, the mid-plaza straight and the east planter line. Read the plaza before you start scoring.',
      kind: 'line',
      districtId: 'plaza',
      difficulty: 1,
      target: 3,
      timeLimit: 40,
      xp: 150,
      scoreReward: 600,
      start: start('plaza', 0, 28, 0, 'Plaza south promenade'),
      checkpoints: [
        checkpoint('plaza', 'plaza-warmup-1', 0, 22, 'South Promenade'),
        checkpoint('plaza', 'plaza-warmup-2', -4, 8, 'Mid Plaza'),
        checkpoint('plaza', 'plaza-warmup-3', 10, 2, 'East Planter'),
      ],
      tags: ['line', 'ordered', 'plaza'],
    },
    {
      id: 'plaza-first-bank',
      name: 'First Bank of Marisol',
      description:
        'Bank 2,200 points from combos in one run. Land clean, let the combo settle into the bank, then keep the ledger moving.',
      kind: 'score',
      districtId: 'plaza',
      difficulty: 1,
      target: 2200,
      timeLimit: 90,
      xp: 200,
      scoreReward: 750,
      start: start('plaza', 0, 30, 0, 'Plaza main spawn'),
      tags: ['score', 'banked', 'combo'],
    },
    {
      id: 'plaza-promenade-rail-ledger',
      name: 'North Rail Ledger',
      description:
        'Hold one long grind for at least 2.5 seconds. Head for the 19 m north terrace rail beside the five-stair, lock on with F, keep your balance centred and ride it out.',
      kind: 'grind',
      districtId: 'plaza',
      difficulty: 1,
      target: 2.5,
      timeLimit: 60,
      xp: 180,
      scoreReward: 650,
      start: start('plaza', 9.5, -30.9, -HALF_PI, 'North terrace rail run-up'),
      tags: ['grind', 'seconds', 'rail'],
    },
    {
      id: 'plaza-planter-pop',
      name: 'Planter Pop',
      description:
        'Launch from the top of the east planter stairs and clear the flat gap to the landing below. One clean arc, no bail.',
      kind: 'gap',
      districtId: 'plaza',
      difficulty: 2,
      target: 5,
      timeLimit: 45,
      xp: 280,
      scoreReward: 900,
      requires: ['plaza-marble-warmup'],
      start: start('plaza', 12, 4, 0, 'East planter run-up'),
      gap: {
        from: world('plaza', 12, 0.9, -10),
        to: world('plaza', 12, 0, -5),
        radius: 2.2,
        minAirTime: 0.32,
      },
      tags: ['gap', 'airtime', 'stairs'],
    },
    {
      id: 'plaza-fountain-tapes',
      name: 'Fountain Tape Hunt',
      description:
        'Sweep the open plaza for four lost GRIPTAPE mixtapes. The fountain looks tempting — the tapes do not float there.',
      kind: 'collectible',
      districtId: 'plaza',
      difficulty: 1,
      target: 4,
      timeLimit: 120,
      xp: 240,
      scoreReward: 700,
      start: start('plaza', 0, 26, 0, 'Plaza south promenade'),
      collectibles: [
        collectible('plaza', 'plaza-tape-1', -2, 14, 'West Lane Tape'),
        collectible('plaza', 'plaza-tape-2', 8, 10, 'East Lane Tape'),
        collectible('plaza', 'plaza-tape-3', -16, 10, 'Palm Row Tape'),
        collectible('plaza', 'plaza-tape-4', 0, 24, 'South Promenade Tape'),
      ],
      tags: ['collectible', 'explore', 'tapes'],
    },

    // ---------------------------------------------------------------------
    // Tidewater Skatepark — balance, flow, a circuit and a postcard tour
    // ---------------------------------------------------------------------
    {
      id: 'park-tidewater-balance',
      name: 'Tidewater Balance Test',
      description:
        'Hold a manual for 2.5 seconds on the open concrete floor between the funbox and the pyramid. Nose up, eyes forward, steer to catch the pendulum.',
      kind: 'manual',
      districtId: 'park',
      difficulty: 1,
      target: 2.5,
      timeLimit: 75,
      xp: 180,
      scoreReward: 650,
      start: start('park', 10, 6, 0, 'Tidewater street floor'),
      tags: ['manual', 'seconds', 'balance'],
    },
    {
      id: 'park-wave-pool-combo',
      name: 'Wave Pool Combo',
      description:
        'Bank one combo worth 2,200 points. Chain the funbox, a flat trick and a clean landing into a single wave.',
      kind: 'combo',
      districtId: 'park',
      difficulty: 1,
      target: 2200,
      timeLimit: 90,
      xp: 220,
      scoreReward: 800,
      start: start('park', 10, 6, 0, 'Tidewater funbox floor'),
      tags: ['combo', 'single-combo', 'points'],
    },
    {
      id: 'park-funbox-circuit',
      name: 'Funbox Circuit',
      description:
        'Hit four checkpoints around the open concrete floor in 34 seconds. Crisp lines beat frantic carving.',
      kind: 'race',
      districtId: 'park',
      difficulty: 2,
      target: 4,
      timeLimit: 34,
      xp: 320,
      scoreReward: 1000,
      requires: ['park-tidewater-balance'],
      start: start('park', 30, 0, HALF_PI, 'Tidewater main spawn'),
      checkpoints: [
        checkpoint('park', 'park-circuit-1', 22, 2, 'Drop-In'),
        checkpoint('park', 'park-circuit-2', 12, 8, 'Funbox North'),
        checkpoint('park', 'park-circuit-3', 2, 4, 'Wave Wall'),
        checkpoint('park', 'park-circuit-4', -4, -6, 'Backside Gate'),
      ],
      tags: ['race', 'timed', 'checkpoints'],
    },
    {
      id: 'park-concrete-postcards',
      name: 'Concrete Postcards',
      description:
        "Visit the funbox, the roll-in deck and the Big Wave quarter pipe. Three postcards from Tidewater's best angles.",
      kind: 'explore',
      districtId: 'park',
      difficulty: 1,
      target: 3,
      xp: 260,
      scoreReward: 700,
      start: start('park', 30, 0, HALF_PI, 'Tidewater main spawn'),
      checkpoints: [
        checkpoint('park', 'park-postcard-1', -2, 5, 'Funbox', 5.5),
        checkpoint('park', 'park-postcard-2', 9, 27, 'Roll-In Deck', 5),
        checkpoint('park', 'park-postcard-3', -30, -6, 'Big Wave Quarter', 6),
      ],
      tags: ['explore', 'landmarks', 'zones'],
    },
    {
      id: 'park-kickflip-tide',
      name: 'Kickflip the Tide',
      description:
        'Land a clean kickflip anywhere in Tidewater. Pop, flick, catch the board and roll away.',
      kind: 'trick',
      districtId: 'park',
      difficulty: 2,
      target: 1,
      timeLimit: 90,
      xp: 240,
      scoreReward: 800,
      trickId: 'kickflip',
      start: start('park', 10, 6, 0, 'Tidewater funbox floor'),
      tags: ['trick', 'kickflip', 'flat'],
    },

    // ---------------------------------------------------------------------
    // Dockyard Works — steel, containers, precision and a heavy tre flip
    // ---------------------------------------------------------------------
    {
      id: 'industrial-dockyard-rail-haul',
      name: 'Dockyard Rail Haul',
      description:
        'Hold a single grind for 1.8 seconds on Dockyard steel. The 14 m loading-dock edges and the 10 m apron rail are your best bets - keep the balance quiet.',
      kind: 'grind',
      districtId: 'industrial',
      difficulty: 2,
      target: 1.8,
      timeLimit: 75,
      xp: 280,
      scoreReward: 900,
      start: start('industrial', -12, 0, -HALF_PI, 'Dockyard west lane'),
      tags: ['grind', 'seconds', 'metal'],
    },
    {
      id: 'industrial-container-canyon',
      name: 'Container Canyon',
      description:
        'Ride the half-height container line: up the roll-in, across the Rustline box, hop the 3.1 m gap to Low Tide, then send the 4.3 m canyon from Low Tide to the 77 container. Land clean and keep at least 0.3 seconds of air on the big gap.',
      kind: 'gap',
      districtId: 'industrial',
      difficulty: 3,
      target: 4.3,
      timeLimit: 60,
      xp: 360,
      scoreReward: 1200,
      requires: ['industrial-dockyard-rail-haul'],
      start: start('industrial', -27, 10, -HALF_PI, 'Container line roll-in'),
      gap: {
        from: world('industrial', -4.3, 1.3, 10),
        to: world('industrial', 0.8, 1.5, 10),
        radius: 2.3,
        minAirTime: 0.3,
      },
      tags: ['gap', 'airtime', 'containers'],
    },
    {
      id: 'industrial-shift-sprint',
      name: 'Shift Change Sprint',
      description:
        'Four checkpoints through the working yard in 32 seconds. Watch the dock edges and the forklift lanes.',
      kind: 'race',
      districtId: 'industrial',
      difficulty: 2,
      target: 4,
      timeLimit: 32,
      xp: 320,
      scoreReward: 1000,
      start: start('industrial', -32, 0, -HALF_PI, 'Dockyard main spawn'),
      checkpoints: [
        checkpoint('industrial', 'industrial-sprint-1', -12, 0, 'West Lane'),
        checkpoint('industrial', 'industrial-sprint-2', -2, 8, 'Yard Office'),
        checkpoint('industrial', 'industrial-sprint-3', 10, 2, 'Forklift Alley'),
        checkpoint('industrial', 'industrial-sprint-4', 20, -6, 'Container Row'),
      ],
      tags: ['race', 'timed', 'yard'],
    },
    {
      id: 'industrial-forklift-footprint',
      name: 'Forklift Footprint',
      description:
        'Roll along the container lane and land a clean air inside the loading ring between the Low Tide and 77 boxes. Stick the landing inside the ring.',
      kind: 'precision',
      districtId: 'industrial',
      difficulty: 1,
      target: 100,
      timeLimit: 60,
      xp: 220,
      scoreReward: 850,
      start: start('industrial', -8, 8, -HALF_PI, 'Container lane run-up'),
      zone: {
        center: world('industrial', 0, 0, 8),
        radius: 2.8,
        label: 'Loading Ring',
      },
      tags: ['precision', 'landing', 'zone'],
    },
    {
      id: 'industrial-rust-belt-tre',
      name: 'Rust Belt Tre Flip',
      description:
        'Land a clean 360 flip in Dockyard Works. The yard rewards commitment and punishes hesitation.',
      kind: 'trick',
      districtId: 'industrial',
      difficulty: 3,
      target: 1,
      timeLimit: 90,
      xp: 360,
      scoreReward: 1100,
      requires: ['industrial-dockyard-rail-haul'],
      trickId: '360-flip',
      start: start('industrial', -8, 8, -HALF_PI, 'Container lane run-up'),
      tags: ['trick', '360-flip', 'air'],
    },

    // ---------------------------------------------------------------------
    // Marigold Street — neon race, eight-stair gap, score and a landmark tour
    // ---------------------------------------------------------------------
    {
      id: 'downtown-marigold-rush',
      name: 'Marigold Rush',
      description:
        'Hit four checkpoints up Marigold Street in 30 seconds, from the south gate to the Palace marquee. Stay on the open asphalt and let the lights blur.',
      kind: 'race',
      districtId: 'downtown',
      difficulty: 2,
      target: 4,
      timeLimit: 30,
      xp: 340,
      scoreReward: 1050,
      start: start('downtown', 0, 30, 0, 'Marigold south gate'),
      checkpoints: [
        checkpoint('downtown', 'downtown-rush-1', 0, 24, 'South Gate'),
        checkpoint('downtown', 'downtown-rush-2', -3, 8, 'Mid Crossing'),
        checkpoint('downtown', 'downtown-rush-3', 4, -8, 'Bus Stop'),
        checkpoint('downtown', 'downtown-rush-4', 0, -24, 'Palace Marquee'),
      ],
      tags: ['race', 'timed', 'street'],
    },
    {
      id: 'downtown-eight-stair-handoff',
      name: 'Eight-Stair Handoff',
      description:
        'Start on the Palace Plinth stage top, kick off before the eight-stair drop between the handrails and land clean in the plaza below. Keep the hubba out of your line.',
      kind: 'gap',
      districtId: 'downtown',
      difficulty: 3,
      target: 6,
      timeLimit: 60,
      xp: 340,
      scoreReward: 1100,
      requires: ['downtown-marigold-rush'],
      start: startAt('downtown', 15, 1.5, -17.2, PI, 'Palace Plinth stage top'),
      gap: {
        from: world('downtown', 15, 1.55, -11.6),
        to: world('downtown', 15, 0.14, -5.4),
        radius: 2.7,
        minAirTime: 0.34,
      },
      tags: ['gap', 'airtime', 'stairs'],
    },
    {
      id: 'downtown-neon-ledger',
      name: 'Neon Ledger',
      description:
        "Bank 4,000 points during one neon-lit run. Marigold's benches, ledges and loading bays make the ledger.",
      kind: 'score',
      districtId: 'downtown',
      difficulty: 2,
      target: 4000,
      timeLimit: 120,
      xp: 300,
      scoreReward: 950,
      requires: ['downtown-marigold-rush'],
      start: start('downtown', 0, 30, 0, 'Marigold south gate'),
      tags: ['score', 'banked', 'neon'],
    },
    {
      id: 'downtown-bus-stop-long-grind',
      name: 'Beacon Deck Long Grind',
      description:
        'Ride the Beacon Parking guard rail along the east edge of the deck and hold one grind for 2.5 seconds. Roll on with speed, steer into the rail and let the grind sing.',
      kind: 'grind',
      districtId: 'downtown',
      difficulty: 2,
      target: 2.5,
      timeLimit: 75,
      xp: 280,
      scoreReward: 900,
      start: startAt('downtown', 39.1, 3.6, 0.35, PI, 'Beacon Parking deck'),
      tags: ['grind', 'seconds', 'street'],
    },
    {
      id: 'downtown-street-stories',
      name: 'Street Corner Stories',
      description:
        'Visit the Palace marquee forecourt, the bus shelter and the eight-stair hub. Three corners, one Marigold night.',
      kind: 'explore',
      districtId: 'downtown',
      difficulty: 1,
      target: 3,
      xp: 200,
      scoreReward: 750,
      start: start('downtown', 0, 28, 0, 'Marigold south gate'),
      checkpoints: [
        checkpoint('downtown', 'downtown-story-1', 3.5, -31.5, 'Palace Marquee', 6.5),
        checkpoint('downtown', 'downtown-story-2', 7, -3, 'Bus Shelter', 3.5),
        checkpoint('downtown', 'downtown-story-3', 16.5, -3.8, 'Eight-Stair Hub', 3.2),
      ],
      tags: ['explore', 'landmarks', 'neon'],
    },

    // ---------------------------------------------------------------------
    // Coral Bay Boardwalk — flow line, seawall manual, pier drop and sunset combo
    // ---------------------------------------------------------------------
    {
      id: 'waterfront-boardwalk-flow',
      name: 'Boardwalk Flow',
      description:
        'Link three open checkpoints along the boardwalk in 45 seconds. Follow the salt air south toward the pier.',
      kind: 'line',
      districtId: 'waterfront',
      difficulty: 1,
      target: 3,
      timeLimit: 45,
      xp: 200,
      scoreReward: 700,
      start: start('waterfront', 0, -26, PI, 'Boardwalk north end'),
      checkpoints: [
        checkpoint('waterfront', 'waterfront-flow-1', 0, -22, 'North Boardwalk'),
        checkpoint('waterfront', 'waterfront-flow-2', 3, -6, 'Kite Line'),
        checkpoint('waterfront', 'waterfront-flow-3', 0, 10, 'Pier Gate'),
      ],
      tags: ['line', 'ordered', 'boardwalk'],
    },
    {
      id: 'waterfront-seawall-balance',
      name: 'Seawall Balance',
      description:
        'Hold a manual for 4 seconds along the seawall. Salt spray, a long nose and a patient back foot.',
      kind: 'manual',
      districtId: 'waterfront',
      difficulty: 2,
      target: 4,
      timeLimit: 75,
      xp: 260,
      scoreReward: 850,
      start: start('waterfront', 0, -14, PI, 'Boardwalk north end'),
      tags: ['manual', 'seconds', 'seawall'],
    },
    {
      id: 'waterfront-pier-pressure-drop',
      name: 'Pier Pressure Drop',
      description:
        'Ride down the pier, launch off the top of the wooden funbox and clear the far ramp for a clean landing on the deck. Give it at least 0.3 seconds of air.',
      kind: 'gap',
      districtId: 'waterfront',
      difficulty: 2,
      target: 4.2,
      timeLimit: 60,
      xp: 300,
      scoreReward: 950,
      start: start('waterfront', 0, 18, PI, 'Pier funbox run-up'),
      gap: {
        from: world('waterfront', 0, 0.95, 25.8),
        to: world('waterfront', 0, 0.02, 30.0),
        radius: 1.7,
        minAirTime: 0.28,
      },
      tags: ['gap', 'drop', 'pier'],
    },
    {
      id: 'waterfront-sunset-stack',
      name: 'Sunset Stack',
      description:
        'Bank a single 3,500-point combo as the sun drops. Stack tricks, hold the manual, then stick the landing.',
      kind: 'combo',
      districtId: 'waterfront',
      difficulty: 3,
      target: 3500,
      timeLimit: 120,
      xp: 380,
      scoreReward: 1200,
      requires: ['waterfront-boardwalk-flow'],
      start: start('waterfront', 0, -10, PI, 'Boardwalk kite line'),
      tags: ['combo', 'single-combo', 'sunset'],
    },
    {
      id: 'waterfront-tidepool-precision',
      name: 'Tidepool Landing',
      description:
        'Land clean inside the tidepool ring by the pier gate. No toe drags, no bail, no excuses.',
      kind: 'precision',
      districtId: 'waterfront',
      difficulty: 3,
      target: 100,
      timeLimit: 60,
      xp: 300,
      scoreReward: 950,
      requires: ['waterfront-pier-pressure-drop'],
      start: start('waterfront', 0, 4, PI, 'Pier gate boardwalk'),
      zone: {
        center: world('waterfront', 0, 0.02, 10),
        radius: 2.6,
        label: 'Tidepool Ring',
      },
      tags: ['precision', 'landing', 'tidepool'],
    },
  ];
}

/** Small deterministic helper for tests/tools that need a single definition. */
export function findChallengeDefinition(
  definitions: readonly ChallengeDefinition[],
  id: string,
): ChallengeDefinition | null {
  return definitions.find((definition) => definition.id === id) ?? null;
}

export const CHALLENGE_COUNT = buildChallengeDefinitions().length;
