import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type * as vscode from 'vscode';
import extractZipModule from 'extract-zip';
import { loadToolkitConfig } from '../fs/compiler-cli';
import type { Logger, Notifier } from '../ports';

class DownloadInterruptedError extends Error {}

export interface ArchiveSignatureInfo {
  format: 'zip' | 'rar' | '7z' | 'sfx-executable' | 'unknown';
  hex: string;
}

function downloadToolkitAttempt(
  url: URL,
  destination: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>,
  state: { received: number; reportedPercent: number },
  redirects: number,
  logger: Logger,
  token?: vscode.CancellationToken
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const config = loadToolkitConfig();
    if (!config) {
      reject(new Error('The toolkit configuration was not loaded.'));
      return;
    }
    if (redirects > config.download.redirectLimit) {
      reject(new Error('The toolkit download exceeded the redirect limit.'));
      return;
    }
    if (token?.isCancellationRequested) {
      reject(new Error('Download cancelled by user.'));
      return;
    }

    let resumeFrom = 0;
    try {
      resumeFrom = fs.statSync(destination).size;
    } catch {
      resumeFrom = 0;
    }
    if (resumeFrom > 0) {
      logger.appendLine(`Resuming download from byte ${resumeFrom}...`);
    }

    const headers: Record<string, string> = {};
    if (resumeFrom > 0) headers['Range'] = `bytes=${resumeFrom}-`;

    const request = https.get(url, { headers }, (response) => {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        followDownloadRedirect(response, url, destination, progress, state, redirects, logger, token).then(
          resolve,
          reject
        );
        return;
      }

      if (status === 200 && resumeFrom > 0) {
        response.destroy();
        logger.appendLine('Server does not support resume (HTTP 200 for range request); restarting download.');
        fs.promises
          .rm(destination, { force: true })
          .then(() =>
            downloadToolkitAttempt(url, destination, progress, { received: 0, reportedPercent: 0 }, redirects, logger, token)
          )
          .then(resolve, reject);
        return;
      }

      if (status === 416) {
        response.resume();
        fs.promises.stat(destination).then(
          (stat) => resolve(stat.size),
          () => reject(new Error('The toolkit server returned HTTP 416 for the resume request.'))
        );
        return;
      }

      if (status !== 200 && status !== 206) {
        response.resume();
        reject(new Error(`The toolkit server returned HTTP ${status}.`));
        return;
      }

      const resuming = status === 206;
      const rangeTotal = Number(response.headers['content-length']);
      let total: number | undefined;
      if (Number.isFinite(rangeTotal) && rangeTotal > 0) {
        total = resuming ? resumeFrom + rangeTotal : rangeTotal;
      }

      state.received = resuming ? resumeFrom : 0;
      state.reportedPercent = 0;

      const output = fs.createWriteStream(destination, { flags: resuming ? 'a' : 'w' });
      response.on('data', (chunk: Buffer) => {
        if (token?.isCancellationRequested) {
          response.destroy();
          output.destroy();
          reject(new Error('Download cancelled by user.'));
          return;
        }
        state.received += chunk.length;
        const receivedMb = (state.received / (1024 * 1024)).toFixed(1);
        if (total) {
          const percent = Math.min(100, Math.round((state.received / total) * 100));
          progress.report({
            message: `${percent}% (${receivedMb} MB)`,
            increment: Math.max(0, percent - state.reportedPercent),
          });
          state.reportedPercent = Math.max(state.reportedPercent, percent);
        } else {
          progress.report({ message: `${receivedMb} MB` });
        }
      });
      response.on('error', reject);
      response.on('aborted', () => {
        output.destroy();
        reject(new DownloadInterruptedError('The toolkit download was interrupted.'));
      });
      output.on('error', reject);
      output.on('finish', () => {
        output.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          if (total && state.received < total) {
            reject(
              new DownloadInterruptedError(
                `The toolkit download ended early (${state.received} of ${total} bytes).`
              )
            );
            return;
          }
          resolve(total);
        });
      });
      response.pipe(output);
    });
    request.setTimeout(
      config.download.timeoutMs,
      () => request.destroy(new DownloadInterruptedError('The toolkit download timed out.'))
    );
    request.on('error', reject);

    token?.onCancellationRequested(() => {
      request.destroy(new Error('Download cancelled by user.'));
    });
  });
}

