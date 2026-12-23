import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface UniCliTarget {
  readonly uniPlatform: 'mp-weixin' | 'h5';
  readonly customPlatform: 'mp-macle' | 'h5-macle';
}

export interface UniInvocation {
  readonly binaryPath: string;
  readonly command: string;
  readonly args: string[];
  readonly env: NodeJS.ProcessEnv;
}

export const MACLE_MP_TARGET: UniCliTarget = {
  uniPlatform: 'mp-weixin',
  customPlatform: 'mp-macle',
};

export const MACLE_H5_TARGET: UniCliTarget = {
  uniPlatform: 'h5',
  customPlatform: 'h5-macle',
};

export function resolveUniBinary(cwd: string, platform: NodeJS.Platform = process.platform): string {
  const binName = platform === 'win32' ? 'uni.cmd' : 'uni';
  return path.resolve(cwd, 'node_modules', '.bin', binName);
}

export function buildUniInvocation(
  target: UniCliTarget,
  argv: readonly string[],
  cwd: string = process.cwd(),
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): UniInvocation {
  const isBuild = argv.includes('build');
  const mode = isBuild ? 'build' : 'dev';
  const uniArgs = isBuild ? ['build', '-p', target.uniPlatform] : ['-p', target.uniPlatform];
  const binaryPath = resolveUniBinary(cwd, platform);
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    UNI_PLATFORM: target.uniPlatform,
    UNI_CUSTOM_PLATFORM: target.customPlatform,
    UNI_OUTPUT_DIR: path.resolve(cwd, 'dist', mode, target.customPlatform),
    NODE_ENV: isBuild ? 'production' : 'development',
  };

  return {
    binaryPath,
    command: binaryPath,
    args: uniArgs,
    env,
  };
}

export function runUniCli(
  target: UniCliTarget,
  argv: readonly string[] = process.argv.slice(2),
  cwd: string = process.cwd()
): void {
  const invocation = buildUniInvocation(target, argv, cwd);
  if (!fs.existsSync(invocation.binaryPath)) {
    console.error(
      `[uni-macle] Could not find uni CLI at ${invocation.binaryPath}. Run "npm install" in your project root first.`
    );
    process.exit(1);
  }

  if (argv.includes('build') && invocation.env.UNI_OUTPUT_DIR && fs.existsSync(invocation.env.UNI_OUTPUT_DIR)) {
    fs.rmSync(invocation.env.UNI_OUTPUT_DIR, { recursive: true, force: true });
  }

  const child = spawn(invocation.command, invocation.args, {
    stdio: 'inherit',
    env: invocation.env,
  });

  child.on('error', (error) => {
    console.error(`[uni-macle] Failed to launch uni CLI: ${error.message}`);
    process.exit(1);
  });

  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}
