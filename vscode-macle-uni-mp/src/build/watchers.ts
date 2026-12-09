import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { getMacleTargetPaths, loadToolkitConfig, resolveMacleCompiler } from '../compiler-cli';
import { autoConfigureMauiIfNeeded } from '../maui-configurator';
import type { Logger, ProcessHandle, ProcessRunner } from '../ports';
import {
  notifySimulatorReload,
  requestSimulatorRefresh,
  syncCompiledAppToComposeDebug,
} from '../simulator/cdp-reloader';
import { openMacleSimulator } from '../simulator/desktop-launcher';
import type { SimulatorHost } from '../simulator/linux-and-web';

export interface WatcherHost {
  logger: Logger;
  processRunner: ProcessRunner;
  simulatorHost: SimulatorHost;
  setStatusBarWatchState(watching: boolean, compiling?: boolean): void;
  compilePureMacleWatch(root: string, context: vscode.ExtensionContext): Promise<void>;
}

let activeWatcher: vscode.Disposable | undefined;
let rebuildTimer: NodeJS.Timeout | undefined;
let isRebuilding = false;
let pendingRebuild = false;

export function disposeWatchers(): void {
  if (activeWatcher) {
    activeWatcher.dispose();
    activeWatcher = undefined;
  }
  if (rebuildTimer) {
    clearTimeout(rebuildTimer);
    rebuildTimer = undefined;
  }
}

export async function runMacleCompilerOnce(
  sourceDir: string,
  debugApp: string,
  context: vscode.ExtensionContext,
  logger: Logger,
  processRunner: ProcessRunner
): Promise<boolean> {
  const compiler = resolveMacleCompiler(context);
  if (!compiler) {
    void vscode.window.showErrorMessage(
      'Could not find macle-compiler. Ensure macle-compiler is installed or configure macle.compiler.path in settings.'
    );
    return false;
  }

  fs.mkdirSync(debugApp, { recursive: true });
  const args = [...compiler.argsPrefix, '-s', sourceDir, '-t', debugApp, '-d'];
  logger.appendLine(`Compiling Macle bundle: ${compiler.command} ${args.join(' ')}`);

  return await new Promise<boolean>((resolve) => {
    const child = processRunner.spawn(compiler.command, args, {
      cwd: sourceDir,
      shell: process.platform === 'win32',
    });
    child.stdout?.on('data', (data: Buffer) => logger.append(data.toString()));
    child.stderr?.on('data', (data: Buffer) => logger.append(data.toString()));
    child.on('error', (error) => {
      logger.appendLine(`Could not start macle-compiler: ${error.message}`);
      resolve(false);
    });
    child.on('exit', (code) => {
      logger.appendLine(`macle-compiler exited with code ${code ?? 0}`);
      resolve(code === 0);
    });
  });
}

async function triggerPureMacleWatchRebuild(
  root: string,
  changedFile: string,
  context: vscode.ExtensionContext,
  host: WatcherHost
): Promise<void> {
  if (isRebuilding) {
    pendingRebuild = true;
    return;
  }

  isRebuilding = true;
  host.logger.appendLine(`[Watch] Change detected in ${changedFile}. Auto-recompiling Pure Macle...`);
  host.setStatusBarWatchState(true, true);

  try {
    await host.compilePureMacleWatch(root, context);
    const config = loadToolkitConfig(context);
    const port = config.webSimulator?.port || 30001;
    notifySimulatorReload(host.simulatorHost.getProcess() as unknown as ProcessHandle | undefined, port);
  } finally {
    isRebuilding = false;
    host.setStatusBarWatchState(true, false);
    if (pendingRebuild) {
      pendingRebuild = false;
      void triggerPureMacleWatchRebuild(root, 'pending changes', context, host);
    }
  }
}

