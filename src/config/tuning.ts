import type { SurfaceDefinition, SurfaceKind } from '../contracts';

/** Fixed simulation timestep: 120 Hz. */
export const PHYSICS = {
  fixedHz: 120,
  fixedDt: 1 / 120,
  maxFrameDt: 0.1,
  /** Player controller gravity (m/s²). Rapier world gravity is separate. */
  playerGravity: 16.5,
  worldGravity: -9.81,
  maxSubSteps: 12,
} as const;

export const SURFACE_DEFINITIONS: Record<SurfaceKind, SurfaceDefinition> = {
  concrete: {
    kind: 'concrete', label: 'Concrete', pushGrip: 1.0, rollDrag: 0.065, carveGrip: 1.0,
    jumpScale: 1.0, grindFriction: 5.0, spark: 0.35, dust: 'concrete', audio: 'concrete',
  },
  asphalt: {
    kind: 'asphalt', label: 'Asphalt', pushGrip: 0.95, rollDrag: 0.145, carveGrip: 0.92,
    jumpScale: 0.97, grindFriction: 5.5, spark: 0.15, dust: 'concrete', audio: 'asphalt',
  },
  marble: {
    kind: 'marble', label: 'Marble', pushGrip: 1.05, rollDrag: 0.04, carveGrip: 0.95,
    jumpScale: 1.02, grindFriction: 2.2, spark: 0.5, dust: 'concrete', audio: 'concrete',
  },
  wood: {
    kind: 'wood', label: 'Wood', pushGrip: 1.0, rollDrag: 0.055, carveGrip: 0.95,
    jumpScale: 1.0, grindFriction: 4.5, spark: 0.2, dust: 'wood', audio: 'wood',
  },
  metal: {
    kind: 'metal', label: 'Steel', pushGrip: 0.9, rollDrag: 0.05, carveGrip: 0.85,
    jumpScale: 1.0, grindFriction: 1.4, spark: 0.9, dust: 'metal', audio: 'metal',
  },
  brick: {
    kind: 'brick', label: 'Brick', pushGrip: 0.92, rollDrag: 0.12, carveGrip: 0.95,
    jumpScale: 0.95, grindFriction: 6.0, spark: 0.2, dust: 'concrete', audio: 'brick',
  },
  tile: {
    kind: 'tile', label: 'Tile', pushGrip: 0.98, rollDrag: 0.06, carveGrip: 0.95,
    jumpScale: 0.99, grindFriction: 4.0, spark: 0.3, dust: 'concrete', audio: 'tile',
  },
  plastic: {
    kind: 'plastic', label: 'Sport Surface', pushGrip: 0.96, rollDrag: 0.09, carveGrip: 1.05,
    jumpScale: 0.96, grindFriction: 7.0, spark: 0.0, dust: 'none', audio: 'concrete',
  },
  dirt: {
    kind: 'dirt', label: 'Dirt', pushGrip: 0.7, rollDrag: 0.55, carveGrip: 0.75,
    jumpScale: 0.88, grindFriction: 9.0, spark: 0.0, dust: 'dirt', audio: 'dirt',
  },
  coping: {
    kind: 'coping', label: 'Coping', pushGrip: 0.95, rollDrag: 0.05, carveGrip: 0.9,
    jumpScale: 1.0, grindFriction: 1.2, spark: 0.95, dust: 'metal', audio: 'metal',
  },
};

/**
 * Central movement tuning. Distances in metres, time in seconds, angles in radians.
 * Comfortable cruise ~6–9 m/s, fast 10–14 m/s, downhill 18+ m/s.
 */
