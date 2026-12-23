import { ConfigError } from "./errors.js";

export type ModelSuitePreset = "balanced" | "quality" | "fast";

export interface TaskModelRouting {
  /** Stage 1: broad topic ideation, episode angles, supporting research. */
  readonly topicResearch: string;
  /** Stage 2: Indonesian creative scriptwriting & narrative pacing styles. */
  readonly scriptDevelopment: string;
  /** Stage 3: fast mapping of script to constrained library IDs & style packs. */
  readonly visualDirection: string;
  /** Stage 6: strict structured scene breakdown, integer timing budgets, template selection. */
  readonly sceneBreakdown: string;
  /** Stage 5: expressive text-to-speech voiceover generation. */
  readonly tts: string;
  /** Stage 5: verbatim speech-to-text word-level timestamp alignment. */
  readonly transcribe: string;
  /** On-demand visual asset / transparent cutout generation. */
  readonly imageAsset: string;
  /** On-demand stereo background music generation. */
  readonly bgmMusic: string;
}

export const MODEL_SUITES: Record<ModelSuitePreset, TaskModelRouting> = {
  /**
   * Recommended default: matches each task to its strongest cost/quality Gemini model.
   */
  balanced: {
    topicResearch: "gemini-4-neon",
    scriptDevelopment: "gemini-4-neon",
    visualDirection: "gemini-helium",
    sceneBreakdown: "gemini-4-carbon",
    tts: "gemini-3.8-flash-tts",
    transcribe: "gemini-transcribe-1",
    imageAsset: "gemini-nano-banana-3",
    bgmMusic: "lyria-4",
  },
  /**
   * Maximum reasoning and creative quality across every planning stage.
   */
  quality: {
    topicResearch: "gemini-4-carbon",
    scriptDevelopment: "gemini-4-neon",
    visualDirection: "gemini-4-neon",
    sceneBreakdown: "gemini-4-carbon",
    tts: "gemini-3.8-flash-tts",
    transcribe: "gemini-transcribe-1",
    imageAsset: "gemini-nano-banana-3",
    bgmMusic: "lyria-4",
  },
  /**
   * Low-latency, token-efficient suite for rapid prototyping and high-volume drafts.
   */
  fast: {
    topicResearch: "gemini-helium",
    scriptDevelopment: "gemini-helium",
    visualDirection: "gemini-3.5-flash-lite",
    sceneBreakdown: "gemini-helium",
    tts: "gemini-3.8-flash-lite-tts",
    transcribe: "gemini-transcribe-1",
    imageAsset: "gemini-nano-banana-2.1",
    bgmMusic: "lyria-3.5",
  },
};

export function isModelSuitePreset(value: string): value is ModelSuitePreset {
  return value === "balanced" || value === "quality" || value === "fast";
}

export function resolveModelRouting(options?: {
  suite?: ModelSuitePreset;
  overrides?: Partial<TaskModelRouting>;
  env?: NodeJS.ProcessEnv;
}): TaskModelRouting {
  const env = options?.env ?? process.env;
  let suite: ModelSuitePreset = options?.suite ?? "balanced";

  if (!options?.suite && env.ENGINE_MODEL_SUITE) {
    if (!isModelSuitePreset(env.ENGINE_MODEL_SUITE)) {
      throw new ConfigError(
        `Invalid ENGINE_MODEL_SUITE "${env.ENGINE_MODEL_SUITE}". Expected balanced | quality | fast.`,
      );
    }
    suite = env.ENGINE_MODEL_SUITE;
  }

  return {
    ...MODEL_SUITES[suite],
    ...options?.overrides,
  };
}
