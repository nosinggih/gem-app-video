import { GoogleGenAI } from "@google/genai";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { EngineError } from "../core/errors.js";
import type {
  NormalizedTranscript,
  TimestampAligner,
  TimestampAlignRequest,
  TimestampSource,
  TranscriptSegment,
  TtsGenerateResult,
  WordTimestamp,
} from "./types.js";

export const DEFAULT_GEMINI_TRANSCRIBE_MODEL = "gemini-transcribe-1" as const;

export interface RawWordTiming {
  word: string;
  startSec: number;
  endSec: number;
  confidence?: number;
}

export interface GeminiWordInfoRaw {
  word?: string;
  start_time?: number | string;
  end_time?: number | string;
  start_sec?: number;
  end_sec?: number;
  start_offset_ms?: number;
  end_offset_ms?: number;
  start_index?: number;
  end_index?: number;
  confidence?: number;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function parseSecondsField(value: number | string | undefined): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.endsWith("s")) {
      const parsed = Number(trimmed.slice(0, -1));
      if (Number.isFinite(parsed)) return parsed;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Normalizes raw word timings into the canonical schema with sentenceId and segmentId,
 * grouping words into sentences by terminal punctuation or pause gaps (>= 0.65s).
 */
export function normalizeWordTimestamps(options: {
  rawWords: readonly RawWordTiming[];
  language: string;
  durationSec: number;
  source: TimestampSource;
  pauseSplitThresholdSec?: number;
}): NormalizedTranscript {
  const pauseThreshold = options.pauseSplitThresholdSec ?? 0.65;
  const words: WordTimestamp[] = [];
  const segments: TranscriptSegment[] = [];

  let sentenceNum = 1;
  let segmentNum = 1;
  let currentSegWords: WordTimestamp[] = [];

  const flushSegment = () => {
    if (currentSegWords.length === 0) return;
    const first = currentSegWords[0]!;
    const last = currentSegWords[currentSegWords.length - 1]!;
    segments.push({
      segmentId: first.segmentId,
      sentenceId: first.sentenceId,
      text: currentSegWords.map((w) => w.word).join(" "),
      startSec: first.startSec,
      endSec: last.endSec,
      wordCount: currentSegWords.length,
    });
    currentSegWords = [];
  };

  let prevEnd = 0;
  for (let i = 0; i < options.rawWords.length; i += 1) {
    const raw = options.rawWords[i]!;
    const wordText = raw.word.trim();
    if (!wordText) continue;

    if (
      currentSegWords.length > 0 &&
      raw.startSec - prevEnd >= pauseThreshold
    ) {
      flushSegment();
      segmentNum += 1;
    }

    const sentenceId = `sent_${String(sentenceNum).padStart(2, "0")}`;
    const segmentId = `seg_${String(segmentNum).padStart(2, "0")}`;

    const entry: WordTimestamp = {
      word: wordText,
      startSec: round4(raw.startSec),
      endSec: round4(raw.endSec),
      sentenceId,
      segmentId,
      ...(raw.confidence !== undefined ? { confidence: round4(raw.confidence) } : {}),
    };
    words.push(entry);
    currentSegWords.push(entry);
    prevEnd = raw.endSec;

    if (/[.!?]$/.test(wordText)) {
      flushSegment();
      sentenceNum += 1;
      segmentNum += 1;
    }
  }
  flushSegment();

  const transcript: NormalizedTranscript = {
    text: words.map((w) => w.word).join(" "),
    language: options.language,
    durationSec: round4(options.durationSec),
    source: options.source,
    granularity: "word",
    words,
    segments,
  };

  validateNormalizedTranscript(transcript);
  return transcript;
}

/**
 * Validates that a NormalizedTranscript is internally consistent, monotonic,
 * and bounded by the actual audio duration.
 */
export function validateNormalizedTranscript(
  transcript: NormalizedTranscript,
  durationToleranceSec: number = 0.25,
): void {
  if (!Number.isFinite(transcript.durationSec) || transcript.durationSec <= 0) {
    throw new EngineError("SPEC_VALIDATION_FAILED", "Transcript durationSec must be positive.");
  }

  let prevStart = -1;
  for (let i = 0; i < transcript.words.length; i += 1) {
    const w = transcript.words[i]!;
    if (!w.word.trim()) {
      throw new EngineError("SPEC_VALIDATION_FAILED", `Empty word entry at index ${i}.`);
    }
    if (!Number.isFinite(w.startSec) || !Number.isFinite(w.endSec)) {
      throw new EngineError("SPEC_VALIDATION_FAILED", `Non-finite timestamp for word "${w.word}".`);
    }
    if (w.startSec < 0 || w.endSec < w.startSec) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `Invalid timestamp range [${w.startSec}, ${w.endSec}] for word "${w.word}".`,
      );
    }
    if (w.startSec < prevStart - 0.001) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `Word timestamps are not monotonic at "${w.word}" (${w.startSec} < ${prevStart}).`,
      );
    }
    if (w.endSec > transcript.durationSec + durationToleranceSec) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `Word "${w.word}" endSec (${w.endSec}) exceeds audio duration (${transcript.durationSec}).`,
      );
    }
    prevStart = w.startSec;
  }

  for (let i = 0; i < transcript.segments.length; i += 1) {
    const seg = transcript.segments[i]!;
    if (seg.startSec < 0 || seg.endSec < seg.startSec) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `Invalid segment range [${seg.startSec}, ${seg.endSec}] for ${seg.segmentId}.`,
      );
    }
    if (seg.endSec > transcript.durationSec + durationToleranceSec) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `Segment ${seg.segmentId} endSec (${seg.endSec}) exceeds audio duration (${transcript.durationSec}).`,
      );
    }
  }
}