export const MOVEMENT = {
  // --- Pushing / coasting ------------------------------------------------
  pushAccel: 4.7,
  pushMaxSpeed: 10.8,
  pushImpulse: 1.55,
  pushInterval: 0.44,
  pushDuration: 0.32,
  pushMinSpeed: 0,
  rollResistance: 0.085,
  airDrag: 0.012,
  maxSpeed: 26,
  slopeAccel: 1.05,
  slopeMax: 0.62,
  minSlopeToAccel: 0.015,

  // --- Braking / powerslide ---------------------------------------------
  brakeDecel: 6.8,
  brakeMinSpeed: 0.25,
  // A powerslide is a controlled drift: sharper than a carve, but it keeps
  // most of its speed instead of spinning out into an emergency brake.
  powerslideDecel: 0.85,
  powerslideMinSpeed: 2.6,
  powerslideCarveFactor: 1.45,
  powerslideGrip: 0.82,
  powerslideMaxSlideAngle: 0.7,
  powerslideExitSpeedKeep: 0.86,

  // --- Carving ------------------------------------------------------------
  carveRate: 3.1,
  carveMinSpeed: 0.35,
  carveHighSpeedFactor: 0.54,
  carveHighSpeedStart: 7.0,
  carveHighSpeedEnd: 16.0,
  carveGrip: 10.5,
  lateralGrip: 11.5,
  driftGrip: 4.0,
  velocityAlignRate: 8.5,
  standstillPivotRate: 1.25,

  // --- Ollie / air --------------------------------------------------------
  ollieMinSpeed: 3.6,
  ollieMaxSpeed: 5.85,
  chargeMinTime: 0.055,
  chargeMaxTime: 0.62,
  chargeRate: 1 / 0.62,
  coyoteTime: 0.105,
  jumpBuffer: 0.135,
  airControl: 2.6,
  // Fast enough to complete a full 360 in a fully charged flat-ground ollie
  // (~0.71 s airtime) with a little margin for the landing window.
  airSpinAccel: 20.0,
  airMaxSpin: 11.0,
  airSpinDamping: 1.9,
  airSteerSpinFactor: 0.45,
  airMaxSpeed: 28,
  airMinPopSpeed: 1.5,

  // --- Landing -----------------------------------------------------------
  /** Maximum vertical speed (m/s) absorbed on a clean landing; above → bail. */
  bailImpactSpeed: 13.2,
  heavyLandingSpeed: 8.4,
  landingYawTolerance: 0.62,
  landingSnapAssist: 0.42,
  landingSpeedKeep: 0.985,
  landingPerfectImpact: 0.85,
  landingCompressionDecay: 4.5,
  landingLockTime: 0.09,

  // --- Bail / recovery ----------------------------------------------------
  bailDuration: 1.2,
  bailSkid: 4.5,
  bailBoardBounce: 3.2,
  fallResetY: -6,

  // --- Bounds -------------------------------------------------------------
  worldRadius: 215,
} as const;

export const GRIND = {
  detectionRadius: 0.78,
  minEntrySpeed: 2.3,
  maxApproachAngleSin: 0.72,
  alignBlend: 0.55,
  lockGraceTime: 0.14,
  minDuration: 0.1,
  balanceGravity: 0.92,
  balanceNoise: 0.48,
  balanceInput: 2.9,
  balanceDamping: 1.6,
  balanceFail: 1.0,
  balanceDangerStart: 0.68,
  popUpSpeed: 4.6,
  popForwardKeep: 0.92,
  endEjectSpeed: 0.9,
  maxGrindTime: 22,
  defaultFriction: 1.0,
  trickSwitchSteerThreshold: 0.55,
} as const;

export const MANUAL = {
  minSpeed: 1.4,
  balanceGravity: 1.1,
  balanceNoise: 0.55,
  balanceInput: 3.1,
  balanceDamping: 1.5,
  balanceFail: 1.0,
  balanceDangerStart: 0.68,
  entryKick: 0.15,
  exitGrace: 0.12,
  manualScoreRate: 95,
  noseScoreRate: 130,
  maxManualTime: 30,
} as const;

