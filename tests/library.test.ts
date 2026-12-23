import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AssetRegistry } from "../src/assets/registry.js";
import { buildSample60sSolarShort } from "../src/cli/buildFromTemplates.js";
import { createLogger } from "../src/core/logger.js";
import { getStylePack, listStylePacks } from "../src/library/stylePacks.js";
import {
  buildLibraryAssetManifest,
  CHARACTER_TEMPLATES,
  CINEMATOGRAPHY_PROFILES,
  ENVIRONMENT_TEMPLATES,
} from "../src/library/templates.js";
import { validateProductionSpec } from "../src/schema/validator.js";

describe("Phase 6 Reusable Creative Library", () => {
  it("provides curated style packs, characters, environments, and cinematography profiles", () => {
    const packs = listStylePacks();
    assert.ok(packs.length >= 4);
    for (const pack of packs) {
      assert.equal(getStylePack(pack.id).id, pack.id);
    }

    assert.ok(CHARACTER_TEMPLATES.length >= 3);
    assert.ok(ENVIRONMENT_TEMPLATES.length >= 4);
    assert.ok(Object.keys(CINEMATOGRAPHY_PROFILES).length >= 6);

    const manifest = buildLibraryAssetManifest();
    assert.equal(manifest.characters.length, CHARACTER_TEMPLATES.length);
    assert.equal(manifest.environments.length, ENVIRONMENT_TEMPLATES.length);
  });

  it("assembles a full 60-second YouTube Short purely from templates with zero warnings and zero fallbacks", () => {
    const spec = buildSample60sSolarShort();
    const validation = validateProductionSpec(spec);

    assert.equal(validation.valid, true, `Errors: ${JSON.stringify(validation.errors)}`);
    assert.equal(
      validation.warnings.length,
      0,
      `Expected 0 warnings for 60s Short, got: ${JSON.stringify(validation.warnings)}`,
    );

    const totalSec = spec.scenes.reduce((sum, s) => sum + s.durationSec, 0);
    assert.equal(totalSec, 60);

    // Every scene must use strictly positive integer durations
    for (const s of spec.scenes) {
      assert.equal(Number.isInteger(s.durationSec), true);
      assert.ok(s.durationSec >= 1);
    }

    // All library assets referenced by the 60s Short must exist on disk (0 fallbacks!)
    const logger = createLogger({ level: "silent" });
    const registry = new AssetRegistry({ baseDir: process.cwd(), logger });
    registry.loadManifestFile("assets/manifest.json");
    const audit = registry.auditSpecAssets(spec);

    assert.ok(audit.totalReferences >= 20);
    assert.equal(
      audit.fallbackCount,
      0,
      `Unexpected fallbacks: ${JSON.stringify(audit.entries.filter((e) => e.isFallback))}`,
    );
  });
});
