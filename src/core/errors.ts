import type { ValidationIssue } from "../schema/types.js";

export type EngineErrorCode =
  | "SPEC_VALIDATION_FAILED"
  | "ASSET_MANIFEST_INVALID"
  | "ASSET_RESOLUTION_ERROR"
  | "SCENE_LIFECYCLE_ERROR"
  | "CONFIG_ERROR"
  | "IO_ERROR";

export class EngineError extends Error {
  public readonly code: EngineErrorCode;
  public readonly context?: Record<string, unknown>;

  constructor(
    code: EngineErrorCode,
    message: string,
    options?: { cause?: unknown; context?: Record<string, unknown> },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.context = options?.context;
  }
}

export class SpecValidationError extends EngineError {
  public readonly issues: ValidationIssue[];

  constructor(message: string, issues: ValidationIssue[]) {
    super("SPEC_VALIDATION_FAILED", message, { context: { issueCount: issues.length } });
    this.issues = issues;
  }
}

export class AssetResolutionError extends EngineError {
  constructor(message: string, context?: Record<string, unknown>, cause?: unknown) {
    super("ASSET_RESOLUTION_ERROR", message, { context, cause });
  }
}

export class SceneLifecycleError extends EngineError {
  constructor(message: string, context?: Record<string, unknown>, cause?: unknown) {
    super("SCENE_LIFECYCLE_ERROR", message, { context, cause });
  }
}

export class ConfigError extends EngineError {
  constructor(message: string, context?: Record<string, unknown>, cause?: unknown) {
    super("CONFIG_ERROR", message, { context, cause });
  }
}
