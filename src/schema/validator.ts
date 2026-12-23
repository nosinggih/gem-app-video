import {
  ANIMATION_PRESETS,
  ANIMATION_TARGETS,
  ASPECT_RATIOS,
  CAMERA_PRESETS,
  COMPOSITION_MODES,
  EASING_TYPES,
  FRAME_SINK_TYPES,
  LAYER_ANCHORS,
  LAYER_KINDS,
  RENDER_MODES,
  SUPPORTED_SCHEMA_VERSIONS,
  TRANSITION_TYPES,
  VFX_TYPES,
  type ProductionSpec,
  type ValidationIssue,
  type ValidationResult,
} from "./types.js";

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const STABLE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const ABSOLUTE_PATH_RE = /^(?:[a-zA-Z]:[\\/]|\/|\\\\)/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOneOf<T extends readonly string[]>(
  value: unknown,
  allowed: T,
): value is T[number] {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function pushError(
  errors: ValidationIssue[],
  path: string,
  code: string,
  message: string,
): void {
  errors.push({ path, code, message, severity: "error" });
}

function pushWarning(
  warnings: ValidationIssue[],
  path: string,
  code: string,
  message: string,
): void {
  warnings.push({ path, code, message, severity: "warning" });
}

function validateStableAssetId(
  value: unknown,
  path: string,
  errors: ValidationIssue[],
): void {
  if (!isNonEmptyString(value)) {
    pushError(errors, path, "INVALID_ASSET_ID", "Asset reference must be a non-empty string.");
    return;
  }
  if (ABSOLUTE_PATH_RE.test(value) || value.includes("/") || value.includes("\\")) {
    pushError(
      errors,
      path,
      "HARDCODED_PATH_FORBIDDEN",
      `Asset reference "${value}" must be a stable ID, not a file path.`,
    );
    return;
  }
  if (!STABLE_ID_RE.test(value)) {
    pushError(
      errors,
      path,
      "INVALID_ASSET_ID_FORMAT",
      `Asset ID "${value}" must match ${STABLE_ID_RE.source}.`,
    );
  }
}

function validateVec3(value: unknown, path: string, errors: ValidationIssue[]): void {
  if (!isRecord(value)) {
    pushError(errors, path, "INVALID_VEC3", "Expected { x, y, z } object.");
    return;
  }
  for (const axis of ["x", "y", "z"] as const) {
    if (!isFiniteNumber(value[axis])) {
      pushError(errors, `${path}.${axis}`, "INVALID_NUMBER", `${axis} must be a finite number.`);
    }
  }
}

function validateAnimations(
  value: unknown,
  path: string,
  errors: ValidationIssue[],
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    pushError(errors, path, "INVALID_ARRAY", "animations must be an array.");
    return;
  }
  value.forEach((item, idx) => {
    const itemPath = `${path}[${idx}]`;
    if (!isRecord(item)) {
      pushError(errors, itemPath, "INVALID_OBJECT", "Animation instruction must be an object.");
      return;
    }
    if (!isOneOf(item.preset, ANIMATION_PRESETS)) {
      pushError(
        errors,
        `${itemPath}.preset`,
        "INVALID_ANIMATION_PRESET",
        `Unknown animation preset "${String(item.preset)}". Allowed: ${ANIMATION_PRESETS.join(", ")}.`,
      );
    }
    if (item.target !== undefined && !isOneOf(item.target, ANIMATION_TARGETS)) {
      pushError(
        errors,
        `${itemPath}.target`,
        "INVALID_ANIMATION_TARGET",
        `Unknown animation target "${String(item.target)}".`,
      );
    }
    if (item.easing !== undefined && !isOneOf(item.easing, EASING_TYPES)) {
      pushError(
        errors,
        `${itemPath}.easing`,
        "INVALID_EASING",
        `Unknown easing "${String(item.easing)}".`,
      );
    }
    if (item.startSec !== undefined && (!isFiniteNumber(item.startSec) || item.startSec < 0)) {
      pushError(errors, `${itemPath}.startSec`, "INVALID_NUMBER", "startSec must be >= 0.");
    }
    if (
      item.durationSec !== undefined &&
      (!isFiniteNumber(item.durationSec) || item.durationSec <= 0)
    ) {
      pushError(errors, `${itemPath}.durationSec`, "INVALID_NUMBER", "durationSec must be > 0.");
    }
    if (item.intensity !== undefined && (!isFiniteNumber(item.intensity) || item.intensity < 0)) {
      pushError(errors, `${itemPath}.intensity`, "INVALID_NUMBER", "intensity must be >= 0.");
    }
  });
}

