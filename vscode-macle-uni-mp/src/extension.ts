import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { createVscodeLogger, createVscodeNotifier } from './adapters/vscode-ports';
import type { ProcessHandle } from './ports';
import {
  findMacleRootUpwards,
  isMacleAppRoot,
  outputSignature,
  waitForOutputChange,
} from './build/output-watcher-utils';
import {
  notifySimulatorReload,
  requestSimulatorRefresh,
  syncCompiledAppToComposeDebug,
} from './simulator/cdp-reloader';
import {
  offerWebSimulator,
  openLinuxSimulator,
  openWebSimulator,
  type SimulatorHost,
} from './simulator/linux-and-web';
import {
  autoSyncAvailableSimulators,
  ensureToolkitInstalled,
  offerToolkitRecovery,
  resetToolkitInstallCache,
} from './toolkit/installer';
import { codeActionProvider, updateDiagnostics } from './diagnostics';
import { componentCompletionProvider } from './completions';
import { createConditionalDecorations } from './decorations';
import { openCompatibilityReport } from './report';
import { autoConfigureMauiIfNeeded, configureMauiLibrary } from './maui-configurator';
import { MacleActivityProvider } from './activity';
import { resolveUniCli } from './uni-cli';
import {
  configureProject,
  configureRunAndDebug,
  createMacleProject,
  detectProjectFramework,
  ensureUniMaclePluginInjected,
} from './project';
import {
  getMacleTargetPaths,
  loadToolkitConfig,
  resetToolkitConfigCache,
  resolveMacleCompiler,
} from './compiler-cli';
import { showWelcomePage } from './welcome';

const outputChannel = vscode.window.createOutputChannel('Macle uni-app');
const logger = createVscodeLogger(outputChannel);
const notifier = createVscodeNotifier();

let buildProcess: ChildProcess | undefined;
// The simulator process this extension started: the desktop simulator, or the
// web simulator when it was explicitly requested.
let simulatorProcess: ChildProcess | undefined;
let pureMacleWatcher: vscode.Disposable | undefined;
let pureMacleRebuildTimer: NodeJS.Timeout | undefined;
let isPureMacleRebuilding = false;
let pendingPureMacleRebuild = false;
let statusBarItem: vscode.StatusBarItem | undefined;

const simulatorHost: SimulatorHost = {
  logger,
  notifier,
  getProcess: () => simulatorProcess,
  setProcess: (proc) => {
    simulatorProcess = proc;
  },
  clearIfMatch: (proc) => {
    if (simulatorProcess === proc) simulatorProcess = undefined;
  },
  resolveProjectRoot: () => projectRoot(),
};

function updateStatusBarWatchState(watching: boolean, compiling = false): void {
  if (!statusBarItem) return;
  if (compiling) {
    statusBarItem.text = '$(sync~spin) Macle: Compiling...';
    statusBarItem.tooltip = 'Auto-recompiling Pure Macle changes...';
  } else if (watching) {
    statusBarItem.text = '$(eye) Macle: Watching';
    statusBarItem.tooltip = 'Macle Simulator is active and watching for changes. Click to recompile.';
  } else {
    statusBarItem.text = '$(play) Macle Preview';
    statusBarItem.tooltip = 'Build Pure Macle or uni-app and open in Macle Simulator';
  }
}

function startPureMacleWatcher(root: string, context: vscode.ExtensionContext): void {
  if (pureMacleWatcher) {
    updateStatusBarWatchState(true);
    return;
  }

  const pattern = new vscode.RelativePattern(root, '**/*.{maml,mass,js,ts,json,sjs,png,jpg,jpeg,svg}');
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  pureMacleWatcher = watcher;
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

    if (pureMacleRebuildTimer) {
      clearTimeout(pureMacleRebuildTimer);
    }
    pureMacleRebuildTimer = setTimeout(() => {
      void triggerPureMacleWatchRebuild(root, rel, context);
    }, 250);
  };

  watcher.onDidChange(onChange);
  watcher.onDidCreate(onChange);
  watcher.onDidDelete(onChange);

  outputChannel.appendLine(`[Watch] Pure Macle file watcher active for ${root}`);
  updateStatusBarWatchState(true);
}

