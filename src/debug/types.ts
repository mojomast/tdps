import type {
  AbilityId,
  ActionName,
  BoardState,
  ChallengeCard,
  DistrictId,
  HudState,
  InputSnapshot,
  Landmark,
  ObstacleDefinition,
  OperationFrameInput,
  OperationHudState,
  OperationModeId,
  PlayerState,
  ScoreState,
  SpawnPose,
} from '../contracts';
import type { OperationDebugState } from '../operation/OperationKickflip';

export interface DebugSnapshot {
  ready: boolean;
  flow: 'loading' | 'title' | 'playing' | 'paused' | 'replay';
  mode: 'free' | 'tutorial' | 'challenge' | 'hunted';
  screen: string;
  tick: number;
  simTime: number;
  alpha: number;
  player: PlayerState;
  board: BoardState;
  score: ScoreState;
  hud: HudState;
  districtId: DistrictId;
  activeChallengeId: string | null;
  cameraView: 'first' | 'third';
  markers: number;
  replayActive: boolean;
  replayAvailable: boolean;
  pointerLocked: boolean;
  audioUnlocked: boolean;
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  errors: string[];
}

export interface GriptapeDebugApi {
  readonly ready: boolean;
  getState(): DebugSnapshot;
  getLastInput(): InputSnapshot | null;
  getChallenges(): ChallengeCard[];
  getWorld(): {
    districts: DistrictId[];
    spawns: { id: string; label: string; districtId: DistrictId | null; position: SpawnPose['position'] }[];
    landmarks: Landmark[];
    obstacles: ObstacleDefinition[];
    grinds: { id: string; start: SpawnPose['position']; end: SpawnPose['position']; surface: string }[];
    colliderCount: number;
  };
  startFreeSkate(): void;
  startTutorial(): void;
  startChallenge(id: string): boolean;
  cancelChallenge(): void;
  pause(screen?: 'pause' | 'challenges' | 'settings' | 'controls' | 'customize'): void;
  resume(): void;
  restartRun(): void;
  returnToTitle(): void;
  showScreen(screen: 'title' | 'none' | 'pause' | 'challenges' | 'settings' | 'controls' | 'customize' | 'credits'): void;
  teleport(districtId: DistrictId): void;
  teleportPose(pose: SpawnPose): void;
  placeMarker(): void;
  returnMarker(): void;
  // Deterministic input harness
  setVirtualAction(action: ActionName, down: boolean): void;
  pulseAction(action: ActionName): void;
  setVirtualAxes(steer: number, pushAxis: number, brakeAxis: number): void;
  injectLook(dx: number, dy: number): void;
  clearVirtual(): void;
  /** Advance the simulation synchronously by `seconds` (fixed steps) with held virtual input. */
  advance(seconds: number): void;
  // Camera view helpers
  toggleCamera(): void;
  setCameraView(view: 'first' | 'third'): void;
  // Replay helpers
  startReplay(): boolean;
  exitReplay(): void;
  replayToggle(): void;
  replaySeek(fraction: number): void;
  replayCamera(): void;
  replaySpeed(): void;
  setSetting(key: string, value: unknown): void;
  getMenuItemIds(): string[];
  // OPERATION KICKFLIP expansion helpers
  startOperationMode(mode: OperationModeId, options?: { missionId?: string }): boolean;
  startOperationMission(missionId: string): boolean;
  openOperationModeSelect(): void;
  openOperationCampaign(): void;
  openOperationGarage(): void;
  openOperationWorkbench(weaponId?: string): void;
  closeOperationWorkbench(): void;
  getOperationState(): OperationDebugState;
  getOperationHud(): OperationHudState;
  setOperationInput(input: Partial<OperationFrameInput> & { abilityPressed?: AbilityId | null }): void;
  loadOperationWeapon(weaponId: string): boolean;
}

declare global {
  interface Window {
    __GRIPTAPE__?: GriptapeDebugApi;
  }
}
