import { GoogleGenAI } from "@google/genai";
import { EngineError } from "../core/errors.js";
import {
  resolveModelRouting,
  type ModelSuitePreset,
  type TaskModelRouting,
} from "../core/modelRouting.js";
import { listStylePacks } from "../library/stylePacks.js";
import { CHARACTER_TEMPLATES, ENVIRONMENT_TEMPLATES } from "../library/templates.js";
import type {
  AiPlannerBackend,
  EpisodeCandidate,
  SceneBreakdownItem,
  ScriptDevelopmentResult,
  ScriptDraft,
  TopicResearchResult,
  VisualDirectionPlan,
} from "./types.js";

export const DEFAULT_GEMINI_PLANNER_MODEL = "gemini-4-neon" as const;

export interface GeminiPlannerClientLike {
  interactions: {
    create(params: Record<string, unknown>): Promise<{
      output_text?: string | null;
    }>;
  };
}

function extractJsonObject<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch (err) {
    throw new EngineError("SPEC_VALIDATION_FAILED", `AI planner returned invalid JSON: ${candidate.slice(0, 200)}`, {
      cause: err,
    });
  }
}

/**
 * Gemini AI Production Planner using the current @google/genai Interactions API
 * with task-specific model routing (default "balanced" suite:
 *   - Topic Research & Script Development -> gemini-4-neon
 *   - Visual Direction -> gemini-helium
 *   - Scene Breakdown -> gemini-4-carbon
 * ).
 * AI decides creative structure, IDs, scripts, and scene plans — never arbitrary rendering code.
 */
export class GeminiAiPlannerBackend implements AiPlannerBackend {
  public readonly name = "gemini-planner";
  private readonly apiKey?: string;
  private readonly routing: TaskModelRouting;
  private readonly clientFactory?: () => GeminiPlannerClientLike;

  constructor(options?: {
    apiKey?: string;
    /** Optional preset suite ("balanced" | "quality" | "fast"). Defaults to "balanced". */
    suite?: ModelSuitePreset;
    /** Optional per-task model overrides (e.g. { sceneBreakdown: "gemini-4-neon" }). */
    models?: Partial<TaskModelRouting>;
    /** Convenience override applying one model to all planner stages if explicitly passed. */
    model?: string;
    clientFactory?: () => GeminiPlannerClientLike;
  }) {
    this.apiKey = options?.apiKey;
    const singleModelOverrides: Partial<TaskModelRouting> | undefined = options?.model
      ? {
          topicResearch: options.model,
          scriptDevelopment: options.model,
          visualDirection: options.model,
          sceneBreakdown: options.model,
        }
      : undefined;
    this.routing = resolveModelRouting({
      suite: options?.suite,
      overrides: { ...singleModelOverrides, ...options?.models },
    });
    this.clientFactory = options?.clientFactory;
  }

  public getModelRouting(): TaskModelRouting {
    return { ...this.routing };
  }