async function triggerPureMacleWatchRebuild(
  root: string,
  changedFile: string,
  context: vscode.ExtensionContext
): Promise<void> {
  if (isPureMacleRebuilding) {
    pendingPureMacleRebuild = true;
    return;
  }

  isPureMacleRebuilding = true;
  outputChannel.appendLine(`[Watch] Change detected in ${changedFile}. Auto-recompiling Pure Macle...`);
  updateStatusBarWatchState(true, true);

  try {
    await compilePureMacle(root, false, context, true);
    const config = loadToolkitConfig(context);
    const port = config.webSimulator?.port || 30001;
    notifySimulatorReload(simulatorProcess as unknown as ProcessHandle | undefined, port);
  } finally {
    isPureMacleRebuilding = false;
    updateStatusBarWatchState(true, false);
    if (pendingPureMacleRebuild) {
      pendingPureMacleRebuild = false;
      void triggerPureMacleWatchRebuild(root, 'pending changes', context);
    }
  }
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
      // ignore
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

async function openDesktopSimulator(
  outputDir: string,
  context: vscode.ExtensionContext
): Promise<boolean> {
  const platform = process.platform;
  const config = loadToolkitConfig(context);

  // 1. Direct launch desktop simulator from toolkit
  const toolkit = await ensureToolkitInstalled(context, logger, notifier);
  if (toolkit.simulatorInstalled) {
    const storagePath = context.globalStorageUri.fsPath;
    const toolkitRoot = path.join(storagePath, config.toolkit.storageFolder, config.toolkit.version);

    if (platform === 'darwin') {
      const appPath = path.join(
        toolkitRoot,
        'simulator',
        config.platforms.darwin.simulatorDirectory,
        config.platforms.darwin.appName
      );
      if (fs.existsSync(appPath)) {
        outputChannel.appendLine(`Launching macOS Desktop Simulator: ${appPath}`);
        spawn('/usr/bin/open', ['-a', appPath, '--args', '-s', outputDir], {
          detached: true,
          stdio: 'ignore',
        }).unref();
        void vscode.window.showInformationMessage(`Launched Macle Desktop Simulator (${path.basename(appPath)})`);
        return true;
      }
    } else if (platform === 'win32') {
      const exePath = path.join(
        toolkitRoot,
        'simulator',
        config.platforms.win32.simulatorDirectory,
        config.platforms.win32.executableName
      );
      if (fs.existsSync(exePath)) {
        outputChannel.appendLine(`Launching Windows Desktop Simulator: ${exePath}`);
        spawn(exePath, ['-s', outputDir], {
          detached: true,
          stdio: 'ignore',
        }).unref();
        void vscode.window.showInformationMessage(`Launched Macle Desktop Simulator (${path.basename(exePath)})`);
        return true;
      }
    }
  }

  // 2. Fallback: invoke official extension command
  const officialExtension = vscode.extensions.getExtension(config.officialExtension.id);
  if (officialExtension) {
    try {
      if (!officialExtension.isActive) {
        await officialExtension.activate();
      }
      const command = config.officialExtension.simulatorCommand;
      await vscode.commands.executeCommand(command);
      outputChannel.appendLine(`Invoked official Macle extension simulator command (${command}).`);
      void vscode.window.showInformationMessage(
        `Macle DevTools simulator opened for ${outputDir}`
      );
      return true;
    } catch (err) {
      outputChannel.appendLine(`Official extension simulator command could not be invoked: ${String(err)}`);
    }
  }

  return false;
}

async function openMacleSimulator(
  outputDir: string,
  context: vscode.ExtensionContext
): Promise<void> {
  const platform = process.platform;
  outputChannel.appendLine(`[Simulator] Opening the Macle desktop simulator (platform: ${platform})...`);

  if (simulatorProcess && simulatorProcess.exitCode === null) {
    requestSimulatorRefresh(simulatorProcess as unknown as ProcessHandle | undefined);
    outputChannel.appendLine('Macle desktop simulator is already running; refreshed it.');
    return;
  }

  if (platform === 'linux') {
    await openLinuxSimulator(outputDir, context, simulatorHost);
    return;
  }

  let launched = false;
  try {
    launched = await openDesktopSimulator(outputDir, context);
    if (!launched) {
      outputChannel.appendLine('No desktop simulator executable is available for this platform.');
    }
  } catch (desktopError) {
    outputChannel.appendLine(`Desktop simulator error: ${String(desktopError)}`);
  }
  if (!launched) {
    await offerWebSimulator(
      'The Macle desktop simulator is not available on this platform. Open the web simulator instead?',
      outputDir,
      context,
      simulatorHost
    );
  }
}

async function selectUniAppProject(): Promise<{ root: string; cli: NonNullable<ReturnType<typeof resolveUniCli>> } | undefined> {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Select uni-app project',
    title: 'Select a uni-app application folder',
  });
  const root = selected?.[0]?.fsPath;
  if (!root) return undefined;
  const cli = resolveUniCli(root);
  if (!cli) {
    void vscode.window.showErrorMessage(
      `No uni CLI was found in "${root}". Install the app dependencies (npm install) and ensure @dcloudio/vite-plugin-uni is listed in the uni-app project's dependencies.`
    );
    return undefined;
  }
  return { root, cli };
}

