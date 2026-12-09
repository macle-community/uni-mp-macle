import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { expandUserPath, loadToolkitConfig } from '../fs/compiler-cli';
import { findOfficialExtensionPath } from './official-sync';

export interface ResolvedLinuxSimulator {
  dir: string;
  executable?: string;
  webScript: string;
}

function findCustomLinuxSimulator(
  macleConfig: vscode.WorkspaceConfiguration,
  simName: string
): { dir: string; executable: string } | undefined {
  const customSimPath = macleConfig.get<string>('simulator.path')?.trim();
  if (!customSimPath) return undefined;
  const expanded = expandUserPath(customSimPath);
  if (!fs.existsSync(expanded)) return undefined;
  const isDir = fs.statSync(expanded).isDirectory();
  const dir = isDir ? expanded : path.dirname(expanded);
  const exe = isDir ? path.join(expanded, simName) : expanded;
  return fs.existsSync(exe) ? { dir, executable: exe } : undefined;
}

function findToolkitLinuxSimulator(
  context: vscode.ExtensionContext,
  config: ReturnType<typeof loadToolkitConfig>,
  macleConfig: vscode.WorkspaceConfiguration,
  simName: string
): { dir: string; executable: string } | undefined {
  const officialExtPath = findOfficialExtensionPath(context);
  const localSetting = macleConfig.get<string>('toolkit.localPath')?.trim();
  const localState = context.globalState.get<string>('macle.toolkit.localPath');
  const toolkitRoots = [
    localSetting ? expandUserPath(localSetting) : '',
    localState ? expandUserPath(localState) : '',
    officialExtPath ? path.join(officialExtPath, 'src', 'utils') : '',
    path.join(os.homedir(), 'macle', 'DevToolkit_26.6.0'),
    path.join(os.homedir(), 'macle', 'DevToolkit_25.9.0'),
    path.join(os.homedir(), 'nati', 'macle', 'DevToolkit_26.6.0'),
    path.join(os.homedir(), 'nati', 'macle', 'DevToolkit_25.9.0'),
    path.join(context.globalStorageUri.fsPath, config.toolkit.storageFolder, config.toolkit.version),
  ].filter(Boolean);

  for (const tkRoot of toolkitRoots) {
    if (!fs.existsSync(tkRoot)) continue;
    const candidates = [
      path.join(tkRoot, 'DevToolkit_26.6.0-LG0001', 'Macle_26.6.0-LG0001_DevSuite_Simulator', 'Macle_26.6.0-LG0001_DevSuite_Simulator_Linux', simName),
      path.join(tkRoot, 'Macle_25.9.0_DevSuite_Simulator', 'Macle_25.9.0_DevSuite_Simulator_Linux', simName),
      path.join(tkRoot, 'simulator', 'linux', simName),
      path.join(tkRoot, 'simulator', 'Macle_26.6.0-LG0001_DevSuite_Simulator_Linux', simName),
      path.join(tkRoot, 'Macle_26.6.0-LG0001_DevSuite_Simulator_Linux', simName),
      path.join(tkRoot, 'Macle_25.9.0_DevSuite_Simulator_Linux', simName),
      path.join(tkRoot, 'simulator', simName),
    ];
    for (const cand of candidates) {
      if (fs.existsSync(cand) && fs.existsSync(path.join(path.dirname(cand), `${simName}-bin`))) {
        return { dir: path.dirname(cand), executable: cand };
      }
    }
  }
  return undefined;
}

function findPathLinuxSimulator(simName: string): { dir: string; executable: string } | undefined {
  const userLocalExe = path.join(os.homedir(), '.local', 'bin', simName);
  if (fs.existsSync(userLocalExe)) {
    try {
      const real = fs.realpathSync(userLocalExe);
      if (fs.existsSync(path.join(path.dirname(real), `${simName}-bin`))) {
        return { dir: path.dirname(real), executable: userLocalExe };
      }
      if (fs.readFileSync(userLocalExe, 'utf8').includes('macle-simulator')) {
        return { dir: path.dirname(userLocalExe), executable: userLocalExe };
      }
    } catch {
      // Ignore unreadable user-local simulator symlink.
    }
  }

  try {
    const whichOut = execSync(`which ${simName} 2>/dev/null`, { encoding: 'utf8' }).trim();
    if (whichOut && fs.existsSync(whichOut)) {
      const real = fs.realpathSync(whichOut);
      if (fs.existsSync(path.join(path.dirname(real), `${simName}-bin`))) {
        return { dir: path.dirname(real), executable: whichOut };
      }
    }
  } catch {
    // Binary is not on PATH.
  }
  return undefined;
}

