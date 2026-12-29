'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { transformWxmlToMaml } = require('../../lib/core/transformers/template');
const { AssetPipeline } = require('../../lib/core/plugin/asset-pipeline');
const { MacleReporter } = require('../../lib/core/reporter/reporter');
const { apis, components, globalconfig, pageconfig } = require('../../lib/core/rules/rules');
const { collectCanvasDiagnostics } = require('../../lib/core/reporter/report-formatter');
const {
  clamp,
  clampPoolSize,
  computeSegment,
  hitTestGrid,
  createMacleCanvasContext,
  registerMacleScene,
  unregisterMacleScene,
  CssGradient,
} = require('../../lib/core/scene');

test('transformWxmlToMaml lowers <canvas> tags with id or canvas-id to <macle-scene>', () => {
  const input = '<canvas canvas-id="game" class="board"></canvas>';
  const output = transformWxmlToMaml(input);
  assert.equal(output, '<macle-scene id="game" class="board" pool-size="64"></macle-scene>');

  const selfClosing = '<canvas id="hud" pool-size="16" />';
  assert.equal(transformWxmlToMaml(selfClosing), '<macle-scene id="hud" pool-size="16" />');

  const noId = '<canvas class="raw"></canvas>';
  assert.equal(transformWxmlToMaml(noId), '<canvas class="raw"></canvas>');
});

test('collectCanvasDiagnostics reports out-of-scope Canvas 2D and WebGL patterns', () => {
  const code = `
    ctx.getImageData(0, 0, 10, 10);
    ctx.globalCompositeOperation = 'lighter';
    canvas.toDataURL('image/png');
    canvas.getContext('webgl2');
  `;
  const warnings = collectCanvasDiagnostics(code);
  assert.equal(warnings.length, 4);
  assert.deepEqual(
    warnings.map((w) => w.name),
    [
      'canvas:getImageData/putImageData',
      'canvas:globalCompositeOperation',
      'canvas:toDataURL(raster)',
      'canvas:webgl',
    ]
  );
});

test('scene math helpers compute grid hits, clamping, and segments accurately', () => {
  const rect = { left: 10, top: 20, width: 200, height: 200 };
  assert.deepEqual(hitTestGrid(10, 20, rect, 4, 4), { row: 0, col: 0 });
  assert.deepEqual(hitTestGrid(209, 219, rect, 4, 4), { row: 3, col: 3 });
  assert.equal(hitTestGrid(9, 20, rect, 4, 4), null);
  assert.equal(clamp(-1, 0, 5), 0);
  assert.equal(clampPoolSize(undefined), 32);
  assert.equal(clampPoolSize(500), 128);

  const seg = computeSegment(0, 0, 3, 4);
  assert.ok(Math.abs(seg.length - 5) < 1e-6);
  assert.ok(Math.abs(seg.midX - 1.5) < 1e-6);
  assert.ok(Math.abs(seg.midY - 2) < 1e-6);
});

