export interface StyleTransformOptions {
  /**
   * Convert rem units to rpx (default: true, using 1rem = 32rpx on a 750rpx/375px base).
   * Pass a number to customize the rpx-per-rem multiplier, or false to disable.
   * `undefined` is accepted explicitly: the plugin forwards its optional option verbatim.
   */
  rem2rpx?: boolean | number | undefined;
}

const DEFAULT_RPX_PER_REM = 32;

function convertRemToRpx(code: string, rpxPerRem: number): string {
  return code.replace(
    /(^|[\s:(,])(-?(?:\d+\.?\d*|\.\d+))rem(?![a-zA-Z0-9_-])/g,
    (_match, prefix: string, numStr: string) => {
      const value = Number(numStr);
      if (!Number.isFinite(value)) return `${prefix}${numStr}rem`;
      const rpx = Number((value * rpxPerRem).toFixed(4));
      return `${prefix}${rpx}rpx`;
    },
  );
}

export function injectAppMassFixes(code: string): string {
  if (/\bpage\s*\{[^}]*\bheight\s*:/.test(code)) return code;
  return `page {\n  height: 100%;\n}\n${code}`;
}

export function transformWxssToMass(
  code: unknown = '',
  options: StyleTransformOptions = {},
): string {
  if (typeof code !== 'string') return '';

  let result = code
    .replace(/(@import\s+(?:url\(\s*)?["'])([^"']*?)\.wxss(?=["'])/gi, '$1$2.mass')
    .replace(
      /(@import\s+)([^"'()[;\s]+\.wxss)(?=\s*;)/gi,
      (_match, prefix: string, importPath: string) =>
        `${prefix}${importPath.replace(/\.wxss$/i, '.mass')}`,
    )
    .replace(/(url\(\s*["']?[^)"']*?)\.wxss(?=["']?\s*\))/gi, '$1.mass');

  if (options.rem2rpx !== false) {
    const factor =
      typeof options.rem2rpx === 'number' && options.rem2rpx > 0
        ? options.rem2rpx
        : DEFAULT_RPX_PER_REM;
    result = convertRemToRpx(result, factor);
  }

  return result;
}
