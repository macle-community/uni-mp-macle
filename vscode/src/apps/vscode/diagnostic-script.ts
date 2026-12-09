import { transformSync, type NodePath, type PluginObj, type types as BabelTypes } from '@babel/core';
import type { ParserPlugin } from '@babel/parser';
import type { RuleCatalog } from '../../../../src/core/rules/rule-catalog';
import type { apis } from '../../../../src/core/rules/rules';

export type DiagnosticCode = 'unsupported-api' | 'partial-api-field' | 'unsupported-component';

export interface DiagnosticDetails {
  kind: 'api' | 'component';
  code: DiagnosticCode;
  name: string;
  doc: string;
}

export interface ScriptDiagnosticFinding {
  start: number;
  end: number;
  message: string;
  details: DiagnosticDetails;
}

type CallNode = BabelTypes.CallExpression | BabelTypes.OptionalCallExpression;
type MemberNode = BabelTypes.MemberExpression | BabelTypes.OptionalMemberExpression;

interface RulePropEntry {
  desc?: unknown;
  msg?: unknown;
  type?: { desc?: unknown } | unknown;
  [key: string]: unknown;
}

type RulePropsMap = Record<string, RulePropEntry>;

function getRulePropsMap(section: unknown): RulePropsMap | undefined {
  if (!section || typeof section !== 'object') return undefined;
  const record = section as Record<string, unknown>;
  const target =
    record.props && typeof record.props === 'object'
      ? (record.props as Record<string, unknown>)
      : record;
  const entries = Object.entries(target).filter(
    ([, val]) => val !== null && typeof val === 'object'
  );
  return entries.length > 0 ? (Object.fromEntries(entries) as RulePropsMap) : undefined;
}

function extractFieldDesc(propRule: RulePropEntry | undefined, fallback: string): string {
  if (!propRule) return fallback;
  if (typeof propRule.desc === 'string' && propRule.desc) return propRule.desc;
  if (typeof propRule.msg === 'string' && propRule.msg) return propRule.msg;
  if (propRule.type && typeof propRule.type === 'object') {
    const typeDesc = (propRule.type as { desc?: unknown }).desc;
    if (typeof typeDesc === 'string' && typeDesc) return typeDesc;
  }
  return fallback;
}

