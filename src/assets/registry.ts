import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { AssetResolutionError } from "../core/errors.js";
import { createLogger, type Logger } from "../core/logger.js";
import { hashStringToUint32 } from "../core/prng.js";
import type { ProductionSpec } from "../schema/types.js";
import type {
  AssetAuditEntry,
  AssetAuditReport,
  AssetLoadState,
  AssetManifest,
  CharacterAsset,
  EnvironmentAsset,
  FallbackDescriptor,
  ResolvedAsset,
  VisualAsset,
} from "./types.js";

const FALLBACK_PALETTE = [
  "#2a3550",
  "#3b2e4a",
  "#264653",
  "#3d405b",
  "#2b4162",
  "#4a3f55",
] as const;

function deterministicFallbackColor(id: string): string {
  const idx = hashStringToUint32(id) % FALLBACK_PALETTE.length;
  return FALLBACK_PALETTE[idx] ?? "#2a3550";
}

export class AssetRegistry {
  private readonly baseDir: string;
  private readonly logger: Logger;
  private readonly characters = new Map<string, CharacterAsset>();
  private readonly environments = new Map<string, EnvironmentAsset>();
  private readonly visuals = new Map<string, VisualAsset>();
  private readonly loadStates = new Map<string, AssetLoadState>();
  private readonly visualCache = new Map<string, ResolvedAsset<VisualAsset>>();

  constructor(options?: { baseDir?: string; logger?: Logger }) {
    this.baseDir = path.resolve(options?.baseDir ?? process.cwd());
    this.logger = (options?.logger ?? createLogger({ level: "warn" })).child("assets");
  }

  public loadManifestFile(manifestPath: string): void {
    const absPath = path.resolve(this.baseDir, manifestPath);
    if (!existsSync(absPath)) {
      throw new AssetResolutionError(`Asset manifest file not found: ${absPath}`, {
        manifestPath: absPath,
      });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(absPath, "utf8"));
    } catch (error) {
      throw new AssetResolutionError(`Failed to parse asset manifest JSON: ${absPath}`, {
        manifestPath: absPath,
      }, error);
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new AssetResolutionError("Asset manifest must be a JSON object.", {
        manifestPath: absPath,
      });
    }

    const manifest = parsed as Partial<AssetManifest>;
    if (!manifest.version || typeof manifest.version !== "string") {
      throw new AssetResolutionError("Asset manifest requires a string version field.", {
        manifestPath: absPath,
      });
    }

