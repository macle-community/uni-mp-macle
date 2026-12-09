import * as vscode from 'vscode';
import { transformSync, type NodePath, type PluginObj, type types as BabelTypes } from '@babel/core';
import type { ParserPlugin } from '@babel/parser';
import { getMacleComponentDocUrl } from '../../../../src/core/rules/component-docs';
import { RuleCatalog } from '../../../../src/core/rules/rule-catalog';
import { apis, components } from '../../../../src/core/rules/rules';

const ruleCatalog = new RuleCatalog({ apis, components, globalconfig: {}, pageconfig: {} });

type DiagnosticCode = 'unsupported-api' | 'partial-api-field' | 'unsupported-component';

interface DiagnosticDetails {
  kind: 'api' | 'component';
  code: DiagnosticCode;
  name: string;
  doc: string;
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

function disabledLines(text: string): Set<number> {
  const disabled = new Set<number>();
  const stack: Array<{ include: boolean; inElse: boolean }> = [];
  const lines = text.split(/\r?\n/);

  lines.forEach((line, index) => {
    if (stack.some((item) => item.include === item.inElse)) disabled.add(index);

    const directive = line.match(
      /^\s*(?:\/\/|<!--|\/\*)\s*#(?:(ifdef|ifndef)\s+MP-MACLE\b|(else|endif)\b)/
    );
    if (!directive) return;

    const kind = directive[1] ?? directive[2];
    if (kind === 'ifdef' || kind === 'ifndef') {
      stack.push({ include: kind === 'ifdef', inElse: false });
    } else if (kind === 'else' && stack.length > 0) {
      stack[stack.length - 1].inElse = true;
    } else if (kind === 'endif') {
      stack.pop();
    }
  });

  return disabled;
}

function scriptBlocks(document: vscode.TextDocument, text: string): Array<{ source: string; offset: number }> {
  if (document.languageId !== 'vue') return [{ source: text, offset: 0 }];

  const blocks: Array<{ source: string; offset: number }> = [];
  const expression = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const match of text.matchAll(expression)) {
    const openingTag = match[0].indexOf('>');
    blocks.push({
      source: match[1],
      offset: (match.index ?? 0) + openingTag + 1,
    });
  }
  return blocks;
}

function addDiagnostic(
  collection: vscode.DiagnosticCollection,
  document: vscode.TextDocument,
  range: vscode.Range,
  message: string,
  details: DiagnosticDetails
): void {
  const diagnostic = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Warning);
  diagnostic.source = 'Macle';
  diagnostic.code = `${details.code}:${details.name}`;

  const existing = collection.get(document.uri) ?? [];
  collection.set(document.uri, [...existing, diagnostic]);
}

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
    if (typeof typeDesc === 'string' && typeDesc) {
      return typeDesc;
    }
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

function warnOnNodeRange(
  document: vscode.TextDocument,
  blockOffset: number,
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection,
  node: BabelTypes.Node,
  message: string,
  details: DiagnosticDetails
): void {
  if (node.start == null || node.end == null) return;
  const start = document.positionAt(blockOffset + node.start);
  if (disabled.has(start.line)) return;
  const end = document.positionAt(blockOffset + node.end);
  addDiagnostic(collection, document, new vscode.Range(start, end), message, details);
}

function warnOnResultField(
  fieldNode: BabelTypes.Node,
  key: string | undefined,
  returnProps: RulePropsMap,
  apiName: string,
  doc: string,
  document: vscode.TextDocument,
  blockOffset: number,
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection
): void {
  if (!key || !returnProps[key]) return;
  const desc = extractFieldDesc(returnProps[key], 'This return field is missing or differs on Macle.');
  warnOnNodeRange(
    document,
    blockOffset,
    disabled,
    collection,
    fieldNode,
    `${apiName} result.${key}: ${desc}`,
    { kind: 'api', code: 'partial-api-field', name: apiName, doc }
  );
}

