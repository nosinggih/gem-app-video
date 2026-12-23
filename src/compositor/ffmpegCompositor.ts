import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { detectAudioClipping, probeAudioFile } from "../audio/metadata.js";
import { EngineError, SpecValidationError } from "../core/errors.js";
import { encodePngSequenceToMp4, probeVideoFile } from "../runtime/frameSink.js";
import type { TransitionType } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";
import { escapePathForFfmpegFilter, writeSubtitleFiles } from "./subtitles.js";
import type {
  ComposeRequest,
  CompositionReport,
  CompositorBackend,
  FinalMediaValidation,
} from "./types.js";

function mapTransitionToXfade(type: TransitionType): string | undefined {
  switch (type) {
    case "cut":
      return undefined;
    case "crossfade":
      return "fade";
    case "dip_to_black":
      return "fadeblack";
    case "whip_pan":
      return "wipeleft";
    case "slide_left":
      return "slideleft";
    case "slide_right":
      return "slideright";
  }
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    let stderr = "";
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
      if (stderr.length > 32768) {
        stderr = stderr.slice(-32768);
      }
    });
    proc.on("error", reject);
    proc.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new EngineError("IO_ERROR", `FFmpeg composition failed (code ${code}):\n${stderr}`));
    });
  });
}

async function probeAllStreams(videoPath: string): Promise<{
  video?: Record<string, unknown>;
  audio?: Record<string, unknown>;
  format?: Record<string, unknown>;
}> {
  const absPath = path.resolve(videoPath);
  const args = [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,sample_rate,channels,duration:format=duration",
    "-of",
    "json",
    absPath,
  ];

  const stdout = await new Promise<string>((resolve, reject) => {
    let out = "";
    let err = "";
    const proc = spawn("ffprobe", args, { stdio: ["ignore", "pipe", "pipe"] });
    proc.stdout.on("data", (d: Buffer) => {
      out += d.toString("utf8");
    });
    proc.stderr.on("data", (d: Buffer) => {
      err += d.toString("utf8");
    });
    proc.on("error", reject);
    proc.once("close", (code) => {
      if (code === 0) resolve(out);
      else reject(new EngineError("IO_ERROR", `ffprobe final validation failed (code ${code}): ${err}`));
    });
  });

  const parsed = JSON.parse(stdout) as {
    streams?: Array<Record<string, unknown>>;
    format?: Record<string, unknown>;
  };

  return {
    video: parsed.streams?.find((s) => s.codec_type === "video"),
    audio: parsed.streams?.find((s) => s.codec_type === "audio"),
    format: parsed.format,
  };
}

export async function extractFrameFromMp4(options: {
  mp4Path: string;
  timeSec: number;
  outputPngPath: string;
}): Promise<string> {
  const outPath = path.resolve(options.outputPngPath);
  mkdirSync(path.dirname(outPath), { recursive: true });
  await runFfmpeg([
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(Math.max(0, options.timeSec)),
    "-i",
    path.resolve(options.mp4Path),
    "-frames:v",
    "1",
    outPath,
  ]);
  return outPath;
}