async function runMacleCompilerOnce(
  sourceDir: string,
  debugApp: string,
  context: vscode.ExtensionContext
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
  outputChannel.appendLine(`Compiling Macle bundle: ${compiler.command} ${args.join(' ')}`);

  return await new Promise<boolean>((resolve) => {
    const child = spawn(compiler.command, args, {
      cwd: sourceDir,
      shell: process.platform === 'win32',
    });
    child.stdout?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
    child.stderr?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
    child.on('error', (error) => {
      outputChannel.appendLine(`Could not start macle-compiler: ${error.message}`);
      resolve(false);
    });
    child.on('exit', (code) => {
      outputChannel.appendLine(`macle-compiler exited with code ${code ?? 0}`);
      resolve(code === 0);
    });
  });
}

function startCompiledOutputWatcher(
  root: string,
  sourceDir: string,
  context: vscode.ExtensionContext,
  openOnFirstBuild = true
): void {
  if (pureMacleWatcher) {
    pureMacleWatcher.dispose();
    pureMacleWatcher = undefined;
  }
  if (pureMacleRebuildTimer) {
    clearTimeout(pureMacleRebuildTimer);
    pureMacleRebuildTimer = undefined;
  }

  autoConfigureMauiIfNeeded(root, context, logger);

  const { compileRoot, compileApp, debugApp } = getMacleTargetPaths(root);
  let simulatorOpened = !openOnFirstBuild;

  const triggerCompile = async () => {
    if (!fs.existsSync(path.join(sourceDir, 'app.json'))) return;
    if (isPureMacleRebuilding) {
      pendingPureMacleRebuild = true;
      return;
    }
    isPureMacleRebuilding = true;
    updateStatusBarWatchState(true, true);
    try {
      const ok = await runMacleCompilerOnce(sourceDir, compileApp, context);
      if (ok) {
        syncCompiledAppToComposeDebug(compileApp, debugApp, logger);
        if (!simulatorOpened) {
          simulatorOpened = true;
          await openMacleSimulator(compileRoot, context);
        } else if (simulatorProcess && simulatorProcess.exitCode === null) {
          requestSimulatorRefresh(simulatorProcess as unknown as ProcessHandle | undefined);
        } else {
          notifySimulatorReload(simulatorProcess as unknown as ProcessHandle | undefined);
        }
      }
    } finally {
      isPureMacleRebuilding = false;
      updateStatusBarWatchState(true, false);
      if (pendingPureMacleRebuild) {
        pendingPureMacleRebuild = false;
        void triggerCompile();
      }
    }
  };

  const scheduleCompile = (filePath: string, delayMs = 1000) => {
    const rel = path.relative(sourceDir, filePath);
    if (!rel || rel.startsWith('macle-report') || rel.startsWith('..')) return;
    if (pureMacleRebuildTimer) clearTimeout(pureMacleRebuildTimer);
    pureMacleRebuildTimer = setTimeout(() => {
      pureMacleRebuildTimer = undefined;
      void triggerCompile();
    }, delayMs);
  };

  fs.mkdirSync(sourceDir, { recursive: true });
  const pattern = new vscode.RelativePattern(sourceDir, '**/*');
  const vsWatcher = vscode.workspace.createFileSystemWatcher(pattern);
  vsWatcher.onDidChange((uri) => scheduleCompile(uri.fsPath));
  vsWatcher.onDidCreate((uri) => scheduleCompile(uri.fsPath));
  vsWatcher.onDidDelete((uri) => scheduleCompile(uri.fsPath));

  // VS Code's FileSystemWatcher often ignores .gitignored `dist/` output;
  // also attach Node's recursive fs.watch so `npm run dev:macle` changes always trigger reload.
  let nodeWatcher: fs.FSWatcher | undefined;
  try {
    nodeWatcher = fs.watch(sourceDir, { recursive: true }, (_eventType, filename) => {
      if (!filename) return;
      scheduleCompile(path.join(sourceDir, filename.toString()));
    });
  } catch {
    // recursive fs.watch unsupported on older platforms; vsWatcher remains active
  }

  // Also trigger on source file save so `dev:macle` + macle-compiler + simulator reload
  // behaves identically to restarting the VS Code debugger.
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
    if (pureMacleRebuildTimer) clearTimeout(pureMacleRebuildTimer);
    pureMacleRebuildTimer = setTimeout(() => {
      pureMacleRebuildTimer = undefined;
      void triggerCompile();
    }, 1600);
  });

  pureMacleWatcher = new vscode.Disposable(() => {
    vsWatcher.dispose();
    nodeWatcher?.close();
    saveListener.dispose();
  });
  updateStatusBarWatchState(true, false);

  if (openOnFirstBuild && fs.existsSync(path.join(sourceDir, 'app.json'))) {
    void triggerCompile();
  }
}

