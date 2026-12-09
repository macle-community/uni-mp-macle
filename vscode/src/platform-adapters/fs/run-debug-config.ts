import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { resolveMacleProjectName } from './compiler-cli';
import {
  buildLaunchConfigurations,
  buildTaskConfigurations,
  mergeJsonArray,
  parseJsonConfig,
  pruneStalePureMacleLaunchConfigs,
} from './json-config-utils';
import { detectProjectFramework, type ProjectFramework } from './project-detection';
import { configureProject } from './vite-config-injector';

function ensureFrameworkScripts(projectRoot: string, framework: ProjectFramework): void {
  const packageJsonPath = path.join(projectRoot, 'package.json');
  if (framework === 'pure-macle' || !fs.existsSync(packageJsonPath)) return;

  try {
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    const scripts = packageJson.scripts ?? {};
    if (framework === 'taro-react') {
      scripts['dev:h5'] ??= 'npx taro build --type h5 --watch';
      scripts['dev:macle'] ??= 'npx taro build --type macle --watch';
      scripts['build:macle'] ??= 'npx taro build --type macle';
    } else {
      scripts['dev:h5'] ??= 'uni';
      scripts['dev:macle'] ??= 'uni -p mp-weixin';
      scripts['build:macle'] ??= 'uni build -p mp-weixin';
      configureProject(projectRoot);
    }
    packageJson.scripts = scripts;
    fs.writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2) + '\n', 'utf8');
  } catch {
    // Keep configuration going even if package.json has parsing issues.
  }
}

function readOrInitLaunchJson(launchPath: string): Record<string, unknown> {
  if (!fs.existsSync(launchPath)) return { version: '0.2.0', configurations: [] };
  try {
    return parseJsonConfig(fs.readFileSync(launchPath, 'utf8'));
  } catch {
    void vscode.window.showWarningMessage(
      'Existing launch.json was invalid JSON; a valid launch configuration will be created.'
    );
    return { version: '0.2.0', configurations: [] };
  }
}

function projectRootFallback(): string | undefined {
  const activeDocument = vscode.window.activeTextEditor?.document.uri;
  const folder =
    (activeDocument ? vscode.workspace.getWorkspaceFolder(activeDocument) : undefined) ??
    vscode.workspace.workspaceFolders?.[0];
  return folder?.uri.fsPath;
}

export async function configureRunAndDebug(root?: string): Promise<void> {
  const projectRoot = root ?? projectRootFallback();
  if (!projectRoot) {
    void vscode.window.showErrorMessage('Open or select a project folder before configuring Run and Debug.');
    return;
  }

  const framework = detectProjectFramework(projectRoot);
  const projectName = resolveMacleProjectName(projectRoot);
  ensureFrameworkScripts(projectRoot, framework);

  const vscodeDirectory = path.join(projectRoot, '.vscode');
  fs.mkdirSync(vscodeDirectory, { recursive: true });

  const launchPath = path.join(vscodeDirectory, 'launch.json');
  const launch = readOrInitLaunchJson(launchPath);
  if (framework === 'pure-macle') pruneStalePureMacleLaunchConfigs(launch);
  launch.configurations = mergeJsonArray(
    launch.configurations,
    buildLaunchConfigurations(framework, projectRoot),
    'name'
  );
  fs.writeFileSync(launchPath, JSON.stringify(launch, null, 2), 'utf8');

  const tasksPath = path.join(vscodeDirectory, 'tasks.json');
  let tasks: Record<string, unknown> = { version: '2.0.0', tasks: [] };
  if (fs.existsSync(tasksPath)) {
    try {
      tasks = parseJsonConfig(fs.readFileSync(tasksPath, 'utf8'));
    } catch {
      void vscode.window.showWarningMessage(
        'Existing tasks.json was invalid JSON; a valid task configuration will be created.'
      );
    }
  }
  tasks.tasks = mergeJsonArray(tasks.tasks, buildTaskConfigurations(framework, projectName), 'label');
  fs.writeFileSync(tasksPath, JSON.stringify(tasks, null, 2), 'utf8');

  const choice = await vscode.window.showInformationMessage(
    'Run and Debug configurations were added to .vscode/launch.json and .vscode/tasks.json.',
    'Open Launch'
  );
  if (choice === 'Open Launch') {
    await vscode.commands.executeCommand('workbench.action.debug.selectandstart');
  }
}
