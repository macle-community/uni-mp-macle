import { spawn, type SpawnOptions } from 'node:child_process';
import * as vscode from 'vscode';
import type { Logger, Notifier, ProcessHandle, ProcessRunner } from '../ports';

export function createVscodeLogger(channel: vscode.OutputChannel): Logger {
  return {
    append: (text: string) => channel.append(text),
    appendLine: (line: string) => channel.appendLine(line),
    show: (preserveFocus = true) => channel.show(preserveFocus),
  };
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
