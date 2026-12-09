import type { MacleH5PluginOptions } from '../h5';

/** The Vite plugin shape we return; the index signature keeps hook flexibility like Vite's own. */
export interface MacleVitePlugin {
  name: string;
  enforce?: 'pre' | 'post';
  [key: string]: any;
}

/**
 * User-facing plugin options. CONTRACT: names are frozen — they appear in READMEs, the VS Code
 * extension's generated vite-config snippets and third-party projects.
 */
export interface MaclePluginOptions {
  es5?: boolean;
  forceMacleOutDir?: boolean;
  h5?: MacleH5PluginOptions;
  isAutoOpenReport?: boolean;
  lan?: string;
  rem2rpx?: boolean | number;
  sourceMaps?: boolean;
  viewTemplateDir?: string;
}
