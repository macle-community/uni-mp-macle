const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

function loadTsModule(relPath) {
  const fullPath = path.resolve(__dirname, '../..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { code } = esbuild.transformSync(source, { loader: 'ts', format: 'cjs' });
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require,
    __filename: fullPath,
    __dirname: path.dirname(fullPath),
  });
  return mod.exports;
}

const { BuildCoordinator } = loadTsModule('vscode-macle-uni-mp/src/platform-adapters/process/build-coordinator.ts');
const { SimulatorService } = loadTsModule('vscode-macle-uni-mp/src/platform-adapters/simulator/simulator-service.ts');
const { createStructuredLogger, formatLogEntry } = loadTsModule('vscode-macle-uni-mp/src/platform-adapters/process/structured-logger.ts');

function createFakeProcess(opts = {}) {
  const listeners = new Map();
  let killed = false;
  const sent = [];
  return {
    exitCode: opts.exitCode ?? null,
    signalCode: null,
    connected: opts.connected ?? true,
    stdout: null,
    stderr: null,
    on(event, fn) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
      return this;
    },
    emit(event, arg) {
      for (const fn of listeners.get(event) ?? []) fn(arg);
    },
    send(msg) {
      sent.push(msg);
      return true;
    },
    kill() {
      killed = true;
      this.exitCode = 0;
      return true;
    },
    unref() {},
    get killed() {
      return killed;
    },
    get sent() {
      return sent;
    },
  };
}

test('BuildCoordinator dispatches to matching strategy and prevents concurrent builds', async () => {
  const infos = [];
  const errors = [];
  const calls = [];
  const notifier = {
    info: async (msg) => { infos.push(msg); },
    error: async (msg) => { errors.push(msg); },
  };
  const coordinator = new BuildCoordinator(
    [
      {
        framework: 'uni-vue',
        buildDev: async (req) => { calls.push(['dev', req.root, req.preview]); },
        buildRelease: async (root) => { calls.push(['release', root]); },
      },
    ],
    notifier
  );

  assert.equal(await coordinator.startDevBuild('uni-vue', { root: '/app', preview: true }), true);
  assert.deepEqual(calls, [['dev', '/app', true]]);

  const runningProc = createFakeProcess();
  coordinator.setActiveProcess(runningProc);
  assert.equal(coordinator.isRunning(), true);
  assert.equal(await coordinator.startDevBuild('uni-vue', { root: '/app', preview: false }), false);
  assert.equal(infos.length, 1);

  coordinator.stopActive();
  assert.equal(runningProc.killed, true);
  assert.equal(coordinator.isRunning(), false);

  assert.equal(await coordinator.startReleaseBuild('taro-react', '/app'), false);
  assert.equal(errors.length, 1);
});

test('SimulatorService refreshes running IPC simulator or selects first compatible launcher', async () => {
  const logs = [];
  const logger = createStructuredLogger({
    append: (t) => logs.push(t),
    appendLine: (t) => logs.push(t),
    show: () => {},
  });
  const proc = createFakeProcess({ connected: true });
  const launched = [];

  const service = new SimulatorService(
    [
      {
        id: 'disabled',
        canLaunch: () => false,
        launch: async () => { throw new Error('should not launch'); },
      },
      {
        id: 'linux-electron',
        canLaunch: () => true,
        launch: async (req) => {
          launched.push(req);
          return proc;
        },
      },
    ],
    logger
  );

  assert.equal(await service.launch({ outputDir: '/out', rootDir: '/root' }), true);
  assert.equal(launched.length, 1);
  assert.equal(service.isRunning(), true);

  // Second launch should refresh via IPC instead of spawning a new process
  assert.equal(await service.launch({ outputDir: '/out', rootDir: '/root' }), true);
  assert.equal(launched.length, 1);
  assert.deepEqual(proc.sent, ['refresh-simulator']);

  // Exit clears active process
  proc.exitCode = 0;
  proc.emit('exit', 0);
  assert.equal(service.isRunning(), false);
});

test('createStructuredLogger filters by LogLevel and formats error details', () => {
  const lines = [];
  const logger = createStructuredLogger(
    {
      append: (t) => lines.push(t),
      appendLine: (t) => lines.push(t),
      show: () => {},
    },
    'warn'
  );

  logger.debug('hidden debug');
  logger.info('hidden info');
  logger.warn('disk space low');
  logger.error('build crashed', new Error('ENOENT'));

  assert.equal(lines.length, 2);
  assert.match(lines[0], /\[WARN\] disk space low$/);
  assert.match(lines[1], /\[ERROR\] build crashed: ENOENT/);

  const formatted = formatLogEntry('info', 'ready', undefined, new Date('2026-01-01T00:00:00.000Z'));
  assert.equal(formatted, '[2026-01-01T00:00:00.000Z] [INFO] ready');
});
