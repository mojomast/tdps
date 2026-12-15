/**
 * GRIPTAPE — OPERATION KICKFLIP · NULL FRONT boss definitions.
 *
 * OWNER: Team F+N (enemies/bosses). Five satirical major bosses, one per chapter.
 * Every boss has three phases ordered from full health to enraged; the phase
 * `attacks` strings are canonical ids consumed by EnemySystem's boss kits.
 */
import type { BossDefinition, BossPhaseDef, MissionRewards } from '../contracts';

/**
 * Canonical boss attack names. EnemySystem maps these strings to scalable
 * attack patterns (slams, barrages, dashes, summons, shields, AoE strikes).
 */
export const BOSS_ATTACKS = {
  'fun-police-commissioner': {
    slam: 'Whistle Shockwave',
    dash: 'Riot Shield Dash',
    barrage: 'Ticket Barrage',
  },
  'forklift-king': {
    charge: 'Forklift Charge',
    barrage: 'Crate Barrage',
    slam: 'Hydraulic Slam',
  },
  'senator-no-fun': {
    barrage: 'Filibuster Beam Barrage',
    shield: 'Podium Shield',
    drones: 'Lobbyist Drones',
  },
  'admiral-buzzkill': {
    barrage: 'Broadside Barrage',
    slam: 'Anchor Slam',
    fog: 'Fog Wall',
  },
  'supreme-director-null': {
    orbs: 'Null Orb Barrage',
    shockwave: 'Platform Shockwave',
    clones: 'Phase Clone Drones',
  },
} as const;

type BossAttackTable = typeof BOSS_ATTACKS;
export type BossAttackName = BossAttackTable[keyof BossAttackTable][keyof BossAttackTable[keyof BossAttackTable]];

function phase(
  index: number,
  name: string,
  healthThreshold: number,
  speedMul: number,
  damageMul: number,
  attacks: string[],
  taunt: string,
): BossPhaseDef {
  return { index, name, healthThreshold, speedMul, damageMul, attacks, taunt };
}

function rewards(xp: number, currency: number, unlocks: string[], s: number, a: number, b: number): MissionRewards {
  return { xp, currency, unlocks, ratingBonus: { s, a, b } };
}

const COMMISSIONER = BOSS_ATTACKS['fun-police-commissioner'];
const FORKLIFT = BOSS_ATTACKS['forklift-king'];
const SENATOR = BOSS_ATTACKS['senator-no-fun'];
const ADMIRAL = BOSS_ATTACKS['admiral-buzzkill'];
const SUPREME = BOSS_ATTACKS['supreme-director-null'];

