import { readFileSync } from "node:fs";
import path from "node:path";
import type { AssetManifest } from "../assets/types.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import { renderProductionHeadless } from "../runtime/headlessRenderer.js";
import type { FrameSinkType, ProductionSpec } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";

function parseArgs(argv: string[]): {
  specPath: string;
  assetsPath?: string;
  sceneFilter?: string;
  sink?: FrameSinkType;
  scale?: number;
} {
  let specPath = "projects/phase2_visual_showcase/production.spec.json";
  let assetsPath: string | undefined;
  let sceneFilter: string | undefined;
  let sink: FrameSinkType | undefined;
  let scale: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--spec" && argv[i + 1]) {
      specPath = argv[i + 1]!;
      i += 1;
    } else if (arg === "--assets" && argv[i + 1]) {
      assetsPath = argv[i + 1]!;
      i += 1;
    } else if (arg === "--scene" && argv[i + 1]) {
      sceneFilter = argv[i + 1]!;
      i += 1;
    } else if (arg === "--sink" && argv[i + 1]) {
      const val = argv[i + 1]!;
      if (val === "png_sequence" || val === "ffmpeg_pipe") {
        sink = val;
      }
      i += 1;
    } else if (arg === "--scale" && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        scale = parsed;
      }
      i += 1;
    }
  }

  return { specPath, assetsPath, sceneFilter, sink, scale };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadEngineConfig();
  const logger = createLogger({ level: config.logLevel, json: config.logJson, scope: "cli:render" });

  const absSpecPath = path.resolve(config.workspaceRoot, args.specPath);
  const rawSpec = JSON.parse(readFileSync(absSpecPath, "utf8")) as ProductionSpec;
  const validated = validateProductionSpec(rawSpec);
  if (!validated.valid || !validated.data) {
    for (const err of validated.errors) {
      logger.error(`[${err.code}] ${err.path}: ${err.message}`);
    }
    process.exit(1);
  }

  const spec = validated.data;
  const manifestRel = args.assetsPath ?? spec.assetManifestPath ?? "assets/manifest.json";
  const manifest = JSON.parse(
    readFileSync(path.resolve(config.workspaceRoot, manifestRel), "utf8"),
  ) as AssetManifest;

  const report = await renderProductionHeadless({
    spec,
    manifest,
    workspaceRoot: config.workspaceRoot,
    logger,
    config,
    sceneFilter: args.sceneFilter,
    frameSinkOverride: args.sink,
    resolutionScaleOverride: args.scale,
    extractQaFrames: true,
    encodeMp4FromPng: true,
  });

  console.log("\n=== Headless Render Summary ===");
  console.log(
    `Project: ${report.projectId} | Channel: ${report.browserChannel} | Elapsed: ${(report.totalElapsedMs / 1000).toFixed(2)}s`,
  );
  for (const s of report.scenes) {
    console.log(
      `  - ${s.sceneId} [${s.compositionMode}] ${s.width}x${s.height} @ ${s.fps}fps (${s.framesRendered} frames, ${s.avgFrameMs}ms/frame) -> ${s.mp4Path ?? s.pngDir}`,
    );
    console.log(
      `      Memory after dispose: geometries=${s.memory.geometriesAfterDispose}, textures=${s.memory.texturesAfterDispose} | QA PNGs: ${s.qaFramePaths.length}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