/**
 * Extracts RawWordTiming[] from Gemini Transcribe 1 word_info annotations.
 * Properly decodes UTF-8 byte offsets (start_index / end_index) into contentText.
 */
export function parseGeminiTranscribeWordInfo(
  contentText: string,
  wordInfos: readonly GeminiWordInfoRaw[],
): RawWordTiming[] {
  const utf8Bytes = Buffer.from(contentText, "utf8");
  const result: RawWordTiming[] = [];

  for (const info of wordInfos) {
    let word = info.word?.trim() ?? "";
    if (
      !word &&
      typeof info.start_index === "number" &&
      typeof info.end_index === "number" &&
      info.end_index > info.start_index
    ) {
      word = utf8Bytes.subarray(info.start_index, info.end_index).toString("utf8").trim();
    }
    if (!word) continue;

    const startSec =
      info.start_sec ??
      (info.start_offset_ms !== undefined ? info.start_offset_ms / 1000 : undefined) ??
      parseSecondsField(info.start_time);
    const endSec =
      info.end_sec ??
      (info.end_offset_ms !== undefined ? info.end_offset_ms / 1000 : undefined) ??
      parseSecondsField(info.end_time);

    if (startSec === undefined || endSec === undefined) continue;
    result.push({
      word,
      startSec,
      endSec,
      ...(info.confidence !== undefined ? { confidence: info.confidence } : {}),
    });
  }

  return result;
}

export interface GeminiTranscribeClientLike {
  files: {
    upload(params: { file: string; config?: { mimeType?: string } }): Promise<{
      uri?: string;
      mimeType?: string;
    }>;
  };
  interactions: {
    create(params: Record<string, unknown>): Promise<{
      output_text?: string | null;
      steps?: Array<{
        type?: string;
        content?: Array<{
          type?: string;
          text?: string;
          annotations?: Array<{
            type?: string;
            word_info?: GeminiWordInfoRaw[];
            words?: GeminiWordInfoRaw[];
          }>;
        }>;
      }>;
    }>;
  };
}

function guessAudioMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".wav":
      return "audio/wav";
    case ".mp3":
      return "audio/mp3";
    case ".ogg":
      return "audio/ogg";
    case ".flac":
      return "audio/flac";
    case ".m4a":
    case ".aac":
      return "audio/aac";
    default:
      return "audio/wav";
  }
}

/**
 * Aligns actual generated audio to word-level timestamps using Gemini Transcribe 1
 * (gemini-transcribe-1 on v1beta with verbatim word timestamp_granularities).
 */
