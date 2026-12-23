import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { AssetRegistry } from "../src/assets/registry.js";
import { loadEngineConfig } from "../src/core/config.js";
import { SceneLifecycleError } from "../src/core/errors.js";
import { createLogger } from "../src/core/logger.js";
import { createSeededRandom } from "../src/core/prng.js";
import {
  createFrameClock,
  createMinimalSceneModule,
  runSceneLifecycle,
  type SceneFrameSnapshot,
  type SceneModule,
} from "../src/core/sceneLifecycle.js";
import { validateProductionSpec } from "../src/schema/validator.js";

function loadValidatedDemoSpec() {
  const specPath = path.resolve(
    process.cwd(),
    "projects/demo_minimal_short/production.spec.json",
  );
  const res = validateProductionSpec(JSON.parse(readFileSync(specPath, "utf8")));
  assert.equal(res.valid, true);
  return res.data!;
}

describe("Deterministic Frame Clock & Scene Lifecycle", () => {
  it("enforces positive integer duration and fps on FrameClock", () => {
    assert.throws(() => createFrameClock(2.5, 30), SceneLifecycleError);
    assert.throws(() => createFrameClock(0, 30), SceneLifecycleError);
    assert.throws(() => createFrameClock(3, 0), SceneLifecycleError);

    const clock = createFrameClock(2, 30);
    assert.equal(clock.totalFrames, 60);
    assert.equal(clock.atFrame(0).timeSec, 0);
    assert.equal(clock.atFrame(30).timeSec, 1);
    assert.equal(clock.atFrame(59).progress, 1);
    assert.throws(() => clock.atFrame(60), SceneLifecycleError);
  });

  it("always invokes dispose() even when a scene throws during render", async () => {
    const spec = loadValidatedDemoSpec();
    const scene = spec.scenes[0]!;
    const logger = createLogger({ level: "silent" });
    const config = loadEngineConfig();
    const assets = new AssetRegistry({ baseDir: config.workspaceRoot, logger });

    const events: string[] = [];
    const failingModule: SceneModule<{ active: boolean }, number> = {
      init() {
        events.push("init");
        return { active: true };
      },
      update(frame) {
        events.push(`update:${frame.frameIndex}`);
      },
      render(frame) {
        if (frame.frameIndex === 1) {
          throw new Error("Simulated frame render error");
        }
        events.push(`render:${frame.frameIndex}`);
        return frame.frameIndex;
      },
      dispose(state) {
        state.active = false;
        events.push("dispose");
      },
    };

    await assert.rejects(
      () =>
        runSceneLifecycle(failingModule, {
          spec,
          scene,
          clock: createFrameClock(1, 5),
          rng: createSeededRandom(spec.project.seed),
          assets,
          logger,
          config,
        }),
      SceneLifecycleError,
    );

    assert.deepEqual(events, ["init", "update:0", "render:0", "update:1", "dispose"]);
  });

  it("evaluates parented layers and produces byte-identical snapshots across runs", async () => {
    const spec = loadValidatedDemoSpec();
    const scene = spec.scenes[0]!;
    const logger = createLogger({ level: "silent" });
    const config = loadEngineConfig();

    const runOnce = async (): Promise<SceneFrameSnapshot[]> => {
      const assets = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
      assets.loadManifestFile("assets/manifest.json");
      const frames: SceneFrameSnapshot[] = [];
      const summary = await runSceneLifecycle(
        createMinimalSceneModule(),
        {
          spec,
          scene,
          clock: createFrameClock(scene.durationSec, spec.video.fps),
          rng: createSeededRandom(spec.project.seed).fork(`scene:${scene.id}`),
          assets,
          logger,
          config,
        },
        (_ts, snap) => {
          frames.push(snap);
        },
      );
      assert.equal(summary.renderedFrames, scene.durationSec * spec.video.fps);
      assert.equal(summary.disposed, true);
      return frames;
    };

    const runA = await runOnce();
    const runB = await runOnce();

    assert.deepEqual(runA, runB);

    // Verify parent-child propagation: layer_heat_badge is parented to layer_char_host
    const frame0 = runA[0]!;
    const host = frame0.layers.find((l) => l.id === "layer_char_host");
    const badge = frame0.layers.find((l) => l.id === "layer_heat_badge");
    assert.ok(host && badge);
    assert.equal(host.anchor, "bottom_center");
    assert.deepEqual(host.anchorOffset, { x: 0, y: 0.5 });
    assert.equal(badge.resolvedAssetFallback, true);
    assert.ok(
      badge.worldPosition.x > host.worldPosition.x,
      "Child badge world X should inherit parent host X plus positive local offset",
    );
  });
});
