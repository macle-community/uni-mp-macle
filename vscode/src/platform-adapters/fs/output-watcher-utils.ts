import fs from 'node:fs';
import path from 'node:path';
import type { ProcessHandle } from '../ports';

export function isMacleAppRoot(dir: string): boolean {
  return (
    fs.existsSync(path.join(dir, 'src', 'manifest.json')) ||
    fs.existsSync(path.join(dir, 'project.config.json')) ||
    fs.existsSync(path.join(dir, 'dist', 'dev', 'mp-macle', 'app.json'))
  );
}

export function findMacleRootUpwards(startItem: string): string | undefined {
  let cur =
    fs.existsSync(startItem) && fs.statSync(startItem).isDirectory()
      ? startItem
      : path.dirname(startItem);
  for (let i = 0; i < 8; i++) {
    if (isMacleAppRoot(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return undefined;
}

export async function outputSignature(outputDir: string): Promise<string> {
  const files: string[] = [];
  const pending = [outputDir];
  while (pending.length > 0) {
    const current = pending.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        pending.push(fullPath);
      } else if (entry.isFile()) {
        try {
          const stats = await fs.promises.stat(fullPath);
          files.push(`${path.relative(outputDir, fullPath)}:${stats.size}:${stats.mtimeMs}`);
        } catch {
          // A build may replace files while this snapshot is being collected.
        }
      }
    }
  }
  return files.sort().join('\n');
}

export function didBuildProcessStop(
  child: Pick<ProcessHandle, 'signalCode' | 'exitCode'>,
  didFailToSpawn: () => boolean
): boolean {
  if (didFailToSpawn() || child.signalCode !== null) return true;
  return child.exitCode !== null && child.exitCode !== 0;
}

export async function waitForOutputChange(
  outputDir: string,
  before: string,
  child: Pick<ProcessHandle, 'signalCode' | 'exitCode'>,
  didFailToSpawn: () => boolean,
  timeoutMs = 300_000,
  stableWindowMs = 2_000,
  pollIntervalMs = 500
): Promise<boolean> {
  const started = Date.now();
  let lastSignature = '';
  let stableSince = 0;

  while (Date.now() - started < timeoutMs) {
    if (didBuildProcessStop(child, didFailToSpawn)) return false;
    const current = await outputSignature(outputDir);
    if (current && current !== before) {
      if (current === lastSignature && Date.now() - stableSince >= stableWindowMs) return true;
      if (current !== lastSignature) {
        lastSignature = current;
        stableSince = Date.now();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  return false;
}
