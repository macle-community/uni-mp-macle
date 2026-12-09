import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { getMacleTargetPaths, resolveMacleCompiler } from '../compiler-cli';
import { autoConfigureMauiIfNeeded } from '../maui-configurator';
import type { BuildRequest, FrameworkBuildStrategy, Logger, ProcessHandle } from '../ports';
import { configureProject } from '../project';
import { syncCompiledAppToComposeDebug } from '../simulator/cdp-reloader';
import { openMacleSimulator } from '../simulator/desktop-launcher';
import type { SimulatorHost } from '../simulator/linux-and-web';
import { resolveUniCli } from '../uni-cli';
import { outputSignature, waitForOutputChange } from './output-watcher-utils';
import {
  runMacleCompilerOnce,
  startCompiledOutputWatcher,
  startPureMacleWatcher,
  type WatcherHost,
} from './watchers';

export interface StrategyDependencies {
  context: vscode.ExtensionContext;
  logger: Logger;
  simulatorHost: SimulatorHost;
  getWatcherHost: () => WatcherHost;
  setBuildProcess: (proc: ProcessHandle | undefined) => void;
  clearBuildProcessIfMatch: (proc: ProcessHandle) => void;
  outputDirectory: (root: string) => string;
}

async function selectUniAppProject(): Promise<
  { root: string; cli: NonNullable<ReturnType<typeof resolveUniCli>> } | undefined
> {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Select uni-app project',
    title: 'Select a uni-app application folder',
  });
  const root = selected?.[0]?.fsPath;
  if (!root) return undefined;
  const cli = resolveUniCli(root);
  if (!cli) {
    void vscode.window.showErrorMessage(
      `No uni CLI was found in "${root}". Install the app dependencies (npm install) and ensure @dcloudio/vite-plugin-uni is listed in the uni-app project's dependencies.`
    );
    return undefined;
  }
  return { root, cli };
}

