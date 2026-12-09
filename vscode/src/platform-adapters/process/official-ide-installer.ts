import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { expandUserPath, loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger } from '../ports';
import { resolveLinuxSimulatorEntry } from '../simulator/linux-and-web';
import {
  findOfficialExtensionPath,
  syncSimulatorToOfficialExtension,
  syncToolkitRootPlatformSimulator,
} from '../simulator/official-sync';

async function findFileWithExtension(root: string, extension: string): Promise<string | undefined> {
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop()!;
    let entries;
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isFile() && entry.name.toLowerCase().endsWith(extension)) {
        return fullPath;
      }
      if (entry.isDirectory()) pending.push(fullPath);
    }
  }
  return undefined;
}

async function waitForExtensionVisible(extensionId: string, timeoutMs = 10000): Promise<boolean> {
  if (vscode.extensions.getExtension(extensionId)) return true;
  const deadline = Date.now() + timeoutMs;
  return await new Promise<boolean>((resolve) => {
    const timer = setInterval(() => {
      if (vscode.extensions.getExtension(extensionId)) {
        cleanup();
        resolve(true);
      } else if (Date.now() > deadline) {
        cleanup();
        resolve(false);
      }
    }, 500);
    const subscription = vscode.extensions.onDidChange(() => {
      if (vscode.extensions.getExtension(extensionId)) {
        cleanup();
        resolve(true);
      }
    });
    const cleanup = () => {
      clearInterval(timer);
      subscription.dispose();
    };
  });
}

export async function installOfficialIdeExtension(
  context: vscode.ExtensionContext,
  ideDirectory: string,
  logger: Logger
): Promise<boolean> {
  const config = loadToolkitConfig(context);
  const officialExtensionId = config.officialExtension.id;

  const installOfficial = async (target: string | vscode.Uri, label: string): Promise<boolean> => {
    await vscode.commands.executeCommand('workbench.extensions.installExtension', target);
    const visible = await waitForExtensionVisible(officialExtensionId);
    if (visible) {
      logger.appendLine(`Installed official Macle extension ${officialExtensionId} ${label}.`);
    } else {
      logger.appendLine(
        `Install command ${label} completed; ${officialExtensionId} is not visible in this session yet. A window reload will activate it.`
      );
    }
    return true;
  };

  if (vscode.extensions.getExtension(officialExtensionId)) {
    logger.appendLine(`Official Macle extension ${officialExtensionId} is already installed.`);
    return true;
  }

  logger.appendLine(`Trying to install ${officialExtensionId} from the marketplace...`);
  try {
    if (await installOfficial(officialExtensionId, 'from the marketplace')) return true;
  } catch (error) {
    logger.appendLine(`Marketplace install of ${officialExtensionId} failed: ${String(error)}`);
  }

  const vsixPath = await findFileWithExtension(ideDirectory, '.vsix');
  if (vsixPath) {
    logger.appendLine(`Trying to install the official Macle extension from ${vsixPath}...`);
    try {
      if (await installOfficial(vscode.Uri.file(vsixPath), 'from the toolkit')) return true;
    } catch (error) {
      logger.appendLine(`Toolkit VSIX install of ${officialExtensionId} failed: ${String(error)}`);
    }
  } else {
    logger.appendLine(`No .vsix package found in ${ideDirectory}.`);
  }

  if (vsixPath) {
    const choice = await vscode.window.showErrorMessage(
      `Could not install the official Macle extension (${officialExtensionId}) automatically. ` +
        `Install it manually with the command "Extensions: Install from VSIX..." and select: ${vsixPath}`,
      'Copy VSIX Path',
      'Open Extensions View'
    );
    if (choice === 'Copy VSIX Path') {
      await vscode.env.clipboard.writeText(vsixPath);
      void vscode.window.showInformationMessage(`VSIX path copied: ${vsixPath}`);
    } else if (choice === 'Open Extensions View') {
      await vscode.commands.executeCommand('workbench.view.extensions');
    }
  } else {
    void vscode.window.showErrorMessage(
      `Could not install the official Macle extension (${officialExtensionId}), and no .vsix was found in the toolkit IDE archive at ${ideDirectory}.`
    );
  }
  return false;
}

export async function autoSyncAvailableSimulators(
  context: vscode.ExtensionContext,
  logger: Logger
): Promise<void> {
  if (!findOfficialExtensionPath(context)) return;

  const config = loadToolkitConfig(context);
  const platform = process.platform;

  if (platform === 'linux') {
    const sim = await resolveLinuxSimulatorEntry(context);
    if (sim) await syncSimulatorToOfficialExtension(context, 'linux', sim.dir, logger);
    return;
  }

  if (platform !== 'darwin' && platform !== 'win32') return;

  const storageRoot = context.globalStorageUri.fsPath;
  const localSetting = vscode.workspace.getConfiguration('macle.toolkit').get<string>('localPath', '').trim();
  const localState = context.globalState.get<string>('macle.toolkit.localPath') || '';
  const candidateRoots = [
    localSetting ? expandUserPath(localSetting) : '',
    localState ? expandUserPath(localState) : '',
    path.join(os.homedir(), 'macle', 'DevToolkit_26.6.0'),
    path.join(os.homedir(), 'macle', 'DevToolkit_25.9.0'),
    path.join(storageRoot, config.toolkit.storageFolder, config.toolkit.version),
  ].filter(Boolean);

  for (const tkRoot of candidateRoots) {
    if (!fs.existsSync(tkRoot)) continue;
    if (await syncToolkitRootPlatformSimulator(context, config, platform, tkRoot, logger)) return;
  }
}
