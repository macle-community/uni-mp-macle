'use strict';

/**
 * Regenerates the golden snapshots in ./expected from the CURRENT build in lib/.
 *
 * This is a deliberate, standalone action — never run it as part of a refactor:
 *   1. npm run build          (compile the state whose behaviour you want to freeze)
 *   2. npm run test:golden:update
 *   3. Review the diff of ./expected in full. Every changed line is a behaviour change
 *      and needs an explicit reason (see docs/refactor/phase1/CONVENTIONS.md §7).
 *   4. Commit the snapshots alone, with the reason for each change in the commit body.
 */

const fs = require('node:fs');
const path = require('node:path');
const { loadLib, buildCases, REPO_ROOT } = require('./cases.cjs');

const EXPECTED_DIR = path.join(__dirname, 'expected');

async function main() {
  const lib = loadLib();
  const cases = buildCases(lib);
  fs.mkdirSync(EXPECTED_DIR, { recursive: true });

  const wanted = new Set();
  for (const testCase of cases) {
    const target = path.join(EXPECTED_DIR, testCase.name);
    wanted.add(testCase.name);
    const output = await testCase.compute(lib);
    fs.writeFileSync(target, typeof output === 'string' ? output : String(output), 'utf8');
    process.stdout.write(`updated ${path.relative(REPO_ROOT, target)}\n`);
  }

  const stale = fs
    .readdirSync(EXPECTED_DIR)
    .filter((name) => !wanted.has(name));
  for (const name of stale) {
    fs.unlinkSync(path.join(EXPECTED_DIR, name));
    process.stdout.write(`removed stale snapshot ${name}\n`);
  }

  process.stdout.write(`\n${cases.length} snapshot(s) written to ${path.relative(REPO_ROOT, EXPECTED_DIR)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
