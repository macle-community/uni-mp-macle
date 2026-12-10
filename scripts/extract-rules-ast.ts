import * as t from '@babel/types';
import type { Node } from '@babel/types';

/**
 * AST helpers for `extract-rules.ts`: deciding which top-level declarations hold
 * extractable rule data, and walking them for identifiers that need to be carried along.
 */

export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** True when the subtree contains a URL pointing at a rule documentation page. */
export function containsDocumentationUrl(node: Node | null | undefined): boolean {
  if (!node) return false;
  if (
    t.isStringLiteral(node) &&
    /\/(?:dev\/(?:api|component)\/|configuration\/(?:app|page)\.html)/.test(node.value)
  ) {
    return true;
  }
  for (const value of Object.values(node)) {
    if (t.isNode(value) && containsDocumentationUrl(value)) return true;
    if (
      Array.isArray(value) &&
      value.some((child) => t.isNode(child) && containsDocumentationUrl(child))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * True when a declaration's initializer is a literal we can evaluate in the vm sandbox:
 * an object/array literal, a reference to another static declaration, or
 * `Object.freeze(...)`.
 */
export function isStaticInitializer(node: Node | null | undefined): boolean {
  return (
    !!node &&
    (t.isObjectExpression(node) ||
      t.isArrayExpression(node) ||
      t.isIdentifier(node) ||
      (t.isCallExpression(node) &&
        t.isMemberExpression(node.callee) &&
        t.isIdentifier(node.callee.object, { name: 'Object' }) &&
        t.isIdentifier(node.callee.property, { name: 'freeze' })))
  );
}

/** Identifiers in key/property position are not references and must be skipped. */
export function isIgnoredIdentifier(parent?: Node, property?: string): boolean {
  if (!parent) return false;
  if (t.isObjectProperty(parent) && property === 'key' && !parent.computed && !parent.shorthand) {
    return true;
  }
  return t.isMemberExpression(parent) && property === 'property' && !parent.computed;
}

/** Collects free identifier names referenced inside `node`. */
export function collectReferences(
  node: Node | null | undefined,
  references: string[] = [],
  parent?: Node,
  property?: string
): string[] {
  if (!node) return references;
  if (t.isIdentifier(node)) {
    if (!isIgnoredIdentifier(parent, property)) {
      references.push(node.name);
    }
    return references;
  }

  for (const [key, value] of Object.entries(node)) {
    if (t.isNode(value)) {
      collectReferences(value, references, node, key);
    } else if (Array.isArray(value)) {
      for (const child of value) {
        if (t.isNode(child)) collectReferences(child, references, node, key);
      }
    }
  }
  return references;
}
