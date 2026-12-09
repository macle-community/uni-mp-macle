import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { getMacleTargetPaths, resolveMacleCompiler } from '../fs/compiler-cli';
import { autoConfigureMauiIfNeeded } from '../fs/maui-configurator';
import type { BuildRequest, FrameworkBuildStrategy, Logger, ProcessHandle, ProcessRunner } from '../ports';
import { configureProject } from '../fs/project';
import { syncCompiledAppToComposeDebug } from '../simulator/cdp-reloader';
import { openMacleSimulator } from '../simulator/desktop-launcher';
import type { SimulatorHost } from '../simulator/linux-and-web';
import { outputSignature, waitForOutputChange } from '../fs/output-watcher-utils';
import {
  runMacleCompilerOnce,
  startCompiledOutputWatcher,
  type WatcherHost,
} from '../fs/watchers';
import { compilePureMacle } from './pure-macle-strategy';
import { resolveUniAppProjectForBuild, runUniReleaseBuild } from './uni-project-picker';

export { compilePureMacle } from './pure-macle-strategy';

export interface StrategyDependencies {
  context: vscode.ExtensionContext;
  logger: Logger;
  processRunner: ProcessRunner;
  simulatorHost: SimulatorHost;
  getWatcherHost: () => WatcherHost;
  setBuildProcess: (proc: ProcessHandle | undefined) => void;
  clearBuildProcessIfMatch: (proc: ProcessHandle) => void;
  outputDirectory: (root: string) => string;
}