function warnOnResultAccess(
  paramOrId: BabelTypes.Node | undefined | null,
  scope: NodePath['scope'] | undefined,
  returnProps: RulePropsMap,
  apiName: string,
  doc: string,
  document: vscode.TextDocument,
  blockOffset: number,
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection
): void {
  if (!paramOrId) return;

  if (paramOrId.type === 'ObjectPattern') {
    for (const prop of paramOrId.properties) {
      if (prop.type !== 'ObjectProperty') continue;
      const key = getStaticPropName(prop.key, prop.computed);
      warnOnResultField(prop.key, key, returnProps, apiName, doc, document, blockOffset, disabled, collection);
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
    const key = getStaticPropName(parent.property, parent.computed);
    warnOnResultField(parent.property, key, returnProps, apiName, doc, document, blockOffset, disabled, collection);
  }
}

function resolveUnsupportedApiExplanation(rule: (typeof apis)[string]): string {
  if (typeof rule.body?.msg === 'string') return rule.body.msg;
  if (typeof rule.desc === 'string') return rule.desc;
  return 'This API is not supported by Macle.';
}

function inspectOptionProperty(
  astPath: NodePath<CallNode>,
  prop: BabelTypes.ObjectProperty,
  index: number,
  paramProps: RulePropsMap | undefined,
  returnProps: RulePropsMap | undefined,
  apiName: string,
  doc: string,
  document: vscode.TextDocument,
  blockOffset: number,
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection
): void {
  const key = getStaticPropName(prop.key, prop.computed);
  if (key && paramProps?.[key]) {
    const desc = extractFieldDesc(paramProps[key], 'This parameter is not supported or differs on Macle.');
    warnOnNodeRange(
      document,
      blockOffset,
      disabled,
      collection,
      prop.key,
      `${apiName}.${key}: ${desc}`,
      { kind: 'api', code: 'partial-api-field', name: apiName, doc }
    );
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
  warnOnResultAccess(prop.value.params[0], fnPath?.scope, returnProps, apiName, doc, document, blockOffset, disabled, collection);
}

function inspectPartialApiOptions(
  astPath: NodePath<CallNode>,
  optionsArg: BabelTypes.ObjectExpression,
  rule: (typeof apis)[string],
  apiName: string,
  doc: string,
  document: vscode.TextDocument,
  blockOffset: number,
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection
): void {
  const paramProps = getRulePropsMap(rule.body?.params);
  const returnProps = getRulePropsMap(rule.body?.returnValue);

  for (let i = 0; i < optionsArg.properties.length; i++) {
    const prop = optionsArg.properties[i];
    if (prop.type === 'ObjectProperty') {
      inspectOptionProperty(astPath, prop, i, paramProps, returnProps, apiName, doc, document, blockOffset, disabled, collection);
    } else if (prop.type === 'ObjectMethod' && returnProps && getStaticPropName(prop.key, prop.computed) === 'success') {
      const fnPath = astPath.get(`arguments.0.properties.${i}`) as NodePath<BabelTypes.ObjectMethod>;
      warnOnResultAccess(prop.params[0], fnPath?.scope, returnProps, apiName, doc, document, blockOffset, disabled, collection);
    }
  }
}

function scanScript(
  document: vscode.TextDocument,
  block: { source: string; offset: number },
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection
): void {
  const inspectCall = (astPath: NodePath<CallNode>): void => {
    const resolved = resolveUniApiCall(astPath.node, astPath.scope);
    if (!resolved) return;

    const { apiName, member, args } = resolved;
    const rule = ruleCatalog.getApiRule(apiName);
    if (!rule) return;

    const doc = rule.url?.target || rule.url?.original || '';

    if (rule.status === 2) {
      warnOnNodeRange(
        document,
        block.offset,
        disabled,
        collection,
        member.property,
        `${apiName}: ${resolveUnsupportedApiExplanation(rule)}`,
        { kind: 'api', code: 'unsupported-api', name: apiName, doc }
      );
      return;
    }

    if (rule.status !== 1) return;

    const optionsArg = args[0];
    if (optionsArg?.type !== 'ObjectExpression') return;
    inspectPartialApiOptions(
      astPath,
      optionsArg,
      rule,
      apiName,
      doc,
      document,
      block.offset,
      disabled,
      collection
    );
  };

  const inspectVariable = (astPath: NodePath<BabelTypes.VariableDeclarator>): void => {
    const resolved = resolveUniApiCall(astPath.node.init, astPath.scope);
    if (!resolved) return;

    const rule = ruleCatalog.getApiRule(resolved.apiName);
    if (rule?.status !== 1) return;

    const returnProps = getRulePropsMap(rule.body?.returnValue);
    if (!returnProps) return;

    const doc = rule.url?.target || rule.url?.original || '';
    warnOnResultAccess(
      astPath.node.id,
      astPath.scope,
      returnProps,
      resolved.apiName,
      doc,
      document,
      block.offset,
      disabled,
      collection
    );
  };

  const scanWithPlugins = (parserPlugins: ParserPlugin[]): void => {
    transformSync(block.source, {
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
      return;
    }
  }
}

function templateRanges(text: string): Array<{ start: number; end: number }> {
  const tags = /<\/?template\b[^>]*>/gi;
  const ranges: Array<{ start: number; end: number }> = [];
  const stack: number[] = [];

  for (const match of text.matchAll(tags)) {
    const tag = match[0];
    const index = match.index ?? 0;
    if (tag.startsWith('</')) {
      const start = stack.pop();
      if (start !== undefined && stack.length === 0) {
        ranges.push({ start, end: index });
      }
    } else if (!/\/\s*>$/.test(tag)) {
      stack.push(index + tag.length);
    }
  }
  return ranges;
}

export function vueSectionAt(
  text: string,
  offset: number
): 'template' | 'script' | 'style' | undefined {
  const stack: Array<'template' | 'script' | 'style'> = [];
  const tags = /<\/?(template|script|style)\b[^>]*>/gi;
  for (const match of text.slice(0, offset).matchAll(tags)) {
    const tag = match[1].toLowerCase() as 'template' | 'script' | 'style';
    if (match[0].startsWith('</')) {
      const index = stack.lastIndexOf(tag);
      if (index >= 0) stack.splice(index, 1);
    } else if (!/\/\s*>$/.test(match[0])) {
      stack.push(tag);
    }
  }
  return stack[stack.length - 1];
}

function scanComponents(
  document: vscode.TextDocument,
  text: string,
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection
): void {
  const ranges =
    document.languageId === 'vue'
      ? templateRanges(text)
      : [{ start: 0, end: text.length }];

  for (const range of ranges) {
    const source = text
      .slice(range.start, range.end)
      .replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\r\n]/g, ' '));
    const expression = /<\s*([A-Za-z][\w.-]*)(?=[\s/>])/g;
    for (const match of source.matchAll(expression)) {
      const componentName = match[1].toLowerCase();
      const rule = ruleCatalog.getComponentRule(componentName);
      if (rule?.status !== 2) continue;
      const startOffset = range.start + (match.index ?? 0) + match[0].lastIndexOf(componentName);
      const start = document.positionAt(startOffset);
      if (disabled.has(start.line)) continue;
      const end = document.positionAt(startOffset + componentName.length);
      const explanation =
        typeof rule.name === 'string' ? rule.name : `${componentName} is not supported by Macle.`;
      addDiagnostic(
        collection,
        document,
        new vscode.Range(start, end),
        `${componentName}: ${explanation}`,
        {
          kind: 'component',
          code: 'unsupported-component',
          name: componentName,
          doc: getMacleComponentDocUrl(componentName),
        }
      );
    }
  }
}

