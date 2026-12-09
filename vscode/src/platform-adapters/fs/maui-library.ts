import fs from 'node:fs';
import path from 'node:path';
import { createMauiLibraryPlan } from './maui-scanner';
import {
  isRecord,
  isWithin,
  pageEntries,
  type MauiCopyResult,
  type MauiLibraryPlan,
  type PageEntry,
  type PagesConfiguration,
  type PageUpdate,
} from './maui-tags';

export { createMauiLibraryPlan } from './maui-scanner';
export type { MauiCopyResult, MauiLibraryPlan } from './maui-tags';

function ensureDirectory(projectRoot: string, directory: string): void {
  const relative = path.relative(projectRoot, directory);
  if (!isWithin(projectRoot, directory)) {
    throw new Error(`Refusing to copy MAUI files outside the project: ${directory}`);
  }
  let current = projectRoot;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    if (fs.existsSync(current)) {
      const stats = fs.lstatSync(current);
      if (stats.isSymbolicLink() || !stats.isDirectory()) {
        throw new Error(`MAUI target path contains a non-directory or symbolic link: ${current}`);
      }
    } else {
      fs.mkdirSync(current);
    }
  }
}

function copyMissingFiles(
  sourceDirectory: string,
  outputDirectory: string,
  projectRoot: string
): Pick<MauiCopyResult, 'copiedFiles' | 'skippedConflicts' | 'skippedSymlinks'> {
  let copiedFiles = 0;
  let skippedConflicts = 0;
  let skippedSymlinks = 0;
  const pending: Array<[string, string]> = [[sourceDirectory, outputDirectory]];

  while (pending.length > 0) {
    const [source, target] = pending.pop()!;
    ensureDirectory(projectRoot, target);

    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      const sourcePath = path.join(source, entry.name);
      const targetPath = path.join(target, entry.name);
      if (entry.isSymbolicLink()) {
        skippedSymlinks++;
      } else if (entry.isDirectory()) {
        pending.push([sourcePath, targetPath]);
      } else if (entry.isFile()) {
        if (!fs.existsSync(targetPath)) {
          fs.copyFileSync(sourcePath, targetPath, fs.constants.COPYFILE_EXCL);
          copiedFiles++;
        } else if (
          !fs.statSync(targetPath).isFile() ||
          !fs.readFileSync(sourcePath).equals(fs.readFileSync(targetPath))
        ) {
          skippedConflicts++;
        }
      }
    }
  }

  return { copiedFiles, skippedConflicts, skippedSymlinks };
}

function writeJsonAtomically(filePath: string, value: unknown): void {
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
}

function mergeUsingComponents(
  usingComponents: Record<string, unknown>,
  components: Record<string, string>,
  registrationConflicts: Set<string>
): boolean {
  let changed = false;
  for (const [name, componentPath] of Object.entries(components)) {
    if (usingComponents[name] === undefined) {
      usingComponents[name] = componentPath;
      changed = true;
    } else if (usingComponents[name] !== componentPath) {
      registrationConflicts.add(name);
    }
  }
  return changed;
}

function applyPureMacleMauiUpdates(
  plan: MauiLibraryPlan,
  projectRoot: string,
  registrationConflicts: Set<string>
): void {
  const configRoot = path.dirname(plan.pagesJsonPath);
  for (const update of plan.updates) {
    const pageJsonPath = path.resolve(configRoot, `${update.sourcePath}.json`);
    if (!isWithin(projectRoot, pageJsonPath)) continue;
    let pageJson: Record<string, unknown> = {};
    if (fs.existsSync(pageJsonPath)) {
      const parsed: unknown = JSON.parse(fs.readFileSync(pageJsonPath, 'utf8'));
      if (!isRecord(parsed)) {
        throw new Error(`${path.relative(projectRoot, pageJsonPath)} must contain a JSON object.`);
      }
      pageJson = parsed;
    }
    const usingComponents = isRecord(pageJson.usingComponents) ? pageJson.usingComponents : {};
    if (mergeUsingComponents(usingComponents, update.components, registrationConflicts)) {
      pageJson.usingComponents = usingComponents;
      ensureDirectory(projectRoot, path.dirname(pageJsonPath));
      writeJsonAtomically(pageJsonPath, pageJson);
    }
  }
}

function applyUniAppPageStyleUpdate(
  entry: PageEntry,
  update: PageUpdate,
  registrationConflicts: Set<string>
): boolean {
  const style = isRecord(entry.style) ? entry.style : {};
  const usingComponents = isRecord(style.usingComponents) ? style.usingComponents : {};
  let changed = mergeUsingComponents(usingComponents, update.components, registrationConflicts);
  if (Object.keys(usingComponents).length > 0) {
    if (style.usingComponents !== usingComponents || entry.style !== style) {
      changed = true;
    }
    style.usingComponents = usingComponents;
    entry.style = style;
  }
  return changed;
}

function applyUniAppMauiUpdates(
  plan: MauiLibraryPlan,
  registrationConflicts: Set<string>
): void {
  const configuration: unknown = JSON.parse(fs.readFileSync(plan.pagesJsonPath, 'utf8'));
  if (!isRecord(configuration)) throw new Error('pages.json changed and is no longer a JSON object.');

  const updatesByPath = new Map(plan.updates.map((update) => [update.sourcePath, update]));
  let configurationChanged = false;
  for (const page of pageEntries(configuration as PagesConfiguration, plan.kind)) {
    const update = updatesByPath.get(page.sourcePath);
    if (update && applyUniAppPageStyleUpdate(page.entry, update, registrationConflicts)) {
      configurationChanged = true;
    }
  }
  if (configurationChanged) writeJsonAtomically(plan.pagesJsonPath, configuration);
}

export function installMauiLibrary(
  projectRoot: string,
  selectedLibraryDirectory: string,
  targetFolder: string
): MauiCopyResult {
  const plan = createMauiLibraryPlan(projectRoot, selectedLibraryDirectory, targetFolder);
  const selected = path.resolve(selectedLibraryDirectory);
  const sourceDist =
    path.basename(selected).toLowerCase() === 'dist' ? selected : path.join(selected, 'dist');
  const copied = copyMissingFiles(sourceDist, plan.outputDirectory, projectRoot);
  const registrationConflicts = new Set<string>();

  if (plan.kind === 'pure-macle') {
    applyPureMacleMauiUpdates(plan, projectRoot, registrationConflicts);
  } else {
    applyUniAppMauiUpdates(plan, registrationConflicts);
  }

  return {
    ...copied,
    configuredPages: plan.updates.length,
    missingEntries: plan.missingEntries,
    registrationConflicts: [...registrationConflicts].sort(),
  };
}