function followDownloadRedirect(
  response: http.IncomingMessage,
  url: URL,
  destination: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>,
  state: { received: number; reportedPercent: number },
  redirects: number,
  logger: Logger,
  token?: vscode.CancellationToken
): Promise<number | undefined> {
  response.resume();
  const location = response.headers.location;
  if (!location) {
    return Promise.reject(
      new Error(`The toolkit server returned HTTP ${response.statusCode ?? 0} without a redirect URL.`)
    );
  }
  const redirectUrl = new URL(location, url);
  if (redirectUrl.protocol !== 'https:') {
    return Promise.reject(new Error('The toolkit server redirected to a non-HTTPS URL.'));
  }
  return downloadToolkitAttempt(redirectUrl, destination, progress, state, redirects + 1, logger, token);
}

export async function downloadToolkitFile(
  url: URL,
  destination: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>,
  state: { received: number; reportedPercent: number },
  logger: Logger,
  notifier: Notifier,
  redirects = 0,
  token?: vscode.CancellationToken
): Promise<void> {
  const maxAttempts = 10;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await downloadToolkitAttempt(url, destination, progress, state, redirects, logger, token);
      return;
    } catch (error) {
      if (token?.isCancellationRequested) throw error;
      const message = String(error);
      const recoverable =
        error instanceof DownloadInterruptedError ||
        message.includes('interrupted') ||
        message.includes('timed out') ||
        message.includes('ECONNRESET') ||
        message.includes('EPIPE') ||
        message.includes('ETIMEDOUT') ||
        message.includes('socket hang up');
      if (!recoverable || attempt === maxAttempts) throw error;
      const delayMs = Math.min(2000 * attempt, 10000);
      logger.appendLine(
        `Download attempt ${attempt}/${maxAttempts} failed (${message}). Retrying in ${Math.round(delayMs / 1000)}s...`
      );
      void notifier.info(
        `Toolkit download interrupted — resuming automatically (attempt ${attempt + 1} of ${maxAttempts})...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function extractZipWithSystemUnzip(source: string, destination: string): Promise<void> {
  const unzipCmd = ['/usr/bin/unzip', '/bin/unzip'].find((candidate) => fs.existsSync(candidate));
  if (!unzipCmd) {
    return Promise.reject(new Error('System unzip binary was not found in /usr/bin or /bin.'));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(unzipCmd, ['-o', '-q', source, '-d', destination], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => reject(new Error(`Failed to run unzip: ${String(error)}`)));
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = stderr ? `: ${stderr.trim()}` : '';
      reject(new Error(`unzip exited with code ${code}${detail}`));
    });
  });
}

async function writeLibarchiveEntry(
  entry: { getPathname(): string; getFiletype(): string; readData(): Int8Array | null | undefined },
  destinationRoot: string,
  logger: Logger
): Promise<'file' | 'dir' | 'skip'> {
  const entryPath = entry.getPathname();
  if (!entryPath || entryPath.includes('../')) {
    logger.appendLine(`Skipping unsafe archive entry: ${entryPath}`);
    return 'skip';
  }
  const normalized = entryPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const target = path.resolve(destinationRoot, normalized);
  if (target !== destinationRoot && !target.startsWith(destinationRoot + path.sep)) {
    logger.appendLine(`Skipping archive entry outside destination: ${entryPath}`);
    return 'skip';
  }

  const filetype = entry.getFiletype();
  if (filetype === 'Directory' || normalized.endsWith('/')) {
    await fs.promises.mkdir(target, { recursive: true });
    return 'dir';
  }
  if (filetype === 'SymbolicLink') {
    logger.appendLine(`Skipping symlink entry: ${entryPath}`);
    return 'skip';
  }

  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const chunk = entry.readData();
  const buffer = chunk ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength) : Buffer.alloc(0);
  await fs.promises.writeFile(target, buffer);
  return 'file';
}

async function extractZipWithLibarchive(
  extensionPath: string,
  source: string,
  destination: string,
  logger: Logger
): Promise<void> {
  const candidates = [
    path.join(__dirname, 'libarchive.wasm'),
    path.join(extensionPath, 'lib', 'libarchive.wasm'),
    path.join(extensionPath, 'libarchive.wasm'),
    path.join(path.dirname(__dirname), 'libarchive.wasm'),
    path.join(extensionPath, 'node_modules', 'libarchive-wasm', 'dist', 'libarchive.wasm'),
  ];

  const wasmPath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!wasmPath) {
    throw new Error(
      `libarchive.wasm was not found in the extension bundle. Checked: ${candidates.join(', ')}`
    );
  }
  const wasmBinary = await fs.promises.readFile(wasmPath);

  const { libarchiveWasm, ArchiveReader } = await import('libarchive-wasm');
  const mod = await libarchiveWasm({ wasmBinary } as never);

  const data = await fs.promises.readFile(source);
  const archiveLabel = path.basename(source);
  const reader = new ArchiveReader(mod, new Int8Array(data.buffer, data.byteOffset, data.byteLength));
  const destinationRoot = path.resolve(destination);
  await fs.promises.mkdir(destinationRoot, { recursive: true });

  let extractedFiles = 0;
  let extractedDirs = 0;
  try {
    for (const entry of reader.entries()) {
      const outcome = await writeLibarchiveEntry(entry, destinationRoot, logger);
      if (outcome === 'file') extractedFiles++;
      else if (outcome === 'dir') extractedDirs++;
    }
  } catch (error) {
    if (error instanceof Error && /memory access out of bounds|abort|RuntimeError/i.test(error.message)) {
      throw new Error(
        `libarchive-wasm could not read ${archiveLabel}: the file does not appear to be a recognizable archive.`,
        { cause: error }
      );
    }
    throw error;
  } finally {
    try {
      reader.free();
    } catch {
      /* ignore */
    }
  }
  logger.appendLine(
    `libarchive-wasm extracted ${extractedFiles} files, ${extractedDirs} directories from ${archiveLabel}`
  );
}

export async function detectArchiveSignature(filePath: string): Promise<ArchiveSignatureInfo | null> {
  try {
    const handle = await fs.promises.open(filePath, 'r');
    try {
      const buffer = Buffer.alloc(8);
      const read = await handle.read(buffer, 0, 8, 0);
      const hex = buffer.slice(0, read.bytesRead).toString('hex').toUpperCase();
      if (buffer[0] === 0x50 && buffer[1] === 0x4b) return { format: 'zip', hex };
      if (buffer[0] === 0x52 && buffer[1] === 0x61 && buffer[2] === 0x72 && buffer[3] === 0x21) {
        return { format: 'rar', hex };
      }
      if (buffer[0] === 0x37 && buffer[1] === 0x7a && buffer[2] === 0xbc && buffer[3] === 0xaf) {
        return { format: '7z', hex };
      }
      if (buffer[0] === 0x4d && buffer[1] === 0x5a) return { format: 'sfx-executable', hex };
      return { format: 'unknown', hex };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export async function hasZipSignature(filePath: string): Promise<boolean> {
  const info = await detectArchiveSignature(filePath);
  return info !== null && info.format !== 'unknown';
}

export async function extractZip(
  extensionPath: string,
  source: string,
  destination: string,
  logger: Logger
): Promise<void> {
  await fs.promises.mkdir(destination, { recursive: true });

  const stat = await fs.promises.stat(source).catch(() => undefined);
  const sizeLabel = stat ? `${stat.size} bytes` : 'unknown size';
  logger.appendLine(`Extracting ${source} (${sizeLabel})...`);

  if (!stat || stat.size === 0) {
    throw new Error(
      `Archive ${path.basename(source)} is missing or empty (${sizeLabel}). Re-download the toolkit.`
    );
  }

  const signature = await detectArchiveSignature(source);
  if (!signature || signature.format === 'unknown') {
    logger.appendLine(
      `Warning: ${path.basename(source)} has an unrecognized leading signature ` +
        `(${signature ? signature.hex : 'unreadable'}). Attempting extraction anyway.`
    );
  } else if (signature.format !== 'zip') {
    logger.appendLine(
      `${path.basename(source)} is ${signature.format} data (starts with ${signature.hex}) — ` +
        `skipping extract-zip and using libarchive-wasm.`
    );
    await extractZipWithLibarchive(extensionPath, source, destination, logger);
    return;
  } else {
    logger.appendLine(`${path.basename(source)} has a valid ZIP signature (${signature.hex}).`);
  }

  let extractZipError: unknown;
  try {
    await extractZipModule(source, { dir: destination });
    return;
  } catch (error) {
    extractZipError = error;
    logger.appendLine(`extract-zip failed for ${path.basename(source)}: ${String(error)}`);
  }
  let libarchiveError: unknown;
  try {
    await extractZipWithLibarchive(extensionPath, source, destination, logger);
    logger.appendLine(`Extracted ${path.basename(source)} with libarchive-wasm.`);
    return;
  } catch (error) {
    libarchiveError = error;
    logger.appendLine(`libarchive-wasm failed for ${path.basename(source)}: ${String(error)}`);
  }
  try {
    if (process.platform === 'win32') {
      logger.appendLine(
        `System unzip is not available on ${process.platform} — skipping the final fallback.`
      );
      throw new Error('System unzip is not available on this platform.');
    }
    await extractZipWithSystemUnzip(source, destination);
  } catch (unzipError) {
    throw new Error(
      `Failed to extract ${path.basename(source)} (${sizeLabel}). ` +
        `extract-zip: ${String(extractZipError)}. libarchive-wasm: ${String(libarchiveError)}. unzip: ${String(unzipError)}. ` +
        `The archive may be corrupted — delete the cached toolkit and download it again.`,
      { cause: unzipError }
    );
  }
}

export async function extractZipIfNeeded(
  extensionPath: string,
  source: string,
  destination: string,
  archiveName: string,
  logger: Logger
): Promise<void> {
  const marker = path.join(destination, '.macle-toolkit-archive');
  try {
    if ((await fs.promises.readFile(marker, 'utf8')) === archiveName) return;
  } catch {
    // Extract into a clean staging directory when the completion marker is absent.
  }

  const stagingPath = `${destination}.staging`;
  await fs.promises.rm(stagingPath, { recursive: true, force: true });
  await fs.promises.mkdir(stagingPath, { recursive: true });
  try {
    await extractZip(extensionPath, source, stagingPath, logger);
    await fs.promises.writeFile(path.join(stagingPath, '.macle-toolkit-archive'), archiveName);
    await fs.promises.rm(destination, { recursive: true, force: true });
    await fs.promises.rename(stagingPath, destination);
  } catch (error) {
    await fs.promises.rm(stagingPath, { recursive: true, force: true });
    throw error;
  }
}

export async function findNamedEntry(
  root: string,
  name: string,
  entryType: 'file' | 'directory'
): Promise<string | undefined> {
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop()!;
    const entries = await fs.promises.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.name === name && (entryType === 'file' ? entry.isFile() : entry.isDirectory())) {
        return fullPath;
      }
      if (entry.isDirectory()) pending.push(fullPath);
    }
  }
  return undefined;
}
