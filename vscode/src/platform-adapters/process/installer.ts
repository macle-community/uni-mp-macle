import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { expandUserPath, loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger, Notifier } from '../ports';
import {
  ensureLinuxSimulatorInstalled,
  ensureWebSimulatorInstalled,
  resolveLinuxSimulatorEntry,
} from '../simulator/linux-and-web';
import {
  findOfficialExtensionPath,
  syncSimulatorToOfficialExtension,
  syncToolkitRootPlatformSimulator,
} from '../simulator/official-sync';
import { downloadToolkitFile, extractZip, extractZipIfNeeded, findNamedEntry, hasZipSignature } from './archive';

export interface ToolkitSetupResult {
  toolkitRoot: string;
  simulatorInstalled: boolean;
  officialExtensionInstalled: boolean;
}

let toolkitInstallPromise: Promise<ToolkitSetupResult> | undefined;

export function resetToolkitInstallCache(): void {
  toolkitInstallPromise = undefined;
}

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

async function installOfficialIdeExtension(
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

async function installNonDesktopSimulator(
  context: vscode.ExtensionContext,
  platform: NodeJS.Platform,
  logger: Logger,
  notifier: Notifier
): Promise<boolean> {
  if (platform === 'linux') {
    logger.appendLine('Installing Linux Simulator (v-1.0.0)...');
    try {
      await ensureLinuxSimulatorInstalled(context, logger, notifier);
      return true;
    } catch (err) {
      logger.appendLine(`Linux Simulator setup notice: ${String(err)}. Falling back to web simulator...`);
      await ensureWebSimulatorInstalled(context, logger, notifier);
      return true;
    }
  }
  logger.appendLine(`No official desktop simulator for ${platform}. Installing Macle Web Simulator as default...`);
  try {
    await ensureWebSimulatorInstalled(context, logger, notifier);
    return true;
  } catch (err) {
    logger.appendLine(`Web Simulator setup failed: ${String(err)}`);
    return false;
  }
}

async function hasValidInstalledSimulator(
  context: vscode.ExtensionContext,
  platform: 'darwin' | 'win32',
  officialSimulatorDirectory: string,
  installMarker: string,
  platformArchiveName: string,
  expectedExecutable: string,
  appName: string,
  logger: Logger
): Promise<boolean> {
  try {
    if ((await fs.promises.readFile(installMarker, 'utf8')) !== platformArchiveName) return false;
    await fs.promises.access(expectedExecutable);
    const syncSource =
      platform === 'darwin' ? path.join(officialSimulatorDirectory, appName) : officialSimulatorDirectory;
    await syncSimulatorToOfficialExtension(context, platform, syncSource, logger);
    return true;
  } catch {
    return false;
  }
}

async function installPlatformSimulator(
  context: vscode.ExtensionContext,
  toolkitRoot: string,
  simulatorDirectory: string,
  logger: Logger,
  notifier: Notifier
): Promise<boolean> {
  const config = loadToolkitConfig(context);
  const platform = process.platform;
  if (platform !== 'darwin' && platform !== 'win32') {
    return installNonDesktopSimulator(context, platform, logger, notifier);
  }

  const platformConfig = platform === 'darwin' ? config.platforms.darwin : config.platforms.win32;
  const platformArchiveName = `${config.archives.platformPrefix}_${platformConfig.archiveLabel}${config.archives.platformSuffix}`;
  const platformArchive = await findNamedEntry(simulatorDirectory, platformArchiveName, 'file');
  if (!platformArchive) throw new Error(`The simulator package is missing ${platformArchiveName}.`);

  const officialSimulatorDirectory = path.join(toolkitRoot, 'simulator', platformConfig.simulatorDirectory);
  const installMarker = path.join(officialSimulatorDirectory, '.macle-toolkit-version');
  const expectedExecutable =
    platform === 'darwin'
      ? path.join(
          officialSimulatorDirectory,
          config.platforms.darwin.appName,
          ...config.platforms.darwin.executableRelativePath
        )
      : path.join(officialSimulatorDirectory, config.platforms.win32.executableName);

  const alreadyValid = await hasValidInstalledSimulator(
    context,
    platform,
    officialSimulatorDirectory,
    installMarker,
    platformArchiveName,
    expectedExecutable,
    config.platforms.darwin.appName,
    logger
  );
  if (alreadyValid) return true;

  const extractedPlatform = path.join(toolkitRoot, `simulator-${platform}-staging`);
  await fs.promises.rm(extractedPlatform, { recursive: true, force: true });
  await extractZip(context.extensionPath, platformArchive, extractedPlatform, logger);

  await fs.promises.mkdir(officialSimulatorDirectory, { recursive: true });
  if (platform === 'darwin') {
    const simulatorSource = await findNamedEntry(extractedPlatform, config.platforms.darwin.appName, 'directory');
    if (!simulatorSource) {
      throw new Error(`The Mac simulator archive does not contain ${config.platforms.darwin.appName}.`);
    }
    await fs.promises.access(path.join(simulatorSource, ...config.platforms.darwin.executableRelativePath));
    const destinationApp = path.join(officialSimulatorDirectory, config.platforms.darwin.appName);
    await fs.promises.rm(destinationApp, { recursive: true, force: true });
    await fs.promises.cp(simulatorSource, destinationApp, { recursive: true });
    await fs.promises.chmod(path.join(destinationApp, ...config.platforms.darwin.executableRelativePath), 0o700);
    await syncSimulatorToOfficialExtension(context, 'darwin', destinationApp, logger);
  } else {
    const simulatorSource = await findNamedEntry(extractedPlatform, config.platforms.win32.executableName, 'file');
    if (!simulatorSource) {
      throw new Error(`The Windows simulator archive does not contain ${config.platforms.win32.executableName}.`);
    }
    await fs.promises.cp(path.dirname(simulatorSource), officialSimulatorDirectory, {
      recursive: true,
      force: true,
    });
    await syncSimulatorToOfficialExtension(context, 'win32', officialSimulatorDirectory, logger);
  }
  await fs.promises.writeFile(installMarker, platformArchiveName);
  return true;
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
