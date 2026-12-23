import * as THREE from "three";
import type { FrameTimestamp, SceneContext, SceneModule } from "../core/sceneLifecycle.js";
import type { CompositionMode, Vec3 } from "../schema/types.js";
import {
  applyCameraStateToThree,
  evaluateCameraState,
  type EvaluatedCameraState,
} from "./cameraRig.js";
import { buildEnvironment3DSystem, type Environment3DSystem } from "./environment3d.js";
import {
  buildLayer25DSystem,
  createProceduralTextureProvider,
  type Layer25DSystem,
  type TextureProvider,
} from "./layer25d.js";
import { buildVfxSystem, type VfxFrameOutput, type VfxSystem } from "./vfx.js";

export interface ThreeSceneState {
  readonly threeScene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly compositionMode: CompositionMode;
  readonly layerSystem: Layer25DSystem;
  readonly env3DSystem: Environment3DSystem;
  readonly vfxSystem: VfxSystem;
  readonly baseFov: number;
  readonly cameraRngSeed: number;
  lastCameraState?: EvaluatedCameraState;
  lastVfxOutput?: VfxFrameOutput;
  disposed: boolean;
}

export interface ThreeLayerWorldSnapshot {
  id: string;
  visible: boolean;
  worldPosition: Vec3;
  worldScale: Vec3;
  renderOrder: number;
  opacity: number;
  isFallback: boolean;
}

