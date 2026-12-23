import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { normalizeWordTimestamps } from "../audio/alignment.js";
import { writeWavPcm16 } from "../audio/metadata.js";
import { SyntheticTestTtsProvider } from "../audio/ttsProvider.js";
import type { NormalizedTranscript } from "../audio/types.js";
import { FfmpegCompositor } from "../compositor/ffmpegCompositor.js";
import { loadEngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import type { ProductionSpec } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";

function parseArgs(argv: string[]): {
  specPath: string;
  rawScenesDir?: string;
  voPath?: string;
  bgmPath?: string;
  timestampsPath?: string;
  outPath?: string;
  demoAudio: boolean;
} {
  let specPath = "projects/phase2_visual_showcase/production.spec.json";
  let rawScenesDir: string | undefined;
  let voPath: string | undefined;
  let bgmPath: string | undefined;
  let timestampsPath: string | undefined;
  let outPath: string | undefined;
  let demoAudio = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--spec" && argv[i + 1]) specPath = argv[++i]!;
    else if (arg === "--raw-scenes" && argv[i + 1]) rawScenesDir = argv[++i]!;
    else if (arg === "--vo" && argv[i + 1]) voPath = argv[++i]!;
    else if (arg === "--bgm" && argv[i + 1]) bgmPath = argv[++i]!;
    else if (arg === "--timestamps" && argv[i + 1]) timestampsPath = argv[++i]!;
    else if (arg === "--out" && argv[i + 1]) outPath = argv[++i]!;
    else if (arg === "--demo-audio") demoAudio = true;
  }

  return { specPath, rawScenesDir, voPath, bgmPath, timestampsPath, outPath, demoAudio };
}

function createDemoBgmWav(outputPath: string, durationSec: number): string {
  const sampleRate = 48000;
  const total = Math.round(durationSec * sampleRate);
  const samples = new Int16Array(total * 2);
  const notes = [220, 261.63, 293.66, 329.63];
  for (let i = 0; i < total; i += 1) {
    const t = i / sampleRate;
    const freq = notes[Math.floor(t / 1.5) % notes.length]!;
    const pad = (Math.sin(2 * Math.PI * freq * t) + 0.5 * Math.sin(2 * Math.PI * (freq * 0.5) * t)) * 0.14;
    const val = Math.round(pad * 32767);
    samples[i * 2] = val;
    samples[i * 2 + 1] = val;
  }
  return writeWavPcm16({ outputPath, samples, sampleRate, channels: 2 });
}

