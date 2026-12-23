import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AssetManifest } from "../assets/types.js";
import { resolveAudioTimestamps } from "../audio/alignment.js";
import type { TimestampAligner, TtsProvider } from "../audio/types.js";
import { FfmpegCompositor } from "../compositor/ffmpegCompositor.js";
import type { CompositorBackend } from "../compositor/types.js";
import { EngineError, SpecValidationError } from "../core/errors.js";
import type { Logger } from "../core/logger.js";
import { buildLibraryAssetManifest } from "../library/templates.js";
import { renderProductionHeadless } from "../runtime/headlessRenderer.js";
import { validateProductionSpec } from "../schema/validator.js";
import { compileSceneBreakdownToSpec } from "./specCompiler.js";
import type {
  AiPlannerBackend,
  FinalProductionResult,
  NarrativeStyleId,
  ProductionWorkflowState,
  SceneBreakdownResult,
  ScriptDevelopmentResult,
  TopicResearchResult,
  VisualDirectionPlan,
  VoiceoverStageResult,
} from "./types.js";

/**
 * 7-Stage Stateful AI Production Workflow Orchestrator (AGENTS.md §14).
 * Enforces explicit user approval gates — no automatic progression without approval.
 */
export class ProductionWorkflowOrchestrator {
  private readonly projectDir: string;
  private readonly workspaceRoot: string;
  private readonly planner: AiPlannerBackend;
  private readonly logger?: Logger;
  private state: ProductionWorkflowState;

  constructor(options: {
    projectId: string;
    workspaceRoot?: string;
    projectDir?: string;
    language?: string;
    seed?: number;
    planner: AiPlannerBackend;
    logger?: Logger;
    existingState?: ProductionWorkflowState;
  }) {
    this.workspaceRoot = path.resolve(options.workspaceRoot ?? process.cwd());
    this.projectDir = path.resolve(
      options.projectDir ?? path.join(this.workspaceRoot, "projects", options.projectId),
    );
    this.planner = options.planner;
    this.logger = options.logger;
    this.state = options.existingState ?? {
      projectId: options.projectId,
      language: options.language ?? "id-ID",
      seed: options.seed ?? 20260701,
      currentStage: "topic_research",
      scriptApproval: { approved: false },
      visualDirectionApproval: { approved: false },
      sampleVideoApproval: { approved: false },
      finalApproval: { approved: false },
    };
  }

  public getState(): ProductionWorkflowState {
    return structuredClone(this.state);
  }

  public getStateFilePath(): string {
    return path.join(this.projectDir, "workflow_state.json");
  }

  public saveState(): string {
    mkdirSync(this.projectDir, { recursive: true });
    const statePath = this.getStateFilePath();
    writeFileSync(statePath, JSON.stringify(this.state, null, 2), "utf8");
    return statePath;
  }

  public static loadFromDisk(options: {
    projectDir: string;
    workspaceRoot?: string;
    planner: AiPlannerBackend;
    logger?: Logger;
  }): ProductionWorkflowOrchestrator {
    const statePath = path.join(path.resolve(options.projectDir), "workflow_state.json");
    if (!existsSync(statePath)) {
      throw new EngineError("IO_ERROR", `Workflow state file not found: ${statePath}`);
    }
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as ProductionWorkflowState;
    return new ProductionWorkflowOrchestrator({
      projectId: parsed.projectId,
      workspaceRoot: options.workspaceRoot,
      projectDir: options.projectDir,
      planner: options.planner,
      logger: options.logger,
      existingState: parsed,
    });
  }

  // --- Stage 1: Topic Research ---
  public async runStage1TopicResearch(topic: string): Promise<TopicResearchResult> {
    const result = await this.planner.researchTopic(topic, this.state.language);
    this.state.topicResearch = result;
    this.state.currentStage = "topic_research";
    this.saveState();
    return result;
  }

