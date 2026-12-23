import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { FfmpegSilenceSegmentAligner } from "../src/audio/alignment.js";
import { SyntheticTestTtsProvider } from "../src/audio/ttsProvider.js";
import {
  MODEL_SUITES,
  resolveModelRouting,
} from "../src/core/modelRouting.js";
import {
  DeterministicRulePlannerBackend,
  GeminiAiPlannerBackend,
} from "../src/planner/aiPlanner.js";
import { ProductionWorkflowOrchestrator } from "../src/planner/workflowOrchestrator.js";
import { validateProductionSpec } from "../src/schema/validator.js";

describe("Phase 7 AI Integration & 7-Stage Workflow", () => {
  it("strictly enforces human approval gates between workflow stages", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-wf-gates-"));
    try {
      const wf = new ProductionWorkflowOrchestrator({
        projectId: "gate_test",
        projectDir: workDir,
        planner: new DeterministicRulePlannerBackend(),
      });

      // Stage 2 blocked before Stage 1 episode selection
      await assert.rejects(() => wf.runStage2ScriptDevelopment(), /Approval Gate Blocked/);

      const research = await wf.runStage1TopicResearch("Energi Geotermal");
      wf.selectEpisode(research.candidates[0]!.id);

      // Stage 3 blocked before Stage 2 script approval
      await wf.runStage2ScriptDevelopment();
      await assert.rejects(() => wf.runStage3VisualDirection(), /Approval Gate Blocked/);

      wf.approveScript({ styleId: "fast_fact_hook" });
      await wf.runStage3VisualDirection();

      // Stage 4 blocked before Stage 3 visual direction approval
      await assert.rejects(() => wf.runStage4SampleVideoPrototype(), /Approval Gate Blocked/);

      wf.approveVisualDirection();
      await wf.runStage4SampleVideoPrototype();

      // Stage 5 blocked before Stage 4 sample video approval
      await assert.rejects(
        () =>
          wf.runStage5Voiceover({
            ttsProvider: new SyntheticTestTtsProvider({ durationSec: 4.2 }),
            aligner: new FfmpegSilenceSegmentAligner(),
          }),
        /Approval Gate Blocked/,
      );
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("routes each GeminiAiPlannerBackend stage to its best-suited model (balanced, quality, fast suites)", async () => {
    const captured: Array<{ model: string; store: unknown }> = [];
    const planner = new GeminiAiPlannerBackend({
      suite: "balanced",
      clientFactory: () => ({
        interactions: {
          async create(params) {
            captured.push({ model: String(params.model), store: params.store });
            const idx = captured.length;
            if (idx === 1) {
              return {
                output_text:
                  '```json\n{"topic":"AI","language":"id-ID","candidates":[{"id":"ep_1","title":"Masa Depan AI","synopsis":"Ringkas","narrativeAngle":"Hook cepat","audienceRelevance":"Tinggi","supportingResearch":["Fakta 1"]}]}\n```',
              };
            }
            if (idx === 2) {
              return {
                output_text:
                  '{"episodeId":"ep_1","drafts":[{"styleId":"fast_fact_hook","styleLabel":"Hook","pacingNotes":"Cepat","estimatedDurationSec":60,"scriptText":"Halo dunia."}]}',
              };
            }
            if (idx === 3) {
              return {
                output_text:
                  '{"stylePackId":"style_cyber_explainer_v1","primaryCharacterId":"char_narrator_01","environmentIds":["env_futuristic_lab_01"],"visualNotes":"Clean","sampleSceneConcepts":[]}',
              };
            }
            return {
              output_text:
                '[{"id":"s1","durationSec":4,"templateKind":"hook_character","narrativePurpose":"Hook","headlineText":"HALO","environmentId":"env_futuristic_lab_01"}]',
            };
          },
        },
      }),
    });

    const research = await planner.researchTopic("AI", "id-ID");
    const scripts = await planner.developScripts(research.candidates[0]!, "id-ID");
    const visualDir = await planner.planVisualDirection(research.candidates[0]!, scripts.drafts[0]!);
    const breakdown = await planner.planSceneBreakdown({
      episode: research.candidates[0]!,
      script: scripts.drafts[0]!,
      visualDirection: visualDir,
      transcript: { durationSec: 4, segments: [] },
      targetTotalSec: 4,
    });

    assert.equal(breakdown.length, 1);
    assert.deepEqual(
      captured.map((c) => c.model),
      [
        MODEL_SUITES.balanced.topicResearch, // gemini-4-neon
        MODEL_SUITES.balanced.scriptDevelopment, // gemini-4-neon
        MODEL_SUITES.balanced.visualDirection, // gemini-helium
        MODEL_SUITES.balanced.sceneBreakdown, // gemini-4-carbon
      ],
    );
    assert.ok(captured.every((c) => c.store === false));

    // Verify fast & quality suites plus explicit per-task overrides
    const fast = resolveModelRouting({ suite: "fast" });
    assert.equal(fast.tts, "gemini-3.8-flash-lite-tts");
    assert.equal(fast.visualDirection, "gemini-3.5-flash-lite");

    const custom = resolveModelRouting({
      suite: "quality",
      overrides: { scriptDevelopment: "gemini-4-carbon" },
    });
    assert.equal(custom.topicResearch, "gemini-4-carbon");
    assert.equal(custom.scriptDevelopment, "gemini-4-carbon");
  });

  it("persists state across sessions and produces a validated, VO-synced ProductionSpec in Stage 6", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-wf-persist-"));
    try {
      const planner = new DeterministicRulePlannerBackend();
      const wf = new ProductionWorkflowOrchestrator({
        projectId: "persist_test",
        projectDir: workDir,
        planner,
      });

      const r = await wf.runStage1TopicResearch("Baterai Solid State");
      wf.selectEpisode(r.candidates[0]!.id);
      await wf.runStage2ScriptDevelopment();
      wf.approveScript({ styleId: "scientific_explainer" });
      await wf.runStage3VisualDirection();
      wf.approveVisualDirection();
      await wf.runStage4SampleVideoPrototype();
      wf.approveSampleVideo();

      // Reload orchestrator from workflow_state.json to prove pause/resume persistence!
      const resumed = ProductionWorkflowOrchestrator.loadFromDisk({
        projectDir: workDir,
        planner,
      });

      const vo = await resumed.runStage5Voiceover({
        ttsProvider: new SyntheticTestTtsProvider({ durationSec: 9.3 }),
        aligner: new FfmpegSilenceSegmentAligner(),
      });
      assert.ok(existsSync(vo.audioPath));

      const breakdown = await resumed.runStage6SceneBreakdown({ renderMode: "preview" });
      assert.ok(existsSync(breakdown.specPath));

      const validated = validateProductionSpec(breakdown.productionSpec);
      assert.equal(validated.valid, true);
      assert.equal(breakdown.syncReport?.voCutOffRisk, false);

      const totalSec = breakdown.productionSpec.scenes.reduce((s, sc) => s + sc.durationSec, 0);
      assert.ok(totalSec >= 10, `Expected integer total >= ceil(9.3)=10s, got ${totalSec}s`);
      for (const scene of breakdown.productionSpec.scenes) {
        assert.equal(Number.isInteger(scene.durationSec), true);
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
