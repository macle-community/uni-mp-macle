'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const { transformWxmlToMaml } = require('../lib/transformers/template');
const { transformWxssToMass } = require('../lib/transformers/style');
const { transformJsToMacle } = require('../lib/transformers/script');
const uniMaclePlugin = require('../lib/index');

test('transformWxmlToMaml rewrites wx directives, wxs tags, and extensions without touching interpolations', () => {
  const input = '<!-- wx:if --><wxs src="./a.wxs" module="m"/><view wx:if="{{ok}}" wx-attr="1">{{wx:keep}}</view>';
  const out = transformWxmlToMaml(input);
  assert.equal(
    out,
    '<!-- wx:if --><sjs src="./a.sjs" module="m"/><view ma:if="{{ok}}" ma-attr="1">{{wx:keep}}</view>'
  );
});

test('transformWxssToMass rewrites @import and url() .wxss references', () => {
  const input = '@import "./base.wxss"; .bg { background: url("./a.wxss"); }';
  const out = transformWxssToMass(input);
  assert.equal(out, '@import "./base.mass"; .bg { background: url("./a.mass"); }');
});

test('transformJsToMacle rewrites wx, globalThis.wx, wx.$cache, and for..in wx', () => {
  const input = [
    'const g = globalThis.wx || window.wx || self.wx;',
    'globalThis.wx = newWx;',
    'wx.$flag = true;',
    'wx.login({});',
    'for (const k in wx) { target[k] = wx[k]; }',
  ].join('\n');

  const { code, calledApis } = transformJsToMacle(input, 'sample.js');
  assert.match(code, /globalThis\.ma \|\| window\.ma \|\| self\.ma/);
  assert.match(code, /globalThis\.wx = newWx/);
  assert.match(code, /__macleUniCache.*\)\.\$flag = true/);
  assert.match(code, /ma\.getAuthCode\(\{\}\)/);
  assert.match(code, /typeof Proxy === "function"/);
  assert.ok(calledApis.login);
});

test('transformJsToMacle bridges Component lifetimes, observers, and behaviors', () => {
  const input = `Component({
    behaviors: ['wx://form-field', 'custom-behavior'],
    properties: {
      uP: { type: null, value: '' },
      a: String,
      obj: { type: Object, value: {} }
    },
    lifetimes: {
      attached() { this.attachedCalled = true; },
      ready() { this.readyCalled = true; }
    },
    observers: {
      uP() { this.upCalls = (this.upCalls || 0) + 1; },
      'a, obj.nested'() { this.multiCalls = (this.multiCalls || 0) + 1; },
      '**'() { this.wildCalls = (this.wildCalls || 0) + 1; }
    }
  });`;

  const { code } = transformJsToMacle(input, 'comp.js');
  let capturedOpts = null;
  const sandbox = {
    Component: (opts) => {
      capturedOpts = opts;
      return opts;
    },
    Page: (opts) => opts,
  };
  vm.runInNewContext(code, sandbox);

  assert.ok(capturedOpts);
  assert.equal(typeof capturedOpts.attached, 'function');
  assert.equal(typeof capturedOpts.ready, 'function');
  assert.deepEqual(Array.from(capturedOpts.behaviors), ['custom-behavior']);

  const ctx = { $vm: {}, properties: { uP: '1,0,0', a: '', obj: {} } };
  capturedOpts.properties.uP.observer.call(ctx, '1,1,0');
  assert.equal(ctx.properties.uP, '1,1,0');
  assert.equal(ctx.upCalls, 1);

  capturedOpts.properties.a.observer.call(ctx, 'hello');
  assert.equal(ctx.properties.a, 'hello');
  assert.equal(ctx.multiCalls, 1);
  assert.equal(ctx.wildCalls, 1);

  capturedOpts.ready.call(ctx);
  assert.equal(ctx.upCalls, 2);
  assert.equal(ctx.readyCalled, true);
});

test('uniMaclePlugin generateBundle enables es6 by default and transforms .wxs to .sjs', () => {
  const plugin = uniMaclePlugin({ isAutoOpenReport: false });
  const bundle = {
    'project.config.json': {
      type: 'asset',
      fileName: 'project.config.json',
      source: JSON.stringify({ setting: { urlCheck: false } }),
    },
    'utils/helper.wxs': {
      type: 'asset',
      fileName: 'utils/helper.wxs',
      source: 'var sub = require("./sub.wxs");',
    },
  };

  plugin.generateBundle.call({}, {}, bundle);

  const cfg = JSON.parse(bundle['project.config.json'].source);
  assert.equal(cfg.setting.es6, true);
  assert.equal(cfg.setting.es5, false);
  assert.ok(bundle['utils/helper.sjs']);
  assert.equal(bundle['utils/helper.wxs'], undefined);
  assert.equal(bundle['utils/helper.sjs'].source, 'var sub = require("./sub.sjs");');
});

test('MacleReporter ignores uni-app runtime helpers like createComponent and createPage', () => {
  const { MacleReporter } = require('../lib/reporter');
  const rules = require('../lib/rules');
  const reporter = new MacleReporter(rules, { isAutoOpenReport: false });

  reporter.recordScript('games/flowfree/FlowFree.js', {
    createComponent: { lines: [10], props: [] },
  });
  reporter.recordScript('pages/index/index.js', {
    createPage: { lines: [20], props: [] },
  });

  assert.equal(reporter.transforms['games/flowfree/FlowFree.js'].status, 1);
  assert.deepEqual(reporter.transforms['games/flowfree/FlowFree.js'].components, []);
  assert.equal(reporter.transforms['pages/index/index.js'].status, 1);
  assert.deepEqual(reporter.transforms['pages/index/index.js'].components, []);
});

test('transformWxmlToMaml and Component wrapper route dynamic events through static __macle_ev_* dispatchers', () => {
  const maml = transformWxmlToMaml('<view bindtap="{{cell.p}}" catchtouchmove="{{g}}">{{cell.p}}</view>');
  assert.equal(
    maml,
    '<view bindtap="__macle_ev_tap" data-macle-ev-tap="{{cell.p}}" catchtouchmove="__macle_ev_touchmove" data-macle-ev-touchmove="{{g}}">{{cell.p}}</view>'
  );

  let capturedOpts = null;
  const result = transformJsToMacle('Component({ methods: {} });');
  const fn = new Function('Component', 'ma', result.code);
  fn((opts) => {
    capturedOpts = opts;
    return opts;
  }, {});

  assert.equal(typeof capturedOpts.methods.__macle_ev_tap, 'function');
  let calledWith = null;
  const ctx = {
    e6_1_0(e) {
      calledWith = e;
      return 42;
    },
  };
  const ret = capturedOpts.methods.__macle_ev_tap.call(ctx, {
    currentTarget: { dataset: { macleEvTap: 'e6_1_0' } },
  });
  assert.equal(ret, 42);
  assert.deepEqual(calledWith, { currentTarget: { dataset: { macleEvTap: 'e6_1_0' } } });
});
