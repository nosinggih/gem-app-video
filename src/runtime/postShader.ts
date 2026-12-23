import * as THREE from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import type { VfxPostUniforms } from "../engine/vfx.js";

/**
 * Deterministic screen-space VFX post-processing shader pass.
 * Handles screen_distortion (heat shimmer), directional/radial motion_blur,
 * glow lift, flash pulse, atmospheric grade, and subtle cinematic vignette.
 */
export const VfxPostShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0.0 },
    uGlow: { value: 0.0 },
    uMotionBlur: { value: 0.0 },
    uDistortion: { value: 0.0 },
    uFlash: { value: 0.0 },
    uAtmospheric: { value: 0.0 },
    uVignette: { value: 0.24 },
  },

  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGlow;
    uniform float uMotionBlur;
    uniform float uDistortion;
    uniform float uFlash;
    uniform float uAtmospheric;
    uniform float uVignette;

    varying vec2 vUv;

    void main() {
      vec2 uv = vUv;

      // 1. Heat / screen distortion wave
      if (uDistortion > 0.001) {
        float waveX = sin(uv.y * 36.0 + uTime * 7.5) * 0.0045 * uDistortion;
        float waveY = cos(uv.x * 24.0 + uTime * 6.0) * 0.003 * uDistortion;
        uv = clamp(uv + vec2(waveX, waveY), vec2(0.001), vec2(0.999));
      }

      vec4 baseColor = texture2D(tDiffuse, uv);

      // 2. Subtle directional/radial motion blur
      if (uMotionBlur > 0.001) {
        vec2 dir = (uv - vec2(0.5)) * 0.018 * uMotionBlur;
        vec4 accum = baseColor * 0.4;
        accum += texture2D(tDiffuse, clamp(uv - dir * 1.0, 0.001, 0.999)) * 0.2;
        accum += texture2D(tDiffuse, clamp(uv + dir * 1.0, 0.001, 0.999)) * 0.2;
        accum += texture2D(tDiffuse, clamp(uv - dir * 2.0, 0.001, 0.999)) * 0.1;
        accum += texture2D(tDiffuse, clamp(uv + dir * 2.0, 0.001, 0.999)) * 0.1;
        baseColor = accum;
      }

      // 3. Soft bright-area glow bloom approximation
      if (uGlow > 0.001) {
        vec2 px = vec2(0.0045, 0.0025);
        vec3 blur = (
          texture2D(tDiffuse, clamp(uv + vec2(px.x, 0.0), 0.001, 0.999)).rgb +
          texture2D(tDiffuse, clamp(uv - vec2(px.x, 0.0), 0.001, 0.999)).rgb +
          texture2D(tDiffuse, clamp(uv + vec2(0.0, px.y), 0.001, 0.999)).rgb +
          texture2D(tDiffuse, clamp(uv - vec2(0.0, px.y), 0.001, 0.999)).rgb
        ) * 0.25;
        float luma = dot(blur, vec3(0.299, 0.587, 0.114));
        vec3 bloom = blur * smoothstep(0.42, 0.95, luma) * (0.45 * uGlow);
        baseColor.rgb += bloom;
      }

      // 4. Atmospheric soft contrast haze
      if (uAtmospheric > 0.001) {
        vec3 hazeTint = vec3(0.16, 0.20, 0.30);
        float verticalFactor = smoothstep(0.0, 0.65, 1.0 - uv.y) * 0.16 * uAtmospheric;
        baseColor.rgb = mix(baseColor.rgb, hazeTint, verticalFactor);
      }

      // 5. Flash overlay
      if (uFlash > 0.001) {
        baseColor.rgb = mix(baseColor.rgb, vec3(1.0), clamp(uFlash * 0.72, 0.0, 0.85));
      }

      // 6. Subtle vignette framing
      vec2 centered = uv - vec2(0.5);
      float dist = length(centered * vec2(1.0, 1.15));
      float vig = smoothstep(0.35, 0.95, dist) * uVignette;
      baseColor.rgb *= (1.0 - vig);

      gl_FragColor = vec4(clamp(baseColor.rgb, 0.0, 1.0), baseColor.a);
    }
  `,
};

export function createVfxPostPass(vignette: number = 0.24): ShaderPass {
  const pass = new ShaderPass(VfxPostShader);
  pass.uniforms.uVignette!.value = vignette;
  return pass;
}

export function updateVfxPostPass(
  pass: ShaderPass,
  uniforms: VfxPostUniforms,
  timeSec: number,
): void {
  pass.uniforms.uTime!.value = timeSec;
  pass.uniforms.uGlow!.value = uniforms.glowIntensity;
  pass.uniforms.uMotionBlur!.value = uniforms.motionBlurStrength;
  pass.uniforms.uDistortion!.value = uniforms.screenDistortionStrength;
  pass.uniforms.uFlash!.value = uniforms.flashStrength;
  pass.uniforms.uAtmospheric!.value = uniforms.atmosphericDensity;
}