  public selectEpisode(episodeId: string): void {
    const found = this.state.topicResearch?.candidates.find((c) => c.id === episodeId);
    if (!found) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `Cannot select episode "${episodeId}": run Stage 1 Topic Research first and choose a valid candidate ID.`,
      );
    }
    this.state.selectedEpisodeId = episodeId;
    this.state.currentStage = "script_development";
    this.saveState();
  }

  // --- Stage 2: Script Development ---
  public async runStage2ScriptDevelopment(): Promise<ScriptDevelopmentResult> {
    if (!this.state.selectedEpisodeId || !this.state.topicResearch) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        "Approval Gate Blocked: select an episode from Stage 1 before running Stage 2 Script Development.",
      );
    }
    const episode = this.state.topicResearch.candidates.find(
      (c) => c.id === this.state.selectedEpisodeId,
    )!;
    const result = await this.planner.developScripts(episode, this.state.language);
    this.state.scriptDevelopment = result;
    this.state.scriptApproval = { approved: false };
    this.saveState();
    return result;
  }

  public approveScript(options: {
    styleId: NarrativeStyleId;
    revisedScriptText?: string;
    notes?: string;
  }): void {
    const draft = this.state.scriptDevelopment?.drafts.find((d) => d.styleId === options.styleId);
    if (!draft) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `Script style "${options.styleId}" not found. Run Stage 2 Script Development first.`,
      );
    }
    this.state.selectedScript = {
      ...draft,
      ...(options.revisedScriptText ? { scriptText: options.revisedScriptText } : {}),
    };
    this.state.scriptApproval = { approved: true, notes: options.notes };
    this.state.currentStage = "visual_direction";
    this.saveState();
  }

  // --- Stage 3: Visual Direction ---
  public async runStage3VisualDirection(): Promise<VisualDirectionPlan> {
    if (!this.state.scriptApproval.approved || !this.state.selectedScript || !this.state.selectedEpisodeId) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        "Approval Gate Blocked: Stage 2 script must be explicitly approved before Stage 3 Visual Direction.",
      );
    }
    const episode = this.state.topicResearch!.candidates.find(
      (c) => c.id === this.state.selectedEpisodeId,
    )!;
    const plan = await this.planner.planVisualDirection(episode, this.state.selectedScript);
    this.state.visualDirection = plan;
    this.state.visualDirectionApproval = { approved: false };
    this.saveState();
    return plan;
  }

  public approveVisualDirection(notes?: string): void {
    if (!this.state.visualDirection) {
      throw new EngineError("SPEC_VALIDATION_FAILED", "Run Stage 3 Visual Direction before approving it.");
    }
    this.state.visualDirectionApproval = { approved: true, notes };
    this.state.currentStage = "sample_video";
    this.saveState();
  }

  // --- Stage 4: Sample Video Prototype ---
  public async runStage4SampleVideoPrototype(): Promise<{ sampleSpecPath: string }> {
    if (!this.state.visualDirectionApproval.approved || !this.state.visualDirection) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        "Approval Gate Blocked: Stage 3 Visual Direction must be approved before Stage 4 Sample Video.",
      );
    }
    const episode = this.state.topicResearch!.candidates.find(
      (c) => c.id === this.state.selectedEpisodeId,
    )!;

    const { spec } = compileSceneBreakdownToSpec({
      projectId: `${this.state.projectId}_sample`,
      title: `[SAMPLE] ${episode.title}`,
      language: this.state.language,
      seed: this.state.seed,
      visualDirection: this.state.visualDirection,
      renderMode: "preview",
      items: [
        {
          id: "sample_01_hook",
          durationSec: 2,
          templateKind: "hook_character",
          narrativePurpose: "Prototipe hook pembuka",
          headlineText: "PREVIEW VISUAL",
          environmentId: this.state.visualDirection.environmentIds[0] ?? "env_jakarta_rooftop_01",
          transitionOut: "crossfade",
        },
        {
          id: "sample_02_compare",
          durationSec: 2,
          templateKind: "explainer_3d_comparison",
          narrativePurpose: "Prototipe perbandingan 3D",
          headlineText: "TEST 3D + 2.5D",
          environmentId: this.state.visualDirection.environmentIds[1] ?? "env_data_grid_01",
          transitionOut: "cut",
        },
      ],
    });

    this.state.samplePrototypeSpec = spec;
    this.state.sampleVideoApproval = { approved: false };
    const sampleSpecPath = path.join(this.projectDir, "sample_prototype.spec.json");
    mkdirSync(this.projectDir, { recursive: true });
    writeFileSync(sampleSpecPath, JSON.stringify(spec, null, 2), "utf8");
    this.saveState();
    return { sampleSpecPath };
  }

  public approveSampleVideo(notes?: string): void {
    if (!this.state.samplePrototypeSpec) {
      throw new EngineError("SPEC_VALIDATION_FAILED", "Run Stage 4 Sample Video Prototype before approving.");
    }
    this.state.sampleVideoApproval = { approved: true, notes };
    this.state.currentStage = "voiceover";
    this.saveState();
  }

  // --- Stage 5: Voiceover & Timestamps ---
  public async runStage5Voiceover(options: {
    ttsProvider: TtsProvider;
    aligner: TimestampAligner;
    voice?: string;
    style?: string;
  }): Promise<VoiceoverStageResult> {
    if (!this.state.sampleVideoApproval.approved || !this.state.selectedScript) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        "Approval Gate Blocked: Stage 4 Sample Video must be approved before Stage 5 Voiceover.",
      );
    }

    const audioDir = path.join(this.projectDir, "audio");
    mkdirSync(audioDir, { recursive: true });

    const ttsResult = await options.ttsProvider.generateSpeech({
      scriptText: this.state.selectedScript.scriptText,
      language: this.state.language,
      voice: options.voice ?? "Kore",
      style: options.style,
      outputAudioPath: path.join(audioDir, "voiceover.wav"),
      outputMetadataPath: path.join(audioDir, "voiceover_metadata.json"),
      outputTranscriptPath: path.join(audioDir, "voiceover_transcript.txt"),
    });

    const transcript = await resolveAudioTimestamps({
      ttsResult,
      language: this.state.language,
      aligner: options.aligner,
    });

    writeFileSync(
      path.join(audioDir, "timestamps.json"),
      JSON.stringify(transcript, null, 2),
      "utf8",
    );

    const voStage: VoiceoverStageResult = {
      provider: ttsResult.provider,
      audioPath: ttsResult.audioPath,
      durationSec: ttsResult.metadata.durationSec,
      transcript,
    };
    this.state.voiceover = voStage;
    this.state.currentStage = "scene_breakdown";
    this.saveState();
    return voStage;
  }

  // --- Stage 6: Scene Breakdown & Spec Compilation ---
  public async runStage6SceneBreakdown(options?: {
    renderMode?: "preview" | "production";
  }): Promise<SceneBreakdownResult> {
    if (!this.state.voiceover || !this.state.visualDirection || !this.state.selectedScript) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        "Stage 5 Voiceover must complete before Stage 6 Scene Breakdown.",
      );
    }
    const episode = this.state.topicResearch!.candidates.find(
      (c) => c.id === this.state.selectedEpisodeId,
    )!;
    const targetTotalSec = Math.max(4, Math.ceil(this.state.voiceover.durationSec));

    const items = await this.planner.planSceneBreakdown({
      episode,
      script: this.state.selectedScript,
      visualDirection: this.state.visualDirection,
      transcript: this.state.voiceover.transcript,
      targetTotalSec,
    });

    const { spec, syncResult } = compileSceneBreakdownToSpec({
      projectId: this.state.projectId,
      title: episode.title,
      language: this.state.language,
      seed: this.state.seed,
      visualDirection: this.state.visualDirection,
      items,
      voiceoverScript: this.state.selectedScript.scriptText,
      transcript: this.state.voiceover.transcript,
      renderMode: options?.renderMode ?? "preview",
    });

    const specPath = path.join(this.projectDir, "production.spec.json");
    mkdirSync(this.projectDir, { recursive: true });
    writeFileSync(specPath, JSON.stringify(spec, null, 2), "utf8");

    const result: SceneBreakdownResult = {
      items,
      productionSpec: spec,
      syncReport: syncResult?.report,
      specPath,
    };
    this.state.sceneBreakdown = result;
    this.state.currentStage = "final_production";
    this.saveState();
    return result;
  }

  // --- Stage 7: Final Production ---
  public async runStage7FinalProduction(options?: {
    manifest?: AssetManifest;
    compositor?: CompositorBackend;
    resolutionScale?: number;
    bgmPath?: string;
  }): Promise<FinalProductionResult> {
    if (!this.state.sceneBreakdown || !this.state.voiceover) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        "Stage 6 Scene Breakdown must complete before Stage 7 Final Production.",
      );
    }

    // Engine MUST validate the ProductionSpec right before execution (AGENTS.md §15 Phase 7)
    const specCheck = validateProductionSpec(this.state.sceneBreakdown.productionSpec);
    if (!specCheck.valid || !specCheck.data) {
      throw new SpecValidationError("Refusing to execute invalid ProductionSpec.", specCheck.errors);
    }
    const spec = specCheck.data;

    const manifest = options?.manifest ?? buildLibraryAssetManifest();
    const rendersDir = path.join(this.projectDir, "renders");

    const renderReport = await renderProductionHeadless({
      spec,
      manifest,
      workspaceRoot: this.workspaceRoot,
      logger: this.logger,
      frameSinkOverride: "ffmpeg_pipe",
      resolutionScaleOverride: options?.resolutionScale ?? 0.5,
      outputDirOverride: rendersDir,
      extractQaFrames: true,
    });

    const compositor = options?.compositor ?? new FfmpegCompositor();
    const finalMp4Path = path.join(rendersDir, "final.mp4");
    const compositionReport = await compositor.compose({
      spec,
      sceneClips: renderReport.scenes.map((s) => ({
        sceneId: s.sceneId,
        clipPath: s.mp4Path!,
      })),
      outputMp4Path: finalMp4Path,
      workDir: path.join(rendersDir, "compose_work"),
      voiceoverPath: this.state.voiceover.audioPath,
      bgmPath: options?.bgmPath,
      transcript: this.state.voiceover.transcript,
      extractQaFrames: true,
    });

    const result: FinalProductionResult = {
      finalMp4Path,
      renderReport,
      compositionReport,
    };
    this.state.finalProduction = result;
    this.saveState();
    return result;
  }

  public approveFinalVideo(notes?: string): void {
    if (!this.state.finalProduction) {
      throw new EngineError("SPEC_VALIDATION_FAILED", "Run Stage 7 Final Production before final approval.");
    }
    this.state.finalApproval = { approved: true, notes };
    this.saveState();
  }
}
