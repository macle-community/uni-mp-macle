import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger } from '../ports';
import { findNamedEntry } from '../process/archive';

export function findOfficialExtensionPath(context: vscode.ExtensionContext): string | undefined {
  const config = loadToolkitConfig(context);
  const loaded = vscode.extensions.getExtension(config.officialExtension.id);
  if (loaded?.extensionPath && fs.existsSync(loaded.extensionPath)) {
    return loaded.extensionPath;
  }

  const prefix = `${config.officialExtension.id.toLowerCase()}-`;
  const searchRoots = Array.from(
    new Set([
      path.dirname(context.extensionPath),
      path.join(os.homedir(), '.vscode', 'extensions'),
    ])
  );

  for (const root of searchRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const entries = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.toLowerCase().startsWith(prefix))
        .map((entry) => entry.name)
        .sort()
        .reverse();
      if (entries.length > 0) {
        return path.join(root, entries[0]);
      }
    } catch {
      // ignore
    }
  }
  return undefined;
}

function resolveOfficialPlatformTarget(
  config: ReturnType<typeof loadToolkitConfig>,
  platform: NodeJS.Platform
): { platformFolder: string; expectedTargetExecutable: string } | undefined {
  if (platform === 'darwin') {
    return {
      platformFolder: config.platforms.darwin.simulatorDirectory,
      expectedTargetExecutable: path.join(
        config.platforms.darwin.appName,
        ...config.platforms.darwin.executableRelativePath
      ),
    };
  }
  if (platform === 'win32') {
    return {
      platformFolder: config.platforms.win32.simulatorDirectory,
      expectedTargetExecutable: config.platforms.win32.executableName,
    };
  }
  if (platform === 'linux') {
    return {
      platformFolder: config.platforms.linux?.simulatorDirectory || 'linux',
      expectedTargetExecutable: config.platforms.linux?.executableName || 'macle-simulator',
    };
  }
  return undefined;
}

async function copySimulatorToOfficialTarget(
  platform: NodeJS.Platform,
  sourcePath: string,
  targetDir: string,
  config: ReturnType<typeof loadToolkitConfig>
): Promise<boolean> {
  await fs.promises.mkdir(targetDir, { recursive: true });
  if (platform === 'darwin') {
    const appName = config.platforms.darwin.appName;
    const sourceApp = sourcePath.endsWith(appName) ? sourcePath : path.join(sourcePath, appName);
    if (!fs.existsSync(sourceApp)) return false;
    const destinationApp = path.join(targetDir, appName);
    await fs.promises.rm(destinationApp, { recursive: true, force: true });
    await fs.promises.cp(sourceApp, destinationApp, { recursive: true });
    await fs.promises.chmod(
      path.join(destinationApp, ...config.platforms.darwin.executableRelativePath),
      0o700
    );
    return true;
  }

  await fs.promises.cp(sourcePath, targetDir, { recursive: true, force: true });
  if (platform !== 'linux') return true;

  for (const binName of [
    config.platforms.linux?.executableName || 'macle-simulator',
    'macle-simulator-bin',
    'chrome-sandbox',
    'chrome_crashpad_handler',
  ]) {
    const binPath = path.join(targetDir, binName);
    if (!fs.existsSync(binPath)) continue;
    try {
      await fs.promises.chmod(binPath, 0o700);
    } catch {
      // ignore
    }
  }
  return true;
}

export async function syncSimulatorToOfficialExtension(
  context: vscode.ExtensionContext,
  platform: NodeJS.Platform,
  sourcePath: string,
  logger: Logger,
  force = false
): Promise<boolean> {
  const officialExtPath = findOfficialExtensionPath(context);
  if (!officialExtPath) return false;

  const config = loadToolkitConfig(context);
  const targetInfo = resolveOfficialPlatformTarget(config, platform);
  if (!targetInfo) return false;

  const relDir = config.officialExtension.relativeSimulatorDirectory ?? ['src', 'utils', 'simulator'];
  const targetDir = path.join(officialExtPath, ...relDir, targetInfo.platformFolder);
  const targetExecutablePath = path.join(targetDir, targetInfo.expectedTargetExecutable);
  const sourceHasLinuxBin =
    platform === 'linux' && fs.existsSync(path.join(sourcePath, 'macle-simulator-bin'));
  const targetHasLinuxBin =
    platform !== 'linux' ||
    !sourceHasLinuxBin ||
    fs.existsSync(path.join(targetDir, 'macle-simulator-bin'));

  if (!force && fs.existsSync(targetExecutablePath) && targetHasLinuxBin) {
    return true;
  }

  try {
    const copied = await copySimulatorToOfficialTarget(platform, sourcePath, targetDir, config);
    if (!copied) return false;
    logger.appendLine(
      `Automatically synced ${platform} simulator to official Macle extension at ${targetDir}`
    );
    return true;
  } catch (error) {
    logger.appendLine(
      `Could not sync ${platform} simulator to official Macle extension: ${String(error)}`
    );
    return false;
  }
}

export async function syncToolkitRootPlatformSimulator(
  context: vscode.ExtensionContext,
  config: ReturnType<typeof loadToolkitConfig>,
  platform: 'darwin' | 'win32',
  tkRoot: string,
  logger: Logger
): Promise<boolean> {
  if (platform === 'darwin') {
    const directApp = path.join(
      tkRoot,
      'simulator',
      config.platforms.darwin.simulatorDirectory,
      config.platforms.darwin.appName
    );
    if (fs.existsSync(directApp)) {
      await syncSimulatorToOfficialExtension(context, 'darwin', directApp, logger);
      return true;
    }
    const foundApp = await findNamedEntry(tkRoot, config.platforms.darwin.appName, 'directory');
    if (foundApp) {
      await syncSimulatorToOfficialExtension(context, 'darwin', foundApp, logger);
      return true;
    }
    return false;
  }

  const directExe = path.join(
    tkRoot,
    'simulator',
    config.platforms.win32.simulatorDirectory,
    config.platforms.win32.executableName
  );
  if (fs.existsSync(directExe)) {
    await syncSimulatorToOfficialExtension(context, 'win32', path.dirname(directExe), logger);
    return true;
  }
  const foundExe = await findNamedEntry(tkRoot, config.platforms.win32.executableName, 'file');
  if (foundExe) {
    await syncSimulatorToOfficialExtension(context, 'win32', path.dirname(foundExe), logger);
    return true;
  }
  return false;
}
