'use strict';

/**
 * Registry of golden (characterization) cases.
 *
 * Every case maps a committed fixture (or an inline input matrix) to a deterministic text snapshot
 * of what the CURRENT compiler produces. The snapshots live in ./expected and were captured from
 * the pre-refactor build. They are the proof that the phase-1 refactor preserves behaviour:
 * a failing golden means behaviour changed, never that the snapshot is "out of date".
 *
 * This file is shared by:
 *   - golden.test.cjs  (compares snapshots, part of `npm test`)
 *   - update.cjs       (regenerates snapshots; deliberate use only)
 *
 * Rules for adding cases:
 *   - deterministic: no clocks, no random values, no network, no dependence on the machine
 *     (absolute paths are normalised to <TMP> / <REPO>, timestamps are scrubbed explicitly);
 *   - hermetic: filesystem work happens in a throwaway temp root, never in the repository.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const LIB_DIR = path.join(REPO_ROOT, 'lib');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');

/** Environment variables the plugin reads at call time. Cleared around every env-sensitive case. */
const MACLE_ENV_KEYS = [
  'UNI_CUSTOM_PLATFORM',
  'UNI_PLATFORM',
  'UNI_OUTPUT_DIR',
  'UNI_INPUT_DIR',
  'NODE_ENV',
  'UNI_MACLE_SOURCE_MAPS',
];

/* ------------------------------------------------------------------ helpers */

function fixture(name) {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

function listFixtures(prefix) {
  return fs
    .readdirSync(FIXTURES_DIR)
    .filter((name) => name.startsWith(prefix))
    .sort();
}

function json(value) {
  return JSON.stringify(value);
}

/** Loads the compiled compiler. Called lazily so a missing build fails with one clear error. */
function loadLib() {
  const load = (...segments) => require(path.join(LIB_DIR, ...segments));
  return {
    plugin: load('index.js'),
    rules: load('rules.js'),
    reporter: load('reporter.js'),
    template: load('transformers', 'template.js'),
    style: load('transformers', 'style.js'),
    script: load('transformers', 'script.js'),
  };
}

async function withEnv(vars, fn) {
  const saved = MACLE_ENV_KEYS.map((key) => [key, process.env[key]]);
  for (const key of MACLE_ENV_KEYS) delete process.env[key];
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withCwd(dir, fn) {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

async function withCleanEnv(fn) {
  return withEnv({}, fn);
}

async function captureConsole(method, fn) {
  const lines = [];
  const original = console[method];
  console[method] = (...args) => {
    lines.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(' '));
  };
  try {
    const result = await fn();
    return { result, lines };
  } finally {
    console[method] = original;
  }
}

async function withTempRoot(fn) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'macle-golden-')));
  try {
    const output = await fn(root);
    return String(output).split(root).join('<TMP>');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

/** Deterministic listing of a directory tree: `<relative path>  <json-quoted content>`. */
function snapshotTree(root) {
  if (!fs.existsSync(root)) return '<missing>';
  const lines = [];
  const walk = (dir, relative) => {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);
      const relativePath = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        lines.push(`${relativePath}/`);
        walk(absolute, relativePath);
      } else if (entry.isFile()) {
        lines.push(`${relativePath}  ${json(fs.readFileSync(absolute, 'utf8'))}`);
      } else {
        lines.push(`${relativePath}  <non-regular-file>`);
      }
    }
  };
  walk(root, '');
  return lines.length > 0 ? lines.join('\n') : '<empty>';
}

/* ------------------------------------------------------------------ template */

const TEMPLATE_EDGE_INPUTS = [
  ['empty string', ''],
  ['undefined', undefined],
  ['null', null],
  ['number', 42],
  ['plain text', 'hello wx:if'],
  ['less-than in text', 'a < b'],
  ['lone < at end', 'view <'],
  ['unclosed tag', '<view wx:if="{{ok}}"'],
  ['unclosed mustache', '{{a <view wx:if>'],
  ['unclosed comment', '<!-- wx:if'],
  ['mustache before directive text', '{{a}} wx:if'],
  ['already macle', '<view ma:if="{{ok}}"><sjs module="m" /></view>'],
  ['single-quoted attribute', '<view data-tpl=\'wx:{{x}}\' wx:for="{{list}}">'],
  ['closing tag with directive', '</view wx:if>'],
  ['uppercase directive', '<view WX:IF="{{ok}}">'],
  ['wx- prefix in tag name', '<wx-view />'],
  ['directive with empty name', '<view wx:="{{x}}">'],
  ['multiline tag', '<view\n  wx:if="{{ok}}"\n  wx:for="{{list}}"\n>'],
];