async function compilePureMacle(
  root: string,
  preview: boolean,
  context: vscode.ExtensionContext,
  isWatchRebuild = false
): Promise<void> {
  const compiler = resolveMacleCompiler(context);
  if (!compiler) {
    void vscode.window.showErrorMessage(
      'Could not find macle-compiler. Ensure macle-compiler is installed or configure macle.compiler.path in settings.'
    );
    return;
  }

  autoConfigureMauiIfNeeded(root, context, logger);

  const { compileRoot, compileApp } = getMacleTargetPaths(root);
  fs.mkdirSync(compileApp, { recursive: true });

  const args = [...compiler.argsPrefix, '-s', root, '-t', compileApp, '-d'];
  if (!isWatchRebuild) {
    outputChannel.show(true);
  }
  outputChannel.appendLine(`Starting Macle Compiler (Debug) in ${root}`);
  outputChannel.appendLine(`Command: ${compiler.command} ${args.join(' ')}`);
  outputChannel.appendLine(`Target: ${compileApp}`);

  const child = spawn(compiler.command, args, {
    cwd: root,
    shell: process.platform === 'win32',
  });
  buildProcess = child;

  child.stdout?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
  child.stderr?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
  child.on('error', (error) => {
    if (buildProcess === child) buildProcess = undefined;
    outputChannel.appendLine(`Could not start macle-compiler: ${error.message}`);
    if (!isWatchRebuild) {
      void vscode.window.showErrorMessage(`Could not start macle-compiler: ${error.message}`);
    }
  });

  return new Promise<void>((resolve) => {
    child.on('exit', async (code) => {
      if (buildProcess === child) buildProcess = undefined;
      outputChannel.appendLine(`macle-compiler exited with code ${code ?? 0}`);
      if (code === 0) {
        if (isWatchRebuild) {
          outputChannel.appendLine(`Pure Macle auto-recompiled successfully to ${compileApp}`);
        } else if (preview) {
          outputChannel.appendLine(`Pure Macle compilation succeeded. Launching simulator for ${compileRoot}...`);
          void vscode.window.showInformationMessage(`Pure Macle compiled successfully. Opening in simulator...`);
          await openMacleSimulator(compileRoot, context);
          startPureMacleWatcher(root, context);
        } else {
          const choice = await vscode.window.showInformationMessage(
            `Pure Macle compiled successfully to ${compileApp}`,
            'Open in Simulator'
          );
          if (choice === 'Open in Simulator') {
            await openMacleSimulator(compileRoot, context);
            startPureMacleWatcher(root, context);
          }
        }
      } else {
        outputChannel.appendLine(`Pure Macle compilation failed (exit code ${code}). Check Macle output channel.`);
        if (!isWatchRebuild) {
          void vscode.window.showErrorMessage(
            `Pure Macle compilation failed (exit code ${code}). Check Macle output channel.`
          );
        }
      }
      resolve();
    });
  });
}

