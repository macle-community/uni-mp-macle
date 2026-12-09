import path from 'node:path';
import * as vscode from 'vscode';
import { resolveUniCli } from '../fs/uni-cli';
import type { StrategyDependencies } from './strategies';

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

export async function resolveUniAppProjectForBuild(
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

export function runUniReleaseBuild(preferredRoot: string, deps: StrategyDependencies): void {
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
  const handle = deps.processRunner.spawn(cli.command, [...cli.argsPrefix, 'build', '-p', 'mp-weixin'], {
    cwd: preferredRoot,
    env,
    shell: cli.shell,
  });
  deps.setBuildProcess(handle);
  handle.stdout?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  handle.stderr?.on('data', (data: Buffer) => deps.logger.append(data.toString()));
  handle.on('exit', (code) => {
    deps.clearBuildProcessIfMatch(handle);
    deps.logger.appendLine(`uni CLI exited with code ${code ?? 0}`);
    if (code === 0) {
      void vscode.window.showInformationMessage(`Build succeeded: ${outputDir}`);
    } else {
      void vscode.window.showErrorMessage(`Build failed (exit code ${code}).`);
    }
  });
}