function detectLayerParentCycles(
  layers: Array<Record<string, unknown>>,
  scenePath: string,
  errors: ValidationIssue[],
): void {
  const parentMap = new Map<string, string>();
  const knownIds = new Set<string>();

  for (const layer of layers) {
    if (isNonEmptyString(layer.id)) {
      knownIds.add(layer.id);
      if (isNonEmptyString(layer.parentId)) {
        parentMap.set(layer.id, layer.parentId);
      }
    }
  }

  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    if (!layer || !isNonEmptyString(layer.id) || !isNonEmptyString(layer.parentId)) continue;
    const layerPath = `${scenePath}.layers[${i}]`;

    if (!knownIds.has(layer.parentId)) {
      pushError(
        errors,
        `${layerPath}.parentId`,
        "UNKNOWN_PARENT_LAYER",
        `parentId "${layer.parentId}" does not exist in scene layers.`,
      );
      continue;
    }

    const visited = new Set<string>([layer.id]);
    let current: string | undefined = layer.parentId;
    while (current !== undefined) {
      if (visited.has(current)) {
        pushError(
          errors,
          `${layerPath}.parentId`,
          "LAYER_PARENT_CYCLE",
          `Circular parent relationship detected involving layer "${layer.id}".`,
        );
        break;
      }
      visited.add(current);
      current = parentMap.get(current);
    }
  }
}