function createDemoSfxWav(outputPath: string): string {
  const sampleRate = 48000;
  const total = Math.round(0.4 * sampleRate);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / sampleRate;
    const env = Math.exp(-t * 10);
    const sweep = 420 - t * 600;
    samples[i] = Math.round(Math.sin(2 * Math.PI * Math.max(80, sweep) * t) * env * 0.4 * 32767);
  }
  return writeWavPcm16({ outputPath, samples, sampleRate, channels: 1 });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadEngineConfig();
  const logger = createLogger({ level: config.logLevel, scope: "cli:compose" });

  const absSpec = path.resolve(config.workspaceRoot, args.specPath);
  const validated = validateProductionSpec(JSON.parse(readFileSync(absSpec, "utf8")) as ProductionSpec);
  if (!validated.valid || !validated.data) {
    logger.error("Invalid ProductionSpec", { errors: validated.errors });
    process.exit(1);
  }
  const spec = validated.data;

  const renderDir = path.dirname(path.resolve(config.workspaceRoot, spec.render.outputPath));
  const rawScenesDir = path.resolve(config.workspaceRoot, args.rawScenesDir ?? path.join(renderDir, "raw_scenes"));
  const workDir = path.join(renderDir, "compose_work");
  const outMp4 = path.resolve(config.workspaceRoot, args.outPath ?? path.join(renderDir, "final_composed.mp4"));
  mkdirSync(workDir, { recursive: true });

  const sceneClips = spec.scenes.map((s) => ({
    sceneId: s.id,
    clipPath: path.join(rawScenesDir, `${s.id}.mp4`),
  }));

  let voPath = args.voPath ? path.resolve(config.workspaceRoot, args.voPath) : undefined;
  let bgmPath = args.bgmPath ? path.resolve(config.workspaceRoot, args.bgmPath) : undefined;
  let transcript: NormalizedTranscript | undefined;
  const sfxClips: Array<{ sceneId: string; audioPath: string; offsetSec: number; volumeDb: number }> = [];

  if (args.timestampsPath && existsSync(path.resolve(config.workspaceRoot, args.timestampsPath))) {
    transcript = JSON.parse(
      readFileSync(path.resolve(config.workspaceRoot, args.timestampsPath), "utf8"),
    ) as NormalizedTranscript;
  }

  if (args.demoAudio) {
    const tts = new SyntheticTestTtsProvider({ durationSec: 9.2 });
    const vo = await tts.generateSpeech({
      scriptText: "Kenapa kota besar terasa panas di malam hari? Beton gedung menyimpan panas seharian. Mari kita lihat cara ruang hijau mendinginkannya!",
      language: "id-ID",
      voice: "test-tone",
      outputAudioPath: path.join(workDir, "demo_vo.wav"),
    });
    voPath = vo.audioPath;
    bgmPath = createDemoBgmWav(path.join(workDir, "demo_bgm.wav"), 12);
    const sfxPath = createDemoSfxWav(path.join(workDir, "demo_impact_sfx.wav"));
    if (spec.scenes[2]) {
      sfxClips.push({ sceneId: spec.scenes[2].id, audioPath: sfxPath, offsetSec: 0.2, volumeDb: -4 });
    }
    transcript = normalizeWordTimestamps({
      rawWords: [
        { word: "Kenapa", startSec: 0.2, endSec: 0.65 },
        { word: "kota", startSec: 0.68, endSec: 1.05 },
        { word: "besar", startSec: 1.08, endSec: 1.48 },
        { word: "terasa", startSec: 1.5, endSec: 1.95 },
        { word: "panas?", startSec: 1.98, endSec: 2.55 },
        { word: "Beton", startSec: 3.1, endSec: 3.6 },
        { word: "gedung", startSec: 3.65, endSec: 4.15 },
        { word: "menyimpan", startSec: 4.2, endSec: 4.85 },
        { word: "panas", startSec: 4.9, endSec: 5.4 },
        { word: "seharian.", startSec: 5.45, endSec: 6.1 },
        { word: "Ruang", startSec: 6.6, endSec: 7.1 },
        { word: "hijau", startSec: 7.15, endSec: 7.65 },
        { word: "mendinginkan", startSec: 7.7, endSec: 8.4 },
        { word: "kota!", startSec: 8.45, endSec: 9.0 },
      ],
      language: "id-ID",
      durationSec: vo.metadata.durationSec,
      source: "external_forced_aligner",
    });
  }

  const compositor = new FfmpegCompositor();
  const report = await compositor.compose({
    spec,
    sceneClips,
    outputMp4Path: outMp4,
    workDir,
    voiceoverPath: voPath,
    bgmPath,
    sfxClips,
    transcript,
    extractQaFrames: true,
  });

  console.log("\n=== Phase 5 Final Composition Report ===");
  console.log(`Output MP4: ${report.outputMp4Path} (${(report.validation.fileSizeBytes / 1024).toFixed(1)} KB)`);
  console.log(
    `Video: ${report.validation.videoCodec} ${report.validation.width}x${report.validation.height} ${report.validation.videoPixFmt} @ ${report.validation.fps} (${report.validation.videoDurationSec}s)`,
  );
  console.log(
    `Audio: ${report.validation.audioCodec} ${report.validation.audioSampleRate}Hz ${report.validation.audioChannels}ch (${report.validation.audioDurationSec}s) | maxVol=${report.validation.clipping.maxVolumeDb}dB clipping=${report.validation.clipping.hasClipping}`,
  );
  console.log(
    `Mix: VO=${report.audioMix.hasVoiceover} BGM=${report.audioMix.hasBgm} Ducking=${report.audioMix.duckingEnabled} SFX=${report.audioMix.sfxCount} Loudnorm=${report.audioMix.normalizationEnabled}`,
  );
  console.log(`Transitions: ${report.transitionsApplied.map((t) => `${t.fromSceneId}->${t.toSceneId}(${t.type})`).join(", ")}`);
  console.log(`QA Frames: ${report.qaFramePaths.length} | Valid: ${report.validation.valid} | Elapsed: ${report.elapsedMs}ms`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
