import fs from 'node:fs';
import path from 'node:path';

export interface PageEntry {
  path?: unknown;
  style?: unknown;
}

export interface PageReference {
  entry: PageEntry;
  sourcePath: string;
}

export interface PagesConfiguration {
  pages?: unknown;
  subPackages?: unknown;
  [key: string]: unknown;
}

export interface PageUpdate {
  sourcePath: string;
  components: Record<string, string>;
}

export interface MauiLibraryPlan {
  kind: 'uni-app' | 'pure-macle';
  pagesJsonPath: string;
  outputDirectory: string;
  updates: PageUpdate[];
  missingEntries: string[];
}

export interface MauiCopyResult {
  copiedFiles: number;
  skippedConflicts: number;
  skippedSymlinks: number;
  configuredPages: number;
  missingEntries: string[];
  registrationConflicts: string[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isWithin(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function collectSubPackagePages(
  subPackages: unknown,
  kind: 'uni-app' | 'pure-macle'
): PageReference[] {
  if (!Array.isArray(subPackages)) return [];
  const result: PageReference[] = [];
  for (const subPackage of subPackages) {
    if (!isRecord(subPackage) || !Array.isArray(subPackage.pages)) continue;
    const packageRoot = typeof subPackage.root === 'string' ? subPackage.root : '';
    for (const entry of subPackage.pages) {
      if (kind === 'pure-macle' && typeof entry === 'string') {
        result.push({ entry: { path: entry }, sourcePath: path.posix.join(packageRoot, entry) });
      } else if (isRecord(entry) && typeof entry.path === 'string') {
        result.push({ entry: entry as PageEntry, sourcePath: path.posix.join(packageRoot, entry.path) });
      }
    }
  }
  return result;
}

export function pageEntries(configuration: PagesConfiguration, kind: 'uni-app' | 'pure-macle'): PageReference[] {
  const result: PageReference[] = [];
  if (Array.isArray(configuration.pages)) {
    for (const entry of configuration.pages) {
      if (kind === 'pure-macle' && typeof entry === 'string') {
        result.push({ entry: { path: entry }, sourcePath: entry });
      } else if (isRecord(entry) && typeof entry.path === 'string') {
        result.push({ entry: entry as PageEntry, sourcePath: entry.path });
      }
    }
  }
  return [...result, ...collectSubPackagePages(configuration.subPackages, kind)];
}

export function referencedMauiTags(source: string, isRawMarkup = false): Set<string> {
  const tags = new Set<string>();
  const expression = /<\/?\s*(maui-[a-z][\w-]*)\b/gi;
  if (isRawMarkup) {
    const markup = source
      .replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\r\n]/g, ' '))
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\r\n]/g, ' '));
    for (const match of markup.matchAll(expression)) {
      if (match[1]) tags.add(match[1].toLowerCase());
    }
    return tags;
  }
  const templates = source.matchAll(/<template\b[^>]*>([\s\S]*?)<\/template\s*>/gi);
  for (const template of templates) {
    const markup = (template[1] ?? '')
      .replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\r\n]/g, ' '))
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\r\n]/g, ' '));
    for (const match of markup.matchAll(expression)) {
      if (match[1]) tags.add(match[1].toLowerCase());
    }
  }
  return tags;
}

export function resolveProjectConfig(root: string): { kind: 'uni-app' | 'pure-macle'; filePath: string } | undefined {
  for (const candidate of ['pages.json', 'src/pages.json']) {
    const filePath = path.join(root, candidate);
    if (fs.existsSync(filePath)) return { kind: 'uni-app', filePath };
  }
  const appJsonPath = path.join(root, 'app.json');
  if (fs.existsSync(appJsonPath)) {
    return { kind: 'pure-macle', filePath: appJsonPath };
  }
  return undefined;
}
