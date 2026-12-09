import fs from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { detectProjectFramework } from './project-detection';

function pluginConfigPath(root: string): string | undefined {
  for (const name of [
    'vite.config.ts',
    'vite.config.mts',
    'vite.config.js',
    'vite.config.mjs',
    'vite.config.cts',
    'vite.config.cjs',
  ]) {
    const configPath = path.join(root, name);
    if (fs.existsSync(configPath)) return configPath;
  }
  return undefined;
}

function replaceQuotedImport(statement: string, quote: string, pluginImport: string): string {
  const qStart = statement.indexOf(quote);
  const qEnd = statement.lastIndexOf(quote);
  if (qStart < 0 || qEnd <= qStart) return statement;
  return `${statement.slice(0, qStart + 1)}${pluginImport}${statement.slice(qEnd)}`;
}

export function addPluginToConfig(
  config: string,
  pluginImport: string,
  commonJs: boolean
): string | undefined {
  const imported = commonJs
    ? config.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\((['"])@macle(?:-community)?\/uni-mp\2\)/)
    : config.match(/import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])@macle(?:-community)?\/uni-mp\2/);
  const bundledImport = commonJs
    ? config.match(
        /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\((['"])[^'"]*macle-uni-mp\.cjs\2\)/
      )
    : config.match(
        /import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])[^'"]*macle-uni-mp\.cjs\2/
      );
  let next = config;
  let pluginName = 'macleUniPlugin';

  if (imported?.[1]) {
    pluginName = imported[1];
    if (pluginImport.startsWith('@macle')) {
      next = next.replace(imported[0], imported[0].replace(/@macle(?:-community)?\/uni-mp/, pluginImport));
    }
  } else if (bundledImport?.[1] && bundledImport[2]) {
    pluginName = bundledImport[1];
    if (pluginImport.startsWith('@macle')) {
      next = next.replace(bundledImport[0], replaceQuotedImport(bundledImport[0], bundledImport[2], pluginImport));
    }
  } else {
    const importStatement = commonJs
      ? `const ${pluginName} = require(${JSON.stringify(pluginImport)});`
      : `import ${pluginName} from ${JSON.stringify(pluginImport)};`;
    next = `${importStatement}\n${next}`;
  }

  const call = `${pluginName}({ sourceMaps: true, isAutoOpenReport: false })`;
  if (new RegExp(`\\b${pluginName}\\s*\\(`).test(next)) return next;

  const pluginsProperty = /plugins\s*:\s*\[/;
  if (pluginsProperty.test(next)) {
    return next.replace(pluginsProperty, (match) => `${match}\n      ${call},`);
  }

  const configObject =
    /(defineConfig\s*\(\s*\{|export\s+default\s*\{|module\.exports\s*=\s*\{|exports\.default\s*=\s*\{)/;
  if (configObject.test(next)) {
    return next.replace(configObject, (match) => `${match}\n  plugins: [${call}],`);
  }
  return undefined;
}

function hasInstalledUniMpPackage(root: string): boolean {
  return (
    fs.existsSync(path.join(root, 'node_modules', '@macle-community', 'uni-mp', 'package.json')) ||
    fs.existsSync(path.join(root, 'node_modules', '@macle', 'uni-mp', 'package.json'))
  );
}

export function configureProject(root: string, silent = false): string | undefined {
  const hasNpmPkg = hasInstalledUniMpPackage(root);
  const corePath = path.join(__dirname, 'macle-uni-mp.cjs');
  if (!hasNpmPkg && !fs.existsSync(corePath)) {
    if (!silent) {
      void vscode.window.showErrorMessage(
        'The bundled Macle compiler is missing. Rebuild the VS Code extension package.'
      );
    }
    return undefined;
  }
  try {
    let pluginImport = '@macle-community/uni-mp';
    if (!hasNpmPkg) {
      const projectCorePath = path.join(root, 'node_modules', '.cache', 'macle-uni-mp.cjs');
      fs.mkdirSync(path.dirname(projectCorePath), { recursive: true });
      fs.copyFileSync(corePath, projectCorePath);
      pluginImport = './node_modules/.cache/macle-uni-mp.cjs';
    }
    const configPath = pluginConfigPath(root);

    if (!configPath) {
      const newConfigPath = path.join(root, 'vite.config.mjs');
      const source = `import { defineConfig } from 'vite';\nimport macleUniPlugin from ${JSON.stringify(pluginImport)};\n\nexport default defineConfig({\n  plugins: [macleUniPlugin({ sourceMaps: true, isAutoOpenReport: false })],\n});\n`;
      fs.writeFileSync(newConfigPath, source, 'utf8');
      return newConfigPath;
    }

    const original = fs.readFileSync(configPath, 'utf8');
    const commonJs = /\.(?:cjs|cts)$/.test(configPath);
    const updated = addPluginToConfig(original, pluginImport, commonJs);
    if (!updated) {
      if (!silent) {
        void vscode.window.showErrorMessage(
          `Could not safely add the Macle plugin to ${path.basename(configPath)}. Add the bundled plugin to the Vite plugins array manually.`
        );
      }
      return undefined;
    }
    if (updated !== original) fs.writeFileSync(configPath, updated, 'utf8');
    return configPath;
  } catch (error) {
    if (!silent) {
      void vscode.window.showErrorMessage(`Could not prepare the Macle compiler: ${String(error)}`);
    }
    return undefined;
  }
}

export function ensureUniMaclePluginInjected(root: string): boolean {
  if (detectProjectFramework(root) !== 'uni-vue') return false;
  if (!fs.existsSync(path.join(root, 'package.json'))) return false;
  const configPath = pluginConfigPath(root);
  if (!configPath) return false;

  try {
    const content = fs.readFileSync(configPath, 'utf8');
    const corePath = path.join(__dirname, 'macle-uni-mp.cjs');
    const cachedPlugin = path.join(root, 'node_modules', '.cache', 'macle-uni-mp.cjs');
    const hasNpmPlugin =
      content.includes('@macle-community/uni-mp') || content.includes('@macle/uni-mp');
    if (hasNpmPlugin && hasInstalledUniMpPackage(root)) {
      return true;
    }
    const hasPlugin = content.includes('macle-uni-mp.cjs') || hasNpmPlugin;
    if (hasPlugin && fs.existsSync(cachedPlugin)) {
      if (fs.existsSync(corePath)) {
        const coreStat = fs.statSync(corePath);
        const cachedStat = fs.statSync(cachedPlugin);
        if (
          coreStat.size !== cachedStat.size ||
          !fs.readFileSync(corePath).equals(fs.readFileSync(cachedPlugin))
        ) {
          fs.copyFileSync(corePath, cachedPlugin);
        }
      }
      return true;
    }
  } catch {
    return false;
  }

  return Boolean(configureProject(root, true));
}
