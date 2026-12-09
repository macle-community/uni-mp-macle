import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { ProjectFramework } from './project-detection';
import { buildTaroCliArgs, promptTaroInitOptions } from './project-scaffold-taro';
import { configureRunAndDebug } from './run-debug-config';

function packageManagerCommand(): { command: string; npxArgs: string[] } {
  const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return { command: executable, npxArgs: [] };
}

async function resolveProjectDestination(): Promise<string | undefined> {
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Create Project Folder',
    title: 'Choose the parent folder for the new project',
  });
  return selected?.[0]?.fsPath;
}

function quoteShellArg(arg: string): string {
  if (/^[A-Za-z0-9_./:@=-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

async function createTerminalProject(
  framework: ProjectFramework,
  projectName: string,
  destination: string
): Promise<string | undefined> {
  const projectRoot = path.join(destination, projectName);
  if (fs.existsSync(projectRoot)) {
    throw new Error(`The project folder already exists: ${projectRoot}`);
  }

  const manager = packageManagerCommand();
  let args: string[];
  let commandName: string;
  if (framework === 'taro-react') {
    const taroOpts = await promptTaroInitOptions(projectName);
    if (!taroOpts) return undefined;
    args = buildTaroCliArgs(manager.npxArgs, projectName, taroOpts);
    commandName = 'Taro React';
  } else {
    args = [...manager.npxArgs, '--yes', 'degit', 'dcloudio/uni-preset-vue#vite-ts', projectName];
    commandName = 'uni-app Vue';
  }

  const terminal = vscode.window.createTerminal({
    name: `Create ${commandName} Project`,
    cwd: destination,
  });
  terminal.show();
  const baseCommand = [manager.command, ...args.map(quoteShellArg)].join(' ');
  if (framework === 'uni-vue') {
    terminal.sendText(`${baseCommand} && cd ${quoteShellArg(projectName)} && npm install`);
  } else {
    terminal.sendText(baseCommand);
  }
  return projectRoot;
}

export async function createPureMacleProject(
  projectName: string,
  destination: string
): Promise<string> {
  const projectRoot = path.join(destination, projectName);
  if (fs.existsSync(projectRoot)) {
    throw new Error(`The project folder already exists: ${projectRoot}`);
  }

  fs.mkdirSync(projectRoot, { recursive: true });
  const pagesIndexDir = path.join(projectRoot, 'pages', 'index');
  fs.mkdirSync(pagesIndexDir, { recursive: true });

  const projectConfig = { description: 'project config file', projectname: projectName, setting: { es5: false } };
  const appJson = {
    pages: ['pages/index/index'],
    window: {
      backgroundTextStyle: 'light',
      navigationBarBackgroundColor: '#ffffff',
      navigationBarTitleText: projectName,
      navigationBarTextStyle: 'black',
      capsuleTheme: 'light',
    },
    style: 'v2',
    sitemapLocation: 'sitemap.json',
  };

  fs.writeFileSync(path.join(projectRoot, 'project.config.json'), JSON.stringify(projectConfig, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(projectRoot, 'app.json'), JSON.stringify(appJson, null, 2) + '\n', 'utf8');
  fs.writeFileSync(
    path.join(projectRoot, 'app.js'),
    `// app.js\nApp({\n  onLaunch() {\n    console.log('App launched');\n  },\n  onShow() {\n    console.log('App shown');\n  }\n});\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(projectRoot, 'app.mass'),
    `/**app.mass**/\n.container {\n  height: 100%;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: space-between;\n  padding: 100rpx 0;\n  box-sizing: border-box;\n  background-color: white;\n}\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(pagesIndexDir, 'index.json'), `{\n  "usingComponents": {}\n}\n`, 'utf8');
  fs.writeFileSync(
    path.join(pagesIndexDir, 'index.maml'),
    `<!--pages/index/index.maml-->\n<view class="container">\n  <text class="title">{{motto}}</text>\n</view>\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(pagesIndexDir, 'index.mass'),
    `/**pages/index/index.mass**/\n.title {\n  font-size: 36rpx;\n  color: #333333;\n  font-weight: bold;\n}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(pagesIndexDir, 'index.js'),
    `// pages/index/index.js\nPage({\n  data: {\n    motto: 'Hello Macle'\n  },\n  onLoad(options) {},\n  onReady() {},\n  onShow() {},\n  onHide() {},\n  onUnload() {}\n});\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(projectRoot, '.gitignore'), `node_modules/\ndist/\n.macle/\n.DS_Store\n`, 'utf8');

  await configureRunAndDebug(projectRoot);
  return projectRoot;
}

export async function createMacleProject(): Promise<void> {
  const framework = await vscode.window.showQuickPick(
    [
      {
        label: 'Pure Macle',
        description: 'Create a native Pure Macle mini program (.maml, .mass, .sjs, ma.*)',
        framework: 'pure-macle' as const,
      },
      { label: 'Vue + uni-app', description: 'Create a Vue 3 + Vite uni-app project', framework: 'uni-vue' as const },
      { label: 'React + Taro', description: 'Create a Taro React project', framework: 'taro-react' as const },
    ],
    { title: 'New Macle Project', placeHolder: 'Choose a framework' }
  );
  if (!framework) return;

  const projectName = (
    await vscode.window.showInputBox({
      prompt: 'Project name',
      placeHolder: 'my-macle-project',
      validateInput: (value) =>
        /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) ? undefined : 'Use letters, numbers, dots, underscores, or hyphens.',
    })
  )?.trim();
  if (!projectName) return;

  const destination = await resolveProjectDestination();
  if (!destination) return;

  try {
    if (framework.framework === 'pure-macle') {
      const projectRoot = await createPureMacleProject(projectName, destination);
      const choice = await vscode.window.showInformationMessage(`Created Pure Macle project at ${projectRoot}.`, 'Open Project');
      if (choice === 'Open Project') {
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(projectRoot));
      }
    } else {
      const projectRoot = await createTerminalProject(framework.framework, projectName, destination);
      if (!projectRoot) return;
      void vscode.window.showInformationMessage(
        `Creating ${framework.label} project in ${projectRoot}. VS Code will open the project after the scaffold terminal finishes.`
      );
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not create the project: ${String(error)}`);
  }
}
