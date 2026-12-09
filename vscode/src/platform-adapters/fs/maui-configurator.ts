import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { expandUserPath, loadToolkitConfig } from './compiler-cli';
import { createMauiLibraryPlan, installMauiLibrary } from './maui-library';
import type { Logger } from '../ports';

function collectMauiDistFromBase(base: string, uiFolder: string, candidates: string[]): void {
  candidates.push(path.join(base, uiFolder, 'dist'), path.join(base, 'dist'));
  try {
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (entry.isDirectory() && /devsuite_ui/i.test(entry.name)) {
        candidates.push(path.join(base, entry.name, 'dist'));
      }
    }
  } catch {
    // ignore unreadable localPath
  }
}

export function resolveToolkitMauiDist(context: vscode.ExtensionContext): string | undefined {
  const config = loadToolkitConfig(context);
  const candidates: string[] = [];

  const configuredLocalPath = vscode.workspace
    .getConfiguration('macle.toolkit')
    .get<string>('localPath', '')
    .trim();
  const savedLocalPath = context.globalState.get<string>('macle.toolkit.localPath')?.trim();
  for (const rawBase of [configuredLocalPath, savedLocalPath]) {
    if (rawBase) collectMauiDistFromBase(expandUserPath(rawBase), config.toolkit.uiFolder, candidates);
  }

  const storageToolkitRoot = path.join(
    context.globalStorageUri.fsPath,
    config.toolkit.storageFolder,
    config.toolkit.version
  );
  candidates.push(path.join(storageToolkitRoot, config.toolkit.uiFolder, 'dist'));
  candidates.push(path.join(storageToolkitRoot, config.toolkit.contentsFolder, config.toolkit.uiFolder, 'dist'));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }
  return undefined;
}

export function autoConfigureMauiIfNeeded(
  root: string,
  context: vscode.ExtensionContext,
  logger: Logger
): void {
  const toolkitDist = resolveToolkitMauiDist(context);
  if (!toolkitDist) return;

  const targetFolder = vscode.workspace
    .getConfiguration('macle.maui')
    .get<string>('targetFolder', 'maui-components');

  try {
    const plan = createMauiLibraryPlan(root, toolkitDist, targetFolder);
    if (plan.updates.length === 0) return;

    const result = installMauiLibrary(root, toolkitDist, targetFolder);
    if (result.copiedFiles > 0 || result.configuredPages > 0) {
      logger.appendLine(
        `[MAUI] Auto-configured MAUI library from ${toolkitDist}: copied ${result.copiedFiles} file(s), configured ${result.configuredPages} page(s).`
      );
    }
  } catch {
    // Non-fatal during automatic pre-build check
  }
}

export async function configureMauiLibrary(
  context: vscode.ExtensionContext,
  resolveProjectRoot: () => string | undefined
): Promise<void> {
  const root = resolveProjectRoot();
  if (!root) {
    void vscode.window.showErrorMessage(
      'Open a Macle or uni-app project folder before configuring the MAUI library.'
    );
    return;
  }

  let libraryFolder = resolveToolkitMauiDist(context);
  if (!libraryFolder) {
    const lastLibraryFolder = context.workspaceState.get<string>('macle.maui.libraryFolder');
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri: lastLibraryFolder ? vscode.Uri.file(lastLibraryFolder) : undefined,
      openLabel: 'Select MAUI library folder',
      title: 'Select a MAUI library folder containing dist/',
    });
    if (!selected?.[0]) return;
    libraryFolder = selected[0].fsPath;
  }

  const targetFolder = vscode.workspace
    .getConfiguration('macle.maui')
    .get<string>('targetFolder', 'maui-components');

  try {
    const result = installMauiLibrary(root, libraryFolder, targetFolder);
    await context.workspaceState.update('macle.maui.libraryFolder', libraryFolder);

    const summary = [
      `Copied ${result.copiedFiles} file(s).`,
      `Configured ${result.configuredPages} page(s).`,
      result.skippedConflicts > 0
        ? `${result.skippedConflicts} existing file conflict(s) were left unchanged.`
        : '',
      result.skippedSymlinks > 0 ? `${result.skippedSymlinks} symbolic link(s) were skipped.` : '',
      result.registrationConflicts.length > 0
        ? `Existing registrations were kept for: ${result.registrationConflicts.join(', ')}.`
        : '',
    ]
      .filter(Boolean)
      .join(' ');

    if (
      result.missingEntries.length > 0 ||
      result.skippedConflicts > 0 ||
      result.registrationConflicts.length > 0
    ) {
      const missing =
        result.missingEntries.length > 0
          ? ` Could not register component entries: ${result.missingEntries.join(', ')}.`
          : '';
      void vscode.window.showWarningMessage(`${summary}${missing}`);
    } else {
      void vscode.window.showInformationMessage(summary);
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not configure the MAUI library: ${String(error)}`);
  }
}
