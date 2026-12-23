import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSeededRandom, deriveSeed } from "../src/core/prng.js";

describe("Deterministic Seeded PRNG", () => {
  it("produces bit-identical sequences for the same seed", () => {
    const rngA = createSeededRandom(424242);
    const rngB = createSeededRandom(424242);

    for (let i = 0; i < 50; i += 1) {
      assert.equal(rngA.next(), rngB.next());
    }
  });

  it("produces different sequences for different seeds", () => {
    const rngA = createSeededRandom(100);
    const rngB = createSeededRandom(101);

    const seqA = Array.from({ length: 10 }, () => rngA.next());
    const seqB = Array.from({ length: 10 }, () => rngB.next());
    assert.notDeepEqual(seqA, seqB);
  });

  it("isolates forked child streams regardless of parent draw count", () => {
    const parentA = createSeededRandom(9999);
    const parentB = createSeededRandom(9999);

    // Advance parentB before forking
    parentB.next();
    parentB.next();
    parentB.next();

    const childA = parentA.fork("scene:hook:particles");
    const childB = parentB.fork("scene:hook:particles");

    assert.equal(childA.seed, deriveSeed(9999, "scene:hook:particles"));
    for (let i = 0; i < 20; i += 1) {
      assert.equal(childA.next(), childB.next());
    }
  });

  it("respects numeric bounds for range() and int()", () => {
    const rng = createSeededRandom(12345);
    for (let i = 0; i < 100; i += 1) {
      const f = rng.range(-5, 10);
      assert.ok(f >= -5 && f < 10);

      const n = rng.int(1, 6);
      assert.ok(Number.isInteger(n) && n >= 1 && n <= 6);
    }
  });
});