async function compileReleaseBuild(context: vscode.ExtensionContext): Promise<void> {
  const preferredRoot = projectRoot();
  if (!preferredRoot) {
    void vscode.window.showErrorMessage('Open a project folder before compiling for Macle.');
    return;
  }
  if (buildProcess && buildProcess.exitCode === null) {
    void vscode.window.showInformationMessage('A Macle build is already running.');
    return;
  }

  const framework = detectProjectFramework(preferredRoot);
  if (framework === 'pure-macle') {
    const compiler = resolveMacleCompiler(context);
    if (!compiler) {
      void vscode.window.showErrorMessage(
        'Could not find macle-compiler. Ensure macle-compiler is installed or configure macle.compiler.path in settings.'
      );
      return;
    }
    const { releaseApp } = getMacleTargetPaths(preferredRoot);
    fs.mkdirSync(releaseApp, { recursive: true });

    const args = [...compiler.argsPrefix, '-s', preferredRoot, '-t', releaseApp];
    outputChannel.show(true);
    outputChannel.appendLine(`Starting Macle Compiler (Release) in ${preferredRoot}`);
    outputChannel.appendLine(`Command: ${compiler.command} ${args.join(' ')}`);
    outputChannel.appendLine(`Target: ${releaseApp}`);

    const child = spawn(compiler.command, args, {
      cwd: preferredRoot,
      shell: process.platform === 'win32',
    });
    buildProcess = child;
    child.stdout?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
    child.stderr?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
    child.on('error', (error) => {
      if (buildProcess === child) buildProcess = undefined;
      outputChannel.appendLine(`Could not start macle-compiler: ${error.message}`);
      void vscode.window.showErrorMessage(`Could not start macle-compiler: ${error.message}`);
    });
    child.on('exit', (code) => {
      if (buildProcess === child) buildProcess = undefined;
      outputChannel.appendLine(`macle-compiler exited with code ${code ?? 0}`);
      if (code === 0) {
        void vscode.window.showInformationMessage(`Pure Macle release build succeeded: ${releaseApp}`);
      } else {
        void vscode.window.showErrorMessage(
          `Pure Macle release build failed (exit code ${code}). Check Macle output channel.`
        );
      }
    });
  } else {
    const cli = resolveUniCli(preferredRoot);
    if (!cli) {
      void vscode.window.showErrorMessage(`No uni CLI found in "${preferredRoot}".`);
      return;
    }
    const outputDir = path.resolve(preferredRoot, 'dist/build/mp-macle');
    const env = {
      ...process.env,
      UNI_PLATFORM: 'mp-weixin',
      UNI_CUSTOM_PLATFORM: 'mp-macle',
      UNI_OUTPUT_DIR: outputDir,
      NODE_ENV: 'production',
    };
    outputChannel.show(true);
    outputChannel.appendLine(`Starting release build in ${preferredRoot}`);
    const child = spawn(cli.command, [...cli.argsPrefix, 'build', '-p', 'mp-weixin'], {
      cwd: preferredRoot,
      env,
      shell: cli.shell,
    });
    buildProcess = child;
    child.stdout?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
    child.stderr?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
    child.on('exit', (code) => {
      if (buildProcess === child) buildProcess = undefined;
      outputChannel.appendLine(`uni CLI exited with code ${code ?? 0}`);
      if (code === 0) {
        void vscode.window.showInformationMessage(`Build succeeded: ${outputDir}`);
      } else {
        void vscode.window.showErrorMessage(`Build failed (exit code ${code}).`);
      }
    });
  }
}

function startTaroDevBuild(
  preferredRoot: string,
  preview: boolean,
  context: vscode.ExtensionContext
): void {
  const taroOut = outputDirectory(preferredRoot);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  outputChannel.show(true);
  outputChannel.appendLine(`Starting Taro Macle build in ${preferredRoot}`);
  outputChannel.appendLine(`Output: ${taroOut}`);

  if (preview) {
    startCompiledOutputWatcher(preferredRoot, taroOut, context, true);
  }

  const child = spawn(npmCmd, ['run', 'dev:macle'], {
    cwd: preferredRoot,
    env: { ...process.env, NODE_ENV: 'development' },
    shell: process.platform === 'win32',
  });
  buildProcess = child;
  child.stdout?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
  child.stderr?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
  child.on('error', (error) => {
    if (buildProcess === child) buildProcess = undefined;
    outputChannel.appendLine(`Could not start Taro build: ${error.message}`);
    void vscode.window.showErrorMessage(`Could not start Taro build: ${error.message}`);
  });
  child.on('exit', (code) => {
    outputChannel.appendLine(`Taro CLI exited with code ${code ?? 0}`);
    if (buildProcess === child) buildProcess = undefined;
  });
}

async function resolveUniAppProjectForBuild(
  preferredRoot: string,
  context: vscode.ExtensionContext
): Promise<{ root: string; cli: NonNullable<ReturnType<typeof resolveUniCli>> } | undefined> {
  const workspaceRoots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [];
  const savedRoot = context.workspaceState.get<string>('macle.uniAppProjectRoot');
  const candidateRoots = [
    preferredRoot,
    ...(savedRoot ? [savedRoot] : []),
    ...workspaceRoots.filter((root) => path.resolve(root) !== path.resolve(preferredRoot)),
  ];
  const uniqueRoots = [...new Set(candidateRoots.map((root) => path.resolve(root)))];
  const projectCandidates = uniqueRoots.flatMap((root) => {
    const cli = resolveUniCli(root);
    return cli ? [{ root, cli }] : [];
  });
  let project = projectCandidates.find(
    (candidate) => path.resolve(candidate.root) === path.resolve(preferredRoot)
  );
  if (!project && projectCandidates.length === 1) project = projectCandidates[0];
  if (!project && projectCandidates.length > 1) {
    const selected = await vscode.window.showQuickPick(
      projectCandidates.map((candidate) => ({
        label: path.basename(candidate.root),
        description: candidate.root,
        candidate,
      })),
      { placeHolder: 'Choose the uni-app project to build for Macle' }
    );
    project = selected?.candidate;
  }
  if (project) return project;

  const expectedCommand = path.join(
    preferredRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'uni.cmd' : 'uni'
  );
  const choice = await vscode.window.showErrorMessage(
    `No uni-app CLI was found for "${preferredRoot}". Open the uni-app application folder (not the plugin repository) and install its dependencies. Expected a local CLI at "${expectedCommand}" or @dcloudio/vite-plugin-uni in the app's dependency tree.`,
    'Select uni-app Folder'
  );
  if (choice !== 'Select uni-app Folder') return undefined;
  return selectUniAppProject();
}

