const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { MacleReporter } = require('../../lib/core/reporter/reporter');
const { RuleCatalog } = require('../../lib/core/rules/rule-catalog');
const rules = require('../../lib/core/rules/rules');

test('rules export apis, components, globalconfig, and pageconfig catalogs', () => {
  assert.equal(typeof rules.apis, 'object');
  assert.equal(typeof rules.components, 'object');
  assert.equal(typeof rules.globalconfig, 'object');
  assert.equal(typeof rules.pageconfig, 'object');
  assert.ok(Object.keys(rules.apis).length > 50, 'Expected populated apis rule catalog');
  assert.ok(Object.keys(rules.components).length > 10, 'Expected populated components rule catalog');
  assert.ok(rules.apis.request, 'Expected request API rule');
  assert.ok(rules.components.view, 'Expected view component rule');

  const catalog = new RuleCatalog(rules);
  assert.ok(catalog.getApiRule('request'), 'RuleCatalog should return request rule');
  assert.ok(catalog.getComponentRule('view'), 'RuleCatalog should return view rule');
  assert.equal(catalog.getApiRule('toString'), undefined, 'RuleCatalog must not match Object.prototype keys');
  assert.equal(catalog.getComponentRule('constructor'), undefined, 'RuleCatalog must not match prototype keys');
});

test('MacleReporter records template, script, and json compatibility accurately', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-reporter-test-'));
  try {
    const reporter = new MacleReporter(
      {
        apis: {
          supportedApi: { status: 1 },
          renamedApi: {
            status: 1,
            body: {
              type: 1,
              value: 'macleRenamed',
              params: {
                props: {
                  badOpt: { type: 0 },
                },
              },
            },
          },
          blockedApi: { status: 2 },
        },
        components: {
          view: { status: 1, props: { 'hover-class': { status: 1 }, badAttr: { status: 2 } } },
          'live-player': { status: 2 },
        },
        globalconfig: {},
        pageconfig: {},
      },
      { isAutoOpenReport: false, viewTemplateDir: path.join(tmpDir, 'missing-view-dir') }
    );

    reporter.recordTemplate('pages/index/index.wxml', '<view hover-class="active"></view>');
    reporter.recordTemplate('pages/bad/bad.wxml', '<view badAttr="1"></view>');
    reporter.recordTemplate('pages/unsupported/unsupported.wxml', '<live-player></live-player>');

    reporter.recordScript('pages/index/index.js', {
      createComponent: { lines: [1] },
      supportedApi: { lines: [2] },
    });
    reporter.recordScript('pages/partial/partial.js', {
      renamedApi: { lines: [4], props: ['badOpt'] },
    });
    reporter.recordScript('pages/fail/fail.js', {
      blockedApi: { lines: [8] },
    });

    reporter.recordJson('app.json', '{ invalid json');
    reporter.recordJson('pages/index/index.json', '{"navigationBarTitleText":"Home"}');

    await reporter.writeReport(tmpDir, tmpDir);
    const dataJs = fs.readFileSync(path.join(tmpDir, 'macle-report/report/js/data.js'), 'utf8');
    const sandbox = { window: {} };
    vm.runInNewContext(dataJs, sandbox);

    assert.deepEqual(
      { ...sandbox.window.pageData.concept },
      {
        modelAll: 8,
        // app.json is invalid JSON -> now reported as unsupported (was mislabeled "supported").
        completely: 3,
        partial: 2,
        notsupport: 3,
      }
    );

    // Invalid JSON must be surfaced as an unsupported finding, not silently passed.
    const invalidJson = sandbox.window.pageData.transforms['app.json'];
    assert.equal(invalidJson.status, 3);
    assert.match(JSON.stringify(invalidJson.components), /JSON 解析失败/);

    reporter.reset();
    await reporter.writeReport(tmpDir, tmpDir);
    const resetJs = fs.readFileSync(path.join(tmpDir, 'macle-report/report/js/data.js'), 'utf8');
    const resetSandbox = { window: {} };
    vm.runInNewContext(resetJs, resetSandbox);
    assert.equal(resetSandbox.window.pageData.concept.modelAll, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('MacleReporter sanitizes data.js so report data cannot break out of the script', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-reporter-inject-'));
  try {
    const reporter = new MacleReporter(
      { apis: {}, components: {}, globalconfig: {}, pageconfig: {} },
      {
        isAutoOpenReport: false,
        lan: 'zh";</script><script>alert(1)</script>',
        viewTemplateDir: path.join(tmpDir, 'missing-view-dir'),
      }
    );

    // Project name flows into the payload; make it a hostile string too.
    reporter.recordTemplate('pages/index/index.wxml', '<view></view>');
    await reporter.writeReport(tmpDir, tmpDir);

    const dataJs = fs.readFileSync(path.join(tmpDir, 'macle-report/report/js/data.js'), 'utf8');
    assert.ok(!dataJs.includes('</script>'), 'data.js must not contain a literal </script>');
    assert.ok(!dataJs.includes('<script>'), 'data.js must not contain a literal <script>');

    // The payload must still evaluate to the original value (escaping is loss-free).
    const sandbox = { window: {} };
    vm.runInNewContext(dataJs, sandbox);
    assert.equal(sandbox.window.ideLan, 'zh";</script><script>alert(1)</script>');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('MacleReporter records Babel transform failures as unsupported findings', () => {
  const reporter = new MacleReporter(
    { apis: {}, components: {}, globalconfig: {}, pageconfig: {} },
    { isAutoOpenReport: false, viewTemplateDir: '/nonexistent' }
  );
  reporter.recordScript('pages/broken/broken.js', {}, 'Unexpected token');
  const entry = reporter['transforms']['pages/broken/broken.js'];
  assert.equal(entry.status, 3, 'transform failure must not be reported as supported');
  assert.match(JSON.stringify(entry.components), /Babel 转换失败/);
});

test('MacleReporter warns when catch: is used on an SJS/WXS event handler', () => {
  const reporter = new MacleReporter(
    { apis: {}, components: {}, globalconfig: {}, pageconfig: {} },
    { isAutoOpenReport: false }
  );
  reporter.recordTemplate(
    'pages/game/index.maml',
    '<sjs module="drag" src="./drag.sjs" /><view catch:touchmove="{{drag.onTouchMove}}" bind:touchstart="{{drag.onTouchStart}}" />'
  );
  const record = reporter.transforms['pages/game/index.maml'];
  assert.equal(record.status, 2);
  assert.equal(record.components.length, 1);
  assert.equal(record.components[0].name, 'catch:touchmove');
});
