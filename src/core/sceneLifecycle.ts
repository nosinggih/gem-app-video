import type { LayerAnchor, LayerSpec, ProductionSpec, SceneSpec, Vec3 } from "../schema/types.js";
import type { AssetRegistry } from "../assets/registry.js";
import type { EngineConfig } from "./config.js";
import { SceneLifecycleError } from "./errors.js";
import type { Logger } from "./logger.js";
import type { SeededRandom } from "./prng.js";

export interface FrameTimestamp {
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly fps: number;
  readonly timeSec: number;
  readonly deltaSec: number;
  /** Normalized progress in [0, 1] across the scene's frames. */
  readonly progress: number;
}

export interface FrameClock {
  readonly durationSec: number;
  readonly fps: number;
  readonly totalFrames: number;
  atFrame(frameIndex: number): FrameTimestamp;
}

export function createFrameClock(durationSec: number, fps: number): FrameClock {
  if (!Number.isInteger(durationSec) || durationSec <= 0) {
    throw new SceneLifecycleError(
      `FrameClock requires a positive integer durationSec (received ${durationSec}).`,
    );
  }
  if (!Number.isInteger(fps) || fps <= 0) {
    throw new SceneLifecycleError(`FrameClock requires a positive integer fps (received ${fps}).`);
  }

  const totalFrames = durationSec * fps;
  const deltaSec = 1 / fps;

  return {
    durationSec,
    fps,
    totalFrames,
    atFrame(frameIndex: number): FrameTimestamp {
      if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= totalFrames) {
        throw new SceneLifecycleError(
          `Frame index ${frameIndex} out of bounds [0, ${totalFrames - 1}].`,
        );
      }
      return {
        frameIndex,
        totalFrames,
        fps,
        timeSec: frameIndex / fps,
        deltaSec,
        progress: totalFrames > 1 ? frameIndex / (totalFrames - 1) : 0,
      };
    },
  };
}

export interface SceneContext {
  readonly spec: ProductionSpec;
  readonly scene: SceneSpec;
  readonly clock: FrameClock;
  readonly rng: SeededRandom;
  readonly assets: AssetRegistry;
  readonly logger: Logger;
  readonly config: EngineConfig;
}

export interface SceneModule<TState, TFrame> {
  init(ctx: SceneContext): Promise<TState> | TState;
  update(frame: FrameTimestamp, state: TState, ctx: SceneContext): Promise<void> | void;
  render(frame: FrameTimestamp, state: TState, ctx: SceneContext): Promise<TFrame> | TFrame;
  dispose(state: TState, ctx: SceneContext): Promise<void> | void;
}

export interface SceneRunSummary {
  readonly sceneId: string;
  readonly totalFrames: number;
  readonly renderedFrames: number;
  readonly durationSec: number;
  readonly fps: number;
  readonly disposed: boolean;
}

export async function runSceneLifecycle<TState, TFrame>(
  module: SceneModule<TState, TFrame>,
  ctx: SceneContext,
  onFrame?: (frame: FrameTimestamp, output: TFrame) => Promise<void> | void,
): Promise<SceneRunSummary> {
  const sceneLogger = ctx.logger.child(`scene:${ctx.scene.id}`);
  sceneLogger.info("Initializing scene", {
    compositionMode: ctx.scene.compositionMode,
    durationSec: ctx.scene.durationSec,
    totalFrames: ctx.clock.totalFrames,
  });

  let state: TState | undefined;
  let renderedFrames = 0;
  let disposed = false;

  try {
    state = await module.init(ctx);
    for (let frameIndex = 0; frameIndex < ctx.clock.totalFrames; frameIndex += 1) {
      const ts = ctx.clock.atFrame(frameIndex);
      await module.update(ts, state, ctx);
      const output = await module.render(ts, state, ctx);
      renderedFrames += 1;
      if (onFrame) {
        await onFrame(ts, output);
      }
    }
  } catch (error) {
    sceneLogger.error("Scene execution failed", {
      renderedFrames,
      error: error instanceof Error ? error.message : String(error),
    });
    if (error instanceof SceneLifecycleError) throw error;
    throw new SceneLifecycleError(
      `Scene "${ctx.scene.id}" failed at frame ${renderedFrames}: ${error instanceof Error ? error.message : String(error)}`,
      { sceneId: ctx.scene.id, frameIndex: renderedFrames },
      error,
    );
  } finally {
    if (state !== undefined) {
      await module.dispose(state, ctx);
      disposed = true;
      sceneLogger.info("Disposed scene resources", { renderedFrames });
    }
  }

  return {
    sceneId: ctx.scene.id,
    totalFrames: ctx.clock.totalFrames,
    renderedFrames,
    durationSec: ctx.scene.durationSec,
    fps: ctx.clock.fps,
    disposed,
  };
}

