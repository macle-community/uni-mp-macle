import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as babel from '@babel/core';
import * as t from '@babel/types';
import type { VariableDeclaration, VariableDeclarator } from '@babel/types';
import {
  collectReferences,
  containsDocumentationUrl,
  isRecord,
  isStaticInitializer,
  type JsonRecord,
} from './extract-rules-ast';
import { buildRenameMaps, classifySandbox } from './extract-rules-collect';

interface DeclarationEntry {
  node: VariableDeclaration;
  decl: VariableDeclarator;
}

const inputFile = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.resolve(__dirname, '../../index.js');
const outputFile = path.resolve(__dirname, '../../src/core/rules/rules.ts');

if (!fs.existsSync(inputFile)) {
  console.error(`[Error] Cannot find source file: ${inputFile}`);
  console.error('Usage: npm run extract-rules -- <path-to-original-index.js>');
  process.exit(1);
}

console.log(`[Extract] Parsing ${inputFile}...`);
const sourceCode = fs.readFileSync(inputFile, 'utf8');
const parsed = babel.parseSync(sourceCode, { sourceType: 'script' });
if (!parsed) throw new Error(`Unable to parse source file: ${inputFile}`);

const declarationsByName = new Map<string, DeclarationEntry>();
for (const node of parsed.program.body) {
  if (!t.isVariableDeclaration(node)) continue;
  for (const decl of node.declarations) {
    if (t.isIdentifier(decl.id)) declarationsByName.set(decl.id.name, { node, decl });
  }
}

const staticNodes: VariableDeclaration[] = [];
const includedDeclarations = new Set<VariableDeclarator>();
/** Declarations whose initializer carries a documentation URL but is not a static literal. */
const skippedDeclarations: string[] = [];

function includeDeclaration(entry: DeclarationEntry): void {
  if (includedDeclarations.has(entry.decl)) return;
  if (!isStaticInitializer(entry.decl.init)) {
    // Not an error on its own (e.g. a rule built by a function call we cannot evaluate),
    // but it must be visible: previously these were dropped without a trace.
    if (t.isIdentifier(entry.decl.id)) skippedDeclarations.push(entry.decl.id.name);
    return;
  }
  includedDeclarations.add(entry.decl);

  for (const name of collectReferences(entry.decl.init)) {
    const dependency = declarationsByName.get(name);
    if (dependency) includeDeclaration(dependency);
  }

  staticNodes.push(t.variableDeclaration(entry.node.kind, [entry.decl]));
}

for (const entry of declarationsByName.values()) {
  if (containsDocumentationUrl(entry.decl.init)) includeDeclaration(entry);
}

const staticCode = babel.transformFromAstSync(t.file(t.program(staticNodes)), sourceCode)?.code;
if (!staticCode) throw new Error(`Unable to generate static declarations from ${inputFile}`);

const sandbox: JsonRecord = {
  Object,
  Array,
  String,
  Number,
  Boolean,
  RegExp,
  Date,
  Math,
  JSON,
  console,
  globalThis: {},
  window: {},
  global: {},
  self: {},
  exports: {},
  module: { exports: {} },
  require: () => new Proxy(() => ({}), { get: () => () => ({}) }),
  __dirname: path.dirname(inputFile),
  __filename: inputFile,
};

vm.createContext(sandbox);
try {
  // eslint-disable-next-line sonarjs/code-eval -- offline build-time extraction in an isolated vm context
  vm.runInContext(staticCode, sandbox);
} catch (error) {
  console.error(`[Error] Failed to evaluate the static rule declarations from ${inputFile}.`);
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
}

/**
 * Names of the declarations that were evaluated into the sandbox. Anything the
 * extraction expects but cannot find is reported below rather than silently omitted.
 */
const evaluatedNames = new Set<string>();
for (const node of staticNodes) {
  for (const decl of node.declarations) {
    if (t.isIdentifier(decl.id)) evaluatedNames.add(decl.id.name);
  }
}

const classified = classifySandbox(sandbox);
const { apis, components, globalconfig, pageconfig } = classified;
const { unclassified, knownUnsupported } = classified;

const declaredButMissing = [...evaluatedNames].filter(
  (name) => !(name in sandbox) || !isRecord(sandbox[name])
);

const { apiRenameMap, paramRenameMap } = buildRenameMaps(apis);

