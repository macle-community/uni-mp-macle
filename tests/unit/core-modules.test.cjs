const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const babel = require('@babel/core');
const t = require('@babel/types');

const {
  buildReportPayload,
  buildReportSummary,
  formatConsoleReportSummary,
  getRuleDoc,
  TEMPLATE_TRANSFORM_TYPE,
} = require('../../lib/core/reporter/report-formatter');
const babelUtils = require('../../lib/core/transformers/babel-utils');
const { buildOptionSanitizerAdapter } = require('../../lib/core/transformers/adapters/sanitize-options');
const { MACLE_SYSTEM_INFO_ADAPTER, MACLE_SYSTEM_INFO_SYNC_ADAPTER } =
  require('../../lib/core/transformers/adapters/system');
const {
  buildH5ConfigPayloads,
  findJssdkFile,
  injectHeadScripts,
  readJsonSafe,
} = require('../../lib/core/h5/h5-assets');
const {
  getMacleComponentDocUrl,
  MACLE_DOCUMENTED_COMPONENTS,
  MACLE_UI_LIBRARY_COMPONENTS,
} = require('../../lib/core/rules/component-docs');

// ---------------------------------------------------------------- report-formatter

test('getRuleDoc prefers the target URL and falls back to the original', () => {
  assert.equal(getRuleDoc(undefined), '');
  assert.equal(getRuleDoc({}), '');
  assert.equal(getRuleDoc({ url: { original: 'orig', target: 'tgt' } }), 'tgt');
  assert.equal(getRuleDoc({ url: { original: 'orig', target: 'tgt' } }, false), 'orig');
  assert.equal(getRuleDoc({ url: { original: 'orig' } }), 'orig');
  assert.equal(getRuleDoc({ url: { target: 'tgt' } }, false), 'tgt');
  assert.equal(getRuleDoc({ url: {} }), '');
});

test('buildReportSummary classifies status 1/2/3 into supported/partial/unsupported', () => {
  const summary = buildReportSummary({
    a: { status: 1 },
    b: { status: 2 },
    c: { status: 3 },
    d: { status: 0 },
    e: { status: 7 },
  });
  assert.deepEqual(summary, { modelAll: 5, completely: 1, partial: 1, notsupport: 3 });
});

test('buildReportPayload includes table info, falls back to the entry basename, and reuses the summary', () => {
  const { payload, concept } = buildReportPayload({
    transforms: { 'a.wxml': { status: 1 } },
    apisLineMap: { 'a.js': { login: [3] } },
    projectName: '',
    entryDir: '/work/my-app',
    outDir: '/work/my-app/dist/dev/mp-macle',
    fileNum: 4,
  });
  assert.equal(payload.tableInfo['项目名称'], 'my-app');
  assert.equal(payload.tableInfo['项目路径'], '/work/my-app');
  assert.equal(payload.tableInfo['文件数'], '4');
  assert.deepEqual(concept, { modelAll: 1, completely: 1, partial: 0, notsupport: 0 });
  assert.deepEqual(payload.concept, concept);

  const named = buildReportPayload({
    transforms: {},
    apisLineMap: {},
    projectName: 'Explicit',
    entryDir: '/x',
    outDir: '/y',
    fileNum: 0,
  });
  assert.equal(named.payload.tableInfo['项目名称'], 'Explicit');
});

test('formatConsoleReportSummary renders one line with all four counts', () => {
  assert.equal(
    formatConsoleReportSummary({ modelAll: 3, completely: 1, partial: 1, notsupport: 1 }),
    '[Macle Report] Modules: 3 | Supported: 1 | Partial: 1 | Unsupported: 1'
  );
});

// ---------------------------------------------------------------- babel-utils

