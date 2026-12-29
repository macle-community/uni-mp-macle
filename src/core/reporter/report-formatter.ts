import { execFile } from 'node:child_process';
import * as path from 'path';
import type { Rule, TransformRecord } from '../domain/types';

/**
 * Frozen public report-schema discriminator for template transforms.
 *
 * This is deliberately spelled `templete` (not `template`) and must NOT be
 * "fixed": it is written verbatim into the public compatibility-report payload
 * consumed by external tooling, which already keys on this value. Renaming it
 * would break those consumers. Keep the spelling and value exactly as-is.
 */
export const TEMPLATE_TRANSFORM_TYPE = 'templete' as const;

export interface ReportComponent {
  name: string;
  attrs: string[];
  doc: string;
}

export interface TemplateTransform extends TransformRecord {
  type: typeof TEMPLATE_TRANSFORM_TYPE;
}

export interface ScriptTransform extends TransformRecord {
  type: 'jsModular';
  openData: unknown[];
}

export interface JsonTransform extends TransformRecord {
  type: 'jsonModular';
}

export interface StyleTransform extends TransformRecord {
  type: 'wxssModular';
}

export interface ReportSummary {
  modelAll: number;
  completely: number;
  partial: number;
  notsupport: number;
}

export function getRuleDoc(rule?: Rule, preferTarget = true): string {
  if (!rule?.url) return '';
  return (preferTarget ? rule.url.target || rule.url.original : rule.url.original || rule.url.target) || '';
}

export function buildReportSummary(transforms: Record<string, TransformRecord>): ReportSummary {
  const concept: ReportSummary = { modelAll: 0, completely: 0, partial: 0, notsupport: 0 };
  for (const item of Object.values(transforms)) {
    concept.modelAll++;
    if (item.status === 1) concept.completely++;
    else if (item.status === 2) concept.partial++;
    else concept.notsupport++;
  }
  return concept;
}

export function buildReportPayload(params: {
  transforms: Record<string, TransformRecord>;
  apisLineMap: Record<string, Record<string, number[]>>;
  projectName: string;
  entryDir: string;
  outDir: string;
  fileNum: number;
}): { payload: Record<string, unknown>; concept: ReportSummary } {
  const concept = buildReportSummary(params.transforms);
  return {
    concept,
    payload: {
      transforms: params.transforms,
      apisLineMap: params.apisLineMap,
      tableInfo: {
        项目名称: params.projectName || path.basename(params.entryDir),
        项目路径: params.entryDir,
        输出路径: params.outDir,
        文件数: String(params.fileNum),
      },
      opening: {},
      concept,
    },
  };
}

export function formatConsoleReportSummary(concept: ReportSummary): string {
  return `[Macle Report] Modules: ${concept.modelAll} | Supported: ${concept.completely} | Partial: ${concept.partial} | Unsupported: ${concept.notsupport}`;
}

export function openInBrowser(target: string): Promise<void> {
  return new Promise((resolve) => {
    let command = 'xdg-open';
    let args = [target];
    if (process.platform === 'darwin') {
      command = 'open';
    } else if (process.platform === 'win32') {
      command = 'cmd.exe';
      args = ['/d', '/c', 'start', '', target];
    }
    execFile(command, args, () => resolve());
  });
}

export function collectApiParamIssues(
  paramRules: NonNullable<NonNullable<Rule['body']>['params']>['props'] & object,
  usedProps?: string[]
): { unsupportedProps: string[]; diffProps: string[] } {
  const unsupportedProps: string[] = [];
  const diffProps: string[] = [];
  for (const [propKey, propRule] of Object.entries(paramRules)) {
    if (usedProps && !usedProps.includes(propKey)) continue;
    if (propRule.type === 0) unsupportedProps.push(propKey);
    else if (propRule.type === 4) diffProps.push(`${propKey}的默认值`);
    else if (propRule.type !== 7 && propRule.type !== 1) diffProps.push(propKey);
  }
  return { unsupportedProps, diffProps };
}

export function collectSjsCatchWarnings(rawCode: string): ReportComponent[] {
  const warnings: ReportComponent[] = [];
  const modules = new Set<string>();
  const uncommented = rawCode.replace(/<!--[\s\S]*?-->/g, '');
  for (const m of uncommented.matchAll(/<(?:wxs|sjs)\b[^>]*\bmodule=(["'])([^"']+)\1/gi)) {
    const name = m[2]?.trim();
    if (name) modules.add(name);
  }
  if (modules.size === 0) return warnings;

  for (const m of uncommented.matchAll(/\bcatch:?([a-zA-Z0-9_-]+)=(["'])\{\{([^}]+)\}\}\2/g)) {
    const eventName = m[1]?.toLowerCase() ?? '';
    const expr = m[3]?.trim() ?? '';
    for (const mod of modules) {
      if (expr.startsWith(`${mod}.`) || expr.startsWith(`${mod}[`) || expr.startsWith(`${mod}?.`)) {
        warnings.push({
          name: `catch:${eventName}`,
          attrs: [`SJS catch:${eventName} may be ignored in Macle simulator; prefer bind:${eventName}="{{${expr}}}"`],
          doc: '',
        });
        break;
      }
    }
  }
  return warnings;
}

const CANVAS_DIAGNOSTIC_RULES: ReadonlyArray<{ pattern: RegExp; name: string; message: string }> = [
  {
    pattern: /\b(?:getImageData|putImageData)\s*\(/,
    name: 'canvas:getImageData/putImageData',
    message: 'No pixel framebuffer in Macle DSL; use pre-baked PNGs or build-time processing.',
  },
  {
    pattern: /\bglobalCompositeOperation\b/,
    name: 'canvas:globalCompositeOperation',
    message: 'Blend modes are not supported; use translucent gradient sprites or SvgLayer.beginMask().',
  },
  {
    pattern: /\.toDataURL\s*\(\s*['"]image\/(?:png|jpeg|webp)['"]/,
    name: 'canvas:toDataURL(raster)',
    message: 'Only SVG vector export (toSvgDataUri()) is available on Macle DSL.',
  },
  {
    pattern: /\.getContext\s*\(\s*['"](?:webgl2?|experimental-webgl)['"]/,
    name: 'canvas:webgl',
    message: 'WebGL is not available in Macle DSL; use MacleWebGLFallback (<web-view>) on an allowlisted HTTPS domain.',
  },
];

export function collectCanvasDiagnostics(rawJs: string): ReportComponent[] {
  const warnings: ReportComponent[] = [];
  for (const rule of CANVAS_DIAGNOSTIC_RULES) {
    if (rule.pattern.test(rawJs)) {
      warnings.push({ name: rule.name, attrs: [rule.message], doc: '' });
    }
  }
  return warnings;
}
