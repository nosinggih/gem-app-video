export const CURRENT_SCHEMA_VERSION = "1.0.0" as const;

export const SUPPORTED_SCHEMA_VERSIONS = [CURRENT_SCHEMA_VERSION] as const;
export type SchemaVersion = (typeof SUPPORTED_SCHEMA_VERSIONS)[number];

export const COMPOSITION_MODES = ["2.5d", "3d", "hybrid"] as const;
export type CompositionMode = (typeof COMPOSITION_MODES)[number];

export const LAYER_KINDS = [
  "background",
  "midground",
  "foreground",
  "character",
  "atmosphere",
  "particle",
  "text",
  "prop",
] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];

export const LAYER_ANCHORS = [
  "center",
  "top_left",
  "top_center",
  "top_right",
  "center_left",
  "center_right",
  "bottom_left",
  "bottom_center",
  "bottom_right",
] as const;
export type LayerAnchor = (typeof LAYER_ANCHORS)[number];

export const CAMERA_PRESETS = [
  "static",
  "slow_push_in",
  "fast_push_in",
  "pull_out",
  "pan_left",
  "pan_right",
  "tilt_up",
  "tilt_down",
  "tracking",
  "orbit",
  "parallax_move",
  "dolly_in",
  "dolly_out",
  "reveal",
  "whip_pan",
  "handheld",
] as const;
export type CameraPreset = (typeof CAMERA_PRESETS)[number];

export const EASING_TYPES = [
  "linear",
  "ease_in",
  "ease_out",
  "ease_in_out",
  "ease_in_cubic",
  "ease_out_cubic",
  "ease_in_out_cubic",
  "ease_out_back",
  "spring",
  "bounce",
] as const;
export type EasingType = (typeof EASING_TYPES)[number];

export const ANIMATION_PRESETS = [
  "none",
  "fade_in",
  "fade_out",
  "slide_in",
  "float",
  "breathe",
  "anticipation_pop",
  "squash_stretch",
  "follow_through",
  "overlapping_sway",
  "secondary_bob",
  "drift",
] as const;
export type AnimationPreset = (typeof ANIMATION_PRESETS)[number];

export const ANIMATION_TARGETS = [
  "position",
  "rotation",
  "scale",
  "opacity",
  "camera",
  "character",
  "particle",
] as const;
export type AnimationTarget = (typeof ANIMATION_TARGETS)[number];

export const VFX_TYPES = [
  "particles",
  "dust",
  "smoke",
  "fog",
  "glow",
  "light_rays",
  "motion_blur",
  "camera_shake",
  "impact",
  "flash",
  "sparks",
  "screen_distortion",
  "speed_lines",
  "atmospheric",
] as const;
export type VfxType = (typeof VFX_TYPES)[number];

export const TRANSITION_TYPES = [
  "cut",
  "crossfade",
  "dip_to_black",
  "whip_pan",
  "slide_left",
  "slide_right",
] as const;
export type TransitionType = (typeof TRANSITION_TYPES)[number];

export const FRAME_SINK_TYPES = ["png_sequence", "ffmpeg_pipe"] as const;
export type FrameSinkType = (typeof FRAME_SINK_TYPES)[number];

export const RENDER_MODES = ["preview", "production"] as const;
export type RenderMode = (typeof RENDER_MODES)[number];

export const ASPECT_RATIOS = ["9:16", "16:9", "1:1"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface ProjectMeta {
  id: string;
  title: string;
  language: string;
  description?: string;
  seed: number;
}

export interface VideoConfig {
  width: number;
  height: number;
  fps: number;
  aspectRatio: AspectRatio;
  format: "mp4";
  videoCodec: "h264";
  audioCodec: "aac";
}

export interface GlobalStyleConfig {
  stylePackId: string;
  palette: {
    background: string;
    primary: string;
    accent: string;
    text: string;
  };
  lightingPreset?: string;
  fogColor?: string;
  fogDensity?: number;
}

export interface AnimationInstruction {
  id?: string;
  preset: AnimationPreset;
  target?: AnimationTarget;
  startSec?: number;
  durationSec?: number;
  intensity?: number;
  easing?: EasingType;
  phaseOffset?: number;
  params?: Record<string, number | string | boolean>;
}

export interface LayerSpec {
  id: string;
  kind: LayerKind;
  assetId?: string;
  characterId?: string;
  variant?: string;
  text?: string;
  depth: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  opacity: number;
  anchor: LayerAnchor;
  parentId?: string;
  visible?: boolean;
  animations?: AnimationInstruction[];
}

export interface Object3DSpec {
  id: string;
  assetId?: string;
  primitive?: "box" | "sphere" | "plane" | "cylinder" | "cone";
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  color?: string;
  castShadow?: boolean;
  receiveShadow?: boolean;
  animations?: AnimationInstruction[];
}

export interface CameraInstruction {
  preset: CameraPreset;
  durationSec?: number;
  startPosition?: Vec3;
  endPosition?: Vec3;
  intensity?: number;
  easing?: EasingType;
  focusTarget?: Vec3;
  rotation?: Vec3;
  zoom?: number;
  direction?: "left" | "right" | "up" | "down" | "in" | "out";
}

export interface VfxInstruction {
  id?: string;
  type: VfxType;
  intensity: number;
  color?: string;
  startSec?: number;
  durationSec?: number;
  params?: Record<string, number | string | boolean>;
}

export interface SceneAudioSyncRef {
  segmentIds?: string[];
  beatTimestampSec?: number;
  lockDuration?: boolean;
  minDurationSec?: number;
  maxDurationSec?: number;
}

export interface TransitionSpec {
  type: TransitionType;
  durationFrames?: number;
}

export interface SceneSpec {
  id: string;
  durationSec: number;
  narrativePurpose: string;
  visualDescription?: string;
  compositionMode: CompositionMode;
  environmentId?: string;
  characterIds?: string[];
  layers: LayerSpec[];
  objects3d?: Object3DSpec[];
  camera: CameraInstruction;
  vfx?: VfxInstruction[];
  audioSync?: SceneAudioSyncRef;
  transitionOut?: TransitionSpec;
}

export interface AudioConfig {
  voiceover?: {
    provider: string;
    voiceId?: string;
    scriptText?: string;
    audioAssetId?: string;
    transcriptPath?: string;
    timestampsPath?: string;
  };
  bgm?: {
    assetId: string;
    volumeDb?: number;
    loop?: boolean;
  };
  sfx?: Array<{
    assetId: string;
    sceneId: string;
    offsetSec: number;
    volumeDb?: number;
  }>;
  ducking?: {
    enabled: boolean;
    thresholdDb?: number;
    ratio?: number;
    reductionDb?: number;
  };
  normalization?: {
    enabled: boolean;
    targetLufs?: number;
    truePeakDb?: number;
  };
}

export interface SubtitleConfig {
  enabled: boolean;
  language: string;
  stylePreset: string;
  maxCharsPerLine?: number;
  position?: "bottom" | "center" | "top";
}

export interface RenderConfig {
  mode: RenderMode;
  frameSink: FrameSinkType;
  outputPath: string;
  tempDir: string;
  deterministic: boolean;
  resolutionScale?: number;
}

export interface ProductionSpec {
  schemaVersion: SchemaVersion;
  project: ProjectMeta;
  video: VideoConfig;
  style: GlobalStyleConfig;
  assetManifestPath?: string;
  audio?: AudioConfig;
  subtitles?: SubtitleConfig;
  render: RenderConfig;
  scenes: SceneSpec[];
}

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
  severity: "error" | "warning";
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  data?: ProductionSpec;
}
