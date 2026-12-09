import type * as vscode from 'vscode';
import { createSimulatorLaunchers } from './launchers';
import type { SimulatorHost } from './linux-and-web';
import { SimulatorService } from './simulator-service';

export async function openMacleSimulator(
  outputDir: string,
  context: vscode.ExtensionContext,
  host: SimulatorHost
): Promise<void> {
  host.logger.appendLine(`[Simulator] Opening the Macle desktop simulator (platform: ${process.platform})...`);
  const service = new SimulatorService(createSimulatorLaunchers(context, host), host.logger);
  const currentProc = host.getProcess();
  if (currentProc && currentProc.exitCode === null) {
    service.setActiveProcess(currentProc as never);
  }
  await service.launch({
    outputDir,
    rootDir: host.resolveProjectRoot() || outputDir,
  });
}
