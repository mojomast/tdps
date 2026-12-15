/**
 * Local tuning constants for SkateController.
 *
 * Everything that already exists in `src/config/tuning.ts` is read from there.
 * These are small, gameplay-feel constants that only the movement solver needs
 * (probe geometry, wall radius, small multipliers). They are documented in the
 * movement report so the orchestrator can fold them into tuning.ts later.
 */
export const LOCAL = {
  // --- Ground probing ------------------------------------------------------
  /** Probe origin height above the ground-contact reference point. */
  groundProbeUp: 0.35,
  /** Max downward probe distance from the origin (0.9m). */
  groundProbeDown: 0.9,
  /** Board-footprint corner probe offsets (side = right, long = forward). */
  cornerSide: 0.17,
  cornerLong: 0.24,
  /** Reject wall-like normals (normal.y < 0.5) as ground. */
  minGroundNormalY: 0.5,
  /** Max step-up the ground probe can pull the skater onto (curbs ≤ 0.18m). */
  maxStepUp: 0.18,
  /** Extra ground rise (m) beyond the predicted slope plane that counts as an abrupt step-up. */
  stepUpAbruptRise: 0.03,
  /** Horizontal speed multiplier applied when popping up an abrupt curb/lip. */
  stepUpSpeedKeep: 0.93,
  /** Snap-down distance while grounded before detaching into the air. */
  snapDown: 0.22,
  /** Exponential smoothing rate for the ground normal. */
  groundNormalRate: 16,
  /** If smoothed and new normal differ by more than this dot product, snap. */
  normalSnapDot: 0.86,
  /** Corner normal blending window (metres of height difference). */
  cornerNormalWindow: 0.08,
  /**
   * Extra downward reach of landing probes beyond the vertical fall this step.
   * Needed so the center ray can see ground that dropped away under horizontal
   * motion (downhill slopes) instead of falling back to a higher corner hit.
   */
  landingProbeReachExtra: 0.6,
  /** Max depth (m) the ground may be below the new feet position to count as touchdown. */
  landingEmbedTol: 0.03,

  // --- Walls / body sweep --------------------------------------------------
  wallRadius: 0.26,
  wallLowHeight: 0.55,
  wallHighHeight: 1.05,
  wallSlideKeep: 0.96,
  wallSkin: 0.004,
  wallMaxIterations: 3,
  /** Sphere-cast hits with normal.y above this are walkable slopes, not walls. */
  wallSlopeIgnoreY: 0.3,

  // --- Carving / pushing / pumping ----------------------------------------
  /** Speed at which the carve speed factor reaches full (low-speed ramp). */
  carveFullSpeed: 3.2,
  /** Fraction of pushAccel applied continuously during the push stroke. */
  pushStrokeAccelScale: 0.3,
  /** Extra acceleration while carving downhill (transition pumping), m/s². */
  pumpAccel: 1.8,
  /** Minimum |steer| to count as carving for pump. */
  pumpMinSteer: 0.2,
  /** Steering response (1/s) so digital keys produce fluid, progressive arcs. */
  steerResponseRate: 9.0,
  /** Gentle speed maintenance while carving hard on flat ground, m/s². */
  carveFlowAccel: 0.42,
  /** Above this speed carving no longer offsets rolling drag. */
  carveFlowMaxSpeed: 12.0,
  /** Gamepad auto-push (THPS-style rolling): cruise target speed, m/s. */
  autoPushSpeed: 8.6,

  // --- Air -----------------------------------------------------------------
  /** Multiplier on airSpinAccel so Q/E spins reach airMaxSpin quickly (~0.22s). */
  airSpinAccelBoost: 2.2,
  /** Multiplier on airSpinDamping so spins settle crisply when Q/E released. */
  airSpinDampBoost: 2.4,
  /** A/D air-steer yaw rate = airSteerSpinFactor * airControl * this. */
  airSteerCombine: 0.6,
  /** Forward speed bonus added by a fully charged pop. */
  ollieForwardBoost: 0.35,
  /** Blend of ground normal into the pop direction (0 = up, 1 = normal). */
  popNormalBlend: 0.45,

  // --- Landing -------------------------------------------------------------
  /** Extra speed loss on hard landings (impact > heavyLandingSpeed). */
  hardLandingExtraKeep: 0.88,
  /** Extra speed loss on sketchy landings (snapAssist < residual <= tolerance). */
  sketchyLandingKeep: 0.92,
  /** Minimum charge used for a buffered jump on landing. */
  jumpBufferMinCharge: 0.2,
  /** Landing compression floor fraction (rest scales with impact). */
  landingCompressBase: 0.18,

  // --- Chain buffers (research: 150-300 ms input buffering best practice) ---
  /** Grind press buffer (seconds): F can be pressed before reaching/landing on a rail. */
  grindBufferTime: 0.24,
  /** Manual / nose-manual press buffer before landing or after a grind pop. */
  manualBufferTime: 0.26,
  /** Flip/shove press buffer while grounded, grinding or manualing (same-tick pop chains). */
  trickBufferTime: 0.18,

  // --- Grind ---------------------------------------------------------------
  /** Lockout after leaving a rail before another entry is allowed. */
  grindEndLockout: 0.15,
  /** Visual board height above the reference point while grinding. */
  grindBoardOffset: 0.02,

  // --- Manual --------------------------------------------------------------
  /** Pop charge used when jumping straight out of a manual. */
  manualJumpCharge: 0.25,
  /** Exit cleanly when speed drops below MANUAL.minSpeed * this. */
  manualLowSpeedExit: 0.55,

  // --- Bail ----------------------------------------------------------------
  /** Sideways toss applied to the separated board. */
  bailBoardSideToss: 1.1,
  /** Board vertical bounce restitution (capped by GRIND/MOVEMENT.bailBoardBounce). */
  bailBoardRestitution: 0.35,
  /** Horizontal deceleration of the board sliding on the ground (m/s²). */
  bailBoardGroundFriction: 6.0,
  /** Exponential decay rate of the board's tumble spin. */
  bailBoardSpinDecay: 2.4,
  /** Board deck half-thickness offset when resting on the ground. */
  bailBoardDeckHalf: 0.035,
  /** Rider bounce restitution on ground impact during a bail. */
  bailRiderRestitution: 0.12,

  // --- Recovery / misc -----------------------------------------------------
  /** Last-safe-pose sampling interval (seconds). */
  lastSafeInterval: 0.25,
  /** Max slope (radians, 25°) considered safe for the last-safe pose. */
  lastSafeMaxSlope: (25 * Math.PI) / 180,
  /** Min speed for last-safe pose sampling. */
  lastSafeMinSpeed: 0.5,
  /** Crouch smoothing rate (not charging). */
  crouchRate: 12,
  /** Crouch target while airborne (tuck). */
  airTuckCrouch: 0.28,
  /** Crouch target while grinding. */
  grindCrouch: 0.34,
  /** Crouch target while bailing. */
  bailCrouch: 0.25,
  /** Board pitch/roll smoothing rate. */
  boardPoseRate: 14,
  /** Ollie visual pitch kick decay rate. */
  ollieKickDecay: 9,
  /** Finishing paper: small residual speed below which a flat-ground skater stops. */
  stopSpeedEpsilon: 0.04,
  /** Finite "far away" ground gap reported in ContactState.distance while airborne. */
  airGroundGap: 50,
} as const;
