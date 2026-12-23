import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import * as THREE from "three";
import { AssetRegistry } from "../src/assets/registry.js";
import { loadEngineConfig } from "../src/core/config.js";
import { createLogger } from "../src/core/logger.js";
import { createSeededRandom } from "../src/core/prng.js";
import { createFrameClock, runSceneLifecycle } from "../src/core/sceneLifecycle.js";
import { computeAnchorLocalOffset } from "../src/engine/layer25d.js";
import { createThreeSceneComposer, type ThreeFrameReport } from "../src/engine/sceneComposer.js";
import { VFX_TYPES, type ProductionSpec } from "../src/schema/types.js";
import { validateProductionSpec } from "../src/schema/validator.js";

function loadShowcaseSpec(): ProductionSpec {
  const specPath = path.resolve(
    process.cwd(),
    "projects/phase2_visual_showcase/production.spec.json",
  );
  const res = validateProductionSpec(JSON.parse(readFileSync(specPath, "utf8")));
  assert.equal(res.valid, true, `Showcase spec invalid: ${JSON.stringify(res.errors)}`);
  return res.data!;
}

describe("Phase 2 Three.js Visual Engine", () => {
  it("keeps bottom edge pinned (zero anchor drift) when scaling a bottom_center anchored layer", async () => {
    const spec = loadShowcaseSpec();
    const scene = spec.scenes[0]!; // scene_01_25d_parallax has char_host anchored at bottom_center
    const logger = createLogger({ level: "silent" });
    const config = loadEngineConfig();
    const assets = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
    assets.loadManifestFile("assets/manifest.json");

    const composer = createThreeSceneComposer();
    const clock = createFrameClock(scene.durationSec, spec.video.fps);
    const ctx = {
      spec,
      scene,
      clock,
      rng: createSeededRandom(spec.project.seed).fork("anchor-test"),
      assets,
      logger,
      config,
    };

    const state = await composer.init(ctx);
    try {
      const charNode = state.layerSystem.nodesById.get("char_host")!;
      assert.ok(charNode);

      const expectedOffset = computeAnchorLocalOffset(
        "bottom_center",
        charNode.planeWidth,
        charNode.planeHeight,
      );
      assert.equal(charNode.mesh.position.y, expectedOffset.y);

      // Scale pivotGroup aggressively to 2.5x vertically and check world bottom edge
      charNode.pivotGroup.position.set(0, -1.5, -1.8);
      charNode.pivotGroup.scale.set(1.0, 2.5, 1.0);
      charNode.pivotGroup.updateMatrixWorld(true);

      const localBottomPoint = new THREE.Vector3(0, -charNode.planeHeight * 0.5, 0);
      const worldBottomPoint = localBottomPoint.applyMatrix4(charNode.mesh.matrixWorld);

      assert.ok(
        Math.abs(worldBottomPoint.y - -1.5) < 1e-6,
        `Bottom edge drifted! Expected -1.5, got ${worldBottomPoint.y}`,
      );
    } finally {
      await composer.dispose(state, ctx);
    }
  });

  it("prevents z-fighting on coplanar layers via distinct baseZ and renderOrder", async () => {
    const spec = loadShowcaseSpec();
    const scene = structuredClone(spec.scenes[0]!);
    // Force two layers to identical depth
    scene.layers[0]!.depth = -3;
    scene.layers[1]!.depth = -3;

    const logger = createLogger({ level: "silent" });
    const config = loadEngineConfig();
    const assets = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
    assets.loadManifestFile("assets/manifest.json");

    const composer = createThreeSceneComposer();
    const ctx = {
      spec,
      scene,
      clock: createFrameClock(scene.durationSec, spec.video.fps),
      rng: createSeededRandom(42),
      assets,
      logger,
      config,
    };

    const state = await composer.init(ctx);
    try {
      const n0 = state.layerSystem.nodesById.get(scene.layers[0]!.id)!;
      const n1 = state.layerSystem.nodesById.get(scene.layers[1]!.id)!;
      assert.notEqual(n0.baseZ, n1.baseZ, "Coplanar layers must receive micro-epsilon Z separation");
      assert.notEqual(
        n0.mesh.renderOrder,
        n1.mesh.renderOrder,
        "Coplanar layers must receive distinct renderOrder",
      );
    } finally {
      await composer.dispose(state, ctx);
    }
  });

  it("supports jump-to-frame determinism (jumping directly to frame 45 == stepping 0..45)", async () => {
    const spec = loadShowcaseSpec();
    const scene = spec.scenes[2]!; // scene_03_hybrid_hero (3D + 2.5D + 5 VFX)
    const logger = createLogger({ level: "silent" });
    const config = loadEngineConfig();
    const assets = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
    assets.loadManifestFile("assets/manifest.json");
    const clock = createFrameClock(scene.durationSec, spec.video.fps);

    // Run A: sequential frames 0..45
    const composerA = createThreeSceneComposer();
    const ctxA = {
      spec,
      scene,
      clock,
      rng: createSeededRandom(spec.project.seed).fork("jump-test"),
      assets,
      logger,
      config,
    };
    const stateA = await composerA.init(ctxA);
    let reportSequential;
    try {
      for (let f = 0; f <= 45; f += 1) {
        const ts = clock.atFrame(f);
        await composerA.update(ts, stateA, ctxA);
        if (f === 45) {
          reportSequential = await composerA.render(ts, stateA, ctxA);
        }
      }
    } finally {
      await composerA.dispose(stateA, ctxA);
    }

    // Run B: jump directly to frame 45
    const composerB = createThreeSceneComposer();
    const ctxB = {
      spec,
      scene,
      clock,
      rng: createSeededRandom(spec.project.seed).fork("jump-test"),
      assets,
      logger,
      config,
    };
    const stateB = await composerB.init(ctxB);
    let reportDirect;
    try {
      const ts45 = clock.atFrame(45);
      await composerB.update(ts45, stateB, ctxB);
      reportDirect = await composerB.render(ts45, stateB, ctxB);
    } finally {
      await composerB.dispose(stateB, ctxB);
    }

    assert.deepEqual(reportDirect, reportSequential);
  });

  it("mounts, updates, and disposes all 14 VFX types and all 3 composition modes cleanly", async () => {
    const spec = loadShowcaseSpec();
    const logger = createLogger({ level: "silent" });
    const config = loadEngineConfig();
    const assets = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
    assets.loadManifestFile("assets/manifest.json");

    // Verify all 4 showcase scenes (2.5d, 3d, hybrid, 2.5d kinetic) cover all 14 VFX types
    const coveredVfx = new Set(spec.scenes.flatMap((s) => (s.vfx ?? []).map((v) => v.type)));
    for (const vfxType of VFX_TYPES) {
      assert.ok(coveredVfx.has(vfxType), `Showcase spec should exercise VFX type "${vfxType}"`);
    }

    for (const scene of spec.scenes) {
      const clock = createFrameClock(scene.durationSec, 10);
      const composer = createThreeSceneComposer();
      let lastReport: ThreeFrameReport | undefined;

      const summary = await runSceneLifecycle(
        composer,
        {
          spec,
          scene,
          clock,
          rng: createSeededRandom(spec.project.seed).fork(scene.id),
          assets,
          logger,
          config,
        },
        (_ts, report) => {
          lastReport = report;
        },
      );

      assert.equal(summary.disposed, true);
      assert.equal(summary.renderedFrames, scene.durationSec * 10);
      assert.ok(lastReport);
      if (scene.compositionMode === "3d" || scene.compositionMode === "hybrid") {
        assert.ok(lastReport.sceneDiagnostics.lightCount >= 4);
      }
    }
  });
});