export const TRICKS = {
  // Short flip timelines keep flat-ground air tricks readable and let a
  // full-charge ollie (~0.67 s air) chain two basic flips or flip -> shove.
  flipDuration: 0.3,
  shoveDuration: 0.28,
  varialDuration: 0.34,
  treFlipDuration: 0.42,
  fsShoveDuration: 0.28,
  grabMinTime: 0.12,
  catchWindow: 0.25,
  catchQualityBonus: 0.2,
  lateFlipThreshold: 0.55,
  earlyFlipMinAirTime: 0.04,
  // Combo links use a wider fighting-game-style window (~220 ms) so a partner
  // press for 360 Flip / Varial Kickflip is not a frame-perfect demand.
  comboInputWindow: 0.22,
  // Forgiving late-catch: if a flip is at least 72% rotated when the wheels
  // touch down, it completes at reduced quality instead of bailing the run.
  lateCatchMinProgress: 0.72,
  lateCatchQuality: 0.72,
  rotation180Score: 120,
  rotation360Score: 300,
  rotation540Score: 520,
  grabScorePerSecond: 65,
  airTimeScore: 25,
  minAirTimeForFlip: 0.02,
  maxActiveTricks: 8,
  perfectLandingBonus: 0.15,
} as const;

export const SCORING = {
  multiplierStep: 0.5,
  maxMultiplier: 12,
  comboBankDelay: 1.15,
  landingGrace: 1.35,
  grindScorePerSecond: 115,
  manualScorePerSecond: 85,
  grindDifficultyBonus: [0, 1, 1.25, 1.55] as readonly number[],
  repeatPenalty: 0.62,
  varietyBonus: 0.2,
  maxVarietyBonus: 0.6,
  cleanLandingBonus: 0.12,
  perfectLandingBonus: 0.22,
  bailPenalty: 200,
  comboBailPenaltyFactor: 1.0,
  gapBaseScore: 150,
  trickCountBonus: 40,
  xpPerScore: 0.04,
  xpPerChallenge: 1,
} as const;

export const CAMERA = {
  defaultFov: 95,
  minFov: 72,
  maxFov: 112,
  near: 0.045,
  far: 430,
  eyeHeight: 1.66,
  eyeForward: 0.06,
  eyeSide: 0.0,
  lookSensitivity: 0.0021,
  pitchMin: -1.36,
  pitchMax: 1.2,
  defaultPitch: -0.08,
  fovSpeedStart: 5,
  fovSpeedEnd: 19,
  fovSpeedBoost: 11,
  steerRoll: 0.045,
  carveLean: 0.055,
  maxPitchTilt: 0.16,
  bobAmount: 0.018,
  bobFrequency: 1.75,
  landingDip: 0.13,
  landingRoll: 0.03,
  lookAtBoardPitch: -1.15,
  collisionRadius: 0.22,
  collisionMinDistance: 0.32,
  positionSmooth: 18,
  lookSmooth: 26,
  crouchLower: 0.28,
  grindLower: 0.12,
  titleOrbitRadius: 12,
  titleHeight: 2.3,
  replaySmooth: 8,
} as const;

export const BOARD = {
  length: 0.81,
  width: 0.215,
  deckThickness: 0.012,
  noseTailLift: 0.058,
  concave: 0.018,
  truckHeight: 0.055,
  wheelRadius: 0.027,
  wheelWidth: 0.031,
  wheelBase: 0.44,
  rideHeight: 0.095,
} as const;

export const INTERACTION = {
  markerMaxCount: 5,
  markerReturnCooldown: 0.5,
  challengeInteractRadius: 2.2,
  collectibleRadius: 1.35,
  checkpointRadius: 2.4,
  districtEnterRadius: 38,
  precisionLandingRadius: 1.6,
} as const;

export const REPLAY = {
  recordHz: 60,
  bufferSeconds: 24,
  maxFrames: 24 * 60 + 4,
  slowMoTimes: [0.25, 0.5, 1] as readonly number[],
} as const;
