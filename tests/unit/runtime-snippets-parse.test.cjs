const test = require('node:test');
const assert = require('node:assert/strict');
const babel = require('@babel/core');

const { WX_API_ADAPTER_SOURCES } = require('../../lib/core/transformers/adapters');
const {
  MACLE_SQ_PATCH_CODE,
  MACLE_PAGE_PATCH_SOURCE,
} = require('../../lib/core/transformers/runtime-patches');
const { MACLE_H5_BRIDGE_SCRIPT } = require('../../lib/core/h5/bridge');
const { macleDynamicEventNamesJs } = require('../../lib/core/domain/macle-events');

/**
 * Hundreds of lines of JavaScript are shipped to users as TypeScript template literals.
 * TypeScript never parses the contents, so a stray brace or an interpolation that
 * resolves to an invalid fragment would only fail inside a user's build. This test
 * parses each generated snippet with Babel — the same parser that consumes them at
 * build time — so a syntax error fails CI instead.
 */
function assertParses(name, source) {
  assert.equal(typeof source, 'string', `${name} must be a string`);
  assert.ok(source.trim().length > 0, `${name} must not be empty`);
  assert.doesNotThrow(() => {
    babel.parseSync(source, { sourceType: 'script', filename: `${name}.js` });
  }, `${name} must be syntactically valid JavaScript`);
}

test('every generated wx.* adapter snippet is syntactically valid JavaScript', () => {
  const entries = Object.entries(WX_API_ADAPTER_SOURCES);
  assert.ok(entries.length > 0, 'adapter registry must not be empty');
  for (const [apiName, source] of entries) {
    assertParses(`adapter for ${apiName}`, source);
  }
});

test('runtime patch snippets are syntactically valid JavaScript', () => {
  assertParses('MACLE_SQ_PATCH_CODE', MACLE_SQ_PATCH_CODE);
  assertParses('MACLE_PAGE_PATCH_SOURCE', MACLE_PAGE_PATCH_SOURCE);
  // The page patch must actually inline the canonical event list.
  assert.ok(
    MACLE_PAGE_PATCH_SOURCE.includes(macleDynamicEventNamesJs()),
    'page patch must embed the canonical event-name array'
  );
});

test('the H5 runtime bridge is syntactically valid JavaScript', () => {
  assertParses('MACLE_H5_BRIDGE_SCRIPT', MACLE_H5_BRIDGE_SCRIPT);
});
