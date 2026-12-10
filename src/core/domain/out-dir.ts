import * as path from 'path';

/**
 * Canonical resolution of the Macle output directory.
 *
 * Before this module existed the same logic lived twice — `resolveMacleOutDir` in
 * `src/index.ts` and `resolveH5OutDir` in `src/core/h5/h5-assets.ts` — differing only
 * in the platform token and the source-directory suffix. The two drifted independently,
 * so fixing one (e.g. P1-3's `process.env` handling) left the other stale.
 */

export type MacleTargetPlatform = 'mp-macle' | 'h5-macle';

/** The WeChat/uni-app output directory suffix each target is derived from. */
const SOURCE_SUFFIX: Record<MacleTargetPlatform, string> = {
  'mp-macle': 'mp-weixin',
  'h5-macle': 'h5',
};

export interface ResolveOutputDirOptions {
  /** Which Macle platform the build is targeting. */
  target: MacleTargetPlatform;
  /** Force the Macle out-dir even when `UNI_CUSTOM_PLATFORM` is not set. */
  force?: boolean;
  /** Environment to read from; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Working directory used for the fallback path; defaults to `process.cwd()`. */
  cwd?: string;
}

/**
 * Returns the Macle output directory for the given target, or `''` when the build is
 * not targeting Macle. Pure: never mutates `process.env`.
 */
export function resolveOutputDir(options: ResolveOutputDirOptions): string {
  const env = options.env ?? process.env;
  if (env.UNI_CUSTOM_PLATFORM !== options.target && !options.force) return '';

  const mode = env.NODE_ENV === 'production' ? 'build' : 'dev';
  const cwd = options.cwd ?? process.cwd();
  const fallback = path.resolve(cwd, `dist/${mode}/${options.target}`);
  const outputDir = env.UNI_OUTPUT_DIR;
  if (!outputDir) return fallback;

  const suffix = SOURCE_SUFFIX[options.target];
  return outputDir.replace(new RegExp(`${suffix}([\\\\/]?)$`), `${options.target}$1`);
}