function templateCases() {
  const cases = listFixtures('template-').map((file) => ({
    name: `${file}.maml`,
    compute: (lib) => lib.template.transformWxmlToMaml(fixture(file)),
  }));

  cases.push({
    name: 'template-edge-inputs.txt',
    compute: (lib) =>
      TEMPLATE_EDGE_INPUTS.map(([label, input]) =>
        [
          `## ${label}`,
          `input:  ${json(input === undefined ? '<undefined>' : input)}`,
          `output: ${json(lib.template.transformWxmlToMaml(input))}`,
        ].join('\n'),
      ).join('\n\n'),
  });

  return cases;
}

/* --------------------------------------------------------------------- style */

const STYLE_EDGE_INPUTS = ['@import "./a.wxss";\n.x { padding: 1rem; }'];
const STYLE_OPTIONS = [
  ['default options', undefined],
  ['empty options', {}],
  ['rem2rpx false', { rem2rpx: false }],
  ['rem2rpx true', { rem2rpx: true }],
  ['rem2rpx null', { rem2rpx: null }],
  ['rem2rpx 0', { rem2rpx: 0 }],
  ['rem2rpx -3', { rem2rpx: -3 }],
  ['rem2rpx NaN', { rem2rpx: NaN }],
  ['rem2rpx Infinity', { rem2rpx: Infinity }],
  ['rem2rpx 0.5', { rem2rpx: 0.5 }],
  ['rem2rpx 50', { rem2rpx: 50 }],
  ['rem2rpx 32 (explicit default)', { rem2rpx: 32 }],
];
const NON_STRING_INPUTS = [
  ['undefined', undefined],
  ['null', null],
  ['number', 1],
  ['object', { toString: null }],
];
const APP_MASS_INPUTS = [
  ['empty', ''],
  ['no page rule', '.a { color: red; }'],
  ['page rule with height', 'page { height: 100%; }\n.a { color: red; }'],
  ['page rule compact with height', 'page{height:50%}.a{}'],
  ['page rule without height', 'page { color: red; }'],
  ['page rule inside media query', '@media (min-width:1px){ page { height: 50% } }\n.a{}'],
  ['class containing the word page', '.page { height: 1px }'],
  ['selector starting with the word page', 'pageage { height: 1px }'],
  ['extra whitespace in page rule', 'page  {height:1px}'],
  ['height mentioned outside the page rule', 'page { color: red; }\n.b { height: 2px }'],
];

function styleCases() {
  const cases = listFixtures('style-').map((file) => ({
    name: `${file}.mass`,
    compute: (lib) => lib.style.transformWxssToMass(fixture(file)),
  }));

  cases.push({
    name: 'style-rem-options.txt',
    compute: (lib) =>
      STYLE_OPTIONS.map(([label, options]) =>
        [
          `## ${label}`,
          `output: ${json(lib.style.transformWxssToMass(fixture('style-rem.wxss'), options))}`,
        ].join('\n'),
      ).join('\n\n'),
  });

  cases.push({
    name: 'style-edge-inputs.txt',
    compute: (lib) =>
      [
        ...NON_STRING_INPUTS.map(([label, input]) =>
          [
            `## non-string input: ${label}`,
            `transformWxssToMass: ${json(lib.style.transformWxssToMass(input))}`,
            `transformWxmlToMaml: ${json(lib.template.transformWxmlToMaml(input))}`,
          ].join('\n'),
        ),
        ...STYLE_EDGE_INPUTS.map((input) =>
          [
            '## idempotence: transforming output a second time',
            `once:  ${json(lib.style.transformWxssToMass(input))}`,
            `twice: ${json(lib.style.transformWxssToMass(lib.style.transformWxssToMass(input)))}`,
          ].join('\n'),
        ),
      ].join('\n\n'),
  });

  cases.push({
    name: 'style-app-mass-page-height.txt',
    compute: (lib) =>
      [
        ...APP_MASS_INPUTS.map(([label, input]) =>
          [
            `## ${label}`,
            `input:  ${json(input)}`,
            `output: ${json(lib.style.injectAppMassFixes(input))}`,
            `again:  ${json(lib.style.injectAppMassFixes(lib.style.injectAppMassFixes(input)))}`,
          ].join('\n'),
        ),
      ].join('\n\n'),
  });

  return cases;
}

/* -------------------------------------------------------------------- script */

