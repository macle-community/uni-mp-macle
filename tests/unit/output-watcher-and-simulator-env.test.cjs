const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
  const fullPath = path.resolve(__dirname, '../..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require,
    setTimeout,
    clearTimeout,
    __filename: fullPath,
    __dirname: path.dirname(fullPath),
  });
  return mod.exports;
}

const {
  isMacleAppRoot,
  findMacleRootUpwards,
  outputSignature,
  didBuildProcessStop,
  waitForOutputChange,
} = loadTsModule('vscode-macle-uni-mp/src/platform-adapters/fs/output-watcher-utils.ts');
const {
  requestSimulatorRefresh,
  syncCompiledAppToComposeDebug,
} = loadTsModule('vscode-macle-uni-mp/src/platform-adapters/simulator/cdp-reloader.ts');

test('isMacleAppRoot and findMacleRootUpwards locate Macle project roots accurately', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-root-test-'));
  try {
    const nestedFile = path.join(tmpDir, 'src', 'pages', 'index.vue');
    fs.mkdirSync(path.dirname(nestedFile), { recursive: true });
    fs.writeFileSync(nestedFile, '<template/>', 'utf8');
    assert.equal(isMacleAppRoot(tmpDir), false);

    fs.writeFileSync(path.join(tmpDir, 'src', 'manifest.json'), '{}', 'utf8');
    assert.equal(isMacleAppRoot(tmpDir), true);
    assert.equal(findMacleRootUpwards(nestedFile), tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('outputSignature and waitForOutputChange detect stabilized build output and early exit', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-sig-test-'));
  try {
    const before = await outputSignature(tmpDir);
    assert.equal(before, '');

    const failedChild = { signalCode: null, exitCode: 1 };
    assert.equal(didBuildProcessStop(failedChild, () => false), true);
    assert.equal(await waitForOutputChange(tmpDir, before, failedChild, () => false, 200, 10, 5), false);

    fs.writeFileSync(path.join(tmpDir, 'app.js'), 'console.log(1);', 'utf8');
    const runningChild = { signalCode: null, exitCode: null };
    const changed = await waitForOutputChange(tmpDir, before, runningChild, () => false, 500, 20, 10);
    assert.equal(changed, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('requestSimulatorRefresh and syncCompiledAppToComposeDebug handle IPC and file copy', () => {
  const sent = [];
  requestSimulatorRefresh({
    exitCode: null,
    connected: true,
    send: (msg) => { sent.push(msg); return true; },
  });
  assert.deepEqual(sent, ['refresh-simulator']);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-sync-test-'));
  try {
    const compileApp = path.join(tmpDir, 'compile', 'app');
    const debugParent = path.join(tmpDir, 'compose', 'debug');
    const debugApp = path.join(debugParent, 'app');
    fs.mkdirSync(compileApp, { recursive: true });
    fs.mkdirSync(debugParent, { recursive: true });
    fs.writeFileSync(path.join(compileApp, 'app.js'), 'ok', 'utf8');

    const logs = [];
    syncCompiledAppToComposeDebug(compileApp, debugApp, {
      append: () => {},
      appendLine: (l) => logs.push(l),
      show: () => {},
    });
    assert.equal(fs.readFileSync(path.join(debugApp, 'app.js'), 'utf8'), 'ok');
    assert.equal(logs.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
