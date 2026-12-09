import * as fs from 'fs';
import * as path from 'path';
import * as fsExtra from '@macle/fs-extra';
import { transformWxmlToMaml } from './transformers/template';
import { injectAppMassFixes, transformWxssToMass } from './transformers/style';
import { transformJsToMacle } from './transformers/script';
import { MacleReporter } from './reporter';
import { apis, components, globalconfig, pageconfig } from './rules';
import { uniMacleH5Plugin, type MacleH5PluginOptions } from './h5';
import type { RuleSet } from './types';

interface MacleVitePlugin {
  name: string;
  enforce?: 'pre' | 'post';
  [key: string]: unknown;
}

interface MaclePluginOptions {
  es5?: boolean;
  forceMacleOutDir?: boolean;
  h5?: MacleH5PluginOptions;
  isAutoOpenReport?: boolean;
  lan?: string;
  rem2rpx?: boolean | number;
  sourceMaps?: boolean;
  viewTemplateDir?: string;
}

const macleRules: RuleSet = { apis, components, globalconfig, pageconfig };

function resolveMacleOutDir(forceMacleOutDir = false): string {
  if (process.env.UNI_CUSTOM_PLATFORM === 'mp-macle' || forceMacleOutDir) {
    const mode = process.env.NODE_ENV === 'production' ? 'build' : 'dev';
    const targetDir = process.env.UNI_OUTPUT_DIR
      ? process.env.UNI_OUTPUT_DIR.replace(/mp-weixin([\\/]?)$/, 'mp-macle$1')
      : path.resolve(process.cwd(), `dist/${mode}/mp-macle`);

    process.env.UNI_OUTPUT_DIR = targetDir;
    return targetDir;
  }
  return '';
}