function scriptCases() {
  const cases = listFixtures('script-').map((file) => ({
    name: `${file}.out`,
    async compute(lib) {
      const { result, lines } = await captureConsole('warn', () =>
        lib.script.transformJsToMacle(fixture(file), file),
      );
      return [
        '===== code =====',
        result.code,
        '',
        '===== calledApis =====',
        json(result.calledApis, null, 2),
        '',
        '===== console.warn =====',
        lines.length > 0 ? lines.join('\n') : '<none>',
        '',
      ].join('\n');
    },
  }));

  cases.push({
    name: 'script-edge-inputs.txt',
    async compute(lib) {
      const inputs = [
        ['undefined', undefined],
        ['null', null],
        ['number', 1],
        ['empty string', ''],
        ['whitespace only', '   \n  '],
        ['default filename', 'wx.login({});'],
      ];
      const blocks = [];
      for (const [label, input] of inputs) {
        const { result, lines } = await captureConsole('warn', () =>
          label === 'default filename'
            ? lib.script.transformJsToMacle(input)
            : lib.script.transformJsToMacle(input, `${label}.js`),
        );
        blocks.push(
          [
            `## ${label}`,
            `code:      ${json(result.code)}`,
            `apis:      ${json(result.calledApis)}`,
            `warnings:  ${json(lines)}`,
          ].join('\n'),
        );
      }
      return blocks.join('\n\n');
    },
  });

  return cases;
}

/* -------------------------------------------------------------------- plugin */

function serializeBundle(bundle) {
  const serialized = {};
  for (const key of Object.keys(bundle).sort(byString)) {
    const item = bundle[key];
    serialized[key] =
      'code' in item
        ? { type: item.type, fileName: item.fileName, code: item.code }
        : { type: item.type, fileName: item.fileName, source: String(item.source) };
  }
  return json(serialized, null, 2);
}

const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const PROJECT_CONFIG_INPUTS = [
  ['empty object', {}],
  ['setting without es flags', { appid: 'a', setting: { urlCheck: false } }],
  ['es6 false', { setting: { es6: false } }],
  ['es5 true', { setting: { es5: true } }],
  ['both flags set', { setting: { es5: true, es6: true } }],
  ['non-boolean es6', { setting: { es6: 'yes' } }],
  ['null setting', { setting: null }],
  ['array setting', { setting: [1] }],
  ['string setting', { setting: 'x' }],
  ['no setting key', { appid: 'a' }],
  ['array root', [1]],
  ['null root', null],
  ['string root', 'str'],
  ['number root', 3],
];
const PROJECT_CONFIG_OPTIONS = [
  ['es5 option undefined', undefined],
  ['es5 option true', true],
  ['es5 option false', false],
];
const PROJECT_CONFIG_RAW_INPUTS = [
  ['invalid json', '{'],
  ['empty string', ''],
  ['whitespace json', '  {"setting":{}}  '],
];

function bundleSnapshotCase() {
  return {
    name: 'plugin-generate-bundle.txt',
    async compute(lib) {
      return withCleanEnv(async () => {
        const bundle = require(path.join(FIXTURES_DIR, 'plugin-bundle.cjs'));
        const plugin = lib.plugin({ isAutoOpenReport: false });
        const config = plugin.config();
        plugin.buildStart();
        plugin.generateBundle.call({}, { format: 'cjs' }, bundle);
        return [
          `plugin: ${plugin.name} (enforce: ${plugin.enforce})`,
          `config: ${json(config)}`,
          '',
          serializeBundle(bundle),
          '',
        ].join('\n');
      });
    },
  };
}

