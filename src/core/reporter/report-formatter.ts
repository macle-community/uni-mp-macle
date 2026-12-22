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
