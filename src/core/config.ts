import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ConfigError } from "./errors.js";
import { isLogLevel, type LogLevel } from "./logger.js";

export interface EngineConfig {
  workspaceRoot: string;
  assetsRoot: string;
  projectsRoot: string;
  tempDir: string;
  defaultFps: number;
  defaultWidth: number;
  defaultHeight: number;
  logLevel: LogLevel;
  logJson: boolean;
}

export type PartialEngineConfig = Partial<EngineConfig>;

export function getDefaultEngineConfig(workspaceRoot: string = process.cwd()): EngineConfig {
  const root = path.resolve(workspaceRoot);
  return {
    workspaceRoot: root,
    assetsRoot: path.join(root, "assets"),
    projectsRoot: path.join(root, "projects"),
    tempDir: path.join(root, ".tmp"),
    defaultFps: 30,
    defaultWidth: 1080,
    defaultHeight: 1920,
    logLevel: "info",
    logJson: false,
  };
}

export function loadEngineConfig(options?: {
  workspaceRoot?: string;
  configPath?: string;
  overrides?: PartialEngineConfig;
  env?: NodeJS.ProcessEnv;
}): EngineConfig {
  const defaults = getDefaultEngineConfig(options?.workspaceRoot);
  const env = options?.env ?? process.env;

  let fileConfig: PartialEngineConfig = {};
  const candidateConfigPath =
    options?.configPath ?? path.join(defaults.workspaceRoot, "engine.config.json");

  if (existsSync(candidateConfigPath)) {
    try {
      const raw = readFileSync(candidateConfigPath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new ConfigError("engine.config.json must contain a JSON object", {
          configPath: candidateConfigPath,
        });
      }
      fileConfig = parsed as PartialEngineConfig;
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new ConfigError(`Failed to load engine config at ${candidateConfigPath}`, {
        configPath: candidateConfigPath,
      }, error);
    }
  }

  const envConfig: PartialEngineConfig = {};
  if (env.ENGINE_ASSETS_DIR) {
    envConfig.assetsRoot = path.resolve(defaults.workspaceRoot, env.ENGINE_ASSETS_DIR);
  }
  if (env.ENGINE_PROJECTS_DIR) {
    envConfig.projectsRoot = path.resolve(defaults.workspaceRoot, env.ENGINE_PROJECTS_DIR);
  }
  if (env.ENGINE_TEMP_DIR) {
    envConfig.tempDir = path.resolve(defaults.workspaceRoot, env.ENGINE_TEMP_DIR);
  }
  if (env.ENGINE_LOG_LEVEL) {
    if (!isLogLevel(env.ENGINE_LOG_LEVEL)) {
      throw new ConfigError(`Invalid ENGINE_LOG_LEVEL "${env.ENGINE_LOG_LEVEL}"`);
    }
    envConfig.logLevel = env.ENGINE_LOG_LEVEL;
  }
  if (env.ENGINE_LOG_JSON !== undefined) {
    envConfig.logJson = env.ENGINE_LOG_JSON === "1" || env.ENGINE_LOG_JSON.toLowerCase() === "true";
  }

  const merged: EngineConfig = {
    ...defaults,
    ...fileConfig,
    ...envConfig,
    ...options?.overrides,
  };

  if (!Number.isInteger(merged.defaultFps) || merged.defaultFps <= 0) {
    throw new ConfigError(`defaultFps must be a positive integer (got ${merged.defaultFps})`);
  }
  if (!Number.isInteger(merged.defaultWidth) || merged.defaultWidth <= 0) {
    throw new ConfigError(`defaultWidth must be a positive integer (got ${merged.defaultWidth})`);
  }
  if (!Number.isInteger(merged.defaultHeight) || merged.defaultHeight <= 0) {
    throw new ConfigError(`defaultHeight must be a positive integer (got ${merged.defaultHeight})`);
  }

  return merged;
}