function configMatrixCase() {
  const scenarios = [
    ['no Macle env', {}, {}],
    ['UNI_CUSTOM_PLATFORM=mp-macle, dev', { UNI_CUSTOM_PLATFORM: 'mp-macle' }, {}],
    [
      'UNI_CUSTOM_PLATFORM=mp-macle, production',
      { UNI_CUSTOM_PLATFORM: 'mp-macle', NODE_ENV: 'production' },
      {},
    ],
    [
      'absolute UNI_OUTPUT_DIR ending in mp-weixin',
      { UNI_CUSTOM_PLATFORM: 'mp-macle', UNI_OUTPUT_DIR: '/abs/out/mp-weixin' },
      {},
    ],
    [
      'UNI_OUTPUT_DIR with trailing separator',
      { UNI_CUSTOM_PLATFORM: 'mp-macle', UNI_OUTPUT_DIR: '/abs/out/mp-weixin/' },
      {},
    ],
    [
      'relative UNI_OUTPUT_DIR not ending in mp-weixin',
      { UNI_CUSTOM_PLATFORM: 'mp-macle', UNI_OUTPUT_DIR: 'custom-out' },
      {},
    ],
    ['forceMacleOutDir without env', {}, { forceMacleOutDir: true }],
    [
      'forceMacleOutDir with UNI_OUTPUT_DIR',
      { UNI_OUTPUT_DIR: '/abs/out/mp-weixin' },
      { forceMacleOutDir: true },
    ],
    ['sourceMaps option', { UNI_CUSTOM_PLATFORM: 'mp-macle' }, { sourceMaps: true }],
    [
      'UNI_MACLE_SOURCE_MAPS=true',
      { UNI_CUSTOM_PLATFORM: 'mp-macle', UNI_MACLE_SOURCE_MAPS: 'true' },
      {},
    ],
    [
      'UNI_MACLE_SOURCE_MAPS=false with sourceMaps option',
      { UNI_CUSTOM_PLATFORM: 'mp-macle', UNI_MACLE_SOURCE_MAPS: 'false' },
      { sourceMaps: true },
    ],
    ['UNI_PLATFORM=mp-weixin only', { UNI_PLATFORM: 'mp-weixin' }, {}],
    [
      'UNI_PLATFORM=h5 falls through to the H5 plugin (documented behaviour)',
      { UNI_PLATFORM: 'h5' },
      {},
    ],
    ['UNI_CUSTOM_PLATFORM=h5-macle selects the H5 plugin', { UNI_CUSTOM_PLATFORM: 'h5-macle' }, {}],
    [
      'UNI_CUSTOM_PLATFORM=mp-macle wins over UNI_PLATFORM=h5 (checked first)',
      { UNI_CUSTOM_PLATFORM: 'mp-macle', UNI_PLATFORM: 'h5' },
      {},
    ],
    ['h5.forceH5Macle selects the H5 plugin', {}, { h5: { forceH5Macle: true } }],
    [
      'H5 absolute UNI_OUTPUT_DIR',
      { UNI_CUSTOM_PLATFORM: 'h5-macle', UNI_OUTPUT_DIR: '/abs/out/h5' },
      {},
    ],
  ];

  return {
    name: 'plugin-factory-and-config.txt',
    async compute(lib) {
      const blocks = [];
      for (const [label, env, options] of scenarios) {
        await withEnv(env, async () => {
          const plugin = lib.plugin(options);
          const config = plugin.config();
          const serialized =
            config === undefined
              ? '<undefined>'
              : JSON.stringify(config).split(REPO_ROOT).join('<REPO>');
          blocks.push(
            [
              `## ${label}`,
              `options: ${json(options)}`,
              `plugin:  ${plugin.name} (enforce: ${plugin.enforce}, has configResolved: ${typeof plugin.configResolved}, has closeBundle: ${typeof plugin.closeBundle})`,
              `config:  ${serialized}`,
              `UNI_OUTPUT_DIR after config(): ${process.env.UNI_OUTPUT_DIR === undefined ? '<unset>' : json(process.env.UNI_OUTPUT_DIR).split(REPO_ROOT).join('<REPO>')}`,
            ].join('\n'),
          );
        });
      }
      blocks.push(
        `## static h5 property`,
        `typeof uniMaclePlugin.h5: ${typeof lib.plugin.h5}`,
        `default export === factory: ${lib.plugin.default === undefined ? 'n/a (CJS export =)' : lib.plugin.default === lib.plugin}`,
      );
      return blocks.join('\n\n');
    },
  };
}

const asset = (fileName, source) => ({ type: 'asset', fileName, source });

/** Runs one asset through generateBundle and returns what the plugin left in the bundle. */
function transformSingleAsset(lib, fileName, source, options) {
  const bundle = { [fileName]: asset(fileName, source) };
  const plugin = lib.plugin({ isAutoOpenReport: false, ...options });
  plugin.generateBundle.call({}, { format: 'cjs' }, bundle);
  return Object.keys(bundle)
    .sort(byString)
    .map((key) => {
      const item = bundle[key];
      const body = 'code' in item ? item.code : String(item.source);
      return `${key}: ${json(body)}`;
    })
    .join('\n');
}

function projectConfigMatrixCase() {
  return {
    name: 'plugin-project-config-matrix.txt',
    async compute(lib) {
      const blocks = [];
      for (const [label, value] of PROJECT_CONFIG_INPUTS) {
        const source = json(value);
        for (const [optionLabel, es5] of PROJECT_CONFIG_OPTIONS) {
          const options = es5 === undefined ? {} : { es5 };
          blocks.push(
            [
              `## ${label} | ${optionLabel}`,
              `input:  ${source}`,
              `output: ${transformSingleAsset(lib, 'project.config.json', source, options)}`,
            ].join('\n'),
          );
        }
      }
      for (const [label, source] of PROJECT_CONFIG_RAW_INPUTS) {
        blocks.push(
          [
            `## raw input: ${label}`,
            `input:  ${json(source)}`,
            `output: ${transformSingleAsset(lib, 'project.config.json', source, {})}`,
          ].join('\n'),
        );
      }
      return withCleanEnv(async () => blocks.join('\n\n'));
    },
  };
}

