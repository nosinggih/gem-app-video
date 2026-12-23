import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AssetRegistry } from "../assets/registry.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import { createSeededRandom } from "../core/prng.js";
import {
  createFrameClock,
  createMinimalSceneModule,
  runSceneLifecycle,
  type SceneFrameSnapshot,
} from "../core/sceneLifecycle.js";
import { validateProductionSpec } from "../schema/validator.js";

function parseArgs(argv: string[]): { specPath: string; assetsPath?: string } {
  let specPath = "projects/demo_minimal_short/production.spec.json";
  let assetsPath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--spec" && argv[i + 1]) {
      specPath = argv[i + 1]!;
      i += 1;
    } else if (arg === "--assets" && argv[i + 1]) {
      assetsPath = argv[i + 1]!;
      i += 1;
    }
  }

  return { specPath, assetsPath };
}

async function executeSpecPass(specPath: string, assetsPath?: string): Promise<{
  digest: string;
  totalFrames: number;
  samples: SceneFrameSnapshot[];
}> {
  const config = loadEngineConfig();
  const logger = createLogger({ level: config.logLevel, json: config.logJson, scope: "cli:demo" });
  const resolvedSpecPath = path.resolve(config.workspaceRoot, specPath);
  const raw: unknown = JSON.parse(readFileSync(resolvedSpecPath, "utf8"));
  const validation = validateProductionSpec(raw);

  if (!validation.valid || !validation.data) {
    throw new Error(
      `Invalid spec: ${validation.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
    );
  }

  const spec = validation.data;
  const registry = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
  const manifestPath = assetsPath ?? spec.assetManifestPath;
  if (manifestPath) {
    registry.loadManifestFile(manifestPath);
  }

  const rootRng = createSeededRandom(spec.project.seed);
  const hash = createHash("sha256");
  const samples: SceneFrameSnapshot[] = [];
  let totalFrames = 0;

  for (const scene of spec.scenes) {
    const clock = createFrameClock(scene.durationSec, spec.video.fps);
    const sceneRng = rootRng.fork(`scene:${scene.id}`);
    const module = createMinimalSceneModule();
    const midFrame = Math.floor(clock.totalFrames / 2);
    const lastFrame = clock.totalFrames - 1;

    await runSceneLifecycle(
      module,
      {
        spec,
        scene,
        clock,
        rng: sceneRng,
        assets: registry,
        logger,
        config,
      },
      (frame, snapshot) => {
        hash.update(JSON.stringify(snapshot));
        totalFrames += 1;
        if (
          frame.frameIndex === 0 ||
          frame.frameIndex === midFrame ||
          frame.frameIndex === lastFrame
        ) {
          samples.push(snapshot);
        }
      },
    );
  }

  return {
    digest: hash.digest("hex"),
    totalFrames,
    samples,
  };
}

async function main(): Promise<void> {
  const { specPath, assetsPath } = parseArgs(process.argv.slice(2));
  const pass1 = await executeSpecPass(specPath, assetsPath);
  const pass2 = await executeSpecPass(specPath, assetsPath);

  if (pass1.digest !== pass2.digest) {
    console.error("Determinism check FAILED: two identical runs produced different digests!");
    process.exit(1);
  }

  console.log("\n=== Phase 1 Minimal Scene Lifecycle Demo ===");
  console.log(`Total deterministic frames evaluated: ${pass1.totalFrames}`);
  console.log(`Determinism SHA-256 (pass 1 == pass 2): ${pass1.digest}`);
  console.log("Representative frame snapshots:");
  for (const sample of pass1.samples) {
    console.log(
      `  - ${sample.sceneId} frame=${sample.frameIndex} t=${sample.timeSec}s cam=(${sample.cameraPosition.x}, ${sample.cameraPosition.y}, ${sample.cameraPosition.z}) zoom=${sample.cameraZoom} layers=${sample.layers.length}`,
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
