export interface AudioMetadata {
  readonly filePath: string;
  readonly codecName: string;
  readonly sampleRate: number;
  readonly channels: number;
  readonly bitRate: number;
  readonly durationSec: number;
  readonly fileSizeBytes: number;
}

export interface AudioClippingReport {
  readonly filePath: string;
  readonly maxVolumeDb: number;
  readonly meanVolumeDb: number;
  readonly hasClipping: boolean;
}

export interface WordTimestamp {
  readonly word: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly sentenceId: string;
  readonly segmentId: string;
  readonly confidence?: number;
}

export interface TranscriptSegment {
  readonly segmentId: string;
  readonly sentenceId: string;
  readonly text: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly wordCount: number;
}

export type TimestampSource =
  | "native_tts"
  | "gemini_transcribe"
  | "external_forced_aligner"
  | "audio_silence_segments";

export interface NormalizedTranscript {
  readonly text: string;
  readonly language: string;
  readonly durationSec: number;
  readonly source: TimestampSource;
  readonly granularity: "word" | "segment";
  readonly words: WordTimestamp[];
  readonly segments: TranscriptSegment[];
}

export interface TtsGenerateRequest {
  readonly scriptText: string;
  readonly language: string;
  readonly voice: string;
  readonly style?: string;
  readonly model?: string;
  readonly outputAudioPath: string;
  readonly outputMetadataPath?: string;
  readonly outputTranscriptPath?: string;
}

export interface TtsGenerateResult {
  readonly provider: string;
  readonly model: string;
  readonly voice: string;
  readonly audioPath: string;
  readonly metadata: AudioMetadata;
  readonly transcriptText: string;
  /** Present only if the TTS provider natively returns verified timestamps. */
  readonly nativeTimestamps?: NormalizedTranscript;
}

export interface TtsProvider {
  readonly name: string;
  generateSpeech(request: TtsGenerateRequest): Promise<TtsGenerateResult>;
}

export interface TimestampAlignRequest {
  readonly audioPath: string;
  readonly scriptText: string;
  readonly language: string;
  readonly audioDurationSec: number;
  readonly customVocabulary?: string[];
}

export interface TimestampAligner {
  readonly name: string;
  align(request: TimestampAlignRequest): Promise<NormalizedTranscript>;
}
