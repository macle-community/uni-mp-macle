import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import extractZipModule from 'extract-zip';
import type { Logger } from '../ports';
import { detectArchiveSignature } from './archive-signature';

export {
  detectArchiveSignature,
  hasZipSignature,
  type ArchiveSignatureInfo,
} from './archive-signature';
export { downloadToolkitFile } from './http-downloader';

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