export class GeminiTranscribeAligner implements TimestampAligner {
  public readonly name = "gemini-transcribe-1";
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly clientFactory?: () => GeminiTranscribeClientLike;

  constructor(options?: {
    apiKey?: string;
    model?: string;
    clientFactory?: () => GeminiTranscribeClientLike;
  }) {
    this.apiKey = options?.apiKey;
    this.model = options?.model ?? DEFAULT_GEMINI_TRANSCRIBE_MODEL;
    this.clientFactory = options?.clientFactory;
  }

  private createClient(): GeminiTranscribeClientLike {
    if (this.clientFactory) return this.clientFactory();
    const apiKey = this.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new EngineError(
        "CONFIG_ERROR",
        "GEMINI_API_KEY is required to run GeminiTranscribeAligner.",
      );
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta" },
    }) as unknown as GeminiTranscribeClientLike;
  }

  public async align(request: TimestampAlignRequest): Promise<NormalizedTranscript> {
    const client = this.createClient();
    const mimeType = guessAudioMimeType(request.audioPath);
    const uploaded = await client.files.upload({
      file: request.audioPath,
      config: { mimeType },
    });

    if (!uploaded.uri) {
      throw new EngineError("IO_ERROR", "Gemini files.upload did not return a file URI.");
    }

    const interaction = await client.interactions.create({
      model: this.model,
      input: [{ type: "audio", uri: uploaded.uri, mime_type: uploaded.mimeType ?? mimeType }],
      generation_config: {
        transcription_config: {
          mode: {
            type: "verbatim",
            timestamp_granularities: ["word"],
          },
          language_codes: [request.language],
          ...(request.customVocabulary && request.customVocabulary.length > 0
            ? { custom_vocabulary: request.customVocabulary }
            : {}),
        },
      },
    });

    const rawWords: RawWordTiming[] = [];
    for (const step of interaction.steps ?? []) {
      if (step.type !== "model_output") continue;
      for (const content of step.content ?? []) {
        if (content.type !== "text" || typeof content.text !== "string") continue;
        for (const ann of content.annotations ?? []) {
          const infos = ann.word_info ?? ann.words;
          if (Array.isArray(infos) && infos.length > 0) {
            rawWords.push(...parseGeminiTranscribeWordInfo(content.text, infos));
          }
        }
      }
    }

    if (rawWords.length === 0) {
      throw new EngineError(
        "IO_ERROR",
        `Gemini Transcribe (${this.model}) returned no word-level timestamps.`,
      );
    }

    return normalizeWordTimestamps({
      rawWords,
      language: request.language,
      durationSec: request.audioDurationSec,
      source: "gemini_transcribe",
    });
  }
}

/**
 * Loads validated word timestamps from an external forced aligner JSON file
 * (e.g., WhisperX, Montreal Forced Aligner, or Aeneas output normalized to RawWordTiming[]).
 */
export class ExternalJsonForcedAligner implements TimestampAligner {
  public readonly name = "external-json-forced-aligner";
  private readonly alignmentJsonPath: string;

  constructor(alignmentJsonPath: string) {
    this.alignmentJsonPath = path.resolve(alignmentJsonPath);
  }

  public async align(request: TimestampAlignRequest): Promise<NormalizedTranscript> {
    if (!existsSync(this.alignmentJsonPath)) {
      throw new EngineError("IO_ERROR", `Alignment JSON not found: ${this.alignmentJsonPath}`);
    }
    const parsed = JSON.parse(readFileSync(this.alignmentJsonPath, "utf8")) as {
      words?: RawWordTiming[];
    };
    if (!Array.isArray(parsed.words) || parsed.words.length === 0) {
      throw new EngineError(
        "SPEC_VALIDATION_FAILED",
        `External alignment JSON at ${this.alignmentJsonPath} must contain a non-empty "words" array.`,
      );
    }
    return normalizeWordTimestamps({
      rawWords: parsed.words,
      language: request.language,
      durationSec: request.audioDurationSec,
      source: "external_forced_aligner",
    });
  }
}

