import type { AnimationPreset, CameraPreset, LayerAnchor } from "../schema/types.js";

export type VisualAssetKind =
  | "image"
  | "texture"
  | "model_3d"
  | "background"
  | "prop"
  | "particle"
  | "vfx"
  | "audio";

export type AssetLoadState = "idle" | "loading" | "loaded" | "fallback" | "error";

export interface CharacterVariant {
  id: string;
  label: string;
  assetId: string;
}

export interface CharacterAsset {
  id: string;
  name: string;
  visualDescription: string;
  referenceImages: string[];
  variants: CharacterVariant[];
  animationPresets: AnimationPreset[];
  defaultLayerConfig: {
    anchor: LayerAnchor;
    depth: number;
    defaultScale: number;
  };
}

export interface EnvironmentAsset {
  id: string;
  name: string;
  backgroundAssetId?: string;
  lighting: {
    ambientColor: string;
    ambientIntensity: number;
    keyLightColor: string;
    keyLightIntensity: number;
  };
  propAssetIds: string[];
  atmosphere?: {
    fogColor?: string;
    fogDensity?: number;
  };
  cameraDefaults: {
    preset: CameraPreset;
    fov: number;
  };
}

export interface VisualAsset {
  id: string;
  kind: VisualAssetKind;
  path: string;
  width?: number;
  height?: number;
  fallbackColor?: string;
  tags?: string[];
}

export interface AssetManifest {
  version: string;
  characters: CharacterAsset[];
  environments: EnvironmentAsset[];
  visuals: VisualAsset[];
}

export interface FallbackDescriptor {
  kind: "solid_color" | "placeholder_character" | "placeholder_environment";
  color: string;
  label: string;
  reason: string;
}

export interface ResolvedAsset<T> {
  id: string;
  state: AssetLoadState;
  isFallback: boolean;
  resolvedPath?: string;
  asset?: T;
  fallback?: FallbackDescriptor;
  warning?: string;
}

export interface AssetAuditEntry {
  category: "character" | "environment" | "visual";
  id: string;
  referencedBy: string;
  state: AssetLoadState;
  isFallback: boolean;
  message?: string;
}

export interface AssetAuditReport {
  totalReferences: number;
  loadedCount: number;
  fallbackCount: number;
  entries: AssetAuditEntry[];
}