async function resolveUniAppProjectForBuild(
  preferredRoot: string,
  context: vscode.ExtensionContext
): Promise<{ root: string; cli: NonNullable<ReturnType<typeof resolveUniCli>> } | undefined> {
  const workspaceRoots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [];
  const savedRoot = context.workspaceState.get<string>('macle.uniAppProjectRoot');
  const candidateRoots = [
    preferredRoot,
    ...(savedRoot ? [savedRoot] : []),
    ...workspaceRoots.filter((root) => path.resolve(root) !== path.resolve(preferredRoot)),
  ];
  const uniqueRoots = [...new Set(candidateRoots.map((root) => path.resolve(root)))];
  const projectCandidates = uniqueRoots.flatMap((root) => {
    const cli = resolveUniCli(root);
    return cli ? [{ root, cli }] : [];
  });
  let project = projectCandidates.find(
    (candidate) => path.resolve(candidate.root) === path.resolve(preferredRoot)
  );
  if (!project && projectCandidates.length === 1) project = projectCandidates[0];
  if (!project && projectCandidates.length > 1) {
    const selected = await vscode.window.showQuickPick(
      projectCandidates.map((candidate) => ({
        label: path.basename(candidate.root),
        description: candidate.root,
        candidate,
      })),
      { placeHolder: 'Choose the uni-app project to build for Macle' }
    );
    project = selected?.candidate;
  }
  if (project) return project;

  const expectedCommand = path.join(
    preferredRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'uni.cmd' : 'uni'
  );
  const choice = await vscode.window.showErrorMessage(
    `No uni-app CLI was found for "${preferredRoot}". Open the uni-app application folder (not the plugin repository) and install its dependencies. Expected a local CLI at "${expectedCommand}" or @dcloudio/vite-plugin-uni in the app's dependency tree.`,
    'Select uni-app Folder'
  );
  if (choice !== 'Select uni-app Folder') return undefined;
  return selectUniAppProject();
}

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

  const child = spawn(compiler.command, args, {
    cwd: root,
    shell: process.platform === 'win32',
  });
  const handle = child as unknown as ProcessHandle;
  deps.setBuildProcess(handle);

  child.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  child.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  child.on('error', (error) => {
    deps.clearBuildProcessIfMatch(handle);
    deps.logger.appendLine(`Could not start macle-compiler: ${error.message}`);
    if (!isWatchRebuild) {
      void vscode.window.showErrorMessage(`Could not start macle-compiler: ${error.message}`);
    }
  });

  return new Promise<void>((resolve) => {
    child.on('exit', async (code) => {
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

function runUniReleaseBuild(preferredRoot: string, deps: StrategyDependencies): void {
  const cli = resolveUniCli(preferredRoot);
  if (!cli) {
    void vscode.window.showErrorMessage(`No uni CLI found in "${preferredRoot}".`);
    return;
  }
  const outputDir = path.resolve(preferredRoot, 'dist/build/mp-macle');
  const env = {
    ...process.env,
    UNI_PLATFORM: 'mp-weixin',
    UNI_CUSTOM_PLATFORM: 'mp-macle',
    UNI_OUTPUT_DIR: outputDir,
    NODE_ENV: 'production',
  };
  deps.logger.show(true);
  deps.logger.appendLine(`Starting release build in ${preferredRoot}`);
  const child = spawn(cli.command, [...cli.argsPrefix, 'build', '-p', 'mp-weixin'], {
    cwd: preferredRoot,
    env,
    shell: cli.shell,
  });
  const handle = child as unknown as ProcessHandle;
  deps.setBuildProcess(handle);
  child.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  child.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  child.on('exit', (code) => {
    deps.clearBuildProcessIfMatch(handle);
    deps.logger.appendLine(`uni CLI exited with code ${code ?? 0}`);
    if (code === 0) {
      void vscode.window.showInformationMessage(`Build succeeded: ${outputDir}`);
    } else {
      void vscode.window.showErrorMessage(`Build failed (exit code ${code}).`);
    }
  });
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

      const child = spawn(compiler.command, args, {
        cwd: root,
        shell: process.platform === 'win32',
      });
      const handle = child as unknown as ProcessHandle;
      deps.setBuildProcess(handle);
      child.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      child.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      child.on('error', (error) => {
        deps.clearBuildProcessIfMatch(handle);
        deps.logger.appendLine(`Could not start macle-compiler: ${error.message}`);
        void vscode.window.showErrorMessage(`Could not start macle-compiler: ${error.message}`);
      });
      child.on('exit', (code) => {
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

      const child = spawn(npmCmd, ['run', 'dev:macle'], {
        cwd: root,
        env: { ...process.env, NODE_ENV: 'development' },
        shell: process.platform === 'win32',
      });
      const handle = child as unknown as ProcessHandle;
      deps.setBuildProcess(handle);
      child.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      child.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      child.on('error', (error) => {
        deps.clearBuildProcessIfMatch(handle);
        deps.logger.appendLine(`Could not start Taro build: ${error.message}`);
        void vscode.window.showErrorMessage(`Could not start Taro build: ${error.message}`);
      });
      child.on('exit', (code) => {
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
      const child: ChildProcess = spawn(cli.command, [...cli.argsPrefix, '-p', 'mp-weixin'], {
        cwd: root,
        env,
        shell: cli.shell,
      });
      const handle = child as unknown as ProcessHandle;
      deps.setBuildProcess(handle);
      let spawnFailed = false;
      child.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      child.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
      child.on('error', (error) => {
        spawnFailed = true;
        deps.clearBuildProcessIfMatch(handle);
        deps.logger.appendLine(`Could not start uni CLI: ${error.message}`);
        void vscode.window.showErrorMessage(`Could not start the uni CLI: ${error.message}`);
      });
      child.on('exit', (code) => {
        deps.logger.appendLine(`uni CLI exited with code ${code ?? 0}`);
        deps.clearBuildProcessIfMatch(handle);
        if (code !== null && code !== 0) {
          void vscode.window.showErrorMessage(`Macle development build failed (exit code ${code}).`);
        }
      });

      void vscode.window.showInformationMessage('Macle development build started.');
      if (!preview) return;

      const changed = await waitForOutputChange(outputDir, before, child, () => spawnFailed);
      if (!changed) {
        void vscode.window.showErrorMessage(
          'The Macle output did not change before the build timed out or failed. Check the Macle uni-app output channel.'
        );
        return;
      }

      autoConfigureMauiIfNeeded(root, deps.context, deps.logger);

      const { compileRoot, compileApp, debugApp } = getMacleTargetPaths(root);
      const compiled = await runMacleCompilerOnce(outputDir, compileApp, deps.context, deps.logger);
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
