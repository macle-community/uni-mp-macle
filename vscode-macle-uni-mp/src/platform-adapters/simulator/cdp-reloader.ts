import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Logger, ProcessHandle } from '../ports';

function lowestDisplaySocket(directory: string, pattern: RegExp): string | undefined {
  let names: string[];
  try {
    names = fs.readdirSync(directory).filter((name) => pattern.test(name));
  } catch {
    return undefined;
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const ownedByUser = (name: string): boolean => {
    try {
      return uid === undefined || fs.statSync(path.join(directory, name)).uid === uid;
    } catch {
      return false;
    }
  };
  names.sort((a, b) => Number(a.replace(/\D/g, '')) - Number(b.replace(/\D/g, '')));
  return names.find(ownedByUser) ?? names[0];
}

function findXAuthority(runtimeDir: string): string | undefined {
  try {
    const sessionCookies = fs
      .readdirSync(runtimeDir)
      .filter((name) => name.startsWith('.mutter-Xwaylandauth.'))
      .map((name) => path.join(runtimeDir, name));
    return [...sessionCookies, path.join(runtimeDir, 'gdm', 'Xauthority')].find((file) =>
      fs.existsSync(file)
    );
  } catch {
    return undefined;
  }
}

export function desktopSimulatorEnv(logger: Logger): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return env;

  // eslint-disable-next-line sonarjs/publicly-writable-directories -- read-only lookup of X11 display socket
  const xSocket = lowestDisplaySocket('/tmp/.X11-unix', /^X\d+$/);
  if (!xSocket) return env;
  env.DISPLAY = `:${xSocket.slice(1)}`;

  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const runtimeDir = process.env.XDG_RUNTIME_DIR || (uid === undefined ? undefined : `/run/user/${uid}`);
  const xAuthority = runtimeDir && !env.XAUTHORITY ? findXAuthority(runtimeDir) : undefined;
  if (xAuthority) env.XAUTHORITY = xAuthority;
  logger.appendLine(`[Simulator] No display was inherited from the editor; using DISPLAY=${env.DISPLAY}.`);
  return env;
}

export function syncCompiledAppToComposeDebug(
  compileApp: string,
  debugApp: string,
  logger: Logger
): void {
  try {
    if (!fs.existsSync(compileApp) || !fs.existsSync(path.dirname(debugApp))) return;
    fs.cpSync(compileApp, debugApp, { recursive: true, force: true });
  } catch (err) {
    logger.appendLine(`[Macle] Failed to sync compiled app to compose debug dir: ${String(err)}`);
  }
}

export async function reloadSimulatorViaCdp(ports: number[]): Promise<void> {
  const fetchFn = (globalThis as unknown as { fetch?: typeof fetch }).fetch;
  const WsCtor = (globalThis as unknown as { WebSocket?: typeof WebSocket }).WebSocket;
  if (typeof fetchFn !== 'function' || typeof WsCtor !== 'function') return;

  for (const p of ports) {
    try {
      const res = await fetchFn(`http://127.0.0.1:${p}/json`, {
        signal: AbortSignal.timeout(400),
      });
      if (!res.ok) continue;
      const targets = (await res.json()) as Array<{
        type?: string;
        webSocketDebuggerUrl?: string;
      }>;
      const webview = targets.find((t) => t.type === 'webview' && t.webSocketDebuggerUrl);
      if (!webview?.webSocketDebuggerUrl) continue;

      await new Promise<void>((resolve) => {
        const ws = new WsCtor(webview.webSocketDebuggerUrl!);
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // ignore
          }
          resolve();
        }, 800);
        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              id: 1,
              method: 'Page.reload',
              params: { ignoreCache: true },
            })
          );
        };
        ws.onmessage = () => {
          clearTimeout(timer);
          try {
            ws.close();
          } catch {
            // ignore
          }
          resolve();
        };
        ws.onerror = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    } catch {
      // port not listening or not a CDP endpoint
    }
  }
}

export function requestSimulatorRefresh(simulatorProcess: ProcessHandle | undefined): void {
  if (!simulatorProcess || simulatorProcess.exitCode !== null || !simulatorProcess.connected) return;
  try {
    simulatorProcess.send?.('refresh-simulator');
  } catch {
    // ignore a simulator that already closed its channel
  }
}

export function notifySimulatorReload(
  simulatorProcess: ProcessHandle | undefined,
  port = 30000
): void {
  requestSimulatorRefresh(simulatorProcess);
  void reloadSimulatorViaCdp([port, 30002, 30003]);
  for (const p of [port, 30001, 30002]) {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: p,
        path: '/api/recompile',
        method: 'POST',
        timeout: 1000,
      },
      () => {}
    );
    req.on('error', () => {});
    req.end();
  }
}
