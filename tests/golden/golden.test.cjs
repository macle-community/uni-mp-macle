'use strict';

/**
 * Golden (characterization) tests.
 *
 * Each case compares the CURRENT build output against a snapshot committed under ./expected,
 * captured from the pre-refactor compiler. A mismatch means behaviour changed — that is a bug in
 * the change, not an outdated snapshot. Regeneration is a deliberate standalone action via
 * `npm run test:golden:update` (see tests/golden/update.cjs and CONVENTIONS.md §7).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadLib, buildCases } = require('./cases.cjs');

const EXPECTED_DIR = path.join(__dirname, 'expected');

const lib = loadLib();
const cases = buildCases(lib);

for (const testCase of cases) {
  test(`golden: ${testCase.name}`, async () => {
    const expectedPath = path.join(EXPECTED_DIR, testCase.name);
    assert.ok(
      fs.existsSync(expectedPath),
      `missing snapshot ${expectedPath} — regenerate deliberately with npm run test:golden:update`,
    );
    const expected = fs.readFileSync(expectedPath, 'utf8');
    const actual = await testCase.compute(lib);
    assert.equal(actual, expected, `behaviour changed for ${testCase.name}`);
  });
}
