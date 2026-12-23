import { build } from "esbuild";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { AssetRegistry } from "../assets/registry.js";
import type { AssetManifest } from "../assets/types.js";
import { loadEngineConfig, type EngineConfig } from "../core/config.js";
import { EngineError, SpecValidationError } from "../core/errors.js";
import { createLogger, type Logger } from "../core/logger.js";
import type { FrameSinkType, ProductionSpec, SceneSpec } from "../schema/types.js";
import { validateProductionSpec } from "../schema/validator.js";
import type { BrowserRenderPayload, BrowserSceneRenderResult } from "./browserEntry.js";
import {
  CompositeFrameSink,
  encodePngSequenceToMp4,
  FfmpegPipeFrameSink,
  PngSequenceFrameSink,
  probeVideoFile,
  SampledPngFrameSink,
  type FrameSink,
  type VideoProbeInfo,
} from "./frameSink.js";

export interface HeadlessRenderOptions {
  spec: ProductionSpec;
  manifest: AssetManifest;
  workspaceRoot?: string;
  logger?: Logger;
  config?: EngineConfig;
  sceneFilter?: string;
  frameSinkOverride?: FrameSinkType;
  resolutionScaleOverride?: number;
  outputDirOverride?: string;
  extractQaFrames?: boolean;
  encodeMp4FromPng?: boolean;
}

export interface SceneRenderOutputReport {
  sceneId: string;
  compositionMode: SceneSpec["compositionMode"];
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  framesRendered: number;
  avgFrameMs: number;
  elapsedMs: number;
  mp4Path?: string;
  pngDir?: string;
  qaFramePaths: string[];
  probe?: VideoProbeInfo;
  fallbackAssetsUsed: string[];
  memory: BrowserSceneRenderResult["memory"];
}

export interface HeadlessRenderReport {
  projectId: string;
  seed: number;
  browserChannel: string;
  webglVersion: string;
  webglRenderer: string;
  totalElapsedMs: number;
  scenes: SceneRenderOutputReport[];
}

const MIME_BY_EXT: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

async function bundleBrowserEntry(workspaceRoot: string): Promise<string> {
  const entryPath = path.resolve(workspaceRoot, "src/runtime/browserEntry.ts");
  const result = await build({
    entryPoints: [entryPath],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["chrome120"],
    sourcemap: false,
    minify: false,
  });

  const first = result.outputFiles[0];
  if (!first) {
    throw new EngineError("IO_ERROR", "esbuild produced no browser bundle output.");
  }
  return first.text;
}

