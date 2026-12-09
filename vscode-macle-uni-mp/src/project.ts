import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { resolveMacleProjectName } from './compiler-cli';

export type ProjectFramework = 'taro-react' | 'uni-vue' | 'pure-macle';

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

interface TaroInitOptions {
  description: string;
  typescript: boolean;
  buildEs5: boolean;
  css: 'Sass' | 'Less' | 'Stylus' | 'None';
  compiler: 'Webpack5' | 'Vite';
  npm: 'npm' | 'pnpm' | 'yarn';
}

async function promptTaroInitOptions(projectName: string): Promise<TaroInitOptions | undefined> {
  const description = await vscode.window.showInputBox({
    title: 'Taro Project Description',
    prompt: 'Enter a short project description',
    value: `${projectName} Taro React mini program`,
  });
  if (description === undefined) return undefined;

  const tsPick = await vscode.window.showQuickPick(
    [
      { label: 'Yes (TypeScript)', value: true },
      { label: 'No (JavaScript)', value: false },
    ],
    { title: 'Use TypeScript?', placeHolder: 'Select language' }
  );
  if (!tsPick) return undefined;

  const cssPick = await vscode.window.showQuickPick(
    [
      { label: 'Less', value: 'Less' as const },
      { label: 'Sass', value: 'Sass' as const },
      { label: 'Stylus', value: 'Stylus' as const },
      { label: 'None', value: 'None' as const },
    ],
    { title: 'CSS Preprocessor', placeHolder: 'Select CSS preprocessor' }
  );
  if (!cssPick) return undefined;

  const compilerPick = await vscode.window.showQuickPick(
    [
      { label: 'Webpack5', value: 'Webpack5' as const },
      { label: 'Vite', value: 'Vite' as const },
    ],
    { title: 'Build Compiler', placeHolder: 'Select bundler / compiler' }
  );
  if (!compilerPick) return undefined;

  const npmPick = await vscode.window.showQuickPick(
    [
      { label: 'npm', value: 'npm' as const },
      { label: 'pnpm', value: 'pnpm' as const },
      { label: 'yarn', value: 'yarn' as const },
    ],
    { title: 'Package Manager', placeHolder: 'Select package manager' }
  );
  if (!npmPick) return undefined;

  const es5Pick = await vscode.window.showQuickPick(
    [
      { label: 'No (Recommended)', value: false },
      { label: 'Yes (Compile to ES5)', value: true },
    ],
    { title: 'Compile to ES5?', placeHolder: 'Choose whether to transpile to ES5' }
  );
  if (!es5Pick) return undefined;

  return {
    description: description.trim() || `${projectName} Taro React mini program`,
    typescript: tsPick.value,
    buildEs5: es5Pick.value,
    css: cssPick.value,
    compiler: compilerPick.value,
    npm: npmPick.value,
  };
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
    args = [
      ...manager.npxArgs,
      '--yes',
      '@tarojs/cli',
      'init',
      projectName,
      '--name',
      projectName,
      '--description',
      taroOpts.description,
      taroOpts.typescript ? '--typescript' : '--no-typescript',
      taroOpts.buildEs5 ? '--build-es5' : '--no-build-es5',
      '--framework',
      'React',
      '--compiler',
      taroOpts.compiler,
      '--css',
      taroOpts.css,
      '--npm',
      taroOpts.npm,
      '--template',
      'default',
      '--autoInstall',
    ];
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

  const projectConfig = {
    description: 'project config file',
    projectname: projectName,
    setting: {
      es5: false,
    },
  };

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

  const appJs = `// app.js\nApp({\n  onLaunch() {\n    console.log('App launched');\n  },\n  onShow() {\n    console.log('App shown');\n  }\n});\n`;

  const appMass = `/**app.mass**/\n.container {\n  height: 100%;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: space-between;\n  padding: 100rpx 0;\n  box-sizing: border-box;\n  background-color: white;\n}\n`;

  const pagesIndexDir = path.join(projectRoot, 'pages', 'index');
  fs.mkdirSync(pagesIndexDir, { recursive: true });

  const pageJson = `{\n  "usingComponents": {}\n}\n`;
  const pageMaml = `<!--pages/index/index.maml-->\n<view class="container">\n  <text class="title">{{motto}}</text>\n</view>\n`;
  const pageMass = `/**pages/index/index.mass**/\n.title {\n  font-size: 36rpx;\n  color: #333333;\n  font-weight: bold;\n}\n`;
  const pageJs = `// pages/index/index.js\nPage({\n  data: {\n    motto: 'Hello Macle'\n  },\n  onLoad(options) {},\n  onReady() {},\n  onShow() {},\n  onHide() {},\n  onUnload() {}\n});\n`;
  const gitignore = `node_modules/\ndist/\n.macle/\n.DS_Store\n`;

  fs.writeFileSync(path.join(projectRoot, 'project.config.json'), JSON.stringify(projectConfig, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(projectRoot, 'app.json'), JSON.stringify(appJson, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(projectRoot, 'app.js'), appJs, 'utf8');
  fs.writeFileSync(path.join(projectRoot, 'app.mass'), appMass, 'utf8');
  fs.writeFileSync(path.join(pagesIndexDir, 'index.json'), pageJson, 'utf8');
  fs.writeFileSync(path.join(pagesIndexDir, 'index.maml'), pageMaml, 'utf8');
  fs.writeFileSync(path.join(pagesIndexDir, 'index.mass'), pageMass, 'utf8');
  fs.writeFileSync(path.join(pagesIndexDir, 'index.js'), pageJs, 'utf8');
  fs.writeFileSync(path.join(projectRoot, '.gitignore'), gitignore, 'utf8');

  await configureRunAndDebug(projectRoot);
  return projectRoot;
}

export function detectProjectFramework(projectRoot: string): ProjectFramework {
  const packageJsonPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(packageJsonPath)) {
    try {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      const dependencies = {
        ...packageJson.dependencies,
        ...packageJson.devDependencies,
      };
      if (dependencies['@tarojs/taro'] || dependencies['@tarojs/cli']) return 'taro-react';
      if (dependencies['@dcloudio/vite-plugin-uni'] || dependencies['@dcloudio/uni-app']) return 'uni-vue';
    } catch {
      // ignore
    }
  }

  if (
    fs.existsSync(path.join(projectRoot, 'pages.json')) ||
    fs.existsSync(path.join(projectRoot, 'src', 'pages.json'))
  ) {
    return 'uni-vue';
  }

  if (
    fs.existsSync(path.join(projectRoot, 'project.config.json')) ||
    (fs.existsSync(path.join(projectRoot, 'app.json')) &&
      (fs.existsSync(path.join(projectRoot, 'app.mass')) || fs.existsSync(path.join(projectRoot, 'app.js'))))
  ) {
    return 'pure-macle';
  }

  return 'uni-vue';
}

export async function createMacleProject(): Promise<void> {
  const framework = await vscode.window.showQuickPick(
    [
      {
        label: 'Pure Macle',
        description: 'Create a native Pure Macle mini program (.maml, .mass, .sjs, ma.*)',
        framework: 'pure-macle' as const,
      },
      {
        label: 'Vue + uni-app',
        description: 'Create a Vue 3 + Vite uni-app project',
        framework: 'uni-vue' as const,
      },
      {
        label: 'React + Taro',
        description: 'Create a Taro React project',
        framework: 'taro-react' as const,
      },
    ],
    { title: 'New Macle Project', placeHolder: 'Choose a framework' }
  );
  if (!framework) return;

  const projectName = (await vscode.window.showInputBox({
    prompt: 'Project name',
    placeHolder: 'my-macle-project',
    validateInput: (value) =>
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
        ? undefined
        : 'Use letters, numbers, dots, underscores, or hyphens.',
  }))?.trim();
  if (!projectName) return;

  const destination = await resolveProjectDestination();
  if (!destination) return;

  try {
    if (framework.framework === 'pure-macle') {
      const projectRoot = await createPureMacleProject(projectName, destination);
      const choice = await vscode.window.showInformationMessage(
        `Created Pure Macle project at ${projectRoot}.`,
        'Open Project'
      );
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

function readStringToken(source: string, start: number): { text: string; nextIndex: number } {
  let text = source[start];
  let escaped = false;
  let index = start + 1;
  while (index < source.length) {
    const char = source[index];
    text += char;
    index += 1;
    if (escaped) {
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (char === '"') {
      break;
    }
  }
  return { text, nextIndex: index };
}

function parseJsonConfig(source: string): Record<string, unknown> {
  let normalized = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '"') {
      const token = readStringToken(source, index);
      normalized += token.text;
      index = token.nextIndex;
      continue;
    }
    if (char === '/' && next === '/') {
      const eol = source.indexOf('\n', index);
      index = eol === -1 ? source.length : eol + 1;
      normalized += '\n';
      continue;
    }
    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
      normalized += ' ';
      continue;
    }
    normalized += char;
    index += 1;
  }
  return JSON.parse(normalized.replace(/,(\s*[}\]])/g, '$1')) as Record<string, unknown>;
}

