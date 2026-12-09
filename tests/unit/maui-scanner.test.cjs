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
  const customRequire = (id) => {
    if (id.startsWith('./') || id.startsWith('../')) {
      const candidate = path.resolve(path.dirname(fullPath), id);
      const tsPath = `${candidate}.ts`;
      if (fs.existsSync(tsPath)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '../..'), tsPath));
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

const { referencedMauiTags } = loadTsModule('vscode/src/platform-adapters/fs/maui-tags.ts');
const { createMauiLibraryPlan } = loadTsModule('vscode/src/platform-adapters/fs/maui-scanner.ts');

test('referencedMauiTags extracts MAUI tags from Vue templates while ignoring comments', () => {
  const vue = `<template>\n  <!-- <maui-dialog /> -->\n  <view><maui-button /><maui-row /></view>\n</template>`;
  const tags = referencedMauiTags(vue, false);
  assert.deepEqual([...tags].sort(), ['maui-button', 'maui-row']);
});

test('createMauiLibraryPlan discovers used MAUI components and resolves dist entry paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-maui-'));
  try {
    const projectDir = path.join(tmpDir, 'project');
    const mauiDistDir = path.join(tmpDir, 'maui-lib', 'dist');
    fs.mkdirSync(path.join(projectDir, 'pages', 'index'), { recursive: true });
    fs.mkdirSync(path.join(mauiDistDir, 'button'), { recursive: true });

    fs.writeFileSync(path.join(mauiDistDir, 'button', 'index.js'), '// button');
    fs.writeFileSync(path.join(projectDir, 'pages.json'), JSON.stringify({ pages: [{ path: 'pages/index/index' }] }));
    fs.writeFileSync(
      path.join(projectDir, 'pages', 'index', 'index.vue'),
      '<template><maui-button /></template>'
    );

    const plan = createMauiLibraryPlan(projectDir, path.join(tmpDir, 'maui-lib'), 'components/maui');
    assert.equal(plan.kind, 'uni-app');
    assert.equal(plan.updates.length, 1);
    assert.equal(plan.updates[0].components['maui-button'], '/components/maui/button/index');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
