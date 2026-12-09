import fs = require('fs');
import path = require('path');
import fsExtra = require('@macle/fs-extra');
import open = require('@macle/open');
import { Parser } from 'htmlparser2';
import { getMacleComponentDocUrl } from './component-docs';
import type { CalledApis, Rule, RuleSet, TransformRecord } from './types';

interface ReporterOptions {
  isAutoOpenReport?: boolean;
  lan?: string;
  /** `undefined` is accepted explicitly: the plugin forwards its optional option verbatim. */
  viewTemplateDir?: string | undefined;
}

interface ReportComponent {
  name: string;
  attrs: string[];
  doc: string;
}

interface TemplateTransform extends TransformRecord {
  type: 'templete';
}

interface ScriptTransform extends TransformRecord {
  type: 'jsModular';
  openData: unknown[];
}

interface JsonTransform extends TransformRecord {
  type: 'jsonModular';
}

interface StyleTransform extends TransformRecord {
  type: 'wxssModular';
}

interface ReportSummary {
  modelAll: number;
  completely: number;
  partial: number;
  notsupport: number;
}

/**
 * Report record status codes (1 = fully supported, 2 = partially supported, 3 = unsupported).
 *
 * CONTRACT: these values are written into `macle-report/report/js/data.js` and consumed by the
 * vendor HTML viewer (`@macle/convertor` dist/view). They are different from the *compatibility
 * rule* statuses in rules.ts (0 = supported, 1 = partial, 2 = unsupported) — never mix the two
 * domains. Values are frozen; see docs/refactor/phase1/CODEBASE-MAP.md.
 */
const REPORT_STATUS_FULLY_SUPPORTED = 1;
const REPORT_STATUS_PARTIALLY_SUPPORTED = 2;
const REPORT_STATUS_UNSUPPORTED = 3;

/**
 * Record type discriminators. CONTRACT: the `templete` spelling is load-bearing — the vendor
 * viewer matches on it; renaming it breaks the report UI.
 */
const TYPE_TEMPLATE = 'templete' as const;
const TYPE_SCRIPT = 'jsModular' as const;
const TYPE_JSON = 'jsonModular' as const;
const TYPE_STYLE = 'wxssModular' as const;

/**
 * Compatibility-rule statuses (src/rules.ts).
 *
 * These belong to the *rule* domain: 0 = supported (never tested for here — a supported rule
 * produces no finding), 1 = partially supported / differs, 2 = unsupported. They are NOT the
 * report record statuses above (REPORT_STATUS_*), which use a different scale. Values are frozen
 * by the generated rules table.
 */
const RULE_STATUS_PARTIAL = 1;
const RULE_STATUS_UNSUPPORTED = 2;

/**
 * Legacy top-level rule type that needs no compatibility evaluation (config entries of this type
 * are listed without findings).
 */
const RULE_TYPE_SKIPPED = 7;

/** API `body.type`: the API exists on Macle under a different name (`body.value`). */
const API_BODY_TYPE_RENAMED = 1;

/** Parameter difference kinds (`body.params.props[name].type`). */
const PARAM_TYPE_UNSUPPORTED = 0;
const PARAM_TYPE_RENAMED = 1;
const PARAM_TYPE_DEFAULT_DIFFERS = 4;
const PARAM_TYPE_IGNORED = 7;

const UNI_RUNTIME_APIS = new Set([
  'createApp',
  'createPage',
  'createComponent',
  'createPluginApp',
  'createSubpackageApp',
  'createIndependentSubpackageApp',
]);

function getRuleDoc(rule?: Rule, preferTarget = true): string {
  if (!rule?.url) return '';
  return (
    (preferTarget ? rule.url.target || rule.url.original : rule.url.original || rule.url.target) ||
    ''
  );
}

class MacleReporter {
  private readonly rules: RuleSet;
  private readonly isAutoOpen: boolean;
  private readonly lan: string;
  private readonly viewTemplateDir: string;
  private hasOpenedBrowser = false;
  private transforms: Record<string, TransformRecord> = {};
  private apisLineMap: Record<string, Record<string, number[]>> = {};
  private fileNum = 0;
  private projectName = '';