/* --------------------------------------------- plugin: closeBundle on disk */

/**
 * closeBundle performs the leaked-`mp-weixin` migration and writes the report. Each scenario runs
 * in its own temp root and snapshots the resulting tree, so file moves/overwrites are pinned.
 */
const CLOSE_BUNDLE_SCENARIOS = [
  {
    title: 'leaked static + extra entries, empty target',
    files: {
      'project/static/src.txt': 'project static',
      'dist/dev/mp-weixin/static/leaked.js': 'leaked static',
      'dist/dev/mp-weixin/extra.js': 'leaked extra',
      'dist/dev/mp-weixin/nested/deep.txt': 'leaked nested',
    },
  },
  {
    title: 'collisions: static is overwritten, other entries are skipped',
    files: {
      'project/static/src.txt': 'project static',
      'dist/dev/mp-macle/app.js': 'existing target app',
      'dist/dev/mp-macle/static/keep.js': 'existing target static',
      'dist/dev/mp-weixin/static/keep.js': 'leaked static (wins)',
      'dist/dev/mp-weixin/static/new.js': 'leaked new static',
      'dist/dev/mp-weixin/app.js': 'leaked app (loses)',
      'dist/dev/mp-weixin/newfile.js': 'leaked new file',
      'dist/dev/mp-weixin/nested/inner/existing.js': 'leaked nested new',
    },
  },
  {
    title: 'no leaked dir: project static is copied when target static is missing',
    files: {
      'project/static/a.txt': 'project static a',
      'project/static/nested/b.txt': 'project static b',
    },
  },
  {
    title: 'no leaked dir: target static present, project static is not copied',
    files: {
      'project/static/a.txt': 'project static a',
      'dist/dev/mp-macle/static/exists.txt': 'existing',
    },
  },
  {
    title: 'custom outDir (not mp-macle): no migration, no static copy',
    outDir: (root) => path.join(root, 'dist', 'custom'),
    files: {
      'project/static/a.txt': 'project static a',
      'dist/dev/mp-weixin/static/leaked.js': 'leaked static stays',
      'dist/custom/app.js': 'existing',
    },
  },
  {
    title: 'UNI_INPUT_DIR overrides the entry root used for the static copy',
    env: (root) => ({ UNI_INPUT_DIR: path.join(root, 'input') }),
    files: {
      'project/static/ignored.txt': 'project static (ignored)',
      'input/static/in.txt': 'input static',
    },
  },
  {
    title: 'factory created with UNI_CUSTOM_PLATFORM=mp-macle: outDir comes from UNI_OUTPUT_DIR',
    factoryEnv: (root) => ({
      UNI_CUSTOM_PLATFORM: 'mp-macle',
      UNI_OUTPUT_DIR: path.join(root, 'dist', 'dev', 'mp-weixin'),
    }),
    resolved: (root) => ({
      root: path.join(root, 'project'),
      build: { outDir: 'ignored-by-plugin' },
    }),
    files: {
      'project/static/src.txt': 'project static',
      'dist/dev/mp-weixin/static/leaked.js': 'leaked static',
    },
  },
  {
    title: 'vendor viewer template is copied into the report root',
    view: true,
    files: {
      'dist/dev/mp-macle/macle-report/report/js/old.js': 'stale report file',
    },
  },
];

function closeBundleCases() {
  return CLOSE_BUNDLE_SCENARIOS.map((scenario) => ({
    name: `plugin-close-bundle-${slug(scenario.title)}.txt`,
    async compute(lib) {
      return withTempRoot(async (root) => {
        for (const [relative, content] of Object.entries(scenario.files)) {
          writeFile(path.join(root, relative), content);
        }
        const project = path.join(root, 'project');
        const outDir = scenario.outDir
          ? scenario.outDir(root)
          : path.join(root, 'dist', 'dev', 'mp-macle');
        const viewDir = path.join(root, 'vendor-view');
        if (scenario.view) {
          writeFile(path.join(viewDir, 'index.html'), '<html>vendor viewer</html>\n');
          writeFile(path.join(viewDir, 'js', 'data.js'), '// stale data\n');
          writeFile(path.join(viewDir, 'css', 'index.css'), '.x{}\n');
        } else {
          writeFile(path.join(viewDir, 'placeholder.txt'), 'unused');
        }
        const options = {
          isAutoOpenReport: false,
          viewTemplateDir: scenario.view ? viewDir : path.join(root, 'missing-view'),
        };

        const run = async () => {
          const plugin = lib.plugin(options);
          const resolved = scenario.resolved
            ? scenario.resolved(root)
            : { root: project, build: { outDir } };
          plugin.configResolved(resolved);
          plugin.buildStart();
          const { lines } = await captureConsole('log', () => plugin.closeBundle());
          return lines;
        };
        const logs = scenario.factoryEnv
          ? await withEnv(scenario.factoryEnv(root), run)
          : scenario.env
            ? await withEnv(scenario.env(root), run)
            : await withCleanEnv(run);

        const sections = [
          `## ${scenario.title}`,
          '',
          '### dist',
          snapshotTree(path.join(root, 'dist')),
        ];
        for (const extra of ['project', 'input']) {
          const staticDir = path.join(root, extra, 'static');
          if (fs.existsSync(staticDir))
            sections.push('', `### ${extra}/static`, snapshotTree(staticDir));
        }
        sections.push('', '### console.log', logs.join('\n'));
        return sections.join('\n');
      });
    },
  }));
}

