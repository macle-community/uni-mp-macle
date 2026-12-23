'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const { transformWxmlToMaml } = require('../../lib/core/transformers/template');
const { transformWxssToMass } = require('../../lib/core/transformers/style');
const { transformJsToMacle } = require('../../lib/core/transformers/script');
const uniMaclePlugin = require('../../lib/index');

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
  assert.match(code, /ma\.getAuthCode\(/);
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
  const { MacleReporter } = require('../../lib/core/reporter/reporter');
  const rules = require('../../lib/core/rules/rules');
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

test('transformWxmlToMaml preserves <wxs>/<sjs> View-thread event handlers and change:* bindings', () => {
  const input = [
    '<wxs src="./../wxs/dragGesture.wxs" module="drag" />',
    '<view bindtouchstart="{{drag.onTouchStart}}" catchtouchmove="{{drag.onTouchMove}}" bindtouchend="{{drag.onTouchEnd}}" bindtap="{{drag[\'onTap\']}}" change:prop="{{drag.onPropChange}}" />',
    '<view bindtap="{{dragging.d}}" />',
    '<view bindscroll="{{scrollHeader.onScroll}}" />',
    '<sjs src="./scrollHeader.sjs" module="scrollHeader"></sjs>',
  ].join('\n');

  const maml = transformWxmlToMaml(input);
  assert.ok(maml.includes('<sjs src="./../wxs/dragGesture.sjs" module="drag" />'));
  assert.ok(maml.includes('bind:touchstart="{{drag.onTouchStart}}"'));
  assert.ok(maml.includes('catch:touchmove="{{drag.onTouchMove}}"'));
  assert.ok(maml.includes('bind:touchend="{{drag.onTouchEnd}}"'));
  assert.ok(maml.includes('bind:tap="{{drag[\'onTap\']}}"'));
  assert.ok(maml.includes('change:prop="{{drag.onPropChange}}"'));
  assert.ok(maml.includes('bindtap="__macle_ev_tap" data-macle-ev-tap="{{dragging.d}}"'));
  assert.ok(maml.includes('bind:scroll="{{scrollHeader.onScroll}}"'));
  assert.equal(maml.includes('__macle_ev_touchstart'), false);
  assert.equal(maml.includes('__macle_ev_touchmove'), false);
  assert.equal(maml.includes('__macle_ev_touchend'), false);
  assert.equal(maml.includes('__macle_ev_scroll'), false);
});

test('transformWxmlToMaml ignores commented-out <wxs> module declarations', () => {
  const input = [
    '<!-- <wxs module="drag" src="./drag.wxs" /> -->',
    '<view bindtouchstart="{{drag.onTouchStart}}" />',
  ].join('\n');
  const maml = transformWxmlToMaml(input);
  assert.ok(maml.includes('bindtouchstart="__macle_ev_touchstart" data-macle-ev-touchstart="{{drag.onTouchStart}}"'));
});

test('Component wrapper patches ma.createSelectorQuery().in(comp) when __maExparserNodeId__ is absent', () => {
  let inCalledWith = null;
  const fakeMa = {
    createSelectorQuery() {
      return {
        in(comp) {
          inCalledWith = comp;
          return this;
        },
        select() { return this; },
      };
    },
  };
  const result = transformJsToMacle('Component({ methods: {} });');
  const fn = new Function('Component', 'ma', result.code);
  fn((opts) => opts, fakeMa);

  const q = fakeMa.createSelectorQuery();
  q.in({ __cid__: '1' });
  assert.equal(inCalledWith, null);

  const validComp = { __maExparserNodeId__: 'node_1' };
  q.in(validComp);
  assert.equal(inCalledWith, validComp);

  inCalledWith = null;
  q.in({ $scope: validComp });
  assert.equal(inCalledWith, validComp);

  inCalledWith = null;
  q.in({ $scope: { __maExparserNodeId__: 'node_1', $vm: {} } });
  assert.equal(inCalledWith, null);
});

test('transformJsToMacle wraps wx.login to ma.getAuthCode with default scopes and both code and authCode', async () => {
  const input = `
    function runCallback() {
      let out;
      wx.login({
        success(res) {
          out = res;
        }
      });
      return out;
    }
    function runPromise() {
      return wx.login({ scopes: ['AUTH_USER'] });
    }
  `;
  const { code, calledApis } = transformJsToMacle(input, 'login.js');
  assert.ok(calledApis.login);

  const calls = [];
  const sandbox = {
    ma: {
      getAuthCode(opts) {
        calls.push(opts);
        if (typeof opts.success === 'function') {
          opts.success({ errMsg: 'getAuthCode: ok', authCode: 'macle_auth_123' });
          return undefined;
        }
        return Promise.resolve({ errMsg: 'getAuthCode: ok', authCode: 'macle_promise_456' });
      },
    },
  };
  vm.runInNewContext(code, sandbox);

  const cbRes = sandbox.runCallback();
  assert.deepEqual(Array.from(calls[0].scopes), ['AUTH_BASE']);
  assert.equal(cbRes.authCode, 'macle_auth_123');
  assert.equal(cbRes.code, 'macle_auth_123');

  const pRes = await sandbox.runPromise();
  assert.deepEqual(Array.from(calls[1].scopes), ['AUTH_USER']);
  assert.equal(pRes.authCode, 'macle_promise_456');
  assert.equal(pRes.code, 'macle_promise_456');
});

test('transformJsToMacle adapters normalize getUserProfile, getSystemInfoSync, and strip unsupported options', () => {
  const input = `
    function testUserProfile() {
      let profile;
      wx.getUserProfile({
        desc: 'For display',
        lang: 'en',
        success(res) { profile = res; }
      });
      return profile;
    }
    function testSysInfo() {
      return wx.getSystemInfoSync();
    }
    function testRequest() {
      return wx.request({ url: 'https://example.com', enableHttp2: true, enableCache: true, method: 'GET' });
    }
  `;
  const { code } = transformJsToMacle(input, 'adapters.js');

  let capturedProfileOpts = null;
  let capturedReqOpts = null;
  const sandbox = {
    ma: {
      getOpenUserInfo(opts) {
        capturedProfileOpts = opts;
        opts.success({ errMsg: 'getOpenUserInfo: ok', userInfo: { nickName: 'Abebe' } });
      },
      getSystemInfoSync() {
        return { statusBarHeight: 24, windowWidth: 375, screenHeight: 812, system: 'Android 13' };
      },
      request(opts) {
        capturedReqOpts = opts;
        return 'ok';
      },
    },
  };
  vm.runInNewContext(code, sandbox);

  const profileRes = sandbox.testUserProfile();
  assert.equal(capturedProfileOpts.desc, undefined);
  assert.equal(capturedProfileOpts.lang, undefined);
  assert.equal(profileRes.userInfo.nickName, 'Abebe');
  assert.equal(profileRes.userInfo.avatarUrl, '');

  const sysRes = sandbox.testSysInfo();
  assert.deepEqual(JSON.parse(JSON.stringify(sysRes.safeArea)), {
    left: 0,
    right: 375,
    top: 24,
    bottom: 812,
    width: 375,
    height: 788,
  });
  assert.equal(sysRes.platform, 'android');

  sandbox.testRequest();
  assert.equal(capturedReqOpts.url, 'https://example.com');
  assert.equal(capturedReqOpts.method, 'GET');
  assert.equal('enableHttp2' in capturedReqOpts, false);
  assert.equal('enableCache' in capturedReqOpts, false);
});

test('transformJsToMacle polyfills base64, nextTick, canIUse, vibrateShort, and reportAnalytics when absent on ma', async () => {
  const input = `
    function roundTripBase64() {
      const buf = wx.base64ToArrayBuffer('SGVsbG8=');
      return wx.arrayBufferToBase64(buf);
    }
    function testCanIUse() {
      return wx.canIUse('button.open-type.getUserInfo');
    }
    function testVibrate() {
      return wx.vibrateShort({ type: 'light' });
    }
    function testAnalytics() {
      wx.reportAnalytics('purchase', { amount: 10 });
    }
    function testNextTick(cb) {
      wx.nextTick(cb);
    }
  `;
  const { code } = transformJsToMacle(input, 'polyfills.js');

  const reported = [];
  const sandbox = {
    ma: {
      reportEvent(payload) {
        reported.push(payload);
      },
    },
    Uint8Array,
    ArrayBuffer,
    Promise,
    setTimeout,
  };
  vm.runInNewContext(code, sandbox);

  assert.equal(sandbox.roundTripBase64(), 'SGVsbG8=');
  assert.equal(sandbox.testCanIUse(), false);
  const vibRes = await sandbox.testVibrate();
  assert.equal(vibRes.errMsg, 'vibrateShort:ok');

  sandbox.testAnalytics();
  assert.equal(reported.length, 1);
  assert.equal(reported[0].eventId, 'purchase');
  assert.equal(reported[0].data.amount, 10);

  let ticked = false;
  sandbox.testNextTick(() => {
    ticked = true;
  });
  await Promise.resolve();
  assert.equal(ticked, true);
});

test('transformWxssToMass converts rem to rpx and uniMaclePlugin injects page height into app.mass', () => {
  const input = '.card { padding: 0.5rem 1rem; margin-top: -0.25rem; font-size: .75rem; }';
  assert.equal(
    transformWxssToMass(input),
    '.card { padding: 16rpx 32rpx; margin-top: -8rpx; font-size: 24rpx; }'
  );
  assert.equal(transformWxssToMass(input, { rem2rpx: false }), input);

  const plugin = uniMaclePlugin({ isAutoOpenReport: false });
  const bundle = {
    'app.wxss': { type: 'asset', fileName: 'app.wxss', source: '.app { padding: 1rem; }' },
    'pages/index/index.wxss': { type: 'asset', fileName: 'pages/index/index.wxss', source: '.p { margin: 1rem; }' },
  };
  plugin.generateBundle.call({}, {}, bundle);

  assert.match(bundle['app.mass'].source, /^page \{\n  height: 100%;\n\}/);
  assert.match(bundle['app.mass'].source, /\.app \{ padding: 32rpx; \}/);
  assert.equal(bundle['pages/index/index.mass'].source, '.p { margin: 32rpx; }');
});

test('transformJsToMacle renames local ma bindings so they do not shadow global ma', () => {
  const input = `
    (function() {
      const ma = [1, 2, 3];
      const out = ma.slice();
      wx.createApp({ hooks: ma });
      return out;
    })();
  `;
  const { code } = transformJsToMacle(input, 'common/vendor.js');
  assert.doesNotMatch(code, /\bconst\s+ma\s*=/);
  assert.match(code, /ma\.createApp/);

  let captured = null;
  const sandbox = {
    ma: {
      createApp(arg) {
        captured = arg;
      },
    },
  };
  vm.runInNewContext(code, sandbox);
  assert.deepEqual(Array.from(captured.hooks), [1, 2, 3]);
});

test('transformWxmlToMaml handles > inside interpolations and quoted attributes without corrupting tags', () => {
  // '>' inside {{ }} inside an attribute value must not end the tag early.
  assert.equal(
    transformWxmlToMaml('<view class="{{a > b}}" wx:if="{{x}}">t</view>'),
    '<view class="{{a > b}}" ma:if="{{x}}">t</view>'
  );
  // '>' inside a quoted (non-interpolated) attribute value must not end the tag.
  assert.equal(
    transformWxmlToMaml('<view title="a > b" wx:if="{{x}}">t</view>'),
    '<view title="a > b" ma:if="{{x}}">t</view>'
  );
});

test('transformWxmlToMaml keeps nested braces and unterminated interpolations intact', () => {
  // Nested object braces inside {{ }} must not terminate at the inner '}}'.
  assert.equal(
    transformWxmlToMaml('<view data-x="{{ {a:{b:1}} }}">t</view>'),
    '<view data-x="{{ {a:{b:1}} }}">t</view>'
  );
  // An unterminated interpolation must be preserved verbatim (no crash, no truncation).
  assert.equal(transformWxmlToMaml('<view>{{ unterminated'), '<view>{{ unterminated');
});

test('transformWxmlToMaml rewrites wx directives with > in interpolations end to end', () => {
  const input = '<view wx:if="{{count > 0}}" bindlongpress="{{count > 2}}">x</view>';
  assert.equal(
    transformWxmlToMaml(input),
    '<view ma:if="{{count > 0}}" bindlongpress="__macle_ev_longpress" data-macle-ev-longpress="{{count > 2}}">x</view>'
  );
  // A non-dynamic event keeps its inline handler while preserving the '>' in the expression.
  assert.equal(
    transformWxmlToMaml('<view bindcustom="{{a > b}}">x</view>'),
    '<view bindcustom="{{a > b}}">x</view>'
  );
});

test('transformWxmlToMaml decodes safe HTML entities in text nodes without touching XML-sensitive ones or interpolations', () => {
  const input = '<text>{{ game.playersLabel }} &gt; A &lt; B &amp; C &copy; &nbsp; {{ "&gt;" }}</text>';
  assert.equal(
    transformWxmlToMaml(input),
    '<text>{{ game.playersLabel }} > A &lt; B &amp; C © \u00A0 {{ "&gt;" }}</text>'
  );
});

test('uniMaclePlugin handleHotUpdate invalidates SCSS modules when src/uni.scss changes', () => {
  const plugin = uniMaclePlugin({ isAutoOpenReport: false });
  const invalidated = [];
  const scssMod = { id: '/app/src/pages/home.vue?vue&type=style&index=0&lang.scss' };
  const langQueryMod = { id: '/app/src/pages/card.vue?vue&type=style&lang=sass' };
  const jsMod = { id: '/app/src/pages/home.js' };
  const server = {
    moduleGraph: {
      idToModuleMap: new Map([
        [scssMod.id, scssMod],
        [langQueryMod.id, langQueryMod],
        [jsMod.id, jsMod],
      ]),
      invalidateModule(mod) {
        invalidated.push(mod);
      },
    },
  };

  assert.equal(plugin.handleHotUpdate({ file: '/app/src/pages/home.vue', server }), undefined);
  assert.equal(invalidated.length, 0);

  const result = plugin.handleHotUpdate({ file: '/app/src/uni.scss', server });
  assert.deepEqual(result, [scssMod, langQueryMod]);
  assert.deepEqual(invalidated, [scssMod, langQueryMod]);
});
