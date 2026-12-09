import type { MacleReporter } from '../reporter/reporter';
import { transformJsToMacle } from '../transformers/script';
import { injectAppMassFixes, transformWxssToMass } from '../transformers/style';
import { transformWxmlToMaml } from '../transformers/template';

export interface BundleItem {
  type?: string;
  fileName?: string;
  source?: unknown;
  code?: string;
}

export interface AssetTransformContext {
  bundle: Record<string, BundleItem>;
  fileName: string;
  item: BundleItem;
  reporter: MacleReporter;
  rem2rpx?: boolean | number;
  es5?: boolean;
}

export interface AssetTransformer {
  readonly id: string;
  canTransform(fileName: string, item: BundleItem): boolean;
  transform(ctx: AssetTransformContext): void;
}

export function renameBundleAsset(
  bundle: Record<string, BundleItem>,
  oldName: string,
  newName: string,
  assetOrChunk: BundleItem,
  transformSource?: (raw: string) => string
): void {
  assetOrChunk.fileName = newName;
  if (transformSource && 'source' in assetOrChunk) {
    assetOrChunk.source = transformSource(String(assetOrChunk.source));
  }
  bundle[newName] = assetOrChunk;
  delete bundle[oldName];
}

export function transformProjectConfig(rawSource: string, es5Option?: boolean): string {
  try {
    const cfg: unknown = JSON.parse(rawSource);
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return rawSource;

    const projectConfig = cfg as Record<string, unknown>;
    const setting =
      projectConfig.setting && typeof projectConfig.setting === 'object'
        ? (projectConfig.setting as Record<string, unknown>)
        : {};

    if (typeof es5Option === 'boolean') {
      setting.es5 = es5Option;
      setting.es6 = !es5Option;
    } else {
      if (typeof setting.es6 !== 'boolean') setting.es6 = true;
      if (typeof setting.es5 !== 'boolean') setting.es5 = !setting.es6;
    }

    projectConfig.setting = setting;
    return JSON.stringify(projectConfig, null, 2);
  } catch {
    return rawSource;
  }
}

export function createDefaultAssetTransformers(): AssetTransformer[] {
  return [
    {
      id: 'wxml-to-maml',
      canTransform: (fileName, item) => fileName.endsWith('.wxml') && 'source' in item,
      transform: ({ bundle, fileName, item, reporter }) => {
        reporter.recordTemplate(fileName, String(item.source));
        renameBundleAsset(bundle, fileName, fileName.replace(/\.wxml$/, '.maml'), item, transformWxmlToMaml);
      },
    },
    {
      id: 'wxss-to-mass',
      canTransform: (fileName, item) => fileName.endsWith('.wxss') && 'source' in item,
      transform: ({ bundle, fileName, item, reporter, rem2rpx }) => {
        reporter.recordStyle(fileName);
        const isAppWxss = fileName === 'app.wxss';
        renameBundleAsset(bundle, fileName, fileName.replace(/\.wxss$/, '.mass'), item, (raw) => {
          const transformed = transformWxssToMass(raw, { rem2rpx });
          return isAppWxss ? injectAppMassFixes(transformed) : transformed;
        });
      },
    },
    {
      id: 'wxs-to-sjs',
      canTransform: (fileName) => fileName.endsWith('.wxs'),
      transform: ({ bundle, fileName, item }) => {
        renameBundleAsset(bundle, fileName, fileName.replace(/\.wxs$/, '.sjs'), item, (raw) =>
          raw.replace(/\.wxs(?=["'])/g, '.sjs')
        );
      },
    },
    {
      id: 'js-to-macle',
      canTransform: (fileName) => fileName.endsWith('.js'),
      transform: ({ fileName, item, reporter }) => {
        const rawJs = item.type === 'chunk' ? (item.code ?? '') : String(item.source);
        const { code, calledApis } = transformJsToMacle(rawJs, fileName);
        if (!fileName.includes('common/vendor.js')) reporter.recordScript(fileName, calledApis);
        if (item.type === 'chunk') item.code = code;
        else item.source = code;
      },
    },
    {
      id: 'project-config',
      canTransform: (fileName, item) => fileName === 'project.config.json' && 'source' in item,
      transform: ({ item, es5 }) => {
        item.source = transformProjectConfig(String(item.source), es5);
      },
    },
    {
      id: 'json-config',
      canTransform: (fileName, item) =>
        fileName !== 'project.config.json' && fileName.endsWith('.json') && 'source' in item,
      transform: ({ fileName, item, reporter }) => {
        const rawJson = String(item.source).replace(/"subpackages"\s*:/g, '"subPackages":');
        reporter.recordJson(fileName, rawJson);
        item.source = rawJson;
      },
    },
  ];
}

export class AssetPipeline {
  constructor(private readonly transformers: AssetTransformer[] = createDefaultAssetTransformers()) {}

  processBundle(
    bundle: Record<string, BundleItem>,
    reporter: MacleReporter,
    options: { rem2rpx?: boolean | number; es5?: boolean } = {}
  ): void {
    for (const [fileName, item] of Object.entries(bundle)) {
      const transformer = this.transformers.find((candidate) => candidate.canTransform(fileName, item));
      if (!transformer) continue;
      transformer.transform({
        bundle,
        fileName,
        item,
        reporter,
        rem2rpx: options.rem2rpx,
        es5: options.es5,
      });
    }
  }
}
