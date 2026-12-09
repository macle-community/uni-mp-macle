import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { expandUserPath, loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger, Notifier, ProcessHandle, ProcessRunner } from '../ports';
import { downloadToolkitFile, extractZip } from '../process/archive';
import { desktopSimulatorEnv } from './cdp-reloader';
import { findOfficialExtensionPath, syncSimulatorToOfficialExtension } from './official-sync';

export interface ResolvedLinuxSimulator {
  dir: string;
  executable?: string;
  webScript: string;
}

export interface SimulatorHost {
  logger: Logger;
  notifier: Notifier;
  processRunner: ProcessRunner;
  getProcess(): ProcessHandle | undefined;
  setProcess(proc: ProcessHandle | undefined): void;
  clearIfMatch(proc: ProcessHandle): void;
  resolveProjectRoot(): string | undefined;
}

export function presentSimulatorUrl(url: string, label = 'Macle Simulator'): void {
  void vscode.env.openExternal(vscode.Uri.parse(url));
  void vscode.window.showInformationMessage(`${label} started at ${url}`, 'Open in Browser').then((choice) => {
    if (choice === 'Open in Browser') {
      void vscode.env.openExternal(vscode.Uri.parse(url));
    }
  });
}

export async function offerWebSimulator(
  message: string,
  outputDir: string,
  context: vscode.ExtensionContext,
  host: SimulatorHost
): Promise<void> {
  const choice = await vscode.window.showErrorMessage(message, 'Open Web Simulator');
  if (choice === 'Open Web Simulator') {
    await openWebSimulator(outputDir, context, host);
  }
}

function findNestedEntry(baseDir: string, entry: string): string | undefined {
  if (!fs.existsSync(baseDir)) return undefined;
  try {
    for (const ent of fs.readdirSync(baseDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const nested = path.join(baseDir, ent.name, entry);
      if (fs.existsSync(nested)) return nested;
    }
  } catch {
    // ignore
  }
  return undefined;
}

async function resolveWebSimulatorEntry(context: vscode.ExtensionContext): Promise<string | undefined> {
  const config = loadToolkitConfig(context);
  const storagePath = context.globalStorageUri.fsPath;
  const folder = config.webSimulator?.folder || 'simulator-web';
  const entry = config.webSimulator?.entry || 'src/cli.js';

  const candidates = [
    path.join(storagePath, folder, entry),
    path.join(storagePath, folder, 'simulator-web-1.0.0', entry),
    path.join(storagePath, 'toolkit', config.toolkit.version, 'simulator', 'web', entry),
    path.join(storagePath, 'toolkit', config.toolkit.version, 'simulator', 'web', 'simulator-web-1.0.0', entry),
  ];

  const direct = candidates.find((candidate) => fs.existsSync(candidate));
  if (direct) return direct;

  const nested = findNestedEntry(path.join(storagePath, folder), entry);
  if (nested) return nested;

  try {
    const localCli = require.resolve('@macle-community/simulator-web/src/cli.js');
    if (fs.existsSync(localCli)) return localCli;
  } catch {
    // ignore
  }

  return undefined;
}

export async function ensureWebSimulatorInstalled(
  context: vscode.ExtensionContext,
  logger: Logger,
  notifier: Notifier
): Promise<string> {
  const existing = await resolveWebSimulatorEntry(context);
  if (existing) {
    logger.appendLine(`Found Macle Web Simulator at ${existing}`);
    return existing;
  }

  const config = loadToolkitConfig(context);
  const url =
    config.webSimulator?.url ||
    'https://github.com/macle-community/simulator-web/archive/refs/tags/v1.0.0.zip';
  const fileName = config.webSimulator?.fileName || 'simulator-web-1.0.0.zip';
  const targetFolder = config.webSimulator?.folder || 'simulator-web';

  const storagePath = context.globalStorageUri.fsPath;
  await fs.promises.mkdir(storagePath, { recursive: true });

  const archivePath = path.join(storagePath, fileName);
  const destinationDir = path.join(storagePath, targetFolder);

  logger.appendLine(`Downloading Macle Web Simulator from ${url}...`);
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Downloading Macle Web Simulator',
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: 'Downloading...' });
      await downloadToolkitFile(
        new URL(url),
        archivePath,
        progress,
        { received: 0, reportedPercent: 0 },
        logger,
        notifier,
        0
      );
      progress.report({ message: 'Extracting Web Simulator...' });
      logger.appendLine(`Extracting Web Simulator to ${destinationDir}...`);
      await extractZip(context.extensionPath, archivePath, destinationDir, logger);
    }
  );

  const resolved = await resolveWebSimulatorEntry(context);
  if (!resolved) {
    throw new Error(`Web simulator extracted at ${destinationDir}, but entry point could not be located.`);
  }
  logger.appendLine(`Macle Web Simulator installed at: ${resolved}`);
  return resolved;
}