function mergeJsonArray(
  existing: unknown,
  additions: unknown[],
  idField: string
): unknown[] {
  const existingItems = Array.isArray(existing) ? existing : [];
  const ids = new Set(
    existingItems
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => String(item[idField] ?? ''))
  );
  return [
    ...existingItems,
    ...additions.filter((item) => {
      if (!item || typeof item !== 'object') return true;
      const id = String((item as Record<string, unknown>)[idField] ?? '');
      return id ? !ids.has(id) : true;
    }),
  ];
}

function pluginConfigPath(root: string): string | undefined {
  for (const name of [
    'vite.config.ts',
    'vite.config.mts',
    'vite.config.js',
    'vite.config.mjs',
    'vite.config.cts',
    'vite.config.cjs',
  ]) {
    const configPath = path.join(root, name);
    if (fs.existsSync(configPath)) return configPath;
  }
  return undefined;
}

function replaceQuotedImport(statement: string, quote: string, pluginImport: string): string {
  const qStart = statement.indexOf(quote);
  const qEnd = statement.lastIndexOf(quote);
  if (qStart < 0 || qEnd <= qStart) return statement;
  return `${statement.slice(0, qStart + 1)}${pluginImport}${statement.slice(qEnd)}`;
}

function addPluginToConfig(
  config: string,
  pluginImport: string,
  commonJs: boolean
): string | undefined {
  const imported = commonJs
    ? config.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\((['"])@macle(?:-community)?\/uni-mp\2\)/)
    : config.match(/import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])@macle(?:-community)?\/uni-mp\2/);
  const bundledImport = commonJs
    ? config.match(
        /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\((['"])[^'"]*macle-uni-mp\.cjs\2\)/
      )
    : config.match(
        /import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])[^'"]*macle-uni-mp\.cjs\2/
      );
  let next = config;
  let pluginName = 'macleUniPlugin';

  if (imported) {
    pluginName = imported[1];
    if (pluginImport.startsWith('@macle')) {
      next = next.replace(imported[0], imported[0].replace(/@macle(?:-community)?\/uni-mp/, pluginImport));
    }
  } else if (bundledImport) {
    pluginName = bundledImport[1];
    if (pluginImport.startsWith('@macle')) {
      next = next.replace(bundledImport[0], replaceQuotedImport(bundledImport[0], bundledImport[2], pluginImport));
    }
  } else {
    const importStatement = commonJs
      ? `const ${pluginName} = require(${JSON.stringify(pluginImport)});`
      : `import ${pluginName} from ${JSON.stringify(pluginImport)};`;
    next = `${importStatement}\n${next}`;
  }

  const call = `${pluginName}({ sourceMaps: true, isAutoOpenReport: false })`;
  if (new RegExp(`\\b${pluginName}\\s*\\(`).test(next)) return next;

  const pluginsProperty = /plugins\s*:\s*\[/;
  if (pluginsProperty.test(next)) {
    return next.replace(pluginsProperty, (match) => `${match}\n      ${call},`);
  }

  const configObject =
    /(defineConfig\s*\(\s*\{|export\s+default\s*\{|module\.exports\s*=\s*\{|exports\.default\s*=\s*\{)/;
  if (configObject.test(next)) {
    return next.replace(configObject, (match) => `${match}\n  plugins: [${call}],`);
  }
  return undefined;
}

function hasInstalledUniMpPackage(root: string): boolean {
  return (
    fs.existsSync(path.join(root, 'node_modules', '@macle-community', 'uni-mp', 'package.json')) ||
    fs.existsSync(path.join(root, 'node_modules', '@macle', 'uni-mp', 'package.json'))
  );
}

export function configureProject(root: string, silent = false): string | undefined {
  const hasNpmPkg = hasInstalledUniMpPackage(root);
  const corePath = path.join(__dirname, 'macle-uni-mp.cjs');
  if (!hasNpmPkg && !fs.existsSync(corePath)) {
    if (!silent) {
      void vscode.window.showErrorMessage(
        'The bundled Macle compiler is missing. Rebuild the VS Code extension package.'
      );
    }
    return undefined;
  }
  try {
    let pluginImport = '@macle-community/uni-mp';
    if (!hasNpmPkg) {
      const projectCorePath = path.join(root, 'node_modules', '.cache', 'macle-uni-mp.cjs');
      fs.mkdirSync(path.dirname(projectCorePath), { recursive: true });
      fs.copyFileSync(corePath, projectCorePath);
      pluginImport = './node_modules/.cache/macle-uni-mp.cjs';
    }
    const configPath = pluginConfigPath(root);

    if (!configPath) {
      const newConfigPath = path.join(root, 'vite.config.mjs');
      const source = `import { defineConfig } from 'vite';\nimport macleUniPlugin from ${JSON.stringify(pluginImport)};\n\nexport default defineConfig({\n  plugins: [macleUniPlugin({ sourceMaps: true, isAutoOpenReport: false })],\n});\n`;
      fs.writeFileSync(newConfigPath, source, 'utf8');
      return newConfigPath;
    }

    const original = fs.readFileSync(configPath, 'utf8');
    const commonJs = /\.(?:cjs|cts)$/.test(configPath);
    const updated = addPluginToConfig(original, pluginImport, commonJs);
    if (!updated) {
      if (!silent) {
        void vscode.window.showErrorMessage(
          `Could not safely add the Macle plugin to ${path.basename(configPath)}. Add the bundled plugin to the Vite plugins array manually.`
        );
      }
      return undefined;
    }
    if (updated !== original) fs.writeFileSync(configPath, updated, 'utf8');
    return configPath;
  } catch (error) {
    if (!silent) {
      void vscode.window.showErrorMessage(`Could not prepare the Macle compiler: ${String(error)}`);
    }
    return undefined;
  }
}

export function ensureUniMaclePluginInjected(root: string): boolean {
  if (detectProjectFramework(root) !== 'uni-vue') return false;
  if (!fs.existsSync(path.join(root, 'package.json'))) return false;
  const configPath = pluginConfigPath(root);
  if (!configPath) return false;

  try {
    const content = fs.readFileSync(configPath, 'utf8');
    const corePath = path.join(__dirname, 'macle-uni-mp.cjs');
    const cachedPlugin = path.join(root, 'node_modules', '.cache', 'macle-uni-mp.cjs');
    const hasNpmPlugin =
      content.includes('@macle-community/uni-mp') || content.includes('@macle/uni-mp');
    if (hasNpmPlugin && hasInstalledUniMpPackage(root)) {
      return true;
    }
    const hasPlugin = content.includes('macle-uni-mp.cjs') || hasNpmPlugin;
    if (hasPlugin && fs.existsSync(cachedPlugin)) {
      if (fs.existsSync(corePath)) {
        const coreStat = fs.statSync(corePath);
        const cachedStat = fs.statSync(cachedPlugin);
        if (
          coreStat.size !== cachedStat.size ||
          !fs.readFileSync(corePath).equals(fs.readFileSync(cachedPlugin))
        ) {
          fs.copyFileSync(corePath, cachedPlugin);
        }
      }
      return true;
    }
  } catch {
    return false;
  }

  return Boolean(configureProject(root, true));
}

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
    // Keep configuration going even if package.json has parsing issues
  }
}

function readOrInitLaunchJson(launchPath: string): Record<string, unknown> {
  if (!fs.existsSync(launchPath)) return { version: '0.2.0', configurations: [] };
  try {
    return parseJsonConfig(fs.readFileSync(launchPath, 'utf8'));
  } catch {
    void vscode.window.showWarningMessage('Existing launch.json was invalid JSON; a valid launch configuration will be created.');
    return { version: '0.2.0', configurations: [] };
  }
}

function pruneStalePureMacleLaunchConfigs(launch: Record<string, unknown>): void {
  const staleNames = new Set([
    'Macle: Compile & Debug Pure Macle',
    'Macle: Build & Run Pure Macle (Terminal)',
    'Macle: Compile Pure Macle (Debug)',
    'Macle: Run Pure Macle in Simulator',
  ]);
  if (!Array.isArray(launch.configurations)) return;
  launch.configurations = launch.configurations.filter(
    (cfg) => !cfg || typeof cfg !== 'object' || !staleNames.has(String((cfg as Record<string, unknown>).name ?? ''))
  );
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

  let launchConfigurations: Array<Record<string, unknown>>;
  if (framework === 'pure-macle') {
    pruneStalePureMacleLaunchConfigs(launch);
    launchConfigurations = [
      {
        name: 'Macle: Build & Run with Simulator',
        type: 'pwa-chrome',
        request: 'launch',
        url: 'http://localhost:30000',
        webRoot: '${workspaceFolder}',
        preLaunchTask: 'Macle: Build & Run with Simulator',
      },
    ];
  } else if (framework === 'taro-react') {
    launchConfigurations = [
      {
        name: 'Macle: Run Taro React in H5',
        type: 'pwa-chrome',
        request: 'launch',
        url: 'http://localhost:10086',
        webRoot: projectRoot,
        preLaunchTask: 'Macle: Start Taro H5',
      },
      {
        name: 'Macle: Debug Taro React in Macle',
        type: 'node',
        request: 'launch',
        runtimeExecutable: process.platform === 'win32' ? 'npm.cmd' : 'npm',
        runtimeArgs: ['run', 'dev:macle'],
        cwd: projectRoot,
        console: 'integratedTerminal',
        env: {
          NODE_ENV: 'development',
        },
      },
    ];
  } else {
    launchConfigurations = [
      {
        name: 'Macle: Run Vue in H5',
        type: 'pwa-chrome',
        request: 'launch',
        url: 'http://localhost:5173',
        webRoot: projectRoot,
        preLaunchTask: 'Macle: Start Vue H5',
      },
      {
        name: 'Macle: Debug Vue in Macle',
        type: 'node',
        request: 'launch',
        runtimeExecutable: process.platform === 'win32' ? 'npm.cmd' : 'npm',
        runtimeArgs: ['run', 'dev:macle'],
        cwd: projectRoot,
        console: 'integratedTerminal',
        env: {
          UNI_PLATFORM: 'mp-weixin',
          UNI_CUSTOM_PLATFORM: 'mp-macle',
          UNI_OUTPUT_DIR: '${workspaceFolder}/dist/dev/mp-macle',
          NODE_ENV: 'development',
        },
      },
    ];
  }

  launch.configurations = mergeJsonArray(launch.configurations, launchConfigurations, 'name');
  fs.writeFileSync(launchPath, JSON.stringify(launch, null, 2), 'utf8');

  const tasksPath = path.join(vscodeDirectory, 'tasks.json');
  let tasks: Record<string, unknown> = { version: '2.0.0', tasks: [] };
  if (fs.existsSync(tasksPath)) {
    try {
      tasks = parseJsonConfig(fs.readFileSync(tasksPath, 'utf8'));
    } catch {
      void vscode.window.showWarningMessage('Existing tasks.json was invalid JSON; a valid task configuration will be created.');
    }
  }

  let taskConfigurations: Array<Record<string, unknown>>;
  if (framework === 'pure-macle') {
    taskConfigurations = [
      {
        label: 'Macle: Compile Pure Macle (Debug)',
        type: 'shell',
        command: `macle-compiler -s "\${workspaceFolder}" -t "\${userHome}/.macle/target/compile/${projectName}/app" -d`,
        problemMatcher: [],
      },
      {
        label: 'Macle: Start Simulator',
        type: 'shell',
        command: `macle-simulator -s "\${userHome}/.macle/target/compile/${projectName}" -r "\${workspaceFolder}" || npx --yes @macle-community/simulator-web -s "\${userHome}/.macle/target/compile/${projectName}/app" -p 30000 -w -o`,
        isBackground: true,
        problemMatcher: {
          owner: 'macle-simulator',
          pattern: { regexp: '^' },
          background: {
            activeOnStart: true,
            beginsPattern: '.*(?:Macle|Starting Macle|Simulator running|DevTools listening).*',
            endsPattern: '.*(?:Local URL|http://localhost|Simulator running|DevTools listening).*',
          },
        },
      },
      {
        label: 'Macle: Build & Run with Simulator',
        dependsOrder: 'sequence',
        dependsOn: [
          'Macle: Compile Pure Macle (Debug)',
          'Macle: Start Simulator',
        ],
        problemMatcher: [],
      },
      {
        label: 'Macle: Compile Pure Macle (Release)',
        type: 'shell',
        command: `macle-compiler -s "\${workspaceFolder}" -t "\${userHome}/.macle/target/compile/${projectName}/app"`,
        problemMatcher: [],
      },
    ];
  } else if (framework === 'taro-react') {
    taskConfigurations = [
      {
        label: 'Macle: Start Taro H5',
        type: 'npm',
        script: 'dev:h5',
        isBackground: true,
        problemMatcher: {
          owner: 'taro',
          pattern: { regexp: '^' },
          background: {
            activeOnStart: true,
            beginsPattern: '.*',
            endsPattern: '.*(?:Local|localhost).*',
          },
        },
      },
      {
        label: 'Macle: Compile Taro for Macle',
        type: 'npm',
        script: 'build:macle',
        problemMatcher: [],
      },
    ];
  } else {
    taskConfigurations = [
      {
        label: 'Macle: Start Vue H5',
        type: 'npm',
        script: 'dev:h5',
        isBackground: true,
        problemMatcher: {
          owner: 'uni-app',
          pattern: { regexp: '^' },
          background: {
            activeOnStart: true,
            beginsPattern: '.*',
            endsPattern: '.*(?:Local|localhost).*',
          },
        },
      },
      {
        label: 'Macle: Compile Vue for Macle',
        type: 'npm',
        script: 'build:macle',
        problemMatcher: [],
      },
    ];
  }

  tasks.tasks = mergeJsonArray(tasks.tasks, taskConfigurations, 'label');
  fs.writeFileSync(tasksPath, JSON.stringify(tasks, null, 2), 'utf8');

  const choice = await vscode.window.showInformationMessage(
    'Run and Debug configurations were added to .vscode/launch.json and .vscode/tasks.json.',
    'Open Launch'
  );
  if (choice === 'Open Launch') {
    await vscode.commands.executeCommand('workbench.action.debug.selectandstart');
  }
}

function projectRootFallback(): string | undefined {
  const activeDocument = vscode.window.activeTextEditor?.document.uri;
  const folder =
    (activeDocument ? vscode.workspace.getWorkspaceFolder(activeDocument) : undefined) ??
    vscode.workspace.workspaceFolders?.[0];
  return folder?.uri.fsPath;
}
