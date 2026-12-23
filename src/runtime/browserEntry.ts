import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import type { AssetRegistry } from "../assets/registry.js";
import type { AssetManifest, ResolvedAsset, VisualAsset } from "../assets/types.js";
import type { EngineConfig } from "../core/config.js";
import { createLogger } from "../core/logger.js";
import { createSeededRandom, hashStringToUint32 } from "../core/prng.js";
import { createFrameClock, runSceneLifecycle } from "../core/sceneLifecycle.js";
import {
  createDeterministicFallbackTexture,
  type TextureProvider,
  type TextureResult,
} from "../engine/layer25d.js";
import { createThreeSceneComposer, type ThreeSceneState } from "../engine/sceneComposer.js";
import type { ProductionSpec, SceneSpec } from "../schema/types.js";
import { createVfxPostPass, updateVfxPostPass } from "./postShader.js";

export interface BrowserRenderPayload {
  spec: ProductionSpec;
  scene: SceneSpec;
  manifest: AssetManifest;
  renderWidth: number;
  renderHeight: number;
  frameUploadUrl: string;
  assetBaseUrl: string;
}

export interface BrowserMemoryStats {
  geometriesBeforeDispose: number;
  texturesBeforeDispose: number;
  geometriesAfterDispose: number;
  texturesAfterDispose: number;
  jsHeapUsedMB?: number;
}

export interface BrowserSceneRenderResult {
  sceneId: string;
  framesRendered: number;
  width: number;
  height: number;
  avgFrameMs: number;
  webglVersion: string;
  webglRenderer: string;
  fallbackAssetsUsed: string[];
  memory: BrowserMemoryStats;
}

const FALLBACK_PALETTE = [
  "#2a3550",
  "#3b2e4a",
  "#264653",
  "#3d405b",
  "#2b4162",
  "#4a3f55",
] as const;

function fallbackColorForId(id: string): string {
  return FALLBACK_PALETTE[hashStringToUint32(id) % FALLBACK_PALETTE.length] ?? "#2a3550";
}

function createBrowserAssetRegistryAdapter(manifest: AssetManifest): AssetRegistry {
  const charMap = new Map(manifest.characters.map((c) => [c.id, c]));
  const envMap = new Map(manifest.environments.map((e) => [e.id, e]));
  const visMap = new Map(manifest.visuals.map((v) => [v.id, v]));

  const adapter = {
    resolveVisual(id: string): ResolvedAsset<VisualAsset> {
      const entry = visMap.get(id);
      if (!entry) {
        return {
          id,
          state: "fallback",
          isFallback: true,
          fallback: {
            kind: "solid_color",
            color: fallbackColorForId(id),
            label: `MISSING:${id}`,
            reason: "UNREGISTERED_ASSET_ID",
          },
        };
      }
      return { id, state: "loaded", isFallback: false, asset: entry };
    },
    resolveCharacter(id: string) {
      const entry = charMap.get(id);
      if (!entry) {
        return {
          id,
          state: "fallback" as const,
          isFallback: true,
          fallback: {
            kind: "placeholder_character" as const,
            color: fallbackColorForId(id),
            label: `CHAR:${id}`,
            reason: "UNREGISTERED_CHARACTER_ID",
          },
        };
      }
      return { id, state: "loaded" as const, isFallback: false, asset: entry };
    },
    resolveEnvironment(id: string) {
      const entry = envMap.get(id);
      if (!entry) {
        return {
          id,
          state: "fallback" as const,
          isFallback: true,
          fallback: {
            kind: "placeholder_environment" as const,
            color: fallbackColorForId(id),
            label: `ENV:${id}`,
            reason: "UNREGISTERED_ENVIRONMENT_ID",
          },
        };
      }
      return { id, state: "loaded" as const, isFallback: false, asset: entry };
    },
  };

  return adapter as unknown as AssetRegistry;
}

function createLabeledFallbackCanvasTexture(
  hexColor: string,
  label: string,
  width: number,
  height: number,
): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(128, Math.min(512, width));
  canvas.height = Math.max(128, Math.min(512, height));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return createDeterministicFallbackTexture(hexColor);
  }

  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle diagonal stripe pattern for visual fallback clarity
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.lineWidth = 8;
  for (let i = -canvas.height; i < canvas.width + canvas.height; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + canvas.height, canvas.height);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = "bold 20px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label.slice(0, 22), canvas.width / 2, canvas.height / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

