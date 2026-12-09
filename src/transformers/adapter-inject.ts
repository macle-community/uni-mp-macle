import type { NodePath, types as BabelTypes } from '@babel/core';
import { API_RENAME_MAP, CONTEXT_MANAGERS, PARAM_RENAME_MAP } from '../rules';
import { getWxApiAdapterSource } from './adapters';
import type { CalledApis } from '../types';
import {
  ASSIGNMENT_EXPRESSION_TYPE,
  CALL_EXPRESSION_TYPE,
  STRING_LITERAL_TYPE,
  WX_GLOBAL,
  isIdentifier,
  isMemberExpression,
  parseExpression,
  type CallNode,
  type MemberExpression,
} from './babel-utils';

/**
 * Per-call-site handling of `wx.<api>(...)` calls: compatibility recording, parameter/API
 * renaming, manager-instance tracking, and adapter injection. Behaviour is characterised by
 * tests/golden/script-adapters.js.out and tests/golden/script-managers.js.out.
 */

/** Resolves the context-manager prefix for a `wx.createXxxContext()` style call, if any. */
export function getManagerPrefix(node: BabelTypes.Node | undefined | null): string | undefined {
  if (!node || node.type !== CALL_EXPRESSION_TYPE || !isMemberExpression(node.callee))
    return undefined;
  if (!isIdentifier(node.callee.object) || node.callee.object.name !== WX_GLOBAL) return undefined;
  if (!isIdentifier(node.callee.property)) return undefined;
  return CONTEXT_MANAGERS[node.callee.property.name];
}

/**
 * Tracks variables bound to context managers (e.g. `const fs = wx.getFileSystemManager()`),
 * including later re-assignments, so their method calls can be recorded under
 * `ManagerName.method`.
 */
export function resolveManagerPrefix(
  astPath: NodePath<CallNode>,
  objName: string,
  trackedInstances: Record<string, string>,
): string | undefined {
  if (trackedInstances[objName]) return trackedInstances[objName];

  const binding = astPath.scope.getBinding(objName);
  if (!binding) return undefined;

  let managerPrefix: string | undefined;
  const bindingNode = binding.path.node;
  if (bindingNode.type === 'VariableDeclarator') {
    managerPrefix = getManagerPrefix(bindingNode.init);
  }

  if (!managerPrefix) {
    for (const violation of binding.constantViolations) {
      const vNode = violation.node;
      if (
        vNode.type === ASSIGNMENT_EXPRESSION_TYPE &&
        isIdentifier(vNode.left) &&
        vNode.left.name === objName
      ) {
        managerPrefix = getManagerPrefix(vNode.right);
        if (managerPrefix) break;
      }
    }
  }

  if (managerPrefix) trackedInstances[objName] = managerPrefix;
  return managerPrefix;
}

export function recordLine(
  calledApis: CalledApis,
  key: string,
  sourceLine: number | undefined,
): void {
  calledApis[key] = calledApis[key] || { props: [], lines: [] };
  if (sourceLine && !calledApis[key].lines?.includes(sourceLine)) {
    calledApis[key].lines?.push(sourceLine);
  }
}

/** Records a `wx.<api>` call for the report, renames known parameters and the API name itself. */
export function recordAndRenameWxApi(
  member: MemberExpression,
  args: CallNode['arguments'],
  propName: string,
  sourceLine: number | undefined,
  calledApis: CalledApis,
): void {
  recordLine(calledApis, propName, sourceLine);

  const paramRules = PARAM_RENAME_MAP[propName];
  const options = args[0];
  if (options?.type === 'ObjectExpression') {
    for (const prop of options.properties) {
      if (prop.type !== 'ObjectProperty') continue;
      let originalKey: string | undefined;
      if (!prop.computed && isIdentifier(prop.key)) {
        originalKey = prop.key.name;
      } else if (prop.key.type === STRING_LITERAL_TYPE || prop.key.type === 'NumericLiteral') {
        originalKey = String(prop.key.value);
      }
      if (!originalKey) continue;
      // recordLine() above guarantees that the entry for propName exists.
      calledApis[propName]!.props.push(originalKey);
      const replacement = paramRules?.[originalKey];
      if (!replacement) continue;
      if (isIdentifier(prop.key)) prop.key.name = replacement;
      else if (prop.key.type === STRING_LITERAL_TYPE) prop.key.value = replacement;
    }
  }

  const renamedApi = API_RENAME_MAP[propName];
  if (!renamedApi) return;
  if (member.computed && member.property.type === STRING_LITERAL_TYPE) {
    member.property.value = renamedApi;
  } else if (isIdentifier(member.property)) {
    member.property.name = renamedApi;
  }
}

/**
 * Inspects one call expression: records manager-prefixed calls, then records/renames/adapts
 * free `wx.*` calls. Returns without changes for anything else.
 */
export function inspectWxApiCall(
  astPath: NodePath<CallNode>,
  calledApis: CalledApis,
  trackedInstances: Record<string, string>,
): void {
  const { callee, arguments: args } = astPath.node;
  if (!isMemberExpression(callee) || !isIdentifier(callee.object)) return;

  const objName = callee.object.name;
  const propName =
    isIdentifier(callee.property) && !callee.computed
      ? callee.property.name
      : callee.computed && callee.property.type === STRING_LITERAL_TYPE
        ? callee.property.value
        : undefined;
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
  if (adapterSource) {
    const adapterExpr = parseExpression(adapterSource);
    if (adapterExpr) {
      const wrappedCall: BabelTypes.CallExpression = {
        type: CALL_EXPRESSION_TYPE,
        callee: adapterExpr,
        arguments: args,
      };
      astPath.replaceWith(wrappedCall);
      astPath.skip();
    }
  }
}