const slug = (title) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/* ------------------------------------------------------------------ reporter */

const REPORTER_TEMPLATE =
  '<view wx:if="{{ok}}" bindtap="{{fn}}">hi</view>' +
  '<swiper previous-margin="1px" circular><swiper-item /></swiper>' +
  '<canvas /><canvas id="c" /><div>x</div>' +
  '<button open-type="share" lang="en" size="mini">b</button>' +
  '<scroll-view scroll-y enable-flex refresher-enabled>x</scroll-view>' +
  '<MAUI-BUTTON type="primary" />';

const REPORTER_SCRIPT = [
  "wx.request({ url: 'https://x', enableHttp2: true, responseType: 'text', success(res) { console.log(res.statusCode); } });",
  "wx.getLocation({ type: 'wgs84', altitude: true });",
  "wx.openDocument({ filePath: 'a.pdf', showMenu: true });",
  "wx.login({ scopes: ['AUTH_BASE'] });",
  "wx.getUserProfile({ desc: 'why' });",
  'wx.getSystemInfoSync();',
  'wx.getSystemSetting();',
  'wx.chooseImage({ count: 1 });',
  'wx.onPageNotFound(() => {});',
  'wx.totallyUnknownApi({ a: 1 });',
  'wx.createApp({});',
  'wx.createPage(Page);',
  'const fsm = wx.getFileSystemManager();',
  "fsm.getFileInfo({ filePath: 'a', digestAlgorithm: 'md5' });",
  "fsm.readFile({ filePath: 'a' });",
].join('\n');

const REPORTER_JSON_RECORDS = [
  [
    'app.json',
    json({
      pages: ['pages/index/index'],
      subPackages: [{ root: 'sub', pages: ['a/index'], name: 'sub', independent: true }],
      window: {
        navigationBarTitleText: 'Golden App',
        backgroundTextStyle: 'light',
        navigationBarBackgroundColor: '#fff',
      },
      tabBar: { list: [], position: 'bottom', custom: true },
      networkTimeout: { request: 10000 },
      debug: true,
      pages2: 1,
      usingComponents: {},
    }),
  ],
  [
    'app-lowercase-subpackages.json',
    json({ window: {}, subpackages: [{ root: 'sub', pages: [] }] }),
  ],
  [
    'pages/index/index.json',
    json({
      navigationBarTitleText: 'Home',
      backgroundColor: '#fff',
      disableScroll: true,
      usingComponents: {},
    }),
  ],
  ['pages/all-unsupported/index.json', json({ backgroundColor: '#fff', disableScroll: true })],
  ['components/x/index.json', json({ component: true, usingComponents: {} })],
  ['pages/bad/index.json', '{ not json'],
  ['pages/array/index.json', '[1,2]'],
  ['pages/null/index.json', 'null'],
  ['pages/string/index.json', '"text"'],
  ['app-empty.json', '{}'],
];

