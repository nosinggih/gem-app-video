import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateAnimations } from "../src/engine/animation.js";
import { ANIMATION_PRESETS } from "../src/schema/types.js";

describe("Procedural Animation System", () => {
  it("evaluates all animation presets without NaN or invalid opacity", () => {
    for (const preset of ANIMATION_PRESETS) {
      for (const t of [0, 0.25, 0.5, 1.5, 3.0]) {
        const delta = evaluateAnimations([{ preset, intensity: 1 }], t, 3, 0.5);
        assert.ok(Number.isFinite(delta.positionOffset.x));
        assert.ok(Number.isFinite(delta.positionOffset.y));
        assert.ok(Number.isFinite(delta.scaleMultiplier.x));
        assert.ok(Number.isFinite(delta.scaleMultiplier.y));
        assert.ok(delta.opacityMultiplier >= 0 && delta.opacityMultiplier <= 1);
      }
    }
  });

  it("preserves area/volume during squash_stretch (scaleX * scaleY === 1)", () => {
    for (let t = 0; t <= 2.5; t += 0.1) {
      const delta = evaluateAnimations([{ preset: "squash_stretch", intensity: 1.0 }], t, 3, 0.3);
      const area = delta.scaleMultiplier.x * delta.scaleMultiplier.y;
      assert.ok(
        Math.abs(area - 1.0) < 1e-9,
        `Expected volume preservation scaleX*scaleY=1, got ${area} at t=${t}`,
      );
    }
  });

  it("exhibits anticipation crouch before overshoot pop in anticipation_pop", () => {
    const crouch = evaluateAnimations(
      [{ preset: "anticipation_pop", startSec: 0, durationSec: 1.0, intensity: 1.0 }],
      0.15,
      3,
      0,
    );
    const pop = evaluateAnimations(
      [{ preset: "anticipation_pop", startSec: 0, durationSec: 1.0, intensity: 1.0 }],
      0.45,
      3,
      0,
    );
    const settled = evaluateAnimations(
      [{ preset: "anticipation_pop", startSec: 0, durationSec: 1.0, intensity: 1.0 }],
      1.0,
      3,
      0,
    );

    assert.ok(crouch.scaleMultiplier.y < 1.0, "Anticipation phase should crouch vertically");
    assert.ok(crouch.positionOffset.y < 0, "Anticipation phase should dip Y slightly");
    assert.ok(pop.scaleMultiplier.y > 1.0, "Pop phase should stretch vertically");
    assert.ok(Math.abs(settled.scaleMultiplier.y - 1.0) < 1e-4, "Should settle back to 1.0");
  });
});
