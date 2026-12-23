import type { ProductionSpec, SceneSpec, TransitionSpec } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";
import { getStylePack } from "./stylePacks.js";
import { CINEMATOGRAPHY_PROFILES, getEnvironmentTemplate } from "./templates.js";

function assertIntegerDuration(durationSec: number, sceneId: string): number {
  if (!Number.isInteger(durationSec) || durationSec <= 0) {
    throw new Error(`Scene template "${sceneId}" requires a positive integer durationSec (got ${durationSec}).`);
  }
  return durationSec;
}

export function createHookCharacterScene(options: {
  id: string;
  durationSec: number;
  narrativePurpose: string;
  headlineText: string;
  characterId?: string;
  variant?: string;
  environmentId?: string;
  profileId?: keyof typeof CINEMATOGRAPHY_PROFILES;
  transitionOut?: TransitionSpec;
}): SceneSpec {
  const durationSec = assertIntegerDuration(options.durationSec, options.id);
  const env = getEnvironmentTemplate(options.environmentId ?? "env_jakarta_rooftop_01");
  const profile = CINEMATOGRAPHY_PROFILES[options.profileId ?? "hook_punch"]!;
  const characterId = options.characterId ?? "char_narrator_01";

  const layers: SceneSpec["layers"] = [
    {
      id: `${options.id}_bg`,
      kind: "background",
      assetId: env.backgroundAssetId ?? "vis_bg_city_dusk",
      depth: -9,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      opacity: 1,
      anchor: "center",
    },
  ];

  if (env.propAssetIds[0]) {
    layers.push({
      id: `${options.id}_midground`,
      kind: "midground",
      assetId: env.propAssetIds[0],
      depth: -5,
      position: { x: 0, y: -1.4, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1.12, y: 1.12, z: 1 },
      opacity: 1,
      anchor: "bottom_center",
      animations: [{ preset: "drift", intensity: 0.45 }],
    });
  }

  layers.push(
    {
      id: `${options.id}_char`,
      kind: "character",
      characterId,
      variant: options.variant ?? "neutral",
      depth: -1.6,
      position: { x: 0, y: -1.5, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      opacity: 1,
      anchor: "bottom_center",
      animations: structuredClone(profile.primaryAnimations),
    },
    {
      id: `${options.id}_headline`,
      kind: "text",
      text: options.headlineText,
      depth: 0.25,
      position: { x: 0, y: 1.55, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      opacity: 1,
      anchor: "top_center",
      animations: [{ preset: "fade_in", startSec: 0, durationSec: 0.45, easing: "ease_out" }],
    },
  );

  return {
    id: options.id,
    durationSec,
    narrativePurpose: options.narrativePurpose,
    compositionMode: "2.5d",
    environmentId: env.id,
    characterIds: [characterId],
    layers,
    camera: structuredClone(profile.camera),
    vfx: structuredClone(profile.defaultVfx),
    transitionOut: options.transitionOut ?? { type: "crossfade", durationFrames: 10 },
  };
}

export function createExplainer3DComparisonScene(options: {
  id: string;
  durationSec: number;
  narrativePurpose: string;
  headlineText: string;
  leftHeight: number;
  rightHeight: number;
  leftColor?: string;
  rightColor?: string;
  environmentId?: string;
  transitionOut?: TransitionSpec;
}): SceneSpec {
  const durationSec = assertIntegerDuration(options.durationSec, options.id);
  const env = getEnvironmentTemplate(options.environmentId ?? "env_data_grid_01");
  const profile = CINEMATOGRAPHY_PROFILES.orbit_showcase!;

  return {
    id: options.id,
    durationSec,
    narrativePurpose: options.narrativePurpose,
    compositionMode: "hybrid",
    environmentId: env.id,
    layers: [
      {
        id: `${options.id}_bg`,
        kind: "background",
        assetId: env.backgroundAssetId ?? "vis_bg_data_grid",
        depth: -10,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 0.95,
        anchor: "center",
      },
      {
        id: `${options.id}_title`,
        kind: "text",
        text: options.headlineText,
        depth: 0.25,
        position: { x: 0, y: 1.55, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "top_center",
        animations: [{ preset: "fade_in", startSec: 0, durationSec: 0.4 }],
      },
    ],
    objects3d: [
      {
        id: `${options.id}_floor`,
        primitive: "plane",
        position: { x: 0, y: -1.6, z: -3 },
        rotation: { x: -1.5708, y: 0, z: 0 },
        scale: { x: 12, y: 12, z: 1 },
        color: "#1e293b",
        receiveShadow: true,
      },
      {
        id: `${options.id}_bar_left`,
        primitive: "box",
        position: { x: -0.95, y: -1.6 + options.leftHeight / 2, z: -3 },
        rotation: { x: 0, y: 0.25, z: 0 },
        scale: { x: 0.9, y: Math.max(0.4, options.leftHeight), z: 0.9 },
        color: options.leftColor ?? "#e76f51",
        castShadow: true,
        receiveShadow: true,
        animations: [{ preset: "secondary_bob", intensity: 0.35 }],
      },
      {
        id: `${options.id}_bar_right`,
        primitive: "box",
        position: { x: 0.95, y: -1.6 + options.rightHeight / 2, z: -3 },
        rotation: { x: 0, y: -0.25, z: 0 },
        scale: { x: 0.9, y: Math.max(0.4, options.rightHeight), z: 0.9 },
        color: options.rightColor ?? "#10b981",
        castShadow: true,
        receiveShadow: true,
        animations: [{ preset: "secondary_bob", intensity: 0.45 }],
      },
    ],
    camera: structuredClone(profile.camera),
    vfx: structuredClone(profile.defaultVfx),
    transitionOut: options.transitionOut ?? { type: "cut", durationFrames: 0 },
  };
}

export function createHybridStatCalloutScene(options: {
  id: string;
  durationSec: number;
  narrativePurpose: string;
  statHeadline: string;
  characterId?: string;
  environmentId?: string;
  accentColor?: string;
  transitionOut?: TransitionSpec;
}): SceneSpec {
  const durationSec = assertIntegerDuration(options.durationSec, options.id);
  const env = getEnvironmentTemplate(options.environmentId ?? "env_futuristic_lab_01");
  const characterId = options.characterId ?? "char_scientist_01";
  const accent = options.accentColor ?? "#00f5d4";

  return {
    id: options.id,
    durationSec,
    narrativePurpose: options.narrativePurpose,
    compositionMode: "hybrid",
    environmentId: env.id,
    characterIds: [characterId],
    layers: [
      {
        id: `${options.id}_bg`,
        kind: "background",
        assetId: env.backgroundAssetId ?? "vis_bg_cyber_lab",
        depth: -10,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 0.95,
        anchor: "center",
      },
      {
        id: `${options.id}_char`,
        kind: "character",
        characterId,
        depth: -1.3,
        position: { x: 0, y: -1.5, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 0.95, y: 0.95, z: 1 },
        opacity: 1,
        anchor: "bottom_center",
        animations: [
          { preset: "squash_stretch", intensity: 0.6 },
          { preset: "follow_through", startSec: 0, durationSec: 1.0, intensity: 0.7 },
        ],
      },
      {
        id: `${options.id}_stat`,
        kind: "text",
        text: options.statHeadline,
        depth: 0.25,
        position: { x: 0, y: 1.55, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "top_center",
        animations: [{ preset: "fade_in", startSec: 0, durationSec: 0.45 }],
      },
    ],
    objects3d: [
      {
        id: `${options.id}_orb`,
        primitive: "sphere",
        position: { x: 0, y: 0.4, z: -3.4 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1.5, y: 1.5, z: 1.5 },
        color: accent,
        castShadow: true,
        animations: [{ preset: "float", intensity: 0.9 }],
      },
    ],
    camera: {
      preset: "dolly_in",
      startPosition: { x: 0, y: 0.1, z: 5.3 },
      intensity: 0.75,
      easing: "ease_out_cubic",
    },
    vfx: [
      { type: "impact", intensity: 0.85, startSec: 0.15, durationSec: 0.55, color: accent },
      { type: "glow", intensity: 0.55, color: accent },
      { type: "camera_shake", intensity: 0.45, startSec: 0.15, durationSec: 0.6 },
    ],
    transitionOut: options.transitionOut ?? { type: "crossfade", durationFrames: 10 },
  };
}

export function createDramaticRevealScene(options: {
  id: string;
  durationSec: number;
  narrativePurpose: string;
  headlineText: string;
  environmentId?: string;
  primaryColor?: string;
  transitionOut?: TransitionSpec;
}): SceneSpec {
  const durationSec = assertIntegerDuration(options.durationSec, options.id);
  const env = getEnvironmentTemplate(options.environmentId ?? "env_tropical_street_01");
  const profile = CINEMATOGRAPHY_PROFILES.dramatic_reveal!;

  return {
    id: options.id,
    durationSec,
    narrativePurpose: options.narrativePurpose,
    compositionMode: "hybrid",
    environmentId: env.id,
    layers: [
      {
        id: `${options.id}_bg`,
        kind: "background",
        assetId: env.backgroundAssetId ?? "vis_bg_tropical_day",
        depth: -10,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "center",
      },
      {
        id: `${options.id}_title`,
        kind: "text",
        text: options.headlineText,
        depth: 0.25,
        position: { x: 0, y: 1.55, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "top_center",
        animations: [{ preset: "fade_in", startSec: 0.2, durationSec: 0.6 }],
      },
    ],
    objects3d: [
      {
        id: `${options.id}_monument`,
        primitive: "cylinder",
        position: { x: 0, y: -0.2, z: -3.2 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1.2, y: 2.8, z: 1.2 },
        color: options.primaryColor ?? "#f59e0b",
        castShadow: true,
        receiveShadow: true,
        animations: [{ preset: "float", intensity: 0.5 }],
      },
    ],
    camera: structuredClone(profile.camera),
    vfx: structuredClone(profile.defaultVfx),
    transitionOut: options.transitionOut ?? { type: "crossfade", durationFrames: 12 },
  };
}

export function createKineticTransitionBeatScene(options: {
  id: string;
  durationSec: number;
  narrativePurpose: string;
  punchText: string;
  environmentId?: string;
  transitionOut?: TransitionSpec;
}): SceneSpec {
  const durationSec = assertIntegerDuration(options.durationSec, options.id);
  const env = getEnvironmentTemplate(options.environmentId ?? "env_futuristic_lab_01");
  const profile = CINEMATOGRAPHY_PROFILES.kinetic_bridge!;

  return {
    id: options.id,
    durationSec,
    narrativePurpose: options.narrativePurpose,
    compositionMode: "2.5d",
    environmentId: env.id,
    layers: [
      {
        id: `${options.id}_bg`,
        kind: "background",
        assetId: env.backgroundAssetId ?? "vis_bg_cyber_lab",
        depth: -8,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "center",
      },
      {
        id: `${options.id}_punch`,
        kind: "text",
        text: options.punchText,
        depth: 0.2,
        position: { x: 0, y: 0.1, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1.05, y: 1.05, z: 1 },
        opacity: 1,
        anchor: "center",
        animations: [{ preset: "anticipation_pop", startSec: 0, durationSec: 0.65, intensity: 0.9 }],
      },
    ],
    camera: structuredClone(profile.camera),
    vfx: structuredClone(profile.defaultVfx),
    transitionOut: options.transitionOut ?? { type: "whip_pan", durationFrames: 8 },
  };
}

export function createOutroCtaScene(options: {
  id: string;
  durationSec: number;
  narrativePurpose: string;
  ctaText: string;
  characterId?: string;
  environmentId?: string;
}): SceneSpec {
  const durationSec = assertIntegerDuration(options.durationSec, options.id);
  const env = getEnvironmentTemplate(options.environmentId ?? "env_jakarta_rooftop_01");
  const characterId = options.characterId ?? "char_narrator_01";

  return {
    id: options.id,
    durationSec,
    narrativePurpose: options.narrativePurpose,
    compositionMode: "2.5d",
    environmentId: env.id,
    characterIds: [characterId],
    layers: [
      {
        id: `${options.id}_bg`,
        kind: "background",
        assetId: env.backgroundAssetId ?? "vis_bg_city_dusk",
        depth: -9,
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "center",
      },
      {
        id: `${options.id}_char`,
        kind: "character",
        characterId,
        variant: "excited",
        depth: -1.5,
        position: { x: 0, y: -1.5, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "bottom_center",
        animations: [
          { preset: "breathe", intensity: 0.8 },
          { preset: "secondary_bob", intensity: 0.5 },
        ],
      },
      {
        id: `${options.id}_cta`,
        kind: "text",
        text: options.ctaText,
        depth: 0.25,
        position: { x: 0, y: 1.55, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        opacity: 1,
        anchor: "top_center",
        animations: [{ preset: "fade_in", startSec: 0, durationSec: 0.5 }],
      },
    ],
    camera: {
      preset: "pull_out",
      startPosition: { x: 0, y: 0, z: 4.6 },
      intensity: 0.65,
      easing: "ease_out_cubic",
    },
    vfx: [
      { type: "glow", intensity: 0.45 },
      { type: "dust", intensity: 0.4 },
    ],
  };
}

export function assembleProductionFromTemplates(options: {
  projectId: string;
  title: string;
  description?: string;
  language?: string;
  seed: number;
  stylePackId: string;
  voiceoverScript?: string;
  voiceId?: string;
  scenes: SceneSpec[];
  renderMode?: "preview" | "production";
}): ProductionSpec {
  const pack = getStylePack(options.stylePackId);

  const spec: ProductionSpec = {
    schemaVersion: "1.0.0",
    project: {
      id: options.projectId,
      title: options.title,
      language: options.language ?? "id-ID",
      description: options.description,
      seed: options.seed,
    },
    video: {
      width: 1080,
      height: 1920,
      fps: 30,
      aspectRatio: "9:16",
      format: "mp4",
      videoCodec: "h264",
      audioCodec: "aac",
    },
    style: structuredClone(pack.style),
    assetManifestPath: "assets/manifest.json",
    audio: {
      ...(options.voiceoverScript
        ? {
            voiceover: {
              provider: "gemini-tts",
              voiceId: options.voiceId ?? "Kore",
              scriptText: options.voiceoverScript,
            },
          }
        : {}),
      ducking: { enabled: true, thresholdDb: -24, ratio: 6, reductionDb: -10 },
      normalization: { enabled: true, targetLufs: -14, truePeakDb: -1.5 },
    },
    subtitles: {
      enabled: true,
      language: options.language ?? "id-ID",
      stylePreset: pack.subtitlePreset,
      maxCharsPerLine: 22,
      position: "bottom",
    },
    render: {
      mode: options.renderMode ?? "production",
      frameSink: "ffmpeg_pipe",
      outputPath: `projects/${options.projectId}/renders/final.mp4`,
      tempDir: `.tmp/${options.projectId}`,
      deterministic: true,
      resolutionScale: 1,
    },
    scenes: options.scenes,
  };

  const validation = validateProductionSpec(spec);
  if (!validation.valid || !validation.data) {
    throw new Error(
      `Assembled template spec is invalid: ${validation.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
    );
  }
  return validation.data;
}
