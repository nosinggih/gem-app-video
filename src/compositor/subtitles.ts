import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { NormalizedTranscript, WordTimestamp } from "../audio/types.js";
import type { SubtitleConfig } from "../schema/types.js";

export interface SubtitleCue {
  readonly index: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly text: string;
  readonly words?: readonly WordTimestamp[];
}

function formatAssTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const centis = Math.min(99, Math.round((clamped - Math.floor(clamped)) * 100));
  return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(centis).padStart(2, "0")}`;
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const millis = Math.min(999, Math.round((clamped - Math.floor(clamped)) * 1000));
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

function escapeAssText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}");
}

function wrapTextLines(text: string, maxCharsPerLine: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxCharsPerLine) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.join("\\N");
}

/**
 * Builds non-overlapping subtitle cues from a validated NormalizedTranscript.
 * Uses word-level grouping when word timestamps are present, or segment spans otherwise.
 */
export function buildSubtitleCues(
  transcript: NormalizedTranscript,
  maxCharsPerLine: number = 24,
): SubtitleCue[] {
  const cues: SubtitleCue[] = [];

  if (transcript.words.length > 0) {
    let bucket: WordTimestamp[] = [];
    let charLen = 0;

    const flushBucket = () => {
      if (bucket.length === 0) return;
      const first = bucket[0]!;
      const last = bucket[bucket.length - 1]!;
      const startSec = first.startSec;
      const endSec = Math.max(startSec + 0.15, last.endSec);
      cues.push({
        index: cues.length + 1,
        startSec,
        endSec,
        text: bucket.map((w) => w.word).join(" "),
        words: [...bucket],
      });
      bucket = [];
      charLen = 0;
    };

    for (const w of transcript.words) {
      const prev = bucket[bucket.length - 1];
      const segmentChanged = prev !== undefined && prev.segmentId !== w.segmentId;
      const wouldOverflow = bucket.length > 0 && (charLen + 1 + w.word.length > maxCharsPerLine || bucket.length >= 4);

      if (segmentChanged || wouldOverflow) {
        flushBucket();
      }
      bucket.push(w);
      charLen += (charLen > 0 ? 1 : 0) + w.word.length;
    }
    flushBucket();
  } else {
    for (const seg of transcript.segments) {
      if (!seg.text.trim()) continue;
      cues.push({
        index: cues.length + 1,
        startSec: seg.startSec,
        endSec: Math.max(seg.startSec + 0.2, seg.endSec),
        text: seg.text.trim(),
      });
    }
  }

  // Enforce strict non-overlap across consecutive cues
  for (let i = 1; i < cues.length; i += 1) {
    const prev = cues[i - 1]!;
    const curr = cues[i]!;
    if (curr.startSec < prev.endSec) {
      cues[i - 1] = {
        ...prev,
        endSec: Math.max(prev.startSec + 0.1, curr.startSec - 0.01),
      };
    }
  }

  return cues;
}

/**
 * Generates an ASS subtitle file styled specifically for 9:16 YouTube Shorts readability.
 */
export function generateAssSubtitleContent(options: {
  transcript: NormalizedTranscript;
  width: number;
  height: number;
  config?: SubtitleConfig;
}): string {
  const { transcript, width, height, config } = options;
  const maxChars = Math.min(config?.maxCharsPerLine ?? 20, 20);
  const position = config?.position ?? "bottom";
  const cues = buildSubtitleCues(transcript, maxChars);

  // Scale font proportionally to target video resolution (e.g., 64px @ 1080x1920, 32px @ 540x960, 16px @ 270x480)
  const fontSize = Math.max(12, Math.round(height * 0.033));
  const outline = Math.max(1, Math.round(fontSize * 0.09));
  const shadow = Math.max(1, Math.round(fontSize * 0.05));
  const marginH = Math.round(width * 0.08);
  const marginV =
    position === "bottom"
      ? Math.round(height * 0.14)
      : position === "top"
        ? Math.round(height * 0.1)
        : Math.round(height * 0.05);
  // ASS Alignment: 2 = bottom-center, 5 = middle-center, 8 = top-center
  const alignment = position === "top" ? 8 : position === "center" ? 5 : 2;

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    // White primary, warm amber highlight secondary, deep navy outline, translucent shadow
    `Style: ShortsBold,Arial,${fontSize},&H00FFFFFF,&H0061A2F4,&H0018120C,&H80000000,-1,0,0,0,100,100,0,0,1,${outline},${shadow},${alignment},${marginH},${marginH},${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events: string[] = [];
  for (const cue of cues) {
    const start = formatAssTime(cue.startSec);
    const end = formatAssTime(cue.endSec);
    const formattedText = wrapTextLines(escapeAssText(cue.text.toUpperCase()), maxChars);
    events.push(`Dialogue: 0,${start},${end},ShortsBold,,0,0,0,,${formattedText}`);
  }

  return `${[...header, ...events].join("\n")}\n`;
}

export function generateSrtSubtitleContent(options: {
  transcript: NormalizedTranscript;
  maxCharsPerLine?: number;
}): string {
  const cues = buildSubtitleCues(options.transcript, options.maxCharsPerLine ?? 26);
  return cues
    .map(
      (cue) =>
        `${cue.index}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text}\n`,
    )
    .join("\n");
}

export function writeSubtitleFiles(options: {
  transcript: NormalizedTranscript;
  width: number;
  height: number;
  outDir: string;
  config?: SubtitleConfig;
}): { assPath: string; srtPath: string } {
  const outDir = path.resolve(options.outDir);
  mkdirSync(outDir, { recursive: true });

  const assPath = path.join(outDir, "subtitles.ass");
  const srtPath = path.join(outDir, "subtitles.srt");

  writeFileSync(assPath, generateAssSubtitleContent(options), "utf8");
  writeFileSync(
    srtPath,
    generateSrtSubtitleContent({
      transcript: options.transcript,
      maxCharsPerLine: options.config?.maxCharsPerLine,
    }),
    "utf8",
  );

  return { assPath, srtPath };
}

/**
 * Escapes an absolute filesystem path for safe usage inside FFmpeg's libass `ass='...'` filter on Windows & POSIX.
 */
export function escapePathForFfmpegFilter(filePath: string): string {
  return path
    .resolve(filePath)
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
}
