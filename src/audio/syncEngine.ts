import { EngineError } from "../core/errors.js";
import type { AnimationInstruction, ProductionSpec, SceneSpec } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";
import { validateNormalizedTranscript } from "./alignment.js";
import type { NormalizedTranscript } from "./types.js";

export type SyncCaseType =
  | "balanced"
  | "video_longer_than_vo"
  | "vo_longer_than_video";

export type SceneRetimeAction = "unchanged" | "shortened" | "extended" | "split";

export interface SceneSyncReportEntry {
  readonly sceneId: string;
  readonly originalDurationSec: number;
  readonly retimedDurationSec: number;
  readonly deltaSec: number;
  readonly action: SceneRetimeAction;
  readonly locked: boolean;
  readonly mappedVoDurationSec: number;
  readonly animationTimeScale: number;
  readonly notes?: string;
}

export interface SynchronizationReport {
  readonly caseType: SyncCaseType;
  readonly originalVideoDurationSec: number;
  readonly retimedVideoDurationSec: number;
  readonly audioDurationSec: number;
  readonly targetIntegerDurationSec: number;
  readonly timingDifferenceSec: number;
  readonly voCutOffRisk: boolean;
  readonly splitSceneCount: number;
  readonly warnings: string[];
  readonly scenes: SceneSyncReportEntry[];
}

