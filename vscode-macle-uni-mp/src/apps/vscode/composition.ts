import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { findMacleRootUpwards, isMacleAppRoot } from '../../platform-adapters/fs/output-watcher-utils';
import { detectProjectFramework } from '../../platform-adapters/fs/project';
import { disposeWatchers, type WatcherHost } from '../../platform-adapters/fs/watchers';
import type { Logger, Notifier, ProcessHandle } from '../../platform-adapters/ports';
import { BuildCoordinator } from '../../platform-adapters/process/build-coordinator';
import {
  compilePureMacle,
  createFrameworkBuildStrategies,
  type StrategyDependencies,
} from '../../platform-adapters/process/strategies';
import {
  createNodeProcessRunner,
  createVscodeLogger,
  createVscodeNotifier,
} from '../../platform-adapters/process/vscode-ports';
import type { SimulatorHost } from '../../platform-adapters/simulator/linux-and-web';
import type { StatusBarController } from './status-bar';

export interface ExtensionContainer {
  readonly outputChannel: vscode.OutputChannel;
  readonly logger: Logger;
  readonly notifier: Notifier;
  readonly simulatorHost: SimulatorHost;
  readonly coordinator: BuildCoordinator;
  readonly watcherHost: WatcherHost;
  findMacleProjectRoot(startFilePath?: string): string | undefined;
  projectRoot(): string | undefined;
  outputDirectory(root: string): string;
  dispose(): void;
}

function findMacleRootInWorkspace(): string | undefined {
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const rootPath = folder.uri.fsPath;
    if (isMacleAppRoot(rootPath)) return rootPath;
    try {
      for (const entry of fs.readdirSync(rootPath, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const sub = path.join(rootPath, entry.name);
        if (isMacleAppRoot(sub)) return sub;
      }
    } catch {
      // Ignore unreadable workspace directories while scanning for Macle roots.
    }
  }
  return undefined;
}

function findMacleProjectRoot(startFilePath?: string): string | undefined {
  const candidates: string[] = [];
  if (startFilePath) candidates.push(startFilePath);
  const activePath = vscode.window.activeTextEditor?.document.uri.fsPath;
  if (activePath) candidates.push(activePath);

  for (const item of candidates) {
    const found = findMacleRootUpwards(item);
    if (found) return found;
  }

  return findMacleRootInWorkspace();
}

function projectRoot(): string | undefined {
  return findMacleProjectRoot() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function outputDirectory(root: string): string {
  if (detectProjectFramework(root) === 'taro-react') {
    return path.resolve(root, 'dist');
  }
  return path.resolve(root, 'dist/dev/mp-macle');
}

/**
 * Composition root wiring VS Code adapters, build strategies, simulator host, and watchers.
 */
export function createExtensionContainer(
  context: vscode.ExtensionContext,
  statusBar: StatusBarController
): ExtensionContainer {
  const outputChannel = vscode.window.createOutputChannel('Macle uni-app');
  const logger = createVscodeLogger(outputChannel);
  const notifier = createVscodeNotifier();
  const processRunner = createNodeProcessRunner();

  let simulatorProcess: ProcessHandle | undefined;

  const simulatorHost: SimulatorHost = {
    logger,
    notifier,
    processRunner,
    getProcess: () => simulatorProcess,
    setProcess: (proc) => {
      simulatorProcess = proc;
    },
    clearIfMatch: (proc) => {
      if (simulatorProcess === proc) simulatorProcess = undefined;
    },
    resolveProjectRoot: () => projectRoot(),
  };

  const strategyDeps: StrategyDependencies = {
    context,
    logger,
    processRunner,
    simulatorHost,
    getWatcherHost: () => watcherHost,
    setBuildProcess: (proc) => coordinator.setActiveProcess(proc),
    clearBuildProcessIfMatch: (proc) => coordinator.clearIfActive(proc),
    outputDirectory,
  };

  const coordinator = new BuildCoordinator(createFrameworkBuildStrategies(strategyDeps), notifier);
  const watcherHost: WatcherHost = {
    logger,
    processRunner,
    simulatorHost,
    setStatusBarWatchState: (watching, compiling) => statusBar.updateWatchState(watching, compiling),
    compilePureMacleWatch: (root) => compilePureMacle(root, false, strategyDeps, true),
  };

  return {
    outputChannel,
    logger,
    notifier,
    simulatorHost,
    coordinator,
    watcherHost,
    findMacleProjectRoot,
    projectRoot,
    outputDirectory,
    dispose: () => {
      disposeWatchers();
      coordinator.stopActive();
      if (simulatorProcess && simulatorProcess.exitCode === null) simulatorProcess.kill();
      outputChannel.dispose();
    },
  };
}
