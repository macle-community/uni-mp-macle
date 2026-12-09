import { uniMacleH5Plugin } from './h5';
import { createMiniProgramPlugin } from './plugin/mp-plugin';
import type { MaclePluginOptions } from './plugin/options';

export interface MacleVitePlugin {
  name: string;
  enforce?: 'pre' | 'post';
  [key: string]: any;
}

/**
 * Plugin factory. Dispatches to the H5 converter when the build targets a Macle H5 mini program
 * (env `h5-macle`/`h5`, or `options.h5.forceH5Macle`), otherwise to the mini-program converter.
 * The `h5` static property (`uniMaclePlugin.h5`) is a public entry point used by tests, the
 * VS Code extension bundle and consumer vite configs — do not remove.
 */
function uniMaclePlugin(userOptions: MaclePluginOptions = {}): MacleVitePlugin {
  if (
    process.env.UNI_CUSTOM_PLATFORM === 'h5-macle' ||
    process.env.UNI_PLATFORM === 'h5' ||
    userOptions.h5?.forceH5Macle
  ) {
    return uniMacleH5Plugin(userOptions.h5);
  }
  return createMiniProgramPlugin(userOptions);
}

uniMaclePlugin.h5 = uniMacleH5Plugin;

export = uniMaclePlugin;
