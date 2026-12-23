import type { AnimationInstruction, Vec3 } from "../schema/types.js";
import { clamp, evaluateEasing, lerp } from "./easing.js";

export interface AnimatedTransformDelta {
  positionOffset: Vec3;
  rotationOffset: Vec3;
  scaleMultiplier: Vec3;
  opacityMultiplier: number;
}

export function createNeutralTransformDelta(): AnimatedTransformDelta {
  return {
    positionOffset: { x: 0, y: 0, z: 0 },
    rotationOffset: { x: 0, y: 0, z: 0 },
    scaleMultiplier: { x: 1, y: 1, z: 1 },
    opacityMultiplier: 1,
  };
}

function getNumberParam(
  params: Record<string, number | string | boolean> | undefined,
  key: string,
  fallback: number,
): number {
  const val = params?.[key];
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

/**
 * Deterministically evaluates procedural animation instructions at explicit timeSec.
 * Supports Disney/classical animation principles:
 * - Anticipation (anticipation_pop)
 * - Squash and Stretch (squash_stretch — volume-preserving)
 * - Follow Through (follow_through — damped settling overshoot)
 * - Overlapping Action (overlapping_sway — phase-delayed secondary motion)
 * - Secondary Motion (secondary_bob, breathe, float)
 * - Timing & Spacing (non-linear easing curves)
 */
export function evaluateAnimations(
  animations: readonly AnimationInstruction[] | undefined,
  timeSec: number,
  sceneDurationSec: number,
  phaseSeed: number,
): AnimatedTransformDelta {
  const out = createNeutralTransformDelta();
  if (!animations || animations.length === 0) {
    return out;
  }

  const sceneProgress = sceneDurationSec > 0 ? clamp(timeSec / sceneDurationSec, 0, 1) : 0;

  for (let i = 0; i < animations.length; i += 1) {
    const anim = animations[i]!;
    const intensity = anim.intensity ?? 1;
    const startSec = anim.startSec ?? 0;
    const durationSec = Math.max(0.001, anim.durationSec ?? sceneDurationSec);
    const localElapsed = timeSec - startSec;
    const localT = clamp(localElapsed / durationSec, 0, 1);
    const phase = (anim.phaseOffset ?? 0) + phaseSeed + i * 0.73;

    switch (anim.preset) {
      case "none":
        break;

      case "fade_in": {
        const eased = evaluateEasing(localT, anim.easing ?? "ease_out");
        out.opacityMultiplier *= clamp(eased, 0, 1);
        break;
      }

      case "fade_out": {
        const eased = evaluateEasing(localT, anim.easing ?? "ease_in");
        out.opacityMultiplier *= clamp(1 - eased, 0, 1);
        break;
      }

      case "slide_in": {
        const eased = evaluateEasing(localT, anim.easing ?? "ease_out_cubic");
        const offsetX = getNumberParam(anim.params, "offsetX", -0.8);
        const offsetY = getNumberParam(anim.params, "offsetY", 0);
        const remaining = 1 - eased;
        out.positionOffset.x += offsetX * remaining * intensity;
        out.positionOffset.y += offsetY * remaining * intensity;
        break;
      }

      case "float": {
        const freq = getNumberParam(anim.params, "frequency", 2.0);
        const ampY = getNumberParam(anim.params, "amplitudeY", 0.08);
        const ampX = getNumberParam(anim.params, "amplitudeX", 0.02);
        out.positionOffset.y += Math.sin(timeSec * freq + phase) * ampY * intensity;
        out.positionOffset.x += Math.cos(timeSec * (freq * 0.65) + phase) * ampX * intensity;
        break;
      }

      case "breathe": {
        const freq = getNumberParam(anim.params, "frequency", 1.8);
        const wave = Math.sin(timeSec * freq + phase);
        const scaleY = 1 + wave * 0.03 * intensity;
        const scaleX = 1 - wave * 0.015 * intensity;
        out.scaleMultiplier.x *= scaleX;
        out.scaleMultiplier.y *= scaleY;
        break;
      }

      case "anticipation_pop": {
        // 3-phase classical motion:
        // [0.00 - 0.22]: Anticipation crouch/compress (scales down slightly, dips Y)
        // [0.22 - 0.62]: Snap pop overshoot above 1.0
        // [0.62 - 1.00]: Damped follow-through settle to 1.0
        let sx = 1;
        let sy = 1;
        let dy = 0;

        if (localT < 0.22) {
          const p = evaluateEasing(localT / 0.22, "ease_in_out");
          sx = lerp(1, 1 + 0.12 * intensity, p);
          sy = lerp(1, 1 - 0.16 * intensity, p);
          dy = -0.05 * intensity * p;
        } else if (localT < 0.62) {
          const p = evaluateEasing((localT - 0.22) / 0.4, anim.easing ?? "ease_out_back");
          sx = lerp(1 + 0.12 * intensity, 1 - 0.06 * intensity, clamp(p, 0, 1.3));
          sy = lerp(1 - 0.16 * intensity, 1 + 0.12 * intensity, clamp(p, 0, 1.3));
          dy = lerp(-0.05 * intensity, 0.09 * intensity, clamp(p, 0, 1.2));
        } else {
          const p = evaluateEasing((localT - 0.62) / 0.38, "spring");
          sx = lerp(1 - 0.06 * intensity, 1, p);
          sy = lerp(1 + 0.12 * intensity, 1, p);
          dy = lerp(0.09 * intensity, 0, p);
        }

        out.scaleMultiplier.x *= Math.max(0.1, sx);
        out.scaleMultiplier.y *= Math.max(0.1, sy);
        out.positionOffset.y += dy;
        break;
      }

      case "squash_stretch": {
        // Volume-preserving squash & stretch: scaleX * scaleY === 1
        const freq = getNumberParam(anim.params, "frequency", 3.2);
        const amount = clamp(0.14 * intensity, 0, 0.45);
        const wave = Math.sin(timeSec * freq + phase);
        const stretchY = Math.exp(wave * amount);
        const squashX = 1 / stretchY;
        out.scaleMultiplier.x *= squashX;
        out.scaleMultiplier.y *= stretchY;
        out.positionOffset.y += Math.max(0, wave) * 0.06 * intensity;
        break;
      }

      case "follow_through": {
        // Primary displacement plus damped rotational follow-through overshoot
        const travelX = getNumberParam(anim.params, "travelX", 0.35);
        const primary = evaluateEasing(localT, anim.easing ?? "ease_out_cubic");
        out.positionOffset.x += travelX * (primary - 1) * intensity;

        // Damped oscillation of rotation Z peaking right after primary deceleration
        const decay = Math.exp(-5.5 * localT);
        const tilt = Math.sin(localT * Math.PI * 3.0) * decay * 0.14 * intensity;
        out.rotationOffset.z += tilt;
        break;
      }

      case "overlapping_sway": {
        // Phase-delayed rotational sway + slight horizontal lag (hair/cloth/prop feel)
        const lagSec = getNumberParam(anim.params, "lagSec", 0.18);
        const freq = getNumberParam(anim.params, "frequency", 2.2);
        const delayedT = Math.max(0, timeSec - lagSec);
        const sway = Math.sin(delayedT * freq + phase);
        const secondaryHarmonic = Math.sin(delayedT * freq * 2.0 + phase + 0.8) * 0.3;
        out.rotationOffset.z += (sway + secondaryHarmonic) * 0.08 * intensity;
        out.positionOffset.x += sway * 0.03 * intensity;
        break;
      }

      case "secondary_bob": {
        const freq = getNumberParam(anim.params, "frequency", 2.8);
        const bob = Math.abs(Math.sin(timeSec * freq + phase));
        const tilt = Math.cos(timeSec * freq + phase);
        out.positionOffset.y += bob * 0.05 * intensity;
        out.rotationOffset.z += tilt * 0.035 * intensity;
        break;
      }

      case "drift": {
        const speedX = getNumberParam(anim.params, "speedX", 0.3);
        const speedY = getNumberParam(anim.params, "speedY", 0.0);
        const easedProgress = evaluateEasing(sceneProgress, anim.easing ?? "linear");
        out.positionOffset.x += easedProgress * speedX * intensity;
        out.positionOffset.y += easedProgress * speedY * intensity;
        break;
      }
    }
  }

  out.opacityMultiplier = clamp(out.opacityMultiplier, 0, 1);
  return out;
}