async function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to decode image from ${url}`));
    img.src = url;
  });
}

function createBrowserTextureProvider(
  manifest: AssetManifest,
  assetBaseUrl: string,
  fallbackAssetsUsed: Set<string>,
): TextureProvider {
  const visMap = new Map(manifest.visuals.map((v) => [v.id, v]));

  return {
    async loadVisualTexture(
      assetId: string | undefined,
      fallbackColor: string,
      label: string,
    ): Promise<TextureResult> {
      const entry = assetId ? visMap.get(assetId) : undefined;
      const targetW = entry?.width ?? 512;
      const targetH = entry?.height ?? 512;
      const fbColor = entry?.fallbackColor ?? fallbackColor;

      if (!assetId || !entry) {
        if (assetId) fallbackAssetsUsed.add(assetId);
        return {
          texture: createLabeledFallbackCanvasTexture(fbColor, assetId ?? label, targetW, targetH),
          width: targetW,
          height: targetH,
          isFallback: true,
        };
      }

      try {
        const resp = await fetch(`${assetBaseUrl}/${encodeURIComponent(assetId)}`);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const blob = await resp.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const img = await loadImageFromUrl(objectUrl);
          const drawW = entry.width ?? (img.naturalWidth || 512);
          const drawH = entry.height ?? (img.naturalHeight || 512);

          // Rasterize into an offscreen 2D canvas so SVGs render sharply at exact manifest dimensions
          const canvas = document.createElement("canvas");
          canvas.width = drawW;
          canvas.height = drawH;
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("2D canvas context unavailable");
          ctx.clearRect(0, 0, drawW, drawH);
          ctx.drawImage(img, 0, 0, drawW, drawH);

          const tex = new THREE.CanvasTexture(canvas);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          tex.needsUpdate = true;

          return { texture: tex, width: drawW, height: drawH, isFallback: false };
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      } catch {
        fallbackAssetsUsed.add(assetId);
        return {
          texture: createLabeledFallbackCanvasTexture(fbColor, assetId, targetW, targetH),
          width: targetW,
          height: targetH,
          isFallback: true,
        };
      }
    },

    createTextTexture(text: string, color: string): TextureResult {
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 256;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return {
          texture: createDeterministicFallbackTexture(color),
          width: 1024,
          height: 256,
          isFallback: true,
        };
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Subtle pill backdrop for strong readability on Shorts
      ctx.fillStyle = "rgba(12, 17, 29, 0.72)";
      const padX = 48;
      const padY = 44;
      const w = canvas.width - padX * 2;
      const h = canvas.height - padY * 2;
      ctx.beginPath();
      ctx.roundRect(padX, padY, w, h, 28);
      ctx.fill();

      ctx.strokeStyle = "rgba(244, 162, 97, 0.85)";
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.font = "800 68px 'Segoe UI', Arial, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 8;
      ctx.strokeStyle = "rgba(8, 12, 20, 0.9)";
      ctx.strokeText(text, canvas.width / 2, canvas.height / 2 + 2);
      ctx.fillStyle = color;
      ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return { texture: tex, width: canvas.width, height: canvas.height, isFallback: false };
    },
  };
}

let sharedCanvas: HTMLCanvasElement | undefined;
let sharedRenderer: THREE.WebGLRenderer | undefined;
let sharedPixelBuffer: Uint8Array<ArrayBuffer> | undefined;
let sharedBufferSize = 0;

function getOrCreateRenderer(width: number, height: number): {
  renderer: THREE.WebGLRenderer;
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  pixelBuffer: Uint8Array<ArrayBuffer>;
} {
  if (!sharedCanvas) {
    sharedCanvas = document.createElement("canvas");
    sharedCanvas.style.display = "block";
    document.body.innerHTML = "";
    document.body.style.margin = "0";
    document.body.style.background = "#000";
    document.body.appendChild(sharedCanvas);
  }

  if (!sharedRenderer) {
    sharedRenderer = new THREE.WebGLRenderer({
      canvas: sharedCanvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    sharedRenderer.shadowMap.enabled = true;
    sharedRenderer.shadowMap.type = THREE.PCFSoftShadowMap;
    sharedRenderer.toneMapping = THREE.ACESFilmicToneMapping;
    sharedRenderer.toneMappingExposure = 1.05;
    sharedRenderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  sharedRenderer.setPixelRatio(1);
  sharedRenderer.setSize(width, height, false);

  const requiredBytes = width * height * 4;
  if (!sharedPixelBuffer || sharedBufferSize !== requiredBytes) {
    sharedPixelBuffer = new Uint8Array(new ArrayBuffer(requiredBytes));
    sharedBufferSize = requiredBytes;
  }

  return {
    renderer: sharedRenderer,
    gl: sharedRenderer.getContext(),
    pixelBuffer: sharedPixelBuffer,
  };
}

function readJsHeapMB(): number | undefined {
  const perf = performance as unknown as { memory?: { usedJSHeapSize: number } };
  if (perf?.memory?.usedJSHeapSize) {
    return Math.round((perf.memory.usedJSHeapSize / (1024 * 1024)) * 100) / 100;
  }
  return undefined;
}

function checkWebGL(): { ok: boolean; version: string; renderer: string; error?: string } {
  try {
    const { gl } = getOrCreateRenderer(64, 64);
    const version = String(gl.getParameter(gl.VERSION) ?? "unknown");
    const rendererName = String(gl.getParameter(gl.RENDERER) ?? "unknown");
    return { ok: true, version, renderer: rendererName };
  } catch (err) {
    return {
      ok: false,
      version: "none",
      renderer: "none",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function renderScene(payload: BrowserRenderPayload): Promise<BrowserSceneRenderResult> {
  const { spec, scene, manifest, renderWidth, renderHeight, frameUploadUrl, assetBaseUrl } = payload;
  const { renderer, gl, pixelBuffer } = getOrCreateRenderer(renderWidth, renderHeight);

  const webglVersion = String(gl.getParameter(gl.VERSION) ?? "unknown");
  const webglRenderer = String(gl.getParameter(gl.RENDERER) ?? "unknown");
  const fallbackAssetsUsed = new Set<string>();

  const browserLogger = createLogger({
    level: "warn",
    scope: "browser",
    includeTimestamp: false,
    writer: (entry) => {
      if (entry.level === "error") console.error(`[${entry.scope}] ${entry.message}`, entry.data ?? "");
      else if (entry.level === "warn") console.warn(`[${entry.scope}] ${entry.message}`, entry.data ?? "");
    },
  });

  const registry = createBrowserAssetRegistryAdapter(manifest);
  const textureProvider = createBrowserTextureProvider(manifest, assetBaseUrl, fallbackAssetsUsed);

  const scaledSpec: ProductionSpec = {
    ...spec,
    video: { ...spec.video, width: renderWidth, height: renderHeight },
  };

  const clock = createFrameClock(scene.durationSec, spec.video.fps);
  const rng = createSeededRandom(spec.project.seed).fork(`scene:${scene.id}`);

  let composer: EffectComposer | undefined;
  let vfxPass: ReturnType<typeof createVfxPostPass> | undefined;
  let totalFrameMs = 0;
  let geometriesBeforeDispose = 0;
  let texturesBeforeDispose = 0;

  const sceneComposer = createThreeSceneComposer({
    textureProvider,
    onRenderWebGL: async (state: ThreeSceneState, frame) => {
      const t0 = performance.now();

      if (!composer) {
        composer = new EffectComposer(renderer);
        composer.setPixelRatio(1);
        composer.setSize(renderWidth, renderHeight);
        composer.addPass(new RenderPass(state.threeScene, state.camera));
        vfxPass = createVfxPostPass(0.22);
        composer.addPass(vfxPass);
        composer.addPass(new OutputPass());
      }

      if (vfxPass && state.lastVfxOutput) {
        updateVfxPostPass(vfxPass, state.lastVfxOutput.postUniforms, frame.timeSec);
      }

      composer.render();

      gl.finish();
      gl.readPixels(0, 0, renderWidth, renderHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixelBuffer);

      const uploadUrl = `${frameUploadUrl}?sceneId=${encodeURIComponent(scene.id)}&frameIndex=${frame.frameIndex}`;
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: pixelBuffer,
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`Frame upload failed at frame ${frame.frameIndex}: HTTP ${response.status} ${text}`);
      }

      totalFrameMs += performance.now() - t0;
      if (frame.frameIndex === clock.totalFrames - 1) {
        geometriesBeforeDispose = renderer.info.memory.geometries;
        texturesBeforeDispose = renderer.info.memory.textures;
      }
    },
  });

  const dummyConfig = {
    workspaceRoot: "",
    assetsRoot: "",
    projectsRoot: "",
    tempDir: "",
    defaultFps: spec.video.fps,
    defaultWidth: renderWidth,
    defaultHeight: renderHeight,
    logLevel: "warn",
    logJson: false,
  } satisfies EngineConfig;

  try {
    await runSceneLifecycle(sceneComposer, {
      spec: scaledSpec,
      scene,
      clock,
      rng,
      assets: registry,
      logger: browserLogger,
      config: dummyConfig,
    });
  } finally {
    if (composer) {
      composer.renderTarget1.dispose();
      composer.renderTarget2.dispose();
      composer.dispose();
      composer = undefined;
    }
    renderer.renderLists.dispose();
  }

  const geometriesAfterDispose = renderer.info.memory.geometries;
  const texturesAfterDispose = renderer.info.memory.textures;

  return {
    sceneId: scene.id,
    framesRendered: clock.totalFrames,
    width: renderWidth,
    height: renderHeight,
    avgFrameMs: Math.round((totalFrameMs / Math.max(1, clock.totalFrames)) * 100) / 100,
    webglVersion,
    webglRenderer,
    fallbackAssetsUsed: [...fallbackAssetsUsed],
    memory: {
      geometriesBeforeDispose,
      texturesBeforeDispose,
      geometriesAfterDispose,
      texturesAfterDispose,
      jsHeapUsedMB: readJsHeapMB(),
    },
  };
}

declare global {
  interface Window {
    __engineRuntime?: {
      checkWebGL: typeof checkWebGL;
      renderScene: typeof renderScene;
    };
  }
}

window.__engineRuntime = {
  checkWebGL,
  renderScene,
};
