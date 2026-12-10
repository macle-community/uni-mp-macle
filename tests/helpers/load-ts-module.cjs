'use strict';

// Shared loader for the compiled-on-the-fly TypeScript modules used by the unit
// tests. Earlier each test file carried its own copy of `loadTsModule` with
// subtle drift (some passed `createRequire`-backed resolution, some did not; the
// sandbox globals differed). That drift both hurt maintainability and caused a
// performance bug: without memoization and correct relative-mock resolution a
// single `loadTsModule` call could evaluate ~1800 modules (≈4s). Memoizing per
// (absolute path + mock identity) keeps it to the few dozen modules actually
// reachable and cuts the slow test to well under 200ms.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const esbuild = require('esbuild');

const repoRoot = path.resolve(__dirname, '../..');

// Cache keyed by absolute module path. Each cache entry records the mocks object
// it was built with, so callers that pass a *different* mocks identity (distinct
// fakes) get an independent instance rather than a stale one.
const cache = new Map();

function transformTsModule(fullPath) {
  const source = fs.readFileSync(fullPath, 'utf8');
  return esbuild.transformSync(source, { loader: 'ts', format: 'cjs' }).code;
}

function loadTsModule(relPath, mocks = {}, extraGlobals = {}) {
  const fullPath = path.resolve(repoRoot, relPath);

  const cached = cache.get(fullPath);
  if (cached && cached.mocks === mocks) {
    return cached.exports;
  }

  const code = transformTsModule(fullPath);
  const mod = { exports: {} };
  const localRequire = createRequire(fullPath);

  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    if (id.startsWith('./') || id.startsWith('../')) {
      const candidate = path.resolve(path.dirname(fullPath), id);
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        const tsPath = `${candidate}${ext}`;
        if (fs.existsSync(tsPath)) {
          return loadTsModule(path.relative(repoRoot, tsPath), mocks, extraGlobals);
        }
      }
    }
    return localRequire(id);
  };

  cache.set(fullPath, { mocks, exports: mod.exports });

  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    __filename: fullPath,
    __dirname: path.dirname(fullPath),
    process,
    Buffer,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...extraGlobals,
  });

  return mod.exports;
}

module.exports = { loadTsModule, repoRoot };
