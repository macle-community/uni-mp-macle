import * as vscode from 'vscode';

export interface StatusBarController {
  readonly item: vscode.StatusBarItem;
  updateWatchState(watching: boolean, compiling?: boolean): void;
  syncVisibility(): void;
}

/**
 * Manages the Macle preview/watch status bar item.
 */
export function createStatusBarController(): StatusBarController {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 20);
  item.text = '$(play) Macle Preview';
  item.tooltip = 'Build Pure Macle or uni-app and open in Macle Simulator';
  item.command = 'macle.compileAndPreview';

  const syncVisibility = (): void => {
    if (vscode.workspace.workspaceFolders?.length) item.show();
    else item.hide();
  };

  syncVisibility();

  return {
    item,
    syncVisibility,
    updateWatchState(watching: boolean, compiling = false): void {
      if (compiling) {
        item.text = '$(sync~spin) Macle: Compiling...';
        item.tooltip = 'Auto-recompiling Pure Macle changes...';
      } else if (watching) {
        item.text = '$(eye) Macle: Watching';
        item.tooltip = 'Macle Simulator is active and watching for changes. Click to recompile.';
      } else {
        item.text = '$(play) Macle Preview';
        item.tooltip = 'Build Pure Macle or uni-app and open in Macle Simulator';
      }
    },
  };
}