function getStaticPropName(node: BabelTypes.Node | undefined | null, computed: boolean): string | undefined {
  if (!node) return undefined;
  if (!computed && node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral' || node.type === 'NumericLiteral') return String(node.value);
  return undefined;
}

function resolveUniApiCall(
  node: BabelTypes.Node | null | undefined,
  scope: NodePath['scope']
): { apiName: string; member: MemberNode; args: CallNode['arguments'] } | undefined {
  let target = node;
  if (target?.type === 'AwaitExpression') target = target.argument;
  if (target?.type !== 'CallExpression' && target?.type !== 'OptionalCallExpression') return undefined;

  const callee = target.callee;
  if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression') return undefined;
  const member = callee as MemberNode;
  if (member.object.type !== 'Identifier') return undefined;
  const objectName = member.object.name;
  if ((objectName !== 'uni' && objectName !== 'wx') || scope.hasBinding(objectName)) return undefined;

  const apiName = getStaticPropName(member.property, member.computed);
  if (!apiName) return undefined;
  return { apiName, member, args: target.arguments };
}

function pushNodeFinding(
  findings: ScriptDiagnosticFinding[],
  node: BabelTypes.Node,
  message: string,
  details: DiagnosticDetails
): void {
  if (node.start == null || node.end == null) return;
  findings.push({ start: node.start, end: node.end, message, details });
}

function warnOnResultField(
  findings: ScriptDiagnosticFinding[],
  fieldNode: BabelTypes.Node,
  key: string | undefined,
  returnProps: RulePropsMap,
  apiName: string,
  doc: string
): void {
  if (!key || !returnProps[key]) return;
  const desc = extractFieldDesc(returnProps[key], 'This return field is missing or differs on Macle.');
  pushNodeFinding(findings, fieldNode, `${apiName} result.${key}: ${desc}`, {
    kind: 'api',
    code: 'partial-api-field',
    name: apiName,
    doc,
  });
}

function warnOnResultAccess(
  findings: ScriptDiagnosticFinding[],
  paramOrId: BabelTypes.Node | undefined | null,
  scope: NodePath['scope'] | undefined,
  returnProps: RulePropsMap,
  apiName: string,
  doc: string
): void {
  if (!paramOrId) return;

  if (paramOrId.type === 'ObjectPattern') {
    for (const prop of paramOrId.properties) {
      if (prop.type !== 'ObjectProperty') continue;
      warnOnResultField(findings, prop.key, getStaticPropName(prop.key, prop.computed), returnProps, apiName, doc);
    }
    return;
  }

  if (paramOrId.type !== 'Identifier' || !scope) return;
  const binding = scope.getBinding(paramOrId.name);
  if (!binding) return;
  for (const refPath of binding.referencePaths) {
    const parent = refPath.parentPath?.node;
    if (
      !parent ||
      (parent.type !== 'MemberExpression' && parent.type !== 'OptionalMemberExpression') ||
      parent.object !== refPath.node
    ) {
      continue;
    }
    warnOnResultField(findings, parent.property, getStaticPropName(parent.property, parent.computed), returnProps, apiName, doc);
  }
}

function inspectOptionProperty(
  findings: ScriptDiagnosticFinding[],
  astPath: NodePath<CallNode>,
  prop: BabelTypes.ObjectProperty,
  index: number,
  paramProps: RulePropsMap | undefined,
  returnProps: RulePropsMap | undefined,
  apiName: string,
  doc: string
): void {
  const key = getStaticPropName(prop.key, prop.computed);
  if (key && paramProps?.[key]) {
    const desc = extractFieldDesc(paramProps[key], 'This parameter is not supported or differs on Macle.');
    pushNodeFinding(findings, prop.key, `${apiName}.${key}: ${desc}`, {
      kind: 'api',
      code: 'partial-api-field',
      name: apiName,
      doc,
    });
  }
  if (
    key !== 'success' ||
    !returnProps ||
    (prop.value.type !== 'FunctionExpression' && prop.value.type !== 'ArrowFunctionExpression')
  ) {
    return;
  }
  const fnPath = astPath.get(`arguments.0.properties.${index}.value`) as NodePath<
    BabelTypes.FunctionExpression | BabelTypes.ArrowFunctionExpression
  >;
  warnOnResultAccess(findings, prop.value.params[0], fnPath?.scope, returnProps, apiName, doc);
}

function inspectPartialApiOptions(
  findings: ScriptDiagnosticFinding[],
  astPath: NodePath<CallNode>,
  optionsArg: BabelTypes.ObjectExpression,
  rule: (typeof apis)[string],
  apiName: string,
  doc: string
): void {
  const paramProps = getRulePropsMap(rule.body?.params);
  const returnProps = getRulePropsMap(rule.body?.returnValue);

  for (let i = 0; i < optionsArg.properties.length; i++) {
    const prop = optionsArg.properties[i];
    if (!prop) continue;
    if (prop.type === 'ObjectProperty') {
      inspectOptionProperty(findings, astPath, prop, i, paramProps, returnProps, apiName, doc);
    } else if (prop.type === 'ObjectMethod' && returnProps && getStaticPropName(prop.key, prop.computed) === 'success') {
      const fnPath = astPath.get(`arguments.0.properties.${i}`) as NodePath<BabelTypes.ObjectMethod>;
      warnOnResultAccess(findings, prop.params[0], fnPath?.scope, returnProps, apiName, doc);
    }
  }
}

function resolveUnsupportedApiExplanation(rule: (typeof apis)[string]): string {
  if (typeof rule.body?.msg === 'string') return rule.body.msg;
  if (typeof rule.desc === 'string') return rule.desc;
  return 'This API is not supported by Macle.';
}

export function scanScriptForFindings(source: string, catalog: RuleCatalog): ScriptDiagnosticFinding[] {
  const findings: ScriptDiagnosticFinding[] = [];

  const inspectCall = (astPath: NodePath<CallNode>): void => {
    const resolved = resolveUniApiCall(astPath.node, astPath.scope);
    if (!resolved) return;

    const { apiName, member, args } = resolved;
    const rule = catalog.getApiRule(apiName);
    if (!rule) return;
    const doc = rule.url?.target || rule.url?.original || '';

    if (rule.status === 2) {
      pushNodeFinding(findings, member.property, `${apiName}: ${resolveUnsupportedApiExplanation(rule)}`, {
        kind: 'api',
        code: 'unsupported-api',
        name: apiName,
        doc,
      });
      return;
    }

    if (rule.status === 1 && args[0]?.type === 'ObjectExpression') {
      inspectPartialApiOptions(findings, astPath, args[0], rule, apiName, doc);
    }
  };

  const inspectVariable = (astPath: NodePath<BabelTypes.VariableDeclarator>): void => {
    const resolved = resolveUniApiCall(astPath.node.init, astPath.scope);
    if (!resolved) return;
    const rule = catalog.getApiRule(resolved.apiName);
    if (rule?.status !== 1) return;
    const returnProps = getRulePropsMap(rule.body?.returnValue);
    if (!returnProps) return;
    const doc = rule.url?.target || rule.url?.original || '';
    warnOnResultAccess(findings, astPath.node.id, astPath.scope, returnProps, resolved.apiName, doc);
  };

  const scanWithPlugins = (parserPlugins: ParserPlugin[]): void => {
    findings.length = 0;
    transformSync(source, {
      babelrc: false,
      configFile: false,
      filename: 'macle-diagnostics.js',
      parserOpts: { plugins: parserPlugins, sourceType: 'unambiguous' },
      plugins: [
        (): PluginObj => ({
          visitor: {
            CallExpression: inspectCall,
            OptionalCallExpression: inspectCall,
            VariableDeclarator: inspectVariable,
          },
        }),
      ],
    });
  };

  try {
    scanWithPlugins(['typescript', 'jsx', 'decorators-legacy']);
  } catch {
    try {
      scanWithPlugins(['jsx', 'decorators-legacy']);
    } catch {
      return [];
    }
  }
  return findings;
}
