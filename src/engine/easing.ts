import type { EasingType, Vec3 } from "../schema/types.js";

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates a named easing curve at normalized time t in [0, 1].
 * Overshooting curves (ease_out_back, spring) may briefly exceed [0, 1]
 * while still starting at 0 and settling at 1.
 */
export function evaluateEasing(t: number, easing: EasingType = "linear"): number {
  const x = clamp(t, 0, 1);
  if (x === 0) return 0;
  if (x === 1) return 1;

  switch (easing) {
    case "linear":
      return x;
    case "ease_in":
      return x * x;
    case "ease_out":
      return 1 - (1 - x) * (1 - x);
    case "ease_in_out":
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case "ease_in_cubic":
      return x * x * x;
    case "ease_out_cubic":
      return 1 - Math.pow(1 - x, 3);
    case "ease_in_out_cubic":
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case "ease_out_back": {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
    case "spring": {
      // Critically/underdamped analytical spring settling smoothly to 1
      const damping = 7.5;
      const omega = 18;
      const envelope = Math.exp(-damping * x);
      const raw = 1 - envelope * (Math.cos(omega * x) + (damping / omega) * Math.sin(omega * x));
      // Blend final 5% to guarantee exact convergence at t = 1
      const tailBlend = smoothstep(0.92, 1.0, x);
      return lerp(raw, 1, tailBlend);
    }
    case "bounce": {
      const n1 = 7.5625;
      const d1 = 2.75;
      if (x < 1 / d1) {
        return n1 * x * x;
      }
      if (x < 2 / d1) {
        const u = x - 1.5 / d1;
        return n1 * u * u + 0.75;
      }
      if (x < 2.5 / d1) {
        const u = x - 2.25 / d1;
        return n1 * u * u + 0.9375;
      }
      const u = x - 2.625 / d1;
      return n1 * u * u + 0.984375;
    }
  }
}