/** All five NULL FRONT bosses, in chapter order. */
export const BOSS_DEFINITIONS: readonly BossDefinition[] = [
  {
    id: 'fun-police-commissioner',
    name: 'The Fun Police Commissioner',
    title: 'Chief of the Fun Police',
    chapterId: 'ch1',
    tagline: 'Your permit for a good time has been DENIED.',
    description:
      'A megaphone-voiced titan who rose through the ranks by citing skaters for "aggressive loitering with intent to ollie". He writes tickets in triplicate, treats a kickflip as a misdemeanor, and has never once laughed without filing an incident report.',
    health: 750,
    radius: 1.35,
    height: 2.9,
    colors: { body: '#274c8f', accent: '#f4b63f', emissive: '#ff5a36' },
    model: 'commissioner',
    phases: [
      phase(0, 'Community Outreach', 1, 1, 1, [COMMISSIONER.slam, COMMISSIONER.barrage],
        'Good afternoon, citizen! This is an official warning to cease all unauthorized enjoyment.'),
      phase(1, 'Excessive Paperwork', 0.66, 1.14, 1.15, [COMMISSIONER.slam, COMMISSIONER.dash, COMMISSIONER.barrage],
        'Form 27-B! You forgot Form 27-B! Now I have to escalate this with my shield!'),
      phase(2, 'Code Red Tape', 0.33, 1.3, 1.32, [COMMISSIONER.dash, COMMISSIONER.barrage, COMMISSIONER.slam],
        'That is IT! I am declaring this entire plaza a no-fun zone — effective immediately!'),
    ],
    attacks: [COMMISSIONER.slam, COMMISSIONER.dash, COMMISSIONER.barrage],
    score: 2500,
    styleReward: 150,
    defeatLine: 'Alright, alright! Your fun is... provisionally legal. Don\'t make me regret this.',
    rewards: rewards(1200, 600, ['boss:fun-police-commissioner', 'trophy:whistle-of-destiny'], 300, 180, 90),
  },
  {
    id: 'forklift-king',
    name: 'The Forklift King',
    title: 'Sovereign of the Loading Dock',
    chapterId: 'ch2',
    tagline: 'All hail the king of pallet-adjacent justice.',
    description:
      'He crowned himself after finding a tiara in the lost-and-found and has been issuing royal decrees from a forklift ever since. His forks have never met a crate they could not confiscate — or a skater they could not yeet into the harbor.',
    health: 950,
    radius: 1.75,
    height: 2.7,
    colors: { body: '#e0a51b', accent: '#3c2f73', emissive: '#ffd23f' },
    model: 'forklift-king',
    phases: [
      phase(0, 'Loading Dock Decrees', 1, 1.06, 1, [FORKLIFT.charge, FORKLIFT.slam],
        'Hear ye, hear ye! By royal decree, this warehouse belongs to the Crown of Pallets!'),
      phase(1, 'Forklift Certification Revoked', 0.65, 1.2, 1.18, [FORKLIFT.charge, FORKLIFT.barrage, FORKLIFT.slam],
        'You dare challenge a certified forklift operator?! Guards — release the crates!'),
      phase(2, 'Full Warehouse Meltdown', 0.32, 1.36, 1.35, [FORKLIFT.barrage, FORKLIFT.charge, FORKLIFT.slam],
        'OFF WITH THEIR WHEELS! Somebody check the hydraulic pressure — and my pulse!'),
    ],
    attacks: [FORKLIFT.charge, FORKLIFT.barrage, FORKLIFT.slam],
    score: 3500,
    styleReward: 220,
    defeatLine: 'My kingdom for a pallet jack... fine, take your crates. And your silly little board.',
    rewards: rewards(1800, 900, ['boss:forklift-king', 'trophy:crown-of-cardboard'], 420, 250, 130),
  },
  {
    id: 'senator-no-fun',
    name: 'Senator No-Fun',
    title: 'Chairman of the Committee on Ending Recreation',
    chapterId: 'ch3',
    tagline: 'I move to table your good time — indefinitely.',
    description:
      'A rostrum-mounted legislator who has filibustered birthday parties and once read the entire phone book into the record to stop a single kickflip. He does not hate fun; he simply believes it should require a two-thirds majority and an environmental impact study.',
    health: 1100,
    radius: 1.5,
    height: 3.5,
    colors: { body: '#6d2438', accent: '#d9ae4b', emissive: '#ff8b3d' },
    model: 'senator',
    phases: [
      phase(0, 'Opening Statement', 1, 1, 1, [SENATOR.barrage, SENATOR.shield],
        'Order! ORDER! The chair recognizes the skater for the purpose of being immediately silenced.'),
      phase(1, 'Unlimited Filibuster', 0.64, 1.12, 1.16, [SENATOR.barrage, SENATOR.drones, SENATOR.shield],
        'You cannot stop me — I have prepared forty-seven hours of remarks and two loyal lobbyists!'),
      phase(2, 'Campaign Season', 0.3, 1.28, 1.34, [SENATOR.drones, SENATOR.barrage, SENATOR.shield],
        'This is a dark-money-funded emergency! Somebody think of the campaign donors!'),
    ],
    attacks: [SENATOR.barrage, SENATOR.shield, SENATOR.drones],
    score: 4500,
    styleReward: 300,
    defeatLine: 'I withdraw my amendment... and my dignity. Motion... to adjourn?',
    rewards: rewards(2500, 1300, ['boss:senator-no-fun', 'trophy:gavel-of-good-times'], 560, 330, 170),
  },
  {
    id: 'admiral-buzzkill',
    name: 'Admiral Buzzkill',
    title: 'Grand Admiral of the No-Wake Zone',
    chapterId: 'ch4',
    tagline: 'All hands on deck — for paperwork!',
    description:
      'Commander of the Null Front\'s elite party-crashing armada, he treats every waterfront promenade like a hostile harbor. His flagship is welded to his own legs because "a captain goes down with his ship, eventually". He attacks with broadsides, anchors, and aggressively unsolicited fog.',
    health: 1300,
    radius: 1.65,
    height: 3.4,
    colors: { body: '#1f5470', accent: '#f0c24a', emissive: '#55e0ff' },
    model: 'admiral',
    phases: [
      phase(0, 'Shore Leave', 1, 1, 1, [ADMIRAL.barrage, ADMIRAL.slam],
        'Ahoy! By order of the Admiralty, all fun is restricted to international waters.'),
      phase(1, 'Broadside Diplomacy', 0.67, 1.13, 1.16, [ADMIRAL.fog, ADMIRAL.barrage, ADMIRAL.slam],
        'Fog wall, ho! Let us see how your little tricks fare in zero visibility and maximum paperwork!'),
      phase(2, 'Hurricane Season', 0.33, 1.3, 1.34, [ADMIRAL.barrage, ADMIRAL.fog, ADMIRAL.slam],
        'Abandon ship? Nonsense! The ship abandons YOU!'),
    ],
    attacks: [ADMIRAL.barrage, ADMIRAL.slam, ADMIRAL.fog],
    score: 6000,
    styleReward: 400,
    defeatLine: 'Man overboard! I mean — me overboard! Somebody throw me a permit!',
    rewards: rewards(3400, 1800, ['boss:admiral-buzzkill', 'trophy:anchor-of-absolutely-nothing'], 720, 430, 220),
  },
  {
    id: 'supreme-director-null',
    name: 'Supreme Director Null',
    title: 'Chief Executive Officer of Absolutely Nothing',
    chapterId: 'ch5',
    tagline: 'All vibes must be approved by the board. The board is me.',
    description:
      'The faceless architect of the NULL FRONT and self-appointed enemy of recess. He replaced his heart with a compliance manual and his face with a floating geometry seminar. His master plan is to return the world to factory settings: beige, quiet, and closed on Sundays.',
    health: 1600,
    radius: 1.55,
    height: 4.6,
    colors: { body: '#171a2b', accent: '#e8b84a', emissive: '#ff3df0' },
    model: 'supreme-director',
    phases: [
      phase(0, 'Corporate Restructuring', 1, 1, 1, [SUPREME.orbs, SUPREME.shockwave],
        'Welcome to your performance review. I have taken the liberty of scheduling your termination.'),
      phase(1, 'Hostile Takeover', 0.62, 1.14, 1.18, [SUPREME.orbs, SUPREME.clones, SUPREME.shockwave],
        'Synergy detected: you are having fun. Deploying redundant clones to correct this inefficiency.'),
      phase(2, 'Zero Fun Protocol', 0.3, 1.32, 1.38, [SUPREME.shockwave, SUPREME.clones, SUPREME.orbs],
        'Zero. Fun. Protocol. I am legally obligated to warn you that the next sentence is your last: KICKFLIP DENIED.'),
    ],
    attacks: [SUPREME.orbs, SUPREME.shockwave, SUPREME.clones],
    score: 10000,
    styleReward: 600,
    defeatLine: 'Error... personality not found. Fine. Reboot reality. With... skateboards, I guess.',
    rewards: rewards(5000, 3000, ['boss:supreme-director-null', 'trophy:eagle-of-expressed-individuality', 'mode:absurd'], 1500, 900, 450),
  },
];

/** Lookup by boss id. */
export const BOSS_BY_ID: Readonly<Record<string, BossDefinition>> = Object.freeze(
  Object.fromEntries(BOSS_DEFINITIONS.map((boss) => [boss.id, boss])),
);

/** Lookup by chapter id ('ch1'..'ch5'). */
export const BOSS_BY_CHAPTER: Readonly<Record<string, BossDefinition>> = Object.freeze(
  Object.fromEntries(BOSS_DEFINITIONS.map((boss) => [boss.chapterId, boss])),
);

export const BOSS_IDS: readonly string[] = Object.freeze(BOSS_DEFINITIONS.map((boss) => boss.id));

/** Safe lookup helper; returns null for unknown ids. */
export function getBoss(id: string): BossDefinition | null {
  return Object.prototype.hasOwnProperty.call(BOSS_BY_ID, id) ? BOSS_BY_ID[id] : null;
}

/** Safe chapter lookup helper; returns null for unknown chapters. */
export function getBossForChapter(chapterId: string): BossDefinition | null {
  return Object.prototype.hasOwnProperty.call(BOSS_BY_CHAPTER, chapterId) ? BOSS_BY_CHAPTER[chapterId] : null;
}
