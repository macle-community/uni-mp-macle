const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const { MACLE_DYNAMIC_EVENT_NAMES, MACLE_DYNAMIC_EVENTS, macleDynamicEventNamesJs } =
  require('../../lib/core/domain/macle-events');
const { resolveOutputDir } = require('../../lib/core/domain/out-dir');
const auth = require('../../lib/core/domain/auth-normalize');
const { MACLE_LOGIN_ADAPTER, MACLE_USER_PROFILE_ADAPTER } =
  require('../../lib/core/transformers/adapters/auth');
const { MACLE_H5_BRIDGE_SCRIPT } = require('../../lib/core/h5/bridge');
const { transformWxmlToMaml } = require('../../lib/core/transformers/template');

test('event-name list has one canonical source shared by the template transformer and runtime patch', () => {
  assert.ok(MACLE_DYNAMIC_EVENT_NAMES.length > 0);
  for (const name of MACLE_DYNAMIC_EVENT_NAMES) {
    assert.ok(MACLE_DYNAMIC_EVENTS.has(name), `${name} must be in the Set`);
  }

  // The generated array literal must contain exactly the same names, in order.
  const embedded = JSON.parse(macleDynamicEventNamesJs());
  assert.deepEqual(embedded, [...MACLE_DYNAMIC_EVENT_NAMES]);

  // The transformer must actually rewrite a binding for every declared event.
  for (const name of MACLE_DYNAMIC_EVENT_NAMES) {
    const out = transformWxmlToMaml(`<view bind:${name}="{{onTap}}"></view>`);
    assert.match(out, new RegExp(`__macle_ev_${name}`), `${name} should be rewritten`);
  }

  // An event outside the canonical list must be left untouched.
  const untouched = transformWxmlToMaml('<view bind:animationstart="{{onStart}}"></view>');
  assert.doesNotMatch(untouched, /__macle_ev_/);
});

test('resolveOutputDir centralizes mp-macle and h5-macle out-dir resolution', () => {
  const cwd = '/proj';

  assert.equal(resolveOutputDir({ target: 'mp-macle', env: {}, cwd }), '');
  assert.equal(resolveOutputDir({ target: 'h5-macle', env: {}, cwd }), '');

  // Forced fallback (dev vs production).
  assert.equal(
    resolveOutputDir({ target: 'mp-macle', force: true, env: {}, cwd }),
    '/proj/dist/dev/mp-macle'
  );
  assert.equal(
    resolveOutputDir({ target: 'h5-macle', force: true, env: { NODE_ENV: 'production' }, cwd }),
    '/proj/dist/build/h5-macle'
  );

  // UNI_OUTPUT_DIR suffix replacement, with and without a trailing slash.
  const mpEnv = { UNI_CUSTOM_PLATFORM: 'mp-macle', UNI_OUTPUT_DIR: '/p/dist/dev/mp-weixin' };
  assert.equal(resolveOutputDir({ target: 'mp-macle', env: mpEnv, cwd }), '/p/dist/dev/mp-macle');
  const h5Env = { UNI_CUSTOM_PLATFORM: 'h5-macle', UNI_OUTPUT_DIR: '/p/dist/dev/h5/' };
  assert.equal(resolveOutputDir({ target: 'h5-macle', env: h5Env, cwd }), '/p/dist/dev/h5-macle/');

  // A different platform token must not be rewritten.
  const otherEnv = { UNI_CUSTOM_PLATFORM: 'mp-weixin', UNI_OUTPUT_DIR: '/p/dist/dev/mp-weixin' };
  assert.equal(resolveOutputDir({ target: 'mp-macle', env: otherEnv, cwd }), '');
});

test('auth normalization has one source shared by adapters and the H5 bridge', () => {
  // Both login paths must default scopes and alias code/authCode.
  for (const source of [MACLE_LOGIN_ADAPTER, MACLE_H5_BRIDGE_SCRIPT]) {
    assert.ok(source.includes(auth.AUTH_SCOPES_DEFAULT_JS));
    assert.ok(source.includes(auth.AUTH_RESULT_NORMALIZE_BODY_JS));
  }
  // The profile paths must drop the same options and normalize userInfo the same way.
  assert.ok(MACLE_USER_PROFILE_ADAPTER.includes(auth.USER_PROFILE_DROP_OPTIONS_JS));
  assert.ok(MACLE_H5_BRIDGE_SCRIPT.includes(auth.USER_PROFILE_DROP_OPTIONS_JS));
  assert.ok(MACLE_H5_BRIDGE_SCRIPT.includes(auth.USER_PROFILE_NORMALIZE_BODY_JS));

  // Emitted literals must be syntactically valid JavaScript.
  for (const [name, source] of [
    ['login adapter', MACLE_LOGIN_ADAPTER],
    ['profile adapter', MACLE_USER_PROFILE_ADAPTER],
    ['h5 bridge', MACLE_H5_BRIDGE_SCRIPT],
  ]) {
    assert.doesNotThrow(() => new vm.Script(source), `${name} must parse`);
  }
});

test('login adapter and H5 bridge normalize the same auth result the same way', () => {
  const rawResult = { authCode: 'abc' };

  // Build-time adapter: run it with a fake `ma` and capture what `success` receives.
  let adapterResult = null;
  const adapterCtx = {
    ma: { getAuthCode: (o) => { o.success(rawResult); } },
    captured: (res) => { adapterResult = res; },
  };
  vm.runInNewContext(`${MACLE_LOGIN_ADAPTER}({ success: (res) => __captured(res) });`, {
    ma: adapterCtx.ma,
    __captured: adapterCtx.captured,
  });

  // H5 bridge: exercise the generated `uniObj.login` path directly.
  const bridgeGlobal = {
    addEventListener: () => {},
    ma: { getAuthCode: (o) => { o.success({ authCode: 'abc' }); } },
    uni: {},
  };
  vm.runInNewContext(MACLE_H5_BRIDGE_SCRIPT, { globalThis: bridgeGlobal, window: bridgeGlobal });
  let bridgeResult = null;
  bridgeGlobal.uni.login({ success: (res) => { bridgeResult = res; } });

  // Both must produce the same normalized shape.
  assert.deepEqual({ ...adapterResult }, { authCode: 'abc', code: 'abc' });
  assert.deepEqual({ ...bridgeResult }, { ...adapterResult });

  // Both must also default scopes before calling Macle.
  let adapterScopes = null;
  vm.runInNewContext(`${MACLE_LOGIN_ADAPTER}({ scopes: [] });`, {
    ma: { getAuthCode: (o) => { adapterScopes = o.scopes; } },
  });
  let bridgeScopes = null;
  bridgeGlobal.ma.getAuthCode = (o) => { bridgeScopes = o.scopes; };
  bridgeGlobal.uni.login({ scopes: [] });
  assert.deepEqual([...adapterScopes], ['AUTH_BASE']);
  assert.deepEqual([...bridgeScopes], ['AUTH_BASE']);
});
