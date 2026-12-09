import type { SpawnOptions } from 'node:child_process';

export type ProjectFrameworkKind = 'pure-macle' | 'taro-react' | 'uni-vue';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface Logger {
  append(text: string): void;
  appendLine(line: string): void;
  show(preserveFocus?: boolean): void;
  log(level: LogLevel, message: string, error?: unknown): void;
  debug(message: string): void;
  info(message: string): void;
  warn(message: string, error?: unknown): void;
  error(message: string, error?: unknown): void;
}

export interface Notifier {
  info(message: string, ...actions: string[]): Promise<string | undefined>;
  error(message: string, ...actions: string[]): Promise<string | undefined>;
}

export interface ProcessHandle {
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  readonly connected?: boolean;
  readonly stdout: NodeJS.ReadableStream | null;
  readonly stderr: NodeJS.ReadableStream | null;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: 'exit', listener: (code: number | null) => void): this;
  send?(message: string): boolean;
  kill(): boolean;
  unref(): void;
}

export interface ProcessRunner {
  spawn(command: string, args: string[], options?: SpawnOptions): ProcessHandle;
}

export interface BuildRequest {
  root: string;
  preview: boolean;
}

export interface FrameworkBuildStrategy {
  readonly framework: ProjectFrameworkKind;
  buildDev(request: BuildRequest): Promise<void>;
  buildRelease(root: string): Promise<void>;
}

export interface SimulatorLaunchRequest {
  outputDir: string;
  rootDir: string;
}

export interface SimulatorLauncher {
  readonly id: string;
  canLaunch(): boolean;
  launch(request: SimulatorLaunchRequest): Promise<ProcessHandle | undefined>;
}
