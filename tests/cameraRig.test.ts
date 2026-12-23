import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as THREE from "three";
import { createFrameClock } from "../src/core/sceneLifecycle.js";
import { applyCameraStateToThree, evaluateCameraState } from "../src/engine/cameraRig.js";
import { CAMERA_PRESETS } from "../src/schema/types.js";

describe("Camera & Cinematography System (16 Presets)", () => {
  it("evaluates all 16 presets cleanly and deterministically", () => {
    const clock = createFrameClock(3, 30);
    const frameStart = clock.atFrame(0);
    const frameMid = clock.atFrame(45);
    const frameEnd = clock.atFrame(89);

    for (const preset of CAMERA_PRESETS) {
      const s0 = evaluateCameraState({ preset, intensity: 0.8 }, frameStart, 3, 12345);
      const sMidA = evaluateCameraState({ preset, intensity: 0.8 }, frameMid, 3, 12345);
      const sMidB = evaluateCameraState({ preset, intensity: 0.8 }, frameMid, 3, 12345);
      const sEnd = evaluateCameraState({ preset, intensity: 0.8 }, frameEnd, 3, 12345);

      assert.deepEqual(sMidA, sMidB, `Preset "${preset}" must be deterministic`);
      for (const state of [s0, sMidA, sEnd]) {
        assert.ok(Number.isFinite(state.position.x));
        assert.ok(Number.isFinite(state.position.y));
        assert.ok(Number.isFinite(state.position.z));
        assert.ok(state.zoom > 0);
      }

      if (preset !== "static" && preset !== "handheld") {
        const moved =
          Math.abs(sEnd.position.x - s0.position.x) +
          Math.abs(sEnd.position.y - s0.position.y) +
          Math.abs(sEnd.position.z - s0.position.z);
        assert.ok(moved > 0.05, `Preset "${preset}" should move camera over scene duration`);
      }
    }
  });

  it("is frame-rate independent (30 FPS vs 60 FPS at identical timeSec)", () => {
    const clock30 = createFrameClock(4, 30);
    const clock60 = createFrameClock(4, 60);

    // t = 1.5s -> frame 45 at 30fps, frame 90 at 60fps
    const state30 = evaluateCameraState(
      { preset: "orbit", intensity: 1.0, easing: "ease_in_out" },
      clock30.atFrame(45),
      4,
      777,
    );
    const state60 = evaluateCameraState(
      { preset: "orbit", intensity: 1.0, easing: "ease_in_out" },
      clock60.atFrame(90),
      4,
      777,
    );

    assert.deepEqual(state30, state60);
  });

  it("applies evaluated camera state accurately to THREE.PerspectiveCamera", () => {
    const clock = createFrameClock(2, 30);
    const state = evaluateCameraState(
      { preset: "whip_pan", intensity: 1.0, direction: "right" },
      clock.atFrame(30),
      2,
      42,
      45,
    );

    const threeCam = new THREE.PerspectiveCamera(42, 9 / 16, 0.1, 100);
    applyCameraStateToThree(threeCam, state);

    assert.equal(threeCam.fov, 45);
    assert.ok(Math.abs(threeCam.position.x - state.position.x) < 1e-6);
    assert.ok(Math.abs(threeCam.position.z - state.position.z) < 1e-6);
  });
});
