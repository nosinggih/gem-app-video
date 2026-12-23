import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { AssetRegistry } from "../src/assets/registry.js";
import { createLogger } from "../src/core/logger.js";
import { validateProductionSpec } from "../src/schema/validator.js";

describe("Asset Registry & Graceful Fallbacks", () => {
  it("resolves existing manifest assets as loaded", () => {
    const logger = createLogger({ level: "silent" });
    const registry = new AssetRegistry({ baseDir: process.cwd(), logger });
    registry.loadManifestFile("assets/manifest.json");

    const bg = registry.resolveVisual("vis_bg_city_dusk");
    assert.equal(bg.state, "loaded");
    assert.equal(bg.isFallback, false);
    assert.ok(bg.resolvedPath?.endsWith("bg_city_dusk.svg"));

    const character = registry.resolveCharacter("char_narrator_01");
    assert.equal(character.state, "loaded");
    assert.equal(character.isFallback, false);

    const env = registry.resolveEnvironment("env_jakarta_rooftop_01");
    assert.equal(env.state, "loaded");
    assert.equal(env.isFallback, false);
  });

  it("returns deterministic non-fatal fallback when registered file is missing on disk", () => {
    const logger = createLogger({ level: "silent" });
    const registry = new AssetRegistry({ baseDir: process.cwd(), logger });
    registry.loadManifestFile("assets/manifest.json");

    const missingFileAsset = registry.resolveVisual("vis_fg_heat_badge");
    assert.equal(missingFileAsset.state, "fallback");
    assert.equal(missingFileAsset.isFallback, true);
    assert.equal(missingFileAsset.fallback?.color, "#e76f51");
    assert.equal(missingFileAsset.fallback?.reason, "MISSING_FILE_ON_DISK");
    assert.equal(registry.getLoadState("visual", "vis_fg_heat_badge"), "fallback");
  });

  it("never crashes on unregistered IDs and produces deterministic fallback colors", () => {
    const logger = createLogger({ level: "silent" });
    const registryA = new AssetRegistry({ baseDir: process.cwd(), logger });
    const registryB = new AssetRegistry({ baseDir: process.cwd(), logger });

    const resA = registryA.resolveVisual("vis_does_not_exist");
    const resB = registryB.resolveVisual("vis_does_not_exist");

    assert.equal(resA.state, "fallback");
    assert.equal(resA.isFallback, true);
    assert.equal(resA.fallback?.reason, "UNREGISTERED_ASSET_ID");
    assert.equal(resA.fallback?.color, resB.fallback?.color);

    const charFallback = registryA.resolveCharacter("char_missing");
    assert.equal(charFallback.isFallback, true);

    const envFallback = registryA.resolveEnvironment("env_missing");
    assert.equal(envFallback.isFallback, true);
  });

  it("audits all asset references in the demo production spec", () => {
    const logger = createLogger({ level: "silent" });
    const registry = new AssetRegistry({ baseDir: process.cwd(), logger });
    registry.loadManifestFile("assets/manifest.json");

    const specPath = path.resolve(
      process.cwd(),
      "projects/demo_minimal_short/production.spec.json",
    );
    const validated = validateProductionSpec(JSON.parse(readFileSync(specPath, "utf8")));
    assert.equal(validated.valid, true);

    const report = registry.auditSpecAssets(validated.data!);
    assert.ok(report.totalReferences >= 8);
    assert.ok(report.loadedCount >= 7);
    assert.equal(report.fallbackCount, 1);
    assert.equal(
      report.entries.find((e) => e.isFallback)?.id,
      "vis_fg_heat_badge",
    );
  });
});
