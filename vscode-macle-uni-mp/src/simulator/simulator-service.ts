import type { Logger, ProcessHandle, SimulatorLauncher, SimulatorLaunchRequest } from '../ports';

export class SimulatorService {
  private activeProcess: ProcessHandle | undefined;

  constructor(
    private readonly launchers: SimulatorLauncher[],
    private readonly logger: Logger
  ) {}

  getActiveProcess(): ProcessHandle | undefined {
    return this.activeProcess;
  }

  setActiveProcess(processHandle: ProcessHandle | undefined): void {
    this.activeProcess = processHandle;
  }

  clearIfActive(processHandle: ProcessHandle): void {
    if (this.activeProcess === processHandle) {
      this.activeProcess = undefined;
    }
  }

  isRunning(): boolean {
    return Boolean(this.activeProcess && this.activeProcess.exitCode === null);
  }

  requestRefresh(): boolean {
    if (!this.activeProcess || this.activeProcess.exitCode !== null || !this.activeProcess.connected) {
      return false;
    }
    try {
      this.activeProcess.send?.('refresh-simulator');
      return true;
    } catch {
      return false;
    }
  }

  stop(): void {
    if (this.activeProcess && this.activeProcess.exitCode === null) {
      this.activeProcess.kill();
    }
    this.activeProcess = undefined;
  }

  async launch(request: SimulatorLaunchRequest): Promise<boolean> {
    if (this.requestRefresh()) {
      this.logger.appendLine('Refreshed running Macle simulator window.');
      return true;
    }
    const launcher = this.launchers.find((candidate) => candidate.canLaunch());
    if (!launcher) {
      this.logger.appendLine('No compatible Macle simulator launcher available.');
      return false;
    }
    const handle = await launcher.launch(request);
    if (handle) {
      this.activeProcess = handle;
      handle.on('exit', () => this.clearIfActive(handle));
    }
    return true;
  }
}
