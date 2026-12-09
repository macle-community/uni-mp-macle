import type { LogLevel, Logger } from '../ports';

export interface LogSink {
  append(text: string): void;
  appendLine(line: string): void;
  show(preserveFocus?: boolean): void;
}

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/**
 * Formats an unknown thrown value into a concise single-line or stack-backed message.
 */
export function formatErrorDetail(error: unknown): string {
  if (
    error instanceof Error ||
    (typeof error === 'object' &&
      error !== null &&
      'message' in error &&
      typeof (error as { message: unknown }).message === 'string')
  ) {
    const err = error as { name?: string; message: string; stack?: string };
    return err.stack ? `${err.message} (${err.stack.split('\n')[1]?.trim() ?? err.name ?? 'Error'})` : err.message;
  }
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * Formats a structured log line with ISO timestamp and severity level.
 */
export function formatLogEntry(
  level: LogLevel,
  message: string,
  error?: unknown,
  timestamp = new Date()
): string {
  const base = `[${timestamp.toISOString()}] [${level.toUpperCase()}] ${message}`;
  if (error === undefined) return base;
  return `${base}: ${formatErrorDetail(error)}`;
}

/**
 * Wraps a raw OutputChannel-compatible sink with structured LogLevel filtering and formatting.
 */
export function createStructuredLogger(sink: LogSink, minLevel: LogLevel = 'info'): Logger {
  const threshold = LOG_LEVEL_PRIORITY[minLevel];

  const log = (level: LogLevel, message: string, error?: unknown): void => {
    if (LOG_LEVEL_PRIORITY[level] < threshold) return;
    sink.appendLine(formatLogEntry(level, message, error));
  };

  return {
    append: (text: string) => sink.append(text),
    appendLine: (line: string) => sink.appendLine(line),
    show: (preserveFocus = true) => sink.show(preserveFocus),
    log,
    debug: (message: string) => log('debug', message),
    info: (message: string) => log('info', message),
    warn: (message: string, error?: unknown) => log('warn', message, error),
    error: (message: string, error?: unknown) => log('error', message, error),
  };
}
