import fs from 'node:fs';
import * as vscode from 'vscode';
import { getMacleTargetPaths, resolveMacleCompiler } from '../../platform-adapters/fs/compiler-cli';
import { configureMauiLibrary } from '../../platform-adapters/fs/maui-configurator';
import {
  configureRunAndDebug,
  createMacleProject,
  detectProjectFramework,
  restoreProjectViteConfig,
} from '../../platform-adapters/fs/project';
import { startPureMacleWatcher } from '../../platform-adapters/fs/watchers';
import {
  autoSyncAvailableSimulators,
  ensureToolkitInstalled,
  offerToolkitRecovery,
} from '../../platform-adapters/process/installer';
import { openWebSimulator } from '../../platform-adapters/simulator/linux-and-web';
import { MacleActivityProvider } from './activity';
import { componentCompletionProvider } from './completions';
import type { ExtensionContainer } from './composition';
import { createConditionalDecorations } from './decorations';
import { codeActionProvider, updateDiagnostics } from './diagnostics';
import { openCompatibilityReport } from './report';
import { showWelcomePage } from './welcome';

export { registerWorkspaceWatchers } from './workspace-watchers';

async function openWelcomeWithToolkitInstaller(
  context: vscode.ExtensionContext,
  container: ExtensionContainer
): Promise<void> {
  try {
    await showWelcomePage(
      context,
      async () => {
        container.logger.info('Welcome page download callback starting...');
        await ensureToolkitInstalled(context, container.logger, container.notifier);
        container.logger.info('Welcome page download callback complete.');
      },
      true
    );
  } catch (error) {
    container.logger.error('Welcome page error', error);
    await offerToolkitRecovery(context, error, container.logger, container.notifier);
  }
}

export function scheduleWelcomeAutoShow(
  context: vscode.ExtensionContext,
  container: ExtensionContainer
): void {
  setTimeout(async () => {
    void autoSyncAvailableSimulators(context, container.logger);
    const currentVersion = String(context.extension.packageJSON?.version ?? '1.0.0');
    const lastVersion = context.globalState.get<string>('macle.lastVersion');
    const alreadyShown = context.globalState.get<boolean>('macle.welcomeShown');
    const userSkipped = context.globalState.get<boolean>('macle.welcomeSkipped');
    const hasCompiler = Boolean(resolveMacleCompiler(context));
    const isFirstTime = !alreadyShown;
    const isUpdate = lastVersion !== currentVersion;
    const hasIssue = !hasCompiler && !userSkipped;

    if (!isFirstTime && !isUpdate && !hasIssue) {
      container.logger.debug('Skipping welcome page auto-show (already configured and up to date).');
      return;
    }

    container.logger.info(
      `Showing welcome page (firstTime=${isFirstTime}, update=${isUpdate}, issue=${hasIssue})...`
    );
    await context.globalState.update('macle.lastVersion', currentVersion);
    await openWelcomeWithToolkitInstaller(context, container);
  }, 1000);
}

export function registerLanguageFeatures(context: vscode.ExtensionContext): vscode.Disposable[] {
  const diagnosticCollection = vscode.languages.createDiagnosticCollection('macle');
  const diagnosticsFor = (document: vscode.TextDocument): void =>
    updateDiagnostics(document, diagnosticCollection);
  for (const document of vscode.workspace.textDocuments) diagnosticsFor(document);

  const decorations = createConditionalDecorations(context);
  const updateDecorations = (editor: vscode.TextEditor): void => decorations.update(editor);
  for (const editor of vscode.window.visibleTextEditors) updateDecorations(editor);

  return [
    vscode.window.registerTreeDataProvider('macle.tools', new MacleActivityProvider()),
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
    ),
    vscode.window.onDidChangeVisibleTextEditors((editors) => {
      for (const editor of editors) updateDecorations(editor);
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      for (const editor of vscode.window.visibleTextEditors) {
        if (editor.document === event.document) updateDecorations(editor);
      }
    }),
  ];
}

export function registerMacleCommands(
  context: vscode.ExtensionContext,
  container: ExtensionContainer
): vscode.Disposable[] {
  const requireRoot = async (message = 'Open a project folder before compiling for Macle.'): Promise<string | undefined> => {
    const root = container.projectRoot();
    if (!root) await container.notifier.error(message);
    return root;
  };

  const runDevBuild = async (preview: boolean): Promise<void> => {
    const root = await requireRoot();
    if (!root) return;
    await container.coordinator.startDevBuild(detectProjectFramework(root), { root, preview });
  };

  const runReleaseBuild = async (): Promise<void> => {
    const root = await requireRoot();
    if (!root) return;
    await container.coordinator.startReleaseBuild(detectProjectFramework(root), root);
  };

  return [
    vscode.commands.registerCommand('macle.showWelcomePage', () =>
      openWelcomeWithToolkitInstaller(context, container)
    ),
    vscode.commands.registerCommand('macle.compileAndPreview', () => runDevBuild(true)),
    vscode.commands.registerCommand('macle.buildAndRun', () => runDevBuild(true)),
    vscode.commands.registerCommand('macle.compileDev', () => runDevBuild(false)),
    vscode.commands.registerCommand('macle.compileRelease', () => runReleaseBuild()),
    vscode.commands.registerCommand('macle.openCompatibilityReport', async () => {
      const root = await requireRoot('Open a uni-app project folder first.');
      if (root) await openCompatibilityReport(context, root, container.outputDirectory(root));
    }),
    vscode.commands.registerCommand('macle.configureMauiLibrary', () =>
      configureMauiLibrary(context, container.projectRoot)
    ),
    vscode.commands.registerCommand('macle.createProject', () => createMacleProject()),
    vscode.commands.registerCommand('macle.configureRunAndDebug', () => configureRunAndDebug()),
    vscode.commands.registerCommand('macle.openWebSimulator', async () => {
      const root = await requireRoot('Open a project folder first.');
      if (!root) return;
      const targetPaths = getMacleTargetPaths(root);
      const outputDir = fs.existsSync(targetPaths.debugApp)
        ? targetPaths.debugApp
        : container.outputDirectory(root);
      await openWebSimulator(outputDir, context, container.simulatorHost);
    }),
    vscode.commands.registerCommand('macle.startWatcher', async () => {
      const root = await requireRoot('Open a project folder first.');
      if (!root) return;
      startPureMacleWatcher(root, context, container.watcherHost);
      await container.notifier.info(`Pure Macle file watcher active for ${root}`);
    }),
    vscode.commands.registerCommand('macle.restoreViteConfig', async () => {
      const root = await requireRoot('Open a project folder first.');
      if (!root) return;
      const restored = restoreProjectViteConfig(root);
      if (restored) {
        await container.notifier.info(`Restored ${restored} from its Macle backup.`);
      } else {
        await container.notifier.info('No Vite config backup was found to restore.');
      }
    }),
  ];
}
