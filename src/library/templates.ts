import type { AssetManifest, CharacterAsset, EnvironmentAsset, VisualAsset } from "../assets/types.js";
import type { AnimationInstruction, CameraInstruction, VfxInstruction } from "../schema/types.js";

export const CHARACTER_TEMPLATES: readonly CharacterAsset[] = [
  {
    id: "char_narrator_01",
    name: "Raka (Host Sains)",
    visualDescription: "Karakter host edukasi gaya komik 2.5D dengan jaket teal dan ekspresi antusias.",
    referenceImages: [
      "assets/visuals/char_narrator_neutral.svg",
      "assets/visuals/char_narrator_excited.svg",
    ],
    variants: [
      { id: "neutral", label: "Pose Netral", assetId: "vis_char_narrator_neutral" },
      { id: "excited", label: "Pose Antusias", assetId: "vis_char_narrator_excited" },
    ],
    animationPresets: ["breathe", "anticipation_pop", "secondary_bob"],
    defaultLayerConfig: { anchor: "bottom_center", depth: -1.6, defaultScale: 1.0 },
  },
  {
    id: "char_scientist_01",
    name: "Dr. Sari (Peneliti)",
    visualDescription: "Karakter peneliti berkacamata dengan jas lab putih untuk segmen analisis ilmiah.",
    referenceImages: ["assets/visuals/char_scientist_neutral.svg"],
    variants: [{ id: "neutral", label: "Pose Penjelasan", assetId: "vis_char_scientist_neutral" }],
    animationPresets: ["breathe", "follow_through", "secondary_bob"],
    defaultLayerConfig: { anchor: "bottom_center", depth: -1.6, defaultScale: 1.0 },
  },
  {
    id: "char_skeptic_01",
    name: "Budi (Penanya Kritis)",
    visualDescription: "Karakter penonton kritis berjaket ungu untuk memancing pertanyaan hook.",
    referenceImages: ["assets/visuals/char_skeptic_neutral.svg"],
    variants: [{ id: "neutral", label: "Pose Bertanya", assetId: "vis_char_skeptic_neutral" }],
    animationPresets: ["squash_stretch", "anticipation_pop", "overlapping_sway"],
    defaultLayerConfig: { anchor: "bottom_center", depth: -1.6, defaultScale: 1.0 },
  },
] as const;

export const ENVIRONMENT_TEMPLATES: readonly EnvironmentAsset[] = [
  {
    id: "env_jakarta_rooftop_01",
    name: "Atap Gedung Kota Senja",
    backgroundAssetId: "vis_bg_city_dusk",
    lighting: {
      ambientColor: "#3a4566",
      ambientIntensity: 0.65,
      keyLightColor: "#ff9f5a",
      keyLightIntensity: 1.25,
    },
    propAssetIds: ["vis_mg_skyline_silhouette"],
    atmosphere: { fogColor: "#1d2438", fogDensity: 0.025 },
    cameraDefaults: { preset: "slow_push_in", fov: 42 },
  },
  {
    id: "env_futuristic_lab_01",
    name: "Studio Sains Futuristik",
    backgroundAssetId: "vis_bg_cyber_lab",
    lighting: {
      ambientColor: "#1b2a4a",
      ambientIntensity: 0.7,
      keyLightColor: "#00f5d4",
      keyLightIntensity: 1.3,
    },
    propAssetIds: [],
    atmosphere: { fogColor: "#0c1430", fogDensity: 0.03 },
    cameraDefaults: { preset: "orbit", fov: 44 },
  },
  {
    id: "env_data_grid_01",
    name: "Ruang Data Minimalis 3D",
    backgroundAssetId: "vis_bg_data_grid",
    lighting: {
      ambientColor: "#334155",
      ambientIntensity: 0.75,
      keyLightColor: "#f8fafc",
      keyLightIntensity: 1.15,
    },
    propAssetIds: [],
    atmosphere: { fogColor: "#182130", fogDensity: 0.018 },
    cameraDefaults: { preset: "dolly_in", fov: 40 },
  },
  {
    id: "env_tropical_street_01",
    name: "Langit Tropis Siang",
    backgroundAssetId: "vis_bg_tropical_day",
    lighting: {
      ambientColor: "#7dd3fc",
      ambientIntensity: 0.85,
      keyLightColor: "#fde047",
      keyLightIntensity: 1.35,
    },
    propAssetIds: ["vis_mg_skyline_silhouette"],
    atmosphere: { fogColor: "#bae6fd", fogDensity: 0.012 },
    cameraDefaults: { preset: "parallax_move", fov: 42 },
  },
] as const;

