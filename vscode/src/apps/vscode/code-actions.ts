import * as vscode from 'vscode';
import { getMacleComponentDocUrl } from '../../../../src/core/rules/component-docs';
import { RuleCatalog } from '../../../../src/core/rules/rule-catalog';
import { apis, components } from '../../../../src/core/rules/rules';
import { vueSectionAt } from './conditional-blocks';
import type { DiagnosticDetails } from './diagnostic-script';

const ruleCatalog = new RuleCatalog({ apis, components, globalconfig: {}, pageconfig: {} });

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
