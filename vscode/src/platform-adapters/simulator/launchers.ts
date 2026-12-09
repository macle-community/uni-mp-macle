import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { loadToolkitConfig } from '../fs/compiler-cli';
import type { ProcessHandle, SimulatorLauncher, SimulatorLaunchRequest } from '../ports';
import { ensureToolkitInstalled } from '../process/installer';
import { offerWebSimulator, openLinuxSimulator, type SimulatorHost } from './linux-and-web';

export function createSimulatorLaunchers(
  context: vscode.ExtensionContext,
  host: SimulatorHost
): SimulatorLauncher[] {
  const linuxLauncher: SimulatorLauncher = {
    id: 'linux-electron',
    canLaunch: () => process.platform === 'linux',
    launch: async ({ outputDir }: SimulatorLaunchRequest): Promise<ProcessHandle | undefined> => {
      await openLinuxSimulator(outputDir, context, host);
      return host.getProcess() as unknown as ProcessHandle | undefined;
    },
  };

  const darwinLauncher: SimulatorLauncher = {
    id: 'darwin-electron',
    canLaunch: () => process.platform === 'darwin',
    launch: async ({ outputDir }: SimulatorLaunchRequest): Promise<ProcessHandle | undefined> => {
      const config = loadToolkitConfig(context);
      const toolkit = await ensureToolkitInstalled(context, host.logger, host.notifier);
      if (toolkit.simulatorInstalled) {
        const toolkitRoot = path.join(
          context.globalStorageUri.fsPath,
          config.toolkit.storageFolder,
          config.toolkit.version
        );
        const appPath = path.join(
          toolkitRoot,
          'simulator',
          config.platforms.darwin.simulatorDirectory,
          config.platforms.darwin.appName
        );
        if (fs.existsSync(appPath)) {
          host.logger.appendLine(`Launching macOS Desktop Simulator: ${appPath}`);
          spawn('/usr/bin/open', ['-a', appPath, '--args', '-s', outputDir], {
            detached: true,
            stdio: 'ignore',
          }).unref();
          void vscode.window.showInformationMessage(`Launched Macle Desktop Simulator (${path.basename(appPath)})`);
          return undefined;
        }
      }
      return officialFallbackLauncher.launch({ outputDir, rootDir: outputDir });
    },
  };

  const win32Launcher: SimulatorLauncher = {
    id: 'win32-electron',
    canLaunch: () => process.platform === 'win32',
    launch: async ({ outputDir }: SimulatorLaunchRequest): Promise<ProcessHandle | undefined> => {
      const config = loadToolkitConfig(context);
      const toolkit = await ensureToolkitInstalled(context, host.logger, host.notifier);
      if (toolkit.simulatorInstalled) {
        const toolkitRoot = path.join(
          context.globalStorageUri.fsPath,
          config.toolkit.storageFolder,
          config.toolkit.version
        );
        const exePath = path.join(
          toolkitRoot,
          'simulator',
          config.platforms.win32.simulatorDirectory,
          config.platforms.win32.executableName
        );
        if (fs.existsSync(exePath)) {
          host.logger.appendLine(`Launching Windows Desktop Simulator: ${exePath}`);
          spawn(exePath, ['-s', outputDir], {
            detached: true,
            stdio: 'ignore',
          }).unref();
          void vscode.window.showInformationMessage(`Launched Macle Desktop Simulator (${path.basename(exePath)})`);
          return undefined;
        }
      }
      return officialFallbackLauncher.launch({ outputDir, rootDir: outputDir });
    },
  };

  const officialFallbackLauncher: SimulatorLauncher = {
    id: 'official-extension-fallback',
    canLaunch: () => process.platform !== 'linux',
    launch: async ({ outputDir }: SimulatorLaunchRequest): Promise<ProcessHandle | undefined> => {
      const config = loadToolkitConfig(context);
      const officialExtension = vscode.extensions.getExtension(config.officialExtension.id);
      if (officialExtension) {
        try {
          if (!officialExtension.isActive) await officialExtension.activate();
          const command = config.officialExtension.simulatorCommand;
          await vscode.commands.executeCommand(command);
          host.logger.appendLine(`Invoked official Macle extension simulator command (${command}).`);
          void vscode.window.showInformationMessage(`Macle DevTools simulator opened for ${outputDir}`);
          return undefined;
        } catch (err) {
          host.logger.appendLine(`Official extension simulator command could not be invoked: ${String(err)}`);
        }
      }
      await offerWebSimulator(
        'The Macle desktop simulator is not available on this platform. Open the web simulator instead?',
        outputDir,
        context,
        host
      );
      return undefined;
    },
  };

  return [linuxLauncher, darwinLauncher, win32Launcher, officialFallbackLauncher];
}
