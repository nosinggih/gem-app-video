import { readFileSync } from "node:fs";
import path from "node:path";
import { AssetRegistry } from "../assets/registry.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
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

function main(): void {
  const { specPath, assetsPath } = parseArgs(process.argv.slice(2));
  const config = loadEngineConfig();
  const logger = createLogger({ level: config.logLevel, json: config.logJson, scope: "cli:validate" });

  const resolvedSpecPath = path.resolve(config.workspaceRoot, specPath);
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(readFileSync(resolvedSpecPath, "utf8"));
  } catch (error) {
    logger.error("Failed to read or parse production specification JSON", {
      specPath: resolvedSpecPath,
      error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  }

  const result = validateProductionSpec(rawJson);

  for (const warning of result.warnings) {
    logger.warn(`[${warning.code}] ${warning.path}: ${warning.message}`);
  }

  if (!result.valid || !result.data) {
    for (const err of result.errors) {
      logger.error(`[${err.code}] ${err.path}: ${err.message}`);
    }
    logger.error("Specification validation failed", { errorCount: result.errors.length });
    process.exit(1);
  }

  const spec = result.data;
  const totalDurationSec = spec.scenes.reduce((sum, s) => sum + s.durationSec, 0);
  const totalFrames = totalDurationSec * spec.video.fps;

  logger.info("Production specification is valid", {
    schemaVersion: spec.schemaVersion,
    projectId: spec.project.id,
    sceneCount: spec.scenes.length,
    totalDurationSec,
    fps: spec.video.fps,
    totalFrames,
  });

  const manifestPath = assetsPath ?? spec.assetManifestPath;
  if (manifestPath) {
    const registry = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
    registry.loadManifestFile(manifestPath);
    const audit = registry.auditSpecAssets(spec);
    logger.info("Asset audit complete", {
      manifestPath,
      totalReferences: audit.totalReferences,
      loadedCount: audit.loadedCount,
      fallbackCount: audit.fallbackCount,
    });
    for (const entry of audit.entries) {
      if (entry.isFallback) {
        logger.warn("Asset fallback active", {
          category: entry.category,
          id: entry.id,
          referencedBy: entry.referencedBy,
          reason: entry.message,
        });
      }
    }
  }
}

main();
