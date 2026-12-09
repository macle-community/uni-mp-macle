import * as vscode from 'vscode';
import { getMacleComponentDocUrl } from '../../../../src/core/rules/component-docs';
import { RuleCatalog } from '../../../../src/core/rules/rule-catalog';
import { apis, components } from '../../../../src/core/rules/rules';
import { disabledLines, scriptBlocksFromText, templateRanges } from './conditional-blocks';
import { scanScriptForFindings, type DiagnosticDetails } from './diagnostic-script';

export { codeActionProvider, getDiagnosticDetails } from './code-actions';
export { vueSectionAt } from './conditional-blocks';

const ruleCatalog = new RuleCatalog({ apis, components, globalconfig: {}, pageconfig: {} });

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

function scanTemplateRange(
  document: vscode.TextDocument,
  text: string,
  range: { start: number; end: number },
  disabled: Set<number>,
  collection: vscode.DiagnosticCollection
): void {
  const source = text
    .slice(range.start, range.end)
    .replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\r\n]/g, ' '));
  const expression = /<\s*([A-Za-z][\w.-]*)(?=[\s/>])/g;
  for (const match of source.matchAll(expression)) {
    if (!match[1]) continue;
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
    scanTemplateRange(document, text, range, disabled, collection);
  }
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
  for (const block of scriptBlocksFromText(text, document.languageId === 'vue')) {
    for (const finding of scanScriptForFindings(block.source, ruleCatalog)) {
      const start = document.positionAt(block.offset + finding.start);
      if (disabled.has(start.line)) continue;
      const end = document.positionAt(block.offset + finding.end);
      addDiagnostic(collection, document, new vscode.Range(start, end), finding.message, finding.details);
    }
  }
  if (document.languageId === 'vue') scanComponents(document, text, disabled, collection);
}
