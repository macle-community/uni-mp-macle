import * as fs from 'fs';
import * as path from 'path';
import { MACLE_H5_BRIDGE_SCRIPT } from './bridge';

export interface MacleH5VitePlugin {
  name: string;
  enforce?: 'pre' | 'post';
  [key: string]: unknown;
}

export interface MacleH5PluginOptions {
  appid?: string;
  capsuleTheme?: 'light' | 'dark';
  forceH5Macle?: boolean;
  includeVConsole?: boolean;
  jssdkPath?: string;
  projectName?: string;
  vconsolePath?: string;
}

function readJsonSafe(filePath: string): Record<string, unknown> | undefined {
  try {
    if (!fs.existsSync(filePath)) return undefined;
    const raw = fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('//'))
      .join('\n');
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function resolveH5OutDir(forceH5Macle = false): string {
  if (process.env.UNI_CUSTOM_PLATFORM === 'h5-macle' || forceH5Macle) {
    const mode = process.env.NODE_ENV === 'production' ? 'build' : 'dev';
    const targetDir = process.env.UNI_OUTPUT_DIR
      ? process.env.UNI_OUTPUT_DIR.replace(/h5([\\/]?)$/, 'h5-macle$1')
      : path.resolve(process.cwd(), `dist/${mode}/h5-macle`);
    process.env.UNI_OUTPUT_DIR = targetDir;
    return targetDir;
  }
  return '';
}

function findJssdkFile(entryDir: string, customPath?: string): string | undefined {
  if (customPath && fs.existsSync(customPath)) return customPath;
  const candidates = [
    path.resolve(entryDir, 'src/lib/js-sdk.min.js'),
    path.resolve(entryDir, 'public/lib/js-sdk.min.js'),
    path.resolve(process.cwd(), 'node_modules/@macle/jssdk/dist/js-sdk.min.js'),
    path.resolve(
      process.cwd(),
      'DevToolkit_26.6.0/DevToolkit_26.6.0-LG0001/Macle_26.6.0-LG0001_Engine_JSSDK/dist/js-sdk.min.js'
    ),
    path.resolve(
      process.cwd(),
      '../DevToolkit_26.6.0/DevToolkit_26.6.0-LG0001/Macle_26.6.0-LG0001_Engine_JSSDK/dist/js-sdk.min.js'
    ),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function injectHeadScripts(html: string, scriptPaths: string[]): string {
  const tags = scriptPaths.map((src) => `    <script src="${src}"></script>`).join('\n');
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${tags}\n  </head>`);
  }
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${tags}`);
  }
  return `${tags}\n${html}`;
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
        build: {
          outDir,
        },
        define: {
          'process.env.UNI_CUSTOM_PLATFORM': JSON.stringify('h5-macle'),
        },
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
      const manifest =
        readJsonSafe(path.join(entryDir, 'src/manifest.json')) ??
        readJsonSafe(path.join(entryDir, 'manifest.json')) ??
        {};
      const pagesJson =
        readJsonSafe(path.join(entryDir, 'src/pages.json')) ??
        readJsonSafe(path.join(entryDir, 'pages.json')) ??
        {};

      const mpWeixinCfg =
        manifest['mp-weixin'] && typeof manifest['mp-weixin'] === 'object'
          ? (manifest['mp-weixin'] as Record<string, unknown>)
          : {};
      const appid = String(
        userOptions.appid || mpWeixinCfg.appid || manifest.appid || `macle_h5_${Date.now()}`
      );
      const projectName = String(
        userOptions.projectName || manifest.name || path.basename(entryDir) || 'macle-h5-app'
      );
      const globalStyle =
        pagesJson.globalStyle && typeof pagesJson.globalStyle === 'object'
          ? (pagesJson.globalStyle as Record<string, unknown>)
          : {};

      const emitAsset = (fileName: string, source: string): void => {
        bundle[fileName] = {
          type: 'asset',
          fileName,
          name: path.basename(fileName),
          source,
        };
      };

      emitAsset(
        'project.config.json',
        JSON.stringify(
          {
            description: 'project config file',
            appid,
            compileType: 'miniprogram',
            projectname: projectName,
            setting: { es5: true },
          },
          null,
          2
        )
      );

      emitAsset(
        'app-config.json',
        JSON.stringify(
          {
            type: 'legacy',
            entryPagePath: 'index.html',
            pages: ['index.html'],
            page: {},
            global: {
              window: {
                navigationBarBackgroundColor:
                  globalStyle.navigationBarBackgroundColor || '#ffffff',
                navigationBarTitleText: globalStyle.navigationBarTitleText || projectName,
                backgroundTextStyle: globalStyle.backgroundTextStyle || 'light',
                navigationBarTextStyle: globalStyle.navigationBarTextStyle || 'black',
                capsuleTheme: userOptions.capsuleTheme || 'light',
              },
            },
          },
          null,
          2
        )
      );

      emitAsset(
        '.macle.config.json',
        JSON.stringify(
          {
            buildType: 0,
            buildCmd: '',
            buildDist: resolvedOutDir,
            entryPagePath: 'index.html',
            appID: appid,
            isCompile: false,
          },
          null,
          2
        )
      );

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
