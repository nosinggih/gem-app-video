import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { ProductionSpec } from "../src/schema/types.js";
import { validateProductionSpec } from "../src/schema/validator.js";

function loadDemoSpec(): ProductionSpec {
  const specPath = path.resolve(
    process.cwd(),
    "projects/demo_minimal_short/production.spec.json",
  );
  return JSON.parse(readFileSync(specPath, "utf8")) as ProductionSpec;
}

describe("Production Specification Schema Validation", () => {
  it("accepts the demo minimal short specification", () => {
    const spec = loadDemoSpec();
    const result = validateProductionSpec(spec);

    assert.equal(result.valid, true, `Unexpected errors: ${JSON.stringify(result.errors)}`);
    assert.equal(result.errors.length, 0);
    assert.ok(result.data);
    assert.equal(result.data.scenes.length, 3);
    assert.ok(
      result.warnings.some((w) => w.code === "DURATION_OUTSIDE_SHORTS_TARGET"),
      "Expected advisory Shorts target duration warning for 10s demo",
    );
  });

  it("omits Shorts duration warning when total duration is between 60 and 120 seconds", () => {
    const spec = loadDemoSpec();
    spec.scenes[0]!.durationSec = 30;
    spec.scenes[1]!.durationSec = 25;
    spec.scenes[2]!.durationSec = 20;

    const result = validateProductionSpec(spec);
    assert.equal(result.valid, true);
    assert.equal(
      result.warnings.some((w) => w.code === "DURATION_OUTSIDE_SHORTS_TARGET"),
      false,
    );
  });

  it("rejects fractional, zero, and negative scene durations", () => {
    for (const invalidDuration of [3.5, 0, -2, Number.NaN]) {
      const spec = loadDemoSpec();
      spec.scenes[0]!.durationSec = invalidDuration;

      const result = validateProductionSpec(spec);
      assert.equal(result.valid, false);
      assert.ok(
        result.errors.some((e) => e.code === "INVALID_SCENE_DURATION"),
        `Expected INVALID_SCENE_DURATION for ${invalidDuration}`,
      );
    }
  });

  it("rejects hardcoded file paths in asset references", () => {
    const spec = loadDemoSpec();
    spec.scenes[0]!.layers[0]!.assetId = "C:/textures/sky.png";

    const result = validateProductionSpec(spec);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === "HARDCODED_PATH_FORBIDDEN"));
  });

  it("rejects duplicate scene IDs and duplicate layer IDs", () => {
    const spec = loadDemoSpec();
    spec.scenes[1]!.id = spec.scenes[0]!.id;
    spec.scenes[0]!.layers[1]!.id = spec.scenes[0]!.layers[0]!.id;

    const result = validateProductionSpec(spec);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === "DUPLICATE_SCENE_ID"));
    assert.ok(result.errors.some((e) => e.code === "DUPLICATE_LAYER_ID"));
  });

  it("detects circular parentId chains and unknown parentId references", () => {
    const spec = loadDemoSpec();
    spec.scenes[0]!.layers[0]!.parentId = spec.scenes[0]!.layers[1]!.id;
    spec.scenes[0]!.layers[1]!.parentId = spec.scenes[0]!.layers[0]!.id;
    spec.scenes[0]!.layers[2]!.parentId = "non_existent_layer";

    const result = validateProductionSpec(spec);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === "LAYER_PARENT_CYCLE"));
    assert.ok(result.errors.some((e) => e.code === "UNKNOWN_PARENT_LAYER"));
  });

  it("rejects unsupported schemaVersion, invalid camera preset, and invalid anchor", () => {
    const spec = loadDemoSpec() as unknown as Record<string, unknown>;
    spec.schemaVersion = "9.9.9";
    const scenes = spec.scenes as Array<Record<string, unknown>>;
    (scenes[0]!.camera as Record<string, unknown>).preset = "teleport_zoom";
    ((scenes[0]!.layers as Array<Record<string, unknown>>)[0]!).anchor = "floating_corner";

    const result = validateProductionSpec(spec);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.code === "UNSUPPORTED_SCHEMA_VERSION"));
    assert.ok(result.errors.some((e) => e.code === "INVALID_CAMERA_PRESET"));
    assert.ok(result.errors.some((e) => e.code === "INVALID_ANCHOR"));
  });
});