  private createClient(): GeminiPlannerClientLike {
    if (this.clientFactory) return this.clientFactory();
    const apiKey = this.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new EngineError("CONFIG_ERROR", "GEMINI_API_KEY is required for GeminiAiPlannerBackend.");
    }
    return new GoogleGenAI({ apiKey }) as unknown as GeminiPlannerClientLike;
  }

  private async askJson<T>(model: string, systemInstruction: string, prompt: string): Promise<T> {
    const client = this.createClient();
    const interaction = await client.interactions.create({
      model,
      system_instruction: systemInstruction,
      input: prompt,
      store: false,
    });
    if (!interaction.output_text) {
      throw new EngineError("IO_ERROR", `Gemini planner (${model}) returned empty output_text.`);
    }
    return extractJsonObject<T>(interaction.output_text);
  }

  public async researchTopic(topic: string, language: string): Promise<TopicResearchResult> {
    const sys = `You are a YouTube Shorts creative producer (${language}). Respond ONLY with valid JSON matching { "topic": string, "language": string, "candidates": Array<{ "id": string, "title": string, "synopsis": string, "narrativeAngle": string, "audienceRelevance": string, "supportingResearch": string[] }> }. Generate 3 strong episode candidates.`;
    return this.askJson<TopicResearchResult>(
      this.routing.topicResearch,
      sys,
      `Research YouTube Shorts episode ideas for topic: "${topic}"`,
    );
  }

  public async developScripts(
    episode: EpisodeCandidate,
    language: string,
  ): Promise<ScriptDevelopmentResult> {
    const sys = `You are a YouTube Shorts scriptwriter (${language}). Respond ONLY with valid JSON matching { "episodeId": string, "drafts": Array<{ "styleId": "storytelling"|"fast_fact_hook"|"myth_buster"|"scientific_explainer", "styleLabel": string, "pacingNotes": string, "estimatedDurationSec": integer, "scriptText": string }> }.`;
    return this.askJson<ScriptDevelopmentResult>(
      this.routing.scriptDevelopment,
      sys,
      `Write 3 distinct narrative style drafts (60-90s target) for episode: ${JSON.stringify(episode)}`,
    );
  }

  public async planVisualDirection(
    episode: EpisodeCandidate,
    script: ScriptDraft,
  ): Promise<VisualDirectionPlan> {
    const styleIds = listStylePacks().map((p) => p.id);
    const charIds = CHARACTER_TEMPLATES.map((c) => c.id);
    const envIds = ENVIRONMENT_TEMPLATES.map((e) => e.id);
    const sys = `Choose ONLY from allowed IDs. stylePackId in ${JSON.stringify(styleIds)}, characterIds in ${JSON.stringify(charIds)}, environmentIds in ${JSON.stringify(envIds)}. Respond ONLY with valid JSON matching VisualDirectionPlan.`;
    return this.askJson<VisualDirectionPlan>(
      this.routing.visualDirection,
      sys,
      `Plan visual direction for episode "${episode.title}" and script style "${script.styleId}": ${script.scriptText}`,
    );
  }

  public async planSceneBreakdown(input: {
    episode: EpisodeCandidate;
    script: ScriptDraft;
    visualDirection: VisualDirectionPlan;
    transcript: { durationSec: number; segments: Array<{ segmentId: string; text: string; startSec: number; endSec: number }> };
    targetTotalSec: number;
  }): Promise<SceneBreakdownItem[]> {
    const sys = `Return ONLY a JSON array of SceneBreakdownItem. Every durationSec MUST be a positive integer and their sum MUST equal ${input.targetTotalSec}. Use templateKind in ["hook_character","explainer_3d_comparison","hybrid_stat_callout","dramatic_reveal","kinetic_transition","outro_cta"] and ONLY environmentIds from ${JSON.stringify(input.visualDirection.environmentIds)}.`;
    return this.askJson<SceneBreakdownItem[]>(
      this.routing.sceneBreakdown,
      sys,
      `Break down this voiceover (${input.transcript.durationSec}s, target ${input.targetTotalSec}s) into visual scenes for "${input.episode.title}". Segments: ${JSON.stringify(input.transcript.segments)}`,
    );
  }
}

/**
 * Deterministic, zero-cost Indonesian-first local planner backend for offline
 * testing, dry-runs, and reproducible workflow verification.
 */
export class DeterministicRulePlannerBackend implements AiPlannerBackend {
  public readonly name = "deterministic-local-planner";

