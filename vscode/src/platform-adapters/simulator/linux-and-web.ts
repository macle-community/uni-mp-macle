import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger, Notifier, ProcessHandle, ProcessRunner } from '../ports';
import { downloadToolkitFile, extractZip } from '../process/archive';
import { desktopSimulatorEnv } from './cdp-reloader';
import {
  resolveLinuxSimulatorEntry,
  type ResolvedLinuxSimulator,
} from './linux-simulator-locate';
import { syncSimulatorToOfficialExtension } from './official-sync';
import { offerWebSimulator } from './web-simulator';

export { resolveLinuxSimulatorEntry, type ResolvedLinuxSimulator } from './linux-simulator-locate';
export {
  ensureWebSimulatorInstalled,
  offerWebSimulator,
  openWebSimulator,
  presentSimulatorUrl,
} from './web-simulator';

export interface SimulatorHost {
  logger: Logger;
  notifier: Notifier;
  processRunner: ProcessRunner;
  getProcess(): ProcessHandle | undefined;
  setProcess(proc: ProcessHandle | undefined): void;
  clearIfMatch(proc: ProcessHandle): void;
  resolveProjectRoot(): string | undefined;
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

function readTagMarker(tagMarkerPath: string): string {
  try {
    return fs.existsSync(tagMarkerPath) ? fs.readFileSync(tagMarkerPath, 'utf8').trim() : '';
  } catch {
    return '';
  }
}

async function downloadAndExtractLinuxSimulator(
  context: vscode.ExtensionContext,
  url: string,
  fileName: string,
  targetTag: string,
  archivePath: string,
  destinationDir: string,
  tagMarkerPath: string,
  logger: Logger,
  notifier: Notifier
): Promise<void> {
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
}

async function finalizeExtractedLinuxSimulator(
  context: vscode.ExtensionContext,
  destinationDir: string,
  logger: Logger
): Promise<ResolvedLinuxSimulator> {
  const extractedEntries = fs.existsSync(destinationDir)
    ? fs.readdirSync(destinationDir, { withFileTypes: true }).filter((e) => e.isDirectory())
    : [];
  const singleExtracted = extractedEntries.length === 1 ? extractedEntries[0] : undefined;
  const extractedDir = singleExtracted
    ? path.join(destinationDir, singleExtracted.name)
    : destinationDir;
  await syncSimulatorToOfficialExtension(context, 'linux', extractedDir, logger, true);

  const resolved = await resolveLinuxSimulatorEntry(context, true);
  if (!resolved) {
    throw new Error(`Linux simulator extracted at ${destinationDir}, but entry point could not be located.`);
  }

  if (resolved.executable) {
    await fs.promises.chmod(resolved.executable, 0o700).catch((err) => {
      logger.warn('Failed to mark Linux simulator executable', err);
    });
  }

  logger.appendLine(`Macle Linux Simulator installed at: ${resolved.webScript}`);
  return resolved;
}

export async function ensureLinuxSimulatorInstalled(
  context: vscode.ExtensionContext,
  logger: Logger,
  notifier: Notifier
): Promise<ResolvedLinuxSimulator> {
  const existing = await resolveLinuxSimulatorEntry(context, false);
  const linuxConfig = loadToolkitConfig(context).platforms?.linux;
  const fallbackUrl =
    linuxConfig?.url ||
    'https://github.com/macle-community/simulator-linux/archive/refs/tags/v-1.0.1.zip';
  const fallbackFileName = linuxConfig?.fileName || 'simulator-linux-v-1.0.1.zip';
  const targetFolder = linuxConfig?.folder || 'simulator-linux';

  logger.appendLine('Checking latest Macle Linux Simulator release...');
  const { url, fileName, tag } = await resolveLatestLinuxSimulatorArchive(fallbackUrl, fallbackFileName);
  const targetTag = tag || url.match(/\/tags\/([^/]+)\.zip$/i)?.[1] || 'v-1.0.1';
  logger.appendLine(`Latest Macle Linux Simulator tag: ${targetTag}`);

  const storagePath = context.globalStorageUri.fsPath;
  await fs.promises.mkdir(storagePath, { recursive: true });

  const archivePath = path.join(storagePath, fileName);
  const destinationDir = path.join(storagePath, targetFolder);
  const tagMarkerPath = path.join(destinationDir, '.simulator-tag');

  if (existing && readTagMarker(tagMarkerPath) === targetTag) {
    logger.appendLine(`Macle Linux Simulator is up to date (${targetTag}) at ${existing.webScript}`);
    await syncSimulatorToOfficialExtension(context, 'linux', existing.dir, logger, false);
    return existing;
  }

  logger.appendLine(`Downloading Macle Linux Simulator (${targetTag}) from ${url}...`);
  try {
    await downloadAndExtractLinuxSimulator(
      context,
      url,
      fileName,
      targetTag,
      archivePath,
      destinationDir,
      tagMarkerPath,
      logger,
      notifier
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

  return finalizeExtractedLinuxSimulator(context, destinationDir, logger);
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