async function reporterRun(lib, root, reporterOptions) {
  const entryDir = path.join(root, 'project');
  const viewDir = path.join(root, 'vendor-view');
  writeFile(path.join(viewDir, 'index.html'), '<html><body>vendor viewer</body></html>\n');
  writeFile(path.join(viewDir, 'js', 'data.js'), '// stale data written before the report\n');
  writeFile(path.join(viewDir, 'css', 'index.css'), '.x{}\n');

  const writeReportInto = async (reportOutDir) => {
    const { lines } = await captureConsole('log', () =>
      reporter.writeReport(entryDir, reportOutDir),
    );
    return { logs: lines, tree: snapshotTree(reportOutDir) };
  };

  // isAutoOpenReport stays false: the vendor viewer exists here, so auto-open would launch a browser.
  const reporter = new lib.reporter.MacleReporter(lib.rules, {
    viewTemplateDir: viewDir,
    ...reporterOptions,
    isAutoOpenReport: false,
  });
  reporter.reset();
  reporter.recordTemplate('pages/index/index.wxml', REPORTER_TEMPLATE);
  reporter.recordTemplate('components/empty/index.wxml', '');

  const calledApis = lib.script.transformJsToMacle(
    REPORTER_SCRIPT,
    'pages/index/index.js',
  ).calledApis;
  reporter.recordScript('pages/index/index.js', calledApis);
  reporter.recordScript('common/vendor.js', calledApis);
  reporter.recordScript('pages/no-args/index.js');
  reporter.recordScript('pages/no-calls/index.js', {});

  for (const [fileName, rawJson] of REPORTER_JSON_RECORDS) reporter.recordJson(fileName, rawJson);

  reporter.recordStyle('app.wxss');
  reporter.recordStyle('pages/index/index.wxss');

  const fullBuild = await writeReportInto(path.join(root, 'full-build'));
  const firstBuildSummary = fullBuild.logs.join('\n');

  // A second build in the same plugin instance: reset() must drop everything recorded so far.
  reporter.reset();
  reporter.recordTemplate('pages/after-reset/index.wxml', '<canvas />');
  reporter.recordJson('pages/after-reset/index.json', json({ disableScroll: true }));
  const secondBuild = await writeReportInto(path.join(root, 'second-build'));

  return [
    `## reporter options: ${json(reporterOptions)}`,
    '',
    '### recorded apis (input to recordScript)',
    json(calledApis, null, 2),
    '',
    '### tree after the full build',
    fullBuild.tree,
    '',
    '### tree after reset() + one more build',
    secondBuild.tree,
    '',
    '### console.log',
    [firstBuildSummary, secondBuild.logs.join('\n')].join('\n'),
  ].join('\n');
}

function reporterCases() {
  return [
    {
      name: 'reporter-default-lan.txt',
      async compute(lib) {
        return withCleanEnv(() => withTempRoot((root) => reporterRun(lib, root, {})));
      },
    },
    {
      name: 'reporter-lan-en.txt',
      async compute(lib) {
        return withCleanEnv(() => withTempRoot((root) => reporterRun(lib, root, { lan: 'en' })));
      },
    },
    {
      name: 'reporter-constructor-defaults.txt',
      async compute(lib) {
        const reporter = new lib.reporter.MacleReporter(lib.rules);
        const proto = Object.getPrototypeOf(reporter);
        return [
          `class name: ${reporter.constructor.name}`,
          `public methods: ${Object.getOwnPropertyNames(proto)
            .filter((name) => name !== 'constructor')
            .sort()
            .join(', ')}`,
          `MacleReporter exported by name: ${typeof lib.reporter.MacleReporter}`,
          `other exports: ${json(Object.keys(lib.reporter))}`,
        ].join('\n');
      },
    },
  ];
}

/* ----------------------------------------------------------------------- h5 */

const H5_HTML = {
  'with closing head':
    '<!DOCTYPE html><html><head><title>App</title></head><body><div id="app"></div></body></html>',
  'head without closing tag': '<html><head><title>App</title><body></body></html>',
  'head with attributes (case-insensitive match)':
    '<html><HEAD lang="en"><meta charset="utf-8"></HEAD><body></body></html>',
  'no head element': '<html><body><div id="app"></div></body></html>',
};

async function h5Run(lib, root, { options, manifest, pages, html, bundle }) {
  const project = path.join(root, 'h5-project');
  const outDir = path.join(root, 'h5-out');
  if (manifest !== null) writeFile(path.join(project, 'src', 'manifest.json'), manifest);
  if (pages !== null) writeFile(path.join(project, 'src', 'pages.json'), pages);
  writeFile(path.join(project, 'sdk', 'js-sdk.min.js'), '/* fake jssdk */');
  writeFile(path.join(project, 'tools', 'vconsole.min.js'), '/* fake vconsole */');

  return withCleanEnv(() =>
    withCwd(project, async () => {
      const plugin = lib.plugin.h5({ forceH5Macle: true, ...options });
      const config = plugin.config();
      plugin.configResolved({ root: project, build: { outDir } });
      const outputBundle = bundle || {
        'index.html': { type: 'asset', fileName: 'index.html', source: html },
      };
      plugin.generateBundle.call({}, {}, outputBundle);
      const emitted = {};
      for (const key of Object.keys(outputBundle).sort(byString)) {
        const item = outputBundle[key];
        emitted[key] = { type: item.type, fileName: item.fileName, source: String(item.source) };
      }
      return (
        [
          `options: ${json(options)}`,
          `plugin:  ${plugin.name} (enforce: ${plugin.enforce})`,
          `config:  ${JSON.stringify(config)}`,
          '',
          '### bundle after generateBundle',
          json(emitted, null, 2),
        ]
          .join('\n')
          // The no-appid fallback embeds a timestamp; buildDist embeds the absolute output path.
          .replace(/macle_h5_\d+/g, 'macle_h5_<TIMESTAMP>')
          .split(root)
          .join('<TMP>')
      );
    }),
  );
}

