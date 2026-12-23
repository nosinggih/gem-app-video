import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  encodePngSequenceToMp4,
  encodeRgbaToPng,
  FfmpegPipeFrameSink,
  PngSequenceFrameSink,
  probeVideoFile,
} from "../src/runtime/frameSink.js";

function makeGradientRgba(width: number, height: number, frameOffset: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      buf[idx] = (x * 4 + frameOffset * 15) & 0xff;
      buf[idx + 1] = (y * 2 + 40) & 0xff;
      buf[idx + 2] = 160;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

describe("FrameSink Abstraction (PNG Sequence & FFmpeg Pipe)", () => {
  it("encodes valid deterministic PNG buffers with IHDR dimensions", () => {
    const rgba = makeGradientRgba(64, 96, 1);
    const pngA = encodeRgbaToPng(rgba, 64, 96, true);
    const pngB = encodeRgbaToPng(rgba, 64, 96, true);

    assert.deepEqual(pngA, pngB);
    // PNG magic header
    assert.deepEqual([...pngA.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    // IHDR width & height at offsets 16 and 20
    assert.equal(pngA.readUInt32BE(16), 64);
    assert.equal(pngA.readUInt32BE(20), 96);
  });

  it("writes PNG sequence, detects missing frames, and encodes valid H.264 MP4", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-png-sink-"));
    try {
      const framesDir = path.join(workDir, "frames");
      const sink = new PngSequenceFrameSink(framesDir);
      sink.init({ width: 64, height: 96, fps: 10, expectedFrames: 5, flipY: true });

      for (let i = 0; i < 5; i += 1) {
        sink.writeFrame(i, makeGradientRgba(64, 96, i));
      }
      const res = await sink.close();
      assert.equal(res.framesWritten, 5);

      const mp4Path = path.join(workDir, "from_png.mp4");
      await encodePngSequenceToMp4({
        framesDir,
        outputMp4Path: mp4Path,
        fps: 10,
        expectedFrames: 5,
      });

      const info = await probeVideoFile(mp4Path);
      assert.equal(info.codecName, "h264");
      assert.equal(info.pixFmt, "yuv420p");
      assert.equal(info.width, 64);
      assert.equal(info.height, 96);
      assert.equal(info.nbFrames, 5);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("rejects incomplete PNG sequence on close()", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-png-missing-"));
    try {
      const sink = new PngSequenceFrameSink(path.join(workDir, "frames"));
      sink.init({ width: 32, height: 32, fps: 10, expectedFrames: 3, flipY: false });
      sink.writeFrame(0, makeGradientRgba(32, 32, 0));
      sink.writeFrame(2, makeGradientRgba(32, 32, 2)); // frame 1 missing
      await assert.rejects(() => sink.close(), /missing 1 frame/);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("streams raw RGBA directly into FFmpeg H.264 MP4 via FfmpegPipeFrameSink", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "engine-ffmpeg-sink-"));
    try {
      const mp4Path = path.join(workDir, "piped.mp4");
      const sink = new FfmpegPipeFrameSink({ outputMp4Path: mp4Path, crf: 20, preset: "ultrafast" });
      sink.init({ width: 64, height: 96, fps: 10, expectedFrames: 6, flipY: true });

      for (let i = 0; i < 6; i += 1) {
        await sink.writeFrame(i, makeGradientRgba(64, 96, i));
      }
      const res = await sink.close();
      assert.equal(res.framesWritten, 6);

      const info = await probeVideoFile(mp4Path);
      assert.equal(info.codecName, "h264");
      assert.equal(info.pixFmt, "yuv420p");
      assert.equal(info.width, 64);
      assert.equal(info.height, 96);
      assert.equal(info.nbFrames, 6);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
