import { GoogleGenAI } from "@google/genai";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EngineError } from "../core/errors.js";
import { probeAudioFile, writeWavPcm16 } from "./metadata.js";
import type { TtsGenerateRequest, TtsGenerateResult, TtsProvider } from "./types.js";

export const DEFAULT_GEMINI_TTS_MODEL = "gemini-3.8-flash-tts" as const;
export const DEFAULT_GEMINI_TTS_VOICE = "Kore" as const;

export interface GeminiInteractionsClientLike {
  interactions: {
    create(params: Record<string, unknown>): Promise<{
      output_audio?: { data?: string; mime_type?: string } | null;
      steps?: Array<{
        type?: string;
        content?: Array<{ type?: string; data?: string; mime_type?: string }>;
      }>;
    }>;
  };
}

export interface GeminiTtsProviderOptions {
  apiKey?: string;
  defaultModel?: string;
  defaultVoice?: string;
  /** Optional injected SDK client for deterministic offline testing. */
  clientFactory?: () => GeminiInteractionsClientLike;
}

/**
 * Modular Gemini Text-to-Speech adapter using the current @google/genai Interactions API
 * (gemini-3.8-flash-tts / gemini-3.8-flash-lite-tts on v1beta).
 * Preserves the original audio WAV verbatim without re-encoding.
 */
export class GeminiTtsProvider implements TtsProvider {
  public readonly name = "gemini-tts";
  private readonly apiKey?: string;
  private readonly defaultModel: string;
  private readonly defaultVoice: string;
  private readonly clientFactory?: () => GeminiInteractionsClientLike;

  constructor(options: GeminiTtsProviderOptions = {}) {
    this.apiKey = options.apiKey;
    this.defaultModel = options.defaultModel ?? DEFAULT_GEMINI_TTS_MODEL;
    this.defaultVoice = options.defaultVoice ?? DEFAULT_GEMINI_TTS_VOICE;
    this.clientFactory = options.clientFactory;
  }

  private createClient(): GeminiInteractionsClientLike {
    if (this.clientFactory) {
      return this.clientFactory();
    }
    const apiKey = this.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new EngineError(
        "CONFIG_ERROR",
        "GEMINI_API_KEY environment variable is required to invoke GeminiTtsProvider.",
      );
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta" },
    }) as unknown as GeminiInteractionsClientLike;
  }

  public async generateSpeech(request: TtsGenerateRequest): Promise<TtsGenerateResult> {
    if (!request.scriptText.trim()) {
      throw new EngineError("SPEC_VALIDATION_FAILED", "TTS scriptText must not be empty.");
    }

    const model = request.model ?? this.defaultModel;
    const voice = request.voice || this.defaultVoice;
    const client = this.createClient();

    const textPart: Record<string, unknown> = {
      type: "text",
      text: request.scriptText,
    };
    if (request.style) {
      textPart.annotations = [
        {
          type: "speech_metadata",
          style: request.style,
        },
      ];
    }

    const interaction = await client.interactions.create({
      model,
      input: [
        {
          type: "user_input",
          content: [textPart],
        },
      ],
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [{ voice }],
      },
    });

    // Extract base64 audio from convenience property or trailing model_output step
    let audioBase64 = interaction.output_audio?.data;
    if (!audioBase64 && Array.isArray(interaction.steps)) {
      for (let i = interaction.steps.length - 1; i >= 0; i -= 1) {
        const step = interaction.steps[i];
        if (step?.type !== "model_output" || !Array.isArray(step.content)) continue;
        const audioBlock = step.content.find((c) => c.type === "audio" && typeof c.data === "string");
        if (audioBlock?.data) {
          audioBase64 = audioBlock.data;
          break;
        }
      }
    }

    if (!audioBase64) {
      throw new EngineError(
        "IO_ERROR",
        `Gemini TTS model "${model}" returned no audio payload.`,
      );
    }

    const absOut = path.resolve(request.outputAudioPath);
    mkdirSync(path.dirname(absOut), { recursive: true });
    writeFileSync(absOut, Buffer.from(audioBase64, "base64"));

    const metadata = await probeAudioFile(absOut);

    if (request.outputMetadataPath) {
      const metaPath = path.resolve(request.outputMetadataPath);
      mkdirSync(path.dirname(metaPath), { recursive: true });
      writeFileSync(metaPath, JSON.stringify(metadata, null, 2), "utf8");
    }

    if (request.outputTranscriptPath) {
      const txPath = path.resolve(request.outputTranscriptPath);
      mkdirSync(path.dirname(txPath), { recursive: true });
      writeFileSync(txPath, request.scriptText, "utf8");
    }

    // Gemini 3.8 TTS unary output returns audio without native word timestamps;
    // downstream alignment (GeminiTranscribeAligner or forced aligner) handles timestamps.
    return {
      provider: this.name,
      model,
      voice,
      audioPath: absOut,
      metadata,
      transcriptText: request.scriptText,
      nativeTimestamps: undefined,
    };
  }
}

