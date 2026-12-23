import path from "node:path";
import { FfmpegSilenceSegmentAligner, GeminiTranscribeAligner } from "../audio/alignment.js";
import { GeminiTtsProvider, SyntheticTestTtsProvider } from "../audio/ttsProvider.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import {
  isModelSuitePreset,
  resolveModelRouting,
  type ModelSuitePreset,
} from "../core/modelRouting.js";
import {
  DeterministicRulePlannerBackend,
  GeminiAiPlannerBackend,
} from "../planner/aiPlanner.js";
import { ProductionWorkflowOrchestrator } from "../planner/workflowOrchestrator.js";

function parseArgs(argv: string[]): {
  topic: string;
  projectId: string;
  planner: "local" | "gemini";
  tts: "synthetic" | "gemini";
  modelSuite: ModelSuitePreset;
  scale: number;
  voDurationSec: number;
} {
  let topic = "Teknologi Pendingin Kota Masa Depan";
  let projectId = "wf_demo_pendingin_kota";
  let planner: "local" | "gemini" = "local";
  let tts: "synthetic" | "gemini" = "synthetic";
  let modelSuite: ModelSuitePreset = "balanced";
  let scale = 0.25;
  let voDurationSec = 7.4;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--topic" && argv[i + 1]) topic = argv[++i]!;
    else if (arg === "--project" && argv[i + 1]) projectId = argv[++i]!;
    else if (arg === "--planner" && argv[i + 1]) {
      const v = argv[++i]!;
      if (v === "local" || v === "gemini") planner = v;
    } else if (arg === "--tts" && argv[i + 1]) {
      const v = argv[++i]!;
      if (v === "synthetic" || v === "gemini") tts = v;
    } else if (arg === "--model-suite" && argv[i + 1]) {
      const v = argv[++i]!;
      if (isModelSuitePreset(v)) modelSuite = v;
    } else if (arg === "--scale" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0) scale = n;
    } else if (arg === "--vo-duration" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0) voDurationSec = n;
    }
  }

  return { topic, projectId, planner, tts, modelSuite, scale, voDurationSec };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadEngineConfig();
  const logger = createLogger({ level: config.logLevel, scope: "cli:workflow" });
  const routing = resolveModelRouting({ suite: args.modelSuite });

  const plannerBackend =
    args.planner === "gemini"
      ? new GeminiAiPlannerBackend({ suite: args.modelSuite })
      : new DeterministicRulePlannerBackend();

  const orchestrator = new ProductionWorkflowOrchestrator({
    projectId: args.projectId,
    workspaceRoot: config.workspaceRoot,
    language: "id-ID",
    seed: 20260707,
    planner: plannerBackend,
    logger,
  });

  console.log("=== Phase 7 End-to-End 7-Stage AI Production Workflow ===");

  // Stage 1: Topic Research + Selection
  const research = await orchestrator.runStage1TopicResearch(args.topic);
  const chosenEpisode = research.candidates[0]!;
  orchestrator.selectEpisode(chosenEpisode.id);
  console.log(`[Stage 1] Topic Researched (${research.candidates.length} candidates) -> Selected: "${chosenEpisode.title}"`);

  // Stage 2: Script Development + Approval
  const scripts = await orchestrator.runStage2ScriptDevelopment();
  orchestrator.approveScript({
    styleId: scripts.drafts[0]!.styleId,
    notes: "Approved hook-first pacing for Shorts.",
  });
  console.log(`[Stage 2] Script Approved (${scripts.drafts[0]!.styleId})`);

  // Stage 3: Visual Direction + Approval
  const visualDir = await orchestrator.runStage3VisualDirection();
  orchestrator.approveVisualDirection("Approved style pack and character cast.");
  console.log(`[Stage 3] Visual Direction Approved (style=${visualDir.stylePackId}, envs=${visualDir.environmentIds.join(",")})`);

  // Stage 4: Sample Video Prototype + Approval
  const { sampleSpecPath } = await orchestrator.runStage4SampleVideoPrototype();
  orchestrator.approveSampleVideo("Prototype spec verified.");
  console.log(`[Stage 4] Sample Prototype Approved -> ${path.relative(config.workspaceRoot, sampleSpecPath)}`);

  // Stage 5: Voiceover & Timestamps
  const ttsProvider =
    args.tts === "gemini"
      ? new GeminiTtsProvider({ defaultModel: routing.tts })
      : new SyntheticTestTtsProvider({ durationSec: args.voDurationSec });
  const aligner =
    args.tts === "gemini"
      ? new GeminiTranscribeAligner({ model: routing.transcribe })
      : new FfmpegSilenceSegmentAligner();

  const vo = await orchestrator.runStage5Voiceover({ ttsProvider, aligner });
  console.log(
    `[Stage 5] Voiceover Ready (${vo.durationSec}s, source=${vo.transcript.source}, segments=${vo.transcript.segments.length})`,
  );

  // Stage 6: Scene Breakdown -> Validated, VO-Synchronized ProductionSpec
  const breakdown = await orchestrator.runStage6SceneBreakdown({ renderMode: "preview" });
  const totalSec = breakdown.productionSpec.scenes.reduce((sum, s) => sum + s.durationSec, 0);
  console.log(
    `[Stage 6] Scene Breakdown Validated (${breakdown.productionSpec.scenes.length} scenes, ${totalSec}s integer total, VO cut-off risk=${breakdown.syncReport?.voCutOffRisk})`,
  );

  // Stage 7: Final Production (Headless Three.js Render + FFmpeg Composition + Validation)
  const final = await orchestrator.runStage7FinalProduction({ resolutionScale: args.scale });
  orchestrator.approveFinalVideo("Verified playable MP4.");

  console.log(`[Stage 7] Final Production Complete!`);
  console.log(`  Output MP4: ${final.finalMp4Path}`);
  console.log(
    `  Verified: ${final.compositionReport.validation.videoCodec} ${final.compositionReport.validation.width}x${final.compositionReport.validation.height} ${final.compositionReport.validation.videoPixFmt} + ${final.compositionReport.validation.audioCodec} (${final.compositionReport.validation.videoDurationSec}s, valid=${final.compositionReport.validation.valid})`,
  );
  console.log(`  State saved: ${orchestrator.getStateFilePath()}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
