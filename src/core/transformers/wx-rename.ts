import { parseSync } from '@babel/core';
import type { NodePath, types as BabelTypes } from '@babel/core';
import { API_RENAME_MAP, CONTEXT_MANAGERS, PARAM_RENAME_MAP } from '../rules/rules';
import type { CalledApis } from '../domain/types';
import {
  ASSIGNMENT_EXPRESSION_TYPE,
  CALL_EXPRESSION_TYPE,
  type CallNode,
  findAssignedTargetName,
  isIdentifier,
  isMemberExpression,
  MA_GLOBAL,
  type MemberExpression,
  parseExpression,
  STRING_LITERAL_TYPE,
  WX_GLOBAL,
} from './babel-utils';

export function getManagerPrefix(node: BabelTypes.Node | undefined | null): string | undefined {
  if (!node || node.type !== CALL_EXPRESSION_TYPE || !isMemberExpression(node.callee)) return undefined;
  if (!isIdentifier(node.callee.object) || node.callee.object.name !== WX_GLOBAL) return undefined;
  if (!isIdentifier(node.callee.property)) return undefined;
  return CONTEXT_MANAGERS[node.callee.property.name];
}

export function resolveManagerPrefix(
  astPath: NodePath<CallNode>,
  objName: string,
  trackedInstances: Record<string, string>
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

export function recordLine(calledApis: CalledApis, key: string, sourceLine: number | undefined): void {
  calledApis[key] = calledApis[key] || { props: [], lines: [] };
  if (sourceLine && !calledApis[key].lines?.includes(sourceLine)) {
    calledApis[key].lines?.push(sourceLine);
  }
}

function extractOptionPropName(prop: BabelTypes.ObjectProperty): string | undefined {
  if (!prop.computed && isIdentifier(prop.key)) return prop.key.name;
  if (prop.key.type === STRING_LITERAL_TYPE || prop.key.type === 'NumericLiteral') {
    return String(prop.key.value);
  }
  return undefined;
}

function rewriteOptionsProps(
  options: BabelTypes.Node | undefined,
  propName: string,
  paramRules: Record<string, string> | undefined,
  calledApis: CalledApis
): void {
  if (options?.type !== 'ObjectExpression') return;
  for (const prop of options.properties) {
    if (prop.type !== 'ObjectProperty') continue;
    const originalKey = extractOptionPropName(prop);
    if (!originalKey) continue;
    const entry = calledApis[propName];
    if (entry) entry.props.push(originalKey);
    const replacement = paramRules?.[originalKey];
    if (!replacement) continue;
    if (isIdentifier(prop.key)) prop.key.name = replacement;
    else if (prop.key.type === STRING_LITERAL_TYPE) prop.key.value = replacement;
  }
}

export function recordAndRenameWxApi(
  member: MemberExpression,
  args: CallNode['arguments'],
  propName: string,
  sourceLine: number | undefined,
  calledApis: CalledApis
): void {
  recordLine(calledApis, propName, sourceLine);
  rewriteOptionsProps(args[0], propName, PARAM_RENAME_MAP[propName], calledApis);

  const renamedApi = API_RENAME_MAP[propName];
  if (!renamedApi) return;
  if (member.computed && member.property.type === STRING_LITERAL_TYPE) {
    member.property.value = renamedApi;
  } else if (isIdentifier(member.property)) {
    member.property.name = renamedApi;
  }
}

export function rewriteMemberExpression(astPath: NodePath<BabelTypes.MemberExpression>): void {
  const { object, property, computed } = astPath.node;
  if (computed || !isIdentifier(object) || !isIdentifier(property)) return;

  if (object.name === WX_GLOBAL && !astPath.scope.hasBinding(WX_GLOBAL) && property.name.startsWith('$')) {
    const cacheExpr = parseExpression('(globalThis.__macleUniCache || (globalThis.__macleUniCache = {}))');
    if (cacheExpr) astPath.node.object = cacheExpr;
    return;
  }

  if (
    (object.name === 'globalThis' || object.name === 'window' || object.name === 'self') &&
    !astPath.scope.hasBinding(object.name, true) &&
    property.name === WX_GLOBAL
  ) {
    const isAssignTarget =
      astPath.parent.type === ASSIGNMENT_EXPRESSION_TYPE && astPath.parent.left === astPath.node;
    if (!isAssignTarget) {
      property.name = MA_GLOBAL;
    }
  }
}

export function rewriteForInWx(astPath: NodePath<BabelTypes.ForInStatement>): void {
  const { right, body } = astPath.node;
  if (!isIdentifier(right) || right.name !== WX_GLOBAL || astPath.scope.hasBinding(WX_GLOBAL)) return;
  const targetName = findAssignedTargetName(body);
  if (!targetName) return;
  const replacementAst = parseSync(
    `Object.setPrototypeOf(${targetName}, typeof Proxy === "function" ? new Proxy({}, { get(_, prop) { return ${MA_GLOBAL}[prop]; }, has(_, prop) { return prop in ${MA_GLOBAL}; } }) : ${MA_GLOBAL});`
  );
  const stmt = replacementAst?.program.body[0];
  if (stmt) {
    astPath.replaceWith(stmt);
    astPath.skip();
  }
}
