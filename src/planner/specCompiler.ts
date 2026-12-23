import { synchronizeSpecWithAudio, type SyncVideoToAudioResult } from "../audio/syncEngine.js";
import type { NormalizedTranscript } from "../audio/types.js";
import { SpecValidationError } from "../core/errors.js";
import {
  assembleProductionFromTemplates,
  createDramaticRevealScene,
  createExplainer3DComparisonScene,
  createHookCharacterScene,
  createHybridStatCalloutScene,
  createKineticTransitionBeatScene,
  createOutroCtaScene,
} from "../library/sceneTemplates.js";
import { getStylePack } from "../library/stylePacks.js";
import type { ProductionSpec, SceneSpec } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";
import type { SceneBreakdownItem, VisualDirectionPlan } from "./types.js";

function compileBreakdownItemToScene(
  item: SceneBreakdownItem,
  visualDirection: VisualDirectionPlan,
  accentColor: string,
): SceneSpec {
  const durationSec = Math.max(1, Math.round(item.durationSec));
  const transitionOut = item.transitionOut
    ? { type: item.transitionOut, durationFrames: item.transitionOut === "cut" ? 0 : 10 }
    : undefined;

  let scene: SceneSpec;
  switch (item.templateKind) {
    case "hook_character":
      scene = createHookCharacterScene({
        id: item.id,
        durationSec,
        narrativePurpose: item.narrativePurpose,
        headlineText: item.headlineText,
        characterId: item.characterId ?? visualDirection.primaryCharacterId,
        variant: item.characterVariant ?? "excited",
        environmentId: item.environmentId,
        transitionOut,
      });
      break;

    case "explainer_3d_comparison":
      scene = createExplainer3DComparisonScene({
        id: item.id,
        durationSec,
        narrativePurpose: item.narrativePurpose,
        headlineText: item.headlineText,
        leftHeight: item.comparisonHeights?.left ?? 3.0,
        rightHeight: item.comparisonHeights?.right ?? 1.2,
        environmentId: item.environmentId,
        transitionOut,
      });
      break;

    case "hybrid_stat_callout":
      scene = createHybridStatCalloutScene({
        id: item.id,
        durationSec,
        narrativePurpose: item.narrativePurpose,
        statHeadline: item.headlineText,
        characterId:
          item.characterId ??
          visualDirection.secondaryCharacterId ??
          visualDirection.primaryCharacterId,
        environmentId: item.environmentId,
        accentColor,
        transitionOut,
      });
      break;

    case "dramatic_reveal":
      scene = createDramaticRevealScene({
        id: item.id,
        durationSec,
        narrativePurpose: item.narrativePurpose,
        headlineText: item.headlineText,
        environmentId: item.environmentId,
        primaryColor: accentColor,
        transitionOut,
      });
      break;

    case "kinetic_transition":
      scene = createKineticTransitionBeatScene({
        id: item.id,
        durationSec,
        narrativePurpose: item.narrativePurpose,
        punchText: item.headlineText,
        environmentId: item.environmentId,
        transitionOut,
      });
      break;

    case "outro_cta":
      scene = createOutroCtaScene({
        id: item.id,
        durationSec,
        narrativePurpose: item.narrativePurpose,
        ctaText: item.headlineText,
        characterId: item.characterId ?? visualDirection.primaryCharacterId,
        environmentId: item.environmentId,
      });
      break;
  }

  if (item.segmentIds && item.segmentIds.length > 0) {
    scene.audioSync = {
      ...scene.audioSync,
      segmentIds: item.segmentIds,
    };
  }

  return scene;
}

/**
 * Compiles AI-planned SceneBreakdownItem[] into a strictly validated ProductionSpec
 * using reusable Phase 6 templates, and synchronizes it with real audio timestamps
 * via Phase 4's retiming engine before execution.
 */
export function compileSceneBreakdownToSpec(options: {
  projectId: string;
  title: string;
  language: string;
  seed: number;
  visualDirection: VisualDirectionPlan;
  items: readonly SceneBreakdownItem[];
  voiceoverScript?: string;
  transcript?: NormalizedTranscript;
  renderMode?: "preview" | "production";
}): { spec: ProductionSpec; syncResult?: SyncVideoToAudioResult } {
  const pack = getStylePack(options.visualDirection.stylePackId);
  const scenes = options.items.map((item) =>
    compileBreakdownItemToScene(item, options.visualDirection, pack.recommendedVfxAccent),
  );

  const initialSpec = assembleProductionFromTemplates({
    projectId: options.projectId,
    title: options.title,
    language: options.language,
    seed: options.seed,
    stylePackId: options.visualDirection.stylePackId,
    voiceoverScript: options.voiceoverScript,
    scenes,
    renderMode: options.renderMode ?? "preview",
  });

  if (options.transcript) {
    const syncResult = synchronizeSpecWithAudio({
      spec: initialSpec,
      transcript: options.transcript,
    });
    const validated = validateProductionSpec(syncResult.retimedSpec);
    if (!validated.valid || !validated.data) {
      throw new SpecValidationError("Compiled & retimed spec failed validation.", validated.errors);
    }
    return { spec: validated.data, syncResult };
  }

  const validated = validateProductionSpec(initialSpec);
  if (!validated.valid || !validated.data) {
    throw new SpecValidationError("Compiled spec failed validation.", validated.errors);
  }
  return { spec: validated.data };
}
