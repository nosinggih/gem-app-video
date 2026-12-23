import * as THREE from "three";
import { createSeededRandom } from "../core/prng.js";
import type { FrameTimestamp } from "../core/sceneLifecycle.js";
import type { CameraInstruction, Vec3 } from "../schema/types.js";
import { clamp, evaluateEasing, lerp, lerpVec3 } from "./easing.js";

export interface EvaluatedCameraState {
  position: Vec3;
  lookAt: Vec3;
  rotationOffset: Vec3;
  zoom: number;
  fov: number;
}

export interface CameraShakeOffset {
  positionOffset: Vec3;
  rotationOffset: Vec3;
}

const DEFAULT_CAMERA_START: Vec3 = { x: 0, y: 0, z: 5.0 };
const DEFAULT_FOCUS_TARGET: Vec3 = { x: 0, y: 0, z: -2.0 };
const DEFAULT_FOV = 42;

/**
 * Pure, frame-rate-independent evaluator for all 16 cinematography presets.
 * Driven strictly by explicit frame.timeSec / durationSec and deterministic rngSeed.
 */
export function evaluateCameraState(
  cameraSpec: CameraInstruction,
  frame: FrameTimestamp,
  sceneDurationSec: number,
  rngSeed: number,
  baseFov: number = DEFAULT_FOV,
  shakeOffset?: CameraShakeOffset,
): EvaluatedCameraState {
  const effectiveDuration = Math.max(0.001, cameraSpec.durationSec ?? sceneDurationSec);
  const rawProgress = clamp(frame.timeSec / effectiveDuration, 0, 1);

  const startPos: Vec3 = cameraSpec.startPosition
    ? { ...cameraSpec.startPosition }
    : { ...DEFAULT_CAMERA_START };
  const focusTarget: Vec3 = cameraSpec.focusTarget
    ? { ...cameraSpec.focusTarget }
    : { ...DEFAULT_FOCUS_TARGET };
  const intensity = clamp(cameraSpec.intensity ?? 0.6, 0, 3);
  const userRot: Vec3 = cameraSpec.rotation
    ? { ...cameraSpec.rotation }
    : { x: 0, y: 0, z: 0 };

  let position: Vec3 = { ...startPos };
  let lookAt: Vec3 = { ...focusTarget };
  let rotationOffset: Vec3 = { ...userRot };
  let zoom = 1;

  const eased = evaluateEasing(rawProgress, cameraSpec.easing ?? "ease_in_out");

  switch (cameraSpec.preset) {
    case "static": {
      zoom = lerp(1, cameraSpec.zoom ?? 1, eased);
      break;
    }

    case "slow_push_in": {
      const end = cameraSpec.endPosition ?? {
        x: startPos.x,
        y: startPos.y,
        z: startPos.z - 0.75 * intensity,
      };
      position = lerpVec3(startPos, end, eased);
      zoom = lerp(1, cameraSpec.zoom ?? 1 + 0.06 * intensity, eased);
      break;
    }

    case "fast_push_in": {
      const snapT = evaluateEasing(rawProgress, cameraSpec.easing ?? "ease_out_cubic");
      const end = cameraSpec.endPosition ?? {
        x: startPos.x,
        y: startPos.y,
        z: startPos.z - 1.65 * intensity,
      };
      position = lerpVec3(startPos, end, snapT);
      zoom = lerp(1, cameraSpec.zoom ?? 1 + 0.16 * intensity, snapT);
      break;
    }

    case "pull_out": {
      const end = cameraSpec.endPosition ?? {
        x: startPos.x,
        y: startPos.y,
        z: startPos.z + 1.15 * intensity,
      };
      position = lerpVec3(startPos, end, eased);
      zoom = lerp(cameraSpec.zoom ?? 1 + 0.08 * intensity, 1, eased);
      break;
    }

    case "pan_left": {
      const end = cameraSpec.endPosition ?? {
        x: startPos.x - 1.1 * intensity,
        y: startPos.y,
        z: startPos.z,
      };
      position = lerpVec3(startPos, end, eased);
      lookAt = {
        x: focusTarget.x - 0.9 * intensity * eased,
        y: focusTarget.y,
        z: focusTarget.z,
      };
      break;
    }

    case "pan_right": {
      const end = cameraSpec.endPosition ?? {
        x: startPos.x + 1.1 * intensity,
        y: startPos.y,
        z: startPos.z,
      };
      position = lerpVec3(startPos, end, eased);
      lookAt = {
        x: focusTarget.x + 0.9 * intensity * eased,
        y: focusTarget.y,
        z: focusTarget.z,
      };
      break;
    }

    case "tilt_up": {
      const end = cameraSpec.endPosition ?? {
        x: startPos.x,
        y: startPos.y + 0.75 * intensity,
        z: startPos.z,
      };
      position = lerpVec3(startPos, end, eased);
      lookAt = {
        x: focusTarget.x,
        y: focusTarget.y + 1.0 * intensity * eased,
        z: focusTarget.z,
      };
      break;
    }

    case "tilt_down": {
      const end = cameraSpec.endPosition ?? {
        x: startPos.x,
        y: startPos.y - 0.75 * intensity,
        z: startPos.z,
      };
      position = lerpVec3(startPos, end, eased);
      lookAt = {
        x: focusTarget.x,
        y: focusTarget.y - 1.0 * intensity * eased,
        z: focusTarget.z,
      };
      break;
    }

    case "tracking": {
      const dirSign = cameraSpec.direction === "left" ? -1 : 1;
      const end = cameraSpec.endPosition ?? {
        x: startPos.x + dirSign * 1.35 * intensity,
        y: startPos.y + 0.1 * intensity,
        z: startPos.z - 0.25 * intensity,
      };
      position = lerpVec3(startPos, end, eased);
      lookAt = {
        x: focusTarget.x + dirSign * 1.1 * intensity * eased,
        y: focusTarget.y,
        z: focusTarget.z,
      };
      break;
    }

    case "orbit": {
      const dirSign = cameraSpec.direction === "left" ? -1 : 1;
      const dx = startPos.x - focusTarget.x;
      const dz = startPos.z - focusTarget.z;
      const radius = Math.max(0.5, Math.hypot(dx, dz));
      const baseAngle = Math.atan2(dx, dz);
      const sweep = dirSign * 0.42 * intensity;
      const angle = baseAngle + sweep * eased;
      const targetY = cameraSpec.endPosition ? cameraSpec.endPosition.y : startPos.y + 0.15 * intensity;
      position = {
        x: focusTarget.x + Math.sin(angle) * radius,
        y: lerp(startPos.y, targetY, eased),
        z: focusTarget.z + Math.cos(angle) * radius,
      };
      zoom = lerp(1, cameraSpec.zoom ?? 1, eased);
      break;
    }

    case "parallax_move": {
      // Smooth lateral + subtle arc movement designed to accentuate 2.5D depth separation
      const dirSign = cameraSpec.direction === "left" ? -1 : 1;
      const travelX = dirSign * 0.85 * intensity;
      const end = cameraSpec.endPosition ?? {
        x: startPos.x + travelX,
        y: startPos.y + Math.sin(eased * Math.PI) * 0.12 * intensity,
        z: startPos.z - 0.2 * intensity,
      };
      position = lerpVec3(startPos, end, eased);
      // Keep focus gently anchored near midground so foreground/background separate cleanly
      lookAt = {
        x: focusTarget.x + travelX * 0.22 * eased,
        y: focusTarget.y,
        z: focusTarget.z,
      };
      break;
    }

    case "dolly_in": {
      const end = cameraSpec.endPosition ?? {
        x: lerp(startPos.x, focusTarget.x, 0.2 * intensity),
        y: lerp(startPos.y, focusTarget.y, 0.15 * intensity),
        z: startPos.z - 1.35 * intensity,
      };
      position = lerpVec3(startPos, end, eased);
      zoom = lerp(1, cameraSpec.zoom ?? 1, eased);
      break;
    }

    case "dolly_out": {
      const end = cameraSpec.endPosition ?? {
        x: startPos.x,
        y: startPos.y + 0.15 * intensity,
        z: startPos.z + 1.35 * intensity,
      };
      position = lerpVec3(startPos, end, eased);
      zoom = lerp(1, cameraSpec.zoom ?? 1, eased);
      break;
    }

    case "reveal": {
      // Starts low/offset and rises while pulling back to unveil the full scene
      const revealT = evaluateEasing(rawProgress, cameraSpec.easing ?? "ease_out_cubic");
      const startReveal: Vec3 = cameraSpec.startPosition ?? {
        x: startPos.x - 0.35 * intensity,
        y: startPos.y - 0.85 * intensity,
        z: startPos.z - 0.9 * intensity,
      };
      const endReveal: Vec3 = cameraSpec.endPosition ?? {
        x: 0,
        y: 0.1,
        z: startPos.z + 0.45 * intensity,
      };
      position = lerpVec3(startReveal, endReveal, revealT);
      lookAt = {
        x: focusTarget.x,
        y: lerp(focusTarget.y - 0.4 * intensity, focusTarget.y, revealT),
        z: focusTarget.z,
      };
      break;
    }

    case "whip_pan": {
      // Fast S-curve snap pan with slight roll impulse at peak velocity
      const dirSign = cameraSpec.direction === "left" ? -1 : 1;
      const whipT = evaluateEasing(rawProgress, cameraSpec.easing ?? "ease_in_out_cubic");
      const velocityBell = Math.sin(rawProgress * Math.PI);
      const travelX = dirSign * 2.4 * intensity;
      const end = cameraSpec.endPosition ?? {
        x: startPos.x + travelX,
        y: startPos.y,
        z: startPos.z,
      };
      position = lerpVec3(startPos, end, whipT);
      lookAt = {
        x: focusTarget.x + travelX * whipT,
        y: focusTarget.y,
        z: focusTarget.z,
      };
      rotationOffset.z += -dirSign * velocityBell * 0.07 * intensity;
      break;
    }

    case "handheld": {
      // Deterministic multi-frequency organic handheld micro-motion
      const rng = createSeededRandom(rngSeed);
      const p1 = rng.range(0, Math.PI * 2);
      const p2 = rng.range(0, Math.PI * 2);
      const p3 = rng.range(0, Math.PI * 2);
      const p4 = rng.range(0, Math.PI * 2);
      const t = frame.timeSec;

      const driftX = (Math.sin(t * 1.15 + p1) * 0.045 + Math.sin(t * 2.85 + p2) * 0.018) * intensity;
      const driftY = (Math.cos(t * 0.95 + p2) * 0.04 + Math.sin(t * 2.35 + p3) * 0.016) * intensity;
      const driftZ = Math.sin(t * 0.7 + p4) * 0.03 * intensity;
      const roll = (Math.sin(t * 1.45 + p3) * 0.012 + Math.cos(t * 3.1 + p1) * 0.005) * intensity;

      const basePos = cameraSpec.endPosition
        ? lerpVec3(startPos, cameraSpec.endPosition, eased)
        : startPos;
      position = {
        x: basePos.x + driftX,
        y: basePos.y + driftY,
        z: basePos.z + driftZ,
      };
      rotationOffset.z += roll;
      zoom = lerp(1, cameraSpec.zoom ?? 1, eased);
      break;
    }
  }

  if (shakeOffset) {
    position.x += shakeOffset.positionOffset.x;
    position.y += shakeOffset.positionOffset.y;
    position.z += shakeOffset.positionOffset.z;
    rotationOffset.x += shakeOffset.rotationOffset.x;
    rotationOffset.y += shakeOffset.rotationOffset.y;
    rotationOffset.z += shakeOffset.rotationOffset.z;
  }

  return {
    position,
    lookAt,
    rotationOffset,
    zoom: Math.max(0.25, zoom),
    fov: baseFov,
  };
}

export function applyCameraStateToThree(
  camera: THREE.PerspectiveCamera,
  state: EvaluatedCameraState,
): void {
  camera.fov = state.fov;
  camera.zoom = state.zoom;
  camera.position.set(state.position.x, state.position.y, state.position.z);
  camera.lookAt(state.lookAt.x, state.lookAt.y, state.lookAt.z);

  if (
    state.rotationOffset.x !== 0 ||
    state.rotationOffset.y !== 0 ||
    state.rotationOffset.z !== 0
  ) {
    const eulerOffset = new THREE.Euler(
      state.rotationOffset.x,
      state.rotationOffset.y,
      state.rotationOffset.z,
      "YXZ",
    );
    const quatOffset = new THREE.Quaternion().setFromEuler(eulerOffset);
    camera.quaternion.multiply(quatOffset);
  }

  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}