export function validateProductionSpec(input: unknown): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (!isRecord(input)) {
    pushError(errors, "$", "INVALID_ROOT", "Production specification must be a JSON object.");
    return { valid: false, errors, warnings };
  }

  // 1. schemaVersion
  if (!isOneOf(input.schemaVersion, SUPPORTED_SCHEMA_VERSIONS)) {
    pushError(
      errors,
      "$.schemaVersion",
      "UNSUPPORTED_SCHEMA_VERSION",
      `Unsupported schemaVersion "${String(input.schemaVersion)}". Supported: ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}.`,
    );
  }

  // 2. project
  if (!isRecord(input.project)) {
    pushError(errors, "$.project", "MISSING_PROJECT", "project section is required.");
  } else {
    if (!isNonEmptyString(input.project.id) || !STABLE_ID_RE.test(input.project.id)) {
      pushError(errors, "$.project.id", "INVALID_PROJECT_ID", "project.id must be a valid stable identifier.");
    }
    if (!isNonEmptyString(input.project.title)) {
      pushError(errors, "$.project.title", "INVALID_PROJECT_TITLE", "project.title must be a non-empty string.");
    }
    if (!isNonEmptyString(input.project.language)) {
      pushError(errors, "$.project.language", "INVALID_LANGUAGE", "project.language must be a non-empty string (e.g. 'id-ID').");
    }
    if (!Number.isInteger(input.project.seed)) {
      pushError(errors, "$.project.seed", "INVALID_SEED", "project.seed must be an integer for deterministic rendering.");
    }
  }

  // 3. video
  if (!isRecord(input.video)) {
    pushError(errors, "$.video", "MISSING_VIDEO", "video section is required.");
  } else {
    const { width, height, fps, aspectRatio, format, videoCodec, audioCodec } = input.video;
    if (!Number.isInteger(width) || (width as number) <= 0) {
      pushError(errors, "$.video.width", "INVALID_WIDTH", "video.width must be a positive integer.");
    }
    if (!Number.isInteger(height) || (height as number) <= 0) {
      pushError(errors, "$.video.height", "INVALID_HEIGHT", "video.height must be a positive integer.");
    }
    if (!Number.isInteger(fps) || (fps as number) <= 0 || (fps as number) > 120) {
      pushError(errors, "$.video.fps", "INVALID_FPS", "video.fps must be an integer between 1 and 120.");
    }
    if (!isOneOf(aspectRatio, ASPECT_RATIOS)) {
      pushError(errors, "$.video.aspectRatio", "INVALID_ASPECT_RATIO", `aspectRatio must be one of: ${ASPECT_RATIOS.join(", ")}.`);
    }
    if (format !== "mp4") {
      pushError(errors, "$.video.format", "INVALID_FORMAT", 'video.format must be "mp4".');
    }
    if (videoCodec !== "h264") {
      pushError(errors, "$.video.videoCodec", "INVALID_VIDEO_CODEC", 'video.videoCodec must be "h264".');
    }
    if (audioCodec !== "aac") {
      pushError(errors, "$.video.audioCodec", "INVALID_AUDIO_CODEC", 'video.audioCodec must be "aac".');
    }
  }

  // 4. style
  if (!isRecord(input.style)) {
    pushError(errors, "$.style", "MISSING_STYLE", "style section is required.");
  } else {
    validateStableAssetId(input.style.stylePackId, "$.style.stylePackId", errors);
    if (!isRecord(input.style.palette)) {
      pushError(errors, "$.style.palette", "MISSING_PALETTE", "style.palette is required.");
    } else {
      for (const key of ["background", "primary", "accent", "text"] as const) {
        const val = input.style.palette[key];
        if (typeof val !== "string" || !HEX_COLOR_RE.test(val)) {
          pushError(
            errors,
            `$.style.palette.${key}`,
            "INVALID_HEX_COLOR",
            `palette.${key} must be a valid hex color (e.g. #1a1f2e).`,
          );
        }
      }
    }
    if (
      input.style.fogDensity !== undefined &&
      (!isFiniteNumber(input.style.fogDensity) || input.style.fogDensity < 0)
    ) {
      pushError(errors, "$.style.fogDensity", "INVALID_FOG_DENSITY", "fogDensity must be >= 0.");
    }
  }

  // 5. render
  if (!isRecord(input.render)) {
    pushError(errors, "$.render", "MISSING_RENDER", "render section is required.");
  } else {
    if (!isOneOf(input.render.mode, RENDER_MODES)) {
      pushError(errors, "$.render.mode", "INVALID_RENDER_MODE", `render.mode must be one of: ${RENDER_MODES.join(", ")}.`);
    }
    if (!isOneOf(input.render.frameSink, FRAME_SINK_TYPES)) {
      pushError(
        errors,
        "$.render.frameSink",
        "INVALID_FRAME_SINK",
        `render.frameSink must be one of: ${FRAME_SINK_TYPES.join(", ")}.`,
      );
    }
    if (!isNonEmptyString(input.render.outputPath)) {
      pushError(errors, "$.render.outputPath", "INVALID_OUTPUT_PATH", "render.outputPath must be a non-empty string.");
    }
    if (!isNonEmptyString(input.render.tempDir)) {
      pushError(errors, "$.render.tempDir", "INVALID_TEMP_DIR", "render.tempDir must be a non-empty string.");
    }
    if (typeof input.render.deterministic !== "boolean") {
      pushError(errors, "$.render.deterministic", "INVALID_DETERMINISTIC", "render.deterministic must be a boolean.");
    } else if (!input.render.deterministic) {
      pushWarning(
        warnings,
        "$.render.deterministic",
        "NON_DETERMINISTIC_RENDER",
        "Deterministic rendering is disabled; outputs may not be reproducible.",
      );
    }
  }

  // 6. scenes
  if (!Array.isArray(input.scenes) || input.scenes.length === 0) {
    pushError(errors, "$.scenes", "MISSING_SCENES", "scenes must be a non-empty array.");
  } else {
    const seenSceneIds = new Set<string>();
    let totalDurationSec = 0;

    input.scenes.forEach((scene, idx) => {
      const scenePath = `$.scenes[${idx}]`;
      if (!isRecord(scene)) {
        pushError(errors, scenePath, "INVALID_SCENE", "Scene entry must be an object.");
        return;
      }

      if (!isNonEmptyString(scene.id) || !STABLE_ID_RE.test(scene.id)) {
        pushError(errors, `${scenePath}.id`, "INVALID_SCENE_ID", "Scene id must be a valid stable identifier.");
      } else if (seenSceneIds.has(scene.id)) {
        pushError(errors, `${scenePath}.id`, "DUPLICATE_SCENE_ID", `Duplicate scene id "${scene.id}".`);
      } else {
        seenSceneIds.add(scene.id);
      }

      // Strict integer duration enforcement (AGENTS.md §4A & §11)
      if (!Number.isInteger(scene.durationSec) || (scene.durationSec as number) <= 0) {
        pushError(
          errors,
          `${scenePath}.durationSec`,
          "INVALID_SCENE_DURATION",
          `Scene durationSec must be a positive integer in seconds (received: ${String(scene.durationSec)}). Fractional durations are forbidden.`,
        );
      } else {
        totalDurationSec += scene.durationSec as number;
      }

      if (!isNonEmptyString(scene.narrativePurpose)) {
        pushError(
          errors,
          `${scenePath}.narrativePurpose`,
          "MISSING_NARRATIVE_PURPOSE",
          "Scene narrativePurpose must be a non-empty string.",
        );
      }

      if (!isOneOf(scene.compositionMode, COMPOSITION_MODES)) {
        pushError(
          errors,
          `${scenePath}.compositionMode`,
          "INVALID_COMPOSITION_MODE",
          `compositionMode must be one of: ${COMPOSITION_MODES.join(", ")}.`,
        );
      }

      if (scene.environmentId !== undefined) {
        validateStableAssetId(scene.environmentId, `${scenePath}.environmentId`, errors);
      }

      if (scene.characterIds !== undefined) {
        if (!Array.isArray(scene.characterIds)) {
          pushError(errors, `${scenePath}.characterIds`, "INVALID_ARRAY", "characterIds must be an array.");
        } else {
          scene.characterIds.forEach((charId, cIdx) => {
            validateStableAssetId(charId, `${scenePath}.characterIds[${cIdx}]`, errors);
          });
        }
      }

      // Layers
      if (!Array.isArray(scene.layers)) {
        pushError(errors, `${scenePath}.layers`, "INVALID_LAYERS", "Scene layers must be an array.");
      } else {
        const seenLayerIds = new Set<string>();
        const validLayerRecords: Array<Record<string, unknown>> = [];

        scene.layers.forEach((layer, lIdx) => {
          const layerPath = `${scenePath}.layers[${lIdx}]`;
          if (!isRecord(layer)) {
            pushError(errors, layerPath, "INVALID_LAYER", "Layer must be an object.");
            return;
          }
          validLayerRecords.push(layer);

          if (!isNonEmptyString(layer.id) || !STABLE_ID_RE.test(layer.id)) {
            pushError(errors, `${layerPath}.id`, "INVALID_LAYER_ID", "Layer id must be a valid stable identifier.");
          } else if (seenLayerIds.has(layer.id)) {
            pushError(errors, `${layerPath}.id`, "DUPLICATE_LAYER_ID", `Duplicate layer id "${layer.id}" in scene.`);
          } else {
            seenLayerIds.add(layer.id);
          }

          if (!isOneOf(layer.kind, LAYER_KINDS)) {
            pushError(errors, `${layerPath}.kind`, "INVALID_LAYER_KIND", `Invalid layer kind "${String(layer.kind)}".`);
          }
          if (layer.assetId !== undefined) {
            validateStableAssetId(layer.assetId, `${layerPath}.assetId`, errors);
          }
          if (layer.characterId !== undefined) {
            validateStableAssetId(layer.characterId, `${layerPath}.characterId`, errors);
          }
          if (!isFiniteNumber(layer.depth)) {
            pushError(errors, `${layerPath}.depth`, "INVALID_DEPTH", "Layer depth must be a finite number.");
          }
          validateVec3(layer.position, `${layerPath}.position`, errors);
          validateVec3(layer.rotation, `${layerPath}.rotation`, errors);
          validateVec3(layer.scale, `${layerPath}.scale`, errors);

          if (!isFiniteNumber(layer.opacity) || layer.opacity < 0 || layer.opacity > 1) {
            pushError(errors, `${layerPath}.opacity`, "INVALID_OPACITY", "Layer opacity must be within [0, 1].");
          }
          if (!isOneOf(layer.anchor, LAYER_ANCHORS)) {
            pushError(
              errors,
              `${layerPath}.anchor`,
              "INVALID_ANCHOR",
              `Invalid anchor "${String(layer.anchor)}". Allowed: ${LAYER_ANCHORS.join(", ")}.`,
            );
          }
          validateAnimations(layer.animations, `${layerPath}.animations`, errors);
        });

        detectLayerParentCycles(validLayerRecords, scenePath, errors);
      }

      // Objects 3D
      if (scene.objects3d !== undefined) {
        if (!Array.isArray(scene.objects3d)) {
          pushError(errors, `${scenePath}.objects3d`, "INVALID_ARRAY", "objects3d must be an array.");
        } else {
          scene.objects3d.forEach((obj, oIdx) => {
            const objPath = `${scenePath}.objects3d[${oIdx}]`;
            if (!isRecord(obj)) {
              pushError(errors, objPath, "INVALID_OBJECT3D", "3D object must be an object.");
              return;
            }
            if (!isNonEmptyString(obj.id) || !STABLE_ID_RE.test(obj.id)) {
              pushError(errors, `${objPath}.id`, "INVALID_OBJECT3D_ID", "3D object id must be a valid stable identifier.");
            }
            if (obj.assetId !== undefined) {
              validateStableAssetId(obj.assetId, `${objPath}.assetId`, errors);
            }
            validateVec3(obj.position, `${objPath}.position`, errors);
            validateVec3(obj.rotation, `${objPath}.rotation`, errors);
            validateVec3(obj.scale, `${objPath}.scale`, errors);
            validateAnimations(obj.animations, `${objPath}.animations`, errors);
          });
        }
      }

      // Camera
      if (!isRecord(scene.camera)) {
        pushError(errors, `${scenePath}.camera`, "MISSING_CAMERA", "Scene camera configuration is required.");
      } else {
        if (!isOneOf(scene.camera.preset, CAMERA_PRESETS)) {
          pushError(
            errors,
            `${scenePath}.camera.preset`,
            "INVALID_CAMERA_PRESET",
            `Unknown camera preset "${String(scene.camera.preset)}".`,
          );
        }
        if (scene.camera.easing !== undefined && !isOneOf(scene.camera.easing, EASING_TYPES)) {
          pushError(
            errors,
            `${scenePath}.camera.easing`,
            "INVALID_EASING",
            `Unknown camera easing "${String(scene.camera.easing)}".`,
          );
        }
        if (scene.camera.startPosition !== undefined) {
          validateVec3(scene.camera.startPosition, `${scenePath}.camera.startPosition`, errors);
        }
        if (scene.camera.endPosition !== undefined) {
          validateVec3(scene.camera.endPosition, `${scenePath}.camera.endPosition`, errors);
        }
        if (scene.camera.focusTarget !== undefined) {
          validateVec3(scene.camera.focusTarget, `${scenePath}.camera.focusTarget`, errors);
        }
      }

      // VFX
      if (scene.vfx !== undefined) {
        if (!Array.isArray(scene.vfx)) {
          pushError(errors, `${scenePath}.vfx`, "INVALID_ARRAY", "Scene vfx must be an array.");
        } else {
          scene.vfx.forEach((fx, fxIdx) => {
            const fxPath = `${scenePath}.vfx[${fxIdx}]`;
            if (!isRecord(fx)) {
              pushError(errors, fxPath, "INVALID_VFX", "VFX entry must be an object.");
              return;
            }
            if (!isOneOf(fx.type, VFX_TYPES)) {
              pushError(
                errors,
                `${fxPath}.type`,
                "INVALID_VFX_TYPE",
                `Unknown VFX type "${String(fx.type)}".`,
              );
            }
            if (!isFiniteNumber(fx.intensity) || fx.intensity < 0) {
              pushError(errors, `${fxPath}.intensity`, "INVALID_VFX_INTENSITY", "VFX intensity must be >= 0.");
            }
          });
        }
      }

      // Transition
      if (scene.transitionOut !== undefined) {
        if (!isRecord(scene.transitionOut)) {
          pushError(errors, `${scenePath}.transitionOut`, "INVALID_TRANSITION", "transitionOut must be an object.");
        } else {
          if (!isOneOf(scene.transitionOut.type, TRANSITION_TYPES)) {
            pushError(
              errors,
              `${scenePath}.transitionOut.type`,
              "INVALID_TRANSITION_TYPE",
              `Unknown transition type "${String(scene.transitionOut.type)}".`,
            );
          }
          if (
            scene.transitionOut.durationFrames !== undefined &&
            (!Number.isInteger(scene.transitionOut.durationFrames) ||
              (scene.transitionOut.durationFrames as number) < 0)
          ) {
            pushError(
              errors,
              `${scenePath}.transitionOut.durationFrames`,
              "INVALID_TRANSITION_FRAMES",
              "transitionOut.durationFrames must be a non-negative integer.",
            );
          }
        }
      }
    });

    // Advisory check against YouTube Shorts target duration (60-120s)
    if (totalDurationSec > 0 && (totalDurationSec < 60 || totalDurationSec > 120)) {
      pushWarning(
        warnings,
        "$.scenes",
        "DURATION_OUTSIDE_SHORTS_TARGET",
        `Total duration is ${totalDurationSec}s (production target for YouTube Shorts is 60-120s).`,
      );
    }
  }

  // 7. Optional audio references validation
  if (input.audio !== undefined) {
    if (!isRecord(input.audio)) {
      pushError(errors, "$.audio", "INVALID_AUDIO", "audio section must be an object.");
    } else {
      if (isRecord(input.audio.bgm) && input.audio.bgm.assetId !== undefined) {
        validateStableAssetId(input.audio.bgm.assetId, "$.audio.bgm.assetId", errors);
      }
      if (isRecord(input.audio.voiceover) && input.audio.voiceover.audioAssetId !== undefined) {
        validateStableAssetId(
          input.audio.voiceover.audioAssetId,
          "$.audio.voiceover.audioAssetId",
          errors,
        );
      }
      if (Array.isArray(input.audio.sfx)) {
        input.audio.sfx.forEach((sfx, sIdx) => {
          if (isRecord(sfx)) {
            validateStableAssetId(sfx.assetId, `$.audio.sfx[${sIdx}].assetId`, errors);
          }
        });
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  return {
    valid: true,
    errors,
    warnings,
    data: input as unknown as ProductionSpec,
  };
}
