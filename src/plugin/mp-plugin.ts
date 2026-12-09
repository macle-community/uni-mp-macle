import { transformWxmlToMaml } from '../transformers/template';
import { injectAppMassFixes, transformWxssToMass } from '../transformers/style';
import { transformJsToMacle } from '../transformers/script';
import { MacleReporter } from '../reporter';
import { apis, components, globalconfig, pageconfig } from '../rules';
import type { RuleSet } from '../types';
import type { MaclePluginOptions, MacleVitePlugin } from './options';
import { resolveMacleOutDir } from './out-dir';
import { moveLeakedWeixinFiles, renameBundleAsset } from './assets';
import { transformProjectConfig } from './project-config';

const macleRules: RuleSet = { apis, components, globalconfig, pageconfig };

/**
 * The mini-program converter plugin. Hook behaviour (including hook order, the
 * `common/vendor.js` reporter exclusion and the `.wxs` reference rewrite) is characterised by
 * tests/golden/plugin-*.txt — do not change observable behaviour in a refactor.
 */
export function createMiniProgramPlugin(userOptions: MaclePluginOptions = {}): MacleVitePlugin {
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

    configResolved(config: any) {
      entryDir = process.env.UNI_INPUT_DIR || config.root || process.cwd();
      resolvedOutDir = resolvedOutDir || config.build.outDir;
    },

    buildStart() {
      reporter.reset();
    },

    generateBundle(_outputOptions: any, bundle: Record<string, any>) {
      for (const [fileName, assetOrChunk] of Object.entries(bundle)) {
        if (fileName.endsWith('.wxml') && 'source' in assetOrChunk) {
          const rawWxml = String(assetOrChunk.source);
          reporter.recordTemplate(fileName, rawWxml);
          renameBundleAsset(
            bundle,
            fileName,
            fileName.replace(/\.wxml$/, '.maml'),
            assetOrChunk,
            transformWxmlToMaml,
          );
        } else if (fileName.endsWith('.wxss') && 'source' in assetOrChunk) {
          reporter.recordStyle(fileName);
          const isAppWxss = fileName === 'app.wxss';
          renameBundleAsset(
            bundle,
            fileName,
            fileName.replace(/\.wxss$/, '.mass'),
            assetOrChunk,
            (raw) => {
              const transformed = transformWxssToMass(raw, { rem2rpx: userOptions.rem2rpx });
              return isAppWxss ? injectAppMassFixes(transformed) : transformed;
            },
          );
        } else if (fileName.endsWith('.wxs')) {
          renameBundleAsset(
            bundle,
            fileName,
            fileName.replace(/\.wxs$/, '.sjs'),
            assetOrChunk,
            (raw) => raw.replace(/\.wxs(?=["'])/g, '.sjs'),
          );
        } else if (fileName.endsWith('.js')) {
          const rawJs =
            assetOrChunk.type === 'chunk' ? assetOrChunk.code : String(assetOrChunk.source);
          const { code, calledApis } = transformJsToMacle(rawJs, fileName);
          if (!fileName.includes('common/vendor.js')) reporter.recordScript(fileName, calledApis);
          if (assetOrChunk.type === 'chunk') assetOrChunk.code = code;
          else assetOrChunk.source = code;
        } else if (fileName === 'project.config.json' && 'source' in assetOrChunk) {
          assetOrChunk.source = transformProjectConfig(
            String(assetOrChunk.source),
            userOptions.es5,
          );
        } else if (fileName.endsWith('.json') && 'source' in assetOrChunk) {
          const rawJson = String(assetOrChunk.source).replace(
            /"subpackages"\s*:/g,
            '"subPackages":',
          );
          reporter.recordJson(fileName, rawJson);
          assetOrChunk.source = rawJson;
        }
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
