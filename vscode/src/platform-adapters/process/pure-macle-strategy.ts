import fs from 'node:fs';
import * as vscode from 'vscode';
import { getMacleTargetPaths, resolveMacleCompiler } from '../fs/compiler-cli';
import { autoConfigureMauiIfNeeded } from '../fs/maui-configurator';
import { startPureMacleWatcher } from '../fs/watchers';
import { openMacleSimulator } from '../simulator/desktop-launcher';
import type { StrategyDependencies } from './strategies';

export async function compilePureMacle(
  root: string,
  preview: boolean,
  deps: StrategyDependencies,
  isWatchRebuild = false
): Promise<void> {
  const compiler = resolveMacleCompiler(deps.context);
  if (!compiler) {
    void vscode.window.showErrorMessage(
      'Could not find macle-compiler. Ensure macle-compiler is installed or configure macle.compiler.path in settings.'
    );
    return;
  }

  autoConfigureMauiIfNeeded(root, deps.context, deps.logger);

  const { compileRoot, compileApp } = getMacleTargetPaths(root);
  fs.mkdirSync(compileApp, { recursive: true });

  const args = [...compiler.argsPrefix, '-s', root, '-t', compileApp, '-d'];
  if (!isWatchRebuild) {
    deps.logger.show(true);
  }
  deps.logger.appendLine(`Starting Macle Compiler (Debug) in ${root}`);
  deps.logger.appendLine(`Command: ${compiler.command} ${args.join(' ')}`);
  deps.logger.appendLine(`Target: ${compileApp}`);

  const handle = deps.processRunner.spawn(compiler.command, args, {
    cwd: root,
    shell: process.platform === 'win32',
  });
  deps.setBuildProcess(handle);

  handle.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  handle.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  handle.on('error', (error) => {
    deps.clearBuildProcessIfMatch(handle);
    deps.logger.appendLine(`Could not start macle-compiler: ${error.message}`);
    if (!isWatchRebuild) {
      void vscode.window.showErrorMessage(`Could not start macle-compiler: ${error.message}`);
    }
  });

  return new Promise<void>((resolve) => {
    handle.on('exit', async (code) => {
      deps.clearBuildProcessIfMatch(handle);
      deps.logger.appendLine(`macle-compiler exited with code ${code ?? 0}`);
      if (code === 0) {
        if (isWatchRebuild) {
          deps.logger.appendLine(`Pure Macle auto-recompiled successfully to ${compileApp}`);
        } else if (preview) {
          deps.logger.appendLine(`Pure Macle compilation succeeded. Launching simulator for ${compileRoot}...`);
          void vscode.window.showInformationMessage('Pure Macle compiled successfully. Opening in simulator...');
          await openMacleSimulator(compileRoot, deps.context, deps.simulatorHost);
          startPureMacleWatcher(root, deps.context, deps.getWatcherHost());
        } else {
          const choice = await vscode.window.showInformationMessage(
            `Pure Macle compiled successfully to ${compileApp}`,
            'Open in Simulator'
          );
          if (choice === 'Open in Simulator') {
            await openMacleSimulator(compileRoot, deps.context, deps.simulatorHost);
            startPureMacleWatcher(root, deps.context, deps.getWatcherHost());
          }
        }
      } else {
        deps.logger.appendLine(`Pure Macle compilation failed (exit code ${code}). Check Macle output channel.`);
        if (!isWatchRebuild) {
          void vscode.window.showErrorMessage(
            `Pure Macle compilation failed (exit code ${code}). Check Macle output channel.`
          );
        }
      }
      resolve();
    });
  });
}