/**
 * Deterministic Phase 1 minimal scene module.
 * Evaluates anchor offsets, parent-child transforms, deterministic animations,
 * and camera interpolation without requiring a WebGL runtime yet.
 */

export interface EvaluatedLayerState {
  id: string;
  kind: LayerSpec["kind"];
  visible: boolean;
  anchor: LayerAnchor;
  anchorOffset: { x: number; y: number };
  worldPosition: Vec3;
  rotation: Vec3;
  scale: Vec3;
  opacity: number;
  depth: number;
  resolvedAssetFallback: boolean;
}

export interface SceneFrameSnapshot {
  sceneId: string;
  frameIndex: number;
  timeSec: number;
  progress: number;
  cameraPosition: Vec3;
  cameraZoom: number;
  layers: EvaluatedLayerState[];
}

interface MinimalSceneState {
  layerSpecsById: Map<string, LayerSpec>;
  orderedLayerIds: string[];
  layerFallbackFlags: Map<string, boolean>;
  layerPhaseJitter: Map<string, number>;
  currentCameraPos: Vec3;
  currentCameraZoom: number;
  currentLayers: EvaluatedLayerState[];
}

const ANCHOR_OFFSETS: Record<LayerAnchor, { x: number; y: number }> = {
  center: { x: 0, y: 0 },
  top_left: { x: 0.5, y: -0.5 },
  top_center: { x: 0, y: -0.5 },
  top_right: { x: -0.5, y: -0.5 },
  center_left: { x: 0.5, y: 0 },
  center_right: { x: -0.5, y: 0 },
  bottom_left: { x: 0.5, y: 0.5 },
  bottom_center: { x: 0, y: 0.5 },
  bottom_right: { x: -0.5, y: 0.5 },
};

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function applyEase(t: number, easing: string | undefined): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case "ease_in":
      return clamped * clamped;
    case "ease_out":
      return 1 - (1 - clamped) * (1 - clamped);
    case "ease_in_out":
      return clamped < 0.5 ? 2 * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
    case "ease_out_cubic":
      return 1 - Math.pow(1 - clamped, 3);
    default:
      return clamped;
  }
}

