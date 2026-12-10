const test = require('node:test');
const assert = require('node:assert/strict');

const {
  prependSelectorQueryPatchIfNeeded,
  MACLE_SQ_PATCH_CODE,
} = require('../../lib/core/transformers/runtime-patches');

const BODY = 'var q = ma.createSelectorQuery();';

test("prependSelectorQueryPatchIfNeeded inserts the patch after a leading 'use strict' directive", () => {
  const out = prependSelectorQueryPatchIfNeeded(`'use strict';\n${BODY}`);
  assert.ok(out.startsWith("'use strict';\n"), 'strict directive must stay first');
  assert.ok(out.includes(MACLE_SQ_PATCH_CODE), 'patch must be present');
  assert.ok(out.indexOf(MACLE_SQ_PATCH_CODE) > out.indexOf("'use strict'"));
});

test('prependSelectorQueryPatchIfNeeded keeps the strict directive as the first statement when a banner comment precedes it', () => {
  const input = ['/* @preserve banner */', '// line comment', "'use strict';", BODY].join('\n');
  const out = prependSelectorQueryPatchIfNeeded(input);

  // Strip leading comments/whitespace: the first *statement* must still be 'use strict'.
  const firstStatement = out.replace(/^(?:\s+|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*/, '');
  assert.ok(
    firstStatement.startsWith("'use strict'"),
    `first statement should be 'use strict', got: ${firstStatement.slice(0, 40)}`
  );
  assert.ok(out.includes(MACLE_SQ_PATCH_CODE), 'patch must be present');
});

test('prependSelectorQueryPatchIfNeeded prepends the patch when there is no directive', () => {
  const out = prependSelectorQueryPatchIfNeeded(BODY);
  assert.ok(out.startsWith(MACLE_SQ_PATCH_CODE), 'patch should be prepended');
  assert.ok(out.endsWith(BODY));
});

test('prependSelectorQueryPatchIfNeeded is a no-op when createSelectorQuery is absent', () => {
  const input = "'use strict';\nvar a = 1;";
  assert.equal(prependSelectorQueryPatchIfNeeded(input), input);
});
