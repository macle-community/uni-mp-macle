import * as fs from 'fs';
import * as path from 'path';
import type { BundleItem } from '../plugin/asset-pipeline';

export const MACLE_SCENE_DIR = 'common/macle-scene';
export const MACLE_SCENE_ENTRY = `${MACLE_SCENE_DIR}/index`;
export const MACLE_SCENE_RUNTIME = `${MACLE_SCENE_DIR}/runtime.js`;

const NATIVE_ASSET_FILES = ['index.json', 'index.maml', 'index.mass', 'index.js'] as const;
const CREATE_CANVAS_CTX_RE = /\bcreateCanvasContext\s*\(/;
const STRICT_DIRECTIVE_RE = /^((?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use strict['"]\s*;?\s*)/;

function readFirstExisting(candidates: string[]): string {
  for (const file of candidates) {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  }
  return '';
}

function loadNativeAsset(fileName: string): string {
  return readFirstExisting([path.join(__dirname, 'native', fileName)]);
}

function loadSceneSjs(): string {
  return readFirstExisting([
    path.join(__dirname, 'scene.sjs'),
    path.join(__dirname, 'scene.wxs'),
  ]);
}

function loadSceneRuntime(): string {
  return readFirstExisting([path.join(__dirname, 'runtime.js')]);
}

function patchCreateCanvasContext(code: string, jsPath: string): string {
  if (code.includes('__macleCanvasPatched')) return code;
  const rel = toPosixRelativeComponentPath(jsPath, MACLE_SCENE_RUNTIME);
  const patch = `if(typeof ma!=="undefined"&&!ma.__macleCanvasPatched){ma.__macleCanvasPatched=true;ma.createCanvasContext=require(${JSON.stringify(rel)}).createCanvasContext;}\n`;
  const strictMatch = STRICT_DIRECTIVE_RE.exec(code);
  if (strictMatch) {
    const prefix = strictMatch[1] ?? '';
    return `${prefix}${patch}${code.slice(prefix.length)}`;
  }
  return `${patch}${code}`;
}

function toPosixRelativeComponentPath(fromMamlPath: string, toEntry: string): string {
  const fromDir = path.posix.dirname(fromMamlPath.replace(/\\/g, '/'));
  let rel = path.posix.relative(fromDir, toEntry);
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

function decodeSource(source: unknown): string {
  if (typeof source === 'string') return source;
  if (source instanceof Uint8Array) return Buffer.from(source).toString('utf8');
  return '';
}

function injectUsingComponent(
  bundle: Record<string, BundleItem>,
  mamlPath: string
): void {
  const jsonPath = mamlPath.replace(/\.maml$/, '.json');
  const existing = bundle[jsonPath];
  let cfg: Record<string, unknown> = {};
  if (existing && 'source' in existing) {
    try {
      const parsed: unknown = JSON.parse(decodeSource(existing.source));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        cfg = parsed as Record<string, unknown>;
      }
    } catch {
      cfg = {};
    }
  }

  const using =
    cfg.usingComponents && typeof cfg.usingComponents === 'object' && !Array.isArray(cfg.usingComponents)
      ? { ...(cfg.usingComponents as Record<string, string>) }
      : {};
  if (!using['macle-scene']) {
    using['macle-scene'] = toPosixRelativeComponentPath(mamlPath, MACLE_SCENE_ENTRY);
  }
  cfg.usingComponents = using;
  const serialized = JSON.stringify(cfg, null, 2);

  if (existing) {
    existing.source = serialized;
  } else {
    bundle[jsonPath] = { type: 'asset', fileName: jsonPath, source: serialized };
  }
}

/**
 * Emits the prebuilt native Macle `macle-scene` component into `common/macle-scene/`
 * from `native/index.{json,maml,mass,js}` and `scene.sjs` only when at least one
 * `.maml` template in the bundle references `<macle-scene>`.
 * Apps without `<canvas>` / `<macle-scene>` pay 0 KB overhead.
 */
function findSceneUsers(bundle: Record<string, BundleItem>): {
  mamlUsers: string[];
  jsCanvasUsers: string[];
} {
  const mamlUsers: string[] = [];
  const jsCanvasUsers: string[] = [];
  for (const [fileName, item] of Object.entries(bundle)) {
    if (fileName.endsWith('.maml') && 'source' in item) {
      if (/<macle-scene\b/i.test(decodeSource(item.source))) mamlUsers.push(fileName);
    } else if (fileName.endsWith('.js') && !fileName.startsWith(`${MACLE_SCENE_DIR}/`)) {
      const code = item.type === 'chunk' ? (item.code ?? '') : decodeSource(item.source);
      if (CREATE_CANVAS_CTX_RE.test(code)) jsCanvasUsers.push(fileName);
    }
  }
  return { mamlUsers, jsCanvasUsers };
}

function emitNativeAssets(bundle: Record<string, BundleItem>): void {
  for (const assetName of NATIVE_ASSET_FILES) {
    const fileName = `${MACLE_SCENE_DIR}/${assetName}`;
    if (!bundle[fileName]) {
      bundle[fileName] = { type: 'asset', fileName, source: loadNativeAsset(assetName) };
    }
  }
  const sjsPath = `${MACLE_SCENE_DIR}/scene.sjs`;
  if (!bundle[sjsPath]) {
    bundle[sjsPath] = { type: 'asset', fileName: sjsPath, source: loadSceneSjs() };
  }
  if (!bundle[MACLE_SCENE_RUNTIME]) {
    const runtimeSource = loadSceneRuntime();
    if (runtimeSource) {
      bundle[MACLE_SCENE_RUNTIME] = { type: 'asset', fileName: MACLE_SCENE_RUNTIME, source: runtimeSource };
    }
  }
}

function patchJsCanvasUsers(bundle: Record<string, BundleItem>, jsCanvasUsers: string[]): void {
  for (const jsPath of jsCanvasUsers) {
    const item = bundle[jsPath];
    if (!item) continue;
    if (item.type === 'chunk') item.code = patchCreateCanvasContext(item.code ?? '', jsPath);
    else item.source = patchCreateCanvasContext(decodeSource(item.source), jsPath);
  }
}

export function emitMacleSceneComponentIfUsed(bundle: Record<string, BundleItem>): boolean {
  const { mamlUsers, jsCanvasUsers } = findSceneUsers(bundle);
  if (mamlUsers.length === 0 && jsCanvasUsers.length === 0) return false;
  emitNativeAssets(bundle);
  for (const mamlPath of mamlUsers) injectUsingComponent(bundle, mamlPath);
  patchJsCanvasUsers(bundle, jsCanvasUsers);
  return true;
}
