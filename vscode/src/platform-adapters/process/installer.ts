import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { expandUserPath, loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger, Notifier } from '../ports';
import { downloadToolkitFile, extractZipIfNeeded, findNamedEntry, hasZipSignature } from './archive';
import { autoSyncAvailableSimulators, installOfficialIdeExtension } from './official-ide-installer';
import { installPlatformSimulator } from './simulator-installer';

export { autoSyncAvailableSimulators };

export interface ToolkitSetupResult {
  toolkitRoot: string;
  simulatorInstalled: boolean;
  officialExtensionInstalled: boolean;
}

let toolkitInstallPromise: Promise<ToolkitSetupResult> | undefined;

export function resetToolkitInstallCache(): void {
  toolkitInstallPromise = undefined;
}

async function prepareToolkit(
  context: vscode.ExtensionContext,
  logger: Logger,
  notifier: Notifier
): Promise<ToolkitSetupResult> {
  const config = loadToolkitConfig(context);
  const storagePath = context.globalStorageUri.fsPath;

  logger.appendLine('Preparing Macle DevToolkit...');
  logger.appendLine(`Global storage path: ${storagePath}`);

  const localPathSetting = vscode.workspace
    .getConfiguration('macle.toolkit')
    .get<string>('localPath', '')
    .trim();
  const localPathRaw = localPathSetting || context.globalState.get<string>('macle.toolkit.localPath') || '';
  const localPath = localPathRaw ? expandUserPath(localPathRaw) : '';
  if (localPath) {
    try {
      const stat = await fs.promises.stat(localPath);
      if (stat.isDirectory()) {
        logger.appendLine(`Using existing Macle toolkit at ${localPath}`);
        await autoSyncAvailableSimulators(context, logger);
        return { toolkitRoot: localPath, simulatorInstalled: false, officialExtensionInstalled: false };
      }
    } catch {
      // Fall through to download when the saved path is missing or invalid.
    }
  }

  const toolkitRoot = path.join(storagePath, config.toolkit.storageFolder, config.toolkit.version);
  const archivePath = path.join(storagePath, config.download.fileName);
  await fs.promises.mkdir(toolkitRoot, { recursive: true });
  let archiveIsPresent = false;
  try {
    const stat = await fs.promises.stat(archivePath);
    archiveIsPresent = stat.size > 0 && (await hasZipSignature(archivePath));
    if (archiveIsPresent) {
      logger.appendLine(`Toolkit archive already cached at ${archivePath} (${stat.size} bytes)`);
    } else if (stat && !(await hasZipSignature(archivePath))) {
      logger.appendLine(
        `Toolkit archive at ${archivePath} (${stat.size} bytes) is not a valid ZIP file — deleting and re-downloading.`
      );
      await fs.promises.rm(archivePath, { force: true });
    }
  } catch {
    logger.appendLine(`Toolkit archive not found at ${archivePath} — will download.`);
  }

  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Setting up Macle DevToolkit',
      cancellable: true,
    },
    async (progress, token) => {
      let officialExtensionInstalled = false;
      logger.appendLine('Starting toolkit setup with progress reporter.');
      if (!archiveIsPresent) {
        const temporaryArchive = `${archivePath}.download`;
        progress.report({ message: 'Downloading toolkit' });
        try {
          logger.appendLine(`Downloading toolkit from ${config.download.url}...`);
          await downloadToolkitFile(
            new URL(config.download.url),
            temporaryArchive,
            progress,
            { received: 0, reportedPercent: 0 },
            logger,
            notifier,
            0,
            token
          );
          await fs.promises.rename(temporaryArchive, archivePath);
          logger.appendLine(`Downloaded Macle DevToolkit to ${archivePath}`);
        } catch (error) {
          if (token.isCancellationRequested) {
            logger.appendLine('Download cancelled by user. Partial file kept for resume.');
            throw new Error('Download cancelled by user.', { cause: error });
          }
          logger.appendLine(`Download failed: ${String(error)}`);
          throw error;
        }
      }

      if (token.isCancellationRequested) {
        logger.appendLine('Setup cancelled by user.');
        throw new Error('Setup cancelled by user.');
      }

      const contentsDirectory = path.join(toolkitRoot, config.toolkit.contentsFolder);
      progress.report({ message: 'Extracting toolkit archive' });
      logger.appendLine(`Extracting toolkit archive to ${contentsDirectory}...`);
      await extractZipIfNeeded(context.extensionPath, archivePath, contentsDirectory, config.download.fileName, logger);

      const uiArchive = await findNamedEntry(contentsDirectory, config.archives.ui, 'file');
      const compilerArchive = await findNamedEntry(contentsDirectory, config.archives.compiler, 'file');
      const simulatorArchive = await findNamedEntry(contentsDirectory, config.archives.simulator, 'file');
      if (!uiArchive || !compilerArchive || !simulatorArchive) {
        throw new Error('The toolkit archive is missing one or more UI, Engine Compiler, or Simulator ZIPs.');
      }

      progress.report({ message: 'Extracting DevSuite UI' });
      const uiDirectory = path.join(toolkitRoot, config.toolkit.uiFolder);
      await extractZipIfNeeded(context.extensionPath, uiArchive, uiDirectory, config.archives.ui, logger);
      progress.report({ message: 'Extracting Engine Compiler' });
      const compilerDirectory = path.join(toolkitRoot, config.toolkit.compilerFolder);
      await extractZipIfNeeded(context.extensionPath, compilerArchive, compilerDirectory, config.archives.compiler, logger);
      progress.report({ message: 'Extracting Simulator' });
      const simulatorDirectory = path.join(toolkitRoot, config.toolkit.simulatorFolder);
      await extractZipIfNeeded(context.extensionPath, simulatorArchive, simulatorDirectory, config.archives.simulator, logger);

      progress.report({ message: 'Extracting DevSuite IDE' });
      const ideDirectory = path.join(toolkitRoot, config.toolkit.ideFolder);
      const ideArchive = await findNamedEntry(contentsDirectory, config.archives.ide, 'file');
      if (ideArchive) {
        await extractZipIfNeeded(context.extensionPath, ideArchive, ideDirectory, config.archives.ide, logger);
        progress.report({ message: 'Installing official Macle extension' });
        officialExtensionInstalled = await installOfficialIdeExtension(context, ideDirectory, logger);
      } else {
        logger.appendLine(
          `IDE archive ${config.archives.ide} not found in the toolkit contents — skipping official extension install.`
        );
      }

      progress.report({ message: 'Installing platform simulator for Macle Tools' });
      const simulatorInstalled = await installPlatformSimulator(
        context,
        toolkitRoot,
        simulatorDirectory,
        logger,
        notifier
      );
      return { toolkitRoot, simulatorInstalled, officialExtensionInstalled };
    }
  );
}