export function startPureMacleWatcher(
  root: string,
  context: vscode.ExtensionContext,
  host: WatcherHost
): void {
  if (activeWatcher) {
    host.setStatusBarWatchState(true);
    return;
  }

  const pattern = new vscode.RelativePattern(root, '**/*.{maml,mass,js,ts,json,sjs,png,jpg,jpeg,svg}');
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  activeWatcher = watcher;
  context.subscriptions.push(watcher);

  const onChange = (uri: vscode.Uri) => {
    const rel = path.relative(root, uri.fsPath);
    if (
      rel.startsWith('.vscode') ||
      rel.startsWith('node_modules') ||
      rel.startsWith('.git') ||
      rel.startsWith('dist') ||
      rel.endsWith('.tmp')
    ) {
      return;
    }

    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      void triggerPureMacleWatchRebuild(root, rel, context, host);
    }, 250);
  };

  watcher.onDidChange(onChange);
  watcher.onDidCreate(onChange);
  watcher.onDidDelete(onChange);

  host.logger.appendLine(`[Watch] Pure Macle file watcher active for ${root}`);
  host.setStatusBarWatchState(true);
}

export function startCompiledOutputWatcher(
  root: string,
  sourceDir: string,
  context: vscode.ExtensionContext,
  host: WatcherHost,
  openOnFirstBuild = true
): void {
  disposeWatchers();
  autoConfigureMauiIfNeeded(root, context, host.logger);

  const { compileRoot, compileApp, debugApp } = getMacleTargetPaths(root);
  let simulatorOpened = !openOnFirstBuild;

  const triggerCompile = async () => {
    if (!fs.existsSync(path.join(sourceDir, 'app.json'))) return;
    if (isRebuilding) {
      pendingRebuild = true;
      return;
    }
    isRebuilding = true;
    host.setStatusBarWatchState(true, true);
    try {
      const ok = await runMacleCompilerOnce(sourceDir, compileApp, context, host.logger, host.processRunner);
      if (ok) {
        syncCompiledAppToComposeDebug(compileApp, debugApp, host.logger);
        const simProc = host.simulatorHost.getProcess();
        if (!simulatorOpened) {
          simulatorOpened = true;
          await openMacleSimulator(compileRoot, context, host.simulatorHost);
        } else if (simProc && simProc.exitCode === null) {
          requestSimulatorRefresh(simProc as unknown as ProcessHandle | undefined);
        } else {
          notifySimulatorReload(simProc as unknown as ProcessHandle | undefined);
        }
      }
    } finally {
      isRebuilding = false;
      host.setStatusBarWatchState(true, false);
      if (pendingRebuild) {
        pendingRebuild = false;
        void triggerCompile();
      }
    }
  };

  const scheduleCompile = (filePath: string, delayMs = 1000) => {
    const rel = path.relative(sourceDir, filePath);
    if (!rel || rel.startsWith('macle-report') || rel.startsWith('..')) return;
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = undefined;
      void triggerCompile();
    }, delayMs);
  };

  fs.mkdirSync(sourceDir, { recursive: true });
  const pattern = new vscode.RelativePattern(sourceDir, '**/*');
  const vsWatcher = vscode.workspace.createFileSystemWatcher(pattern);
  vsWatcher.onDidChange((uri) => scheduleCompile(uri.fsPath));
  vsWatcher.onDidCreate((uri) => scheduleCompile(uri.fsPath));
  vsWatcher.onDidDelete((uri) => scheduleCompile(uri.fsPath));

  let nodeWatcher: fs.FSWatcher | undefined;
  try {
    nodeWatcher = fs.watch(sourceDir, { recursive: true }, (_eventType, filename) => {
      if (!filename) return;
      scheduleCompile(path.join(sourceDir, filename.toString()));
    });
  } catch {
    // recursive fs.watch unsupported on older platforms; vsWatcher remains active
  }

  const saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
    const relFromRoot = path.relative(root, doc.uri.fsPath);
    if (
      !relFromRoot ||
      relFromRoot.startsWith('..') ||
      relFromRoot.startsWith('dist') ||
      relFromRoot.startsWith('node_modules') ||
      relFromRoot.startsWith('.git')
    ) {
      return;
    }
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = undefined;
      void triggerCompile();
    }, 1600);
  });

  activeWatcher = new vscode.Disposable(() => {
    vsWatcher.dispose();
    nodeWatcher?.close();
    saveListener.dispose();
  });
  host.setStatusBarWatchState(true, false);

  if (openOnFirstBuild && fs.existsSync(path.join(sourceDir, 'app.json'))) {
    void triggerCompile();
  }
}
