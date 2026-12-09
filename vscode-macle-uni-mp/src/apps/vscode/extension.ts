import type * as vscode from 'vscode';
import {
  registerLanguageFeatures,
  registerMacleCommands,
  registerWorkspaceWatchers,
  scheduleWelcomeAutoShow,
} from './commands';
import { createExtensionContainer, type ExtensionContainer } from './composition';
import { createStatusBarController } from './status-bar';

let activeContainer: ExtensionContainer | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const statusBar = createStatusBarController();
  const container = createExtensionContainer(context, statusBar);
  activeContainer = container;

  try {
    container.logger.info('=== Macle extension activating ===');
    context.subscriptions.push(
      statusBar.item,
      ...registerLanguageFeatures(context),
      ...registerMacleCommands(context, container),
      ...registerWorkspaceWatchers(context, container, statusBar)
    );
    scheduleWelcomeAutoShow(context, container);
  } catch (error) {
    container.logger.error('Macle extension activation failed', error);
    void container.notifier.error(`Macle extension activation failed: ${String(error)}`);
  }
}

export function deactivate(): void {
  activeContainer?.dispose();
  activeContainer = undefined;
}
