import type { AudioClippingReport, NormalizedTranscript } from "../audio/types.js";
import type { ProductionSpec } from "../schema/types.js";

export interface SceneClipInput {
  readonly sceneId: string;
  /** Path to either a rendered scene MP4 or a validated PNG sequence directory. */
  readonly clipPath: string;
  readonly isPngSequence?: boolean;
}

export interface SfxClipInput {
  readonly sceneId: string;
  readonly audioPath: string;
  readonly offsetSec: number;
  readonly volumeDb?: number;
}

export interface ComposeRequest {
  readonly spec: ProductionSpec;
  readonly sceneClips: readonly SceneClipInput[];
  readonly outputMp4Path: string;
  readonly workDir: string;
  readonly voiceoverPath?: string;
  readonly bgmPath?: string;
  readonly sfxClips?: readonly SfxClipInput[];
  readonly transcript?: NormalizedTranscript;
  readonly extractQaFrames?: boolean;
}

export interface FinalMediaValidation {
  readonly outputPath: string;
  readonly fileSizeBytes: number;
  readonly videoCodec: string;
  readonly videoPixFmt: string;
  readonly width: number;
  readonly height: number;
  readonly fps: string;
  readonly videoDurationSec: number;
  readonly audioCodec: string;
  readonly audioSampleRate: number;
  readonly audioChannels: number;
  readonly audioDurationSec: number;
  readonly avDurationDeltaSec: number;
  readonly clipping: AudioClippingReport;
  readonly valid: boolean;
  readonly issues: string[];
}

export interface CompositionReport {
  readonly backend: string;
  readonly outputMp4Path: string;
  readonly subtitleAssPath?: string;
  readonly subtitleSrtPath?: string;
  readonly sceneCount: number;
  readonly expectedVideoDurationSec: number;
  readonly transitionsApplied: Array<{
    fromSceneId: string;
    toSceneId: string;
    type: string;
    durationSec: number;
    offsetSec: number;
  }>;
  readonly audioMix: {
    hasVoiceover: boolean;
    hasBgm: boolean;
    duckingEnabled: boolean;
    sfxCount: number;
    normalizationEnabled: boolean;
  };
  readonly qaFramePaths: string[];
  readonly validation: FinalMediaValidation;
  readonly elapsedMs: number;
}

export interface CompositorBackend {
  readonly name: string;
  compose(request: ComposeRequest): Promise<CompositionReport>;
}
