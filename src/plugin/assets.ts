import fs = require('fs');
import path = require('path');
import fsExtra = require('@macle/fs-extra');

const STATIC_DIR = 'static';

/**
 * Moves files the uni-app build leaked into the sibling `mp-weixin` output directory into the
 * `mp-macle` directory, then copies the project's own `static/` folder when the output has none.
 *
 * Behaviour contract (characterised by tests/golden/plugin-close-bundle-*.txt):
 * - Only runs when `resolvedOutDir` ends with `mp-macle`.
 * - `static/` is force-copied (leaked files win over existing target files);
 *   every other entry is copied with `overwrite: false` (existing target files win).
 * - The leaked directory is removed only when the migration leaves it empty.
 */
export function moveLeakedWeixinFiles(entryDir: string, resolvedOutDir: string): void {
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

/**
 * Renames a bundle entry in place, optionally transforming its asset source.
 * Chunk sources are handled by the caller (they carry `code` instead of `source`).
 */
export function renameBundleAsset(
  bundle: Record<string, any>,
  oldName: string,
  newName: string,
  assetOrChunk: any,
  transformSource?: (raw: string) => string,
): void {
  assetOrChunk.fileName = newName;
  if (transformSource && 'source' in assetOrChunk) {
    assetOrChunk.source = transformSource(String(assetOrChunk.source));
  }
  bundle[newName] = assetOrChunk;
  delete bundle[oldName];
}