  constructor(configRules: RuleSet, options: ReporterOptions = {}) {
    this.rules = configRules;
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
    const result: TemplateTransform = {
      type: TYPE_TEMPLATE,
      status: REPORT_STATUS_FULLY_SUPPORTED,
      components: [],
    };
    const compRules = this.rules.components || {};

    const parser = new Parser(
      {
        onopentag: (tagName, attrs) => {
          const rule = compRules[tagName];
          if (!rule) return;

          const compEntry: ReportComponent = {
            name: tagName,
            attrs: [],
            doc: getMacleComponentDocUrl(tagName),
          };

          if (rule.status === RULE_STATUS_UNSUPPORTED) {
            result.status = REPORT_STATUS_UNSUPPORTED;
            compEntry.attrs = ['不支持此组件'];
          } else {
            const propRules = rule.props || {};
            for (const attrKey of Object.keys(attrs)) {
              if (propRules[attrKey]?.status === RULE_STATUS_UNSUPPORTED) {
                if (result.status !== REPORT_STATUS_UNSUPPORTED)
                  result.status = REPORT_STATUS_PARTIALLY_SUPPORTED;
                compEntry.attrs.push(attrKey);
              }
            }
          }

          if (compEntry.attrs.length > 0) {
            const existing = result.components.find((component) => component.name === tagName);
            if (existing) {
              existing.attrs = [...new Set([...existing.attrs, ...compEntry.attrs])];
            } else {
              result.components.push(compEntry);
            }
          }
        },
      },
      { decodeEntities: false, xmlMode: true },
    );

    parser.write(rawCode);
    parser.end();
    this.transforms[fileName] = result;
  }

  recordScript(fileName: string, calledApis: CalledApis = {}): void {
    this.fileNum++;
    const result: ScriptTransform = {
      type: TYPE_SCRIPT,
      status: REPORT_STATUS_FULLY_SUPPORTED,
      openData: [],
      components: [],
    };
    const apiRules = this.rules.apis || {};

    for (const [apiName, callInfo] of Object.entries(calledApis)) {
      if (UNI_RUNTIME_APIS.has(apiName)) continue;

      if (callInfo.lines?.length) {
        this.apisLineMap[fileName] = this.apisLineMap[fileName] || {};
        this.apisLineMap[fileName][apiName] = callInfo.lines;
      }

      const rule = apiRules[apiName];
      const entry: ReportComponent = { name: `wx.${apiName}`, attrs: [], doc: getRuleDoc(rule) };

      if (!rule || rule.status === RULE_STATUS_UNSUPPORTED) {
        result.status = REPORT_STATUS_UNSUPPORTED;
        entry.attrs = ['不支持'];
        result.components.push(entry);
        continue;
      }

      if (rule.status === RULE_STATUS_PARTIAL && rule.body) {
        const { body } = rule;
        if (body.type === API_BODY_TYPE_RENAMED) {
          entry.attrs.push(`命名差异: wx.${apiName} => ma.${body.value}`);
        }

        const paramRules = body.params?.props || {};
        const unsupportedProps: string[] = [];
        const diffProps: string[] = [];

        for (const [propKey, propRule] of Object.entries(paramRules)) {
          const wasUsed = !callInfo.props || callInfo.props.includes(propKey);
          if (!wasUsed) continue;

          if (propRule.type === PARAM_TYPE_UNSUPPORTED) unsupportedProps.push(propKey);
          else if (propRule.type === PARAM_TYPE_DEFAULT_DIFFERS)
            diffProps.push(`${propKey}的默认值`);
          else if (propRule.type !== PARAM_TYPE_IGNORED && propRule.type !== PARAM_TYPE_RENAMED)
            diffProps.push(propKey);
        }

        if (unsupportedProps.length > 0) {
          entry.attrs.push(`不支持参数${unsupportedProps.join('、')}`);
        }
        if (diffProps.length > 0) {
          entry.attrs.push(`参数${diffProps.join('、')} 存在差异`);
        }

        if (entry.attrs.length > 0) {
          result.components.push(entry);
          if (result.status !== REPORT_STATUS_UNSUPPORTED)
            result.status = REPORT_STATUS_PARTIALLY_SUPPORTED;
        }
      }
    }

    this.transforms[fileName] = result;
  }

  recordJson(fileName: string, rawJson: string): void {
    this.fileNum++;
    const result: JsonTransform = {
      type: TYPE_JSON,
      status: REPORT_STATUS_FULLY_SUPPORTED,
      components: [],
    };

    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this.transforms[fileName] = result;
        return;
      }
      const data = parsed as Record<string, unknown>;

