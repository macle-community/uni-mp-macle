/**
 * Shared mutable extension state plus the shared output channel.
 *
 * Mechanical phase-1 extraction: this is the module-scope state that used to live at the top of
 * extension.ts, moved verbatim so the build/simulator/toolkit modules can be split out without
 * changing behaviour. Every field keeps its original name; a later phase should dissolve this
 * bag into per-module ownership.
 */
import type { ChildProcess } from 'node:child_process';
import * as vscode from 'vscode';

interface MacleExtensionState {
  buildProcess: ChildProcess | undefined;
  /** The simulator process this extension started: the desktop simulator, or the */
  /** web simulator when it was explicitly requested. */
  simulatorProcess: ChildProcess | undefined;
  pureMacleWatcher: vscode.Disposable | undefined;
  pureMacleRebuildTimer: NodeJS.Timeout | undefined;
  isPureMacleRebuilding: boolean;
  pendingPureMacleRebuild: boolean;
  statusBarItem: vscode.StatusBarItem | undefined;
  toolkitInstallPromise:
    | Promise<{
        toolkitRoot: string;
        simulatorInstalled: boolean;
        officialExtensionInstalled: boolean;
      }>
    | undefined;
  outputChannel: vscode.OutputChannel;
}

export const state: MacleExtensionState = {
  buildProcess: undefined,
  simulatorProcess: undefined,
  pureMacleWatcher: undefined,
  pureMacleRebuildTimer: undefined,
  isPureMacleRebuilding: false,
  pendingPureMacleRebuild: false,
  statusBarItem: undefined,
  toolkitInstallPromise: undefined,
  // Created eagerly, exactly as it used to be at module scope in extension.ts.
  outputChannel: vscode.window.createOutputChannel('Macle uni-app'),
};