async function startBuild(
  preview: boolean,
  context: vscode.ExtensionContext
): Promise<void> {
  const preferredRoot = projectRoot();
  if (!preferredRoot) {
    void vscode.window.showErrorMessage('Open a project folder before compiling for Macle.');
    return;
  }
  if (buildProcess && buildProcess.exitCode === null) {
    void vscode.window.showInformationMessage('A Macle development build is already running.');
    return;
  }

  const framework = detectProjectFramework(preferredRoot);
  if (framework === 'pure-macle') {
    await compilePureMacle(preferredRoot, preview, context);
    return;
  }

  if (framework === 'taro-react') {
    startTaroDevBuild(preferredRoot, preview, context);
    return;
  }

  const project = await resolveUniAppProjectForBuild(preferredRoot, context);
  if (!project) return;
  const { root, cli } = project;
  await context.workspaceState.update('macle.uniAppProjectRoot', root);
  const configPath = configureProject(root);
  if (!configPath) return;
  autoConfigureMauiIfNeeded(root, context, logger);

  const mode = 'dev';
  const outputDir = path.resolve(root, `dist/${mode}/mp-macle`);
  const before = await outputSignature(outputDir);
  const env = {
    ...process.env,
    UNI_PLATFORM: 'mp-weixin',
    UNI_CUSTOM_PLATFORM: 'mp-macle',
    UNI_OUTPUT_DIR: outputDir,
    UNI_MACLE_SOURCE_MAPS: 'true',
    NODE_ENV: 'development',
  };
  const args = ['-p', 'mp-weixin'];
  outputChannel.show(true);
  outputChannel.appendLine(`Starting Macle build in ${root}`);
  outputChannel.appendLine(`Output: ${outputDir}`);
  const child = spawn(cli.command, [...cli.argsPrefix, ...args], {
    cwd: root,
    env,
    shell: cli.shell,
  });
  buildProcess = child;
  let spawnFailed = false;
  child.stdout?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
  child.stderr?.on('data', (data: Buffer) => outputChannel.append(data.toString()));
  child.on('error', (error) => {
    spawnFailed = true;
    if (buildProcess === child) buildProcess = undefined;
    outputChannel.appendLine(`Could not start uni CLI: ${error.message}`);
    void vscode.window.showErrorMessage(`Could not start the uni CLI: ${error.message}`);
  });
  child.on('exit', (code) => {
    outputChannel.appendLine(`uni CLI exited with code ${code ?? 0}`);
    if (buildProcess === child) buildProcess = undefined;
    if (code !== null && code !== 0) {
      void vscode.window.showErrorMessage(`Macle development build failed (exit code ${code}).`);
    }
  });

  void vscode.window.showInformationMessage('Macle development build started.');
  if (!preview) return;

  const changed = await waitForOutputChange(outputDir, before, child, () => spawnFailed);
  if (!changed) {
    void vscode.window.showErrorMessage(
      'The Macle output did not change before the build timed out or failed. Check the Macle uni-app output channel.'
    );
    return;
  }

  autoConfigureMauiIfNeeded(root, context, logger);

  const { compileRoot, compileApp, debugApp } = getMacleTargetPaths(root);
  const compiled = await runMacleCompilerOnce(outputDir, compileApp, context);
  if (!compiled) {
    void vscode.window.showErrorMessage(
      'Macle compiler failed to bundle the compiled miniapp. Check the Macle uni-app output channel.'
    );
    return;
  }
  syncCompiledAppToComposeDebug(compileApp, debugApp, logger);
  await openMacleSimulator(compileRoot, context);
  startCompiledOutputWatcher(root, outputDir, context, false);
}

function outputDirectory(root: string): string {
  if (detectProjectFramework(root) === 'taro-react') {
    return path.resolve(root, 'dist');
  }
  return path.resolve(root, 'dist/dev/mp-macle');
}