export interface SyncVideoToAudioResult {
  readonly retimedSpec: ProductionSpec;
  readonly report: SynchronizationReport;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function scaleAnimations(
  animations: AnimationInstruction[] | undefined,
  ratio: number,
  newSceneDurationSec: number,
): AnimationInstruction[] | undefined {
  if (!animations) return undefined;
  return animations.map((anim) => {
    const next: AnimationInstruction = { ...anim };
    if (next.startSec !== undefined) {
      next.startSec = round4(Math.min(newSceneDurationSec * 0.9, next.startSec * ratio));
    }
    if (next.durationSec !== undefined) {
      next.durationSec = round4(Math.max(0.1, next.durationSec * ratio));
    }
    return next;
  });
}

function rescaleSceneTiming(scene: SceneSpec, oldDurationSec: number, newDurationSec: number): number {
  if (oldDurationSec === newDurationSec || oldDurationSec <= 0) return 1;
  const ratio = newDurationSec / oldDurationSec;

  scene.durationSec = newDurationSec;

  if (scene.camera.durationSec !== undefined) {
    scene.camera.durationSec = round4(Math.max(0.25, scene.camera.durationSec * ratio));
  }

  for (const layer of scene.layers) {
    layer.animations = scaleAnimations(layer.animations, ratio, newDurationSec);
  }
  for (const obj of scene.objects3d ?? []) {
    obj.animations = scaleAnimations(obj.animations, ratio, newDurationSec);
  }
  for (const fx of scene.vfx ?? []) {
    if (fx.startSec !== undefined) {
      fx.startSec = round4(Math.min(newDurationSec * 0.9, fx.startSec * ratio));
    }
    if (fx.durationSec !== undefined) {
      fx.durationSec = round4(Math.max(0.1, fx.durationSec * ratio));
    }
  }

  return round4(ratio);
}

function computeMappedVoDurationSec(scene: SceneSpec, transcript: NormalizedTranscript): number {
  const segIds = scene.audioSync?.segmentIds;
  if (!segIds || segIds.length === 0) return 0;

  let total = 0;
  const segMap = new Map(transcript.segments.map((s) => [s.segmentId, s]));
  for (const segId of segIds) {
    const seg = segMap.get(segId);
    if (seg) {
      total += Math.max(0, seg.endSec - seg.startSec);
    }
  }
  return round4(total);
}

/**
 * Synchronizes a ProductionSpec's scenes to real audio duration and validated timestamps.
 *
 * Guarantees:
 * - Every scene retains a positive INTEGER durationSec (no fractional durations).
 * - Voiceover is NEVER cut off (retimedVideoDurationSec >= audioDurationSec).
 * - Locked narrative beat scenes (audioSync.lockDuration === true) are preserved.
 * - Case A (Video > VO): selectively shortens eligible scenes & accelerates their animations.
 * - Case B (VO > Video): selectively extends eligible scenes (slowing animations / adding holds),
 *   and splits long eligible scenes when maxDurationSec caps are reached.
 */
export function synchronizeSpecWithAudio(options: {
  spec: ProductionSpec;
  transcript: NormalizedTranscript;
  defaultMinSceneSec?: number;
  defaultMaxSceneSec?: number;
  tailPaddingSec?: number;
}): SyncVideoToAudioResult {
  const { spec, transcript } = options;
  const defaultMinSceneSec = Math.max(1, Math.floor(options.defaultMinSceneSec ?? 1));
  const defaultMaxSceneSec = Math.max(defaultMinSceneSec + 1, Math.floor(options.defaultMaxSceneSec ?? 12));
  const tailPaddingSec = Math.max(0, Math.floor(options.tailPaddingSec ?? 0));

  const specCheck = validateProductionSpec(spec);
  if (!specCheck.valid || !specCheck.data) {
    throw new EngineError(
      "SPEC_VALIDATION_FAILED",
      `Cannot synchronize invalid ProductionSpec: ${specCheck.errors.map((e) => e.message).join("; ")}`,
    );
  }
  validateNormalizedTranscript(transcript);

  const audioDurationSec = transcript.durationSec;
  const targetIntegerDurationSec = Math.max(1, Math.ceil(audioDurationSec) + tailPaddingSec);
  const originalVideoDurationSec = spec.scenes.reduce((sum, s) => sum + s.durationSec, 0);
  const warnings: string[] = [];

  const cloned: ProductionSpec = structuredClone(spec);

  const originalDurationById = new Map<string, number>(
    cloned.scenes.map((s) => [s.id, s.durationSec]),
  );
  const mappedVoById = new Map<string, number>(
    cloned.scenes.map((s) => [s.id, computeMappedVoDurationSec(s, transcript)]),
  );

  let caseType: SyncCaseType = "balanced";
  let splitSceneCount = 0;

  if (originalVideoDurationSec > targetIntegerDurationSec) {
    // === CASE A: Video is longer than VO ===
    caseType = "video_longer_than_vo";
    let excessSec = originalVideoDurationSec - targetIntegerDurationSec;

    while (excessSec > 0) {
      let bestIdx = -1;
      let bestSlack = -Infinity;

      for (let i = 0; i < cloned.scenes.length; i += 1) {
        const scene = cloned.scenes[i]!;
        if (scene.audioSync?.lockDuration) continue;
        const voMin = Math.ceil(mappedVoById.get(scene.id) ?? 0);
        const minAllowed = Math.max(
          defaultMinSceneSec,
          scene.audioSync?.minDurationSec ?? defaultMinSceneSec,
          voMin > 0 ? Math.min(voMin, scene.durationSec) : defaultMinSceneSec,
        );
        if (scene.durationSec <= minAllowed) continue;

        const slack = scene.durationSec - Math.max(minAllowed, mappedVoById.get(scene.id) ?? 0);
        if (slack > bestSlack) {
          bestSlack = slack;
          bestIdx = i;
        }
      }

      if (bestIdx === -1) {
        // Second pass: if locked/voMin prevented trimming, allow trimming unlocked scenes down to explicit minDurationSec
        for (let i = 0; i < cloned.scenes.length; i += 1) {
          const scene = cloned.scenes[i]!;
          if (scene.audioSync?.lockDuration) continue;
          const minAllowed = Math.max(
            1,
            scene.audioSync?.minDurationSec ?? defaultMinSceneSec,
          );
          if (scene.durationSec > minAllowed) {
            bestIdx = i;
            break;
          }
        }
      }

      if (bestIdx === -1) {
        warnings.push(
          `Could not trim remaining ${excessSec}s because all scenes hit lockDuration or minDurationSec constraints.`,
        );
        break;
      }

      cloned.scenes[bestIdx]!.durationSec -= 1;
      excessSec -= 1;
    }
  } else if (targetIntegerDurationSec > originalVideoDurationSec) {
    // === CASE B: VO is longer than Video ===
    caseType = "vo_longer_than_video";
    let deficitSec = targetIntegerDurationSec - originalVideoDurationSec;

    while (deficitSec > 0) {
      let bestIdx = -1;
      let bestPriority = -Infinity;

      for (let i = 0; i < cloned.scenes.length; i += 1) {
        const scene = cloned.scenes[i]!;
        if (scene.audioSync?.lockDuration) continue;
        const maxAllowed = scene.audioSync?.maxDurationSec ?? defaultMaxSceneSec;
        if (scene.durationSec >= maxAllowed) continue;

        const voNeed = (mappedVoById.get(scene.id) ?? 0) - scene.durationSec;
        // Prefer scenes whose mapped VO exceeds their current duration, then shorter holdable scenes
        const priority = voNeed > 0 ? 100 + voNeed : 10 - scene.durationSec * 0.5;
        if (priority > bestPriority) {
          bestPriority = priority;
          bestIdx = i;
        }
      }

      if (bestIdx !== -1) {
        cloned.scenes[bestIdx]!.durationSec += 1;
        deficitSec -= 1;
        continue;
      }

      // All eligible scenes reached maxDurationSec -> Split the longest eligible unlocked scene!
      let splitIdx = -1;
      let longestDur = 0;
      for (let i = 0; i < cloned.scenes.length; i += 1) {
        const scene = cloned.scenes[i]!;
        if (scene.audioSync?.lockDuration) continue;
        if (scene.durationSec >= longestDur) {
          longestDur = scene.durationSec;
          splitIdx = i;
        }
      }

      if (splitIdx === -1) {
        // Last resort: even if all scenes are locked, never cut off VO — extend the final scene with a warning
        const lastScene = cloned.scenes[cloned.scenes.length - 1]!;
        lastScene.durationSec += deficitSec;
        warnings.push(
          `All scenes were locked; extended final scene "${lastScene.id}" by ${deficitSec}s to avoid cutting off voiceover.`,
        );
        deficitSec = 0;
        break;
      }

      const targetScene = cloned.scenes[splitIdx]!;
      const totalForSplit = targetScene.durationSec + 1;
      const part1Dur = Math.max(1, Math.floor(totalForSplit / 2));
      const part2Dur = Math.max(1, totalForSplit - part1Dur);

      const part1: SceneSpec = structuredClone(targetScene);
      const part2: SceneSpec = structuredClone(targetScene);

      part1.id = `${targetScene.id}_part1`;
      part2.id = `${targetScene.id}_part2`;
      part1.durationSec = part1Dur;
      part2.durationSec = part2Dur;
      // Smooth hold transition between split halves, preserving original transitionOut on part2
      part1.transitionOut = { type: "cut", durationFrames: 0 };

      const origDur = originalDurationById.get(targetScene.id) ?? targetScene.durationSec;
      originalDurationById.set(part1.id, Math.max(1, Math.floor(origDur / 2)));
      originalDurationById.set(part2.id, Math.max(1, origDur - Math.floor(origDur / 2)));
      mappedVoById.set(part1.id, round4((mappedVoById.get(targetScene.id) ?? 0) / 2));
      mappedVoById.set(part2.id, round4((mappedVoById.get(targetScene.id) ?? 0) / 2));

      cloned.scenes.splice(splitIdx, 1, part1, part2);
      splitSceneCount += 1;
      deficitSec -= 1;
      warnings.push(
        `Scene "${targetScene.id}" reached maxDurationSec and was split into "${part1.id}" (${part1Dur}s) and "${part2.id}" (${part2Dur}s).`,
      );
    }
  }

  // Recalculate animation & camera timing for every scene that changed duration
  const sceneEntries: SceneSyncReportEntry[] = [];
  for (const scene of cloned.scenes) {
    const origDur = originalDurationById.get(scene.id) ?? scene.durationSec;
    const isSplitPart = scene.id.endsWith("_part1") || scene.id.endsWith("_part2");
    const scaleFactor = rescaleSceneTiming(scene, origDur, scene.durationSec);

    let action: SceneRetimeAction = "unchanged";
    if (isSplitPart) {
      action = "split";
    } else if (scene.durationSec < origDur) {
      action = "shortened";
    } else if (scene.durationSec > origDur) {
      action = "extended";
    }

    sceneEntries.push({
      sceneId: scene.id,
      originalDurationSec: origDur,
      retimedDurationSec: scene.durationSec,
      deltaSec: scene.durationSec - origDur,
      action,
      locked: Boolean(scene.audioSync?.lockDuration),
      mappedVoDurationSec: mappedVoById.get(scene.id) ?? 0,
      animationTimeScale: scaleFactor,
      ...(action === "shortened"
        ? { notes: "Accelerated eligible visual animations to tighten pacing." }
        : action === "extended"
          ? { notes: "Extended scene hold and slowed eligible visual movements." }
          : action === "split"
            ? { notes: "Created via scene split to absorb VO duration without exceeding maxDurationSec." }
            : {}),
    });
  }

  // Validate retimed ProductionSpec strictly before returning
  const revalidated = validateProductionSpec(cloned);
  if (!revalidated.valid || !revalidated.data) {
    throw new EngineError(
      "SPEC_VALIDATION_FAILED",
      `Retimed ProductionSpec failed validation: ${revalidated.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
    );
  }

  const retimedVideoDurationSec = revalidated.data.scenes.reduce((sum, s) => sum + s.durationSec, 0);
  const voCutOffRisk = retimedVideoDurationSec < audioDurationSec;

  return {
    retimedSpec: revalidated.data,
    report: {
      caseType,
      originalVideoDurationSec,
      retimedVideoDurationSec,
      audioDurationSec: round4(audioDurationSec),
      targetIntegerDurationSec,
      timingDifferenceSec: round4(originalVideoDurationSec - audioDurationSec),
      voCutOffRisk,
      splitSceneCount,
      warnings,
      scenes: sceneEntries,
    },
  };
}
