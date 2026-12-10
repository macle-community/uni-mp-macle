import * as fs from 'fs';
import * as path from 'path';
import * as fsExtra from '@macle/fs-extra';
import { uniMacleH5Plugin, type MacleH5PluginOptions } from './core/h5';
import { AssetPipeline, type BundleItem } from './core/plugin/asset-pipeline';
import { MacleReporter } from './core/reporter/reporter';
import { apis, components, globalconfig, pageconfig } from './core/rules/rules';
import type { RuleSet } from './core/domain/types';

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
const STATIC_DIR = 'static';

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

function moveLeakedWeixinFiles(entryDir: string, resolvedOutDir: string): void {
  const leakedWeixinDir = resolvedOutDir.replace(/mp-macle([\\/]?)$/, 'mp-weixin$1');
  if (leakedWeixinDir === resolvedOutDir) return;

  const leakedStaticDir = path.join(leakedWeixinDir, STATIC_DIR);
  const targetStaticDir = path.join(resolvedOutDir, STATIC_DIR);

  try {
    if (fs.existsSync(leakedStaticDir)) {
      fsExtra.copySync(leakedStaticDir, targetStaticDir, { overwrite: true });
      fsExtra.removeSync(leakedStaticDir);
    }

    if (fs.existsSync(leakedWeixinDir)) {
      for (const entry of fs.readdirSync(leakedWeixinDir)) {
        const srcEntry = path.join(leakedWeixinDir, entry);
        const destEntry = path.join(resolvedOutDir, entry);
        fsExtra.copySync(srcEntry, destEntry, { overwrite: true });
        fsExtra.removeSync(srcEntry);
      }
      if (fs.readdirSync(leakedWeixinDir).length === 0) {
        fs.rmSync(leakedWeixinDir, { recursive: true, force: true });
      }
    }

    const srcStaticDir = path.join(entryDir, STATIC_DIR);
    if (!fs.existsSync(targetStaticDir) && fs.existsSync(srcStaticDir)) {
      fsExtra.copySync(srcStaticDir, targetStaticDir, { overwrite: true });
    }
  } catch (error) {
    // A failed leaked-file move must never kill the build; artifacts are already emitted.
    console.error(`[uni-macle] Failed to move leaked weixin files: ${String(error)}`);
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
  const pipeline = new AssetPipeline();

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
      pipeline.processBundle(bundle, reporter, {
        rem2rpx: userOptions.rem2rpx,
        es5: userOptions.es5,
      });
    },

    async closeBundle() {
      if (!resolvedOutDir) return;
      moveLeakedWeixinFiles(entryDir, resolvedOutDir);
      try {
        await reporter.writeReport(entryDir, resolvedOutDir);
      } catch (error) {
        // A failed report must never fail the build; compiled artifacts are already emitted.
        console.error(`[uni-macle] Failed to write compatibility report: ${String(error)}`);
      }
    },
  };

  return plugin;
}

const exportedPlugin = Object.assign(uniMaclePlugin, { h5: uniMacleH5Plugin });

export = exportedPlugin;
