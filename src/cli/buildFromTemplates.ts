import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AssetRegistry } from "../assets/registry.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import { createSeededRandom } from "../core/prng.js";
import { createFrameClock, runSceneLifecycle } from "../core/sceneLifecycle.js";
import { createThreeSceneComposer } from "../engine/sceneComposer.js";
import {
  assembleProductionFromTemplates,
  createDramaticRevealScene,
  createExplainer3DComparisonScene,
  createHookCharacterScene,
  createHybridStatCalloutScene,
  createKineticTransitionBeatScene,
  createOutroCtaScene,
} from "../library/sceneTemplates.js";
import { validateProductionSpec } from "../schema/validator.js";

/**
 * Demonstrates building a complete 60-second Indonesian YouTube Short purely
 * from reusable Phase 6 templates with zero engine code changes.
 */
export function buildSample60sSolarShort() {
  return assembleProductionFromTemplates({
    projectId: "short_002_energi_matahari_60s",
    title: "1 Jam Cahaya Matahari Cukup untuk Seluruh Bumi 1 Tahun?",
    description: "YouTube Short 60 detik dibangun 100% dari Reusable Library Phase 6.",
    seed: 20260601,
    stylePackId: "style_cyber_explainer_v1",
    voiceoverScript:
      "Tahukah kamu satu jam sinar matahari yang menyentuh bumi menyimpan energi lebih besar dari kebutuhan seluruh manusia selama satu tahun penuh? Mari kita bedah datanya!",
    scenes: [
      createHookCharacterScene({
        id: "sc_01_hook",
        durationSec: 5,
        narrativePurpose: "Hook mengejutkan tentang potensi energi surya.",
        headlineText: "1 JAM = ENERGI 1 TAHUN?",
        characterId: "char_narrator_01",
        variant: "excited",
        environmentId: "env_tropical_street_01",
        profileId: "hook_punch",
      }),
      createHookCharacterScene({
        id: "sc_02_skeptic_question",
        durationSec: 6,
        narrativePurpose: "Pertanyaan kritis: kenapa kita masih pakai fosil?",
        headlineText: "KOK MASIH PAKAI FOSIL?",
        characterId: "char_skeptic_01",
        environmentId: "env_jakarta_rooftop_01",
        profileId: "documentary_handheld",
      }),
      createKineticTransitionBeatScene({
        id: "sc_03_bridge_data",
        durationSec: 3,
        narrativePurpose: "Transisi cepat menuju fakta angka.",
        punchText: "LIHAT ANGKANYA!",
        environmentId: "env_futuristic_lab_01",
      }),
      createExplainer3DComparisonScene({
        id: "sc_04_energy_compare",
        durationSec: 8,
        narrativePurpose: "Perbandingan 3D energi surya vs konsumsi global.",
        headlineText: "SURYA VS KONSUMSI BUMI",
        leftHeight: 3.4,
        rightHeight: 0.9,
        leftColor: "#f59e0b",
        rightColor: "#00f5d4",
        environmentId: "env_data_grid_01",
      }),
      createHybridStatCalloutScene({
        id: "sc_05_scientist_efficiency",
        durationSec: 8,
        narrativePurpose: "Dr. Sari menjelaskan efisiensi panel surya modern.",
        statHeadline: "EFISIENSI PANEL ~22%",
        characterId: "char_scientist_01",
        environmentId: "env_futuristic_lab_01",
        accentColor: "#00f5d4",
      }),
      createDramaticRevealScene({
        id: "sc_06_storage_challenge",
        durationSec: 7,
        narrativePurpose: "Tantangan utama: penyimpanan baterai malam hari.",
        headlineText: "TANTANGAN: BATERAI",
        environmentId: "env_jakarta_rooftop_01",
        primaryColor: "#f72585",
      }),
      createExplainer3DComparisonScene({
        id: "sc_07_cost_drop",
        durationSec: 7,
        narrativePurpose: "Penurunan biaya panel surya dalam 10 tahun terakhir.",
        headlineText: "BIAYA TURUN 85%",
        leftHeight: 3.2,
        rightHeight: 0.7,
        leftColor: "#ef4444",
        rightColor: "#10b981",
        environmentId: "env_data_grid_01",
      }),
      createKineticTransitionBeatScene({
        id: "sc_08_bridge_future",
        durationSec: 3,
        narrativePurpose: "Transisi ke solusi masa depan.",
        punchText: "MASA DEPAN CERAH",
        environmentId: "env_tropical_street_01",
      }),
      createHybridStatCalloutScene({
        id: "sc_09_indonesia_potential",
        durationSec: 7,
        narrativePurpose: "Potensi khatulistiwa Indonesia sepanjang tahun.",
        statHeadline: "KHATULISTIWA: 3.200 GW",
        characterId: "char_narrator_01",
        environmentId: "env_tropical_street_01",
        accentColor: "#f59e0b",
      }),
      createOutroCtaScene({
        id: "sc_10_outro_cta",
        durationSec: 6,
        narrativePurpose: "Ajakan diskusi komentar dan subscribe.",
        ctaText: "KOMEN PENDAPATMU!",
        characterId: "char_narrator_01",
        environmentId: "env_jakarta_rooftop_01",
      }),
    ],
  });
}

async function main(): Promise<void> {
  const config = loadEngineConfig();
  const logger = createLogger({ level: "warn", scope: "cli:library" });

  const spec = buildSample60sSolarShort();
  const validation = validateProductionSpec(spec);
  if (!validation.valid) {
    console.error("Validation failed:", validation.errors);
    process.exit(1);
  }

  const outPath = path.resolve(
    config.workspaceRoot,
    "projects/short_002_energi_matahari_60s/production.spec.json",
  );
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(spec, null, 2), "utf8");

  const registry = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
  registry.loadManifestFile("assets/manifest.json");
  const audit = registry.auditSpecAssets(spec);

  // Quick Three.js lifecycle smoke test across all 10 scenes at 1 FPS (60 keyframes)
  const rootRng = createSeededRandom(spec.project.seed);
  let evaluatedKeyframes = 0;
  for (const scene of spec.scenes) {
    const clock = createFrameClock(scene.durationSec, 1);
    await runSceneLifecycle(createThreeSceneComposer(), {
      spec,
      scene,
      clock,
      rng: rootRng.fork(`scene:${scene.id}`),
      assets: registry,
      logger,
      config,
    });
    evaluatedKeyframes += clock.totalFrames;
  }

  const totalSec = spec.scenes.reduce((s, sc) => s + sc.durationSec, 0);
  console.log("=== Phase 6 Reusable Library — 60s Short Assembly ===");
  console.log(`Generated Spec: ${outPath}`);
  console.log(`Scenes: ${spec.scenes.length} | Total Duration: ${totalSec}s (${totalSec * spec.video.fps} frames @ ${spec.video.fps}fps)`);
  console.log(`Validation Warnings: ${validation.warnings.length}`);
  console.log(`Asset Audit: ${audit.loadedCount}/${audit.totalReferences} loaded (${audit.fallbackCount} fallbacks)`);
  console.log(`Three.js Lifecycle Smoke Test: ${evaluatedKeyframes} scene-seconds initialized, updated, and disposed cleanly.`);
}

// Run when invoked directly via tsx
if (process.argv[1] && path.resolve(process.argv[1]).endsWith("buildFromTemplates.ts")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