export async function verifyFinalVideo(options: {
  outputMp4Path: string;
  expectedWidth: number;
  expectedHeight: number;
  expectedMinDurationSec: number;
  voiceoverDurationSec?: number;
}): Promise<FinalMediaValidation> {
  const absPath = path.resolve(options.outputMp4Path);
  if (!existsSync(absPath)) {
    throw new EngineError("IO_ERROR", `Final MP4 does not exist at ${absPath}`);
  }

  const fileSizeBytes = statSync(absPath).size;
  const probed = await probeAllStreams(absPath);
  const clipping = await detectAudioClipping(absPath);

  const issues: string[] = [];

  if (fileSizeBytes < 1024) {
    issues.push(`Final MP4 file size is unexpectedly small (${fileSizeBytes} bytes).`);
  }

  const videoCodec = String(probed.video?.codec_name ?? "");
  const videoPixFmt = String(probed.video?.pix_fmt ?? "");
  const width = Number(probed.video?.width ?? 0);
  const height = Number(probed.video?.height ?? 0);
  const fps = String(probed.video?.r_frame_rate ?? "");
  const videoDurationSec = Number(probed.video?.duration ?? probed.format?.duration ?? 0);

  const audioCodec = String(probed.audio?.codec_name ?? "");
  const audioSampleRate = Number(probed.audio?.sample_rate ?? 0);
  const audioChannels = Number(probed.audio?.channels ?? 0);
  const audioDurationSec = Number(probed.audio?.duration ?? probed.format?.duration ?? 0);

  if (videoCodec !== "h264") issues.push(`Expected H.264 video codec, got "${videoCodec}".`);
  if (videoPixFmt !== "yuv420p") issues.push(`Expected yuv420p pixel format, got "${videoPixFmt}".`);
  if (width !== options.expectedWidth || height !== options.expectedHeight) {
    issues.push(
      `Dimension mismatch: expected ${options.expectedWidth}x${options.expectedHeight}, got ${width}x${height}.`,
    );
  }
  if (audioCodec !== "aac") issues.push(`Expected AAC audio codec, got "${audioCodec}".`);
  if (audioChannels < 1) issues.push("Missing audio stream in final MP4.");

  const avDurationDeltaSec = Math.round(Math.abs(videoDurationSec - audioDurationSec) * 10000) / 10000;
  if (avDurationDeltaSec > 0.35) {
    issues.push(
      `Audio/video duration mismatch (${avDurationDeltaSec}s: video=${videoDurationSec}s, audio=${audioDurationSec}s).`,
    );
  }
  if (
    options.voiceoverDurationSec !== undefined &&
    videoDurationSec + 0.15 < options.voiceoverDurationSec
  ) {
    issues.push(
      `Final video (${videoDurationSec}s) is shorter than voiceover (${options.voiceoverDurationSec}s).`,
    );
  }
  if (clipping.hasClipping) {
    issues.push(`Audio clipping detected (max_volume=${clipping.maxVolumeDb} dB).`);
  }

  return {
    outputPath: absPath,
    fileSizeBytes,
    videoCodec,
    videoPixFmt,
    width,
    height,
    fps,
    videoDurationSec: Math.round(videoDurationSec * 10000) / 10000,
    audioCodec,
    audioSampleRate,
    audioChannels,
    audioDurationSec: Math.round(audioDurationSec * 10000) / 10000,
    avDurationDeltaSec,
    clipping,
    valid: issues.length === 0,
    issues,
  };
}

/**
 * Primary independent FFmpeg Final Compositor Backend.
 * Combines rendered scene clips, transitions (xfade), VO, ducked BGM, timed SFX,
 * EBU R128 loudness normalization, and burned-in ASS subtitles into a verified MP4.
 */
export class FfmpegCompositor implements CompositorBackend {
  public readonly name = "ffmpeg-compositor";

