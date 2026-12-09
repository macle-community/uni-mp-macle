# Coding Conventions — uni-mp-macle

> The standard enforced from phase 1 onward. CI fails on violations.
> Companions: [REFACTOR-PLAN.md](./REFACTOR-PLAN.md) · [CODEBASE-MAP.md](./CODEBASE-MAP.md) · [TASKS.md](./TASKS.md)

## 1. Principles (in priority order)

1. **Behaviour preservation beats style.** A refactor that changes output bytes is a bug, not a style improvement.
2. **Single responsibility per module.** Target ≤ ~300 lines per file; split by responsibility, not by line count.
3. **Pure functions where possible** — the transformers are already pure; keep them that way (no `fs`, no `process.env` inside `src/transformers/`).
4. **No silent catches.** Every `catch` either rethrows, logs with the `[uni-mp-macle]` prefix, or carries a comment stating why swallowing is correct (e.g. the Babel skip policy).
5. **Generated code is fenced.** Files beginning with a "generated" header (`src/rules.ts`) or living in an output dir are never hand-edited.
6. **Contracts are annotated.** Load-bearing oddities (report `'templete'` typo, `uP`/`uS` magic props, `__macle_ev_*` names) carry a `// CONTRACT:` comment pointing at CODEBASE-MAP.

## 2. TypeScript strictness (per project)

| Project | Flags (phase 1) |
| --- | --- |
| core (`tsconfig.json`) | `strict` + `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` |
| scripts (`tsconfig.scripts.json`) | same as core |
| hbuilderx-plugin | same as core |
| vscode-macle-uni-mp | `strict` + `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`, `noFallthroughCasesInSwitch` (deferred: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` — tracked in TASKS T8) |

TypeScript *linting* is currently JavaScript-only (see §8): typescript-eslint does not support
TypeScript 7 yet ([typescript-eslint#10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940))
and this repo compiles with TypeScript 7.0.2. The strict `tsc` flags above are the TS correctness
gate until that lands; revisit when typescript-eslint ships TS 7 support or the repo adopts the
official TS 6 side-by-side setup.

Rules:

- No new `any`. Use `unknown` + narrowing, or the narrowest concrete type. Existing `any` in plugin-hook shims (`MacleVitePlugin[key: string]: any`) stays until phase 3 types the hook surface.
- Prefer discriminated unions over optional-field soup; prefer type predicates (`isRecord` pattern, already used in several modules) over casts.
- `Record<string, unknown>` index access must handle `undefined` once `noUncheckedIndexedAccess` lands.
- Enums are avoided; use `as const` object maps + union types (matches existing codebase idiom).

## 3. Naming

- Files: `kebab-case.ts`; classes `PascalCase`; functions/variables `camelCase`; constants `SCREAMING_SNAKE_CASE`.
- Booleans read as predicates: `isX`, `hasX`, `shouldX`.
- No abbreviations except established domain ones: `mp` (mini program), `wx`/`ma` (platform globals), `sjs`, `rpx`, `vsix`.
- Internal helpers may keep existing names when a pure move would otherwise create diff noise (move-then-rename in separate commits).

## 4. Module system & imports (frozen per project)

- **Core, scripts, hbuilderx (tsc → CJS, NodeNext):** `import fs = require('fs');` / `import { X } from './y';` and `export =` / named `export {}`. Do not introduce ESM `import fs from 'node:fs'` here — it changes emitted JS shape.
- **VS Code extension (esbuild bundle):** `import fs from 'node:fs';` ESM style, as today.
- Node built-ins: core keeps bare specifiers (`'fs'`, `'path'`) as-is; extension keeps `'node:fs'`. Do not churn.
- Import order (enforced by lint where practical): node builtins → external packages → internal `@/`-less relative paths; types via `import type` where value-less.

## 5. Functions & control flow

- Guard clauses / early returns; no `else` after `return`.
- One level of abstraction per function; extract when nesting exceeds 2 levels or a function exceeds ~40 lines (existing giants are split in their own task, not opportunistically).
- No default parameters that hide I/O; options travel as a single `options` object typed by an interface.
- String-built runtime code (adapter/patch sources) lives in dedicated constant modules, one export per patch, each with a `/** Runtime source: … */` header — never inline new template-literal JS in logic files.

## 6. Error handling

- Build-pipeline code must never throw through Vite hooks for per-file issues; degrade + report (existing Babel skip policy is the model).
- User-facing messages: actionable, include the file path, prefixed `[uni-mp-macle]` (compiler) or channel-appropriate (extension uses its OutputChannel).
- `console.warn/error` only in the compiler; extension code uses `outputChannel` + `vscode.window` APIs.
- Promise-returning functions: `async/await`; avoid mixing `.then` chains and `await` in one function.

## 7. Tests

- Runner: `node --test` (`.cjs` in `tests/`, executed against `lib/` after build).
- Golden tests (`tests/golden/`): fixture inputs in `tests/golden/fixtures/`, expected outputs in `tests/golden/expected/`; a mismatch fails the suite with a diff. Regeneration is deliberate (`npm run test:golden:update`) and must be a standalone commit.
- New logic gets tests in the same commit; refactors only need golden tests to stay green.
- No network, no global FS writes in unit tests; reporter/viewer work uses temp dirs.

## 8. Tooling & CI

- `npm run lint` — ESLint (flat config). Covers JavaScript (`bin/`, `scripts/`, `tests/`); TypeScript files are excluded because typescript-eslint does not support TS 7 yet (see §2) — keep the exclusion list in `eslint.config.mjs` accurate.
- `npm run format` / repo formatted with Prettier (code + config only: Markdown, snippets, fixtures and generated files are excluded via `.prettierignore`); format changes ship as a single isolated commit listed in `.git-blame-ignore-revs`.
- `npm run verify` — lint + format check + 4× typecheck + tests + build. **Green at every task boundary** in TASKS.md.
- CI (`.github/workflows/ci.yml`): Node 20/22/24 matrix running `npm run verify` and `npm pack --dry-run`.
- `.npmrc` pins `legacy-peer-deps=true`: the dev tree once needed typescript-eslint (whose peer range excludes TS 7) alongside TypeScript 7. With that package removed the flag is not strictly required today, but keeping it avoids the next ERESOLVE surprise for contributors; remove it together with the §2 note when TS linting lands.
- Dev dependencies only in `devDependencies`; nothing added to `files`/runtime deps.

## 9. Commits

- Conventional commits: `feat: | fix: | refactor: | test: | docs: | chore: | ci: | build:`.
- One logical task per commit; the Prettier pass is one `chore(format):` commit + `.git-blame-ignore-revs` entry.
- Never commit: `lib/` build output (ignored), toolkit archives, personal paths, secrets.
- Generated-file regeneration (`extract-rules`) is its own commit with the command recorded in the body.

## 10. Documentation duties

- Public-behaviour changes (none allowed in phase 1) must update README + CHANGELOG.
- Structural changes update [CODEBASE-MAP.md](./CODEBASE-MAP.md) in the same commit.
- Non-obvious invariants get a `// CONTRACT:` or `// INVARIANT:` comment at the code site.
