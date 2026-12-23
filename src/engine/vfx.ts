import * as THREE from "three";
import type { SeededRandom } from "../core/prng.js";
import type { VfxInstruction } from "../schema/types.js";
import type { CameraShakeOffset } from "./cameraRig.js";
import { clamp } from "./easing.js";

export interface VfxPostUniforms {
  glowIntensity: number;
  motionBlurStrength: number;
  screenDistortionStrength: number;
  flashStrength: number;
  impactRingProgress: number;
  atmosphericDensity: number;
}

export interface VfxFrameOutput {
  cameraShake: CameraShakeOffset;
  postUniforms: VfxPostUniforms;
  activeEffectCount: number;
}

export interface VfxSystem {
  readonly rootGroup: THREE.Group;
  readonly effectCount: number;
  update(timeSec: number, sceneDurationSec: number): VfxFrameOutput;
  dispose(): void;
}

interface ParticleSeed {
  baseX: number;
  baseY: number;
  baseZ: number;
  velX: number;
  velY: number;
  velZ: number;
  phase: number;
}

interface ParticleEffectEntry {
  kind: "particles" | "dust" | "smoke" | "sparks" | "atmospheric";
  instruction: VfxInstruction;
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  texture: THREE.DataTexture;
  seeds: ParticleSeed[];
  boundsY: number;
}

interface SpeedLinesEntry {
  instruction: VfxInstruction;
  lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  baseAngles: number[];
  baseRadii: number[];
  baseSpeeds: number[];
}

interface OverlayQuadEntry {
  kind: "light_rays" | "glow" | "flash" | "impact";
  instruction: VfxInstruction;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  texture?: THREE.DataTexture;
}

/**
 * Generates a deterministic soft radial alpha sprite texture (white RGB + radial alpha)
 * so particles, dust, smoke, sparks, and glow render as smooth circles instead of squares.
 */
function createRadialSoftTexture(size: number = 32, power: number = 2.0): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const dist = Math.min(1, Math.hypot(dx, dy));
      const alpha = Math.pow(1 - dist, power);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft feathered volumetric beam texture for light_rays (zero hard edges).
 */
