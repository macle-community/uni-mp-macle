'use strict';

/**
 * Golden (characterization) tests.
 *
 * Each case compares the CURRENT build output against a snapshot committed under ./expected,
 * captured from the pre-refactor compiler. A mismatch means behaviour changed — that is a bug in
 * the change, not an outdated snapshot. Regeneration is a deliberate standalone action via
 * `npm run test:golden:update` (see tests/golden/update.cjs and CONVENTIONS.md §7).
 *
 * The snapshots are only meaningful for a fresh build of the current sources: a stale lib/ would
 * be compared against them just fine, so the guard below rejects it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadLib, buildCases } = require('./cases.cjs');
const { assertCoreLibFresh } = require('../helpers/build-freshness.cjs');

const EXPECTED_DIR = path.join(__dirname, 'expected');

const lib = loadLib();
const cases = buildCases(lib);

test('golden: lib/ is a fresh build of src/', () => {
  assertCoreLibFresh();
});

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
