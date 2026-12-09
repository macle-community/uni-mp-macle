export interface ReportFinding {
  fileName: string;
  name: string;
  details: string;
  doc: string;
  line?: number;
  kind: 'api' | 'component';
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[char] ?? char;
  });
}

export function safeReferenceUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function renderReport(findings: ReportFinding[], nonce: string): string {
  const rows = findings
    .map(
      (finding, index) => `
        <li>
          <button class="finding" data-index="${index}" type="button">
            <span class="name">${escapeHtml(finding.name)}</span>
            <span class="location">${escapeHtml(finding.fileName)}${finding.line ? `:${finding.line}` : ''}</span>
            <span>${escapeHtml(finding.details)}</span>
          </button>
          ${safeReferenceUrl(finding.doc) ? `<a href="${escapeHtml(safeReferenceUrl(finding.doc)!)}">Reference</a>` : ''}
        </li>`
    )
    .join('');
  const empty = findings.length === 0 ? '<p>No compatibility findings were reported.</p>' : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <title>Macle Compatibility Report</title>
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 1.25rem; }
    h1 { font-size: 1.4rem; }
    ul { list-style: none; padding: 0; }
    li { border-bottom: 1px solid var(--vscode-panel-border); padding: .8rem 0; }
    .finding { display: grid; gap: .3rem; width: 100%; text-align: left; color: inherit; background: transparent; border: 0; padding: .25rem; cursor: pointer; }
    .finding:hover, .finding:focus-visible { background: var(--vscode-list-hoverBackground); outline: 1px solid var(--vscode-focusBorder); }
    .name { font-weight: 600; }
    .location { color: var(--vscode-descriptionForeground); font-family: var(--vscode-editor-font-family); }
    a { color: var(--vscode-textLink-foreground); }
  </style>
</head>
<body>
  <h1>Macle Compatibility Report</h1>
  <p>${findings.length} finding(s). Select a finding to open its source location.</p>
  ${empty}
  <ul>${rows}</ul>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('.finding').forEach((button) => {
      button.addEventListener('click', () => vscode.postMessage({ type: 'open', index: Number(button.dataset.index) }));
    });
  </script>
</body>
</html>`;
}
