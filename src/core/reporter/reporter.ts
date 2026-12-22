import * as fs from 'fs';
import * as path from 'path';
import * as fsExtra from '@macle/fs-extra';
import open from '@macle/open';
import { Parser } from 'htmlparser2';
import { getMacleComponentDocUrl } from '../rules/component-docs';
import { RuleCatalog } from '../rules/rule-catalog';
import type { CalledApis, Rule, RuleSet, TransformRecord } from '../domain/types';
import {
  buildReportPayload,
  formatConsoleReportSummary,
  getRuleDoc,
  TEMPLATE_TRANSFORM_TYPE,
  type JsonTransform,
  type ReportComponent,
  type ScriptTransform,
  type StyleTransform,
  type TemplateTransform,
} from './report-formatter';

interface ReporterOptions {
  isAutoOpenReport?: boolean;
  lan?: string;
  viewTemplateDir?: string;
}

const UNI_RUNTIME_APIS = new Set([
  'createApp',
  'createPage',
  'createComponent',
  'createPluginApp',
  'createSubpackageApp',
  'createIndependentSubpackageApp',
]);

/**
 * Escapes a JSON string so it can be embedded safely inside an inline `<script>` / `.js`
 * payload: prevents `</script>` breakouts and neutralizes JS line/paragraph separators
 * (U+2028/U+2029) that are valid in JSON but illegal in older JS string literals.
 */