export async function openWebSimulator(
  outputDir: string,
  context: vscode.ExtensionContext,
  host: SimulatorHost
): Promise<void> {
  try {
    const cliPath = await ensureWebSimulatorInstalled(context, host.logger, host.notifier);
    const config = loadToolkitConfig(context);
    const port = config.webSimulator?.port || 30001;

    const currentProc = host.getProcess();
    if (currentProc && currentProc.exitCode === null) {
      const activeUrl = `http://localhost:${port}`;
      host.logger.appendLine(`Macle Web Simulator is already running at ${activeUrl}`);
      presentSimulatorUrl(activeUrl, 'Macle Web Simulator');
      return;
    }

    const webSourceDir = fs.existsSync(path.join(outputDir, 'app', 'app-config.json'))
      ? path.join(outputDir, 'app')
      : outputDir;
    host.logger.show(true);
    host.logger.appendLine(`Starting Macle Web Simulator for ${webSourceDir}...`);
    host.logger.appendLine(`CLI: ${cliPath}`);

    const args = [cliPath, '-s', webSourceDir, '-p', String(port), '-w', '-o'];
    const child = host.processRunner.spawn(process.execPath || 'node', args, {
      cwd: path.dirname(cliPath),
      env: process.env,
    });
    host.setProcess(child);

    let simulatorOpened = false;
    child.stdout?.on('data', (data: Buffer) => {
      const text = data.toString();
      host.logger.append(text);
      if (
        !simulatorOpened &&
        (text.includes('Local URL:') || text.includes('Dual-Thread:') || text.includes(`:${port}`))
      ) {
        simulatorOpened = true;
        presentSimulatorUrl(`http://localhost:${port}`, 'Macle Web Simulator');
      }
    });
    child.stderr?.on('data', (data: Buffer) => host.logger.append(data.toString()));

    child.on('error', (err) => {
      host.clearIfMatch(child);
      host.logger.appendLine(`Failed to launch Web Simulator: ${err.message}`);
      void vscode.window.showErrorMessage(`Failed to launch Web Simulator: ${err.message}`);
    });

    child.on('exit', (code) => {
      host.clearIfMatch(child);
      host.logger.appendLine(`Web Simulator server stopped (exit code ${code ?? 0}).`);
    });

    setTimeout(() => {
      if (!simulatorOpened && host.getProcess() === child) {
        simulatorOpened = true;
        presentSimulatorUrl(`http://localhost:${port}`, 'Macle Web Simulator');
      }
    }, 1500);
  } catch (error) {
    host.logger.appendLine(`Could not start Macle Web Simulator: ${String(error)}`);
    void vscode.window.showErrorMessage(`Could not start Macle Web Simulator: ${String(error)}`);
  }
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
      // ignore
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
    // ignore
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
    // ignore
  }
  return dirs;
}

