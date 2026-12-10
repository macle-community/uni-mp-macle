import { transformSync } from '@babel/core';
import type { NodePath, PluginObj, types as BabelTypes } from '@babel/core';
import type { CalledApis } from '../domain/types';
import { getWxApiAdapterSource } from './adapters';
import {
  CALL_EXPRESSION_TYPE,
  type CallNode,
  isIdentifier,
  isMemberExpression,
  MA_GLOBAL,
  parseExpression,
  STRING_LITERAL_TYPE,
  WX_GLOBAL,
} from './babel-utils';
import { prependSelectorQueryPatchIfNeeded, wrapComponentCall } from './runtime-patches';
import {
  getManagerPrefix,
  recordAndRenameWxApi,
  recordLine,
  resolveManagerPrefix,
  rewriteForInWx,
  rewriteMemberExpression,
} from './wx-rename';

function resolveCalleePropName(callee: CallNode['callee']): string | undefined {
  if (!isMemberExpression(callee)) return undefined;
  if (isIdentifier(callee.property) && !callee.computed) return callee.property.name;
  if (callee.computed && callee.property.type === STRING_LITERAL_TYPE) return callee.property.value;
  return undefined;
}

function createWxMacleVisitor(
  calledApis: CalledApis,
  trackedInstances: Record<string, string>
): PluginObj {
  const inspectCall = (astPath: NodePath<CallNode>): void => {
    const { callee, arguments: args } = astPath.node;
    if (!isMemberExpression(callee) || !isIdentifier(callee.object)) return;

    const objName = callee.object.name;
    const propName = resolveCalleePropName(callee);
    if (!propName || (objName === WX_GLOBAL && propName === 'createPage')) return;

    const sourceLine = astPath.node.loc?.start.line;
    const managerPrefix = resolveManagerPrefix(astPath, objName, trackedInstances);
    if (managerPrefix) {
      recordLine(calledApis, `${managerPrefix}.${propName}`, sourceLine);
      return;
    }

    if (objName !== WX_GLOBAL || astPath.scope.hasBinding(WX_GLOBAL)) return;
    recordAndRenameWxApi(callee, args, propName, sourceLine, calledApis);

    const adapterSource = getWxApiAdapterSource(propName);
    if (!adapterSource) return;
    const adapterExpr = parseExpression(adapterSource);
    if (!adapterExpr) return;
    astPath.replaceWith({
      type: CALL_EXPRESSION_TYPE,
      callee: adapterExpr,
      arguments: args,
    } satisfies BabelTypes.CallExpression);
    astPath.skip();
  };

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
        inspectCall(astPath);
      },
      OptionalCallExpression: inspectCall,
      Identifier(astPath: NodePath<BabelTypes.Identifier>) {
        const parent = astPath.parent;
        const parentMember = isMemberExpression(parent) ? parent : undefined;
        const isMemberProperty =
          parentMember !== undefined && parentMember.property === astPath.node && !parentMember.computed;
        const isObjectKey =
          parent.type === 'ObjectProperty' && parent.key === astPath.node && !parent.computed;

        if (
          astPath.node.name === WX_GLOBAL &&
          !astPath.scope.hasBinding(WX_GLOBAL) &&
          !isMemberProperty &&
          !isObjectKey
        ) {
          astPath.node.name = MA_GLOBAL;
        }
      },
    },
  };
}

function transformJsToMacle(
  code: unknown,
  filename = 'unknown.js'
): { code: string; calledApis: CalledApis; transformError?: string } {
  const source = typeof code === 'string' ? code : '';
  const calledApis: CalledApis = Object.create(null) as CalledApis;
  const trackedInstances: Record<string, string> = Object.create(null) as Record<string, string>;

  try {
    const result = transformSync(source, {
      filename,
      compact: false,
      plugins: [(): PluginObj => createWxMacleVisitor(calledApis, trackedInstances)],
    });

    const outCode = prependSelectorQueryPatchIfNeeded(result?.code ?? source);
    return { code: outCode, calledApis };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[uni-mp-macle] Babel failed on ${filename}; emitting untransformed code: ${message}`);
    // Surface the failure to the reporter so it becomes a visible finding, not a silent passthrough.
    return { code: source, calledApis, transformError: message };
  }
}

export { transformJsToMacle };
