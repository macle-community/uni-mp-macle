import fs from 'node:fs';
import path from 'node:path';
import type * as vscode from 'vscode';
import { loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger, Notifier } from '../ports';
import {
  ensureLinuxSimulatorInstalled,
  ensureWebSimulatorInstalled,
} from '../simulator/linux-and-web';
import { syncSimulatorToOfficialExtension } from '../simulator/official-sync';
import { extractZip, findNamedEntry } from './archive';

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

export async function installPlatformSimulator(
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