function sanitizeForInlineScript(json: string): string {
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

class MacleReporter {
  private readonly catalog: RuleCatalog;
  private readonly isAutoOpen: boolean;
  private readonly lan: string;
  private readonly viewTemplateDir: string;
  private hasOpenedBrowser = false;
  private transforms: Record<string, TransformRecord> = {};
  private apisLineMap: Record<string, Record<string, number[]>> = {};
  private fileNum = 0;
  private projectName = '';

  constructor(configRules: RuleSet, options: ReporterOptions = {}) {
    this.catalog = new RuleCatalog(configRules);
    this.isAutoOpen = options.isAutoOpenReport ?? true;
    this.lan = options.lan || 'zh';
    this.viewTemplateDir =
      options.viewTemplateDir ||
      path.resolve(process.cwd(), 'node_modules/@macle/convertor/dist/view');
    this.reset();
  }

  reset(): void {
    this.transforms = {};
    this.apisLineMap = {};
    this.fileNum = 0;
    this.projectName = '';
  }

  recordTemplate(fileName: string, rawCode: string): void {
    this.fileNum++;
    const result: TemplateTransform = { type: TEMPLATE_TRANSFORM_TYPE, status: 1, components: [] };

    const parser = new Parser(
      {
        onopentag: (tagName, attrs) => {
          this.evaluateComponentTag(tagName, attrs, this.catalog.getComponentRule(tagName), result);
        },
      },
      { decodeEntities: false, xmlMode: true }
    );

    parser.write(rawCode);
    parser.end();
    this.transforms[fileName] = result;
  }

  private evaluateComponentTag(
    tagName: string,
    attrs: Record<string, string>,
    rule: Rule | undefined,
    result: TemplateTransform
  ): void {
    if (!rule) return;

    const compEntry: ReportComponent = {
      name: tagName,
      attrs: [],
      doc: getMacleComponentDocUrl(tagName),
    };

    if (rule.status === 2) {
      result.status = 3;
      compEntry.attrs = ['不支持此组件'];
    } else {
      const propRules = rule.props || {};
      for (const attrKey of Object.keys(attrs)) {
        if (propRules[attrKey]?.status !== 2) continue;
        if (result.status !== 3) result.status = 2;
        compEntry.attrs.push(attrKey);
      }
    }

    if (compEntry.attrs.length === 0) return;
    const existing = result.components.find((component) => component.name === tagName);
    if (existing) {
      existing.attrs = [...new Set([...existing.attrs, ...compEntry.attrs])];
    } else {
      result.components.push(compEntry);
    }
  }

  recordScript(fileName: string, calledApis: CalledApis = {}, transformError?: string): void {
    this.fileNum++;
    const result: ScriptTransform = { type: 'jsModular', status: 1, openData: [], components: [] };

    if (transformError) {
      // A Babel failure means the file was emitted untransformed; record it as an
      // unsupported finding so the report doesn't claim the module is fine.
      result.status = 3;
      result.components.push({ name: fileName, attrs: [`Babel 转换失败: ${transformError}`], doc: '' });
    }

    for (const [apiName, callInfo] of Object.entries(calledApis)) {
      if (UNI_RUNTIME_APIS.has(apiName)) continue;

      if (callInfo.lines?.length) {
        this.apisLineMap[fileName] = this.apisLineMap[fileName] || {};
        this.apisLineMap[fileName][apiName] = callInfo.lines;
      }

      this.evaluateApiCall(apiName, callInfo, this.catalog.getApiRule(apiName), result);
    }

    this.transforms[fileName] = result;
  }

  private evaluateApiCall(
    apiName: string,
    callInfo: CalledApis[string],
    rule: Rule | undefined,
    result: ScriptTransform
  ): void {
    const entry: ReportComponent = { name: `wx.${apiName}`, attrs: [], doc: getRuleDoc(rule) };

    if (!rule || rule.status === 2) {
      result.status = 3;
      entry.attrs = ['不支持'];
      result.components.push(entry);
      return;
    }

    if (rule.status !== 1 || !rule.body) return;

    const { body } = rule;
    if (body.type === 1) {
      entry.attrs.push(`命名差异: wx.${apiName} => ma.${body.value}`);
    }

    const { unsupportedProps, diffProps } = this.collectApiParamIssues(body.params?.props || {}, callInfo.props);
    if (unsupportedProps.length > 0) {
      entry.attrs.push(`不支持参数${unsupportedProps.join('、')}`);
    }
    if (diffProps.length > 0) {
      entry.attrs.push(`参数${diffProps.join('、')} 存在差异`);
    }

    if (entry.attrs.length > 0) {
      result.components.push(entry);
      if (result.status !== 3) result.status = 2;
    }
  }

  private collectApiParamIssues(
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

  recordJson(fileName: string, rawJson: string): void {
    this.fileNum++;
    const result: JsonTransform = { type: 'jsonModular', status: 1, components: [] };

    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this.transforms[fileName] = result;
        return;
      }
      const data = parsed as Record<string, unknown>;
      this.captureProjectName(fileName, data);

      const isPageJson = fileName.includes('pages/');
      for (const key of Object.keys(data)) {
        this.evaluateJsonKey(key, data[key], this.catalog.getConfigRule(isPageJson, key), result);
      }

      if (result.components.length > 0) result.status = 2;
      const totalKeys = Object.keys(data).length;
      if (totalKeys > 0 && totalKeys === result.components.length) result.status = 3;
    } catch {
      // Invalid JSON cannot be validated. Record it as unsupported (status 3) rather than
      // leaving it at the default status 1 ("fully supported"), which would mislead the report.
      result.status = 3;
      result.components = [{ name: fileName, attrs: ['JSON 解析失败'], doc: '' }];
    }

    this.transforms[fileName] = result;
  }

  private captureProjectName(fileName: string, data: Record<string, unknown>): void {
    if (fileName !== 'app.json' || typeof data.window !== 'object' || data.window === null) return;
    const title = (data.window as Record<string, unknown>).navigationBarTitleText;
    if (typeof title === 'string') this.projectName = title;
  }

  private evaluateJsonKey(
    key: string,
    value: unknown,
    rule: Rule | undefined,
    result: JsonTransform
  ): void {
    if (!rule || rule.type === 7) return;
    const entry: ReportComponent = { name: key, attrs: [], doc: getRuleDoc(rule, false) };

    if (rule.status === 2) {
      entry.attrs = ['属性不支持'];
      result.components.push(entry);
      return;
    }

    if (rule.status === 1 && rule.props && typeof value === 'object' && value !== null) {
      for (const subProp of Object.keys(value)) {
        if (rule.props[subProp]?.status === 2) entry.attrs.push(subProp);
      }
      if (entry.attrs.length > 0) result.components.push(entry);
    }
  }

  recordStyle(fileName: string): void {
    this.fileNum++;
    this.transforms[fileName] = { type: 'wxssModular', status: 1, components: [] } satisfies StyleTransform;
  }

  async writeReport(entryDir: string, outDir: string): Promise<void> {
    const { payload: reportPayload, concept } = buildReportPayload({
      transforms: this.transforms,
      apisLineMap: this.apisLineMap,
      projectName: this.projectName,
      entryDir,
      outDir,
      fileNum: this.fileNum,
    });

    const reportRoot = path.join(outDir, 'macle-report', 'report');
    const jsDir = path.join(reportRoot, 'js');
    fsExtra.ensureDirSync(jsDir);

    if (fs.existsSync(this.viewTemplateDir)) {
      fsExtra.copySync(this.viewTemplateDir, reportRoot);
    }

    const dataJsPath = path.join(jsDir, 'data.js');
    const dataJsContent = `window.pageData = ${sanitizeForInlineScript(JSON.stringify(reportPayload))};window.ideLan=${sanitizeForInlineScript(JSON.stringify(this.lan))};`;
    fs.writeFileSync(dataJsPath, dataJsContent, 'utf8');

    console.log(formatConsoleReportSummary(concept));

    const indexHtmlPath = path.join(reportRoot, 'index.html');
    if (this.isAutoOpen && !this.hasOpenedBrowser && fs.existsSync(indexHtmlPath)) {
      this.hasOpenedBrowser = true;
      await open(indexHtmlPath);
    }
  }
}

export { MacleReporter };