export const VISUAL_LIBRARY_ASSETS: readonly VisualAsset[] = [
  {
    id: "vis_bg_city_dusk",
    kind: "background",
    path: "assets/visuals/bg_city_dusk.svg",
    width: 1080,
    height: 1920,
    fallbackColor: "#1e2436",
    tags: ["sky", "dusk", "urban"],
  },
  {
    id: "vis_bg_cyber_lab",
    kind: "background",
    path: "assets/visuals/bg_cyber_lab.svg",
    width: 1080,
    height: 1920,
    fallbackColor: "#0c1430",
    tags: ["cyber", "tech", "lab"],
  },
  {
    id: "vis_bg_data_grid",
    kind: "background",
    path: "assets/visuals/bg_data_grid.svg",
    width: 1080,
    height: 1920,
    fallbackColor: "#111827",
    tags: ["data", "minimal", "studio"],
  },
  {
    id: "vis_bg_tropical_day",
    kind: "background",
    path: "assets/visuals/bg_tropical_day.svg",
    width: 1080,
    height: 1920,
    fallbackColor: "#38bdf8",
    tags: ["tropical", "day", "solar"],
  },
  {
    id: "vis_mg_skyline_silhouette",
    kind: "prop",
    path: "assets/visuals/mg_skyline_silhouette.svg",
    width: 1080,
    height: 960,
    fallbackColor: "#141b2d",
    tags: ["skyline", "midground"],
  },
  {
    id: "vis_char_narrator_neutral",
    kind: "image",
    path: "assets/visuals/char_narrator_neutral.svg",
    width: 512,
    height: 768,
    fallbackColor: "#2a9d8f",
    tags: ["character", "host"],
  },
  {
    id: "vis_char_narrator_excited",
    kind: "image",
    path: "assets/visuals/char_narrator_excited.svg",
    width: 512,
    height: 768,
    fallbackColor: "#e76f51",
    tags: ["character", "host", "excited"],
  },
  {
    id: "vis_char_scientist_neutral",
    kind: "image",
    path: "assets/visuals/char_scientist_neutral.svg",
    width: 512,
    height: 768,
    fallbackColor: "#457b9d",
    tags: ["character", "scientist"],
  },
  {
    id: "vis_char_skeptic_neutral",
    kind: "image",
    path: "assets/visuals/char_skeptic_neutral.svg",
    width: 512,
    height: 768,
    fallbackColor: "#5e60ce",
    tags: ["character", "skeptic"],
  },
  {
    id: "vis_fg_heat_badge",
    kind: "vfx",
    path: "assets/visuals/fg_heat_badge_optional.png",
    width: 512,
    height: 256,
    fallbackColor: "#e76f51",
    tags: ["hud", "demo-fallback"],
  },
] as const;

export interface CinematographyProfile {
  readonly id: string;
  readonly description: string;
  readonly camera: CameraInstruction;
  readonly primaryAnimations: AnimationInstruction[];
  readonly defaultVfx: VfxInstruction[];
}

