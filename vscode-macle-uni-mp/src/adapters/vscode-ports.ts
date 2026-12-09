import { spawn, type SpawnOptions } from 'node:child_process';
import * as vscode from 'vscode';
import type { LogLevel, Logger, Notifier, ProcessHandle, ProcessRunner } from '../ports';
import { createStructuredLogger } from '../toolkit/structured-logger';

export function createVscodeLogger(channel: vscode.OutputChannel, minLevel?: LogLevel): Logger {
  const configuredLevel = minLevel ?? (process.env.MACLE_DEBUG === '1' ? 'debug' : 'info');
  return createStructuredLogger(channel, configuredLevel);
}

export function createVscodeNotifier(): Notifier {
  return {
    info: async (message: string, ...actions: string[]) =>
      vscode.window.showInformationMessage(message, ...actions),
    error: async (message: string, ...actions: string[]) =>
      vscode.window.showErrorMessage(message, ...actions),
  };
}

export function createNodeProcessRunner(): ProcessRunner {
  return {
    spawn: (command: string, args: string[], options?: SpawnOptions): ProcessHandle =>
      spawn(command, args, options ?? {}) as unknown as ProcessHandle,
  };
}
