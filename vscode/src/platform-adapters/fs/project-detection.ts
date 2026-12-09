import fs from 'node:fs';
import path from 'node:path';

export type ProjectFramework = 'taro-react' | 'uni-vue' | 'pure-macle';

/**
 * Detects whether a workspace folder is Taro React, uni-app Vue, or Pure Macle.
 */
export function detectProjectFramework(projectRoot: string): ProjectFramework {
  const packageJsonPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(packageJsonPath)) {
    try {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const dependencies = {
        ...packageJson.dependencies,
        ...packageJson.devDependencies,
      };
      if (dependencies['@tarojs/taro'] || dependencies['@tarojs/cli']) return 'taro-react';
      if (dependencies['@dcloudio/vite-plugin-uni'] || dependencies['@dcloudio/uni-app']) return 'uni-vue';
    } catch {
      // Malformed package.json falls back to structural file markers.
    }
  }

  if (
    fs.existsSync(path.join(projectRoot, 'pages.json')) ||
    fs.existsSync(path.join(projectRoot, 'src', 'pages.json'))
  ) {
    return 'uni-vue';
  }

  if (
    fs.existsSync(path.join(projectRoot, 'project.config.json')) ||
    (fs.existsSync(path.join(projectRoot, 'app.json')) &&
      (fs.existsSync(path.join(projectRoot, 'app.mass')) || fs.existsSync(path.join(projectRoot, 'app.js'))))
  ) {
    return 'pure-macle';
  }

  return 'uni-vue';
}