test('babel-utils type guards and helpers behave correctly', () => {
  assert.equal(babelUtils.WX_GLOBAL, 'wx');
  assert.equal(babelUtils.MA_GLOBAL, 'ma');
  assert.equal(babelUtils.STRING_LITERAL_TYPE, 'StringLiteral');
  assert.equal(babelUtils.EXPRESSION_STATEMENT_TYPE, 'ExpressionStatement');
  assert.equal(babelUtils.CALL_EXPRESSION_TYPE, 'CallExpression');
  assert.equal(babelUtils.ASSIGNMENT_EXPRESSION_TYPE, 'AssignmentExpression');

  const member = t.memberExpression(t.identifier('wx'), t.identifier('login'));
  assert.equal(babelUtils.isMemberExpression(member), true);
  assert.equal(babelUtils.isMemberExpression(t.identifier('x')), false);

  assert.equal(babelUtils.isIdentifier(t.identifier('ok')), true);
  assert.equal(babelUtils.isIdentifier(null), false);
  assert.equal(babelUtils.isIdentifier(undefined), false);
  assert.equal(babelUtils.isIdentifier(t.stringLiteral('no')), false);

  const expr = babelUtils.parseExpression('1 + 2');
  assert.ok(expr, 'a valid expression must parse');
  // No try/catch inside: a syntax error propagates so a broken snippet fails the build loudly.
  assert.throws(() => babelUtils.parseExpression('if ('), /Unexpected token/);
});

test('findAssignedTargetName walks a for-in body down to the assigned member\'s object name', () => {
  // A bare identifier is not a target — the visitor looks for an assignment expression.
  assert.equal(babelUtils.findAssignedTargetName(t.identifier('target')), undefined);
  assert.equal(babelUtils.findAssignedTargetName(t.stringLiteral('nope')), undefined);

  // Root-level assignment: `mx.prop = wx.prop` → left.object is the identifier `mx`.
  const assign = babelUtils.parseExpression('mx.prop = wx.prop');
  assert.ok(assign, 'assignment expression must parse');
  assert.equal(babelUtils.findAssignedTargetName(assign), 'mx');

  // Real shape: the body of `for (var k in wx) { if (...) { mx[k] = wx[k]; } }`.
  const body = t.blockStatement([
    t.ifStatement(
      t.identifier('cond'),
      t.blockStatement([
        t.expressionStatement(
          t.assignmentExpression(
            '=',
            t.memberExpression(t.identifier('mx'), t.identifier('k')),
            t.memberExpression(t.identifier('wx'), t.identifier('k'))
          )
        ),
      ])
    ),
  ]);
  assert.equal(babelUtils.findAssignedTargetName(body), 'mx');

  // `this.options = opts` is NOT a match: `this` is a ThisExpression, not an Identifier.
  const thisAssign = babelUtils.parseExpression('this.options = opts');
  assert.ok(thisAssign, 'assignment expression must parse');
  assert.equal(babelUtils.findAssignedTargetName(thisAssign), undefined);
});

// ---------------------------------------------------------------- adapters

test('buildOptionSanitizerAdapter emits a parseable snippet that deletes exactly the listed keys', () => {
  const source = buildOptionSanitizerAdapter('request', ['responseType', 'enableHttp2']);
  assert.doesNotThrow(() => babel.parseSync(source, { sourceType: 'script' }));

  // Run it against a fake `ma` and confirm the unsupported keys are stripped, others kept.
  const seen = {};
  const sandbox = { ma: { request: (opts) => { Object.assign(seen, opts); } } };
  new Function('ma', `return ${source};`)(sandbox.ma)({
    url: 'u',
    responseType: 'text',
    enableHttp2: true,
    success() {},
  });
  assert.deepEqual(Object.keys(seen).sort(), ['success', 'url']);
});

test('system-info adapters are parseable and preserve Macle values over the originals', () => {
  for (const source of [MACLE_SYSTEM_INFO_SYNC_ADAPTER, MACLE_SYSTEM_INFO_ADAPTER]) {
    assert.doesNotThrow(() => babel.parseSync(source, { sourceType: 'script' }));
  }

  const syncFn = new Function('ma', 'uni', `return ${MACLE_SYSTEM_INFO_SYNC_ADAPTER};`);
  const uniObj = { getSystemInfoSync: () => ({ platform: 'fallback' }) };
  const wrapped = syncFn({ getSystemInfoSync: () => ({ platform: 'macle' }) }, { uni: uniObj });
  assert.equal(typeof wrapped, 'function');
  assert.equal(wrapped().platform, 'macle');
});

// ---------------------------------------------------------------- h5-assets

