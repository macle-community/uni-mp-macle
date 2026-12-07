#!/usr/bin/env node
'use strict';

const { spawn } = require('child_process');
const path = require('path');

const args = process.argv.slice(2);
const isBuild = args.includes('build');
const mode = isBuild ? 'build' : 'dev';
const uniArgs = isBuild ? ['build', '-p', 'h5'] : ['-p', 'h5'];

const env = {
  ...process.env,
  UNI_PLATFORM: 'h5',
  UNI_CUSTOM_PLATFORM: 'h5-macle',
  UNI_OUTPUT_DIR: path.resolve(process.cwd(), `dist/${mode}/h5-macle`),
  NODE_ENV: isBuild ? 'production' : 'development',
};

const uniBin = path.resolve(process.cwd(), 'node_modules/.bin/uni');
const child = spawn(uniBin, uniArgs, {
  stdio: 'inherit',
  shell: true,
  env,
});

child.on('exit', (code) => {
  process.exit(code || 0);
});
