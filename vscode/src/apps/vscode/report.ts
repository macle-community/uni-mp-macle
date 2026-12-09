import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';

import {
  renderReport,
  type ReportFinding,
} from './report-html';

interface ReportEntry {
  components?: Array<{ name?: string; attrs?: string[]; doc?: string }>;
}

interface ReportPayload {
  transforms?: Record<string, ReportEntry>;
  apisLineMap?: Record<string, Record<string, number[]>>;
}

function readReport(outputDir: string): ReportPayload | undefined {
  const dataPath = path.join(outputDir, 'macle-report', 'report', 'js', 'data.js');
  if (!fs.existsSync(dataPath)) return undefined;
  const source = fs.readFileSync(dataPath, 'utf8');
  const startPrefix = 'window.pageData';
  const endMarker = ';window.ideLan=';
  const startIdx = source.indexOf(startPrefix);
  const eqIdx = startIdx >= 0 ? source.indexOf('=', startIdx + startPrefix.length) : -1;
  const endIdx = eqIdx >= 0 ? source.indexOf(endMarker, eqIdx + 1) : -1;
  if (eqIdx === -1 || endIdx === -1) return undefined;
  const parsed: unknown = JSON.parse(source.slice(eqIdx + 1, endIdx).trim());
  return parsed !== null && typeof parsed === 'object' ? (parsed as ReportPayload) : undefined;
}

function buildReportFinding(
  fileName: string,
  component: NonNullable<NonNullable<ReportPayload['transforms']>[string]['components']>[number],
  payload: ReportPayload
): ReportFinding {
  const name = typeof component.name === 'string' ? component.name : 'Compatibility issue';
  const apiName = name.replace(/^wx\./, '');
  const lines = payload.apisLineMap?.[fileName]?.[apiName];
  const attrs = Array.isArray(component.attrs)
    ? component.attrs.filter((value): value is string => typeof value === 'string')
    : [];
  return {
    fileName,
    name,
    details: attrs.join(', ') || 'Compatibility issue',
    doc: typeof component.doc === 'string' ? component.doc : '',
    line: Array.isArray(lines) && typeof lines[0] === 'number' ? lines[0] : undefined,
    kind: name.startsWith('wx.') ? 'api' : 'component',
  };
}

function getFindings(payload: ReportPayload): ReportFinding[] {
  const findings: ReportFinding[] = [];
  for (const [fileName, entry] of Object.entries(payload.transforms ?? {})) {
    if (!entry || typeof entry !== 'object' || !Array.isArray(entry.components)) continue;
    for (const component of entry.components) {
      if (component && typeof component === 'object') {
        findings.push(buildReportFinding(fileName, component, payload));
      }
    }
  }
  return findings;
}

function isWithinProject(projectRoot: string, filePath: string): boolean {
  const relative = path.relative(projectRoot, filePath);
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
}

function sourceMapPosition(
  outputDir: string,
  projectRoot: string,
  fileName: string,
  generatedLine: number
): { filePath: string; line: number } | undefined {
  const compiledPath = path.resolve(outputDir, fileName);
  if (!isWithinProject(outputDir, compiledPath)) return undefined;
  const mapPath = `${compiledPath}.map`;
  if (!fs.existsSync(mapPath)) return undefined;

  try {
    const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
    const trace = new TraceMap(map, mapPath);
    const original = originalPositionFor(trace, { line: generatedLine, column: 0 });
    if (!original.source || original.line === null) return undefined;

    const rawSource = original.source.replace(/^file:\/\//, '').replace(/^(?:webpack|vite):\/\//, '');
    const candidates = [
      path.resolve(path.dirname(mapPath), map.sourceRoot ?? '', rawSource),
      path.resolve(projectRoot, rawSource.replace(/^[/\\]+/, '')),
      path.resolve(path.dirname(mapPath), rawSource.replace(/^[/\\]+/, '')),
    ];
    const filePath = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    if (filePath) return { filePath, line: original.line - 1 };
  } catch {
    return undefined;
  }
  return undefined;
}

function findComponentSource(
  projectRoot: string,
  outputDir: string,
  fileName: string,
  componentName: string
): { filePath: string; line: number } | undefined {
  const relativeVue = fileName.replace(/\.maml$/, '.vue');
  const candidates = [
    path.resolve(projectRoot, relativeVue),
    path.resolve(projectRoot, 'src', relativeVue),
  ];
  for (const filePath of candidates) {
    if (!isWithinProject(projectRoot, filePath) || !fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    const line = lines.findIndex((source) =>
      new RegExp(`<\\s*${componentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s/>])`, 'i').test(source)
    );
    if (line >= 0) return { filePath, line };
  }
  return sourceMapPosition(outputDir, projectRoot, fileName, 1);
}

function resolveFindingPosition(
  finding: ReportFinding,
  projectRoot: string,
  outputDir: string
): { filePath: string; line: number } | undefined {
  if (finding.kind === 'component') {
    return findComponentSource(projectRoot, outputDir, finding.fileName, finding.name);
  }

  if (typeof finding.line === 'number') {
    const mapped = sourceMapPosition(outputDir, projectRoot, finding.fileName, finding.line);
    if (mapped) return mapped;
  }

  const compiledPath = path.resolve(outputDir, finding.fileName);
  if (isWithinProject(outputDir, compiledPath) && fs.existsSync(compiledPath)) {
    return { filePath: compiledPath, line: Math.max(0, (finding.line ?? 1) - 1) };
  }
  return undefined;
}

export async function openCompatibilityReport(
  context: vscode.ExtensionContext,
  projectRoot: string,
  outputDir: string
): Promise<void> {
  let payload: ReportPayload | undefined;
  try {
    payload = readReport(outputDir);
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not read the Macle report: ${String(error)}`);
    return;
  }
  if (!payload) {
    void vscode.window.showInformationMessage(
      'No Macle compatibility report found. Build the project first.'
    );
    return;
  }

  const findings = getFindings(payload);
  const panel = vscode.window.createWebviewPanel(
    'macleCompatibilityReport',
    'Macle Compatibility Report',
    vscode.ViewColumn.One,
    { enableScripts: true, localResourceRoots: [context.extensionUri] }
  );
  const nonce = randomBytes(24).toString('base64');
  panel.webview.html = renderReport(findings, nonce);
  panel.webview.onDidReceiveMessage(async (message: unknown) => {
    if (
      message === null ||
      typeof message !== 'object' ||
      (message as { type?: unknown }).type !== 'open' ||
      !Number.isInteger((message as { index?: unknown }).index)
    ) {
      return;
    }
    const finding = findings[(message as { index: number }).index];
    if (!finding) return;
    const location = resolveFindingPosition(finding, projectRoot, outputDir);
    if (!location) {
      void vscode.window.showWarningMessage(`Could not map ${finding.fileName} to a source file.`);
      return;
    }
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(location.filePath));
    const editor = await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    const position = new vscode.Position(Math.min(location.line, document.lineCount - 1), 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  });
}
