const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadTsModule } = require('../helpers/load-ts-module.cjs');

const { detectProjectFramework } = loadTsModule('vscode/src/platform-adapters/fs/project-detection.ts');
const {
  addPluginToConfig,
  atomicWriteFileSync,
  backupConfigFile,
  restoreConfigFromBackup,
} = loadTsModule('vscode/src/platform-adapters/fs/vite-config-injector.ts', {
  vscode: { window: {} },
});
const {
  buildLaunchConfigurations,
  buildTaskConfigurations,
  mergeJsonArray,
  parseJsonConfig,
  pruneStalePureMacleLaunchConfigs,
} = loadTsModule('vscode/src/platform-adapters/fs/json-config-utils.ts');

test('detectProjectFramework distinguishes taro-react, uni-vue, and pure-macle projects', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-detect-'));
  try {
    const taroDir = path.join(tmpDir, 'taro-app');
    fs.mkdirSync(taroDir);
    fs.writeFileSync(path.join(taroDir, 'package.json'), JSON.stringify({ dependencies: { '@tarojs/taro': '^4.0.0' } }));
    assert.equal(detectProjectFramework(taroDir), 'taro-react');

    const pureDir = path.join(tmpDir, 'pure-app');
    fs.mkdirSync(pureDir);
    fs.writeFileSync(path.join(pureDir, 'project.config.json'), '{}');
    assert.equal(detectProjectFramework(pureDir), 'pure-macle');

    const uniDir = path.join(tmpDir, 'uni-app');
    fs.mkdirSync(uniDir);
    fs.writeFileSync(path.join(uniDir, 'pages.json'), '{}');
    assert.equal(detectProjectFramework(uniDir), 'uni-vue');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('addPluginToConfig injects macleUniPlugin into ESM and CJS Vite configs', () => {
  const esmInput = `import { defineConfig } from 'vite';\nexport default defineConfig({\n  plugins: [uni()],\n});`;
  const esmUpdated = addPluginToConfig(esmInput, '@macle-community/uni-mp', false);
  assert.match(esmUpdated, /import macleUniPlugin from "@macle-community\/uni-mp";/);
  assert.match(esmUpdated, /macleUniPlugin\(\{ sourceMaps: true, isAutoOpenReport: false \}\)/);

  const cjsInput = `module.exports = {\n  plugins: [],\n};`;
  const cjsUpdated = addPluginToConfig(cjsInput, './node_modules/.cache/macle-uni-mp.cjs', true);
  assert.match(cjsUpdated, /const macleUniPlugin = require\("\.\/node_modules\/\.cache\/macle-uni-mp\.cjs"\);/);
});

test('json-config-utils parses JSONC, merges arrays, and builds framework launch/task configs', () => {
  const parsed = parseJsonConfig('{\n  // comment\n  "version": "0.2.0",\n  "configurations": [],\n}');
  assert.equal(parsed.version, '0.2.0');

  const launch = {
    configurations: [
      { name: 'Macle: Compile & Debug Pure Macle' },
      { name: 'Custom Debug' },
    ],
  };
  pruneStalePureMacleLaunchConfigs(launch);
  assert.deepEqual(launch.configurations, [{ name: 'Custom Debug' }]);

  const merged = mergeJsonArray(
    launch.configurations,
    buildLaunchConfigurations('pure-macle', '/app', 'linux'),
    'name'
  );
  assert.equal(merged.length, 2);
  assert.equal(buildTaskConfigurations('uni-vue', 'demo')[0].label, 'Macle: Start Vue H5');
});

test('atomicWriteFileSync replaces a file without leaving temp files behind', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-atomic-'));
  try {
    const target = path.join(dir, 'vite.config.ts');
    fs.writeFileSync(target, 'original', 'utf8');

    atomicWriteFileSync(target, 'updated');
    assert.equal(fs.readFileSync(target, 'utf8'), 'updated');

    // Only the target must remain — any `.tmp` sibling would mean a leak.
    assert.deepEqual(fs.readdirSync(dir), ['vite.config.ts']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backupConfigFile snapshots the original once and restoreConfigFromBackup reverts edits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-backup-'));
  try {
    const configPath = path.join(dir, 'vite.config.ts');
    const pristine = 'import { defineConfig } from "vite";\n';
    fs.writeFileSync(configPath, pristine, 'utf8');

    const backupPath = backupConfigFile(configPath);
    assert.equal(backupPath, `${configPath}.macle-backup`);
    assert.equal(fs.readFileSync(backupPath, 'utf8'), pristine);

    // Simulate the regex injection, then a second backup attempt.
    atomicWriteFileSync(configPath, `${pristine}injected\n`);
    backupConfigFile(configPath);
    // The second call must not overwrite the pristine backup with the injected text.
    assert.equal(fs.readFileSync(backupPath, 'utf8'), pristine);

    assert.equal(restoreConfigFromBackup(configPath), true);
    assert.equal(fs.readFileSync(configPath, 'utf8'), pristine);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('restoreConfigFromBackup is a no-op when there is no backup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-nobackup-'));
  try {
    const configPath = path.join(dir, 'vite.config.ts');
    fs.writeFileSync(configPath, 'untouched', 'utf8');
    assert.equal(restoreConfigFromBackup(configPath), false);
    assert.equal(fs.readFileSync(configPath, 'utf8'), 'untouched');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