export function createFrameworkBuildStrategies(deps: StrategyDependencies): FrameworkBuildStrategy[] {
  const pureMacleStrategy: FrameworkBuildStrategy = {
    framework: 'pure-macle',
    buildDev: ({ root, preview }: BuildRequest) => compilePureMacle(root, preview, deps),
    buildRelease: async (root: string) => {
      const compiler = resolveMacleCompiler(deps.context);
      if (!compiler) {
        void vscode.window.showErrorMessage(
          'Could not find macle-compiler. Ensure macle-compiler is installed or configure macle.compiler.path in settings.'
        );
        return;
      }
      const { releaseApp } = getMacleTargetPaths(root);
      fs.mkdirSync(releaseApp, { recursive: true });

      const args = [...compiler.argsPrefix, '-s', root, '-t', releaseApp];
      deps.logger.show(true);
      deps.logger.appendLine(`Starting Macle Compiler (Release) in ${root}`);
      deps.logger.appendLine(`Command: ${compiler.command} ${args.join(' ')}`);
      deps.logger.appendLine(`Target: ${releaseApp}`);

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
        void vscode.window.showErrorMessage(`Could not start macle-compiler: ${error.message}`);
      });
      handle.on('exit', (code) => {
        deps.clearBuildProcessIfMatch(handle);
        deps.logger.appendLine(`macle-compiler exited with code ${code ?? 0}`);
        if (code === 0) {
          void vscode.window.showInformationMessage(`Pure Macle release build succeeded: ${releaseApp}`);
        } else {
          void vscode.window.showErrorMessage(
            `Pure Macle release build failed (exit code ${code}). Check Macle output channel.`
          );
        }
      });
    },
  };

  const taroStrategy: FrameworkBuildStrategy = {
    framework: 'taro-react',
    buildDev: async ({ root, preview }: BuildRequest) => {
      const taroOut = deps.outputDirectory(root);
      const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      deps.logger.show(true);
      deps.logger.appendLine(`Starting Taro Macle build in ${root}`);
      deps.logger.appendLine(`Output: ${taroOut}`);

      if (preview) {
        startCompiledOutputWatcher(root, taroOut, deps.context, deps.getWatcherHost(), true);
      }

      const handle = deps.processRunner.spawn(npmCmd, ['run', 'dev:macle'], {
        cwd: root,
        env: { ...process.env, NODE_ENV: 'development' },
        shell: process.platform === 'win32',
      });
      deps.setBuildProcess(handle);
      handle.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      handle.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      handle.on('error', (error) => {
        deps.clearBuildProcessIfMatch(handle);
        deps.logger.appendLine(`Could not start Taro build: ${error.message}`);
        void vscode.window.showErrorMessage(`Could not start Taro build: ${error.message}`);
      });
      handle.on('exit', (code) => {
        deps.logger.appendLine(`Taro CLI exited with code ${code ?? 0}`);
        deps.clearBuildProcessIfMatch(handle);
      });
    },
    buildRelease: async (root: string) => {
      runUniReleaseBuild(root, deps);
    },
  };

  const uniStrategy: FrameworkBuildStrategy = {
    framework: 'uni-vue',
    buildDev: async ({ root: preferredRoot, preview }: BuildRequest) => {
      const project = await resolveUniAppProjectForBuild(preferredRoot, deps.context);
      if (!project) return;
      const { root, cli } = project;
      await deps.context.workspaceState.update('macle.uniAppProjectRoot', root);
      const configPath = configureProject(root);
      if (!configPath) return;
      autoConfigureMauiIfNeeded(root, deps.context, deps.logger);

      const outputDir = path.resolve(root, 'dist/dev/mp-macle');
      const before = await outputSignature(outputDir);
      const env = {
        ...process.env,
        UNI_PLATFORM: 'mp-weixin',
        UNI_CUSTOM_PLATFORM: 'mp-macle',
        UNI_OUTPUT_DIR: outputDir,
        UNI_MACLE_SOURCE_MAPS: 'true',
        NODE_ENV: 'development',
      };
      deps.logger.show(true);
      deps.logger.appendLine(`Starting Macle build in ${root}`);
      deps.logger.appendLine(`Output: ${outputDir}`);
      const handle = deps.processRunner.spawn(cli.command, [...cli.argsPrefix, '-p', 'mp-weixin'], {
        cwd: root,
        env,
        shell: cli.shell,
      });
      deps.setBuildProcess(handle);
      let spawnFailed = false;
      handle.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      handle.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      handle.on('error', (error) => {
        spawnFailed = true;
        deps.clearBuildProcessIfMatch(handle);
        deps.logger.appendLine(`Could not start uni CLI: ${error.message}`);
        void vscode.window.showErrorMessage(`Could not start the uni CLI: ${error.message}`);
      });
      handle.on('exit', (code) => {
        deps.logger.appendLine(`uni CLI exited with code ${code ?? 0}`);
        deps.clearBuildProcessIfMatch(handle);
        if (code !== null && code !== 0) {
          void vscode.window.showErrorMessage(`Macle development build failed (exit code ${code}).`);
        }
      });

      void vscode.window.showInformationMessage('Macle development build started.');
      if (!preview) return;

      const changed = await waitForOutputChange(outputDir, before, handle, () => spawnFailed);
      if (!changed) {
        void vscode.window.showErrorMessage(
          'The Macle output did not change before the build timed out or failed. Check the Macle uni-app output channel.'
        );
        return;
      }

      autoConfigureMauiIfNeeded(root, deps.context, deps.logger);

      const { compileRoot, compileApp, debugApp } = getMacleTargetPaths(root);
      const compiled = await runMacleCompilerOnce(outputDir, compileApp, deps.context, deps.logger, deps.processRunner);
      if (!compiled) {
        void vscode.window.showErrorMessage(
          'Macle compiler failed to bundle the compiled miniapp. Check the Macle uni-app output channel.'
        );
        return;
      }
      syncCompiledAppToComposeDebug(compileApp, debugApp, deps.logger);
      await openMacleSimulator(compileRoot, deps.context, deps.simulatorHost);
      startCompiledOutputWatcher(root, outputDir, deps.context, deps.getWatcherHost(), false);
    },
    buildRelease: async (root: string) => {
      runUniReleaseBuild(root, deps);
    },
  };

  return [pureMacleStrategy, taroStrategy, uniStrategy];
}
