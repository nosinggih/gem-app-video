import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateEasing } from "../src/engine/easing.js";
import { EASING_TYPES } from "../src/schema/types.js";

describe("Easing Curve Library", () => {
  it("evaluates exact boundary values (0 at t=0, 1 at t=1) for all easing types", () => {
    for (const easing of EASING_TYPES) {
      assert.equal(evaluateEasing(0, easing), 0, `${easing} should start at 0`);
      assert.equal(evaluateEasing(1, easing), 1, `${easing} should end at 1`);
      const mid = evaluateEasing(0.5, easing);
      assert.ok(Number.isFinite(mid), `${easing} midpoint should be finite`);
    }
  });

  it("produces expected overshoot for ease_out_back and spring", () => {
    const backPeak = Math.max(
      ...Array.from({ length: 20 }, (_, i) => evaluateEasing(i / 20, "ease_out_back")),
    );
    assert.ok(backPeak > 1.0, `Expected ease_out_back overshoot > 1.0, got ${backPeak}`);

    const springPeak = Math.max(
      ...Array.from({ length: 40 }, (_, i) => evaluateEasing(i / 40, "spring")),
    );
    assert.ok(springPeak > 1.0, `Expected spring overshoot > 1.0, got ${springPeak}`);
  });
});
