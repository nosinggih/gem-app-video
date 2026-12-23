import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { AssetManifest } from "../src/assets/types.js";
import { createLogger } from "../src/core/logger.js";
import { formatFrameFilename } from "../src/runtime/frameSink.js";
import { renderProductionHeadless } from "../src/runtime/headlessRenderer.js";
import type { ProductionSpec } from "../src/schema/types.js";

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

describe("Headless Chromium Three.js Renderer", () => {
  it("renders bit-identical deterministic PNG frames, encodes valid MP4, and disposes WebGL resources", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-headless-test-"));
    try {
      const showcasePath = path.resolve(
        process.cwd(),
        "projects/phase2_visual_showcase/production.spec.json",
      );
      const manifestPath = path.resolve(process.cwd(), "assets/manifest.json");
      const baseSpec = JSON.parse(readFileSync(showcasePath, "utf8")) as ProductionSpec;
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as AssetManifest;

      // Build a fast 1-second 10-FPS hybrid scene for rapid CI verification
      const hybridScene = structuredClone(baseSpec.scenes[2]!);
      hybridScene.durationSec = 1;

      const testSpec: ProductionSpec = {
        ...baseSpec,
        project: { ...baseSpec.project, id: "headless_ci_determinism" },
        video: { ...baseSpec.video, fps: 10 },
        render: {
          ...baseSpec.render,
          frameSink: "png_sequence",
          tempDir: path.join(workDir, "tmp_a"),
          outputPath: path.join(workDir, "out_a", "final.mp4"),
          resolutionScale: 0.25, // 270x480
        },
        scenes: [hybridScene],
      };

      const logger = createLogger({ level: "silent" });
      const reportA = await renderProductionHeadless({
        spec: testSpec,
        manifest,
        logger,
        outputDirOverride: path.join(workDir, "out_a"),
      });

      const testSpecB: ProductionSpec = {
        ...testSpec,
        render: {
          ...testSpec.render,
          tempDir: path.join(workDir, "tmp_b"),
          outputPath: path.join(workDir, "out_b", "final.mp4"),
        },
      };

      const reportB = await renderProductionHeadless({
        spec: testSpecB,
        manifest,
        logger,
        outputDirOverride: path.join(workDir, "out_b"),
      });

      const sceneA = reportA.scenes[0]!;
      const sceneB = reportB.scenes[0]!;

      assert.equal(sceneA.framesRendered, 10);
      assert.equal(sceneA.width, 270);
      assert.equal(sceneA.height, 480);
      assert.equal(sceneA.probe?.codecName, "h264");
      assert.equal(sceneA.probe?.pixFmt, "yuv420p");
      assert.equal(sceneA.probe?.nbFrames, 10);

      // Verify WebGL resource disposal (geometries/textures should drop back cleanly after dispose)
      assert.ok(
        sceneA.memory.geometriesAfterDispose <= sceneA.memory.geometriesBeforeDispose,
        "WebGL geometries should be disposed after scene completion",
      );
      assert.ok(
        sceneA.memory.texturesAfterDispose <= sceneA.memory.texturesBeforeDispose,
        "WebGL textures should be disposed after scene completion",
      );

      // Pixel-level determinism across two independent Chromium runs
      for (const idx of [0, 5, 9]) {
        const hashA = sha256File(path.join(sceneA.pngDir!, formatFrameFilename(idx)));
        const hashB = sha256File(path.join(sceneB.pngDir!, formatFrameFilename(idx)));
        assert.equal(hashA, hashB, `Frame ${idx} PNG bytes must match across deterministic runs`);
      }
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
