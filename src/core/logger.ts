export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
};

export interface LogEntry {
  level: Exclude<LogLevel, "silent">;
  scope: string;
  message: string;
  data?: Record<string, unknown>;
  timestamp?: string;
}

export type LogWriter = (entry: LogEntry) => void;

export interface LoggerOptions {
  level?: LogLevel;
  scope?: string;
  includeTimestamp?: boolean;
  json?: boolean;
  writer?: LogWriter;
}

export interface Logger {
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  child(subScope: string): Logger;
}

function defaultWriter(json: boolean): LogWriter {
  return (entry: LogEntry) => {
    const stream = entry.level === "error" || entry.level === "warn" ? process.stderr : process.stdout;
    if (json) {
      stream.write(`${JSON.stringify(entry)}\n`);
      return;
    }
    const ts = entry.timestamp ? `${entry.timestamp} ` : "";
    const meta = entry.data && Object.keys(entry.data).length > 0 ? ` ${JSON.stringify(entry.data)}` : "";
    stream.write(`${ts}[${entry.level.toUpperCase()}] [${entry.scope}] ${entry.message}${meta}\n`);
  };
}

export function isLogLevel(value: string): value is LogLevel {
  return value in LEVEL_PRIORITY;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const level: LogLevel = options.level ?? "info";
  const scope = options.scope ?? "engine";
  const includeTimestamp = options.includeTimestamp ?? true;
  const writer = options.writer ?? defaultWriter(options.json ?? false);

  const emit = (
    entryLevel: Exclude<LogLevel, "silent">,
    message: string,
    data?: Record<string, unknown>,
  ): void => {
    if (LEVEL_PRIORITY[entryLevel] < LEVEL_PRIORITY[level]) {
      return;
    }
    const entry: LogEntry = {
      level: entryLevel,
      scope,
      message,
      ...(data !== undefined ? { data } : {}),
      ...(includeTimestamp ? { timestamp: new Date().toISOString() } : {}),
    };
    writer(entry);
  };

  return {
    debug: (message, data) => emit("debug", message, data),
    info: (message, data) => emit("info", message, data),
    warn: (message, data) => emit("warn", message, data),
    error: (message, data) => emit("error", message, data),
    child: (subScope) =>
      createLogger({
        level,
        scope: `${scope}:${subScope}`,
        includeTimestamp,
        json: options.json,
        writer,
      }),
  };
}
