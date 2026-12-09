import fs from 'node:fs';
import path from 'node:path';
import { MACLE_UI_LIBRARY_COMPONENTS } from '../../../../src/core/rules/component-docs';
import {
  isRecord,
  isWithin,
  pageEntries,
  referencedMauiTags,
  resolveProjectConfig,
  type MauiLibraryPlan,
  type PagesConfiguration,
  type PageUpdate,
} from './maui-tags';

function componentEntryPath(distDirectory: string, tag: string): string | undefined {
  const component = tag.slice('maui-'.length);
  const candidates =
    component === 'row' || component === 'col'
      ? [`${component}/index`, `layout/${component}/index`, 'layout/index']
      : [`${component}/index`];

  for (const candidate of candidates) {
    const basePath = path.resolve(distDirectory, candidate);
    if (!isWithin(distDirectory, basePath)) continue;
    for (const extension of ['', '.js', '.json', '.maml', '.wxml']) {
      if (fs.existsSync(`${basePath}${extension}`)) return candidate;
    }
  }
  return undefined;
}

function componentEntryFile(distDirectory: string, entryPath: string): string | undefined {
  for (const extension of ['', '.js', '.json', '.maml', '.wxml']) {
    const candidate = path.resolve(distDirectory, `${entryPath}${extension}`);
    if (fs.existsSync(candidate) && fs.lstatSync(candidate).isFile()) return candidate;
  }
  return undefined;
}

function validateLibraryDirectories(
  projectRoot: string,
  selectedLibraryDirectory: string,
  targetFolder: string
): { selectedDist: string; outputDirectory: string } {
  const selected = path.resolve(selectedLibraryDirectory);
  const selectedDist =
    path.basename(selected).toLowerCase() === 'dist' ? selected : path.join(selected, 'dist');
  if (
    !fs.existsSync(selectedDist) ||
    fs.lstatSync(selectedDist).isSymbolicLink() ||
    !fs.statSync(selectedDist).isDirectory()
  ) {
    throw new Error('The selected folder must contain the MAUI library dist directory (or be dist itself).');
  }

  const normalizedTarget = targetFolder.trim();
  if (
    normalizedTarget.length === 0 ||
    path.isAbsolute(normalizedTarget) ||
    normalizedTarget.split(/[\\/]+/).some((part) => part === '..')
  ) {
    throw new Error('The MAUI target folder must be a non-empty relative path inside the project.');
  }

  const outputDirectory = path.resolve(projectRoot, normalizedTarget);
  if (outputDirectory === path.resolve(projectRoot) || !isWithin(projectRoot, outputDirectory)) {
    throw new Error('The MAUI target folder must be inside the project.');
  }
  if (isWithin(selectedDist, outputDirectory) || isWithin(outputDirectory, selectedDist)) {
    throw new Error('The selected library dist and target folder must not overlap.');
  }
  return { selectedDist, outputDirectory };
}

function resolvePageSourceFile(
  projectRoot: string,
  configRoot: string,
  sourcePath: string,
  kind: 'uni-app' | 'pure-macle'
): string | undefined {
  const pageSourcePath =
    kind === 'pure-macle'
      ? ['.maml', '.wxml']
          .map((ext) => path.resolve(configRoot, `${sourcePath}${ext}`))
          .find((candidate) => isWithin(projectRoot, candidate) && fs.existsSync(candidate))
      : path.resolve(configRoot, `${sourcePath}.vue`);
  if (!pageSourcePath || !isWithin(projectRoot, pageSourcePath) || !fs.existsSync(pageSourcePath)) {
    return undefined;
  }
  return pageSourcePath;
}

function resolveCachedEntryPath(
  selectedDist: string,
  tag: string,
  entryPaths: Map<string, string>
): string | undefined {
  let entryPath = entryPaths.get(tag);
  if (!entryPath) {
    entryPath = componentEntryPath(selectedDist, tag);
    if (entryPath) entryPaths.set(tag, entryPath);
  }
  return entryPath;
}

function collectRegistrationsForTags(
  usedTags: Set<string>,
  selectedDist: string,
  outputDirectory: string,
  projectRoot: string,
  entryPaths: Map<string, string>,
  missingEntries: Set<string>
): Record<string, string> {
  const registrations: Record<string, string> = {};
  for (const tag of usedTags) {
    if (!MACLE_UI_LIBRARY_COMPONENTS.includes(tag)) {
      missingEntries.add(tag);
      continue;
    }
    const entryPath = resolveCachedEntryPath(selectedDist, tag, entryPaths);
    const sourceEntryFile = entryPath ? componentEntryFile(selectedDist, entryPath) : undefined;
    if (!entryPath || !sourceEntryFile) {
      missingEntries.add(tag);
      continue;
    }
    const targetEntryFile = path.resolve(outputDirectory, path.relative(selectedDist, sourceEntryFile));
    if (
      fs.existsSync(targetEntryFile) &&
      (!fs.lstatSync(targetEntryFile).isFile() ||
        !fs.readFileSync(sourceEntryFile).equals(fs.readFileSync(targetEntryFile)))
    ) {
      missingEntries.add(tag);
      continue;
    }
    registrations[tag] = `/${path.posix.join(
      path.relative(projectRoot, outputDirectory).split(path.sep).join('/'),
      entryPath
    )}`;
  }
  return registrations;
}

export function createMauiLibraryPlan(
  projectRoot: string,
  selectedLibraryDirectory: string,
  targetFolder: string
): MauiLibraryPlan {
  const { selectedDist, outputDirectory } = validateLibraryDirectories(
    projectRoot,
    selectedLibraryDirectory,
    targetFolder
  );

  const projectConfig = resolveProjectConfig(projectRoot);
  if (!projectConfig) {
    throw new Error('Could not find pages.json (uni-app) or app.json (Pure Macle) in the project.');
  }
  const pagesJsonPath = projectConfig.filePath;
  const configuration: unknown = JSON.parse(fs.readFileSync(pagesJsonPath, 'utf8'));
  if (!isRecord(configuration)) throw new Error(`${path.basename(pagesJsonPath)} must contain a JSON object.`);
  const pagesConfiguration = configuration as PagesConfiguration;
  const configRoot = path.dirname(pagesJsonPath);

  const entryPaths = new Map<string, string>();
  const missingEntries = new Set<string>();
  const updates: PageUpdate[] = [];

  for (const page of pageEntries(pagesConfiguration, projectConfig.kind)) {
    const pageSourcePath = resolvePageSourceFile(projectRoot, configRoot, page.sourcePath, projectConfig.kind);
    if (!pageSourcePath) continue;

    const usedTags = referencedMauiTags(
      fs.readFileSync(pageSourcePath, 'utf8'),
      projectConfig.kind === 'pure-macle'
    );
    if (usedTags.size === 0) continue;

    const registrations = collectRegistrationsForTags(
      usedTags,
      selectedDist,
      outputDirectory,
      projectRoot,
      entryPaths,
      missingEntries
    );

    if (Object.keys(registrations).length > 0) {
      updates.push({ sourcePath: page.sourcePath, components: registrations });
    }
  }

  return {
    kind: projectConfig.kind,
    pagesJsonPath,
    outputDirectory,
    updates,
    missingEntries: [...missingEntries].sort(),
  };
}
