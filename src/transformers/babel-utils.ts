import { parseSync } from '@babel/core';
import type { types as BabelTypes } from '@babel/core';

export type CallNode = BabelTypes.CallExpression | BabelTypes.OptionalCallExpression;
export type MemberExpression = BabelTypes.MemberExpression | BabelTypes.OptionalMemberExpression;

export const WX_GLOBAL = 'wx';
export const MA_GLOBAL = 'ma';
export const STRING_LITERAL_TYPE = 'StringLiteral';
export const EXPRESSION_STATEMENT_TYPE = 'ExpressionStatement';
export const CALL_EXPRESSION_TYPE = 'CallExpression';
export const ASSIGNMENT_EXPRESSION_TYPE = 'AssignmentExpression';

export function isMemberExpression(node: BabelTypes.Node): node is MemberExpression {
  return node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
}

export function isIdentifier(
  node: BabelTypes.Node | undefined | null,
): node is BabelTypes.Identifier {
  return node?.type === 'Identifier';
}

/** Parses a single expression statement (used to build ASTs from runtime patch sources). */
export function parseExpression(source: string): BabelTypes.Expression | undefined {
  const ast = parseSync(source);
  const stmt = ast?.program.body[0];
  return stmt?.type === EXPRESSION_STATEMENT_TYPE ? stmt.expression : undefined;
}
