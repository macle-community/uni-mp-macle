import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger, Notifier } from '../ports';
import { downloadToolkitFile, extractZip } from '../process/archive';
import type { SimulatorHost } from './linux-and-web';

export function presentSimulatorUrl(url: string, label = 'Macle Simulator'): void {
  void vscode.env.openExternal(vscode.Uri.parse(url));
  void vscode.window.showInformationMessage(`${label} started at ${url}`, 'Open in Browser').then((choice) => {
    if (choice === 'Open in Browser') {
      void vscode.env.openExternal(vscode.Uri.parse(url));
    }
  });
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
    // Ignore unreadable directories while probing nested simulator entries.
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
    // Optional npm package @macle-community/simulator-web is not installed locally.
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
