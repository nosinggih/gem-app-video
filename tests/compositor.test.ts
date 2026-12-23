import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { normalizeWordTimestamps } from "../src/audio/alignment.js";
import { writeWavPcm16 } from "../src/audio/metadata.js";
import { SyntheticTestTtsProvider } from "../src/audio/ttsProvider.js";
import { FfmpegCompositor } from "../src/compositor/ffmpegCompositor.js";
import {
  buildSubtitleCues,
  escapePathForFfmpegFilter,
  generateAssSubtitleContent,
  generateSrtSubtitleContent,
} from "../src/compositor/subtitles.js";
import { FfmpegPipeFrameSink } from "../src/runtime/frameSink.js";
import type { ProductionSpec } from "../src/schema/types.js";

async function makeSolidColorClip(options: {
  outputMp4: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  rgb: [number, number, number];
}): Promise<void> {
  const sink = new FfmpegPipeFrameSink({
    outputMp4Path: options.outputMp4,
    crf: 22,
    preset: "ultrafast",
  });
  const totalFrames = options.durationSec * options.fps;
  sink.init({
    width: options.width,
    height: options.height,
    fps: options.fps,
    expectedFrames: totalFrames,
    flipY: false,
  });

  const frame = new Uint8Array(options.width * options.height * 4);
  for (let i = 0; i < frame.length; i += 4) {
    frame[i] = options.rgb[0];
    frame[i + 1] = options.rgb[1];
    frame[i + 2] = options.rgb[2];
    frame[i + 3] = 255;
  }

  for (let f = 0; f < totalFrames; f += 1) {
    await sink.writeFrame(f, frame);
  }
  await sink.close();
}

function makeSimpleWav(outputPath: string, durationSec: number, freqHz: number): string {
  const sampleRate = 48000;
  const count = Math.round(durationSec * sampleRate);
  const samples = new Int16Array(count);
  for (let i = 0; i < count; i += 1) {
    samples[i] = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.18 * 32767);
  }
  return writeWavPcm16({ outputPath, samples, sampleRate, channels: 1 });
}

