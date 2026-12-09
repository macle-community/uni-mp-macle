'use strict';

/**
 * Activation smoke test for the VS Code extension.
 *
 * The extension is wired directly to the `vscode` API and has no unit tests of its own. This test
 * loads the real esbuild bundle (vscode-macle-uni-mp/lib/extension.js) with a stubbed `vscode`
 * module and runs activate()/deactivate(), so a wiring mistake made while splitting extension.ts
 * into modules is caught even though `activate()` swallows its own errors.
 *
 * Isolation: HOME/USERPROFILE point at a throwaway directory, so activation cannot touch the real
 * ~/.vscode extensions folder or ~/macle toolkit locations.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { assertExtensionBundleFresh } = require('./helpers/build-freshness.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');
const EXTENSION_DIR = path.join(REPO_ROOT, 'vscode-macle-uni-mp');
const BUNDLE_PATH = path.join(EXTENSION_DIR, 'lib', 'extension.js');

const sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-ext-smoke-'));
process.env.HOME = sandboxHome;
process.env.USERPROFILE = sandboxHome;
test.after(() => fs.rmSync(sandboxHome, { recursive: true, force: true }));

const disposable = () => ({ dispose() {} });

/** Minimal `vscode` stand-in covering exactly the API surface activate() uses. */
function createVscodeStub(workspaceFolders) {
  const record = {
    commands: new Map(),
    treeProviders: new Map(),
    errorMessages: [],
    outputLines: [],
    statusBar: undefined,
    fileWatchers: [],
    channelDisposed: 0,
  };
  const outputChannel = {
    append() {},
    appendLine(line) {
      record.outputLines.push(line);
    },
    show() {},
    dispose() {
      record.channelDisposed++;
    },
  };
  const stub = {
    window: {
      createOutputChannel: () => outputChannel,
      registerTreeDataProvider(id, provider) {
        record.treeProviders.set(id, provider);
        return disposable();
      },
      createStatusBarItem() {
        record.statusBar = {
          text: '',
          tooltip: '',
          command: undefined,
          shown: 0,
          show() {
            this.shown++;
          },
          hide() {},
          dispose() {},
        };
        return record.statusBar;
      },
      createTextEditorDecorationType: () => ({ dispose() {} }),
      visibleTextEditors: [],
      onDidChangeVisibleTextEditors: disposable,
      showErrorMessage(message) {
        record.errorMessages.push(message);
        return Promise.resolve(undefined);
      },
      showInformationMessage: () => Promise.resolve(undefined),
      showWarningMessage: () => Promise.resolve(undefined),
      showQuickPick: () => Promise.resolve(undefined),
      createFileSystemWatcher() {
        const watcher = {
          onDidChange: disposable,
          onDidCreate: disposable,
          onDidDelete: disposable,
          disposed: 0,
          dispose() {
            this.disposed++;
          },
        };
        record.fileWatchers.push(watcher);
        return watcher;
      },
    },
    workspace: {
      onDidChangeConfiguration: disposable,
      textDocuments: [],
      onDidOpenTextDocument: disposable,
      onDidChangeTextDocument: disposable,
      onDidSaveTextDocument: disposable,
      onDidChangeWorkspaceFolders: disposable,
      workspaceFolders,
      getConfiguration: () => ({ get: (_key, fallback) => fallback }),
      createFileSystemWatcher: undefined,
    },
    RelativePattern: class RelativePattern {
      constructor(base, pattern) {
        this.base = base;
        this.pattern = pattern;
      }
    },
    Disposable: class Disposable {
      constructor(dispose) {
        this.dispose = dispose;
      }
    },
    commands: {
      registerCommand(id, callback) {
        record.commands.set(id, callback);
        return disposable();
      },
    },
    languages: {
      createDiagnosticCollection: () => ({ set() {}, delete() {}, dispose() {} }),
      registerCodeActionsProvider: disposable,
      registerCompletionItemProvider: disposable,
    },
    StatusBarAlignment: { Left: 1, Right: 2 },
    CodeActionKind: { QuickFix: 'quickfix' },
    TreeItem: class TreeItem {},
    TreeItemCollapsibleState: { None: 0 },
    ThemeIcon: class ThemeIcon {},
    ThemeColor: class ThemeColor {},
    OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
    debug: { onDidStartDebugSession: disposable },
    tasks: { onDidStartTask: disposable },
    extensions: { getExtension: () => undefined },
  };
  stub.workspace.createFileSystemWatcher = (...args) =>
    stub.window.createFileSystemWatcher(...args);
  return { stub, record };
}

