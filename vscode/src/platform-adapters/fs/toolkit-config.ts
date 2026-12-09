import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';

export interface ToolkitConfig {
  download: { url: string; fileName: string; timeoutMs: number; redirectLimit: number };
  toolkit: {
    version: string;
    storageFolder: string;
    contentsFolder: string;
    uiFolder: string;
    compilerFolder: string;
    compilerExecutable?: string;
    simulatorFolder: string;
    ideFolder: string;
  };
  archives: {
    ui: string;
    compiler: string;
    simulator: string;
    ide: string;
    platformPrefix: string;
    platformSuffix: string;
  };
  officialExtension: {
    id: string;
    simulatorCommand: string;
    relativeSimulatorDirectory: string[];
    zipExtractorModule: string;
  };
  platforms: {
    darwin: {
      archiveLabel: string;
      simulatorDirectory: string;
      appName: string;
      executableRelativePath: string[];
    };
    win32: {
      archiveLabel: string;
      simulatorDirectory: string;
      executableName: string;
    };
    linux?: {
      archiveLabel: string;
      simulatorDirectory: string;
      url: string;
      fileName: string;
      folder?: string;
      executableName?: string;
      webEntry?: string;
      port?: number;
    };
  };
  webSimulator?: {
    url: string;
    fileName: string;
    folder?: string;
    entry?: string;
    port?: number;
  };
}

let cachedToolkitConfig: ToolkitConfig | undefined;

export function resetToolkitConfigCache(): void {
  cachedToolkitConfig = undefined;
}

export function expandUserPath(inputPath: string): string {
  if (inputPath.startsWith('~/') || inputPath === '~') {
    return path.join(os.homedir(), inputPath.slice(inputPath === '~' ? 1 : 2));
  }
  return inputPath;
}

export function toolkitConfigPath(context?: vscode.ExtensionContext): string {
  if (context) {
    const override = vscode.workspace
      .getConfiguration('macle.toolkit')
      .get<string>('configFile', '')
      .trim();
    if (override) {
      const expanded = expandUserPath(override);
      return path.isAbsolute(expanded)
        ? expanded
        : path.resolve(context.extensionPath, expanded);
    }
    return path.join(context.extensionPath, 'media', 'toolkit-config.json');
  }

  const defaultMedia = path.resolve(__dirname, '..', 'media', 'toolkit-config.json');
  if (fs.existsSync(defaultMedia)) {
    return defaultMedia;
  }
  return path.resolve(__dirname, 'media', 'toolkit-config.json');
}

export function loadToolkitConfig(context?: vscode.ExtensionContext): ToolkitConfig {
  if (cachedToolkitConfig) return cachedToolkitConfig;
  const configPath = toolkitConfigPath(context);
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as ToolkitConfig;

  try {
    const macleConfig = vscode.workspace.getConfiguration('macle');
    const downloadUrl = macleConfig.get<string>('toolkit.downloadUrl')?.trim();
    if (downloadUrl) parsed.download.url = downloadUrl;

    const version = macleConfig.get<string>('toolkit.version')?.trim();
    if (version) parsed.toolkit.version = version;

    const linuxUrl = macleConfig.get<string>('simulator.linuxUrl')?.trim();
    if (linuxUrl && parsed.platforms.linux) parsed.platforms.linux.url = linuxUrl;

    const webUrl = macleConfig.get<string>('simulator.webUrl')?.trim();
    if (webUrl && parsed.webSimulator) parsed.webSimulator.url = webUrl;
  } catch {
    // VS Code workspace config may be unavailable outside the extension host.
  }

  cachedToolkitConfig = parsed;
  return parsed;
}
