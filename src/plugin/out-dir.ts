import path = require('path');

/**
 * Resolves the Macle output directory from the environment (or the `forceMacleOutDir` option) and
 * mirrors it back into `UNI_OUTPUT_DIR` so downstream uni-app tooling writes to the same place.
 *
 * CONTRACT: the returned string is '' when Macle is not the active target; callers must treat ''
 * as "leave the build alone". The `UNI_OUTPUT_DIR` side effect is preserved verbatim from the
 * original implementation (see docs/refactor/phase1/CODEBASE-MAP.md).
 */
export function resolveMacleOutDir(forceMacleOutDir = false): string {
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