export async function resolveLinuxSimulatorEntry(
  context: vscode.ExtensionContext,
  preferDownloaded = false
): Promise<ResolvedLinuxSimulator | undefined> {
  const config = loadToolkitConfig(context);
  const storagePath = context.globalStorageUri.fsPath;
  const folder = config.platforms?.linux?.folder || 'simulator-linux';
  const webEntry = config.platforms?.linux?.webEntry || 'macle-web-simulator.js';
  const execName = config.platforms?.linux?.executableName || 'macle-simulator';

  const desktopSim = await findLinuxDesktopSimulator(context);
  const downloadedDirs = collectDownloadedLinuxDirs(path.join(storagePath, folder));
  const toolkitDirs = [
    path.join(storagePath, 'toolkit', config.toolkit.version, 'simulator', 'linux'),
    path.join(storagePath, 'toolkit', config.toolkit.version, 'simulator', 'linux', 'simulator-linux-v-1.0.1'),
    path.join(storagePath, 'toolkit', config.toolkit.version, 'simulator', 'linux', 'simulator-linux-v-1.0.0'),
  ];

  const desktopDirs = desktopSim ? [desktopSim.dir] : [];
  const candidateDirs = preferDownloaded
    ? [...downloadedDirs, ...toolkitDirs, ...desktopDirs]
    : [...desktopDirs, ...downloadedDirs, ...toolkitDirs];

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

  if (!desktopSim) return undefined;
  return {
    dir: desktopSim.dir,
    webScript: path.join(desktopSim.dir, webEntry),
    executable: desktopSim.executable,
  };
}

async function resolveLatestLinuxSimulatorArchive(
  fallbackUrl: string,
  fallbackFileName: string
): Promise<{ url: string; fileName: string; tag?: string }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch('https://api.github.com/repos/macle-community/simulator-linux/tags?per_page=1', {
      headers: {
        'User-Agent': 'vscode-macle-uni-mp',
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const tags = (await res.json()) as Array<{ name?: string; zipball_url?: string }>;
      const latestTag = tags?.[0]?.name;
      if (latestTag) {
        return {
          url: `https://github.com/macle-community/simulator-linux/archive/refs/tags/${latestTag}.zip`,
          fileName: `simulator-linux-${latestTag}.zip`,
          tag: latestTag,
        };
      }
    }
  } catch {
    // Offline or GitHub rate-limited — fall back to configured URL
  }
  return { url: fallbackUrl, fileName: fallbackFileName };
}

