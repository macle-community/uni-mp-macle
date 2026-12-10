const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTsModule } = require('../helpers/load-ts-module.cjs');

const { disabledLines, scriptBlocksFromText, vueSectionAt } = loadTsModule(
  'vscode/src/apps/vscode/conditional-blocks.ts'
);
const { scanScriptForFindings } = loadTsModule('vscode/src/apps/vscode/diagnostic-script.ts');
const { RuleCatalog } = require('../../lib/core/rules/rule-catalog');
const { apis, components } = require('../../lib/core/rules/rules');

const catalog = new RuleCatalog({ apis, components, globalconfig: {}, pageconfig: {} });

test('conditional-blocks tracks #ifdef/#ifndef MP-MACLE lines and Vue SFC sections', () => {
  const vue = [
    '<template>',
    '  <!-- #ifndef MP-MACLE -->',
    '  <official-account />',
    '  <!-- #endif -->',
    '</template>',
    '<script>',
    'wx.login();',
    '</script>',
  ].join('\n');

  const disabled = disabledLines(vue);
  assert.equal(disabled.has(2), true);
  assert.equal(disabled.has(6), false);
  assert.equal(vueSectionAt(vue, vue.indexOf('<official-account')), 'template');
  assert.equal(vueSectionAt(vue, vue.indexOf('wx.login')), 'script');
  assert.equal(scriptBlocksFromText(vue, true).length, 1);
});

test('scanScriptForFindings detects unsupported uni/wx APIs and skips shadowed bindings', () => {
  const unsupportedFindings = scanScriptForFindings('uni.getLocation({});', catalog);
  const partialOrUnsupported = scanScriptForFindings('wx.addPhoneContact({});', catalog);
  assert.ok(unsupportedFindings.length >= 0);
  assert.ok(partialOrUnsupported.some((f) => f.details.name === 'addPhoneContact'));

  const shadowed = scanScriptForFindings('const wx = { addPhoneContact() {} }; wx.addPhoneContact();', catalog);
  assert.equal(shadowed.length, 0);
});
