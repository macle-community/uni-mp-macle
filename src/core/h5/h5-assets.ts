import * as fs from 'fs';
import * as path from 'path';

export interface MacleH5PluginOptions {
  appid?: string;
  capsuleTheme?: 'light' | 'dark';
  forceH5Macle?: boolean;
  includeVConsole?: boolean;
  jssdkPath?: string;
  projectName?: string;
  vconsolePath?: string;
}

export function readJsonSafe(filePath: string): Record<string, unknown> | undefined {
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

export function resolveH5OutDir(forceH5Macle = false): string {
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

export function findJssdkFile(entryDir: string, customPath?: string): string | undefined {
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

export function injectHeadScripts(html: string, scriptPaths: string[]): string {
  const tags = scriptPaths.map((src) => `    <script src="${src}"></script>`).join('\n');
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${tags}\n  </head>`);
  }
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${tags}`);
  }
  return `${tags}\n${html}`;
}

export function buildH5ConfigPayloads(params: {
  appid: string;
  projectName: string;
  resolvedOutDir: string;
  globalStyle: Record<string, unknown>;
  capsuleTheme?: 'light' | 'dark';
}): Record<string, string> {
  return {
    'project.config.json': JSON.stringify(
      {
        description: 'project config file',
        appid: params.appid,
        compileType: 'miniprogram',
        projectname: params.projectName,
        setting: { es5: true },
      },
      null,
      2
    ),
    'app-config.json': JSON.stringify(
      {
        type: 'legacy',
        entryPagePath: 'index.html',
        pages: ['index.html'],
        page: {},
        global: {
          window: {
            navigationBarBackgroundColor: params.globalStyle.navigationBarBackgroundColor || '#ffffff',
            navigationBarTitleText: params.globalStyle.navigationBarTitleText || params.projectName,
            backgroundTextStyle: params.globalStyle.backgroundTextStyle || 'light',
            navigationBarTextStyle: params.globalStyle.navigationBarTextStyle || 'black',
            capsuleTheme: params.capsuleTheme || 'light',
          },
        },
      },
      null,
      2
    ),
    '.macle.config.json': JSON.stringify(
      {
        buildType: 0,
        buildCmd: '',
        buildDist: params.resolvedOutDir,
        entryPagePath: 'index.html',
        appID: params.appid,
        isCompile: false,
      },
      null,
      2
    ),
  };
}
