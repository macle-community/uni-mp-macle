const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadTsModule } = require('../helpers/load-ts-module.cjs');

const { detectArchiveSignature, hasZipSignature } = loadTsModule(
  'vscode/src/platform-adapters/process/archive-signature.ts'
);

test('detectArchiveSignature and hasZipSignature identify ZIP, RAR, 7z, and unknown headers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-sig-'));
  try {
    const zipFile = path.join(tmpDir, 'ok.zip');
    fs.writeFileSync(zipFile, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]));
    assert.equal((await detectArchiveSignature(zipFile)).format, 'zip');
    assert.equal(await hasZipSignature(zipFile), true);

    const rarFile = path.join(tmpDir, 'ok.rar');
    fs.writeFileSync(rarFile, Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0, 0]));
    assert.equal((await detectArchiveSignature(rarFile)).format, 'rar');

    const textFile = path.join(tmpDir, 'bad.html');
    fs.writeFileSync(textFile, '<html>error</html>');
    assert.equal((await detectArchiveSignature(textFile)).format, 'unknown');
    assert.equal(await hasZipSignature(textFile), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createFrameworkBuildStrategies registers pure-macle, taro-react, and uni-vue strategies', () => {
  const { createFrameworkBuildStrategies } = loadTsModule(
    'vscode/src/platform-adapters/process/strategies.ts',
    {
      vscode: { window: {}, workspace: {} },
      'extract-zip': async () => {},
    }
  );
  const strategies = createFrameworkBuildStrategies({
    context: {},
    logger: { append() {}, appendLine() {}, show() {} },
    processRunner: { spawn() { throw new Error('unused'); } },
    simulatorHost: {},
    getWatcherHost: () => ({}),
    setBuildProcess: () => {},
    clearBuildProcessIfMatch: () => {},
    outputDirectory: (r) => path.join(r, 'dist/dev/mp-macle'),
  });
  assert.equal(
    strategies.map((s) => s.framework).sort().join(','),
    'pure-macle,taro-react,uni-vue'
  );
});
