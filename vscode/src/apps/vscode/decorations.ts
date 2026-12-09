import * as vscode from 'vscode';

interface ConditionalBlock {
  startLine: number;
  includeForMacle: boolean;
  condition: boolean;
  inElse: boolean;
  parentIncludesMacle: boolean;
  initialIncludesMacle: boolean;
}

export function createConditionalDecorations(context: vscode.ExtensionContext): {
  update(editor: vscode.TextEditor): void;
  dispose(): void;
} {
  const macleDecoration = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('editor.rangeHighlightBackground'),
    border: '1px solid',
    borderColor: new vscode.ThemeColor('editorInfo.foreground'),
    isWholeLine: true,
    overviewRulerColor: new vscode.ThemeColor('editorInfo.foreground'),
    overviewRulerLane: vscode.OverviewRulerLane.Left,
  });
  const otherPlatformDecoration = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('editor.lineHighlightBackground'),
    opacity: '0.55',
    isWholeLine: true,
  });

  context.subscriptions.push(macleDecoration, otherPlatformDecoration);

  function pushDirectiveRange(
    block: ConditionalBlock,
    endLine: number,
    editor: vscode.TextEditor,
    macle: vscode.DecorationOptions[],
    other: vscode.DecorationOptions[]
  ): void {
    const range = new vscode.Range(
      new vscode.Position(block.startLine, 0),
      editor.document.lineAt(endLine).range.end
    );
    (block.initialIncludesMacle ? macle : other).push({ range });
  }

  function applyDirectiveLine(
    kind: string,
    line: number,
    stack: ConditionalBlock[],
    editor: vscode.TextEditor,
    macle: vscode.DecorationOptions[],
    other: vscode.DecorationOptions[]
  ): void {
    if (kind === 'ifdef' || kind === 'ifndef') {
      const parentIncludesMacle = stack.every((block) => block.includeForMacle);
      const includesMacle = parentIncludesMacle && kind === 'ifdef';
      stack.push({
        startLine: line,
        condition: kind === 'ifdef',
        inElse: false,
        parentIncludesMacle,
        includeForMacle: includesMacle,
        initialIncludesMacle: includesMacle,
      });
      return;
    }

    if (kind === 'else') {
      const block = stack[stack.length - 1];
      if (!block) return;
      block.inElse = !block.inElse;
      block.includeForMacle =
        block.parentIncludesMacle && (block.inElse ? !block.condition : block.condition);
      return;
    }

    if (kind === 'endif' && stack.length > 0) {
      pushDirectiveRange(stack.pop()!, line, editor, macle, other);
    }
  }

  function update(editor: vscode.TextEditor): void {
    const stack: ConditionalBlock[] = [];
    const macle: vscode.DecorationOptions[] = [];
    const other: vscode.DecorationOptions[] = [];

    for (let line = 0; line < editor.document.lineCount; line++) {
      const source = editor.document.lineAt(line).text;
      const match = source.match(
        /^\s*(?:\/\/|<!--|\/\*)\s*#(?:(ifdef|ifndef)\s+MP-MACLE\b|(else|endif)\b)/
      );
      if (!match) continue;
      const directive = match[1] ?? match[2];
      if (!directive) continue;
      applyDirectiveLine(directive, line, stack, editor, macle, other);
    }

    const finalLine = Math.max(0, editor.document.lineCount - 1);
    for (const block of stack) {
      pushDirectiveRange(block, finalLine, editor, macle, other);
    }

    editor.setDecorations(macleDecoration, macle);
    editor.setDecorations(otherPlatformDecoration, other);
  }

  return {
    update,
    dispose() {
      macleDecoration.dispose();
      otherPlatformDecoration.dispose();
    },
  };
}