test('readJsonSafe returns parsed JSON or undefined for missing/invalid files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-h5assets-'));
  try {
    const good = path.join(dir, 'good.json');
    fs.writeFileSync(good, '{"a":1}', 'utf8');
    assert.deepEqual(readJsonSafe(good), { a: 1 });

    assert.equal(readJsonSafe(path.join(dir, 'missing.json')), undefined);

    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{oops', 'utf8');
    assert.equal(readJsonSafe(bad), undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('findJssdkFile prefers an existing explicit path and otherwise searches known locations', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-jssdk-'));
  const originalCwd = process.cwd();
  try {
    // Run from an empty directory so the cwd-relative DevToolkit candidates cannot match;
    // discovery must then be driven purely by the entry directory.
    process.chdir(dir);

    const custom = path.join(dir, 'custom.js');
    fs.writeFileSync(custom, '', 'utf8');
    assert.equal(findJssdkFile(dir, custom), custom, 'an existing explicit path wins');

    // A non-existent explicit path must fall through to discovery.
    assert.equal(findJssdkFile(dir, path.join(dir, 'nope.js')), undefined, 'nothing to discover');

    // Discovery from the entry directory.
    const libDir = path.join(dir, 'src/lib');
    fs.mkdirSync(libDir, { recursive: true });
    const bundled = path.join(libDir, 'js-sdk.min.js');
    fs.writeFileSync(bundled, '', 'utf8');
    assert.equal(findJssdkFile(dir), bundled);
  } finally {
    process.chdir(originalCwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('injectHeadScripts inserts before </head>, after <head>, or prepends as a last resort', () => {
  assert.equal(
    injectHeadScripts('<html><head><title>x</title></head><body></body></html>', ['a.js']),
    '<html><head><title>x</title>    <script src="a.js"></script>\n  </head><body></body></html>'
  );
  assert.equal(
    injectHeadScripts('<html><head><body></html>', ['a.js']),
    '<html><head>\n    <script src="a.js"></script><body></html>'
  );
  assert.equal(
    injectHeadScripts('<div id="app"></div>', ['a.js', 'b.js']),
    '    <script src="a.js"></script>\n    <script src="b.js"></script>\n<div id="app"></div>'
  );
});

test('buildH5ConfigPayloads emits JSON configs with style fallbacks and the capsule theme', () => {
  const payloads = buildH5ConfigPayloads({
    appid: 'app-1',
    projectName: 'Demo',
    resolvedOutDir: '/out',
    globalStyle: { navigationBarTitleText: 'Title', navigationBarTextStyle: 'white' },
    capsuleTheme: 'dark',
  });

  const project = JSON.parse(payloads['project.config.json']);
  assert.equal(project.appid, 'app-1');
  assert.equal(project.projectname, 'Demo');
  assert.equal(project.compileType, 'miniprogram');

  const appConfig = JSON.parse(payloads['app-config.json']);
  assert.equal(appConfig.entryPagePath, 'index.html');
  assert.equal(appConfig.global.window.navigationBarTitleText, 'Title');
  assert.equal(appConfig.global.window.navigationBarTextStyle, 'white');
  // Fallbacks for values not supplied by the project.
  assert.equal(appConfig.global.window.navigationBarBackgroundColor, '#ffffff');
  assert.equal(appConfig.global.window.backgroundTextStyle, 'light');
  assert.equal(appConfig.global.window.capsuleTheme, 'dark');

  const defaults = JSON.parse(
    buildH5ConfigPayloads({
      appid: 'a',
      projectName: 'P',
      resolvedOutDir: '/o',
      globalStyle: {},
    })['app-config.json']
  );
  assert.equal(defaults.global.window.capsuleTheme, 'light');
  assert.equal(defaults.global.window.navigationBarTitleText, 'P');
});

// ---------------------------------------------------------------- component-docs

test('getMacleComponentDocUrl resolves documented, MAUI-library, and unknown components', () => {
  assert.ok(MACLE_DOCUMENTED_COMPONENTS.length > 0);
  const first = MACLE_DOCUMENTED_COMPONENTS[0];
  assert.match(getMacleComponentDocUrl(first), /^https:\/\//);

  if (MACLE_UI_LIBRARY_COMPONENTS.length > 0) {
    const maui = MACLE_UI_LIBRARY_COMPONENTS[0];
    assert.match(getMacleComponentDocUrl(maui), /^https:\/\//);
  }

  // An unknown component falls back to the component index rather than a broken URL.
  const unknown = getMacleComponentDocUrl('definitely-not-a-component');
  assert.match(unknown, /\/component\?locale=en_US$/);
  assert.doesNotMatch(unknown, /definitely-not-a-component/);
});