export function getDiagnosticDetails(diagnostic: vscode.Diagnostic): DiagnosticDetails | undefined {
  if (typeof diagnostic.code !== 'string') return undefined;
  const [code, name] = diagnostic.code.split(':', 2);
  if (!name) return undefined;
  if (code !== 'unsupported-api' && code !== 'partial-api-field' && code !== 'unsupported-component') {
    return undefined;
  }
  const kind = code === 'unsupported-component' ? 'component' : 'api';
  const rule = kind === 'api' ? ruleCatalog.getApiRule(name) : ruleCatalog.getComponentRule(name);
  if (!rule) return undefined;
  return {
    kind,
    code,
    name,
    doc:
      kind === 'component'
        ? getMacleComponentDocUrl(name)
        : rule.url?.target || rule.url?.original || '',
  };
}

export function updateDiagnostics(
  document: vscode.TextDocument,
  collection: vscode.DiagnosticCollection
): void {
  if (!['vue', 'javascript', 'javascriptreact', 'typescript', 'typescriptreact'].includes(document.languageId)) {
    collection.delete(document.uri);
    return;
  }

  const text = document.getText();
  collection.delete(document.uri);
  const disabled = disabledLines(text);
  for (const block of scriptBlocks(document, text)) {
    scanScript(document, block, disabled, collection);
  }
  if (document.languageId === 'vue') scanComponents(document, text, disabled, collection);
}

