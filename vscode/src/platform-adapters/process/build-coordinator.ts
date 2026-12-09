import type {
  BuildRequest,
  FrameworkBuildStrategy,
  Notifier,
  ProcessHandle,
  ProjectFrameworkKind,
} from '../ports';

export class BuildCoordinator {
  private readonly strategies = new Map<ProjectFrameworkKind, FrameworkBuildStrategy>();
  private activeProcess: ProcessHandle | undefined;

  constructor(
    strategies: FrameworkBuildStrategy[],
    private readonly notifier: Notifier
  ) {
    for (const strategy of strategies) {
      this.strategies.set(strategy.framework, strategy);
    }
  }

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

  stopActive(): void {
    if (this.activeProcess && this.activeProcess.exitCode === null) {
      this.activeProcess.kill();
    }
    this.activeProcess = undefined;
  }

  async startDevBuild(framework: ProjectFrameworkKind, request: BuildRequest): Promise<boolean> {
    if (this.isRunning()) {
      await this.notifier.info('A Macle development build is already running.');
      return false;
    }
    const strategy = this.strategies.get(framework);
    if (!strategy) {
      await this.notifier.error(`Unsupported project framework: ${framework}`);
      return false;
    }
    await strategy.buildDev(request);
    return true;
  }

  async startReleaseBuild(framework: ProjectFrameworkKind, root: string): Promise<boolean> {
    if (this.isRunning()) {
      await this.notifier.info('A Macle build is already running.');
      return false;
    }
    const strategy = this.strategies.get(framework);
    if (!strategy) {
      await this.notifier.error(`Unsupported project framework: ${framework}`);
      return false;
    }
    await strategy.buildRelease(root);
    return true;
  }
}
