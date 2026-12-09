'use strict';

/**
 * Guards tests that read build output (lib/, vscode-macle-uni-mp/lib/) against a stale build.
 *
 * The heuristic compares mtimes: a build output older than the newest source file that feeds it
 * means the tests would be exercising old code. `npm run build` rewrites every output, so the
 * `verify` script (build → test) always passes the guard; a plain `npm test` after editing
 * sources without rebuilding fails here with a pointer instead of testing stale code.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TS = ['.ts'];

function listFiles(dir, extensions) {
  if (!fs.existsSync(dir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(fullPath, extensions));
    else if (extensions.includes(path.extname(entry.name))) found.push(fullPath);
  }
  return found;
}

/**
 * @param {string} label human-readable name of the build, used in the failure message
 * @param {string[]} inputs source files (absolute paths)
 * @param {string[]} outputs build products that must exist and be at least as new as every input
 */
function assertBuildFresh(label, inputs, outputs) {
  assert.ok(inputs.length > 0, `${label}: no source files found`);

  let newestInput = inputs[0];
  for (const file of inputs) {
    if (fs.statSync(file).mtimeMs > fs.statSync(newestInput).mtimeMs) newestInput = file;
  }
  const newestMtime = fs.statSync(newestInput).mtimeMs;

  const stale = outputs.filter(
    (file) => !fs.existsSync(file) || fs.statSync(file).mtimeMs < newestMtime,
  );
  assert.deepEqual(
    stale,
    [],
    `${label} is missing or older than ${path.relative(REPO_ROOT, newestInput)} — run \`npm run build\` first:\n  ${stale.join('\n  ')}`,
  );
}

const SRC_DIR = path.join(REPO_ROOT, 'src');
const LIB_DIR = path.join(REPO_ROOT, 'lib');
const EXTENSION_DIR = path.join(REPO_ROOT, 'vscode-macle-uni-mp');

/**
 * `tsc -p tsconfig.json`: src/**\/*.ts → lib/**\/*.js (+ .d.ts).
 *
 * Expected outputs are derived from the CURRENT sources rather than by listing lib/: tsc never
 * deletes orphans, and lib/runtime/component-patch.js is one (its source predates the refactor
 * baseline; nothing imports it; it still ships at baseline pack parity — see CODEBASE-MAP.md).
 * Orphan outputs are inert, so the guard only checks that every source has a fresh counterpart.
 */
function assertCoreLibFresh() {
  const sources = listFiles(SRC_DIR, ['.ts']).filter((file) => !file.endsWith('.d.ts'));
  const outputs = sources.map((source) =>
    path.join(LIB_DIR, path.relative(SRC_DIR, source).replace(/\.ts$/, '.js')),
  );
  assertBuildFresh('core lib', sources, outputs);
}

/** `scripts/build-vscode.mjs`: vscode-macle-uni-mp/src + shared src → lib/extension.js (+ core bundle). */
function assertExtensionBundleFresh() {
  assertBuildFresh(
    'vscode extension bundle',
    [...listFiles(path.join(EXTENSION_DIR, 'src'), TS), ...listFiles(SRC_DIR, TS)],
    [
      path.join(EXTENSION_DIR, 'lib', 'extension.js'),
      path.join(EXTENSION_DIR, 'lib', 'macle-uni-mp.cjs'),
    ],
  );
}

module.exports = { assertBuildFresh, assertCoreLibFresh, assertExtensionBundleFresh, listFiles };