/**
 * Deterministic offline WAV generator strictly for local tests and dry-run demos.
 * Produces a valid multi-segment speech-cadence WAV without calling any external API.
 */
export class SyntheticTestTtsProvider implements TtsProvider {
  public readonly name = "synthetic-test";
  private readonly sampleRate: number;
  private readonly durationSecOverride?: number;

  constructor(options?: { sampleRate?: number; durationSec?: number }) {
    this.sampleRate = options?.sampleRate ?? 24000;
    this.durationSecOverride = options?.durationSec;
  }

  public async generateSpeech(request: TtsGenerateRequest): Promise<TtsGenerateResult> {
    const sentences = request.scriptText
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const wordCount = request.scriptText.trim().split(/\s+/).filter(Boolean).length;
    const durationSec = this.durationSecOverride ?? Math.max(1.5, Math.round((wordCount / 2.6) * 10) / 10);

    const totalSamples = Math.round(durationSec * this.sampleRate);
    const samples = new Int16Array(totalSamples);
    const segmentCount = Math.max(1, sentences.length);
    const pauseSamples = Math.floor(this.sampleRate * 0.35);
    const activeTotal = Math.max(1, totalSamples - pauseSamples * (segmentCount - 1));
    const segSamples = Math.floor(activeTotal / segmentCount);

    for (let s = 0; s < segmentCount; s += 1) {
      const start = s * (segSamples + pauseSamples);
      const end = Math.min(totalSamples, start + segSamples);
      const freq = 185 + (s % 3) * 28;
      for (let i = start; i < end; i += 1) {
        const localT = (i - start) / this.sampleRate;
        const fade = Math.min(1, (i - start) / 400, (end - i) / 400);
        const mod = 0.65 + 0.35 * Math.sin(localT * 12);
        const val = Math.sin(2 * Math.PI * freq * localT) * 0.25 * fade * mod;
        samples[i] = Math.round(val * 32767);
      }
    }

    const audioPath = writeWavPcm16({
      outputPath: request.outputAudioPath,
      samples,
      sampleRate: this.sampleRate,
      channels: 1,
    });
    const metadata = await probeAudioFile(audioPath);

    if (request.outputMetadataPath) {
      const metaPath = path.resolve(request.outputMetadataPath);
      mkdirSync(path.dirname(metaPath), { recursive: true });
      writeFileSync(metaPath, JSON.stringify(metadata, null, 2), "utf8");
    }

    if (request.outputTranscriptPath) {
      const txPath = path.resolve(request.outputTranscriptPath);
      mkdirSync(path.dirname(txPath), { recursive: true });
      writeFileSync(txPath, request.scriptText, "utf8");
    }

    return {
      provider: this.name,
      model: "synthetic-pcm16-v1",
      voice: request.voice || "test-tone",
      audioPath,
      metadata,
      transcriptText: request.scriptText,
      nativeTimestamps: undefined,
    };
  }
}
