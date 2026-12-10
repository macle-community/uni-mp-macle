const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '../..');

const rules = require('../../lib/core/rules/rules');
const supplements = require('../../lib/core/rules/rule-supplements');

/**
 * Builds a throwaway "repo" containing the compiled extractor, the upstream `index.js`,
 * and an empty `src/core/rules/rules.ts`. The extractor resolves its paths relative to
 * its own `__dirname`, so this keeps test runs from touching the real rules file.
 */
function makeScratchRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-extract-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src/core/rules'), { recursive: true });
  fs.cpSync(path.join(repoRoot, 'scripts/lib'), path.join(dir, 'scripts/lib'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'index.js'), path.join(dir, 'index.js'));
  const rulesPath = path.join(dir, 'src/core/rules/rules.ts');
  fs.writeFileSync(rulesPath, '', 'utf8');
  return { dir, rulesPath };
}

function runExtractor(cwd, sourcePath) {
  const args = [path.join(cwd, 'scripts/lib/extract-rules.js')];
  if (sourcePath) args.push(sourcePath);
  return execFileSync(process.execPath, args, {
    cwd,
    stdio: 'pipe',
    // The copied scripts still `require` third-party packages from the real repo.
    env: { ...process.env, NODE_PATH: path.join(repoRoot, 'node_modules') },
  });
}

test('generated rules and hand-maintained supplements are both present in the final tables', () => {
  // A rule that only ever existed in the hand-edited file must survive regeneration.
  for (const name of Object.keys(supplements.SUPPLEMENTAL_APIS)) {
    assert.ok(rules.apis[name], `supplement ${name} is missing from the merged apis table`);
    assert.deepEqual(rules.apis[name], supplements.SUPPLEMENTAL_APIS[name]);
  }

  // Upstream rules are still generated.
  assert.ok(rules.apis.canIUse, 'a documented upstream API should still be extracted');
  assert.ok(Object.keys(rules.apis).length > Object.keys(supplements.SUPPLEMENTAL_APIS).length);
});

test('hand-edited status overrides are re-applied after generation', () => {
  for (const [name, status] of Object.entries(supplements.RULE_STATUS_OVERRIDES.apis)) {
    assert.equal(rules.apis[name]?.status, status, `apis.${name} status override not applied`);
  }
  for (const [name, status] of Object.entries(supplements.RULE_STATUS_OVERRIDES.components)) {
    assert.equal(
      rules.components[name]?.status,
      status,
      `components.${name} status override not applied`
    );
  }
});

test('the extractor emits the supplement merge and is idempotent', () => {
  const { dir, rulesPath } = makeScratchRepo();
  try {
    runExtractor(dir);
    const first = fs.readFileSync(rulesPath, 'utf8');
    runExtractor(dir);
    const second = fs.readFileSync(rulesPath, 'utf8');

    assert.equal(second, first, 'regeneration must be stable');

    // The generated module must keep merging hand-maintained data rather than dropping it.
    assert.match(first, /import \{ RULE_STATUS_OVERRIDES, SUPPLEMENTAL_APIS \} from '\.\/rule-supplements'/);
    assert.match(first, /\.\.\.SUPPLEMENTAL_APIS/);
    assert.match(first, /applyStatusOverrides\(componentsGenerated, RULE_STATUS_OVERRIDES\.components\)/);
    // The Macle-only APIs must NOT be baked into the generated table (they live in the
    // supplement module); a doc-less rule would appear as a top-level `"name": {` entry.
    assert.doesNotMatch(first, /^\s{2}"getAuthCode": \{/m);
    assert.doesNotMatch(first, /^\s{2}"getOpenUserInfo": \{/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the extractor refuses to write rules when the source yields nothing', () => {
  const { dir, rulesPath } = makeScratchRepo();
  try {
    const emptySource = path.join(dir, 'empty.js');
    fs.writeFileSync(emptySource, 'var unrelated = 1;\n', 'utf8');

    assert.throws(
      () => runExtractor(dir, emptySource),
      /Command failed|zero rules/,
      'empty input must make the extractor exit non-zero'
    );
    assert.equal(fs.readFileSync(rulesPath, 'utf8'), '', 'rules file must be left untouched');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the extractor reports WXML reference entries as intentionally skipped', () => {
  const { dir } = makeScratchRepo();
  try {
    const output = runExtractor(dir).toString();
    assert.match(output, /WXML structural reference entries are out of scope/);
    assert.match(output, /Success!/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
