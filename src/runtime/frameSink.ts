import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { EngineError } from "../core/errors.js";

export interface FrameSinkInitMeta {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly expectedFrames: number;
  /** True when source pixels come from WebGL readPixels (bottom-to-top rows). */
  readonly flipY: boolean;
}

export interface FrameSinkResult {
  readonly kind: "png_sequence" | "ffmpeg_pipe" | "composite";
  readonly framesWritten: number;
  readonly outputPath: string;
  readonly extraOutputs?: string[];
}

export interface FrameSink {
  init(meta: FrameSinkInitMeta): Promise<void> | void;
  writeFrame(frameIndex: number, rgbaPixels: Uint8Array): Promise<void> | void;
  close(): Promise<FrameSinkResult>;
  abort(reason?: string): Promise<void> | void;
}

// --- Zero-dependency deterministic RGBA -> PNG encoder ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  chunk.writeUInt32BE(crc32(crcInput), 8 + data.length);
  return chunk;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * Deterministically encodes raw RGBA pixels into a valid PNG buffer.
 * Supports vertical flip (for WebGL bottom-up readPixels).
 */
export function encodeRgbaToPng(
  rgba: Uint8Array,
  width: number,
  height: number,
  flipY: boolean,
): Buffer {
  const expectedBytes = width * height * 4;
  if (rgba.byteLength !== expectedBytes) {
    throw new EngineError(
      "IO_ERROR",
      `RGBA buffer size mismatch: expected ${expectedBytes} bytes for ${width}x${height}, got ${rgba.byteLength}.`,
    );
  }

  const rowStride = width * 4;
  const rawScanlines = Buffer.allocUnsafe((rowStride + 1) * height);

  for (let y = 0; y < height; y += 1) {
    const srcRow = flipY ? height - 1 - y : y;
    const srcOffset = srcRow * rowStride;
    const dstOffset = y * (rowStride + 1);
    rawScanlines[dstOffset] = 0; // PNG filter type 0 (None)
    rawScanlines.set(rgba.subarray(srcOffset, srcOffset + rowStride), dstOffset + 1);
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const compressed = deflateSync(rawScanlines, { level: 3 });

  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function formatFrameFilename(frameIndex: number): string {
  return `frame_${String(frameIndex).padStart(6, "0")}.png`;
}

/**
 * Exports deterministic PNG sequences into an organized output directory.
 */
export class PngSequenceFrameSink implements FrameSink {
  private readonly outputDir: string;
  private meta?: FrameSinkInitMeta;
  private framesWritten = 0;
  private readonly writtenIndices = new Set<number>();

  constructor(outputDir: string) {
    this.outputDir = path.resolve(outputDir);
  }

  public init(meta: FrameSinkInitMeta): void {
    this.meta = meta;
    this.framesWritten = 0;
    this.writtenIndices.clear();
    mkdirSync(this.outputDir, { recursive: true });
  }

  public writeFrame(frameIndex: number, rgbaPixels: Uint8Array): void {
    if (!this.meta) {
      throw new EngineError("IO_ERROR", "PngSequenceFrameSink.init() must be called before writeFrame().");
    }
    const png = encodeRgbaToPng(rgbaPixels, this.meta.width, this.meta.height, this.meta.flipY);
    const filePath = path.join(this.outputDir, formatFrameFilename(frameIndex));
    writeFileSync(filePath, png);
    this.writtenIndices.add(frameIndex);
    this.framesWritten += 1;
  }

  public async close(): Promise<FrameSinkResult> {
    if (!this.meta) {
      throw new EngineError("IO_ERROR", "PngSequenceFrameSink closed before init().");
    }
    const missing = findMissingFramesInDirectory(this.outputDir, this.meta.expectedFrames);
    if (missing.length > 0) {
      throw new EngineError(
        "IO_ERROR",
        `PNG sequence incomplete in ${this.outputDir}: missing ${missing.length} frame(s), first missing index=${missing[0]}.`,
      );
    }
    return {
      kind: "png_sequence",
      framesWritten: this.framesWritten,
      outputPath: this.outputDir,
    };
  }

  public abort(): void {
    // Keep partial directory intact for diagnostics; caller may clean up temp dir if desired.
  }
}

export function findMissingFramesInDirectory(dir: string, expectedFrames: number): number[] {
  const missing: number[] = [];
  for (let i = 0; i < expectedFrames; i += 1) {
    const target = path.join(dir, formatFrameFilename(i));
    if (!existsSync(target)) {
      missing.push(i);
    }
  }
  return missing;
}

/**
 * Streams raw RGBA frames directly into FFmpeg to encode H.264 MP4 with backpressure safety.
 */
export class FfmpegPipeFrameSink implements FrameSink {
  private readonly outputMp4Path: string;
  private readonly crf: number;
  private readonly preset: string;
  private proc?: ChildProcessWithoutNullStreams;
  private meta?: FrameSinkInitMeta;
  private framesWritten = 0;
  private stderrRing = "";
  private spawnError?: Error;
  private closed = false;
  private exitPromise?: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;

  constructor(options: { outputMp4Path: string; crf?: number; preset?: string }) {
    this.outputMp4Path = path.resolve(options.outputMp4Path);
    this.crf = options.crf ?? 18;
    this.preset = options.preset ?? "medium";
  }

  public init(meta: FrameSinkInitMeta): void {
    this.meta = meta;
    this.framesWritten = 0;
    this.stderrRing = "";
    this.spawnError = undefined;
    this.closed = false;

    mkdirSync(path.dirname(this.outputMp4Path), { recursive: true });

    const args = [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${meta.width}x${meta.height}`,
      "-r",
      String(meta.fps),
      "-i",
      "pipe:0",
      ...(meta.flipY ? ["-vf", "vflip"] : []),
      "-c:v",
      "libx264",
      "-preset",
      this.preset,
      "-crf",
      String(this.crf),
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      this.outputMp4Path,
    ];

    const proc = spawn("ffmpeg", args, { stdio: ["pipe", "pipe", "pipe"] });
    this.proc = proc;

    proc.stderr.on("data", (chunk: Buffer) => {
      this.stderrRing += chunk.toString("utf8");
      if (this.stderrRing.length > 16384) {
        this.stderrRing = this.stderrRing.slice(-16384);
      }
    });

    proc.on("error", (err) => {
      this.spawnError = err;
    });

    proc.stdin.on("error", (err) => {
      if (!this.closed) {
        this.spawnError = err;
      }
    });

    this.exitPromise = new Promise((resolve) => {
      proc.once("close", (code, signal) => resolve({ code, signal }));
    });
  }

  public async writeFrame(_frameIndex: number, rgbaPixels: Uint8Array): Promise<void> {
    if (!this.proc || !this.meta) {
      throw new EngineError("IO_ERROR", "FfmpegPipeFrameSink.init() must be called before writeFrame().");
    }
    if (this.spawnError) {
      throw new EngineError("IO_ERROR", `FFmpeg pipe error: ${this.spawnError.message}`, {
        cause: this.spawnError,
      });
    }

    const expectedBytes = this.meta.width * this.meta.height * 4;
    if (rgbaPixels.byteLength !== expectedBytes) {
      throw new EngineError(
        "IO_ERROR",
        `Expected ${expectedBytes} RGBA bytes, got ${rgbaPixels.byteLength}.`,
      );
    }

    const canContinue = this.proc.stdin.write(rgbaPixels);
    this.framesWritten += 1;

    if (!canContinue) {
      await new Promise<void>((resolve, reject) => {
        const stdin = this.proc!.stdin;
        const onDrain = () => {
          cleanup();
          resolve();
        };
        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };
        const onClose = () => {
          cleanup();
          reject(new Error(`FFmpeg stdin closed unexpectedly. stderr: ${this.stderrRing}`));
        };
        const cleanup = () => {
          stdin.off("drain", onDrain);
          stdin.off("error", onError);
          this.proc?.off("close", onClose);
        };
        stdin.once("drain", onDrain);
        stdin.once("error", onError);
        this.proc!.once("close", onClose);
      });
    }
  }

  public async close(): Promise<FrameSinkResult> {
    if (!this.proc || !this.exitPromise) {
      throw new EngineError("IO_ERROR", "FfmpegPipeFrameSink closed before init().");
    }
    this.closed = true;
    this.proc.stdin.end();

    const { code, signal } = await this.exitPromise;
    if (this.spawnError) {
      throw new EngineError("IO_ERROR", `FFmpeg failed: ${this.spawnError.message}`, {
        cause: this.spawnError,
      });
    }
    if (code !== 0) {
      throw new EngineError(
        "IO_ERROR",
        `FFmpeg exited with code ${String(code)} signal ${String(signal)}. stderr:\n${this.stderrRing}`,
      );
    }

    return {
      kind: "ffmpeg_pipe",
      framesWritten: this.framesWritten,
      outputPath: this.outputMp4Path,
    };
  }

  public abort(): void {
    this.closed = true;
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.destroy();
      } catch {
        // ignore
      }
      this.proc.kill("SIGKILL");
    }
  }
}

/**
 * Fans out rendered frames to multiple sinks simultaneously (e.g., FFmpeg MP4 + sampled QA PNGs).
 */
export class CompositeFrameSink implements FrameSink {
  private readonly primary: FrameSink;
  private readonly secondarySinks: Array<{
    sink: FrameSink;
    shouldWrite?: (frameIndex: number, expectedFrames: number) => boolean;
  }>;
  private expectedFrames = 0;

  constructor(
    primary: FrameSink,
    secondarySinks: Array<{
      sink: FrameSink;
      shouldWrite?: (frameIndex: number, expectedFrames: number) => boolean;
    }>,
  ) {
    this.primary = primary;
    this.secondarySinks = secondarySinks;
  }

  public async init(meta: FrameSinkInitMeta): Promise<void> {
    this.expectedFrames = meta.expectedFrames;
    await this.primary.init(meta);
    for (const entry of this.secondarySinks) {
      await entry.sink.init(meta);
    }
  }

  public async writeFrame(frameIndex: number, rgbaPixels: Uint8Array): Promise<void> {
    await this.primary.writeFrame(frameIndex, rgbaPixels);
    for (const entry of this.secondarySinks) {
      if (!entry.shouldWrite || entry.shouldWrite(frameIndex, this.expectedFrames)) {
        await entry.sink.writeFrame(frameIndex, rgbaPixels);
      }
    }
  }

  public async close(): Promise<FrameSinkResult> {
    const primaryRes = await this.primary.close();
    const extraOutputs: string[] = [];
    for (const entry of this.secondarySinks) {
      const res = await entry.sink.close();
      extraOutputs.push(res.outputPath);
    }
    return {
      kind: "composite",
      framesWritten: primaryRes.framesWritten,
      outputPath: primaryRes.outputPath,
      extraOutputs,
    };
  }

  public async abort(reason?: string): Promise<void> {
    await this.primary.abort(reason);
    for (const entry of this.secondarySinks) {
      await entry.sink.abort(reason);
    }
  }
}

/**
 * Saves only selected frame indices (e.g., start/mid/end QA keyframes) as PNGs without failing missing-frame checks.
 */
export class SampledPngFrameSink implements FrameSink {
  private readonly outputDir: string;
  private readonly prefix: string;
  private meta?: FrameSinkInitMeta;
  private framesWritten = 0;
  public readonly savedFiles: string[] = [];

  constructor(outputDir: string, prefix: string = "qa") {
    this.outputDir = path.resolve(outputDir);
    this.prefix = prefix;
  }

  public init(meta: FrameSinkInitMeta): void {
    this.meta = meta;
    this.framesWritten = 0;
    this.savedFiles.length = 0;
    mkdirSync(this.outputDir, { recursive: true });
  }

  public writeFrame(frameIndex: number, rgbaPixels: Uint8Array): void {
    if (!this.meta) return;
    const png = encodeRgbaToPng(rgbaPixels, this.meta.width, this.meta.height, this.meta.flipY);
    const outPath = path.join(this.outputDir, `${this.prefix}_frame_${String(frameIndex).padStart(6, "0")}.png`);
    writeFileSync(outPath, png);
    this.savedFiles.push(outPath);
    this.framesWritten += 1;
  }

  public async close(): Promise<FrameSinkResult> {
    return {
      kind: "png_sequence",
      framesWritten: this.framesWritten,
      outputPath: this.outputDir,
      extraOutputs: [...this.savedFiles],
    };
  }

  public abort(): void {
    // no-op
  }
}

/**
 * Encodes a validated PNG sequence directory into an H.264 MP4 via FFmpeg.
 */
export async function encodePngSequenceToMp4(options: {
  framesDir: string;
  outputMp4Path: string;
  fps: number;
  expectedFrames: number;
  crf?: number;
}): Promise<void> {
  const missing = findMissingFramesInDirectory(options.framesDir, options.expectedFrames);
  if (missing.length > 0) {
    throw new EngineError(
      "IO_ERROR",
      `Cannot encode PNG sequence: missing ${missing.length} frame(s) in ${options.framesDir}.`,
    );
  }

  const outMp4 = path.resolve(options.outputMp4Path);
  mkdirSync(path.dirname(outMp4), { recursive: true });

  const inputPattern = path.join(path.resolve(options.framesDir), "frame_%06d.png");
  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-framerate",
    String(options.fps),
    "-start_number",
    "0",
    "-i",
    inputPattern,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    String(options.crf ?? 18),
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    outMp4,
  ];

  await new Promise<void>((resolve, reject) => {
    let stderr = "";
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    proc.on("error", reject);
    proc.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new EngineError("IO_ERROR", `FFmpeg PNG encode failed (code ${code}): ${stderr}`));
    });
  });
}

export interface VideoProbeInfo {
  codecName: string;
  width: number;
  height: number;
  pixFmt: string;
  rFrameRate: string;
  durationSec: number;
  nbFrames: number;
}

export async function probeVideoFile(videoPath: string): Promise<VideoProbeInfo> {
  const absPath = path.resolve(videoPath);
  const args = [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=codec_name,width,height,pix_fmt,r_frame_rate,duration,nb_frames",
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
      else reject(new EngineError("IO_ERROR", `ffprobe failed (code ${code}): ${err}`));
    });
  });

  const parsed = JSON.parse(stdout) as { streams?: Array<Record<string, unknown>> };
  const stream = parsed.streams?.[0];
  if (!stream) {
    throw new EngineError("IO_ERROR", `ffprobe found no video stream in ${absPath}`);
  }

  return {
    codecName: String(stream.codec_name ?? ""),
    width: Number(stream.width ?? 0),
    height: Number(stream.height ?? 0),
    pixFmt: String(stream.pix_fmt ?? ""),
    rFrameRate: String(stream.r_frame_rate ?? ""),
    durationSec: Number(stream.duration ?? 0),
    nbFrames: Number(stream.nb_frames ?? 0),
  };
}