export async function ensureLinuxSimulatorInstalled(
  context: vscode.ExtensionContext,
  logger: Logger,
  notifier: Notifier
): Promise<ResolvedLinuxSimulator> {
  const existing = await resolveLinuxSimulatorEntry(context, false);

  const config = loadToolkitConfig(context);
  const linuxConfig = config.platforms?.linux;
  const fallbackUrl =
    linuxConfig?.url ||
    'https://github.com/macle-community/simulator-linux/archive/refs/tags/v-1.0.1.zip';
  const fallbackFileName = linuxConfig?.fileName || 'simulator-linux-v-1.0.1.zip';
  const targetFolder = linuxConfig?.folder || 'simulator-linux';

  logger.appendLine('Checking latest Macle Linux Simulator release...');
  const { url, fileName, tag } = await resolveLatestLinuxSimulatorArchive(
    fallbackUrl,
    fallbackFileName
  );
  const targetTag = tag || url.match(/\/tags\/([^/]+)\.zip$/i)?.[1] || 'v-1.0.1';
  logger.appendLine(`Latest Macle Linux Simulator tag: ${targetTag}`);

  const storagePath = context.globalStorageUri.fsPath;
  await fs.promises.mkdir(storagePath, { recursive: true });

  const archivePath = path.join(storagePath, fileName);
  const destinationDir = path.join(storagePath, targetFolder);
  const tagMarkerPath = path.join(destinationDir, '.simulator-tag');

  let installedTag = '';
  try {
    if (fs.existsSync(tagMarkerPath)) {
      installedTag = fs.readFileSync(tagMarkerPath, 'utf8').trim();
    }
  } catch {
    // ignore
  }

  if (existing && installedTag === targetTag) {
    logger.appendLine(`Macle Linux Simulator is up to date (${targetTag}) at ${existing.webScript}`);
    await syncSimulatorToOfficialExtension(context, 'linux', existing.dir, logger, false);
    return existing;
  }

  logger.appendLine(`Downloading Macle Linux Simulator (${targetTag}) from ${url}...`);
  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Downloading Macle Linux Simulator (${targetTag})`,
        cancellable: false,
      },
      async (progress) => {
        progress.report({ message: `Downloading ${fileName}...` });
        await downloadToolkitFile(
          new URL(url),
          archivePath,
          progress,
          { received: 0, reportedPercent: 0 },
          logger,
          notifier,
          0
        );
        progress.report({ message: 'Extracting Linux Simulator...' });
        logger.appendLine(`Extracting Linux Simulator to ${destinationDir}...`);
        await fs.promises.rm(destinationDir, { recursive: true, force: true });
        await extractZip(context.extensionPath, archivePath, destinationDir, logger);
        await fs.promises.writeFile(tagMarkerPath, targetTag, 'utf8');
      }
    );
  } catch (err) {
    if (existing) {
      logger.appendLine(
        `Could not download latest Linux Simulator (${String(err)}); using existing installation at ${existing.webScript}`
      );
      await syncSimulatorToOfficialExtension(context, 'linux', existing.dir, logger, false);
      return existing;
    }
    throw err;
  }

  const extractedEntries = fs.existsSync(destinationDir)
    ? fs.readdirSync(destinationDir, { withFileTypes: true }).filter((e) => e.isDirectory())
    : [];
  const extractedDir = extractedEntries.length === 1
    ? path.join(destinationDir, extractedEntries[0].name)
    : destinationDir;
  await syncSimulatorToOfficialExtension(context, 'linux', extractedDir, logger, true);

  const resolved = await resolveLinuxSimulatorEntry(context, true);
  if (!resolved) {
    throw new Error(`Linux simulator extracted at ${destinationDir}, but entry point could not be located.`);
  }

  if (resolved.executable) {
    try {
      await fs.promises.chmod(resolved.executable, 0o700);
    } catch {
      // ignore
    }
  }

  logger.appendLine(`Macle Linux Simulator installed at: ${resolved.webScript}`);
  return resolved;
}

export async function openLinuxSimulator(
  outputDir: string,
  context: vscode.ExtensionContext,
  host: SimulatorHost
): Promise<void> {
  try {
    const sim = await ensureLinuxSimulatorInstalled(context, host.logger, host.notifier);

    if (!sim.executable) {
      throw new Error(
        `no Macle desktop simulator executable was found (looked in ${sim.dir}). ` +
        `Install the Macle DevToolkit or point "macle.simulator.path" at the macle-simulator launcher.`
      );
    }

    const preferredRoot = host.resolveProjectRoot() || outputDir;
    host.logger.show(true);
    host.logger.appendLine('Starting Macle desktop simulator...');
    host.logger.appendLine(`Executable: ${sim.executable}`);
    host.logger.appendLine(`Source: ${outputDir}`);
    host.logger.appendLine(`Root: ${preferredRoot}`);

    const child = host.processRunner.spawn(sim.executable, ['-s', outputDir, '-r', preferredRoot], {
      cwd: sim.dir,
      env: desktopSimulatorEnv(host.logger),
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    host.setProcess(child);
    child.stdout?.on('data', (data: Buffer) => host.logger.append(data.toString()));
    child.stderr?.on('data', (data: Buffer) => host.logger.append(data.toString()));
    child.on('error', (err) => {
      host.clearIfMatch(child);
      host.logger.appendLine(`Failed to launch Macle desktop simulator: ${err.message}`);
      void vscode.window.showErrorMessage(`Failed to launch Macle desktop simulator: ${err.message}`);
    });
    child.on('exit', (code) => {
      host.clearIfMatch(child);
      host.logger.appendLine(`Macle desktop simulator stopped (exit code ${code ?? 0}).`);
    });
  } catch (error) {
    await offerWebSimulator(
      `Could not start the Macle desktop simulator: ${String(error)}`,
      outputDir,
      context,
      host
    );
  }
}
