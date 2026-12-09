const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.resolve(__dirname, '../..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    if (id.startsWith('./') || id.startsWith('../')) {
      const candidate = path.resolve(path.dirname(fullPath), id);
      const tsPath = `${candidate}.ts`;
      if (fs.existsSync(tsPath)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '../..'), tsPath), mocks);
      }
    }
    return require(id);
  };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    __filename: fullPath,
    __dirname: path.dirname(fullPath),
    process,
  });
  return mod.exports;
}

const { detectProjectFramework } = loadTsModule('vscode/src/platform-adapters/fs/project-detection.ts');
const { addPluginToConfig } = loadTsModule('vscode/src/platform-adapters/fs/vite-config-injector.ts', {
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