export const CINEMATOGRAPHY_PROFILES: Record<string, CinematographyProfile> = {
  hook_punch: {
    id: "hook_punch",
    description: "Energetic opening push-in with anticipation pop and impact flash.",
    camera: {
      preset: "fast_push_in",
      startPosition: { x: 0, y: 0, z: 5.4 },
      intensity: 0.75,
      easing: "ease_out_cubic",
    },
    primaryAnimations: [
      { preset: "anticipation_pop", startSec: 0, durationSec: 0.9, intensity: 0.95 },
      { preset: "breathe", intensity: 0.65 },
    ],
    defaultVfx: [
      { type: "flash", intensity: 0.65, startSec: 0.1, durationSec: 0.3, color: "#ffffff" },
      { type: "dust", intensity: 0.45 },
    ],
  },
  explainer_steady: {
    id: "explainer_steady",
    description: "Smooth 2.5D parallax move keeping narration comfortable to follow.",
    camera: {
      preset: "parallax_move",
      startPosition: { x: -0.3, y: 0, z: 5.2 },
      intensity: 0.7,
      easing: "ease_in_out",
      direction: "right",
    },
    primaryAnimations: [
      { preset: "slide_in", startSec: 0, durationSec: 0.8, intensity: 0.8 },
      { preset: "breathe", intensity: 0.6 },
    ],
    defaultVfx: [{ type: "atmospheric", intensity: 0.35 }],
  },
  dramatic_reveal: {
    id: "dramatic_reveal",
    description: "Low-to-high reveal unveiling a key visual or 3D concept.",
    camera: {
      preset: "reveal",
      startPosition: { x: -0.25, y: -0.6, z: 4.8 },
      intensity: 0.85,
      easing: "ease_out_cubic",
    },
    primaryAnimations: [
      { preset: "follow_through", startSec: 0, durationSec: 1.2, intensity: 0.75 },
    ],
    defaultVfx: [
      { type: "light_rays", intensity: 0.6 },
      { type: "glow", intensity: 0.5 },
    ],
  },
  orbit_showcase: {
    id: "orbit_showcase",
    description: "3D orbital inspection around data bars or architectural props.",
    camera: {
      preset: "orbit",
      startPosition: { x: -0.8, y: 0.5, z: 5.4 },
      focusTarget: { x: 0, y: 0, z: -3.0 },
      intensity: 0.85,
      easing: "ease_in_out",
    },
    primaryAnimations: [{ preset: "float", intensity: 0.8 }],
    defaultVfx: [
      { type: "fog", intensity: 0.45 },
      { type: "sparks", intensity: 0.55 },
    ],
  },
  kinetic_bridge: {
    id: "kinetic_bridge",
    description: "High-tempo whip pan with speed lines and radial motion blur.",
    camera: {
      preset: "whip_pan",
      startPosition: { x: -0.45, y: 0, z: 5.0 },
      intensity: 0.85,
      direction: "right",
    },
    primaryAnimations: [{ preset: "fade_in", startSec: 0, durationSec: 0.35 }],
    defaultVfx: [
      { type: "speed_lines", intensity: 0.8, color: "#ffffff" },
      { type: "motion_blur", intensity: 0.55 },
      { type: "particles", intensity: 0.5 },
    ],
  },
  documentary_handheld: {
    id: "documentary_handheld",
    description: "Subtle organic handheld drift for storytelling beats.",
    camera: {
      preset: "handheld",
      startPosition: { x: 0, y: 0, z: 5.0 },
      intensity: 0.65,
    },
    primaryAnimations: [{ preset: "secondary_bob", intensity: 0.6 }],
    defaultVfx: [{ type: "dust", intensity: 0.4 }],
  },
};

export function buildLibraryAssetManifest(): AssetManifest {
  return {
    version: "1.1.0",
    characters: CHARACTER_TEMPLATES.map((c) => structuredClone(c)),
    environments: ENVIRONMENT_TEMPLATES.map((e) => structuredClone(e)),
    visuals: VISUAL_LIBRARY_ASSETS.map((v) => structuredClone(v)),
  };
}

export function getEnvironmentTemplate(id: string): EnvironmentAsset {
  const env = ENVIRONMENT_TEMPLATES.find((e) => e.id === id);
  if (!env) {
    throw new Error(`Unknown environment template "${id}".`);
  }
  return env;
}
