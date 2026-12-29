import { MACLE_DYNAMIC_EVENTS } from '../domain/macle-events';

function collectScriptModules(wxml: string): Set<string> {
  const modules = new Set<string>();
  const uncommented = wxml.replace(/<!--[\s\S]*?-->/g, '');
  for (const match of uncommented.matchAll(/<(?:wxs|sjs)\b[^>]*\bmodule=(["'])([^"']+)\1/gi)) {
    const name = match[2]?.trim();
    if (name) modules.add(name);
  }
  return modules;
}

function isScriptModuleHandler(expr: string, scriptModules: Set<string>): boolean {
  const trimmed = expr.trim();
  for (const mod of scriptModules) {
    if (
      trimmed.startsWith(`${mod}.`) ||
      trimmed.startsWith(`${mod}[`) ||
      trimmed.startsWith(`${mod}?.`)
    ) {
      return true;
    }
  }
  return false;
}

function rewriteDynamicEventBindings(tag: string, scriptModules: Set<string>): string {
  return tag.replace(
    /\b(bind|catch):?([a-zA-Z0-9_-]+)=(["'])\{\{([^}]+)\}\}\3/g,
    (full, prefix: string, rawEvent: string, quote: string, expr: string) => {
      const eventName = rawEvent.toLowerCase();
      if (isScriptModuleHandler(expr, scriptModules)) {
        return `${prefix}:${eventName}=${quote}{{${expr}}}${quote}`;
      }
      if (!MACLE_DYNAMIC_EVENTS.has(eventName)) return full;
      return `${prefix}${eventName}=${quote}__macle_ev_${eventName}${quote} data-macle-ev-${eventName}=${quote}{{${expr}}}${quote}`;
    }
  );
}

function readUntilToken(code: string, start: number, prefixLen: number, closeToken: string): { text: string; nextIndex: number } {
  const end = code.indexOf(closeToken, start + prefixLen);
  if (end === -1) {
    return { text: code.slice(start), nextIndex: code.length };
  }
  return { text: code.slice(start, end + closeToken.length), nextIndex: end + closeToken.length };
}

/**
 * Advances past a `{{ ... }}` interpolation starting at `index` when one begins there.
 * Returns the index to continue scanning from (after the closing `}}`), or -1 when the
 * current position does not open an interpolation.
 */
function skipInterpolation(code: string, index: number): number {
  if (code[index] !== '{' || code[index + 1] !== '{') return -1;
  let depth = 0;
  let i = index;
  while (i < code.length) {
    if (code[i] === '{' && code[i + 1] === '{') {
      depth++;
      i += 2;
    } else if (code[i] === '}' && code[i + 1] === '}' && depth > 0) {
      depth--;
      i += 2;
    } else {
      i++;
    }
  }
  return i;
}

/**
 * Finds the index of the `>` that closes the tag starting at `start`, ignoring any
 * `>` that appears inside a quoted attribute value or inside a `{{ ... }}` interpolation.
 * Returns -1 when the tag is unterminated.
 */
function findTagEnd(code: string, start: number): number {
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"' || ch === "'") {
      i = skipQuoted(code, i, ch);
      continue;
    }
    if (code[i] === '{' && code[i + 1] === '{') {
      i = skipInterpolation(code, i);
      continue;
    }
    if (code[i] === '>') return i;
    i++;
  }
  return -1;
}

/** Returns the index just after the closing quote, or code.length if unterminated. */
function skipQuoted(code: string, quoteIndex: number, quote: string): number {
  for (let i = quoteIndex + 1; i < code.length; i++) {
    if (code[i] === quote) return i + 1;
  }
  return code.length;
}

function lowerCanvasTag(tag: string, hasLoweredCanvas: boolean): string {
  if (/^<\/canvas\s*>$/i.test(tag)) return hasLoweredCanvas ? '</macle-scene>' : tag;
  if (!/^<canvas(?=[\s/>])/i.test(tag)) return tag;

  const hasId = /(?:^|\s)id\s*=/i.test(tag);
  const hasCanvasId = /(?:^|\s)canvas-id\s*=/i.test(tag);
  if (!hasId && !hasCanvasId) return tag;

  let lowered = tag.replace(/^<canvas\b/i, '<macle-scene');
  if (!hasId && hasCanvasId) {
    lowered = lowered.replace(/\bcanvas-id\s*=/i, 'id=');
  }
  if (!/\bpool-size\s*=/i.test(lowered)) {
    const suffix = lowered.endsWith('/>') ? '/>' : '>';
    const before = lowered.slice(0, lowered.length - suffix.length).trimEnd();
    lowered = `${before} pool-size="64"${suffix === '/>' ? ' />' : '>'}`;
  }
  return lowered;
}

function transformTagAt(
  code: string,
  start: number,
  scriptModules: Set<string>,
  hasLoweredCanvas: boolean
): { text: string; nextIndex: number; loweredCanvas: boolean } {
  const end = findTagEnd(code, start);
  if (end === -1) {
    return { text: code.slice(start), nextIndex: code.length, loweredCanvas: false };
  }
  const pre = rewriteDynamicEventBindings(
    code
      .slice(start, end + 1)
      .replace(/\bwx:([a-zA-Z0-9_-]+)/g, 'ma:$1')
      .replace(/\bwx-([a-zA-Z0-9_-]+)\b/g, 'ma-$1')
      .replace(/\.wxml(?=["'])/g, '.maml')
      .replace(/<wxs\b/gi, '<sjs')
      .replace(/<\/wxs\s*>/gi, '</sjs>')
      .replace(/\.wxs(?=["'])/g, '.sjs'),
    scriptModules
  );
  const tag = lowerCanvasTag(pre, hasLoweredCanvas);
  const loweredCanvas = /^<macle-scene\b/i.test(tag) && /^<canvas\b/i.test(pre);
  return { text: tag, nextIndex: end + 1, loweredCanvas };
}

const SAFE_TEXT_ENTITIES: Record<string, string> = {
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&nbsp;': '\u00A0',
  '&times;': '×',
  '&middot;': '·',
  '&mdash;': '—',
  '&ndash;': '–',
  '&hellip;': '…',
  '&copy;': '©',
};

function decodeSafeTextEntities(text: string): string {
  return text.replace(
    /&(?:gt|quot|apos|#39|nbsp|times|middot|mdash|ndash|hellip|copy);/g,
    (entity) => SAFE_TEXT_ENTITIES[entity] ?? entity
  );
}

function readPlainTextSegment(code: string, start: number): { text: string; nextIndex: number } {
  const candidates = [
    code.indexOf('<', start),
    code.indexOf('<!--', start),
    code.indexOf('{{', start),
  ].filter((position) => position >= 0);
  const next = candidates.length > 0 ? Math.min(...candidates) : code.length;
  if (next === start) {
    return { text: code[start] ?? '', nextIndex: start + 1 };
  }
  return { text: decodeSafeTextEntities(code.slice(start, next)), nextIndex: next };
}

export function transformWxmlToMaml(code: unknown = ''): string {
  if (typeof code !== 'string') return '';

  const scriptModules = collectScriptModules(code);
  let hasLoweredCanvas = false;
  let result = '';
  let index = 0;

  while (index < code.length) {
    let segment: { text: string; nextIndex: number };
    if (code.startsWith('<!--', index)) {
      segment = readUntilToken(code, index, 4, '-->');
    } else if (code.startsWith('{{', index)) {
      segment = readUntilToken(code, index, 2, '}}');
    } else if (code[index] === '<') {
      const tagResult = transformTagAt(code, index, scriptModules, hasLoweredCanvas);
      if (tagResult.loweredCanvas) hasLoweredCanvas = true;
      segment = tagResult;
    } else {
      segment = readPlainTextSegment(code, index);
    }
    result += segment.text;
    index = segment.nextIndex;
  }

  return result;
}