function resolveIfndefMarkers(
  document: vscode.TextDocument,
  offset: number
): { openMarker: string; closeMarker: string } {
  const section =
    document.languageId === 'vue' ? vueSectionAt(document.getText(), offset) : undefined;
  if (section === 'template') {
    return { openMarker: '<!-- #ifndef MP-MACLE -->', closeMarker: '<!-- #endif -->' };
  }
  if (section === 'style') {
    return { openMarker: '/* #ifndef MP-MACLE */', closeMarker: '/* #endif */' };
  }
  return { openMarker: '// #ifndef MP-MACLE', closeMarker: '// #endif' };
}

function buildDiagnosticActions(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
  details: DiagnosticDetails
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];

  if (details.doc) {
    const openDocs = new vscode.CodeAction(
      `Open reference for ${details.name}`,
      vscode.CodeActionKind.QuickFix
    );
    openDocs.command = {
      command: 'vscode.open',
      title: 'Open reference',
      arguments: [vscode.Uri.parse(details.doc)],
    };
    openDocs.diagnostics = [diagnostic];
    actions.push(openDocs);
  }

  const firstLine = document.lineAt(diagnostic.range.start.line);
  const lastLine = document.lineAt(diagnostic.range.end.line);
  const original = document.getText(new vscode.Range(firstLine.range.start, lastLine.range.end));
  const indent = firstLine.text.match(/^\s*/)?.[0] ?? '';
  const { openMarker, closeMarker } = resolveIfndefMarkers(
    document,
    document.offsetAt(diagnostic.range.start)
  );
  const wrap = new vscode.CodeAction('Wrap in #ifndef MP-MACLE', vscode.CodeActionKind.QuickFix);
  wrap.diagnostics = [diagnostic];
  wrap.isPreferred = true;
  wrap.edit = new vscode.WorkspaceEdit();
  wrap.edit.replace(
    document.uri,
    new vscode.Range(firstLine.range.start, lastLine.range.end),
    `${indent}${openMarker}\n${original}\n${indent}${closeMarker}`
  );
  actions.push(wrap);
  return actions;
}

export function codeActionProvider(): vscode.CodeActionProvider {
  return {
    provideCodeActions(document, _range, context) {
      const actions: vscode.CodeAction[] = [];
      for (const diagnostic of context.diagnostics) {
        const details = getDiagnosticDetails(diagnostic);
        if (details) {
          actions.push(...buildDiagnosticActions(document, diagnostic, details));
        }
      }
      return actions;
    },
  };
}