  public async researchTopic(topic: string, language: string): Promise<TopicResearchResult> {
    const cleanTopic = topic.trim();
    return {
      topic: cleanTopic,
      language,
      candidates: [
        {
          id: "ep_01_fakta_mengejutkan",
          title: `Rahasia di Balik ${cleanTopic} yang Jarang Disadari`,
          synopsis: `Mengupas mekanisme nyata di balik ${cleanTopic} dengan visual 2.5D dan perbandingan 3D sederhana.`,
          narrativeAngle: "Hook rasa penasaran + pembuktian data visual + solusi praktis.",
          audienceRelevance: "Relevan dengan kehidupan sehari-hari audiens muda Indonesia di kota besar.",
          supportingResearch: [
            `Faktor fisik utama yang memengaruhi ${cleanTopic}.`,
            `Perbandingan skala dampak sebelum dan sesudah intervensi teknologi.`,
            `Contoh penerapan nyata di Asia Tenggara dan Indonesia.`,
          ],
        },
        {
          id: "ep_02_mitos_vs_fakta",
          title: `Mitos vs Fakta: Benarkah ${cleanTopic} Mengubah Masa Depan?`,
          synopsis: `Mematahkan kesalahpahaman populer tentang ${cleanTopic} dalam 60 detik.`,
          narrativeAngle: "Dialog cepat antara penanya kritis dan peneliti.",
          audienceRelevance: "Format mitos vs fakta memiliki retensi tinggi di YouTube Shorts.",
          supportingResearch: [
            `Kesalahpahaman umum seputar ${cleanTopic}.`,
            `Bukti ilmiah terkini yang membantah mitos tersebut.`,
          ],
        },
        {
          id: "ep_03_perbandingan_skala",
          title: `Seberapa Besar Dampak ${cleanTopic}? Visualisasi 3D!`,
          synopsis: `Visualisasi angka perbandingan 3D agar konsep ${cleanTopic} langsung terbayang.`,
          narrativeAngle: "Infografis 3D kinetik dengan tempo cepat.",
          audienceRelevance: "Visual data mudah dipahami tanpa istilah teknis berat.",
          supportingResearch: [
            `Data perbandingan kuantitatif terkait ${cleanTopic}.`,
          ],
        },
      ],
    };
  }

  public async developScripts(
    episode: EpisodeCandidate,
    _language: string,
  ): Promise<ScriptDevelopmentResult> {
    return {
      episodeId: episode.id,
      drafts: [
        {
          styleId: "fast_fact_hook",
          styleLabel: "Hook Fakta Cepat (Retensi Tinggi)",
          pacingNotes: "Buka dengan pertanyaan 3 detik pertama, potong tiap beat 3-5 detik, tutup CTA singkat.",
          estimatedDurationSec: 12,
          scriptText: `Tahukah kamu? ${episode.title}. Banyak orang mengira dampaknya kecil, padahal datanya menunjukkan lonjakan drastis. Dengan pendekatan visual 3D dan inovasi baru, solusinya jauh lebih dekat dari dugaan kita. Menurutmu, apakah ini bisa diterapkan di kotamu?`,
        },
        {
          styleId: "scientific_explainer",
          styleLabel: "Penjelasan Ilmiah Ringkas",
          pacingNotes: "Tempo tenang dengan visual 3D pembanding di tengah.",
          estimatedDurationSec: 15,
          scriptText: `Mari kita bedah ${episode.title} secara ilmiah. Pertama, perhatikan faktor pemicu utamanya. Kedua, bandingkan skala perubahan sebelum dan sesudahnya. Terakhir, lihat bagaimana teknologi modern mempercepat solusinya.`,
        },
        {
          styleId: "myth_buster",
          styleLabel: "Mitos vs Fakta",
          pacingNotes: "Kontras tajam antara karakter penanya dan peneliti.",
          estimatedDurationSec: 12,
          scriptText: `Katanya ${episode.title} cuma teori belaka? Tunggu dulu! Fakta di lapangan membuktikan sebaliknya. Ini alasan ilmiahnya.`,
        },
      ],
    };
  }

