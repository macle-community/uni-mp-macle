const MACLE_DYNAMIC_EVENTS = new Set([
  'tap',
  'longpress',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'input',
  'change',
  'confirm',
  'submit',
  'focus',
  'blur',
  'scroll',
]);

function rewriteDynamicEventBindings(tag: string): string {
  return tag.replace(
    /\b(bind|catch):?([a-zA-Z0-9_-]+)=(["'])\{\{([^}]+)\}\}\3/g,
    (full, prefix: string, rawEvent: string, quote: string, expr: string) => {
      const eventName = rawEvent.toLowerCase();
      if (!MACLE_DYNAMIC_EVENTS.has(eventName)) return full;
      return `${prefix}${eventName}=${quote}__macle_ev_${eventName}${quote} data-macle-ev-${eventName}=${quote}{{${expr}}}${quote}`;
    },
  );
}

export function transformWxmlToMaml(code: unknown = ''): string {
  if (typeof code !== 'string') return '';

  let result = '';
  let index = 0;

  while (index < code.length) {
    if (code.startsWith('<!--', index)) {
      const end = code.indexOf('-->', index + 4);
      if (end === -1) {
        result += code.slice(index);
        break;
      }
      result += code.slice(index, end + 3);
      index = end + 3;
      continue;
    }

    if (code.startsWith('{{', index)) {
      const end = code.indexOf('}}', index + 2);
      if (end === -1) {
        result += code.slice(index);
        break;
      }
      result += code.slice(index, end + 2);
      index = end + 2;
      continue;
    }

    if (code[index] === '<') {
      const end = code.indexOf('>', index + 1);
      if (end === -1) {
        result += code.slice(index);
        break;
      }

      const tag = rewriteDynamicEventBindings(
        code
          .slice(index, end + 1)
          .replace(/\bwx:([a-zA-Z0-9_-]+)/g, 'ma:$1')
          .replace(/\bwx-([a-zA-Z0-9_-]+)\b/g, 'ma-$1')
          .replace(/\.wxml(?=["'])/g, '.maml')
          .replace(/<wxs\b/gi, '<sjs')
          .replace(/<\/wxs\s*>/gi, '</sjs>')
          .replace(/\.wxs(?=["'])/g, '.sjs'),
      );

      result += tag;
      index = end + 1;
      continue;
    }

    const nextTag = code.indexOf('<', index);
    const nextComment = code.indexOf('<!--', index);
    const nextInterpolation = code.indexOf('{{', index);
    const candidates = [nextTag, nextComment, nextInterpolation].filter(
      (position) => position >= 0,
    );
    const next = candidates.length > 0 ? Math.min(...candidates) : code.length;

    if (next === index) {
      result += code[index];
      index += 1;
      continue;
    }
    result += code.slice(index, next);
    index = next;
  }

  return result;
}
