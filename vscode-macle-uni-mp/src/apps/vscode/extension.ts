import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { createNodeProcessRunner, createVscodeLogger, createVscodeNotifier } from '../../platform-adapters/process/vscode-ports';
import { type ProcessHandle } from '../../platform-adapters/ports';
import { BuildCoordinator } from '../../platform-adapters/process/build-coordinator';
import { findMacleRootUpwards, isMacleAppRoot } from '../../platform-adapters/fs/output-watcher-utils';
import { createFrameworkBuildStrategies, compilePureMacle, type StrategyDependencies } from '../../platform-adapters/process/strategies';
import {
  disposeWatchers,
  startCompiledOutputWatcher,
  startPureMacleWatcher,
  type WatcherHost,
} from '../../platform-adapters/fs/watchers';
import { openWebSimulator, type SimulatorHost } from '../../platform-adapters/simulator/linux-and-web';
import {
  autoSyncAvailableSimulators,
  ensureToolkitInstalled,
  offerToolkitRecovery,
  resetToolkitInstallCache,
} from '../../platform-adapters/process/installer';
import { codeActionProvider, updateDiagnostics } from './diagnostics';
import { componentCompletionProvider } from './completions';
import { createConditionalDecorations } from './decorations';
import { openCompatibilityReport } from './report';
import { configureMauiLibrary } from '../../platform-adapters/fs/maui-configurator';
import { MacleActivityProvider } from './activity';
import {
  configureRunAndDebug,
  createMacleProject,
  detectProjectFramework,
  ensureUniMaclePluginInjected,
} from '../../platform-adapters/fs/project';
import { getMacleTargetPaths, resetToolkitConfigCache, resolveMacleCompiler } from '../../platform-adapters/fs/compiler-cli';
import { showWelcomePage } from './welcome';

const outputChannel = vscode.window.createOutputChannel('Macle uni-app');
const logger = createVscodeLogger(outputChannel);
const notifier = createVscodeNotifier();
const processRunner = createNodeProcessRunner();

let simulatorProcess: ProcessHandle | undefined;
let statusBarItem: vscode.StatusBarItem | undefined;
let activeCoordinator: BuildCoordinator | undefined;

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

function createBuildOrchestration(context: vscode.ExtensionContext): {
  coordinator: BuildCoordinator;
  watcherHost: WatcherHost;
} {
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
    setStatusBarWatchState: updateStatusBarWatchState,
    compilePureMacleWatch: (root) => compilePureMacle(root, false, strategyDeps, true),
  };
  return { coordinator, watcherHost };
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

    const { coordinator, watcherHost } = createBuildOrchestration(context);
    activeCoordinator = coordinator;

    const runDevBuild = async (preview: boolean): Promise<void> => {
      const root = projectRoot();
      if (!root) {
        void vscode.window.showErrorMessage('Open a project folder before compiling for Macle.');
        return;
      }
      await coordinator.startDevBuild(detectProjectFramework(root), { root, preview });
    };

    const runReleaseBuild = async (): Promise<void> => {
      const root = projectRoot();
      if (!root) {
        void vscode.window.showErrorMessage('Open a project folder before compiling for Macle.');
        return;
      }
      await coordinator.startReleaseBuild(detectProjectFramework(root), root);
    };

    const compileAndPreview = vscode.commands.registerCommand('macle.compileAndPreview', () =>
      runDevBuild(true)
    );
    const buildAndRun = vscode.commands.registerCommand('macle.buildAndRun', () =>
      runDevBuild(true)
    );
    const compileDev = vscode.commands.registerCommand('macle.compileDev', () =>
      runDevBuild(false)
    );
    const compileRelease = vscode.commands.registerCommand('macle.compileRelease', () =>
      runReleaseBuild()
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
      startPureMacleWatcher(root, context, watcherHost);
      void vscode.window.showInformationMessage(`Pure Macle file watcher active for ${root}`);
    });

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (ensureUniMaclePluginInjected(folder.uri.fsPath)) {
        outputChannel.appendLine(`Ensured Macle Vite plugin is injected in ${folder.uri.fsPath}`);
      }
    }

    const initialRoot = findMacleProjectRoot();
    if (initialRoot && detectProjectFramework(initialRoot) !== 'pure-macle') {
      startCompiledOutputWatcher(initialRoot, outputDirectory(initialRoot), context, watcherHost, false);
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
          startPureMacleWatcher(root, context, watcherHost);
        } else {
          startCompiledOutputWatcher(root, outputDirectory(root), context, watcherHost, true);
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
  disposeWatchers();
  activeCoordinator?.stopActive();
  if (simulatorProcess && simulatorProcess.exitCode === null) simulatorProcess.kill();
  outputChannel.dispose();
}