    this.registerManifest({
      version: manifest.version,
      characters: Array.isArray(manifest.characters) ? manifest.characters : [],
      environments: Array.isArray(manifest.environments) ? manifest.environments : [],
      visuals: Array.isArray(manifest.visuals) ? manifest.visuals : [],
    });
  }

  public registerManifest(manifest: AssetManifest): void {
    for (const character of manifest.characters) {
      this.characters.set(character.id, character);
      this.loadStates.set(`character:${character.id}`, "idle");
    }
    for (const env of manifest.environments) {
      this.environments.set(env.id, env);
      this.loadStates.set(`environment:${env.id}`, "idle");
    }
    for (const visual of manifest.visuals) {
      this.visuals.set(visual.id, visual);
      this.loadStates.set(`visual:${visual.id}`, "idle");
      this.visualCache.delete(visual.id);
    }
  }

  public getLoadState(category: "character" | "environment" | "visual", id: string): AssetLoadState {
    return this.loadStates.get(`${category}:${id}`) ?? "idle";
  }

  public resolveVisual(id: string): ResolvedAsset<VisualAsset> {
    const cached = this.visualCache.get(id);
    if (cached) return cached;

    const key = `visual:${id}`;
    this.loadStates.set(key, "loading");

    const entry = this.visuals.get(id);
    if (!entry) {
      const warning = `Visual asset "${id}" is not registered in manifest; using deterministic fallback.`;
      this.logger.warn(warning, { assetId: id });
      const fallback: FallbackDescriptor = {
        kind: "solid_color",
        color: deterministicFallbackColor(id),
        label: `MISSING:${id}`,
        reason: "UNREGISTERED_ASSET_ID",
      };
      const result: ResolvedAsset<VisualAsset> = {
        id,
        state: "fallback",
        isFallback: true,
        fallback,
        warning,
      };
      this.loadStates.set(key, "fallback");
      this.visualCache.set(id, result);
      return result;
    }

    const resolvedPath = path.resolve(this.baseDir, entry.path);
    if (!existsSync(resolvedPath)) {
      const warning = `Visual asset file missing for "${id}" (${entry.path}); using fallback color.`;
      this.logger.warn(warning, { assetId: id, resolvedPath });
      const fallback: FallbackDescriptor = {
        kind: "solid_color",
        color: entry.fallbackColor ?? deterministicFallbackColor(id),
        label: `FALLBACK:${id}`,
        reason: "MISSING_FILE_ON_DISK",
      };
      const result: ResolvedAsset<VisualAsset> = {
        id,
        state: "fallback",
        isFallback: true,
        resolvedPath,
        asset: entry,
        fallback,
        warning,
      };
      this.loadStates.set(key, "fallback");
      this.visualCache.set(id, result);
      return result;
    }

    const result: ResolvedAsset<VisualAsset> = {
      id,
      state: "loaded",
      isFallback: false,
      resolvedPath,
      asset: entry,
    };
    this.loadStates.set(key, "loaded");
    this.visualCache.set(id, result);
    return result;
  }

  public resolveCharacter(id: string): ResolvedAsset<CharacterAsset> {
    const key = `character:${id}`;
    this.loadStates.set(key, "loading");
    const character = this.characters.get(id);

    if (!character) {
      const warning = `Character "${id}" not found in registry; using placeholder character fallback.`;
      this.logger.warn(warning, { characterId: id });
      this.loadStates.set(key, "fallback");
      return {
        id,
        state: "fallback",
        isFallback: true,
        fallback: {
          kind: "placeholder_character",
          color: deterministicFallbackColor(id),
          label: `CHAR:${id}`,
          reason: "UNREGISTERED_CHARACTER_ID",
        },
        warning,
      };
    }

    // Check primary variant visual asset if defined
    const primaryVariant = character.variants[0];
    if (primaryVariant) {
      const visualCheck = this.resolveVisual(primaryVariant.assetId);
      if (visualCheck.isFallback) {
        const warning = `Character "${id}" registered, but primary variant visual "${primaryVariant.assetId}" fell back to placeholder.`;
        this.loadStates.set(key, "fallback");
        return {
          id,
          state: "fallback",
          isFallback: true,
          asset: character,
          fallback: visualCheck.fallback,
          warning,
        };
      }
    }

    this.loadStates.set(key, "loaded");
    return {
      id,
      state: "loaded",
      isFallback: false,
      asset: character,
    };
  }

  public resolveEnvironment(id: string): ResolvedAsset<EnvironmentAsset> {
    const key = `environment:${id}`;
    this.loadStates.set(key, "loading");
    const env = this.environments.get(id);

    if (!env) {
      const warning = `Environment "${id}" not found in registry; using placeholder environment fallback.`;
      this.logger.warn(warning, { environmentId: id });
      this.loadStates.set(key, "fallback");
      return {
        id,
        state: "fallback",
        isFallback: true,
        fallback: {
          kind: "placeholder_environment",
          color: deterministicFallbackColor(id),
          label: `ENV:${id}`,
          reason: "UNREGISTERED_ENVIRONMENT_ID",
        },
        warning,
      };
    }

    if (env.backgroundAssetId) {
      const bgCheck = this.resolveVisual(env.backgroundAssetId);
      if (bgCheck.isFallback) {
        this.loadStates.set(key, "fallback");
        return {
          id,
          state: "fallback",
          isFallback: true,
          asset: env,
          fallback: bgCheck.fallback,
          warning: `Environment "${id}" background "${env.backgroundAssetId}" fell back to solid color.`,
        };
      }
    }

    this.loadStates.set(key, "loaded");
    return {
      id,
      state: "loaded",
      isFallback: false,
      asset: env,
    };
  }

  public auditSpecAssets(spec: ProductionSpec): AssetAuditReport {
    const entries: AssetAuditEntry[] = [];

    for (const scene of spec.scenes) {
      if (scene.environmentId) {
        const res = this.resolveEnvironment(scene.environmentId);
        entries.push({
          category: "environment",
          id: scene.environmentId,
          referencedBy: `scene:${scene.id}.environmentId`,
          state: res.state,
          isFallback: res.isFallback,
          message: res.warning,
        });
      }

      for (const charId of scene.characterIds ?? []) {
        const res = this.resolveCharacter(charId);
        entries.push({
          category: "character",
          id: charId,
          referencedBy: `scene:${scene.id}.characterIds`,
          state: res.state,
          isFallback: res.isFallback,
          message: res.warning,
        });
      }

      for (const layer of scene.layers) {
        if (layer.characterId) {
          const res = this.resolveCharacter(layer.characterId);
          entries.push({
            category: "character",
            id: layer.characterId,
            referencedBy: `scene:${scene.id}.layer:${layer.id}.characterId`,
            state: res.state,
            isFallback: res.isFallback,
            message: res.warning,
          });
        }
        if (layer.assetId) {
          const res = this.resolveVisual(layer.assetId);
          entries.push({
            category: "visual",
            id: layer.assetId,
            referencedBy: `scene:${scene.id}.layer:${layer.id}.assetId`,
            state: res.state,
            isFallback: res.isFallback,
            message: res.warning,
          });
        }
      }

      for (const obj of scene.objects3d ?? []) {
        if (obj.assetId) {
          const res = this.resolveVisual(obj.assetId);
          entries.push({
            category: "visual",
            id: obj.assetId,
            referencedBy: `scene:${scene.id}.object3d:${obj.id}.assetId`,
            state: res.state,
            isFallback: res.isFallback,
            message: res.warning,
          });
        }
      }
    }

    if (spec.audio?.bgm?.assetId) {
      const res = this.resolveVisual(spec.audio.bgm.assetId);
      entries.push({
        category: "visual",
        id: spec.audio.bgm.assetId,
        referencedBy: "audio.bgm.assetId",
        state: res.state,
        isFallback: res.isFallback,
        message: res.warning,
      });
    }

    if (spec.audio?.voiceover?.audioAssetId) {
      const res = this.resolveVisual(spec.audio.voiceover.audioAssetId);
      entries.push({
        category: "visual",
        id: spec.audio.voiceover.audioAssetId,
        referencedBy: "audio.voiceover.audioAssetId",
        state: res.state,
        isFallback: res.isFallback,
        message: res.warning,
      });
    }

    for (const sfx of spec.audio?.sfx ?? []) {
      const res = this.resolveVisual(sfx.assetId);
      entries.push({
        category: "visual",
        id: sfx.assetId,
        referencedBy: `audio.sfx:${sfx.sceneId}`,
        state: res.state,
        isFallback: res.isFallback,
        message: res.warning,
      });
    }

    const loadedCount = entries.filter((e) => !e.isFallback).length;
    const fallbackCount = entries.filter((e) => e.isFallback).length;

    return {
      totalReferences: entries.length,
      loadedCount,
      fallbackCount,
      entries,
    };
  }
}