function createSoftBeamTexture(size: number = 32): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / (size - 1); // 0 = bottom, 1 = top
    const verticalFade = Math.sin(v * Math.PI) * (0.35 + 0.65 * v);
    for (let x = 0; x < size; x += 1) {
      const u = x / (size - 1);
      const horizDist = Math.abs(u - 0.5) * 2;
      const horizFade = Math.pow(Math.max(0, 1 - horizDist), 2.4);
      const alpha = verticalFade * horizFade;
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function wrapRange(value: number, min: number, max: number): number {
  const span = max - min;
  if (span <= 0) return min;
  return ((((value - min) % span) + span) % span) + min;
}

function computeEffectEnvelope(
  inst: VfxInstruction,
  timeSec: number,
  sceneDurationSec: number,
): { active: boolean; localT: number } {
  const start = inst.startSec ?? 0;
  const duration = inst.durationSec ?? Math.max(0.001, sceneDurationSec - start);
  if (timeSec < start || timeSec > start + duration) {
    return { active: false, localT: 0 };
  }
  return { active: true, localT: clamp((timeSec - start) / Math.max(0.001, duration), 0, 1) };
}

export function buildVfxSystem(options: {
  threeScene: THREE.Scene;
  instructions: readonly VfxInstruction[] | undefined;
  rng: SeededRandom;
  defaultColor: string;
}): VfxSystem {
  const { threeScene, instructions = [], rng, defaultColor } = options;

  const rootGroup = new THREE.Group();
  rootGroup.name = "vfx:root";

  const particleEntries: ParticleEffectEntry[] = [];
  const speedLinesEntries: SpeedLinesEntry[] = [];
  const overlayEntries: OverlayQuadEntry[] = [];
  const cameraShakeEntries: Array<{ instruction: VfxInstruction; phase: number }> = [];
  const uniformOnlyEntries: VfxInstruction[] = [];

  for (let i = 0; i < instructions.length; i += 1) {
    const inst = instructions[i]!;
    const fxRng = rng.fork(`vfx:${inst.type}:${i}`);
    const colorHex = inst.color ?? defaultColor;

    switch (inst.type) {
      case "particles":
      case "dust":
      case "smoke":
      case "sparks":
      case "atmospheric": {
        const count =
          inst.type === "smoke" ? 45 : inst.type === "sparks" ? 80 : inst.type === "dust" ? 90 : 70;
        const seeds: ParticleSeed[] = [];
        const positions = new Float32Array(count * 3);

        for (let p = 0; p < count; p += 1) {
          const baseX = fxRng.range(-3.2, 3.2);
          const baseY = fxRng.range(-4.5, 4.5);
          const baseZ = fxRng.range(-6.0, 1.5);
          const velX =
            inst.type === "sparks"
              ? fxRng.range(-1.4, 1.4)
              : inst.type === "smoke"
                ? fxRng.range(-0.15, 0.15)
                : fxRng.range(-0.25, 0.25);
          const velY =
            inst.type === "sparks"
              ? fxRng.range(0.6, 2.2)
              : inst.type === "smoke"
                ? fxRng.range(0.35, 0.9)
                : fxRng.range(-0.18, 0.28);
          const velZ = fxRng.range(-0.1, 0.1);
          const phase = fxRng.range(0, Math.PI * 2);

          seeds.push({ baseX, baseY, baseZ, velX, velY, velZ, phase });
          positions[p * 3] = baseX;
          positions[p * 3 + 1] = baseY;
          positions[p * 3 + 2] = baseZ;
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));

        const size =
          inst.type === "smoke" ? 0.52 : inst.type === "sparks" ? 0.11 : inst.type === "dust" ? 0.08 : 0.12;
        const spriteTexture = createRadialSoftTexture(
          32,
          inst.type === "smoke" ? 1.5 : inst.type === "sparks" ? 2.6 : 2.0,
        );
        const material = new THREE.PointsMaterial({
          color: new THREE.Color(colorHex),
          map: spriteTexture,
          size,
          transparent: true,
          opacity: clamp((inst.type === "smoke" ? 0.35 : 0.72) * inst.intensity, 0.05, 0.95),
          alphaTest: 0.01,
          depthWrite: false,
          blending: inst.type === "sparks" ? THREE.AdditiveBlending : THREE.NormalBlending,
        });

        const points = new THREE.Points(geometry, material);
        points.name = `vfx:${inst.type}:${i}`;
        points.renderOrder = 300 + i;
        rootGroup.add(points);

        particleEntries.push({
          kind: inst.type,
          instruction: inst,
          points,
          texture: spriteTexture,
          seeds,
          boundsY: 4.5,
        });
        break;
      }

      case "speed_lines": {
        const lineCount = 36;
        const positions = new Float32Array(lineCount * 2 * 3);
        const baseAngles: number[] = [];
        const baseRadii: number[] = [];
        const baseSpeeds: number[] = [];

        for (let l = 0; l < lineCount; l += 1) {
          baseAngles.push((l / lineCount) * Math.PI * 2 + fxRng.range(-0.06, 0.06));
          baseRadii.push(fxRng.range(1.1, 2.4));
          baseSpeeds.push(fxRng.range(1.5, 3.2));
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        const material = new THREE.LineBasicMaterial({
          color: new THREE.Color(colorHex),
          transparent: true,
          opacity: clamp(0.6 * inst.intensity, 0, 1),
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });

        const lines = new THREE.LineSegments(geometry, material);
        lines.name = `vfx:speed_lines:${i}`;
        lines.renderOrder = 350 + i;
        rootGroup.add(lines);

        speedLinesEntries.push({
          instruction: inst,
          lines,
          baseAngles,
          baseRadii,
          baseSpeeds,
        });
        break;
      }

      case "light_rays":
      case "glow":
      case "flash":
      case "impact": {
        const geometry =
          inst.type === "impact"
            ? new THREE.RingGeometry(0.45, 0.58, 32)
            : inst.type === "light_rays"
              ? new THREE.PlaneGeometry(2.6, 8.5)
              : new THREE.PlaneGeometry(6.0, 10.0);

        const overlayTexture =
          inst.type === "light_rays"
            ? createSoftBeamTexture(32)
            : inst.type === "glow"
              ? createRadialSoftTexture(32, 2.2)
              : undefined;

        const material = new THREE.MeshBasicMaterial({
          color: new THREE.Color(colorHex),
          map: overlayTexture ?? null,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
        });

        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `vfx:${inst.type}:${i}`;
        mesh.position.set(
          inst.type === "light_rays" ? -0.6 : 0,
          inst.type === "light_rays" ? 0.8 : 0,
          inst.type === "flash" ? 2.2 : inst.type === "impact" ? 0.5 : -0.5,
        );
        if (inst.type === "light_rays") {
          mesh.rotation.z = -0.32;
        }
        mesh.renderOrder = 400 + i;
        rootGroup.add(mesh);

        overlayEntries.push({
          kind: inst.type,
          instruction: inst,
          mesh,
          texture: overlayTexture,
        });
        break;
      }

      case "fog": {
        const density = clamp(0.03 * inst.intensity, 0.001, 0.15);
        threeScene.fog = new THREE.FogExp2(colorHex, density);
        uniformOnlyEntries.push(inst);
        break;
      }

      case "camera_shake": {
        cameraShakeEntries.push({
          instruction: inst,
          phase: fxRng.range(0, Math.PI * 2),
        });
        break;
      }

      case "motion_blur":
      case "screen_distortion": {
        uniformOnlyEntries.push(inst);
        break;
      }
    }
  }

  return {
    rootGroup,
    effectCount: instructions.length,

    update(timeSec: number, sceneDurationSec: number): VfxFrameOutput {
      const cameraShake: CameraShakeOffset = {
        positionOffset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0 },
      };

      const postUniforms: VfxPostUniforms = {
        glowIntensity: 0,
        motionBlurStrength: 0,
        screenDistortionStrength: 0,
        flashStrength: 0,
        impactRingProgress: 0,
        atmosphericDensity: 0,
      };

      let activeEffectCount = 0;

      // 1. Update deterministic particles (pure function of timeSec — jump-to-frame safe!)
      for (const entry of particleEntries) {
        const env = computeEffectEnvelope(entry.instruction, timeSec, sceneDurationSec);
        entry.points.visible = env.active;
        if (!env.active) continue;
        activeEffectCount += 1;

        if (entry.kind === "atmospheric") {
          postUniforms.atmosphericDensity = Math.max(
            postUniforms.atmosphericDensity,
            clamp(entry.instruction.intensity, 0, 1),
          );
        }

        const posAttr = entry.points.geometry.getAttribute("position") as THREE.BufferAttribute;
        for (let p = 0; p < entry.seeds.length; p += 1) {
          const s = entry.seeds[p]!;
          const x = wrapRange(
            s.baseX + s.velX * timeSec + Math.sin(timeSec * 1.4 + s.phase) * 0.15,
            -3.5,
            3.5,
          );
          const y = wrapRange(s.baseY + s.velY * timeSec, -entry.boundsY, entry.boundsY);
          const z = wrapRange(s.baseZ + s.velZ * timeSec, -6.5, 2.0);
          posAttr.setXYZ(p, x, y, z);
        }
        posAttr.needsUpdate = true;
      }

      // 2. Update speed lines
      for (const entry of speedLinesEntries) {
        const env = computeEffectEnvelope(entry.instruction, timeSec, sceneDurationSec);
        entry.lines.visible = env.active;
        if (!env.active) continue;
        activeEffectCount += 1;

        const posAttr = entry.lines.geometry.getAttribute("position") as THREE.BufferAttribute;
        for (let l = 0; l < entry.baseAngles.length; l += 1) {
          const angle = entry.baseAngles[l]!;
          const rInner = entry.baseRadii[l]! + Math.sin(timeSec * entry.baseSpeeds[l]! + l) * 0.25;
          const rOuter = rInner + 1.6 * entry.instruction.intensity;
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          posAttr.setXYZ(l * 2, cosA * rInner, sinA * rInner, 0.8);
          posAttr.setXYZ(l * 2 + 1, cosA * rOuter, sinA * rOuter, 0.8);
        }
        posAttr.needsUpdate = true;
      }

      // 3. Update volumetric / overlay quads (light_rays, glow, flash, impact)
      for (const entry of overlayEntries) {
        const env = computeEffectEnvelope(entry.instruction, timeSec, sceneDurationSec);
        entry.mesh.visible = env.active;
        if (!env.active) continue;
        activeEffectCount += 1;

        const intensity = clamp(entry.instruction.intensity, 0, 2);
        switch (entry.kind) {
          case "light_rays": {
            const pulse = 0.75 + 0.25 * Math.sin(timeSec * 1.7);
            entry.mesh.material.opacity = clamp(0.18 * intensity * pulse, 0, 0.6);
            entry.mesh.position.x = -0.8 + Math.sin(timeSec * 0.6) * 0.25;
            break;
          }
          case "glow": {
            const strength = clamp(0.22 * intensity, 0, 0.75);
            entry.mesh.material.opacity = strength;
            postUniforms.glowIntensity = Math.max(postUniforms.glowIntensity, intensity);
            break;
          }
          case "flash": {
            // Sharp attack, smooth exponential decay
            const decay = Math.exp(-8.0 * env.localT);
            const strength = clamp(decay * intensity, 0, 1);
            entry.mesh.material.opacity = strength * 0.85;
            postUniforms.flashStrength = Math.max(postUniforms.flashStrength, strength);
            break;
          }
          case "impact": {
            const scale = 0.35 + env.localT * 3.8 * intensity;
            entry.mesh.scale.set(scale, scale, 1);
            entry.mesh.material.opacity = clamp((1 - env.localT) * 0.85 * intensity, 0, 1);
            postUniforms.impactRingProgress = env.localT;
            break;
          }
        }
      }

      // 4. Deterministic camera shake
      for (const entry of cameraShakeEntries) {
        const env = computeEffectEnvelope(entry.instruction, timeSec, sceneDurationSec);
        if (!env.active) continue;
        activeEffectCount += 1;

        const amp = 0.08 * entry.instruction.intensity * (1 - env.localT * 0.35);
        cameraShake.positionOffset.x +=
          (Math.sin(timeSec * 29.0 + entry.phase) * 0.6 +
            Math.cos(timeSec * 47.0 + entry.phase * 1.3) * 0.4) *
          amp;
        cameraShake.positionOffset.y +=
          (Math.cos(timeSec * 31.0 + entry.phase * 0.7) * 0.6 +
            Math.sin(timeSec * 53.0 + entry.phase) * 0.4) *
          amp;
        cameraShake.rotationOffset.z += Math.sin(timeSec * 23.0 + entry.phase) * amp * 0.45;
      }

      // 5. Uniform-only post-processing modifiers
      for (const inst of uniformOnlyEntries) {
        const env = computeEffectEnvelope(inst, timeSec, sceneDurationSec);
        if (!env.active) continue;
        activeEffectCount += 1;

        if (inst.type === "motion_blur") {
          postUniforms.motionBlurStrength = Math.max(
            postUniforms.motionBlurStrength,
            clamp(inst.intensity, 0, 1),
          );
        } else if (inst.type === "screen_distortion") {
          postUniforms.screenDistortionStrength = Math.max(
            postUniforms.screenDistortionStrength,
            clamp(inst.intensity, 0, 1),
          );
        }
      }

      rootGroup.updateMatrixWorld(true);

      return {
        cameraShake,
        postUniforms,
        activeEffectCount,
      };
    },

    dispose(): void {
      for (const entry of particleEntries) {
        entry.points.geometry.dispose();
        entry.points.material.dispose();
        entry.texture.dispose();
      }
      for (const entry of speedLinesEntries) {
        entry.lines.geometry.dispose();
        entry.lines.material.dispose();
      }
      for (const entry of overlayEntries) {
        entry.mesh.geometry.dispose();
        entry.mesh.material.dispose();
        entry.texture?.dispose();
      }
      particleEntries.length = 0;
      speedLinesEntries.length = 0;
      overlayEntries.length = 0;
      cameraShakeEntries.length = 0;
      uniformOnlyEntries.length = 0;
      rootGroup.clear();
    },
  };
}