/** Loads a fresh copy of the bundle with `require('vscode')` resolved to the stub. */
function loadExtensionBundle(vscodeStub) {
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, ...rest) {
    return request === 'vscode' ? vscodeStub : originalLoad.call(this, request, ...rest);
  };
  try {
    delete require.cache[require.resolve(BUNDLE_PATH)];
    return require(BUNDLE_PATH);
  } finally {
    Module._load = originalLoad;
  }
}

function createExtensionContext() {
  const globalState = new Map();
  const workspaceState = new Map();
  const memento = (map) => ({
    get: (key) => map.get(key),
    update: async (key, value) => {
      map.set(key, value);
    },
  });
  return {
    subscriptions: [],
    extensionPath: EXTENSION_DIR,
    extension: { packageJSON: { version: '0.0.0-smoke' } },
    globalStorageUri: { fsPath: path.join(sandboxHome, 'global-storage') },
    globalState: memento(globalState),
    workspaceState: memento(workspaceState),
    maps: { globalState, workspaceState },
  };
}

const manifestCommands = () =>
  require(path.join(EXTENSION_DIR, 'package.json')).contributes.commands.map((c) => c.command);

test('vscode extension: lib/extension.js is a fresh bundle of src/', () => {
  assertExtensionBundleFresh();
});

test('vscode extension: activation registers every manifest command and wires the UI', async () => {
  const { stub, record } = createVscodeStub(undefined);
  const extension = loadExtensionBundle(stub);
  const context = createExtensionContext();

  extension.activate(context);

  assert.deepEqual(
    record.errorMessages.filter((m) => m.startsWith('Macle extension activation failed')),
    [],
    'activate() reported an internal failure',
  );
  assert.deepEqual([...record.commands.keys()].sort(), manifestCommands().sort());
  for (const [id, callback] of record.commands) {
    assert.equal(typeof callback, 'function', `command ${id} has no handler`);
  }

  const treeProvider = record.treeProviders.get('macle.tools');
  assert.ok(treeProvider, 'the Macle tools tree view is registered');
  const children = treeProvider.getChildren();
  assert.equal(children.length, 7);
  for (const item of children) assert.ok(record.commands.has(item.command.command));

  assert.equal(record.statusBar.text, '$(play) Macle Preview');
  assert.equal(record.statusBar.command, 'macle.compileAndPreview');
  assert.equal(record.statusBar.shown, 0, 'no workspace folder: status bar stays hidden');
  assert.equal(record.outputLines[0], '=== Macle extension activating ===');
  assert.ok(context.subscriptions.length > 0);

  // The deferred startup check (1 s timer) records the version and shows the welcome flow once.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(context.maps.globalState.get('macle.lastVersion'), '0.0.0-smoke');
  assert.equal(context.maps.globalState.get('macle.welcomeShown'), true);

  assert.doesNotThrow(() => extension.deactivate());
  assert.equal(record.channelDisposed, 1);
  assert.deepEqual(record.errorMessages, [], 'no error dialogs during activation');
});

test('vscode extension: activation in a uni-app workspace starts the compiled-output watcher', async (t) => {
  const project = fs.mkdtempSync(path.join(sandboxHome, 'project-'));
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  fs.writeFileSync(path.join(project, 'src', 'manifest.json'), '{"name":"smoke"}');

  const { stub, record } = createVscodeStub([{ uri: { fsPath: project } }]);
  const extension = loadExtensionBundle(stub);
  const context = createExtensionContext();

  // Runs exactly once: at the end on success, or during teardown if an assertion fails first, so
  // a failure never leaves the output watcher (and the test process) hanging.
  let deactivated = false;
  const deactivateOnce = () => {
    if (deactivated) return;
    deactivated = true;
    extension.deactivate();
  };
  t.after(deactivateOnce);

  extension.activate(context);

  assert.deepEqual(
    record.errorMessages.filter((m) => m.startsWith('Macle extension activation failed')),
    [],
    'activate() reported an internal failure',
  );
  assert.equal(record.fileWatchers.length, 1, 'one VS Code watcher for the compiled output');
  assert.equal(record.statusBar.shown, 1);
  assert.equal(record.statusBar.text, '$(eye) Macle: Watching');
  assert.ok(fs.existsSync(path.join(project, 'dist', 'dev', 'mp-macle')));

  deactivateOnce();
  assert.equal(record.fileWatchers[0].disposed, 1, 'deactivate disposes the watcher');
});