      if (fileName === 'app.json' && typeof data.window === 'object' && data.window !== null) {
        const title = (data.window as Record<string, unknown>).navigationBarTitleText;
        if (typeof title === 'string') this.projectName = title;
      }

      const isPageJson = fileName.includes('pages/');
      const ruleSet = isPageJson ? this.rules.pageconfig || {} : this.rules.globalconfig || {};

      for (const key of Object.keys(data)) {
        const rule = ruleSet[key];
        if (!rule || rule.type === RULE_TYPE_SKIPPED) continue;

        const entry: ReportComponent = {
          name: key,
          attrs: [],
          doc: getRuleDoc(rule, false),
        };

        if (rule.status === RULE_STATUS_UNSUPPORTED) {
          entry.attrs = ['属性不支持'];
          result.components.push(entry);
        } else if (
          rule.status === RULE_STATUS_PARTIAL &&
          rule.props &&
          typeof data[key] === 'object' &&
          data[key] !== null
        ) {
          for (const subProp of Object.keys(data[key])) {
            if (rule.props[subProp]?.status === RULE_STATUS_UNSUPPORTED) entry.attrs.push(subProp);
          }
          if (entry.attrs.length > 0) result.components.push(entry);
        }
      }

      if (result.components.length > 0) result.status = REPORT_STATUS_PARTIALLY_SUPPORTED;
      const totalKeys = Object.keys(data).length;
      if (totalKeys > 0 && totalKeys === result.components.length)
        result.status = REPORT_STATUS_UNSUPPORTED;
    } catch {
      // Invalid JSON is represented as an unflagged report entry, matching prior behavior.
    }

    this.transforms[fileName] = result;
  }

  recordStyle(fileName: string): void {
    this.fileNum++;
    this.transforms[fileName] = {
      type: TYPE_STYLE,
      status: REPORT_STATUS_FULLY_SUPPORTED,
      components: [],
    } satisfies StyleTransform;
  }

  async writeReport(entryDir: string, outDir: string): Promise<void> {
    const concept: ReportSummary = { modelAll: 0, completely: 0, partial: 0, notsupport: 0 };

    for (const item of Object.values(this.transforms)) {
      concept.modelAll++;
      if (item.status === REPORT_STATUS_FULLY_SUPPORTED) concept.completely++;
      else if (item.status === REPORT_STATUS_PARTIALLY_SUPPORTED) concept.partial++;
      else concept.notsupport++;
    }

    /**
     * CONTRACT: the `window.pageData` payload shape (transforms / apisLineMap / tableInfo /
     * opening / concept) and the `window.ideLan` global are consumed by the vendor report viewer;
     * keys — including the Chinese tableInfo keys — are frozen.
     */
    const reportPayload = {
      transforms: this.transforms,
      apisLineMap: this.apisLineMap,
      tableInfo: {
        项目名称: this.projectName || path.basename(entryDir),
        项目路径: entryDir,
        输出路径: outDir,
        文件数: String(this.fileNum),
      },
      opening: {},
      concept,
    };

    const reportRoot = path.join(outDir, 'macle-report', 'report');
    const jsDir = path.join(reportRoot, 'js');
    fsExtra.ensureDirSync(jsDir);

    if (fs.existsSync(this.viewTemplateDir)) {
      fsExtra.copySync(this.viewTemplateDir, reportRoot);
    }

    const dataJsPath = path.join(jsDir, 'data.js');
    const dataJsContent = `window.pageData = ${JSON.stringify(reportPayload)};window.ideLan="${this.lan}";`;
    fs.writeFileSync(dataJsPath, dataJsContent, 'utf8');

    console.log(
      `[Macle Report] Modules: ${concept.modelAll} | Supported: ${concept.completely} | Partial: ${concept.partial} | Unsupported: ${concept.notsupport}`,
    );

    const indexHtmlPath = path.join(reportRoot, 'index.html');
    if (this.isAutoOpen && !this.hasOpenedBrowser && fs.existsSync(indexHtmlPath)) {
      this.hasOpenedBrowser = true;
      await open(indexHtmlPath);
    }
  }
}

export { MacleReporter };