  public async compose(request: ComposeRequest): Promise<CompositionReport> {
    const startMs = performance.now();

    const validation = validateProductionSpec(request.spec);
    if (!validation.valid || !validation.data) {
      throw new SpecValidationError("Cannot compose invalid ProductionSpec.", validation.errors);
    }
    const spec = validation.data;

    const workDir = path.resolve(request.workDir);
    const outMp4 = path.resolve(request.outputMp4Path);
    mkdirSync(workDir, { recursive: true });
    mkdirSync(path.dirname(outMp4), { recursive: true });

    // 1. Validate & resolve every scene clip (encoding PNG sequences if needed)
    const clipBySceneId = new Map(request.sceneClips.map((c) => [c.sceneId, c]));
    const resolvedSceneMp4s: Array<{
      sceneId: string;
      mp4Path: string;
      durationSec: number;
      width: number;
      height: number;
    }> = [];

    for (const scene of spec.scenes) {
      const clipInput = clipBySceneId.get(scene.id);
      if (!clipInput) {
        throw new EngineError("IO_ERROR", `Missing rendered clip input for scene "${scene.id}".`);
      }

      let sceneMp4Path = path.resolve(clipInput.clipPath);
      if (clipInput.isPngSequence) {
        const tempSceneMp4 = path.join(workDir, `${scene.id}_from_png.mp4`);
        await encodePngSequenceToMp4({
          framesDir: sceneMp4Path,
          outputMp4Path: tempSceneMp4,
          fps: spec.video.fps,
          expectedFrames: scene.durationSec * spec.video.fps,
        });
        sceneMp4Path = tempSceneMp4;
      }

      if (!existsSync(sceneMp4Path)) {
        throw new EngineError(
          "IO_ERROR",
          `Rendered scene file not found for "${scene.id}": ${sceneMp4Path}`,
        );
      }

      const info = await probeVideoFile(sceneMp4Path);
      resolvedSceneMp4s.push({
        sceneId: scene.id,
        mp4Path: sceneMp4Path,
        durationSec: info.durationSec > 0 ? info.durationSec : scene.durationSec,
        width: info.width,
        height: info.height,
      });
    }

    // Use the rendered clips' actual resolution (supports both full 1080x1920 and preview 540x960)
    const targetWidth = resolvedSceneMp4s[0]!.width;
    const targetHeight = resolvedSceneMp4s[0]!.height;
    const fps = spec.video.fps;

    // 2. Build FFmpeg inputs & video transition filter graph
    const ffmpegArgs: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
    const filterParts: string[] = [];

    for (let i = 0; i < resolvedSceneMp4s.length; i += 1) {
      ffmpegArgs.push("-i", resolvedSceneMp4s[i]!.mp4Path);
      filterParts.push(
        `[${i}:v]fps=${fps},scale=${targetWidth}:${targetHeight}:flags=lanczos,setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`,
      );
    }

    const transitionsApplied: CompositionReport["transitionsApplied"] = [];
    const sceneStartTimesSec: number[] = [0];
    let currentVideoLabel = "[v0]";
    let cumulativeDurationSec = resolvedSceneMp4s[0]!.durationSec;

    for (let i = 0; i < resolvedSceneMp4s.length - 1; i += 1) {
      const sceneSpec = spec.scenes[i]!;
      const nextSceneSpec = spec.scenes[i + 1]!;
      const nextClip = resolvedSceneMp4s[i + 1]!;

      const transType: TransitionType = sceneSpec.transitionOut?.type ?? "cut";
      const xfadeName = mapTransitionToXfade(transType);
      const rawTransSec =
        sceneSpec.transitionOut?.durationFrames !== undefined
          ? sceneSpec.transitionOut.durationFrames / fps
          : xfadeName
            ? 0.35
            : 0;

      // Clamp transition duration safely below 40% of either adjacent clip
      const transDurSec =
        xfadeName && rawTransSec > 0.04
          ? Math.min(rawTransSec, cumulativeDurationSec * 0.4, nextClip.durationSec * 0.4)
          : 0;

      const outLabel = `[vx${i}]`;

      if (xfadeName && transDurSec > 0.04) {
        const offsetSec = Math.max(0, Math.round((cumulativeDurationSec - transDurSec) * 10000) / 10000);
        filterParts.push(
          `${currentVideoLabel}[v${i + 1}]xfade=transition=${xfadeName}:duration=${transDurSec.toFixed(4)}:offset=${offsetSec.toFixed(4)}${outLabel}`,
        );
        transitionsApplied.push({
          fromSceneId: sceneSpec.id,
          toSceneId: nextSceneSpec.id,
          type: transType,
          durationSec: Math.round(transDurSec * 10000) / 10000,
          offsetSec,
        });
        sceneStartTimesSec.push(offsetSec);
        cumulativeDurationSec = offsetSec + nextClip.durationSec;
      } else {
        filterParts.push(`${currentVideoLabel}[v${i + 1}]concat=n=2:v=1:a=0${outLabel}`);
        transitionsApplied.push({
          fromSceneId: sceneSpec.id,
          toSceneId: nextSceneSpec.id,
          type: "cut",
          durationSec: 0,
          offsetSec: Math.round(cumulativeDurationSec * 10000) / 10000,
        });
        sceneStartTimesSec.push(cumulativeDurationSec);
        cumulativeDurationSec += nextClip.durationSec;
      }

      currentVideoLabel = outLabel;
    }

    const expectedVideoDurationSec = Math.round(cumulativeDurationSec * 10000) / 10000;

    // 3. Optional ASS/SRT subtitles burn-in
    let subtitleAssPath: string | undefined;
    let subtitleSrtPath: string | undefined;
    if (request.transcript && spec.subtitles?.enabled !== false) {
      const subFiles = writeSubtitleFiles({
        transcript: request.transcript,
        width: targetWidth,
        height: targetHeight,
        outDir: workDir,
        config: spec.subtitles,
      });
      subtitleAssPath = subFiles.assPath;
      subtitleSrtPath = subFiles.srtPath;
      const escapedAss = escapePathForFfmpegFilter(subtitleAssPath);
      filterParts.push(`${currentVideoLabel}ass='${escapedAss}'[vout]`);
      currentVideoLabel = "[vout]";
    }

    // 4. Audio mixing pipeline (VO + ducked BGM + timed SFX + loudnorm)
    let nextInputIdx = resolvedSceneMp4s.length;
    let voInputIdx: number | undefined;
    let voDurationSec: number | undefined;
    let bgmInputIdx: number | undefined;
    const sfxInputs: Array<{ inputIdx: number; delayMs: number; volumeDb: number }> = [];

    if (request.voiceoverPath) {
      const absVo = path.resolve(request.voiceoverPath);
      if (!existsSync(absVo)) {
        throw new EngineError("IO_ERROR", `Voiceover file not found: ${absVo}`);
      }
      voDurationSec = (await probeAudioFile(absVo)).durationSec;
      ffmpegArgs.push("-i", absVo);
      voInputIdx = nextInputIdx++;
    }

    if (request.bgmPath) {
      const absBgm = path.resolve(request.bgmPath);
      if (!existsSync(absBgm)) {
        throw new EngineError("IO_ERROR", `BGM file not found: ${absBgm}`);
      }
      ffmpegArgs.push("-stream_loop", "-1", "-i", absBgm);
      bgmInputIdx = nextInputIdx++;
    }

    const sceneStartById = new Map<string, number>();
    spec.scenes.forEach((s, idx) => sceneStartById.set(s.id, sceneStartTimesSec[idx] ?? 0));

    for (const sfx of request.sfxClips ?? []) {
      const absSfx = path.resolve(sfx.audioPath);
      if (!existsSync(absSfx)) {
        throw new EngineError("IO_ERROR", `SFX file not found: ${absSfx}`);
      }
      ffmpegArgs.push("-i", absSfx);
      const sceneStart = sceneStartById.get(sfx.sceneId) ?? 0;
      const delayMs = Math.max(0, Math.round((sceneStart + sfx.offsetSec) * 1000));
      sfxInputs.push({
        inputIdx: nextInputIdx++,
        delayMs,
        volumeDb: sfx.volumeDb ?? -6,
      });
    }

    const duckingEnabled = Boolean(
      voInputIdx !== undefined && bgmInputIdx !== undefined && spec.audio?.ducking?.enabled !== false,
    );
    const normalizationEnabled = Boolean(spec.audio?.normalization?.enabled !== false);

    let finalAudioLabel = "[aout]";
    const mixLabels: string[] = [];

    if (voInputIdx === undefined && bgmInputIdx === undefined && sfxInputs.length === 0) {
      // Generate clean silent stereo track matching video duration
      ffmpegArgs.push(
        "-f",
        "lavfi",
        "-t",
        expectedVideoDurationSec.toFixed(4),
        "-i",
        "anullsrc=channel_layout=stereo:sample_rate=48000",
      );
      const silentIdx = nextInputIdx++;
      filterParts.push(`[${silentIdx}:a]anull${finalAudioLabel}`);
    } else {
      if (voInputIdx !== undefined) {
        if (duckingEnabled) {
          filterParts.push(
            `[${voInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asplit=2[vo_mix][vo_sc]`,
          );
          mixLabels.push("[vo_mix]");
        } else {
          filterParts.push(
            `[${voInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[vo_mix]`,
          );
          mixLabels.push("[vo_mix]");
        }
      }

      if (bgmInputIdx !== undefined) {
        const bgmVolDb = spec.audio?.bgm?.volumeDb ?? -14;
        filterParts.push(
          `[${bgmInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=${bgmVolDb}dB,atrim=0:${expectedVideoDurationSec.toFixed(4)}[bgm_base]`,
        );

        if (duckingEnabled) {
          const thresholdLinear = Math.pow(10, (spec.audio?.ducking?.thresholdDb ?? -24) / 20);
          const ratio = spec.audio?.ducking?.ratio ?? 6;
          filterParts.push(
            `[bgm_base][vo_sc]sidechaincompress=threshold=${thresholdLinear.toFixed(5)}:ratio=${ratio}:attack=25:release=300[bgm_ducked]`,
          );
          mixLabels.push("[bgm_ducked]");
        } else {
          mixLabels.push("[bgm_base]");
        }
      }

      for (let s = 0; s < sfxInputs.length; s += 1) {
        const sfx = sfxInputs[s]!;
        const sfxLabel = `[sfx_${s}]`;
        filterParts.push(
          `[${sfx.inputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=${sfx.volumeDb}dB,adelay=${sfx.delayMs}|${sfx.delayMs}${sfxLabel}`,
        );
        mixLabels.push(sfxLabel);
      }

      const mixedLabel = mixLabels.length > 1 ? "[amixed]" : mixLabels[0]!;
      if (mixLabels.length > 1) {
        filterParts.push(
          `${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:dropout_transition=0:normalize=0${mixedLabel}`,
        );
      }

      const normChain = normalizationEnabled
        ? `loudnorm=I=${spec.audio?.normalization?.targetLufs ?? -14}:TP=${spec.audio?.normalization?.truePeakDb ?? -1.5}:LRA=11,`
        : "";
      filterParts.push(
        `${mixedLabel}${normChain}apad=whole_dur=${expectedVideoDurationSec.toFixed(4)},atrim=0:${expectedVideoDurationSec.toFixed(4)},asetpts=PTS-STARTPTS${finalAudioLabel}`,
      );
    }

    ffmpegArgs.push(
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      currentVideoLabel,
      "-map",
      finalAudioLabel,
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(fps),
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      outMp4,
    );

    await runFfmpeg(ffmpegArgs);

    // 5. Final output validation
    const finalValidation = await verifyFinalVideo({
      outputMp4Path: outMp4,
      expectedWidth: targetWidth,
      expectedHeight: targetHeight,
      expectedMinDurationSec: expectedVideoDurationSec,
      voiceoverDurationSec: voDurationSec,
    });

    if (!finalValidation.valid) {
      throw new EngineError(
        "IO_ERROR",
        `Final composed MP4 failed verification:\n- ${finalValidation.issues.join("\n- ")}`,
      );
    }

    // 6. Optional QA frame extraction from final composed MP4
    const qaFramePaths: string[] = [];
    if (request.extractQaFrames !== false) {
      const qaDir = path.join(workDir, "composed_qa_frames");
      const sampleTimes = [
        Math.min(1.0, expectedVideoDurationSec * 0.15),
        expectedVideoDurationSec * 0.5,
        Math.max(0, expectedVideoDurationSec - 1.0),
      ];
      for (let i = 0; i < sampleTimes.length; i += 1) {
        const png = await extractFrameFromMp4({
          mp4Path: outMp4,
          timeSec: sampleTimes[i]!,
          outputPngPath: path.join(qaDir, `composed_qa_${i + 1}.png`),
        });
        qaFramePaths.push(png);
      }
    }

    const report: CompositionReport = {
      backend: this.name,
      outputMp4Path: outMp4,
      subtitleAssPath,
      subtitleSrtPath,
      sceneCount: spec.scenes.length,
      expectedVideoDurationSec,
      transitionsApplied,
      audioMix: {
        hasVoiceover: voInputIdx !== undefined,
        hasBgm: bgmInputIdx !== undefined,
        duckingEnabled,
        sfxCount: sfxInputs.length,
        normalizationEnabled,
      },
      qaFramePaths,
      validation: finalValidation,
      elapsedMs: Math.round(performance.now() - startMs),
    };

    writeFileSync(
      path.join(workDir, "composition_report.json"),
      JSON.stringify(report, null, 2),
      "utf8",
    );

    return report;
  }
}
