import * as vscode from 'vscode';
import {
  getMacleComponentDocUrl,
  MACLE_DOCUMENTED_COMPONENTS,
  MACLE_UI_LIBRARY_COMPONENTS,
  MACLE_UI_LIBRARY_INTRO_URL,
} from '../../../../src/core/rules/component-docs';
import { RuleCatalog } from '../../../../src/core/rules/rule-catalog';
import { components } from '../../../../src/core/rules/rules';
import { vueSectionAt } from './diagnostics';
import { mauiAttributes, scrollViewAttributes } from './maui-attributes';

const ruleCatalog = new RuleCatalog({ apis: {}, components, globalconfig: {}, pageconfig: {} });

const componentNames = Array.from(
  new Set([
    ...MACLE_DOCUMENTED_COMPONENTS,
    ...MACLE_UI_LIBRARY_COMPONENTS,
    ...Object.keys(components),
  ])
).sort();

function componentDocumentation(name: string): vscode.MarkdownString {
  const rule = ruleCatalog.getComponentRule(name);
  const markdown = new vscode.MarkdownString();
  if (name.startsWith('maui-')) {
    markdown.appendText(
      'MAUI UI library component. Copy the library dist files into the project and register the component in usingComponents.'
    );
    markdown.appendMarkdown(
      `\n\n[Setup guide](${MACLE_UI_LIBRARY_INTRO_URL}) · [Component docs](${getMacleComponentDocUrl(name)})`
    );
    return markdown;
  }
  if (rule?.name && typeof rule.name === 'string') {
    markdown.appendText(rule.name);
    markdown.appendMarkdown('\n\n');
  }
  if (rule?.status === 2) markdown.appendText('Not supported in Macle.');
  else if (rule?.status === 1) markdown.appendText('Partially supported in Macle.');
  else markdown.appendText('Macle component.');
  markdown.appendMarkdown(`\n\n[Open Macle component docs](${getMacleComponentDocUrl(name)})`);
  return markdown;
}

function componentStatusDetail(name: string): string {
  if (name.startsWith('maui-')) return 'MAUI UI library component (manual registration)';
  const status = ruleCatalog.getComponentRule(name)?.status;
  if (status === 2) return 'Unsupported in Macle';
  if (status === 1) return 'Partially supported in Macle';
  return 'Macle component';
}

function componentCompletionItems(
  position: vscode.Position,
  prefix: string
): vscode.CompletionItem[] {
  const start = position.character - prefix.length;
  const range = new vscode.Range(position.line, start, position.line, position.character);
  return componentNames
    .filter((name) => name.startsWith(prefix.toLowerCase()))
    .map((name) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Class);
      item.range = range;
      item.insertText = name;
      item.detail = componentStatusDetail(name);
      item.documentation = componentDocumentation(name);
      return item;
    });
}

function attributeCompletionItems(
  componentName: string,
  position: vscode.Position,
  prefix: string
): vscode.CompletionItem[] {
  const rule = ruleCatalog.getComponentRule(componentName);
  const mauiComponentAttributes = mauiAttributes[componentName] ?? {};
  const names = new Set([
    'id',
    'class',
    'style',
    'hidden',
    ...Object.keys(rule?.props ?? {}),
    ...Object.keys(mauiComponentAttributes),
  ]);
  if (componentName === 'scroll-view') {
    for (const name of Object.keys(scrollViewAttributes)) names.add(name);
  }
  const start = position.character - prefix.length;
  const range = new vscode.Range(position.line, start, position.line, position.character);

  return [...names]
    .filter((name) => name.startsWith(prefix))
    .map((name) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Property);
      item.range = range;
      item.insertText = name;
      const propRule = rule?.props?.[name];
      const description =
        scrollViewAttributes[name] ||
        mauiComponentAttributes[name] ||
        (typeof propRule?.desc === 'string' ? propRule.desc : undefined);
      const unsupported = propRule?.status === 2;
      item.detail = unsupported ? 'Not supported in Macle' : 'Component attribute';
      if (description || unsupported) {
        const markdown = new vscode.MarkdownString();
        if (description) markdown.appendText(description);
        if (unsupported) {
          if (description) markdown.appendMarkdown('\n\n');
          markdown.appendText('This attribute is not supported in Macle.');
        }
        markdown.appendMarkdown(`\n\n[Open Macle component docs](${getMacleComponentDocUrl(componentName)})`);
        item.documentation = markdown;
      }
      return item;
    });
}

export function componentCompletionProvider(): vscode.CompletionItemProvider {
  return {
    provideCompletionItems(document, position) {
      const text = document.getText();
      if (vueSectionAt(text, document.offsetAt(position)) !== 'template') return undefined;

      const before = document.lineAt(position.line).text.slice(0, position.character);
      const openIdx = before.lastIndexOf('<');
      if (openIdx === -1) return undefined;
      const insideTag = before.slice(openIdx + 1);
      if (insideTag.includes('>')) return undefined;

      const attrSplit = insideTag.match(/^([A-Za-z][\w-]*)\s([\s\S]*)$/);
      if (attrSplit?.[1]) {
        const componentName = attrSplit[1].toLowerCase();
        const rawTail = attrSplit[2] ?? '';
        const attributePrefix = rawTail.split(/[^A-Za-z0-9_-]/).pop() ?? '';
        return attributeCompletionItems(componentName, position, attributePrefix);
      }

      const tagMatch = insideTag.match(/^([A-Za-z][\w-]*)?$/);
      if (!tagMatch) return undefined;
      return componentCompletionItems(position, tagMatch[1] ?? '');
    },
  };
}
