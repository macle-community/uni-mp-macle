import * as fs from 'fs';
import * as path from 'path';
import { MACLE_H5_BRIDGE_SCRIPT } from './bridge';
import {
  buildH5ConfigPayloads,
  findJssdkFile,
  injectHeadScripts,
  readJsonSafe,
  resolveH5OutDir,
  type MacleH5PluginOptions,
} from './h5-assets';

export type { MacleH5PluginOptions } from './h5-assets';

export interface MacleH5VitePlugin {
  name: string;
  enforce?: 'pre' | 'post';
  [key: string]: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function resolveH5Metadata(entryDir: string, userOptions: MacleH5PluginOptions) {
  const manifest =
    readJsonSafe(path.join(entryDir, 'src/manifest.json')) ??
    readJsonSafe(path.join(entryDir, 'manifest.json')) ??
    {};
  const pagesJson =
    readJsonSafe(path.join(entryDir, 'src/pages.json')) ??
    readJsonSafe(path.join(entryDir, 'pages.json')) ??
    {};
  const mpWeixinCfg = asRecord(manifest['mp-weixin']);
  const projectName = String(
    userOptions.projectName || manifest.name || path.basename(entryDir) || 'macle-h5-app'
  );
  return {
    appid: String(
      userOptions.appid ||
        mpWeixinCfg.appid ||
        manifest.appid ||
        `macle_h5_${stableProjectHash(projectName)}`
    ),
    projectName,
    globalStyle: asRecord(pagesJson.globalStyle),
  };
}

/**
 * Derives a short, deterministic id from the project name so repeated builds of the
 * same project produce identical appids. (A `Date.now()`-based appid made every build
 * non-reproducible: same input, different output.)
 */
function stableProjectHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function uniMacleH5Plugin(userOptions: MacleH5PluginOptions = {}): MacleH5VitePlugin {
  let entryDir = process.cwd();
  let resolvedOutDir = resolveH5OutDir(userOptions.forceH5Macle);

  return {
    name: 'vite:uni-h5-macle',
    enforce: 'post',

    config() {
      const outDir = resolveH5OutDir(userOptions.forceH5Macle);
      if (!outDir) return undefined;
      return {
        base: './',
        build: { outDir },
        define: { 'process.env.UNI_CUSTOM_PLATFORM': JSON.stringify('h5-macle') },
      };
    },

    configResolved(config: { root?: string; build: { outDir: string } }) {
      entryDir = process.env.UNI_INPUT_DIR || config.root || process.cwd();
      resolvedOutDir = resolvedOutDir || config.build.outDir;
    },

    generateBundle(
      _outputOptions: unknown,
      bundle: Record<string, { type?: string; fileName?: string; name?: string; source?: unknown }>
    ) {
      const { appid, projectName, globalStyle } = resolveH5Metadata(entryDir, userOptions);

      const emitAsset = (fileName: string, source: string): void => {
        bundle[fileName] = { type: 'asset', fileName, name: path.basename(fileName), source };
      };

      const configs = buildH5ConfigPayloads({
        appid,
        projectName,
        resolvedOutDir,
        globalStyle,
        capsuleTheme: userOptions.capsuleTheme,
      });
      for (const [fileName, source] of Object.entries(configs)) emitAsset(fileName, source);

      const injectedScripts: string[] = [];
      const jssdkFile = findJssdkFile(entryDir, userOptions.jssdkPath);
      if (jssdkFile) {
        emitAsset('src/lib/js-sdk.min.js', fs.readFileSync(jssdkFile, 'utf8'));
        injectedScripts.push('src/lib/js-sdk.min.js');
      }

      if (userOptions.includeVConsole && userOptions.vconsolePath && fs.existsSync(userOptions.vconsolePath)) {
        emitAsset('src/lib/vconsole.min.js', fs.readFileSync(userOptions.vconsolePath, 'utf8'));
        injectedScripts.push('src/lib/vconsole.min.js');
      }

      emitAsset('src/lib/macle-h5-bridge.js', MACLE_H5_BRIDGE_SCRIPT);
      injectedScripts.push('src/lib/macle-h5-bridge.js');

      const indexHtml = bundle['index.html'];
      if (indexHtml && 'source' in indexHtml) {
        indexHtml.source = injectHeadScripts(String(indexHtml.source), injectedScripts);
      }
    },
  };
}

export default uniMacleH5Plugin;
