import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  ExternalJsonForcedAligner,
  FfmpegSilenceSegmentAligner,
  GeminiTranscribeAligner,
  normalizeWordTimestamps,
  parseGeminiTranscribeWordInfo,
  resolveAudioTimestamps,
  validateNormalizedTranscript,
} from "../src/audio/alignment.js";
import { detectAudioClipping, probeAudioFile, writeWavPcm16 } from "../src/audio/metadata.js";
import {
  DEFAULT_GEMINI_TTS_MODEL,
  GeminiTtsProvider,
  SyntheticTestTtsProvider,
} from "../src/audio/ttsProvider.js";

function makeTinyWavBase64(durationSec: number = 1.2, sampleRate: number = 24000): string {
  const workDir = mkdtempSync(path.join(tmpdir(), "engine-wav-b64-"));
  try {
    const count = Math.round(durationSec * sampleRate);
    const samples = new Int16Array(count);
    for (let i = 0; i < count; i += 1) {
      samples[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 0.2 * 32767);
    }
    const wavPath = writeWavPcm16({
      outputPath: path.join(workDir, "sample.wav"),
      samples,
      sampleRate,
    });
    return readFileSync(wavPath).toString("base64");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

describe("Phase 4 Audio Engine (TTS Adapter, Metadata, Alignment)", () => {
  it("invokes Gemini 3.8 TTS Interactions schema cleanly and writes untouched WAV + metadata", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-gemini-tts-"));
    try {
      const capturedCalls: Array<Record<string, unknown>> = [];
      const mockWavB64 = makeTinyWavBase64(1.5, 24000);

      const provider = new GeminiTtsProvider({
        clientFactory: () => ({
          interactions: {
            async create(params) {
              capturedCalls.push(params);
              return {
                output_audio: { data: mockWavB64, mime_type: "audio/wav" },
              };
            },
          },
        }),
      });

      const result = await provider.generateSpeech({
        scriptText: "Halo Jakarta! Kenapa malam tetap panas?",
        language: "id-ID",
        voice: "Kore",
        style: "energetic documentary narrator",
        outputAudioPath: path.join(workDir, "vo.wav"),
        outputMetadataPath: path.join(workDir, "vo.meta.json"),
        outputTranscriptPath: path.join(workDir, "vo.txt"),
      });

      assert.equal(capturedCalls.length, 1);
      assert.equal(capturedCalls[0]!.model, DEFAULT_GEMINI_TTS_MODEL);
      assert.deepEqual(capturedCalls[0]!.response_format, { type: "audio" });

      assert.equal(result.provider, "gemini-tts");
      assert.equal(existsSync(result.audioPath), true);
      assert.equal(result.metadata.codecName, "pcm_s16le");
      assert.equal(result.metadata.sampleRate, 24000);
      assert.ok(Math.abs(result.metadata.durationSec - 1.5) < 0.05);

      const clip = await detectAudioClipping(result.audioPath);
      assert.equal(clip.hasClipping, false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("parses Gemini Transcribe 1 UTF-8 byte offsets accurately and normalizes segments", async () => {
    const contentText = "Kota besar terasa panas! Mengapa begitu?";
    // Verify multi-byte UTF-8 safety too
    const multiByteText = "Café panas — malam ini.";
    const utf8 = Buffer.from(multiByteText, "utf8");
    const cafeBytes = Buffer.byteLength("Café", "utf8");
    const panasStart = Buffer.byteLength("Café ", "utf8");
    const panasEnd = panasStart + Buffer.byteLength("panas", "utf8");

    const parsedUtf8 = parseGeminiTranscribeWordInfo(multiByteText, [
      { start_index: 0, end_index: cafeBytes, start_time: "0.0s", end_time: "0.45s" },
      { start_index: panasStart, end_index: panasEnd, start_time: "0.5s", end_time: "0.95s" },
    ]);
    assert.equal(utf8.length > multiByteText.length, true);
    assert.equal(parsedUtf8[0]?.word, "Café");
    assert.equal(parsedUtf8[1]?.word, "panas");

    const aligner = new GeminiTranscribeAligner({
      clientFactory: () => ({
        files: {
          async upload() {
            return { uri: "files/mock-audio-123", mimeType: "audio/wav" };
          },
        },
        interactions: {
          async create() {
            return {
              output_text: contentText,
              steps: [
                {
                  type: "model_output",
                  content: [
                    {
                      type: "text",
                      text: contentText,
                      annotations: [
                        {
                          type: "transcription",
                          word_info: [
                            { word: "Kota", start_sec: 0.0, end_sec: 0.4 },
                            { word: "besar", start_sec: 0.42, end_sec: 0.85 },
                            { word: "terasa", start_sec: 0.88, end_sec: 1.3 },
                            { word: "panas!", start_sec: 1.32, end_sec: 1.9 },
                            { word: "Mengapa", start_sec: 2.3, end_sec: 2.8 },
                            { word: "begitu?", start_sec: 2.85, end_sec: 3.4 },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            };
          },
        },
      }),
    });

    const transcript = await aligner.align({
      audioPath: "fake.wav",
      scriptText: contentText,
      language: "id-ID",
      audioDurationSec: 3.6,
    });

    assert.equal(transcript.source, "gemini_transcribe");
    assert.equal(transcript.granularity, "word");
    assert.equal(transcript.words.length, 6);
    assert.equal(transcript.segments.length, 2);
    assert.equal(transcript.segments[0]?.sentenceId, "sent_01");
    assert.equal(transcript.segments[1]?.sentenceId, "sent_02");
  });

  it("detects real speech intervals via FFmpeg silencedetect without fabricating word timestamps", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-silence-align-"));
    try {
      const tts = new SyntheticTestTtsProvider({ durationSec: 4.5 });
      const vo = await tts.generateSpeech({
        scriptText: "Kalimat pertama tentang panas kota. Kalimat kedua tentang beton gedung.",
        language: "id-ID",
        voice: "test-tone",
        outputAudioPath: path.join(workDir, "vo.wav"),
      });

      const probed = await probeAudioFile(vo.audioPath);
      assert.ok(Math.abs(probed.durationSec - 4.5) < 0.05);

      const transcript = await resolveAudioTimestamps({
        ttsResult: vo,
        language: "id-ID",
        aligner: new FfmpegSilenceSegmentAligner(),
      });

      assert.equal(transcript.source, "audio_silence_segments");
      assert.equal(transcript.granularity, "segment");
      assert.equal(transcript.words.length, 0, "Must never fabricate per-word timestamps");
      assert.ok(transcript.segments.length >= 2, `Expected >=2 detected speech segments, got ${transcript.segments.length}`);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("validates external forced-aligner JSON and rejects corrupted/non-monotonic timestamps", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-ext-align-"));
    try {
      const alignFile = path.join(workDir, "align.json");
      writeFileSync(
        alignFile,
        JSON.stringify({
          words: [
            { word: "Halo", startSec: 0.0, endSec: 0.4 },
            { word: "dunia.", startSec: 0.45, endSec: 1.0 },
          ],
        }),
      );

      const ext = new ExternalJsonForcedAligner(alignFile);
      const tx = await ext.align({
        audioPath: "ignored.wav",
        scriptText: "Halo dunia.",
        language: "id-ID",
        audioDurationSec: 1.2,
      });
      assert.equal(tx.source, "external_forced_aligner");
      assert.equal(tx.words.length, 2);

      // Non-monotonic timestamps must fail validation
      assert.throws(() =>
        normalizeWordTimestamps({
          rawWords: [
            { word: "Satu", startSec: 1.0, endSec: 1.4 },
            { word: "Dua", startSec: 0.5, endSec: 0.9 },
          ],
          language: "id-ID",
          durationSec: 2.0,
          source: "native_tts",
        }),
      );

      // Exceeding audio duration must fail validation
      assert.throws(() =>
        validateNormalizedTranscript({
          text: "Lewat",
          language: "id-ID",
          durationSec: 1.0,
          source: "native_tts",
          granularity: "word",
          words: [
            { word: "Lewat", startSec: 0.8, endSec: 2.5, sentenceId: "sent_01", segmentId: "seg_01" },
          ],
          segments: [],
        }),
      );
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
