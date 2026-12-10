const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const uniMaclePlugin = require('../../lib/index');

function withEnv(overrides, fn) {
  const saved = {};
  for (const key of Object.keys(overrides)) {
    saved[key] = process.env[key];
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('mp plugin config() derives mp-macle outDir without mutating process.env.UNI_OUTPUT_DIR', () => {
  withEnv(
    {
      UNI_CUSTOM_PLATFORM: 'mp-macle',
      NODE_ENV: 'development',
      UNI_OUTPUT_DIR: path.resolve('/proj', 'dist/dev/mp-weixin'),
    },
    () => {
      const before = process.env.UNI_OUTPUT_DIR;
      const plugin = uniMaclePlugin();
      const cfg = plugin.config();
      assert.match(cfg.build.outDir, /mp-macle$/);
      assert.equal(
        process.env.UNI_OUTPUT_DIR,
        before,
        'plugin must not mutate process.env.UNI_OUTPUT_DIR as shared global state'
      );
    }
  );
});

test('mp plugin config() falls back to dist/<mode>/mp-macle when UNI_OUTPUT_DIR is unset', () => {
  withEnv(
    { UNI_CUSTOM_PLATFORM: 'mp-macle', NODE_ENV: 'production', UNI_OUTPUT_DIR: undefined },
    () => {
      const plugin = uniMaclePlugin();
      const cfg = plugin.config();
      assert.match(cfg.build.outDir, /dist[\\/]build[\\/]mp-macle$/);
      assert.equal(process.env.UNI_OUTPUT_DIR, undefined, 'must not create UNI_OUTPUT_DIR');
    }
  );
});

test('h5 plugin config() derives h5-macle outDir without mutating process.env.UNI_OUTPUT_DIR', () => {
  withEnv(
    {
      UNI_CUSTOM_PLATFORM: 'h5-macle',
      NODE_ENV: 'development',
      UNI_OUTPUT_DIR: path.resolve('/proj', 'dist/dev/h5'),
    },
    () => {
      const before = process.env.UNI_OUTPUT_DIR;
      const plugin = uniMaclePlugin.h5({ forceH5Macle: true });
      const cfg = plugin.config();
      assert.match(cfg.build.outDir, /h5-macle$/);
      assert.equal(
        process.env.UNI_OUTPUT_DIR,
        before,
        'h5 plugin must not mutate process.env.UNI_OUTPUT_DIR'
      );
    }
  );
});
