import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { normalizeWordTimestamps } from "../src/audio/alignment.js";
import { synchronizeSpecWithAudio } from "../src/audio/syncEngine.js";
import type { ProductionSpec } from "../src/schema/types.js";
import { validateProductionSpec } from "../src/schema/validator.js";

function loadDemoSpec(): ProductionSpec {
  const specPath = path.resolve(
    process.cwd(),
    "projects/demo_minimal_short/production.spec.json",
  );
  return JSON.parse(readFileSync(specPath, "utf8")) as ProductionSpec;
}

function makeTranscript(durationSec: number) {
  return normalizeWordTimestamps({
    rawWords: [
      { word: "Hook", startSec: 0.0, endSec: Math.min(1.0, durationSec * 0.2) },
      { word: "kota.", startSec: Math.min(1.1, durationSec * 0.22), endSec: Math.min(2.5, durationSec * 0.4) },
      { word: "Panas", startSec: Math.min(2.8, durationSec * 0.45), endSec: Math.min(5.0, durationSec * 0.7) },
      { word: "malam.", startSec: Math.min(5.2, durationSec * 0.72), endSec: durationSec - 0.1 },
    ],
    language: "id-ID",
    durationSec,
    source: "gemini_transcribe",
  });
}

describe("Phase 4 Audio-Video Synchronization & Retiming Engine", () => {
  it("Case A (Video > VO): shortens eligible scenes, preserves locked beats, and scales animations", () => {
    const spec = loadDemoSpec();
    // Make total video = 16s (6 + 5 + 5), lock scene 2 as an important narrative beat
    spec.scenes[0]!.durationSec = 6;
    spec.scenes[1]!.durationSec = 5;
    spec.scenes[1]!.audioSync = { lockDuration: true };
    spec.scenes[2]!.durationSec = 5;

    const origSlideDur = spec.scenes[0]!.layers[2]!.animations![0]!.durationSec!;

    // VO is 9.4s -> integer target = 10s (must trim 6s from unlocked scenes 0 and 2)
    const { retimedSpec, report } = synchronizeSpecWithAudio({
      spec,
      transcript: makeTranscript(9.4),
    });

    assert.equal(report.caseType, "video_longer_than_vo");
    assert.equal(report.originalVideoDurationSec, 16);
    assert.equal(report.retimedVideoDurationSec, 10);
    assert.equal(report.voCutOffRisk, false);

    // Locked beat scene 1 must stay untouched at 5s
    assert.equal(retimedSpec.scenes[1]!.durationSec, 5);
    // Every scene must remain a positive integer
    for (const scene of retimedSpec.scenes) {
      assert.equal(Number.isInteger(scene.durationSec), true);
      assert.ok(scene.durationSec >= 1);
    }

    // Scene 0 was shortened, so its animation duration must accelerate proportionally
    const newSlideDur = retimedSpec.scenes[0]!.layers[2]!.animations![0]!.durationSec!;
    assert.ok(newSlideDur < origSlideDur, `Expected shortened anim duration < ${origSlideDur}, got ${newSlideDur}`);
    assert.equal(validateProductionSpec(retimedSpec).valid, true);
  });

  it("Case B (VO > Video): extends eligible scenes to cover VO with zero cut-off", () => {
    const spec = loadDemoSpec(); // 4 + 3 + 3 = 10s
    spec.scenes[1]!.audioSync = { segmentIds: ["seg_02"] };

    const { retimedSpec, report } = synchronizeSpecWithAudio({
      spec,
      transcript: makeTranscript(14.3), // integer target = 15s
    });

    assert.equal(report.caseType, "vo_longer_than_video");
    assert.equal(report.originalVideoDurationSec, 10);
    assert.equal(report.retimedVideoDurationSec, 15);
    assert.equal(report.voCutOffRisk, false);
    assert.ok(report.retimedVideoDurationSec >= 14.3);

    for (const scene of retimedSpec.scenes) {
      assert.equal(Number.isInteger(scene.durationSec), true);
      assert.ok(scene.durationSec >= 1);
    }
    assert.equal(validateProductionSpec(retimedSpec).valid, true);
  });

  it("Case B (Split): splits eligible scenes cleanly when maxDurationSec caps are reached", () => {
    const spec = loadDemoSpec(); // 4 + 3 + 3 = 10s
    for (const scene of spec.scenes) {
      scene.audioSync = { maxDurationSec: 4 };
    }

    // Total max without splitting is 4 + 4 + 4 = 12s, but VO is 15.2s -> target 16s -> must split!
    const { retimedSpec, report } = synchronizeSpecWithAudio({
      spec,
      transcript: makeTranscript(15.2),
      defaultMaxSceneSec: 4,
    });

    assert.equal(report.caseType, "vo_longer_than_video");
    assert.equal(report.retimedVideoDurationSec, 16);
    assert.equal(report.voCutOffRisk, false);
    assert.ok(report.splitSceneCount >= 1, "Expected at least one scene split");
    assert.ok(retimedSpec.scenes.length > spec.scenes.length);

    for (const scene of retimedSpec.scenes) {
      assert.equal(Number.isInteger(scene.durationSec), true);
      assert.ok(scene.durationSec >= 1);
    }
    assert.equal(validateProductionSpec(retimedSpec).valid, true);
  });

  it("Balanced case: leaves all scenes unchanged when integer video duration already matches ceil(VO)", () => {
    const spec = loadDemoSpec(); // 10s
    const { retimedSpec, report } = synchronizeSpecWithAudio({
      spec,
      transcript: makeTranscript(9.6), // ceil(9.6) === 10s
    });

    assert.equal(report.caseType, "balanced");
    assert.equal(report.originalVideoDurationSec, 10);
    assert.equal(report.retimedVideoDurationSec, 10);
    assert.equal(report.voCutOffRisk, false);
    assert.ok(report.scenes.every((s) => s.action === "unchanged"));
    assert.equal(retimedSpec.scenes.length, spec.scenes.length);
  });
});