async function findLinuxDesktopSimulator(
  context: vscode.ExtensionContext
): Promise<{ dir: string; executable: string } | undefined> {
  const config = loadToolkitConfig(context);
  const macleConfig = vscode.workspace.getConfiguration('macle');
  const simName = config.platforms?.linux?.executableName || 'macle-simulator';

  return (
    findCustomLinuxSimulator(macleConfig, simName) ??
    findToolkitLinuxSimulator(context, config, macleConfig, simName) ??
    findPathLinuxSimulator(simName)
  );
}

function collectDownloadedLinuxDirs(baseDir: string): string[] {
  const dirs = [
    baseDir,
    path.join(baseDir, 'simulator-linux-v-1.0.1'),
    path.join(baseDir, 'simulator-linux-v-1.0.0'),
  ];
  if (!fs.existsSync(baseDir)) return dirs;
  try {
    for (const ent of fs.readdirSync(baseDir, { withFileTypes: true })) {
      if (ent.isDirectory()) dirs.push(path.join(baseDir, ent.name));
    }
  } catch {
    // Ignore unreadable download directories.
  }
  return dirs;
}

function matchCandidateLinuxDir(
  candidateDirs: string[],
  webEntry: string,
  execName: string,
  desktopSim: { dir: string; executable: string } | undefined
): ResolvedLinuxSimulator | undefined {
  for (const dir of candidateDirs) {
    const webScript = path.join(dir, webEntry);
    if (!fs.existsSync(webScript)) continue;
    const localExec = path.join(dir, execName);
    const localHasBin = fs.existsSync(path.join(dir, 'macle-simulator-bin'));
    const executable = localHasBin && fs.existsSync(localExec) ? localExec : desktopSim?.executable;
    return {
      dir: localHasBin ? dir : (desktopSim?.dir || dir),
      webScript,
      executable: executable && fs.existsSync(executable) ? executable : undefined,
    };
  }
  return undefined;
}

export async function resolveLinuxSimulatorEntry(
  context: vscode.ExtensionContext,
  preferDownloaded = false
): Promise<ResolvedLinuxSimulator | undefined> {
  const config = loadToolkitConfig(context);
  const storagePath = context.globalStorageUri.fsPath;
  const linuxCfg = config.platforms?.linux;
  const webEntry = linuxCfg?.webEntry || 'macle-web-simulator.js';
  const execName = linuxCfg?.executableName || 'macle-simulator';

  const desktopSim = await findLinuxDesktopSimulator(context);
  const downloadedDirs = collectDownloadedLinuxDirs(path.join(storagePath, linuxCfg?.folder || 'simulator-linux'));
  const toolkitBase = path.join(storagePath, 'toolkit', config.toolkit.version, 'simulator', 'linux');
  const toolkitDirs = [
    toolkitBase,
    path.join(toolkitBase, 'simulator-linux-v-1.0.1'),
    path.join(toolkitBase, 'simulator-linux-v-1.0.0'),
  ];

  const desktopDirs = desktopSim ? [desktopSim.dir] : [];
  const candidateDirs = preferDownloaded
    ? [...downloadedDirs, ...toolkitDirs, ...desktopDirs]
    : [...desktopDirs, ...downloadedDirs, ...toolkitDirs];

  const matched = matchCandidateLinuxDir(candidateDirs, webEntry, execName, desktopSim);
  if (matched) return matched;
  if (!desktopSim) return undefined;
  return {
    dir: desktopSim.dir,
    webScript: path.join(desktopSim.dir, webEntry),
    executable: desktopSim.executable,
  };
}