/**
 * Honest waveform-based speech interval segmenter using FFmpeg silencedetect.
 * Detects real non-silent speech intervals from the actual audio file WITHOUT
 * fabricating fake per-word timestamps (words array stays empty, granularity = "segment").
 */
export class FfmpegSilenceSegmentAligner implements TimestampAligner {
  public readonly name = "ffmpeg-silencedetect";
  private readonly noiseDb: number;
  private readonly minSilenceSec: number;

  constructor(options?: { noiseDb?: number; minSilenceSec?: number }) {
    this.noiseDb = options?.noiseDb ?? -38;
    this.minSilenceSec = options?.minSilenceSec ?? 0.25;
  }

  public async align(request: TimestampAlignRequest): Promise<NormalizedTranscript> {
    const absPath = path.resolve(request.audioPath);
    const args = [
      "-hide_banner",
      "-i",
      absPath,
      "-af",
      `silencedetect=noise=${this.noiseDb}dB:d=${this.minSilenceSec}`,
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
        else reject(new EngineError("IO_ERROR", `ffmpeg silencedetect failed (code ${code}): ${err}`));
      });
    });

    const silences: Array<{ start: number; end: number }> = [];
    let openStart: number | undefined;

    for (const line of stderr.split(/\r?\n/)) {
      const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
      if (startMatch) {
        openStart = Math.max(0, Number(startMatch[1]));
      }
      const endMatch = line.match(/silence_end:\s*(-?\d+(?:\.\d+)?)/);
      if (endMatch) {
        const endVal = Math.min(request.audioDurationSec, Number(endMatch[1]));
        silences.push({ start: openStart ?? 0, end: endVal });
        openStart = undefined;
      }
    }
    if (openStart !== undefined) {
      silences.push({ start: openStart, end: request.audioDurationSec });
    }

    // Invert silence intervals to get actual spoken intervals
    const speechSpans: Array<{ startSec: number; endSec: number }> = [];
    let cursor = 0;
    for (const s of silences) {
      if (s.start > cursor + 0.05) {
        speechSpans.push({ startSec: round4(cursor), endSec: round4(s.start) });
      }
      cursor = Math.max(cursor, s.end);
    }
    if (request.audioDurationSec > cursor + 0.05) {
      speechSpans.push({ startSec: round4(cursor), endSec: round4(request.audioDurationSec) });
    }
    if (speechSpans.length === 0) {
      speechSpans.push({ startSec: 0, endSec: round4(request.audioDurationSec) });
    }

    const sentences = request.scriptText
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const segments: TranscriptSegment[] = speechSpans.map((span, idx) => {
      const text = sentences[idx] ?? (idx === 0 ? request.scriptText.trim() : "");
      return {
        segmentId: `seg_${String(idx + 1).padStart(2, "0")}`,
        sentenceId: `sent_${String(idx + 1).padStart(2, "0")}`,
        text,
        startSec: span.startSec,
        endSec: span.endSec,
        wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0,
      };
    });

    const transcript: NormalizedTranscript = {
      text: request.scriptText.trim(),
      language: request.language,
      durationSec: round4(request.audioDurationSec),
      source: "audio_silence_segments",
      granularity: "segment",
      words: [], // Intentionally empty — never fabricate word-level timestamps!
      segments,
    };

    validateNormalizedTranscript(transcript);
    return transcript;
  }
}

/**
 * Obtains validated timestamps: prefers native TTS timestamps if provided,
 * otherwise delegates to the configured fallback TimestampAligner.
 */
export async function resolveAudioTimestamps(options: {
  ttsResult: TtsGenerateResult;
  language: string;
  aligner: TimestampAligner;
  customVocabulary?: string[];
}): Promise<NormalizedTranscript> {
  if (options.ttsResult.nativeTimestamps) {
    validateNormalizedTranscript(options.ttsResult.nativeTimestamps);
    return options.ttsResult.nativeTimestamps;
  }

  return options.aligner.align({
    audioPath: options.ttsResult.audioPath,
    scriptText: options.ttsResult.transcriptText,
    language: options.language,
    audioDurationSec: options.ttsResult.metadata.durationSec,
    customVocabulary: options.customVocabulary,
  });
}
