import fs from 'node:fs';
import * as vscode from 'vscode';
import { resetToolkitConfigCache } from '../../platform-adapters/fs/compiler-cli';
import { detectProjectFramework, ensureUniMaclePluginInjected } from '../../platform-adapters/fs/project';
import { startCompiledOutputWatcher, startPureMacleWatcher } from '../../platform-adapters/fs/watchers';
import { resetToolkitInstallCache } from '../../platform-adapters/process/installer';
import type { ExtensionContainer } from './composition';
import type { StatusBarController } from './status-bar';

export function registerWorkspaceWatchers(
  context: vscode.ExtensionContext,
  container: ExtensionContainer,
  statusBar: StatusBarController
): vscode.Disposable[] {
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    if (ensureUniMaclePluginInjected(folder.uri.fsPath)) {
      container.logger.info(`Ensured Macle Vite plugin is injected in ${folder.uri.fsPath}`);
    }
  }

  const initialRoot = container.findMacleProjectRoot();
  if (initialRoot && detectProjectFramework(initialRoot) !== 'pure-macle') {
    startCompiledOutputWatcher(
      initialRoot,
      container.outputDirectory(initialRoot),
      context,
      container.watcherHost,
      false
    );
  }

  const debugSessionListener = vscode.debug.onDidStartDebugSession((session) => {
    if (!session.name.includes('Macle') || session.type === 'pwa-chrome') return;
    const sessionCwd =
      typeof session.configuration?.cwd === 'string' && fs.existsSync(session.configuration.cwd)
        ? session.configuration.cwd
        : undefined;
    const root =
      (sessionCwd ? container.findMacleProjectRoot(sessionCwd) ?? sessionCwd : undefined) ??
      (session.workspaceFolder ? container.findMacleProjectRoot(session.workspaceFolder.uri.fsPath) : undefined) ??
      container.projectRoot();
    if (!root) return;

    ensureUniMaclePluginInjected(root);
    if (detectProjectFramework(root) === 'pure-macle') {
      startPureMacleWatcher(root, context, container.watcherHost);
    } else {
      startCompiledOutputWatcher(root, container.outputDirectory(root), context, container.watcherHost, true);
    }
  });

  const taskListener = vscode.tasks.onDidStartTask((event) => {
    if (!event.execution.task.name.includes('Macle')) return;
    const root = container.projectRoot();
    if (root) ensureUniMaclePluginInjected(root);
  });

  const configListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('macle.toolkit.configFile')) {
      resetToolkitConfigCache();
      resetToolkitInstallCache();
    }
  });

  const foldersListener = vscode.workspace.onDidChangeWorkspaceFolders((event) => {
    statusBar.syncVisibility();
    for (const added of event.added) {
      ensureUniMaclePluginInjected(added.uri.fsPath);
    }
  });

  return [debugSessionListener, taskListener, configListener, foldersListener];
}
