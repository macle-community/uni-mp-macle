const test = require('node:test');
const assert = require('node:assert/strict');
const { AssetPipeline } = require('../../lib/core/plugin/asset-pipeline');
const { MacleReporter } = require('../../lib/core/reporter/reporter');

test('AssetPipeline transforms wxml, wxss, wxs, project.config.json, and json via composable strategies', () => {
  const pipeline = new AssetPipeline();
  const reporter = new MacleReporter({ apis: {}, components: {}, globalconfig: {}, pageconfig: {} }, { isAutoOpenReport: false });

  const bundle = {
    'pages/index/index.wxml': { type: 'asset', fileName: 'pages/index/index.wxml', source: '<view wx:if="{{ok}}"></view>' },
    'app.wxss': { type: 'asset', fileName: 'app.wxss', source: '.box { font-size: 1rem; }' },
    'utils/helper.wxs': { type: 'asset', fileName: 'utils/helper.wxs', source: 'module.exports = {};' },
    'project.config.json': { type: 'asset', fileName: 'project.config.json', source: '{"setting":{}}' },
    'app.json': { type: 'asset', fileName: 'app.json', source: '{"subpackages":[]}' },
  };

  pipeline.processBundle(bundle, reporter, { rem2rpx: 32 });

  assert.ok(bundle['pages/index/index.maml']);
  assert.equal(bundle['pages/index/index.wxml'], undefined);
  assert.match(String(bundle['pages/index/index.maml'].source), /ma:if/);

  assert.ok(bundle['app.mass']);
  assert.match(String(bundle['app.mass'].source), /height: 100%/);
  assert.match(String(bundle['app.mass'].source), /32rpx/);

  assert.ok(bundle['utils/helper.sjs']);
  assert.match(String(bundle['project.config.json'].source), /"es6": true/);
  assert.match(String(bundle['app.json'].source), /"subPackages":\[\]/);
});

test('AssetPipeline is open for extension with custom AssetTransformer', () => {
  const customPipeline = new AssetPipeline([
    {
      id: 'custom-txt',
      canTransform: (fileName) => fileName.endsWith('.txt'),
      transform: ({ item }) => {
        item.source = String(item.source).toUpperCase();
      },
    },
  ]);
  const reporter = new MacleReporter({ apis: {}, components: {}, globalconfig: {}, pageconfig: {} }, { isAutoOpenReport: false });
  const bundle = {
    'notice.txt': { type: 'asset', fileName: 'notice.txt', source: 'hello' },
  };
  customPipeline.processBundle(bundle, reporter);
  assert.equal(bundle['notice.txt'].source, 'HELLO');
});

test('AssetPipeline decodes Uint8Array/Buffer asset sources as UTF-8 instead of comma-joined bytes', () => {
  const pipeline = new AssetPipeline();
  const reporter = new MacleReporter({ apis: {}, components: {}, globalconfig: {}, pageconfig: {} }, { isAutoOpenReport: false });

  const bundle = {
    'lib/x.wxs': { type: 'asset', fileName: 'lib/x.wxs', source: new TextEncoder().encode('require("./b.wxs")') },
    'pages/a/a.wxml': { type: 'asset', fileName: 'pages/a/a.wxml', source: Buffer.from('<view wx:if="{{ok}}"></view>') },
  };

  pipeline.processBundle(bundle, reporter, {});

  assert.equal(bundle['lib/x.sjs'].source, 'require("./b.sjs")');
  assert.match(String(bundle['pages/a/a.maml'].source), /ma:if/);
  // Guard against the "46,47,97,…" corruption.
  assert.doesNotMatch(String(bundle['lib/x.sjs'].source), /^\d+(,\d+)+$/);
});

test('AssetPipeline materializes keys before iteration so renamed assets are not reprocessed', () => {
  const pipeline = new AssetPipeline();
  const reporter = new MacleReporter({ apis: {}, components: {}, globalconfig: {}, pageconfig: {} }, { isAutoOpenReport: false });
  const bundle = {
    'a.wxss': { type: 'asset', fileName: 'a.wxss', source: '.a{color:red}' },
  };
  pipeline.processBundle(bundle, reporter, {});
  // The renamed .mass key must not be visited again (which would try to transform .mass).
  assert.deepEqual(Object.keys(bundle), ['a.mass']);
});