export function createMinimalSceneModule(): SceneModule<MinimalSceneState, SceneFrameSnapshot> {
  return {
    init(ctx) {
      const layerSpecsById = new Map<string, LayerSpec>();
      const layerFallbackFlags = new Map<string, boolean>();
      const layerPhaseJitter = new Map<string, number>();

      if (ctx.scene.environmentId) {
        ctx.assets.resolveEnvironment(ctx.scene.environmentId);
      }

      for (const layer of ctx.scene.layers) {
        layerSpecsById.set(layer.id, layer);
        let isFallback = false;
        if (layer.characterId) {
          const resolved = ctx.assets.resolveCharacter(layer.characterId);
          isFallback = resolved.isFallback;
        } else if (layer.assetId) {
          const resolved = ctx.assets.resolveVisual(layer.assetId);
          isFallback = resolved.isFallback;
        }
        layerFallbackFlags.set(layer.id, isFallback);
        layerPhaseJitter.set(layer.id, ctx.rng.fork(`layer:${layer.id}`).range(0, Math.PI * 2));
      }

      // Topological sort so parents always evaluate before children
      const orderedLayerIds: string[] = [];
      const visited = new Set<string>();
      const visit = (id: string) => {
        if (visited.has(id)) return;
        const spec = layerSpecsById.get(id);
        if (!spec) return;
        if (spec.parentId && layerSpecsById.has(spec.parentId)) {
          visit(spec.parentId);
        }
        visited.add(id);
        orderedLayerIds.push(id);
      };
      for (const layer of ctx.scene.layers) {
        visit(layer.id);
      }

      return {
        layerSpecsById,
        orderedLayerIds,
        layerFallbackFlags,
        layerPhaseJitter,
        currentCameraPos: { x: 0, y: 0, z: 5 },
        currentCameraZoom: 1,
        currentLayers: [],
      };
    },

    update(frame, state, ctx) {
      const cam = ctx.scene.camera;
      const easedT = applyEase(frame.progress, cam.easing ?? "ease_in_out");
      const start = cam.startPosition ?? { x: 0, y: 0, z: 5 };
      const intensity = cam.intensity ?? 0.5;
      const defaultEnd: Vec3 =
        cam.preset === "slow_push_in" || cam.preset === "dolly_in"
          ? { x: start.x, y: start.y, z: start.z - 0.8 * intensity }
          : cam.preset === "pull_out" || cam.preset === "dolly_out"
            ? { x: start.x, y: start.y, z: start.z + 0.8 * intensity }
            : cam.preset === "pan_right"
              ? { x: start.x + 1.0 * intensity, y: start.y, z: start.z }
              : cam.preset === "pan_left"
                ? { x: start.x - 1.0 * intensity, y: start.y, z: start.z }
                : start;
      const end = cam.endPosition ?? defaultEnd;

      state.currentCameraPos = {
        x: round4(lerp(start.x, end.x, easedT)),
        y: round4(lerp(start.y, end.y, easedT)),
        z: round4(lerp(start.z, end.z, easedT)),
      };
      state.currentCameraZoom = round4(lerp(1, cam.zoom ?? 1, easedT));

      const worldPosById = new Map<string, Vec3>();
      const evaluated: EvaluatedLayerState[] = [];

      for (const id of state.orderedLayerIds) {
        const layer = state.layerSpecsById.get(id)!;
        const parentPos = layer.parentId ? worldPosById.get(layer.parentId) : undefined;
        let dx = 0;
        let dy = 0;
        let dz = 0;
        let scaleMulX = 1;
        let scaleMulY = 1;
        let opacity = layer.opacity;

        const phase = state.layerPhaseJitter.get(id) ?? 0;

        for (const anim of layer.animations ?? []) {
          const animIntensity = anim.intensity ?? 1;
          const animStart = anim.startSec ?? 0;
          const animDuration = anim.durationSec ?? ctx.scene.durationSec;
          const localT = Math.max(0, Math.min(1, (frame.timeSec - animStart) / animDuration));

          switch (anim.preset) {
            case "float":
              dy += Math.sin(frame.timeSec * 2 + phase) * 0.08 * animIntensity;
              break;
            case "breathe": {
              const s = 1 + Math.sin(frame.timeSec * 1.8 + phase) * 0.025 * animIntensity;
              scaleMulX *= s;
              scaleMulY *= s;
              break;
            }
            case "fade_in":
              opacity *= applyEase(localT, anim.easing ?? "ease_out");
              break;
            case "fade_out":
              opacity *= 1 - applyEase(localT, anim.easing ?? "ease_in");
              break;
            case "drift":
              dx += frame.progress * 0.25 * animIntensity;
              break;
            case "slide_in":
              dx += (1 - applyEase(localT, anim.easing ?? "ease_out_cubic")) * -0.6 * animIntensity;
              break;
            default:
              break;
          }
        }

        const worldPosition: Vec3 = {
          x: round4((parentPos?.x ?? 0) + layer.position.x + dx),
          y: round4((parentPos?.y ?? 0) + layer.position.y + dy),
          z: round4((parentPos?.z ?? 0) + layer.position.z + layer.depth + dz),
        };
        worldPosById.set(id, worldPosition);

        evaluated.push({
          id: layer.id,
          kind: layer.kind,
          visible: layer.visible ?? true,
          anchor: layer.anchor,
          anchorOffset: ANCHOR_OFFSETS[layer.anchor],
          worldPosition,
          rotation: {
            x: round4(layer.rotation.x),
            y: round4(layer.rotation.y),
            z: round4(layer.rotation.z),
          },
          scale: {
            x: round4(layer.scale.x * scaleMulX),
            y: round4(layer.scale.y * scaleMulY),
            z: round4(layer.scale.z),
          },
          opacity: round4(Math.max(0, Math.min(1, opacity))),
          depth: layer.depth,
          resolvedAssetFallback: state.layerFallbackFlags.get(id) ?? false,
        });
      }

      state.currentLayers = evaluated;
    },

    render(frame, state, ctx) {
      return {
        sceneId: ctx.scene.id,
        frameIndex: frame.frameIndex,
        timeSec: round4(frame.timeSec),
        progress: round4(frame.progress),
        cameraPosition: { ...state.currentCameraPos },
        cameraZoom: state.currentCameraZoom,
        layers: state.currentLayers.map((l) => ({
          ...l,
          anchorOffset: { ...l.anchorOffset },
          worldPosition: { ...l.worldPosition },
          rotation: { ...l.rotation },
          scale: { ...l.scale },
        })),
      };
    },

    dispose(state) {
      state.layerSpecsById.clear();
      state.orderedLayerIds.length = 0;
      state.layerFallbackFlags.clear();
      state.layerPhaseJitter.clear();
      state.currentLayers.length = 0;
    },
  };
}