  public async planVisualDirection(
    episode: EpisodeCandidate,
    script: ScriptDraft,
  ): Promise<VisualDirectionPlan> {
    const isCyber = /teknologi|ai|energi|masa depan|data/i.test(`${episode.title} ${script.scriptText}`);
    return {
      stylePackId: isCyber ? "style_cyber_explainer_v1" : "style_comic_edutainment_v1",
      primaryCharacterId: "char_narrator_01",
      secondaryCharacterId: script.styleId === "myth_buster" ? "char_skeptic_01" : "char_scientist_01",
      environmentIds: isCyber
        ? ["env_futuristic_lab_01", "env_data_grid_01", "env_jakarta_rooftop_01"]
        : ["env_jakarta_rooftop_01", "env_data_grid_01", "env_tropical_street_01"],
      visualNotes: `Gunakan mode 2.5D untuk hook & outro berkarakter, serta hybrid/3D untuk visualisasi data.`,
      sampleSceneConcepts: [
        {
          title: "Hook Pembuka",
          templateKind: "hook_character",
          description: "Host Raka masuk cepat dengan judul besar dan latar parallax.",
        },
        {
          title: "Perbandingan Data 3D",
          templateKind: "explainer_3d_comparison",
          description: "Dua kolom 3D kontras dengan kamera orbit dan partikel sparks.",
        },
      ],
    };
  }

  public async planSceneBreakdown(input: {
    episode: EpisodeCandidate;
    script: ScriptDraft;
    visualDirection: VisualDirectionPlan;
    transcript: { durationSec: number; segments: Array<{ segmentId: string }> };
    targetTotalSec: number;
  }): Promise<SceneBreakdownItem[]> {
    const total = Math.max(4, Math.ceil(input.targetTotalSec));
    const envs = input.visualDirection.environmentIds;
    const env0 = envs[0] ?? "env_jakarta_rooftop_01";
    const env1 = envs[1] ?? "env_data_grid_01";
    const env2 = envs[2] ?? "env_futuristic_lab_01";

    // Partition targetTotalSec cleanly into 4 positive integer scenes
    const d1 = Math.max(1, Math.round(total * 0.28));
    const d2 = Math.max(1, Math.round(total * 0.27));
    const d3 = Math.max(1, Math.round(total * 0.25));
    const d4 = Math.max(1, total - d1 - d2 - d3);

    const segIds = input.transcript.segments.map((s) => s.segmentId);

    return [
      {
        id: "wf_scene_01_hook",
        durationSec: d1,
        templateKind: "hook_character",
        narrativePurpose: `Hook pembuka untuk ${input.episode.title}`,
        headlineText: "TAHUKAH KAMU?",
        characterId: input.visualDirection.primaryCharacterId,
        characterVariant: "excited",
        environmentId: env0,
        transitionOut: "crossfade",
        segmentIds: segIds[0] ? [segIds[0]] : undefined,
      },
      {
        id: "wf_scene_02_compare_3d",
        durationSec: d2,
        templateKind: "explainer_3d_comparison",
        narrativePurpose: "Perbandingan visual 3D sebelum dan sesudah.",
        headlineText: "BANDINGKAN DATANYA",
        environmentId: env1,
        transitionOut: "cut",
        comparisonHeights: { left: 3.1, right: 1.1 },
        segmentIds: segIds[1] ? [segIds[1]] : undefined,
      },
      {
        id: "wf_scene_03_hybrid_insight",
        durationSec: d3,
        templateKind: "hybrid_stat_callout",
        narrativePurpose: "Wawasan utama dengan karakter ahli dan objek 3D.",
        headlineText: "SOLUSI MASA DEPAN",
        characterId: input.visualDirection.secondaryCharacterId ?? "char_scientist_01",
        environmentId: env2,
        transitionOut: "whip_pan",
        segmentIds: segIds[2] ? [segIds[2]] : undefined,
      },
      {
        id: "wf_scene_04_outro",
        durationSec: d4,
        templateKind: "outro_cta",
        narrativePurpose: "Penutup dan ajakan diskusi audiens.",
        headlineText: "TULIS PENDAPATMU!",
        characterId: input.visualDirection.primaryCharacterId,
        environmentId: env0,
        transitionOut: "cut",
        segmentIds: segIds[3] ? [segIds[3]] : undefined,
      },
    ];
  }
}
