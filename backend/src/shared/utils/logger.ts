/**
 * Simple structured console logger for MediFlow backend.
 * Includes timestamp, log level, and formatted message output.
 * In production, this can be swapped for a more robust logger (e.g., winston, pino).
 */

import { inspect } from "util";
import { env } from "../../config/env";

// ---------------------------------------------------------------------------
// Log Level Type
// ---------------------------------------------------------------------------

type LogLevel = "INFO" | "WARN" | "ERROR" | "DEBUG";

// ANSI color codes for terminal output (development only)
const COLORS: Record<LogLevel, string> = {
  INFO: "\x1b[36m", // Cyan
  WARN: "\x1b[33m", // Yellow
  ERROR: "\x1b[31m", // Red
  DEBUG: "\x1b[35m", // Magenta
};
const RESET = "\x1b[0m";

// ---------------------------------------------------------------------------
// Meta Serialization
// ---------------------------------------------------------------------------

/**
 * JSON.stringify replacer that keeps Error details.
 * An Error's name, message and stack are non-enumerable, so plain
 * JSON.stringify turns any error into "{}". This copies them out, along with
 * the error's own fields (e.g. Prisma's `code` and `meta`) and its `cause`.
 * It applies at any depth, so errors nested inside meta objects work too.
 */
function errorReplacer(_key: string, value: unknown): unknown {
  if (!(value instanceof Error)) return value;

  // `cause` is standard since ES2022 but not in this project's TS lib setting
  const { cause } = value as Error & { cause?: unknown };

  return {
    ...value,
    name: value.name,
    message: value.message,
    stack: value.stack,
    ...(cause !== undefined && { cause }),
  };
}

/**
 * Format log meta for output. Objects (including errors) become indented
 * JSON. If an object cannot be JSON-encoded (e.g. it has circular
 * references), fall back to util.inspect so logging itself never throws.
 */
function formatMeta(meta: unknown): string {
  if (typeof meta !== "object" || meta === null) return String(meta);

  try {
    return JSON.stringify(meta, errorReplacer, 2);
  } catch {
    return inspect(meta, { depth: 5, breakLength: Infinity });
  }
}

// ---------------------------------------------------------------------------
// Core Logging Function
// ---------------------------------------------------------------------------

/**
 * Internal log formatter and writer.
 * Format: [2026-01-01T12:00:00.000Z] [LEVEL] message
 *
 * @param level - Log severity level
 * @param message - Primary log message
 * @param meta - Optional additional data to log (objects are JSON-stringified)
 */
function log(level: LogLevel, message: string, meta?: unknown): void {
  const timestamp = new Date().toISOString();
  const isProduction = env.NODE_ENV === "production";

  // In production, use plain text (structured logs for log aggregators)
  // In development, use colored terminal output
  const prefix = isProduction
    ? `[${timestamp}] [${level}]`
    : `${COLORS[level]}[${timestamp}] [${level}]${RESET}`;

  const metaStr = meta !== undefined ? ` ${formatMeta(meta)}` : "";

  const output = `${prefix} ${message}${metaStr}`;

  if (level === "ERROR") {
    console.error(output);
  } else if (level === "WARN") {
    console.warn(output);
  } else {
    console.log(output);
  }
}

// ---------------------------------------------------------------------------
// Public Logger API
// ---------------------------------------------------------------------------

/**
 * Structured application logger.
 * All methods accept an optional `meta` parameter for additional context.
 *
 * @example
 * logger.info("Server started", { port: 5000 });
 * logger.error("Database connection failed", error);
 * logger.warn("JWT_SECRET is weak");
 * logger.debug("Query params", { page: 1, limit: 20 });
 */
export const logger = {
  /**
   * Log informational messages (routine operations, startup events).
   */
  info(message: string, meta?: unknown): void {
    log("INFO", message, meta);
  },

  /**
   * Log warnings (non-critical issues, deprecations, suspicious activity).
   */
  warn(message: string, meta?: unknown): void {
    log("WARN", message, meta);
  },

  /**
   * Log errors (failed operations, exceptions, unhandled rejections).
   */
  error(message: string, meta?: unknown): void {
    log("ERROR", message, meta);
  },

  /**
   * Log debug information — only emitted in development/test environments.
   */
  debug(message: string, meta?: unknown): void {
    if (env.NODE_ENV !== "production") {
      log("DEBUG", message, meta);
    }
  },
};
