export interface TextRange {
  start: number;
  end: number;
}

export interface TextBlock {
  source: string;
  offset: number;
}

export function disabledLines(text: string): Set<number> {
  const disabled = new Set<number>();
  const stack: Array<{ include: boolean; inElse: boolean }> = [];
  const lines = text.split(/\r?\n/);

  lines.forEach((line, index) => {
    if (stack.some((item) => item.include === item.inElse)) disabled.add(index);

    const directive = line.match(
      /^\s*(?:\/\/|<!--|\/\*)\s*#(?:(ifdef|ifndef)\s+MP-MACLE\b|(else|endif)\b)/
    );
    if (!directive) return;

    const kind = directive[1] ?? directive[2];
    if (kind === 'ifdef' || kind === 'ifndef') {
      stack.push({ include: kind === 'ifdef', inElse: false });
    } else if (kind === 'else') {
      const top = stack[stack.length - 1];
      if (top) top.inElse = true;
    } else if (kind === 'endif') {
      stack.pop();
    }
  });

  return disabled;
}

export function scriptBlocksFromText(text: string, isVue: boolean): TextBlock[] {
  if (!isVue) return [{ source: text, offset: 0 }];

  const blocks: TextBlock[] = [];
  const expression = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const match of text.matchAll(expression)) {
    const openingTag = match[0].indexOf('>');
    blocks.push({
      source: match[1] ?? '',
      offset: (match.index ?? 0) + openingTag + 1,
    });
  }
  return blocks;
}

export function templateRanges(text: string): TextRange[] {
  const tags = /<\/?template\b[^>]*>/gi;
  const ranges: TextRange[] = [];
  const stack: number[] = [];

  for (const match of text.matchAll(tags)) {
    const tag = match[0];
    const index = match.index ?? 0;
    if (tag.startsWith('</')) {
      const start = stack.pop();
      if (start !== undefined && stack.length === 0) {
        ranges.push({ start, end: index });
      }
    } else if (!/\/\s*>$/.test(tag)) {
      stack.push(index + tag.length);
    }
  }
  return ranges;
}

export function vueSectionAt(
  text: string,
  offset: number
): 'template' | 'script' | 'style' | undefined {
  const stack: Array<'template' | 'script' | 'style'> = [];
  const tags = /<\/?(template|script|style)\b[^>]*>/gi;
  for (const match of text.slice(0, offset).matchAll(tags)) {
    if (!match[1]) continue;
    const tag = match[1].toLowerCase() as 'template' | 'script' | 'style';
    if (match[0].startsWith('</')) {
      const index = stack.lastIndexOf(tag);
      if (index >= 0) stack.splice(index, 1);
    } else if (!/\/\s*>$/.test(match[0])) {
      stack.push(tag);
    }
  }
  return stack[stack.length - 1];
}