const outputContent = `// Auto-generated from original index.js by scripts/extract-rules.ts
// Do not hand-edit: rerun \`npm run extract-rules\`. Macle-only rules live in
// ./rule-supplements.ts and are merged below.
import type { Rule } from '../domain/types';
import { RULE_STATUS_OVERRIDES, SUPPLEMENTAL_APIS } from './rule-supplements';

export const API_RENAME_MAP: Record<string, string> = ${JSON.stringify(apiRenameMap, null, 2)};

export const PARAM_RENAME_MAP: Record<string, Record<string, string>> = ${JSON.stringify(paramRenameMap, null, 2)};

export const CONTEXT_MANAGERS: Record<string, string> = {
  getRecorderManager: 'RecorderManager',
  getFileSystemManager: 'FileSystemManager',
  downloadFile: 'DownloadTask',
  createCameraContext: 'CameraContext',
  createVideoContext: 'VideoContext',
  createAudioContext: 'AudioContext',
  createSelectorQuery: 'SelectorQuery',
  createMapContext: 'MapContext',
  getUpdateManager: 'UpdateManager',
};

const apisGenerated = ${JSON.stringify(apis, null, 2)} as Record<string, Rule>;

const componentsGenerated = ${JSON.stringify(components, null, 2)} as Record<string, Rule>;

const globalconfigGenerated = ${JSON.stringify(globalconfig, null, 2)} as Record<string, Rule>;

const pageconfigGenerated = ${JSON.stringify(pageconfig, null, 2)} as Record<string, Rule>;

// Macle-only rules and status corrections live in ./rule-supplements.ts so that
// regenerating this file never discards hand-maintained data.
function applyStatusOverrides<T extends Record<string, Rule>>(
  table: T,
  overrides: Record<string, number> | undefined
): T {
  if (!overrides) return table;
  for (const [name, status] of Object.entries(overrides)) {
    const rule = table[name];
    if (rule) rule.status = status;
  }
  return table;
}

export const apis: Record<string, Rule> = {
  ...applyStatusOverrides(apisGenerated, RULE_STATUS_OVERRIDES.apis),
  ...SUPPLEMENTAL_APIS,
};

export const components = applyStatusOverrides(componentsGenerated, RULE_STATUS_OVERRIDES.components);

export const globalconfig = globalconfigGenerated;

export const pageconfig = pageconfigGenerated;
`;

const totalRules =
  Object.keys(apis).length +
  Object.keys(components).length +
  Object.keys(globalconfig).length +
  Object.keys(pageconfig).length;

// ---- Loud degradation report -------------------------------------------------
// Previously every one of these conditions was invisible: the script would happily
// write a partial or empty rules file and print "Success!".

if (skippedDeclarations.length > 0) {
  console.warn(
    `[Warn] ${skippedDeclarations.length} declaration(s) carry a documentation URL but have a non-static initializer and were skipped:`
  );
  for (const name of skippedDeclarations.slice(0, 20)) console.warn(`  - ${name}`);
  if (skippedDeclarations.length > 20) {
    console.warn(`  ...and ${skippedDeclarations.length - 20} more`);
  }
}

if (declaredButMissing.length > 0) {
  console.error(
    `[Error] ${declaredButMissing.length} declaration(s) did not survive vm evaluation: ${declaredButMissing
      .slice(0, 20)
      .join(', ')}`
  );
  process.exit(1);
}

if (knownUnsupported.length > 0) {
  console.log(
    `[Info] ${knownUnsupported.length} WXML structural reference entries are out of scope and skipped: ${knownUnsupported
      .slice(0, 20)
      .join(', ')}`
  );
}

if (unclassified.length > 0) {
  console.error(
    `[Error] ${unclassified.length} value(s) have a documentation URL that matches no known category: ${unclassified
      .slice(0, 20)
      .join(', ')}`
  );
  console.error('The source format probably changed. Update addByDocumentationUrl() before regenerating.');
  process.exit(1);
}

if (totalRules === 0) {
  console.error(
    `[Error] Extraction produced zero rules from ${inputFile}. Refusing to overwrite ${outputFile}.`
  );
  process.exit(1);
}

if (staticNodes.length === 0) {
  console.error(`[Error] No static declarations could be extracted from ${inputFile}.`);
  process.exit(1);
}

fs.writeFileSync(outputFile, outputContent, 'utf8');
console.log(
  `[Extract] Success! ${totalRules} rules (${Object.keys(apis).length} APIs, ${Object.keys(components).length} components, ${Object.keys(globalconfig).length} app config, ${Object.keys(pageconfig).length} page config) from ${staticNodes.length} declarations -> src/core/rules/rules.ts`
);