export interface ThreeObject3DWorldSnapshot {
  id: string;
  worldPosition: Vec3;
  rotation: Vec3;
  scale: Vec3;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface ThreeFrameReport {
  sceneId: string;
  compositionMode: CompositionMode;
  frameIndex: number;
  timeSec: number;
  camera: EvaluatedCameraState;
  vfx: VfxFrameOutput;
  layers: ThreeLayerWorldSnapshot[];
  objects3d: ThreeObject3DWorldSnapshot[];
  sceneDiagnostics: {
    lightCount: number;
    hasFog: boolean;
    layerCount: number;
    object3dCount: number;
    vfxEffectCount: number;
  };
}

export interface ThreeSceneComposerOptions {
  textureProvider?: TextureProvider;
  /**
   * Optional hook called on each render(frame) step (used by Phase 3 headless WebGL runtime
   * to invoke WebGLRenderer / EffectComposer and export frame pixels).
   */
  onRenderWebGL?: (state: ThreeSceneState, frame: FrameTimestamp) => Promise<void> | void;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function roundVec3(v: Vec3): Vec3 {
  return { x: round4(v.x), y: round4(v.y), z: round4(v.z) };
}

/**
 * Unified Three.js Scene Composer supporting Mode 1 (2.5D), Mode 2 (3D),
 * and Mode 3 (Hybrid) with deterministic updates and full GPU resource disposal.
 */
export function createThreeSceneComposer(
  options: ThreeSceneComposerOptions = {},
): SceneModule<ThreeSceneState, ThreeFrameReport> {
  return {
    async init(ctx: SceneContext): Promise<ThreeSceneState> {
      const threeScene = new THREE.Scene();
      threeScene.name = `scene:${ctx.scene.id}`;

      const aspect = ctx.spec.video.width / ctx.spec.video.height;
      const envRes = ctx.scene.environmentId
        ? ctx.assets.resolveEnvironment(ctx.scene.environmentId)
        : undefined;
      const baseFov = envRes?.asset?.cameraDefaults.fov ?? 42;
      const cameraStartZ = ctx.scene.camera.startPosition?.z ?? 5.0;

      const camera = new THREE.PerspectiveCamera(baseFov, aspect, 0.1, 120);
      camera.name = `camera:${ctx.scene.id}`;

      const textureProvider =
        options.textureProvider ?? createProceduralTextureProvider(ctx.assets);

      const env3DSystem = buildEnvironment3DSystem({
        threeScene,
        sceneSpec: ctx.scene,
        style: ctx.spec.style,
        environment: envRes?.asset,
        phaseSeedForObject: (objectId) =>
          ctx.rng.fork(`obj3d:${objectId}`).range(0, Math.PI * 2),
      });
      threeScene.add(env3DSystem.rootGroup);

      const layerSystem = await buildLayer25DSystem({
        sceneSpec: ctx.scene,
        assets: ctx.assets,
        textureProvider,
        fovDeg: baseFov,
        aspect,
        cameraStartZ,
        textColor: ctx.spec.style.palette.text,
        fallbackBgColor: ctx.spec.style.palette.background,
        phaseSeedForLayer: (layerId) =>
          ctx.rng.fork(`layer:${layerId}`).range(0, Math.PI * 2),
      });
      threeScene.add(layerSystem.rootGroup);

      const vfxSystem = buildVfxSystem({
        threeScene,
        instructions: ctx.scene.vfx,
        rng: ctx.rng.fork("vfx"),
        defaultColor: ctx.spec.style.palette.accent,
      });
      threeScene.add(vfxSystem.rootGroup);

      const cameraRngSeed = ctx.rng.fork("camera").seed;

      return {
        threeScene,
        camera,
        compositionMode: ctx.scene.compositionMode,
        layerSystem,
        env3DSystem,
        vfxSystem,
        baseFov,
        cameraRngSeed,
        disposed: false,
      };
    },

    update(frame: FrameTimestamp, state: ThreeSceneState, ctx: SceneContext): void {
      const durationSec = ctx.scene.durationSec;

      state.env3DSystem.update(frame.timeSec, durationSec);
      state.layerSystem.update(frame.timeSec, durationSec);
      const vfxOut = state.vfxSystem.update(frame.timeSec, durationSec);

      const camState = evaluateCameraState(
        ctx.scene.camera,
        frame,
        durationSec,
        state.cameraRngSeed,
        state.baseFov,
        vfxOut.cameraShake,
      );
      applyCameraStateToThree(state.camera, camState);

      state.threeScene.updateMatrixWorld(true);
      state.lastCameraState = camState;
      state.lastVfxOutput = vfxOut;
    },

    async render(
      frame: FrameTimestamp,
      state: ThreeSceneState,
      ctx: SceneContext,
    ): Promise<ThreeFrameReport> {
      if (options.onRenderWebGL) {
        await options.onRenderWebGL(state, frame);
      }

      const tmpPos = new THREE.Vector3();
      const tmpScale = new THREE.Vector3();

      const layers: ThreeLayerWorldSnapshot[] = state.layerSystem.orderedNodes.map((node) => {
        node.pivotGroup.getWorldPosition(tmpPos);
        node.pivotGroup.getWorldScale(tmpScale);
        return {
          id: node.spec.id,
          visible: node.pivotGroup.visible,
          worldPosition: roundVec3({ x: tmpPos.x, y: tmpPos.y, z: tmpPos.z }),
          worldScale: roundVec3({ x: tmpScale.x, y: tmpScale.y, z: tmpScale.z }),
          renderOrder: node.mesh.renderOrder,
          opacity: round4(node.mesh.material.opacity),
          isFallback: node.isFallback,
        };
      });

      const objects3d: ThreeObject3DWorldSnapshot[] = state.env3DSystem.orderedObjects.map(
        (node) => {
          node.mesh.getWorldPosition(tmpPos);
          return {
            id: node.spec.id,
            worldPosition: roundVec3({ x: tmpPos.x, y: tmpPos.y, z: tmpPos.z }),
            rotation: roundVec3({
              x: node.mesh.rotation.x,
              y: node.mesh.rotation.y,
              z: node.mesh.rotation.z,
            }),
            scale: roundVec3({
              x: node.mesh.scale.x,
              y: node.mesh.scale.y,
              z: node.mesh.scale.z,
            }),
            castShadow: node.mesh.castShadow,
            receiveShadow: node.mesh.receiveShadow,
          };
        },
      );

      const cam = state.lastCameraState!;
      const vfx = state.lastVfxOutput!;

      return {
        sceneId: ctx.scene.id,
        compositionMode: state.compositionMode,
        frameIndex: frame.frameIndex,
        timeSec: round4(frame.timeSec),
        camera: {
          position: roundVec3(cam.position),
          lookAt: roundVec3(cam.lookAt),
          rotationOffset: roundVec3(cam.rotationOffset),
          zoom: round4(cam.zoom),
          fov: cam.fov,
        },
        vfx: {
          activeEffectCount: vfx.activeEffectCount,
          cameraShake: {
            positionOffset: roundVec3(vfx.cameraShake.positionOffset),
            rotationOffset: roundVec3(vfx.cameraShake.rotationOffset),
          },
          postUniforms: {
            glowIntensity: round4(vfx.postUniforms.glowIntensity),
            motionBlurStrength: round4(vfx.postUniforms.motionBlurStrength),
            screenDistortionStrength: round4(vfx.postUniforms.screenDistortionStrength),
            flashStrength: round4(vfx.postUniforms.flashStrength),
            impactRingProgress: round4(vfx.postUniforms.impactRingProgress),
            atmosphericDensity: round4(vfx.postUniforms.atmosphericDensity),
          },
        },
        layers,
        objects3d,
        sceneDiagnostics: {
          lightCount: state.env3DSystem.lights.length,
          hasFog: state.threeScene.fog !== null,
          layerCount: state.layerSystem.orderedNodes.length,
          object3dCount: state.env3DSystem.orderedObjects.length,
          vfxEffectCount: state.vfxSystem.effectCount,
        },
      };
    },

    dispose(state: ThreeSceneState): void {
      if (state.disposed) return;
      state.layerSystem.dispose();
      state.env3DSystem.dispose();
      state.vfxSystem.dispose();
      state.threeScene.clear();
      state.threeScene.fog = null;
      state.threeScene.background = null;
      state.disposed = true;
    },
  };
}