const H5_MANIFEST = [
  '{',
  '  // jsonc comment: manifest files may contain comments',
  '  "name": "golden-h5",',
  '  "appid": "manifest-app-id",',
  '  "mp-weixin": { "appid": "wx-app-id" }',
  '}',
  '',
].join('\n');
const H5_PAGES = json({
  pages: ['pages/index/index'],
  globalStyle: {
    navigationBarTitleText: 'H5 Title',
    navigationBarBackgroundColor: '#000000',
    backgroundTextStyle: 'dark',
  },
});

function h5Cases() {
  const scenarios = [
    {
      title: 'h5-option-appid-and-name',
      options: { appid: 'option-app-id', projectName: 'OptionName', capsuleTheme: 'dark' },
      manifest: H5_MANIFEST,
      pages: H5_PAGES,
      html: H5_HTML['with closing head'],
    },
    {
      title: 'h5-appid-from-mp-weixin-manifest',
      options: {},
      manifest: H5_MANIFEST,
      pages: H5_PAGES,
      html: H5_HTML['with closing head'],
    },
    {
      title: 'h5-appid-from-root-of-manifest-name-from-manifest',
      options: {},
      manifest: json({ name: 'manifest-name', appid: 'root-app-id' }),
      pages: H5_PAGES,
      html: H5_HTML['with closing head'],
    },
    {
      title: 'h5-no-manifest-no-pages-defaults',
      options: {},
      manifest: null,
      pages: null,
      html: H5_HTML['with closing head'],
    },
    {
      title: 'h5-jssdk-and-vconsole-injected',
      options: {
        jssdkPath: 'sdk/js-sdk.min.js',
        includeVConsole: true,
        vconsolePath: 'tools/vconsole.min.js',
      },
      manifest: null,
      pages: null,
      html: H5_HTML['with closing head'],
    },
    {
      title: 'h5-vconsole-requested-but-path-missing-jssdk-path-missing',
      options: {
        jssdkPath: 'sdk/does-not-exist.js',
        includeVConsole: true,
        vconsolePath: 'tools/nope.js',
      },
      manifest: null,
      pages: null,
      html: H5_HTML['with closing head'],
    },
    {
      title: 'h5-invalid-json-manifest-and-pages',
      options: {},
      manifest: '{ not json',
      pages: 'also not json',
      html: H5_HTML['with closing head'],
    },
    {
      title: 'h5-html-head-without-closing-tag',
      options: {},
      manifest: null,
      pages: null,
      html: H5_HTML['head without closing tag'],
    },
    {
      title: 'h5-html-uppercase-head-with-attributes',
      options: {},
      manifest: null,
      pages: null,
      html: H5_HTML['head with attributes (case-insensitive match)'],
    },
    {
      title: 'h5-html-no-head-element',
      options: {},
      manifest: null,
      pages: null,
      html: H5_HTML['no head element'],
    },
    {
      title: 'h5-bundle-without-index-html',
      options: {},
      manifest: null,
      pages: null,
      bundle: {
        'assets/app.js': { type: 'chunk', fileName: 'assets/app.js', code: 'console.log(1)' },
      },
    },
    {
      title: 'h5-pages-json-without-global-style',
      options: {},
      manifest: null,
      pages: json({ pages: ['pages/index/index'] }),
      html: H5_HTML['with closing head'],
    },
  ];

  return scenarios.map((scenario) => ({
    name: `${scenario.title}.txt`,
    compute: (lib) => withTempRoot((root) => h5Run(lib, root, scenario)),
  }));
}

/* ------------------------------------------------------------------- exports */

/** Builds every golden case. `lib` is the object returned by loadLib(). */
function buildCases(lib) {
  return [
    ...templateCases(),
    ...styleCases(),
    ...scriptCases(),
    bundleSnapshotCase(),
    configMatrixCase(),
    projectConfigMatrixCase(),
    ...closeBundleCases(),
    ...reporterCases(),
    ...h5Cases(),
  ];
}

module.exports = { REPO_ROOT, LIB_DIR, FIXTURES_DIR, loadLib, buildCases };