describe("Phase 5 Final Compositor & Subtitles", () => {
  it("generates non-overlapping ASS and SRT subtitles and escapes Windows paths for FFmpeg", () => {
    const transcript = normalizeWordTimestamps({
      rawWords: [
        { word: "Kota", startSec: 0.1, endSec: 0.5 },
        { word: "besar", startSec: 0.52, endSec: 0.9 },
        { word: "terasa", startSec: 0.92, endSec: 1.3 },
        { word: "panas", startSec: 1.32, endSec: 1.8 },
        { word: "malam", startSec: 1.82, endSec: 2.2 },
        { word: "hari.", startSec: 2.22, endSec: 2.7 },
      ],
      language: "id-ID",
      durationSec: 3.0,
      source: "gemini_transcribe",
    });

    const cues = buildSubtitleCues(transcript, 18);
    assert.ok(cues.length >= 2);
    for (let i = 1; i < cues.length; i += 1) {
      assert.ok(cues[i]!.startSec >= cues[i - 1]!.endSec, "Cues must never overlap");
    }

    const ass = generateAssSubtitleContent({ transcript, width: 1080, height: 1920 });
    assert.ok(ass.includes("PlayResX: 1080"));
    assert.ok(ass.includes("PlayResY: 1920"));
    assert.ok(ass.includes("Dialogue:"));

    const srt = generateSrtSubtitleContent({ transcript });
    assert.ok(srt.includes("-->"));

    const escaped = escapePathForFfmpegFilter("E:\\APLIKASI\\gem-app-video\\sub.ass");
    assert.equal(escaped.includes("\\:"), true);
    assert.equal(escaped.includes("\\A"), false);
  });

  it("composes multi-scene clips with xfade, ducked BGM, timed SFX, loudnorm, and burned ASS subtitles", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-compose-test-"));
    try {
      const demoSpecPath = path.resolve(
        process.cwd(),
        "projects/demo_minimal_short/production.spec.json",
      );
      const baseSpec = JSON.parse(readFileSync(demoSpecPath, "utf8")) as ProductionSpec;

      // Compact 2-scene spec (2s + 2s = 4s with 10-frame crossfade -> ~3.67s)
      const spec: ProductionSpec = {
        ...baseSpec,
        video: { ...baseSpec.video, width: 270, height: 480, fps: 15 },
        scenes: [
          { ...structuredClone(baseSpec.scenes[0]!), durationSec: 2, transitionOut: { type: "crossfade", durationFrames: 6 } },
          { ...structuredClone(baseSpec.scenes[1]!), durationSec: 2, transitionOut: { type: "cut", durationFrames: 0 } },
        ],
      };

      const clip1 = path.join(workDir, "s1.mp4");
      const clip2 = path.join(workDir, "s2.mp4");
      await makeSolidColorClip({ outputMp4: clip1, width: 270, height: 480, fps: 15, durationSec: 2, rgb: [30, 55, 95] });
      await makeSolidColorClip({ outputMp4: clip2, width: 270, height: 480, fps: 15, durationSec: 2, rgb: [185, 85, 55] });

      const tts = new SyntheticTestTtsProvider({ durationSec: 3.1 });
      const vo = await tts.generateSpeech({
        scriptText: "Halo Jakarta! Ini tes komposisi akhir.",
        language: "id-ID",
        voice: "test-tone",
        outputAudioPath: path.join(workDir, "vo.wav"),
      });
      const bgmPath = makeSimpleWav(path.join(workDir, "bgm.wav"), 4.0, 220);
      const sfxPath = makeSimpleWav(path.join(workDir, "sfx.wav"), 0.3, 540);

      const transcript = normalizeWordTimestamps({
        rawWords: [
          { word: "Halo", startSec: 0.1, endSec: 0.6 },
          { word: "Jakarta!", startSec: 0.65, endSec: 1.3 },
          { word: "Komposisi", startSec: 1.6, endSec: 2.3 },
          { word: "berhasil.", startSec: 2.35, endSec: 3.0 },
        ],
        language: "id-ID",
        durationSec: vo.metadata.durationSec,
        source: "external_forced_aligner",
      });

      const compositor = new FfmpegCompositor();
      const outMp4 = path.join(workDir, "final.mp4");
      const report = await compositor.compose({
        spec,
        sceneClips: [
          { sceneId: spec.scenes[0]!.id, clipPath: clip1 },
          { sceneId: spec.scenes[1]!.id, clipPath: clip2 },
        ],
        outputMp4Path: outMp4,
        workDir: path.join(workDir, "compose_work"),
        voiceoverPath: vo.audioPath,
        bgmPath,
        sfxClips: [{ sceneId: spec.scenes[1]!.id, audioPath: sfxPath, offsetSec: 0.1, volumeDb: -6 }],
        transcript,
        extractQaFrames: true,
      });

      assert.equal(report.validation.valid, true, `Validation issues: ${report.validation.issues.join("; ")}`);
      assert.equal(report.validation.videoCodec, "h264");
      assert.equal(report.validation.videoPixFmt, "yuv420p");
      assert.equal(report.validation.width, 270);
      assert.equal(report.validation.height, 480);
      assert.equal(report.validation.audioCodec, "aac");
      assert.equal(report.validation.audioSampleRate, 48000);
      assert.equal(report.validation.audioChannels, 2);
      assert.equal(report.validation.clipping.hasClipping, false);
      assert.equal(report.audioMix.duckingEnabled, true);
      assert.equal(report.audioMix.normalizationEnabled, true);
      assert.equal(report.transitionsApplied[0]?.type, "crossfade");
      assert.ok(report.subtitleAssPath && existsSync(report.subtitleAssPath));
      assert.ok(report.qaFramePaths.length === 3 && existsSync(report.qaFramePaths[0]!));
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("fails cleanly when a required scene clip is missing", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-compose-missing-"));
    try {
      const demoSpecPath = path.resolve(
        process.cwd(),
        "projects/demo_minimal_short/production.spec.json",
      );
      const spec = JSON.parse(readFileSync(demoSpecPath, "utf8")) as ProductionSpec;
      const compositor = new FfmpegCompositor();

      await assert.rejects(
        () =>
          compositor.compose({
            spec,
            sceneClips: [],
            outputMp4Path: path.join(workDir, "final.mp4"),
            workDir,
          }),
        /Missing rendered clip input/,
      );
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
