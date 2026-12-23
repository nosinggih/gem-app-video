import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AssetRegistry } from "../assets/registry.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import { createSeededRandom } from "../core/prng.js";
import { createFrameClock, runSceneLifecycle } from "../core/sceneLifecycle.js";
import { createThreeSceneComposer, type ThreeFrameReport } from "../engine/sceneComposer.js";
import { validateProductionSpec } from "../schema/validator.js";

function parseArgs(argv: string[]): { specPath: string; assetsPath?: string } {
  let specPath = "projects/phase2_visual_showcase/production.spec.json";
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

async function runVisualPass(specPath: string, assetsPath?: string): Promise<{
  digest: string;
  totalFrames: number;
  sceneSummaries: Array<{
    sceneId: string;
    mode: string;
    frames: number;
    first: ThreeFrameReport;
    last: ThreeFrameReport;
  }>;
}> {
  const config = loadEngineConfig();
  const logger = createLogger({ level: "warn", scope: "cli:visual" });
  const absSpec = path.resolve(config.workspaceRoot, specPath);
  const validated = validateProductionSpec(JSON.parse(readFileSync(absSpec, "utf8")));

  if (!validated.valid || !validated.data) {
    throw new Error(
      `Invalid spec: ${validated.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
    );
  }

  const spec = validated.data;
  const registry = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
  const manifestPath = assetsPath ?? spec.assetManifestPath;
  if (manifestPath) {
    registry.loadManifestFile(manifestPath);
  }

  const rootRng = createSeededRandom(spec.project.seed);
  const hash = createHash("sha256");
  let totalFrames = 0;
  const sceneSummaries: Array<{
    sceneId: string;
    mode: string;
    frames: number;
    first: ThreeFrameReport;
    last: ThreeFrameReport;
  }> = [];

  for (const scene of spec.scenes) {
    const clock = createFrameClock(scene.durationSec, spec.video.fps);
    const composer = createThreeSceneComposer();
    let first: ThreeFrameReport | undefined;
    let last: ThreeFrameReport | undefined;

    await runSceneLifecycle(
      composer,
      {
        spec,
        scene,
        clock,
        rng: rootRng.fork(`scene:${scene.id}`),
        assets: registry,
        logger,
        config,
      },
      (_ts, report) => {
        hash.update(JSON.stringify(report));
        totalFrames += 1;
        if (!first) first = report;
        last = report;
      },
    );

    sceneSummaries.push({
      sceneId: scene.id,
      mode: scene.compositionMode,
      frames: clock.totalFrames,
      first: first!,
      last: last!,
    });
  }

  return {
    digest: hash.digest("hex"),
    totalFrames,
    sceneSummaries,
  };
}

async function main(): Promise<void> {
  const { specPath, assetsPath } = parseArgs(process.argv.slice(2));
  const pass1 = await runVisualPass(specPath, assetsPath);
  const pass2 = await runVisualPass(specPath, assetsPath);

  if (pass1.digest !== pass2.digest) {
    console.error("Phase 2 Visual Engine determinism check FAILED!");
    process.exit(1);
  }

  console.log("=== Phase 2 Three.js Visual Engine Verification ===");
  console.log(`Total Three.js frames evaluated: ${pass1.totalFrames}`);
  console.log(`Determinism SHA-256 (pass 1 == pass 2): ${pass1.digest}`);
  for (const s of pass1.sceneSummaries) {
    const diag = s.first.sceneDiagnostics;
    console.log(
      `  - ${s.sceneId} [${s.mode}] frames=${s.frames} layers=${diag.layerCount} obj3d=${diag.object3dCount} lights=${diag.lightCount} fog=${diag.hasFog} vfx=${diag.vfxEffectCount}`,
    );
    console.log(
      `      cam: (${s.first.camera.position.x}, ${s.first.camera.position.y}, ${s.first.camera.position.z}) -> (${s.last.camera.position.x}, ${s.last.camera.position.y}, ${s.last.camera.position.z})`,
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
