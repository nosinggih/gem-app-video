import type { NormalizedTranscript } from "../audio/types.js";
import type { SynchronizationReport } from "../audio/syncEngine.js";
import type { CompositionReport } from "../compositor/types.js";
import type { HeadlessRenderReport } from "../runtime/headlessRenderer.js";
import type { ProductionSpec, TransitionType } from "../schema/types.js";

export type WorkflowStage =
  | "topic_research"
  | "script_development"
  | "visual_direction"
  | "sample_video"
  | "voiceover"
  | "scene_breakdown"
  | "final_production";

export interface ApprovalRecord {
  approved: boolean;
  notes?: string;
}

export interface EpisodeCandidate {
  id: string;
  title: string;
  synopsis: string;
  narrativeAngle: string;
  audienceRelevance: string;
  supportingResearch: string[];
}

export interface TopicResearchResult {
  topic: string;
  language: string;
  candidates: EpisodeCandidate[];
}

export type NarrativeStyleId =
  | "storytelling"
  | "fast_fact_hook"
  | "myth_buster"
  | "scientific_explainer";

export interface ScriptDraft {
  styleId: NarrativeStyleId;
  styleLabel: string;
  pacingNotes: string;
  estimatedDurationSec: number;
  scriptText: string;
}

export interface ScriptDevelopmentResult {
  episodeId: string;
  drafts: ScriptDraft[];
}

export interface VisualDirectionPlan {
  stylePackId: string;
  primaryCharacterId: string;
  secondaryCharacterId?: string;
  environmentIds: string[];
  visualNotes: string;
  sampleSceneConcepts: Array<{
    title: string;
    templateKind: SceneTemplateKind;
    description: string;
  }>;
}

export type SceneTemplateKind =
  | "hook_character"
  | "explainer_3d_comparison"
  | "hybrid_stat_callout"
  | "dramatic_reveal"
  | "kinetic_transition"
  | "outro_cta";

export interface SceneBreakdownItem {
  id: string;
  durationSec: number;
  templateKind: SceneTemplateKind;
  narrativePurpose: string;
  headlineText: string;
  characterId?: string;
  characterVariant?: string;
  environmentId: string;
  transitionOut?: TransitionType;
  segmentIds?: string[];
  comparisonHeights?: { left: number; right: number };
}

export interface VoiceoverStageResult {
  provider: string;
  audioPath: string;
  durationSec: number;
  transcript: NormalizedTranscript;
}

export interface SceneBreakdownResult {
  items: SceneBreakdownItem[];
  productionSpec: ProductionSpec;
  syncReport?: SynchronizationReport;
  specPath: string;
}

export interface FinalProductionResult {
  finalMp4Path: string;
  renderReport: HeadlessRenderReport;
  compositionReport: CompositionReport;
}

export interface ProductionWorkflowState {
  projectId: string;
  language: string;
  seed: number;
  currentStage: WorkflowStage;
  topicResearch?: TopicResearchResult;
  selectedEpisodeId?: string;
  scriptDevelopment?: ScriptDevelopmentResult;
  selectedScript?: ScriptDraft;
  scriptApproval: ApprovalRecord;
  visualDirection?: VisualDirectionPlan;
  visualDirectionApproval: ApprovalRecord;
  samplePrototypeSpec?: ProductionSpec;
  sampleVideoApproval: ApprovalRecord;
  voiceover?: VoiceoverStageResult;
  sceneBreakdown?: SceneBreakdownResult;
  finalProduction?: FinalProductionResult;
  finalApproval: ApprovalRecord;
}

export interface AiPlannerBackend {
  readonly name: string;
  researchTopic(topic: string, language: string): Promise<TopicResearchResult>;
  developScripts(episode: EpisodeCandidate, language: string): Promise<ScriptDevelopmentResult>;
  planVisualDirection(episode: EpisodeCandidate, script: ScriptDraft): Promise<VisualDirectionPlan>;
  planSceneBreakdown(input: {
    episode: EpisodeCandidate;
    script: ScriptDraft;
    visualDirection: VisualDirectionPlan;
    transcript: NormalizedTranscript;
    targetTotalSec: number;
  }): Promise<SceneBreakdownItem[]>;
}
