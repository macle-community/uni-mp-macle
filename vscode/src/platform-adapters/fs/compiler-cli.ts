import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { expandUserPath, loadToolkitConfig, type ToolkitConfig } from './toolkit-config';

export {
  expandUserPath,
  loadToolkitConfig,
  resetToolkitConfigCache,
  toolkitConfigPath,
  type ToolkitConfig,
} from './toolkit-config';

export interface ResolvedCompiler {
  command: string;
  argsPrefix: string[];
}

export interface MacleTargetPaths {
  projectName: string;
  compileRoot: string;
  compileApp: string;
  debugApp: string;
  releaseApp: string;
}

export function resolveMacleProjectName(projectRoot: string): string {
  try {
    const configPath = path.join(projectRoot, 'project.config.json');
    if (fs.existsSync(configPath)) {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectname?: string };
      if (config.projectname && typeof config.projectname === 'string') {
        return config.projectname.trim();
      }
    }
  } catch {
    // fallback
  }

  try {
    const pkgPath = path.join(projectRoot, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { name?: string };
      if (pkg.name && typeof pkg.name === 'string') {
        return pkg.name.trim();
      }
    }
  } catch {
    // fallback
  }

  return path.basename(projectRoot);
}

export function getMacleTargetPaths(projectRoot: string): MacleTargetPaths {
  const projectName = resolveMacleProjectName(projectRoot);
  const home = os.homedir();
  const compileRoot = path.join(home, '.macle', 'target', 'compile', projectName);
  const compileApp = path.join(compileRoot, 'app');
  return {
    projectName,
    compileRoot,
    compileApp,
    debugApp: path.join(home, '.macle', 'target', 'compose', projectName, 'root', 'debug', 'app'),
    releaseApp: compileApp,
  };
}

function firstExistingCompiler(candidates: string[]): ResolvedCompiler | undefined {
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  return found ? { command: process.execPath || 'node', argsPrefix: [found] } : undefined;
}

function findCompilerInLocalToolkits(
  config: ToolkitConfig,
  context: vscode.ExtensionContext | undefined,
  compilerFolder: string,
  compilerArchiveName: string,
  compilerExecutable: string
): ResolvedCompiler | undefined {
  const localToolkitSetting = vscode.workspace
    .getConfiguration('macle.toolkit')
    .get<string>('localPath', '')
    .trim();
  const localToolkitState = context?.globalState.get<string>('macle.toolkit.localPath');
  const localToolkitCandidates = [
    localToolkitSetting ? expandUserPath(localToolkitSetting) : '',
    localToolkitState ? expandUserPath(localToolkitState) : '',
    path.join(os.homedir(), 'macle', 'DevToolkit_26.6.0'),
    path.join(os.homedir(), 'macle', 'DevToolkit_25.9.0'),
  ].filter(Boolean);

  for (const localToolkit of localToolkitCandidates) {
    if (!fs.existsSync(localToolkit)) continue;
    const found = firstExistingCompiler([
      path.join(localToolkit, compilerFolder, compilerExecutable),
      path.join(localToolkit, compilerArchiveName, compilerExecutable),
      path.join(localToolkit, config.toolkit.contentsFolder, compilerArchiveName, compilerExecutable),
      path.join(localToolkit, 'DevToolkit_26.6.0-LG0001', 'Macle_26.6.0-LG0001_Engine_Compiler', compilerExecutable),
      path.join(localToolkit, 'Macle_25.9.0_Engine_Compiler', compilerExecutable),
    ]);
    if (found) return found;
  }
  return undefined;
}

function findCompilerInGlobalStorage(
  config: ToolkitConfig,
  context: vscode.ExtensionContext,
  compilerFolder: string,
  compilerArchiveName: string,
  compilerExecutable: string
): ResolvedCompiler | undefined {
  try {
    const toolkitRoot = path.join(
      context.globalStorageUri.fsPath,
      config.toolkit.storageFolder,
      config.toolkit.version
    );
    return firstExistingCompiler([
      path.join(toolkitRoot, compilerFolder, compilerExecutable),
      path.join(toolkitRoot, config.toolkit.contentsFolder, compilerArchiveName, compilerExecutable),
    ]);
  } catch {
    return undefined;
  }
}

export function resolveMacleCompiler(context?: vscode.ExtensionContext): ResolvedCompiler | undefined {
  const customPathRaw = vscode.workspace.getConfiguration('macle').get<string>('compiler.path')?.trim();
  const customPath = customPathRaw ? expandUserPath(customPathRaw) : '';
  if (customPath && fs.existsSync(customPath)) {
    return customPath.endsWith('.js')
      ? { command: process.execPath || 'node', argsPrefix: [customPath] }
      : { command: customPath, argsPrefix: [] };
  }

  try {
    const config = loadToolkitConfig(context);
    const compilerFolder = config.toolkit.compilerFolder || 'engine-compiler';
    const compilerExecutable = config.toolkit.compilerExecutable || 'bin/index.js';
    const compilerArchiveName =
      config.archives.compiler?.replace(/\.zip$/i, '') || 'Macle_26.6.0-LG0001_Engine_Compiler';

    const localMatch = findCompilerInLocalToolkits(
      config,
      context,
      compilerFolder,
      compilerArchiveName,
      compilerExecutable
    );
    if (localMatch) return localMatch;

    if (context) {
      const storageMatch = findCompilerInGlobalStorage(
        config,
        context,
        compilerFolder,
        compilerArchiveName,
        compilerExecutable
      );
      if (storageMatch) return storageMatch;
    }
  } catch {
    // ignore
  }

  // 3. User local bin directory (~/.local/bin/macle-compiler)
  const userLocalBin = path.join(os.homedir(), '.local', 'bin', 'macle-compiler');
  if (fs.existsSync(userLocalBin)) {
    return { command: userLocalBin, argsPrefix: [] };
  }

  // 4. Default CLI executable in PATH
  return { command: 'macle-compiler', argsPrefix: [] };
}