function transformProjectConfig(rawSource: string, es5Option?: boolean): string {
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

const STATIC_DIR = 'static';

function moveLeakedWeixinFiles(entryDir: string, resolvedOutDir: string): void {
  const leakedWeixinDir = resolvedOutDir.replace(/mp-macle([\\/]?)$/, 'mp-weixin$1');
  if (leakedWeixinDir === resolvedOutDir) return;

  const leakedStaticDir = path.join(leakedWeixinDir, STATIC_DIR);
  const targetStaticDir = path.join(resolvedOutDir, STATIC_DIR);

  if (fs.existsSync(leakedStaticDir)) {
    fsExtra.copySync(leakedStaticDir, targetStaticDir, { overwrite: true });
    fsExtra.removeSync(leakedStaticDir);
  }

  if (fs.existsSync(leakedWeixinDir)) {
    for (const entry of fs.readdirSync(leakedWeixinDir)) {
      const srcEntry = path.join(leakedWeixinDir, entry);
      const destEntry = path.join(resolvedOutDir, entry);
      fsExtra.copySync(srcEntry, destEntry, { overwrite: false });
      fsExtra.removeSync(srcEntry);
    }
    if (fs.readdirSync(leakedWeixinDir).length === 0) {
      fs.rmdirSync(leakedWeixinDir);
    }
  }

  const srcStaticDir = path.join(entryDir, STATIC_DIR);
  if (!fs.existsSync(targetStaticDir) && fs.existsSync(srcStaticDir)) {
    fsExtra.copySync(srcStaticDir, targetStaticDir, { overwrite: true });
  }
}

interface BundleItem {
  type?: string;
  fileName?: string;
  source?: unknown;
  code?: string;
}

function renameBundleAsset(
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

function transformStyleBundleItem(
  bundle: Record<string, BundleItem>,
  fileName: string,
  assetOrChunk: BundleItem,
  reporter: MacleReporter,
  rem2rpx: boolean | number | undefined
): void {
  reporter.recordStyle(fileName);
  const isAppWxss = fileName === 'app.wxss';
  renameBundleAsset(bundle, fileName, fileName.replace(/\.wxss$/, '.mass'), assetOrChunk, (raw) => {
    const transformed = transformWxssToMass(raw, { rem2rpx });
    return isAppWxss ? injectAppMassFixes(transformed) : transformed;
  });
}

function transformJsBundleItem(
  fileName: string,
  assetOrChunk: BundleItem,
  reporter: MacleReporter
): void {
  const rawJs = assetOrChunk.type === 'chunk' ? (assetOrChunk.code ?? '') : String(assetOrChunk.source);
  const { code, calledApis } = transformJsToMacle(rawJs, fileName);
  if (!fileName.includes('common/vendor.js')) reporter.recordScript(fileName, calledApis);
  if (assetOrChunk.type === 'chunk') assetOrChunk.code = code;
  else assetOrChunk.source = code;
}

function processBundleEntry(
  bundle: Record<string, BundleItem>,
  fileName: string,
  assetOrChunk: BundleItem,
  reporter: MacleReporter,
  userOptions: MaclePluginOptions
): void {
  if (fileName.endsWith('.wxml') && 'source' in assetOrChunk) {
    reporter.recordTemplate(fileName, String(assetOrChunk.source));
    renameBundleAsset(bundle, fileName, fileName.replace(/\.wxml$/, '.maml'), assetOrChunk, transformWxmlToMaml);
    return;
  }
  if (fileName.endsWith('.wxss') && 'source' in assetOrChunk) {
    transformStyleBundleItem(bundle, fileName, assetOrChunk, reporter, userOptions.rem2rpx);
    return;
  }
  if (fileName.endsWith('.wxs')) {
    renameBundleAsset(bundle, fileName, fileName.replace(/\.wxs$/, '.sjs'), assetOrChunk, (raw) =>
      raw.replace(/\.wxs(?=["'])/g, '.sjs')
    );
    return;
  }
  if (fileName.endsWith('.js')) {
    transformJsBundleItem(fileName, assetOrChunk, reporter);
    return;
  }
  if (fileName === 'project.config.json' && 'source' in assetOrChunk) {
    assetOrChunk.source = transformProjectConfig(String(assetOrChunk.source), userOptions.es5);
    return;
  }
  if (fileName.endsWith('.json') && 'source' in assetOrChunk) {
    const rawJson = String(assetOrChunk.source).replace(/"subpackages"\s*:/g, '"subPackages":');
    reporter.recordJson(fileName, rawJson);
    assetOrChunk.source = rawJson;
  }
}

function uniMaclePlugin(userOptions: MaclePluginOptions = {}): MacleVitePlugin {
  if (
    process.env.UNI_CUSTOM_PLATFORM === 'h5-macle' ||
    process.env.UNI_PLATFORM === 'h5' ||
    userOptions.h5?.forceH5Macle
  ) {
    return uniMacleH5Plugin(userOptions.h5);
  }

  let entryDir = process.cwd();
  let resolvedOutDir = resolveMacleOutDir(userOptions.forceMacleOutDir);

  const reporter = new MacleReporter(macleRules, {
    isAutoOpenReport: userOptions.isAutoOpenReport ?? true,
    lan: userOptions.lan || 'zh',
    viewTemplateDir: userOptions.viewTemplateDir,
  });

  const plugin: MacleVitePlugin = {
    name: 'vite:uni-mp-macle',
    enforce: 'post',

    config() {
      const outDir = resolveMacleOutDir(userOptions.forceMacleOutDir);
      if (!outDir) return undefined;
      return {
        build: {
          outDir,
          ...(userOptions.sourceMaps || process.env.UNI_MACLE_SOURCE_MAPS === 'true'
            ? { sourcemap: true }
            : {}),
        },
        define: {
          'process.env.UNI_CUSTOM_PLATFORM': JSON.stringify('mp-macle'),
        },
      };
    },

    configResolved(config: { root?: string; build: { outDir: string } }) {
      entryDir = process.env.UNI_INPUT_DIR || config.root || process.cwd();
      resolvedOutDir = resolvedOutDir || config.build.outDir;
    },

    buildStart() {
      reporter.reset();
    },

    generateBundle(_outputOptions: unknown, bundle: Record<string, BundleItem>) {
      for (const [fileName, assetOrChunk] of Object.entries(bundle)) {
        processBundleEntry(bundle, fileName, assetOrChunk, reporter, userOptions);
      }
    },

    async closeBundle() {
      if (!resolvedOutDir) return;
      moveLeakedWeixinFiles(entryDir, resolvedOutDir);
      await reporter.writeReport(entryDir, resolvedOutDir);
    },
  };

  return plugin;
}

uniMaclePlugin.h5 = uniMacleH5Plugin;

export = uniMaclePlugin;
