import { parseSync } from '@babel/core';
import type { NodePath, types as BabelTypes } from '@babel/core';
import {
  ASSIGNMENT_EXPRESSION_TYPE,
  MA_GLOBAL,
  WX_GLOBAL,
  isIdentifier,
  isMemberExpression,
  parseExpression,
} from './babel-utils';

/**
 * Identifier-level and expression-level `wx` → `ma` rewriting, plus the uni-app runtime
 * compatibility shims for `globalThis.wx`-style assignments and `for..in wx` prototype copies.
 * All rewrite rules are characterised by tests/golden/script-wx-rename.js.out and
 * tests/golden/script-uni-runtime.js.out.
 */

/** Finds the object name that a statement body assigns members onto (used by `for..in wx`). */
export function findAssignedTargetName(node: BabelTypes.Node): string | undefined {
  let targetName: string | undefined;
  const visit = (current: BabelTypes.Node | null | undefined): void => {
    if (!current || targetName) return;
    if (
      current.type === 'AssignmentExpression' &&
      isMemberExpression(current.left) &&
      isIdentifier(current.left.object)
    ) {
      targetName = current.left.object.name;
      return;
    }
    if (current.type === 'BlockStatement') {
      for (const stmt of current.body) visit(stmt);
    } else if (current.type === 'ExpressionStatement') {
      visit(current.expression);
    } else if (current.type === 'IfStatement') {
      visit(current.consequent);
      visit(current.alternate);
    } else if (current.type === 'LogicalExpression') {
      visit(current.left);
      visit(current.right);
    }
  };
  visit(node);
  return targetName;
}

export function rewriteMemberExpression(astPath: NodePath<BabelTypes.MemberExpression>): void {
  const { object, property, computed } = astPath.node;
  if (computed || !isIdentifier(object) || !isIdentifier(property)) return;

  if (
    object.name === WX_GLOBAL &&
    !astPath.scope.hasBinding(WX_GLOBAL) &&
    property.name.startsWith('$')
  ) {
    const cacheExpr = parseExpression(
      '(globalThis.__macleUniCache || (globalThis.__macleUniCache = {}))',
    );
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
  if (!isIdentifier(right) || right.name !== WX_GLOBAL || astPath.scope.hasBinding(WX_GLOBAL))
    return;
  const targetName = findAssignedTargetName(body);
  if (!targetName) return;
  const replacementAst = parseSync(
    `Object.setPrototypeOf(${targetName}, typeof Proxy === "function" ? new Proxy({}, { get(_, prop) { return ${MA_GLOBAL}[prop]; }, has(_, prop) { return prop in ${MA_GLOBAL}; } }) : ${MA_GLOBAL});`,
  );
  const stmt = replacementAst?.program.body[0];
  if (stmt) {
    astPath.replaceWith(stmt);
    astPath.skip();
  }
}

/**
 * The free-`wx` identifier rename. Declaration/property positions are skipped; known defects
 * (declaration renames such as class methods) are deferred — see REFACTOR-PLAN out-of-scope.
 */
export function renameFreeWxIdentifier(astPath: NodePath<BabelTypes.Identifier>): void {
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
}
