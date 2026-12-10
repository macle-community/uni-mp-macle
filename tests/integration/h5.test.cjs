'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const uniMaclePlugin = require('../../lib/index');

test('uniMaclePlugin.h5 configures base ./ and emits Macle H5 config files and bridge', async () => {
  const plugin = uniMaclePlugin.h5({
    forceH5Macle: true,
    appid: 'test_h5_appid',
    projectName: 'TestH5App',
  });

  const cfg = plugin.config();
  assert.equal(cfg.base, './');
  assert.match(cfg.build.outDir, /h5-macle$/);

  plugin.configResolved({ root: process.cwd(), build: { outDir: cfg.build.outDir } });

  const bundle = {
    'index.html': {
      type: 'asset',
      fileName: 'index.html',
      source: '<!DOCTYPE html><html><head><title>App</title></head><body><div id="app"></div></body></html>',
    },
  };

  plugin.generateBundle.call({}, {}, bundle);

  const projectCfg = JSON.parse(bundle['project.config.json'].source);
  assert.equal(projectCfg.appid, 'test_h5_appid');
  assert.equal(projectCfg.compileType, 'miniprogram');
  assert.equal(projectCfg.projectname, 'TestH5App');

  const appCfg = JSON.parse(bundle['app-config.json'].source);
  assert.equal(appCfg.type, 'legacy');
  assert.equal(appCfg.entryPagePath, 'index.html');
  assert.deepEqual(appCfg.pages, ['index.html']);

  const macleCfg = JSON.parse(bundle['.macle.config.json'].source);
  assert.equal(macleCfg.appID, 'test_h5_appid');
  assert.equal(macleCfg.entryPagePath, 'index.html');
  assert.equal(macleCfg.isCompile, false);

  assert.ok(bundle['src/lib/macle-h5-bridge.js']);
  assert.match(bundle['index.html'].source, /<script src="src\/lib\/macle-h5-bridge\.js"><\/script>/);

  // Verify the runtime bridge in a sandbox
  let closed = false;
  const sandbox = {
    uni: {},
    ma: {
      getAuthCode(opts) {
        opts.success({ errMsg: 'getAuthCode: ok', authCode: 'h5_auth_789' });
      },
      scanCode(opts) {
        opts.success({ result: 'qr_ok' });
      },
      miniProgram: {
        close(opts) {
          closed = true;
          opts.success({ errMsg: 'close:ok' });
        },
      },
    },
    Promise,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(bundle['src/lib/macle-h5-bridge.js'].source, sandbox);

  const loginRes = await sandbox.uni.login();
  assert.equal(loginRes.authCode, 'h5_auth_789');
  assert.equal(loginRes.code, 'h5_auth_789');

  const scanRes = await sandbox.uni.scanCode();
  assert.equal(scanRes.result, 'qr_ok');

  await sandbox.uni.exitMiniProgram();
  assert.equal(closed, true);
});

test('h5 plugin derives a deterministic appid when none is configured (reproducible builds)', () => {
  const build = () => {
    const plugin = uniMaclePlugin.h5({ forceH5Macle: true, projectName: 'ReproProject' });
    const cfg = plugin.config();
    plugin.configResolved({ root: process.cwd(), build: { outDir: cfg.build.outDir } });
    const bundle = {
      'index.html': {
        type: 'asset',
        fileName: 'index.html',
        source: '<html><head></head><body><div id="app"></div></body></html>',
      },
    };
    plugin.generateBundle.call({}, {}, bundle);
    return JSON.parse(bundle['project.config.json'].source).appid;
  };

  const first = build();
  const second = build();
  assert.equal(first, second, 'same project name must yield the same appid across builds');
  assert.match(first, /^macle_h5_[0-9a-f]{8}$/);
  assert.notEqual(first, `macle_h5_${Date.now()}`);
});
