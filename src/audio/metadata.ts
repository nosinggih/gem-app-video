import { spawn } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EngineError } from "../core/errors.js";
import type { AudioClippingReport, AudioMetadata } from "./types.js";

/**
 * Probes an audio file using ffprobe to extract exact duration and stream metadata.
 */
export async function probeAudioFile(audioPath: string): Promise<AudioMetadata> {
  const absPath = path.resolve(audioPath);
  const fileStat = statSync(absPath);

  const args = [
    "-v",
    "error",
    "-select_streams",
    "a:0",
    "-show_entries",
    "stream=codec_name,sample_rate,channels,bit_rate,duration:format=duration,bit_rate",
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
      else reject(new EngineError("IO_ERROR", `ffprobe audio failed (code ${code}): ${err}`));
    });
  });

  const parsed = JSON.parse(stdout) as {
    streams?: Array<Record<string, unknown>>;
    format?: Record<string, unknown>;
  };

  const stream = parsed.streams?.[0];
  if (!stream) {
    throw new EngineError("IO_ERROR", `No audio stream found in ${absPath}`);
  }

  const streamDuration = Number(stream.duration);
  const formatDuration = Number(parsed.format?.duration);
  const durationSec = Number.isFinite(streamDuration) && streamDuration > 0
    ? streamDuration
    : Number.isFinite(formatDuration) && formatDuration > 0
      ? formatDuration
      : 0;

  if (durationSec <= 0) {
    throw new EngineError("IO_ERROR", `Could not determine positive audio duration for ${absPath}`);
  }

  return {
    filePath: absPath,
    codecName: String(stream.codec_name ?? "unknown"),
    sampleRate: Number(stream.sample_rate ?? 0),
    channels: Number(stream.channels ?? 0),
    bitRate: Number(stream.bit_rate ?? parsed.format?.bit_rate ?? 0),
    durationSec: Math.round(durationSec * 10000) / 10000,
    fileSizeBytes: fileStat.size,
  };
}

/**
 * Inspects peak and mean audio loudness via FFmpeg volumedetect filter to catch clipping.
 */
export async function detectAudioClipping(
  audioPath: string,
  clippingThresholdDb: number = -0.1,
): Promise<AudioClippingReport> {
  const absPath = path.resolve(audioPath);
  const args = [
    "-hide_banner",
    "-i",
    absPath,
    "-af",
    "volumedetect",
    "-f",
    "null",
    "-",
  ];

  const stderr = await new Promise<string>((resolve, reject) => {
    let err = "";
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    proc.stderr.on("data", (d: Buffer) => {
      err += d.toString("utf8");
    });
    proc.on("error", reject);
    proc.once("close", (code) => {
      if (code === 0) resolve(err);
      else reject(new EngineError("IO_ERROR", `ffmpeg volumedetect failed (code ${code}): ${err}`));
    });
  });

  const maxMatch = stderr.match(/max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
  const meanMatch = stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i);
  const maxVolumeDb = maxMatch ? Number(maxMatch[1]) : -91;
  const meanVolumeDb = meanMatch ? Number(meanMatch[1]) : -91;

  return {
    filePath: absPath,
    maxVolumeDb,
    meanVolumeDb,
    hasClipping: maxVolumeDb >= clippingThresholdDb,
  };
}

/**
 * Writes a deterministic 16-bit PCM WAV file (useful for local audio tests and preserving raw PCM).
 */
export function writeWavPcm16(options: {
  outputPath: string;
  samples: Int16Array;
  sampleRate: number;
  channels?: number;
}): string {
  const absPath = path.resolve(options.outputPath);
  mkdirSync(path.dirname(absPath), { recursive: true });

  const channels = options.channels ?? 1;
  const bitsPerSample = 16;
  const byteRate = (options.sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataBytes = options.samples.byteLength;

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, 4, "ascii");
  header.write("fmt ", 12, 4, "ascii");
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(options.sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(dataBytes, 40);

  const payload = Buffer.from(
    options.samples.buffer,
    options.samples.byteOffset,
    options.samples.byteLength,
  );
  writeFileSync(absPath, Buffer.concat([header, payload]));
  return absPath;
}
