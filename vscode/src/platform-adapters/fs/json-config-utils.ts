import type { ProjectFramework } from './project-detection';

function readStringToken(source: string, start: number): { text: string; nextIndex: number } {
  let text = source[start] ?? '';
  let escaped = false;
  let index = start + 1;
  while (index < source.length) {
    const char = source[index] ?? '';
    text += char;
    index += 1;
    if (escaped) {
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (char === '"') {
      break;
    }
  }
  return { text, nextIndex: index };
}

function skipComment(source: string, index: number): number | undefined {
  if (source[index] !== '/') return undefined;
  const next = source[index + 1];
  if (next === '/') {
    let cursor = index + 2;
    while (cursor < source.length && source[cursor] !== '\n') cursor += 1;
    return cursor;
  }
  if (next === '*') {
    let cursor = index + 2;
    while (cursor < source.length && !(source[cursor] === '*' && source[cursor + 1] === '/')) cursor += 1;
    return cursor + 2;
  }
  return undefined;
}

export function parseJsonConfig(source: string): Record<string, unknown> {
  let normalized = '';
  let index = 0;

  while (index < source.length) {
    if (source[index] === '"') {
      const token = readStringToken(source, index);
      normalized += token.text;
      index = token.nextIndex;
      continue;
    }
    const afterComment = skipComment(source, index);
    if (afterComment !== undefined) {
      index = afterComment;
      continue;
    }
    normalized += source[index] ?? '';
    index += 1;
  }

  const parsed = JSON.parse(normalized.replace(/,\s*([}\]])/g, '$1'));
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
}

export function mergeJsonArray(
  existing: unknown,
  entries: Array<Record<string, unknown>>,
  key: string
): Array<Record<string, unknown>> {
  const list = Array.isArray(existing) ? ([...existing] as Array<Record<string, unknown>>) : [];
  for (const entry of entries) {
    const matchIndex = list.findIndex((item) => item?.[key] === entry[key]);
    if (matchIndex >= 0) list[matchIndex] = entry;
    else list.push(entry);
  }
  return list;
}

export function pruneStalePureMacleLaunchConfigs(launch: Record<string, unknown>): void {
  const staleNames = new Set([
    'Macle: Compile & Debug Pure Macle',
    'Macle: Build & Run Pure Macle (Terminal)',
    'Macle: Compile Pure Macle (Debug)',
    'Macle: Run Pure Macle in Simulator',
  ]);
  if (!Array.isArray(launch.configurations)) return;
  launch.configurations = launch.configurations.filter(
    (cfg) => !cfg || typeof cfg !== 'object' || !staleNames.has(String((cfg as Record<string, unknown>).name ?? ''))
  );
}

export function buildLaunchConfigurations(
  framework: ProjectFramework,
  projectRoot: string,
  platform: NodeJS.Platform = process.platform
): Array<Record<string, unknown>> {
  if (framework === 'pure-macle') {
    return [
      {
        name: 'Macle: Build & Run with Simulator',
        type: 'pwa-chrome',
        request: 'launch',
        url: 'http://localhost:30000',
        webRoot: '${workspaceFolder}',
        preLaunchTask: 'Macle: Build & Run with Simulator',
      },
    ];
  }

  const npmExec = platform === 'win32' ? 'npm.cmd' : 'npm';
  if (framework === 'taro-react') {
    return [
      {
        name: 'Macle: Run Taro React in H5',
        type: 'pwa-chrome',
        request: 'launch',
        url: 'http://localhost:10086',
        webRoot: projectRoot,
        preLaunchTask: 'Macle: Start Taro H5',
      },
      {
        name: 'Macle: Debug Taro React in Macle',
        type: 'node',
        request: 'launch',
        runtimeExecutable: npmExec,
        runtimeArgs: ['run', 'dev:macle'],
        cwd: projectRoot,
        console: 'integratedTerminal',
        env: { NODE_ENV: 'development' },
      },
    ];
  }

  return [
    {
      name: 'Macle: Run Vue in H5',
      type: 'pwa-chrome',
      request: 'launch',
      url: 'http://localhost:5173',
      webRoot: projectRoot,
      preLaunchTask: 'Macle: Start Vue H5',
    },
    {
      name: 'Macle: Debug Vue in Macle',
      type: 'node',
      request: 'launch',
      runtimeExecutable: npmExec,
      runtimeArgs: ['run', 'dev:macle'],
      cwd: projectRoot,
      console: 'integratedTerminal',
      env: {
        UNI_PLATFORM: 'mp-weixin',
        UNI_CUSTOM_PLATFORM: 'mp-macle',
        UNI_OUTPUT_DIR: '${workspaceFolder}/dist/dev/mp-macle',
        NODE_ENV: 'development',
      },
    },
  ];
}

export function buildTaskConfigurations(
  framework: ProjectFramework,
  projectName: string
): Array<Record<string, unknown>> {
  if (framework === 'pure-macle') {
    return [
      {
        label: 'Macle: Compile Pure Macle (Debug)',
        type: 'shell',
        command: `macle-compiler -s "\${workspaceFolder}" -t "\${userHome}/.macle/target/compile/${projectName}/app" -d`,
        problemMatcher: [],
      },
      {
        label: 'Macle: Start Simulator',
        type: 'shell',
        command: `macle-simulator -s "\${userHome}/.macle/target/compile/${projectName}" -r "\${workspaceFolder}" || npx --yes @macle-community/simulator-web -s "\${userHome}/.macle/target/compile/${projectName}/app" -p 30000 -w -o`,
        isBackground: true,
        problemMatcher: {
          owner: 'macle-simulator',
          pattern: { regexp: '^' },
          background: {
            activeOnStart: true,
            beginsPattern: '.*(?:Macle|Starting Macle|Simulator running|DevTools listening).*',
            endsPattern: '.*(?:Local URL|http://localhost|Simulator running|DevTools listening).*',
          },
        },
      },
      {
        label: 'Macle: Build & Run with Simulator',
        dependsOrder: 'sequence',
        dependsOn: ['Macle: Compile Pure Macle (Debug)', 'Macle: Start Simulator'],
        problemMatcher: [],
      },
      {
        label: 'Macle: Compile Pure Macle (Release)',
        type: 'shell',
        command: `macle-compiler -s "\${workspaceFolder}" -t "\${userHome}/.macle/target/compile/${projectName}/app"`,
        problemMatcher: [],
      },
    ];
  }

  if (framework === 'taro-react') {
    return [
      {
        label: 'Macle: Start Taro H5',
        type: 'npm',
        script: 'dev:h5',
        isBackground: true,
        problemMatcher: {
          owner: 'taro',
          pattern: { regexp: '^' },
          background: { activeOnStart: true, beginsPattern: '.*', endsPattern: '.*(?:Local|localhost).*' },
        },
      },
      { label: 'Macle: Compile Taro for Macle', type: 'npm', script: 'build:macle', problemMatcher: [] },
    ];
  }

  return [
    {
      label: 'Macle: Start Vue H5',
      type: 'npm',
      script: 'dev:h5',
      isBackground: true,
      problemMatcher: {
        owner: 'uni-app',
        pattern: { regexp: '^' },
        background: { activeOnStart: true, beginsPattern: '.*', endsPattern: '.*(?:Local|localhost).*' },
      },
    },
    { label: 'Macle: Compile Vue for Macle', type: 'npm', script: 'build:macle', problemMatcher: [] },
  ];
}