test('createMacleCanvasContext flushes pooled nodes, gradients, SVG paths, and clears tail slots', () => {
  const flushes = [];
  registerMacleScene('pilot', {
    width: 300,
    height: 200,
    poolSize: 16,
    flush: (payload) => flushes.push(payload),
  });

  try {
    const ctx = createMacleCanvasContext('pilot');
    const grad = new CssGradient('linear', [0, 0, 100, 0]);
    grad.addColorStop(0, '#ff0000').addColorStop(1, '#0000ff');

    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = grad;
    ctx.fillRect(10, 20, 40, 30);
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(50, 100, 100, 0);
    ctx.stroke();

    const first = ctx.draw();
    assert.equal(flushes.length, 1);
    assert.equal(first.nodes.length, 1);
    assert.equal(first.nodes[0].opacity, 0.5);
    assert.ok(first.nodes[0].color.startsWith('linear-gradient('));
    assert.ok(first.svgDataUri.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.deepEqual(first.clearedIds, []);

    const second = ctx.draw();
    assert.equal(second.nodes.length, 0);
    assert.deepEqual(second.clearedIds, [0]);
  } finally {
    unregisterMacleScene('pilot');
  }
});

test('AssetPipeline emits common/macle-scene only when a template uses <canvas id/canvas-id>', () => {
  const reporter = new MacleReporter({ apis, components, globalconfig, pageconfig }, { isAutoOpenReport: false });
  const pipeline = new AssetPipeline();

  const plainBundle = {
    'pages/home/index.wxml': { type: 'asset', fileName: 'pages/home/index.wxml', source: '<view>hi</view>' },
    'pages/home/index.json': { type: 'asset', fileName: 'pages/home/index.json', source: '{}' },
  };
  pipeline.processBundle(plainBundle, reporter);
  assert.equal(plainBundle['common/macle-scene/index.js'], undefined);
  assert.equal(plainBundle['common/macle-scene/index.maml'], undefined);

  const canvasBundle = {
    'pages/game/index.wxml': {
      type: 'asset',
      fileName: 'pages/game/index.wxml',
      source: '<canvas canvas-id="board" mode="orbit"></canvas>',
    },
    'pages/game/index.json': {
      type: 'asset',
      fileName: 'pages/game/index.json',
      source: JSON.stringify({ navigationBarTitleText: 'Game' }),
    },
    'pages/game/index.js': {
      type: 'chunk',
      fileName: 'pages/game/index.js',
      code: "'use strict';\nconst ctx = ma.createCanvasContext('board');\nctx.fillRect(0, 0, 10, 10);",
    },
  };
  pipeline.processBundle(canvasBundle, reporter);
  assert.equal(
    canvasBundle['pages/game/index.maml'].source,
    '<macle-scene id="board" mode="orbit" pool-size="64"></macle-scene>'
  );
  assert.ok(canvasBundle['common/macle-scene/index.maml'].source.includes('<sjs src="./scene.sjs" module="scene"/>'));
  assert.ok(canvasBundle['common/macle-scene/index.js'].source.includes("wxsCallMethods: ['onSceneEvent']"));
  assert.ok(canvasBundle['common/macle-scene/index.mass'].source.includes('.ms-node'));
  assert.ok(canvasBundle['common/macle-scene/index.mass'].source.includes('msShockwave'));
  assert.ok(canvasBundle['common/macle-scene/index.maml'].source.includes('ms-shockwave'));
  assert.ok(canvasBundle['common/macle-scene/index.maml'].source.includes('ms-flash'));
  assert.ok(canvasBundle['common/macle-scene/index.maml'].source.includes('ms-debug'));
  assert.ok(canvasBundle['common/macle-scene/scene.sjs'].source.includes('onOrbitStart'));
  assert.ok(canvasBundle['common/macle-scene/runtime.js'].source.includes('createCanvasContext'));
  assert.ok(
    canvasBundle['pages/game/index.js'].code.includes(
      'ma.createCanvasContext=require("../../common/macle-scene/runtime.js").createCanvasContext'
    )
  );
  assert.ok(canvasBundle['pages/game/index.js'].code.startsWith("'use strict';"));
  assert.deepEqual(JSON.parse(canvasBundle['common/macle-scene/index.json'].source), { component: true });
  assert.deepEqual(JSON.parse(canvasBundle['pages/game/index.json'].source), {
    navigationBarTitleText: 'Game',
    usingComponents: { 'macle-scene': '../../common/macle-scene/index' },
  });
});

test('bundled lib/core/scene/runtime.js flushes styled native nodes directly to applyFrame', () => {
  const { createCanvasContext } = require('../../lib/core/scene/runtime.js');
  const frames = [];
  const fakeHost = {
    selectComponent: (sel) => {
      assert.equal(sel, '#board');
      return {
        data: { width: 320, height: 240, poolSize: 16 },
        applyFrame: (payload) => frames.push(payload),
      };
    },
  };
  const ctx = createCanvasContext('board', fakeHost);
  ctx.fillStyle = '#82c93c';
  ctx.fillRect(10, 20, 40, 30);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(10, 50, 40, 50, 50, 0);
  ctx.stroke();
  ctx.draw();

  assert.equal(frames.length, 1);
  assert.equal(frames[0].nodes.length, 1);
  assert.ok(frames[0].nodes[0].style.includes('translate3d('));
  assert.ok(frames[0].nodes[0].innerStyle.includes('#82c93c'));
  assert.ok(frames[0].svgDataUri.startsWith('data:image/svg+xml;charset=utf-8,'));
});
