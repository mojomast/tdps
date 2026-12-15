/**
 * GRIPTAPE — audio module public exports.
 *
 * The Game/orchestrator only needs `AudioSystem` and its `AudioPort` methods.
 * Engines, track data and pure helpers are exported for tests, tooling and
 * advanced integration (e.g. UI track lists reading `TRACKS`).
 */
export { AudioSystem, AUTO_SUBSCRIBED_EVENTS, MANUAL_ONLY_CUES } from './AudioSystem';

export { SfxEngine } from './SfxEngine';

export {
  AmbienceEngine,
  AMBIENCE_LAYERS,
  DISTRICT_AMBIENCE_MIX,
  DISTRICT_ONE_SHOT_RULES,
  type AmbienceLayer,
  type AmbienceOneShotKind,
  type AmbienceOneShotRule,
} from './AmbienceEngine';

export { MusicEngine, type MusicEngineOptions } from './MusicEngine';

export {
  TRACKS,
  TRACK_IDS,
  STEP_RESOLUTION,
  buildStepIndex,
  getTrackById,
  getTrackIndexById,
  nextLoopStep,
  stepDuration,
  swingOffset,
  trackDurationSeconds,
  type BassEvent,
  type BassTone,
  type ChordEvent,
  type ChordTone,
  type DrumEvent,
  type DrumKind,
  type DrumKitStyle,
  type LeadEvent,
  type LeadTone,
  type MusicTrackDefinition,
  type StepBucket,
  type StepIndex,
  type TrackMix,
  type TrackPattern,
} from './tracks';

export {
  SILENCE,
  applyAmpEnv,
  clamp,
  createNoiseBuffers,
  createReverbBuffer,
  createRng,
  fillNoise,
  getDistortionCurve,
  lerp,
  midiToFreq,
  noteToMidi,
  type AmpEnv,
  type FilterSpec,
  type NoiseBuffers,
  type NoiseBurstSpec,
  type NoiseColor,
  type ToneSpec,
} from './synth';