export function activate(context: vscode.ExtensionContext): void {
  try {
    outputChannel.appendLine('=== Macle extension activating ===');

    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('macle.toolkit.configFile')) {
          resetToolkitConfigCache();
          resetToolkitInstallCache();
        }
      })
    );

    outputChannel.appendLine('Registering macle.showWelcomePage command...');

    // Register the welcome page command immediately so it appears in the Command Palette.
    const showWelcome = vscode.commands.registerCommand('macle.showWelcomePage', async () => {
      outputChannel.appendLine('macle.showWelcomePage command invoked.');
      try {
        await showWelcomePage(context, async () => {
          outputChannel.appendLine('Welcome page download callback starting...');
          await ensureToolkitInstalled(context, logger, notifier);
          outputChannel.appendLine('Welcome page download callback complete.');
        }, true);
      } catch (error) {
        outputChannel.appendLine(`Welcome page error: ${String(error)}`);
        await offerToolkitRecovery(context, error, logger, notifier);
      }
    });
    context.subscriptions.push(showWelcome);
    outputChannel.appendLine('macle.showWelcomePage command registered.');

    // Auto-show welcome page only on first install, extension update, or missing compiler/setup issue.
    setTimeout(async () => {
      void autoSyncAvailableSimulators(context, logger);
      const currentVersion = String(context.extension.packageJSON?.version ?? '1.0.0');
      const lastVersion = context.globalState.get<string>('macle.lastVersion');
      const alreadyShown = context.globalState.get<boolean>('macle.welcomeShown');
      const userSkipped = context.globalState.get<boolean>('macle.welcomeSkipped');
      const hasCompiler = Boolean(resolveMacleCompiler(context));
      const isFirstTime = !alreadyShown;
      const isUpdate = lastVersion !== currentVersion;
      const hasIssue = !hasCompiler && !userSkipped;

      if (!isFirstTime && !isUpdate && !hasIssue) {
        outputChannel.appendLine('Skipping welcome page auto-show (already configured and up to date).');
        return;
      }

      outputChannel.appendLine(
        `setTimeout: showing welcome page (firstTime=${isFirstTime}, update=${isUpdate}, issue=${hasIssue})...`
      );
      try {
        await context.globalState.update('macle.lastVersion', currentVersion);
        await showWelcomePage(
          context,
          async () => {
            outputChannel.appendLine('Welcome page auto-show download callback starting...');
            await ensureToolkitInstalled(context, logger, notifier);
            outputChannel.appendLine('Welcome page auto-show download callback complete.');
          },
          true
        );
      } catch (error) {
        outputChannel.appendLine(`Welcome page auto-show error: ${String(error)}`);
        await offerToolkitRecovery(context, error, logger, notifier);
      }
    }, 1000);

    context.subscriptions.push(
      vscode.window.registerTreeDataProvider('macle.tools', new MacleActivityProvider())
    );

    const diagnosticCollection = vscode.languages.createDiagnosticCollection('macle');
    const diagnosticsFor = (document: vscode.TextDocument): void =>
      updateDiagnostics(document, diagnosticCollection);
    for (const document of vscode.workspace.textDocuments) diagnosticsFor(document);

    context.subscriptions.push(
      diagnosticCollection,
      vscode.workspace.onDidOpenTextDocument(diagnosticsFor),
      vscode.workspace.onDidChangeTextDocument((event) => diagnosticsFor(event.document)),
      vscode.languages.registerCodeActionsProvider(
        [
          { language: 'vue' },
          { language: 'javascript' },
          { language: 'javascriptreact' },
          { language: 'typescript' },
          { language: 'typescriptreact' },
        ],
        codeActionProvider(),
        { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
      ),
      vscode.languages.registerCompletionItemProvider(
        { language: 'vue' },
        componentCompletionProvider(),
        '<',
        '-',
        ' '
      )
    );

    const decorations = createConditionalDecorations(context);
    const updateDecorations = (editor: vscode.TextEditor): void => decorations.update(editor);
    for (const editor of vscode.window.visibleTextEditors) updateDecorations(editor);
    context.subscriptions.push(
      vscode.window.onDidChangeVisibleTextEditors((editors) => {
        for (const editor of editors) updateDecorations(editor);
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        for (const editor of vscode.window.visibleTextEditors) {
          if (editor.document === event.document) updateDecorations(editor);
        }
      })
    );

    const compileAndPreview = vscode.commands.registerCommand('macle.compileAndPreview', () =>
      startBuild(true, context)
    );
    const buildAndRun = vscode.commands.registerCommand('macle.buildAndRun', () =>
      startBuild(true, context)
    );
    const compileDev = vscode.commands.registerCommand('macle.compileDev', () =>
      startBuild(false, context)
    );
    const compileRelease = vscode.commands.registerCommand('macle.compileRelease', () =>
      compileReleaseBuild(context)
    );
    const openReport = vscode.commands.registerCommand('macle.openCompatibilityReport', async () => {
      const root = projectRoot();
      if (!root) {
        void vscode.window.showErrorMessage('Open a uni-app project folder first.');
        return;
      }
      await openCompatibilityReport(context, root, outputDirectory(root));
    });
    const setupMaui = vscode.commands.registerCommand('macle.configureMauiLibrary', () =>
      configureMauiLibrary(context, projectRoot)
    );
    const createProject = vscode.commands.registerCommand('macle.createProject', () =>
      createMacleProject()
    );
    const configureProjectRunAndDebug = vscode.commands.registerCommand(
      'macle.configureRunAndDebug',
      () => configureRunAndDebug()
    );
    const openWebSimulatorCommand = vscode.commands.registerCommand('macle.openWebSimulator', async () => {
      const root = projectRoot();
      if (!root) {
        void vscode.window.showErrorMessage('Open a project folder first.');
        return;
      }
      const targetPaths = getMacleTargetPaths(root);
      const outputDir = fs.existsSync(targetPaths.debugApp)
        ? targetPaths.debugApp
        : outputDirectory(root);
      await openWebSimulator(outputDir, context, simulatorHost);
    });
    const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 20);
    statusBar.text = '$(play) Macle Preview';
    statusBar.tooltip = 'Build Pure Macle or uni-app and open in Macle Simulator';
    statusBar.command = 'macle.compileAndPreview';
    statusBarItem = statusBar;
    if (vscode.workspace.workspaceFolders?.length) statusBar.show();

    const startWatcherCommand = vscode.commands.registerCommand('macle.startWatcher', () => {
      const root = projectRoot();
      if (!root) {
        void vscode.window.showErrorMessage('Open a project folder first.');
        return;
      }
      startPureMacleWatcher(root, context);
      void vscode.window.showInformationMessage(`Pure Macle file watcher active for ${root}`);
    });

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (ensureUniMaclePluginInjected(folder.uri.fsPath)) {
        outputChannel.appendLine(`Ensured Macle Vite plugin is injected in ${folder.uri.fsPath}`);
      }
    }

    const initialRoot = findMacleProjectRoot();
    if (initialRoot && detectProjectFramework(initialRoot) !== 'pure-macle') {
      startCompiledOutputWatcher(initialRoot, outputDirectory(initialRoot), context, false);
    }

    const debugSessionListener = vscode.debug.onDidStartDebugSession((session) => {
      if (!session.name.includes('Macle')) return;
      if (session.type === 'pwa-chrome') return;
      const sessionCwd =
        typeof session.configuration?.cwd === 'string' && fs.existsSync(session.configuration.cwd)
          ? session.configuration.cwd
          : undefined;
      const root =
        (sessionCwd ? findMacleProjectRoot(sessionCwd) ?? sessionCwd : undefined) ??
        (session.workspaceFolder ? findMacleProjectRoot(session.workspaceFolder.uri.fsPath) : undefined) ??
        projectRoot();
      if (root) {
        ensureUniMaclePluginInjected(root);
        if (detectProjectFramework(root) === 'pure-macle') {
          startPureMacleWatcher(root, context);
        } else {
          startCompiledOutputWatcher(root, outputDirectory(root), context, true);
        }
      }
    });

    const taskListener = vscode.tasks.onDidStartTask((event) => {
      if (event.execution.task.name.includes('Macle')) {
        const root = projectRoot();
        if (root) {
          ensureUniMaclePluginInjected(root);
        }
      }
    });

    context.subscriptions.push(
      showWelcome,
      compileAndPreview,
      buildAndRun,
      compileDev,
      compileRelease,
      openWebSimulatorCommand,
      startWatcherCommand,
      debugSessionListener,
      taskListener,
      openReport,
      setupMaui,
      createProject,
      configureProjectRunAndDebug,
      statusBar,
      vscode.workspace.onDidChangeWorkspaceFolders((event) => {
        if (vscode.workspace.workspaceFolders?.length) statusBar.show();
        else statusBar.hide();
        for (const added of event.added) {
          ensureUniMaclePluginInjected(added.uri.fsPath);
        }
      })
    );
  } catch (error) {
    outputChannel.appendLine(`Macle extension activation failed: ${String(error)}`);
    void vscode.window.showErrorMessage(`Macle extension activation failed: ${String(error)}`);
  }
}

export function deactivate(): void {
  if (pureMacleWatcher) {
    pureMacleWatcher.dispose();
    pureMacleWatcher = undefined;
  }
  if (pureMacleRebuildTimer) {
    clearTimeout(pureMacleRebuildTimer);
    pureMacleRebuildTimer = undefined;
  }
  if (buildProcess && buildProcess.exitCode === null) buildProcess.kill();
  if (simulatorProcess && simulatorProcess.exitCode === null) simulatorProcess.kill();
  outputChannel.dispose();
}
