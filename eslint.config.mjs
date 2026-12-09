// ESLint flat config.
//
// Scope note (documented in docs/refactor/phase1/CONVENTIONS.md §2): typescript-eslint does not
// support TypeScript 7 yet (https://github.com/typescript-eslint/typescript-eslint/issues/10940),
// and this repository builds with TypeScript 7.0.2. Until either side ships support (or the repo
// adopts the official TS 6 side-by-side setup), ESLint covers JavaScript only and the TypeScript
// projects are gated by `npm run typecheck` (tsc with strict flags) instead.
//
// Generated / vendored / build-output files are excluded outright.

import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      'lib/**',
      'scripts/lib/**',
      'hbuilderx-plugin/lib/**',
      'vscode-macle-uni-mp/lib/**',
      'dist/**',
      'node_modules/**',
      // Vendored legacy converter — data source for extract-rules, never linted or edited.
      'index.js',
      // Generated compatibility table — regenerate via `npm run extract-rules`, never hand-edit.
      'src/rules.ts',
      // Golden snapshots freeze compiler behaviour byte-for-byte; formatting them would defeat that.
      'tests/golden/expected/**',
      // Fixture inputs are compiler *data* (one is intentionally invalid JavaScript).
      'tests/golden/fixtures/**',
      'telebirr-miniapp-dev-kit*.vsix',
    ],
  },

  // Plain-JS sources: CLI wrappers, node tooling scripts, tests (fixtures are excluded above).
  {
    files: ['bin/**/*.js', 'scripts/**/*.js', 'tests/**/*.cjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },

  // ESM tooling scripts.
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },

  // The CJS `export =` style in bin/ uses module.exports at top level; keep script semantics.
  {
    files: ['bin/**/*.js'],
    languageOptions: { sourceType: 'commonjs' },
  },

  // Test files may use modern globals (fetch, AbortSignal, structuredClone) and node:test hooks.
  {
    files: ['tests/**/*.cjs'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
    },
  },
];
