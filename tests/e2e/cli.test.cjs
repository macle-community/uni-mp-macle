const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  MACLE_MP_TARGET,
  MACLE_H5_TARGET,
  buildUniInvocation,
  resolveUniBinary,
} = require('../../lib/apps/cli/runner');

test('buildUniInvocation configures mp-macle and h5-macle dev/build invocations without shell:true', () => {
  const mpDev = buildUniInvocation(MACLE_MP_TARGET, [], '/workspace/app', {}, 'linux');
  assert.equal(mpDev.command, '/workspace/app/node_modules/.bin/uni');
  assert.deepEqual(mpDev.args, ['-p', 'mp-weixin']);
  assert.equal(mpDev.env.UNI_PLATFORM, 'mp-weixin');
  assert.equal(mpDev.env.UNI_CUSTOM_PLATFORM, 'mp-macle');
  assert.equal(mpDev.env.UNI_OUTPUT_DIR, '/workspace/app/dist/dev/mp-macle');
  assert.equal(mpDev.env.NODE_ENV, 'development');

  const h5Build = buildUniInvocation(MACLE_H5_TARGET, ['build'], '/workspace/app', {}, 'linux');
  assert.equal(h5Build.command, '/workspace/app/node_modules/.bin/uni');
  assert.deepEqual(h5Build.args, ['build', '-p', 'h5']);
  assert.equal(h5Build.env.UNI_PLATFORM, 'h5');
  assert.equal(h5Build.env.UNI_CUSTOM_PLATFORM, 'h5-macle');
  assert.equal(h5Build.env.UNI_OUTPUT_DIR, '/workspace/app/dist/build/h5-macle');
  assert.equal(h5Build.env.NODE_ENV, 'production');

  const winBin = resolveUniBinary('/app', 'win32');
  assert.match(winBin, /uni\.cmd$/);
  const winBuild = buildUniInvocation(MACLE_MP_TARGET, ['build'], '/app', { ComSpec: 'cmd.exe' }, 'win32');
  // Windows now spawns the binary directly, not via cmd.exe /d /c.
  assert.equal(winBuild.command, winBin);
  assert.deepEqual(winBuild.args, ['build', '-p', 'mp-weixin']);
  assert.equal(winBuild.env.UNI_PLATFORM, 'mp-weixin');
  assert.equal(winBuild.env.UNI_CUSTOM_PLATFORM, 'mp-macle');
});

test('bin/uni-macle.js and bin/uni-macle-h5.js smoke test with fake uni binary and zero DEP0190 warnings', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'macle-cli-test-'));
  try {
    const binDir = path.join(tmpDir, 'node_modules', '.bin');
    fs.mkdirSync(binDir, { recursive: true });
    const fakeUni = path.join(binDir, 'uni');
    fs.writeFileSync(
      fakeUni,
      `#!/usr/bin/env node\nconsole.log(JSON.stringify({ argv: process.argv.slice(2), platform: process.env.UNI_CUSTOM_PLATFORM, mode: process.env.NODE_ENV }));\n`,
      { mode: 0o755 }
    );

    const mpBin = path.resolve(__dirname, '../..', 'bin', 'uni-macle.js');
    const h5Bin = path.resolve(__dirname, '../..', 'bin', 'uni-macle-h5.js');

    const mpRes = spawnSync(process.execPath, [mpBin, 'build'], { cwd: tmpDir, encoding: 'utf8' });
    assert.equal(mpRes.status, 0);
    assert.equal(mpRes.stderr.includes('DEP0190'), false);
    assert.deepEqual(JSON.parse(mpRes.stdout.trim()), {
      argv: ['build', '-p', 'mp-weixin'],
      platform: 'mp-macle',
      mode: 'production',
    });

    const h5Res = spawnSync(process.execPath, [h5Bin], { cwd: tmpDir, encoding: 'utf8' });
    assert.equal(h5Res.status, 0);
    assert.equal(h5Res.stderr.includes('DEP0190'), false);
    assert.deepEqual(JSON.parse(h5Res.stdout.trim()), {
      argv: ['-p', 'h5'],
      platform: 'h5-macle',
      mode: 'development',
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
