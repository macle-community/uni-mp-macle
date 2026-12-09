import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { loadToolkitConfig } from '../compiler-cli';
import type { ProcessHandle } from '../ports';
import { ensureToolkitInstalled } from '../toolkit/installer';
import { requestSimulatorRefresh } from './cdp-reloader';
import { offerWebSimulator, openLinuxSimulator, type SimulatorHost } from './linux-and-web';

async function openDesktopSimulator(
  outputDir: string,
  context: vscode.ExtensionContext,
  host: SimulatorHost
): Promise<boolean> {
  const platform = process.platform;
  const config = loadToolkitConfig(context);

  const toolkit = await ensureToolkitInstalled(context, host.logger, host.notifier);
  if (toolkit.simulatorInstalled) {
    const storagePath = context.globalStorageUri.fsPath;
    const toolkitRoot = path.join(storagePath, config.toolkit.storageFolder, config.toolkit.version);

    if (platform === 'darwin') {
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
        return true;
      }
    } else if (platform === 'win32') {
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
        return true;
      }
    }
  }

  const officialExtension = vscode.extensions.getExtension(config.officialExtension.id);
  if (officialExtension) {
    try {
      if (!officialExtension.isActive) {
        await officialExtension.activate();
      }
      const command = config.officialExtension.simulatorCommand;
      await vscode.commands.executeCommand(command);
      host.logger.appendLine(`Invoked official Macle extension simulator command (${command}).`);
      void vscode.window.showInformationMessage(`Macle DevTools simulator opened for ${outputDir}`);
      return true;
    } catch (err) {
      host.logger.appendLine(`Official extension simulator command could not be invoked: ${String(err)}`);
    }
  }

  return false;
}

export async function openMacleSimulator(
  outputDir: string,
  context: vscode.ExtensionContext,
  host: SimulatorHost
): Promise<void> {
  const platform = process.platform;
  host.logger.appendLine(`[Simulator] Opening the Macle desktop simulator (platform: ${platform})...`);

  const activeProc = host.getProcess();
  if (activeProc && activeProc.exitCode === null) {
    requestSimulatorRefresh(activeProc as unknown as ProcessHandle | undefined);
    host.logger.appendLine('Macle desktop simulator is already running; refreshed it.');
    return;
  }

  if (platform === 'linux') {
    await openLinuxSimulator(outputDir, context, host);
    return;
  }

  let launched = false;
  try {
    launched = await openDesktopSimulator(outputDir, context, host);
    if (!launched) {
      host.logger.appendLine('No desktop simulator executable is available for this platform.');
    }
  } catch (desktopError) {
    host.logger.appendLine(`Desktop simulator error: ${String(desktopError)}`);
  }
  if (!launched) {
    await offerWebSimulator(
      'The Macle desktop simulator is not available on this platform. Open the web simulator instead?',
      outputDir,
      context,
      host
    );
  }
}