async function launchChromiumWithFallback(logger: Logger): Promise<{
  browser: Browser;
  channelLabel: string;
}> {
  const commonArgs = [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-webgl",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--disable-dev-shm-usage",
    "--no-sandbox",
  ];

  const attempts: Array<{ label: string; channel?: "chrome" | "msedge" }> = [
    { label: "playwright-chromium" },
    { label: "chrome", channel: "chrome" },
    { label: "msedge", channel: "msedge" },
  ];

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const browser = await chromium.launch({
        headless: true,
        channel: attempt.channel,
        args: commonArgs,
      });
      logger.info("Launched headless Chromium", { channel: attempt.label });
      return { browser, channelLabel: attempt.label };
    } catch (err) {
      errors.push(`${attempt.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new EngineError(
    "IO_ERROR",
    `Unable to launch headless Chromium via Playwright or system Chrome/Edge.\nAttempts:\n${errors.join("\n")}`,
  );
}

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function makeEvenDimension(n: number): number {
  const rounded = Math.max(2, Math.round(n));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

export async function renderProductionHeadless(
  options: HeadlessRenderOptions,
): Promise<HeadlessRenderReport> {
  const totalStart = performance.now();
  const config = options.config ?? loadEngineConfig({ workspaceRoot: options.workspaceRoot });
  const logger = (options.logger ?? createLogger({ level: config.logLevel })).child("headless");

  const validation = validateProductionSpec(options.spec);
  if (!validation.valid || !validation.data) {
    throw new SpecValidationError("Cannot render invalid ProductionSpec.", validation.errors);
  }
  const spec = validation.data;

  const targetScenes = options.sceneFilter
    ? spec.scenes.filter((s) => s.id === options.sceneFilter)
    : spec.scenes;
  if (targetScenes.length === 0) {
    throw new EngineError("IO_ERROR", `No scenes matched filter "${options.sceneFilter}".`);
  }

  const scale = options.resolutionScaleOverride ?? spec.render.resolutionScale ?? 1;
  const renderWidth = makeEvenDimension(spec.video.width * scale);
  const renderHeight = makeEvenDimension(spec.video.height * scale);
  const sinkKind: FrameSinkType = options.frameSinkOverride ?? spec.render.frameSink;
  const extractQaFrames = options.extractQaFrames ?? true;
  const encodeMp4FromPng = options.encodeMp4FromPng ?? true;

  const baseOutputDir = path.resolve(
    config.workspaceRoot,
    options.outputDirOverride ?? path.dirname(spec.render.outputPath),
  );
  const rawScenesDir = path.join(baseOutputDir, "raw_scenes");
  const qaFramesDir = path.join(baseOutputDir, "qa_frames");
  const tempRootDir = path.resolve(config.workspaceRoot, spec.render.tempDir);

  mkdirSync(rawScenesDir, { recursive: true });
  if (extractQaFrames) {
    mkdirSync(qaFramesDir, { recursive: true });
  }

  const registry = new AssetRegistry({ baseDir: config.workspaceRoot, logger });
  registry.registerManifest(options.manifest);

  logger.info("Bundling browser visual runtime via esbuild");
  const browserBundleJs = await bundleBrowserEntry(config.workspaceRoot);

  let activeSink: FrameSink | undefined;
  let activeSceneId = "";

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><head><meta charset='utf-8'></head><body><script src='/bundle.js'></script></body></html>");
        return;
      }

      if (req.method === "GET" && url.pathname === "/bundle.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(browserBundleJs);
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/asset/")) {
        const assetId = decodeURIComponent(url.pathname.slice("/asset/".length));
        const resolved = registry.resolveVisual(assetId);
        if (resolved.isFallback || !resolved.resolvedPath || !existsSync(resolved.resolvedPath)) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Asset not found");
          return;
        }
        const ext = path.extname(resolved.resolvedPath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream" });
        res.end(readFileSync(resolved.resolvedPath));
        return;
      }

      if (req.method === "POST" && url.pathname === "/frame") {
        const reqSceneId = url.searchParams.get("sceneId") ?? "";
        const frameIndex = Number(url.searchParams.get("frameIndex"));
        if (!activeSink || reqSceneId !== activeSceneId || !Number.isInteger(frameIndex)) {
          res.writeHead(409, { "Content-Type": "text/plain" });
          res.end("No matching active frame sink");
          return;
        }
        const body = await readRequestBody(req);
        await activeSink.writeFrame(frameIndex, body);
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("ok");
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end(error instanceof Error ? error.message : String(error));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const { browser, channelLabel } = await launchChromiumWithFallback(logger);
  let webglVersion = "unknown";
  let webglRenderer = "unknown";
  const sceneReports: SceneRenderOutputReport[] = [];

  try {
    const context = await browser.newContext({
      viewport: { width: Math.min(renderWidth, 1280), height: Math.min(renderHeight, 1920) },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on("pageerror", (err) => {
      logger.error("Headless page runtime error", { error: err.message });
    });

    await page.goto(`${baseUrl}/`, { waitUntil: "load" });
    const webglCheck = await page.evaluate(() => {
      if (!window.__engineRuntime) {
        return { ok: false, version: "none", renderer: "none", error: "__engineRuntime missing" };
      }
      return window.__engineRuntime.checkWebGL();
    });

    if (!webglCheck.ok) {
      throw new EngineError("IO_ERROR", `Headless WebGL initialization failed: ${webglCheck.error}`);
    }
    webglVersion = webglCheck.version;
    webglRenderer = webglCheck.renderer;
    logger.info("Headless WebGL verified", { webglVersion, webglRenderer, renderWidth, renderHeight });

    for (const scene of targetScenes) {
      const sceneStart = performance.now();
      const expectedFrames = scene.durationSec * spec.video.fps;
      const mp4Path = path.join(rawScenesDir, `${scene.id}.mp4`);
      const pngDir = path.join(tempRootDir, "frames", scene.id);
      const qaSink = extractQaFrames ? new SampledPngFrameSink(qaFramesDir, scene.id) : undefined;

      const midFrame = Math.floor(expectedFrames / 2);
      const lastFrame = expectedFrames - 1;

      let primarySink: FrameSink;
      if (sinkKind === "png_sequence") {
        primarySink = new PngSequenceFrameSink(pngDir);
      } else {
        primarySink = new FfmpegPipeFrameSink({ outputMp4Path: mp4Path, crf: 18, preset: "medium" });
      }

      const sink: FrameSink = qaSink
        ? new CompositeFrameSink(primarySink, [
            {
              sink: qaSink,
              shouldWrite: (idx) => idx === 0 || idx === midFrame || idx === lastFrame,
            },
          ])
        : primarySink;

      await sink.init({
        width: renderWidth,
        height: renderHeight,
        fps: spec.video.fps,
        expectedFrames,
        flipY: true,
      });

      activeSink = sink;
      activeSceneId = scene.id;

      logger.info("Rendering scene", {
        sceneId: scene.id,
        mode: scene.compositionMode,
        durationSec: scene.durationSec,
        frames: expectedFrames,
        sinkKind,
      });

      let browserResult: BrowserSceneRenderResult;
      try {
        const payload: BrowserRenderPayload = {
          spec,
          scene,
          manifest: options.manifest,
          renderWidth,
          renderHeight,
          frameUploadUrl: `${baseUrl}/frame`,
          assetBaseUrl: `${baseUrl}/asset`,
        };

        browserResult = await page.evaluate(
          async (arg) => window.__engineRuntime!.renderScene(arg),
          payload,
        );
        await sink.close();
      } catch (err) {
        await sink.abort(err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        activeSink = undefined;
        activeSceneId = "";
      }

      let finalMp4Path: string | undefined;
      if (sinkKind === "ffmpeg_pipe") {
        finalMp4Path = mp4Path;
      } else if (encodeMp4FromPng) {
        await encodePngSequenceToMp4({
          framesDir: pngDir,
          outputMp4Path: mp4Path,
          fps: spec.video.fps,
          expectedFrames,
        });
        finalMp4Path = mp4Path;
      }

      const probe = finalMp4Path ? await probeVideoFile(finalMp4Path) : undefined;
      if (probe) {
        if (probe.width !== renderWidth || probe.height !== renderHeight) {
          throw new EngineError(
            "IO_ERROR",
            `Output video dimension mismatch for ${scene.id}: expected ${renderWidth}x${renderHeight}, got ${probe.width}x${probe.height}.`,
          );
        }
        if (probe.nbFrames !== expectedFrames) {
          throw new EngineError(
            "IO_ERROR",
            `Output video frame count mismatch for ${scene.id}: expected ${expectedFrames}, got ${probe.nbFrames}.`,
          );
        }
      }

      const elapsedMs = Math.round(performance.now() - sceneStart);
      logger.info("Scene render complete", {
        sceneId: scene.id,
        framesRendered: browserResult.framesRendered,
        avgFrameMs: browserResult.avgFrameMs,
        elapsedMs,
        memAfterDispose: {
          geometries: browserResult.memory.geometriesAfterDispose,
          textures: browserResult.memory.texturesAfterDispose,
        },
        mp4Path: finalMp4Path,
      });

      sceneReports.push({
        sceneId: scene.id,
        compositionMode: scene.compositionMode,
        durationSec: scene.durationSec,
        fps: spec.video.fps,
        width: renderWidth,
        height: renderHeight,
        framesRendered: browserResult.framesRendered,
        avgFrameMs: browserResult.avgFrameMs,
        elapsedMs,
        mp4Path: finalMp4Path,
        pngDir: sinkKind === "png_sequence" ? pngDir : undefined,
        qaFramePaths: qaSink ? [...qaSink.savedFiles] : [],
        probe,
        fallbackAssetsUsed: browserResult.fallbackAssetsUsed,
        memory: browserResult.memory,
      });
    }

    await context.close();
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const report: HeadlessRenderReport = {
    projectId: spec.project.id,
    seed: spec.project.seed,
    browserChannel: channelLabel,
    webglVersion,
    webglRenderer,
    totalElapsedMs: Math.round(performance.now() - totalStart),
    scenes: sceneReports,
  };

  writeFileSync(
    path.join(baseOutputDir, "render_report.json"),
    JSON.stringify(report, null, 2),
    "utf8",
  );

  return report;
}
