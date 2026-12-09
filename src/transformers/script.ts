import { transformSync } from '@babel/core';
import type { NodePath, PluginObj, types as BabelTypes } from '@babel/core';
import type { CalledApis } from '../types';
import {
  CALL_EXPRESSION_TYPE,
  MA_GLOBAL,
  WX_GLOBAL,
  isIdentifier,
  parseExpression,
} from './babel-utils';
import { MACLE_PAGE_PATCH_FN, MACLE_SQ_PATCH_CODE } from './runtime-patches';
import { getManagerPrefix, inspectWxApiCall } from './adapter-inject';
import { renameFreeWxIdentifier, rewriteForInWx, rewriteMemberExpression } from './wx-rename';

function wrapComponentCall(astPath: NodePath<BabelTypes.CallExpression>): boolean {
  const { callee, arguments: args } = astPath.node;
  if (
    !isIdentifier(callee) ||
    callee.name !== 'Component' ||
    args.length !== 1 ||
    (astPath.node as unknown as { __macleWrapped?: boolean }).__macleWrapped
  ) {
    return false;
  }
  const patchExpr = parseExpression(MACLE_PAGE_PATCH_FN);
  if (!patchExpr) return false;
  const wrappedCall: BabelTypes.CallExpression = {
    type: CALL_EXPRESSION_TYPE,
    callee: patchExpr,
    // args.length === 1 is checked above, so the single argument is defined.
    arguments: [args[0]!],
  };
  (wrappedCall as unknown as { __macleWrapped?: boolean }).__macleWrapped = true;
  astPath.replaceWith(wrappedCall);
  astPath.skip();
  return true;
}

/**
 * Transforms a compiled WeChat mini-program script for Macle:
 * - renames the `wx` global to `ma` (identifiers, member expressions, `for..in`),
 * - records/renames/adapts `wx.<api>(...)` call sites,
 * - wraps `Component({...})` with the runtime page patch,
 * - prepends the selector-query patch when the file references it.
 *
 * Failure policy (CONTRACT): any Babel error skips the file with a warning and returns the
 * original source — a file that cannot be transformed must still ship.
 */
function transformJsToMacle(
  code: unknown,
  filename = 'unknown.js',
): { code: string; calledApis: CalledApis } {
  const source = typeof code === 'string' ? code : '';
  const calledApis: CalledApis = Object.create(null) as CalledApis;
  const trackedInstances: Record<string, string> = Object.create(null) as Record<string, string>;

  try {
    const result = transformSync(source, {
      filename,
      compact: false,
      plugins: [
        (): PluginObj => {
          return {
            visitor: {
              Scopable(astPath: NodePath<BabelTypes.Scopable>) {
                if (astPath.scope.hasOwnBinding(MA_GLOBAL)) {
                  astPath.scope.rename(MA_GLOBAL, astPath.scope.generateUid('macleMa'));
                }
              },
              ForInStatement: rewriteForInWx,
              MemberExpression: rewriteMemberExpression,
              VariableDeclarator(astPath: NodePath<BabelTypes.VariableDeclarator>) {
                const { id, init } = astPath.node;
                if (isIdentifier(id) && !astPath.scope.hasBinding(WX_GLOBAL)) {
                  const prefix = getManagerPrefix(init);
                  if (prefix) trackedInstances[id.name] = prefix;
                }
              },
              CallExpression(astPath: NodePath<BabelTypes.CallExpression>) {
                if (wrapComponentCall(astPath)) return;
                inspectWxApiCall(astPath, calledApis, trackedInstances);
              },
              OptionalCallExpression(astPath: NodePath<BabelTypes.OptionalCallExpression>) {
                inspectWxApiCall(astPath, calledApis, trackedInstances);
              },
              Identifier: renameFreeWxIdentifier,
            },
          };
        },
      ],
    });

    let outCode = result?.code ?? source;
    if (outCode.includes('createSelectorQuery')) {
      const strictMatch = outCode.match(/^(['"]use strict['"];?\s*)/);
      if (strictMatch) {
        // The prologue pattern has exactly one capture group, so a match always carries group 1.
        const prologue = strictMatch[1]!;
        outCode = prologue + MACLE_SQ_PATCH_CODE + '\n' + outCode.slice(prologue.length);
      } else {
        outCode = MACLE_SQ_PATCH_CODE + '\n' + outCode;
      }
    }
    return { code: outCode, calledApis };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[uni-mp-macle] Babel skip on ${filename}: ${message}`);
    return { code: source, calledApis };
  }
}

export { transformJsToMacle };