export function ensureToolkitInstalled(
  context: vscode.ExtensionContext,
  logger: Logger,
  notifier: Notifier
): Promise<ToolkitSetupResult> {
  if (!toolkitInstallPromise) {
    toolkitInstallPromise = prepareToolkit(context, logger, notifier).catch((error) => {
      toolkitInstallPromise = undefined;
      throw error;
    });
  }
  return toolkitInstallPromise;
}

export async function offerToolkitRecovery(
  context: vscode.ExtensionContext,
  error: unknown,
  logger: Logger,
  notifier: Notifier
): Promise<void> {
  const message = String(error);
  logger.appendLine(`Toolkit setup failed: ${message}`);
  const corrupted =
    message.includes('not a valid ZIP') ||
    message.includes('corrupted') ||
    message.includes('is missing or empty');
  if (!corrupted) return;

  const choice = await vscode.window.showErrorMessage(
    'The cached Macle DevToolkit appears to be corrupted (possibly an interrupted download). Delete it and download again?',
    'Delete and Re-download',
    'Cancel'
  );
  if (choice !== 'Delete and Re-download') return;

  const config = loadToolkitConfig(context);
  const storagePath = context.globalStorageUri.fsPath;
  const toolkitRoot = path.join(storagePath, config.toolkit.storageFolder, config.toolkit.version);
  await fs.promises.rm(toolkitRoot, { recursive: true, force: true });
  await fs.promises.rm(path.join(storagePath, config.download.fileName), { force: true });
  logger.appendLine('Deleted corrupted toolkit cache. Re-downloading...');
  await ensureToolkitInstalled(context, logger, notifier);
}
