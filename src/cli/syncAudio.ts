import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  ExternalJsonForcedAligner,
  FfmpegSilenceSegmentAligner,
  GeminiTranscribeAligner,
  resolveAudioTimestamps,
} from "../audio/alignment.js";
import { detectAudioClipping, probeAudioFile } from "../audio/metadata.js";
import { synchronizeSpecWithAudio } from "../audio/syncEngine.js";
import { GeminiTtsProvider, SyntheticTestTtsProvider } from "../audio/ttsProvider.js";
import type { TimestampAligner, TtsGenerateResult } from "../audio/types.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import type { ProductionSpec } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";

function parseArgs(argv: string[]): {
  specPath: string;
  provider: "synthetic" | "gemini";
  aligner: "silence" | "gemini" | "external";
  audioPath?: string;
  alignmentJsonPath?: string;
  outDir?: string;
  durationSec?: number;
} {
  let specPath = "projects/demo_minimal_short/production.spec.json";
  let provider: "synthetic" | "gemini" = "synthetic";
  let aligner: "silence" | "gemini" | "external" = "silence";
  let audioPath: string | undefined;
  let alignmentJsonPath: string | undefined;
  let outDir: string | undefined;
  let durationSec: number | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--spec" && argv[i + 1]) {
      specPath = argv[++i]!;
    } else if (arg === "--provider" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val === "gemini" || val === "synthetic") provider = val;
    } else if (arg === "--aligner" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val === "silence" || val === "gemini" || val === "external") aligner = val;
    } else if (arg === "--audio" && argv[i + 1]) {
      audioPath = argv[++i]!;
    } else if (arg === "--alignment-json" && argv[i + 1]) {
      alignmentJsonPath = argv[++i]!;
    } else if (arg === "--out-dir" && argv[i + 1]) {
      outDir = argv[++i]!;
    } else if (arg === "--duration-sec" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) durationSec = parsed;
    }
  }

  return { specPath, provider, aligner, audioPath, alignmentJsonPath, outDir, durationSec };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadEngineConfig();
  const logger = createLogger({ level: config.logLevel, json: config.logJson, scope: "cli:sync-audio" });

  const absSpec = path.resolve(config.workspaceRoot, args.specPath);
  const validated = validateProductionSpec(JSON.parse(readFileSync(absSpec, "utf8")) as ProductionSpec);
  if (!validated.valid || !validated.data) {
    logger.error("Invalid ProductionSpec", { errors: validated.errors });
    process.exit(1);
  }
  const spec = validated.data;

  const outDir = path.resolve(
    config.workspaceRoot,
    args.outDir ?? path.join(path.dirname(spec.render.outputPath), "audio_sync"),
  );
  mkdirSync(outDir, { recursive: true });

  const scriptText =
    spec.audio?.voiceover?.scriptText ??
    spec.scenes.map((s) => s.narrativePurpose).join(" ");

  let ttsResult: TtsGenerateResult;
  if (args.audioPath) {
    const absAudio = path.resolve(config.workspaceRoot, args.audioPath);
    const metadata = await probeAudioFile(absAudio);
    ttsResult = {
      provider: "existing-file",
      model: "external",
      voice: spec.audio?.voiceover?.voiceId ?? "external",
      audioPath: absAudio,
      metadata,
      transcriptText: scriptText,
    };
  } else {
    const ttsProvider =
      args.provider === "gemini"
        ? new GeminiTtsProvider()
        : new SyntheticTestTtsProvider({ durationSec: args.durationSec });

    logger.info("Generating voiceover audio", { provider: ttsProvider.name });
    ttsResult = await ttsProvider.generateSpeech({
      scriptText,
      language: spec.project.language,
      voice: spec.audio?.voiceover?.voiceId ?? "Kore",
      outputAudioPath: path.join(outDir, "voiceover.wav"),
      outputMetadataPath: path.join(outDir, "voiceover_metadata.json"),
      outputTranscriptPath: path.join(outDir, "voiceover_transcript.txt"),
    });
  }

  const clipping = await detectAudioClipping(ttsResult.audioPath);
  logger.info("Audio probed", {
    durationSec: ttsResult.metadata.durationSec,
    sampleRate: ttsResult.metadata.sampleRate,
    channels: ttsResult.metadata.channels,
    maxVolumeDb: clipping.maxVolumeDb,
    hasClipping: clipping.hasClipping,
  });

  let aligner: TimestampAligner;
  if (args.aligner === "gemini") {
    aligner = new GeminiTranscribeAligner();
  } else if (args.aligner === "external") {
    if (!args.alignmentJsonPath) {
      throw new Error("--alignment-json is required when --aligner external is selected.");
    }
    aligner = new ExternalJsonForcedAligner(args.alignmentJsonPath);
  } else {
    aligner = new FfmpegSilenceSegmentAligner();
  }

  const transcript = await resolveAudioTimestamps({
    ttsResult,
    language: spec.project.language,
    aligner,
  });

  const { retimedSpec, report } = synchronizeSpecWithAudio({ spec, transcript });

  writeFileSync(
    path.join(outDir, "timestamps.json"),
    JSON.stringify(transcript, null, 2),
    "utf8",
  );
  writeFileSync(
    path.join(outDir, "retimed.spec.json"),
    JSON.stringify(retimedSpec, null, 2),
    "utf8",
  );
  writeFileSync(
    path.join(outDir, "sync_report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );

  console.log("\n=== Phase 4 Audio Synchronization Report ===");
  console.log(`Audio Duration: ${report.audioDurationSec}s (target integer: ${report.targetIntegerDurationSec}s)`);
  console.log(
    `Video Duration: ${report.originalVideoDurationSec}s -> ${report.retimedVideoDurationSec}s | Case: ${report.caseType} | VO Cut-Off Risk: ${report.voCutOffRisk}`,
  );
  console.log(`Timestamp Source: ${transcript.source} (${transcript.granularity}, ${transcript.segments.length} segments, ${transcript.words.length} words)`);
  for (const s of report.scenes) {
    console.log(
      `  - ${s.sceneId}: ${s.originalDurationSec}s -> ${s.retimedDurationSec}s [${s.action}] animScale=${s.animationTimeScale}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
