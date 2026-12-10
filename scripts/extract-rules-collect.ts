import { isRecord, type JsonRecord } from './extract-rules-ast';

/**
 * Classification of the values evaluated out of the vm sandbox into the four rule tables.
 * Kept separate from `extract-rules.ts` so the CLI orchestration stays small.
 */

export type RuleTableName = 'apis' | 'components' | 'globalconfig' | 'pageconfig';

export type RuleTables = Pick<ClassifiedRules, RuleTableName>;

export interface ClassifiedRules {
  apis: Record<string, JsonRecord>;
  components: Record<string, JsonRecord>;
  globalconfig: Record<string, JsonRecord>;
  pageconfig: Record<string, JsonRecord>;
  /** WeChat-documented values that matched no category — a real regression. */
  unclassified: string[];
  /** WeChat-documented values that are known to be out of scope (WXML reference pages). */
  knownUnsupported: string[];
}

/** Matches the WeChat documentation domain this script extracts from. */
const WECHAT_DOC_HOST = /\/\/developers\.weixin\.qq\.com\/miniprogram\/(?:dev|reference)\//;

/** WeChat doc paths this extractor intentionally does not model (WXML structural tags). */
export function isKnownUnsupportedDocPath(url: string): boolean {
  return /\/dev\/reference\/wxml\/|\/dev\/api\/wxml\//.test(url);
}

function addRule(target: Record<string, JsonRecord>, name: string, value: unknown): void {
  if (isRecord(value)) target[name] = value;
}

function addByDocumentationUrl(tables: RuleTables, name: string, value: JsonRecord): boolean {
  const original = isRecord(value.url) ? value.url.original : undefined;
  if (typeof original !== 'string') return false;

  const cleanName = name.replace(/\$\d+$/, '');
  const target = categoryForUrl(original);
  if (!target) return false;
  addRule(tables[target], cleanName, value);
  return true;
}

/** Maps a WeChat documentation URL to the rule table it belongs in (or `undefined`). */
function categoryForUrl(original: string): RuleTableName | undefined {
  if (original.includes('/dev/api/')) return 'apis';
  if (original.includes('/dev/component/')) return 'components';
  if (original.includes('/configuration/app.html')) return 'globalconfig';
  if (original.includes('/configuration/page.html')) return 'pageconfig';
  return undefined;
}

/**
 * Files every sandbox value carrying a documentation URL into its rule table, and reports
 * values that point at WeChat docs but could not be filed.
 */
export function classifySandbox(sandbox: JsonRecord): ClassifiedRules {
  const tables = {
    apis: {} as Record<string, JsonRecord>,
    components: {} as Record<string, JsonRecord>,
    globalconfig: {} as Record<string, JsonRecord>,
    pageconfig: {} as Record<string, JsonRecord>,
    unclassified: [] as string[],
    knownUnsupported: [] as string[],
  };

  for (const [varName, value] of Object.entries(sandbox)) {
    if (!isRecord(value)) continue;
    const classified = classifyValue(tables, varName, value);

    // A value that points at WeChat's docs but files nowhere means the classification
    // logic no longer understands the source format — a silent rule loss otherwise.
    const url = isRecord(value.url) ? value.url.original : undefined;
    if (
      !classified &&
      typeof url === 'string' &&
      WECHAT_DOC_HOST.test(url) &&
      Object.prototype.hasOwnProperty.call(value, 'url')
    ) {
      if (isKnownUnsupportedDocPath(url)) tables.knownUnsupported.push(varName);
      else tables.unclassified.push(varName);
    }
  }

  return tables;
}

/** Files `value` and its nested records by documentation URL. Returns true when filed. */
function classifyValue(tables: RuleTables, name: string, value: JsonRecord): boolean {
  let classified = addByDocumentationUrl(tables, name, value);
  for (const [subKey, subValue] of Object.entries(value)) {
    if (isRecord(subValue) && addByDocumentationUrl(tables, subKey, subValue)) classified = true;
  }
  return classified;
}

export interface RenameMaps {
  apiRenameMap: Record<string, string>;
  paramRenameMap: Record<string, Record<string, string>>;
}

/** Derives the `wx.*` → `ma.*` rename maps from the classified API rules. */
export function buildRenameMaps(apis: Record<string, JsonRecord>): RenameMaps {
  const apiRenameMap: Record<string, string> = {};
  const paramRenameMap: Record<string, Record<string, string>> = {};

  for (const [apiName, rule] of Object.entries(apis)) {
    const body = isRecord(rule.body) ? rule.body : undefined;
    if (isRename(body)) apiRenameMap[apiName] = body.value;

    const renamed = renamedParams(body);
    if (renamed) paramRenameMap[apiName] = renamed;
  }

  return { apiRenameMap, paramRenameMap };
}

function isRename(body: JsonRecord | undefined): body is JsonRecord & { value: string } {
  return body?.type === 1 && typeof body.value === 'string';
}

/** Collects `{ prop: msg }` for an API body's renamed parameters, or `undefined` if none. */
function renamedParams(body: JsonRecord | undefined): Record<string, string> | undefined {
  const params = body && isRecord(body.params) ? body.params : undefined;
  const props = params && isRecord(params.props) ? params.props : undefined;
  if (!props) return undefined;

  const out: Record<string, string> = {};
  for (const [propKey, propValue] of Object.entries(props)) {
    if (!isRecord(propValue)) continue;
    if (propValue.type === 1 && typeof propValue.msg === 'string') {
      out[propKey] = propValue.msg;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
