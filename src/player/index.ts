/**
 * GRIPTAPE — player rig module barrel (owner: rig agent).
 */
export { PlayerRig, DEFAULT_PLAYER_COLORS } from './PlayerRig';
export type { PlayerColors, RigDebugState } from './PlayerRig';
export { BoardModel, BOARD_GEOMETRY_INFO, deckHalfWidth, deckKick, deckTopSurfaceY, DECK_BASE_TOP_Y } from './BoardModel';
export { RiderBody } from './RiderBody';
export type { RiderDebug } from './RiderBody';
export { PlayerMaterials } from './PlayerMaterials';
export { TrickAnimator } from '../animation/TrickAnimator';
export type { RigPose } from '../animation/TrickAnimator';
export { solveTwoBoneIK, createIKResult } from '../animation/limbs';
export type { TwoBoneIKResult, Vec3Like } from '../animation/limbs';
