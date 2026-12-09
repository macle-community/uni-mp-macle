import * as vscode from 'vscode';

export interface TaroInitOptions {
  description: string;
  typescript: boolean;
  buildEs5: boolean;
  css: 'Sass' | 'Less' | 'Stylus' | 'None';
  compiler: 'Webpack5' | 'Vite';
  npm: 'npm' | 'pnpm' | 'yarn';
}

export async function promptTaroInitOptions(projectName: string): Promise<TaroInitOptions | undefined> {
  const description = await vscode.window.showInputBox({
    title: 'Taro Project Description',
    prompt: 'Enter a short project description',
    value: `${projectName} Taro React mini program`,
  });
  if (description === undefined) return undefined;

  const tsPick = await vscode.window.showQuickPick(
    [
      { label: 'Yes (TypeScript)', value: true },
      { label: 'No (JavaScript)', value: false },
    ],
    { title: 'Use TypeScript?', placeHolder: 'Select language' }
  );
  if (!tsPick) return undefined;

  const cssPick = await vscode.window.showQuickPick(
    [
      { label: 'Less', value: 'Less' as const },
      { label: 'Sass', value: 'Sass' as const },
      { label: 'Stylus', value: 'Stylus' as const },
      { label: 'None', value: 'None' as const },
    ],
    { title: 'CSS Preprocessor', placeHolder: 'Select CSS preprocessor' }
  );
  if (!cssPick) return undefined;

  const compilerPick = await vscode.window.showQuickPick(
    [
      { label: 'Webpack5', value: 'Webpack5' as const },
      { label: 'Vite', value: 'Vite' as const },
    ],
    { title: 'Build Compiler', placeHolder: 'Select bundler / compiler' }
  );
  if (!compilerPick) return undefined;

  const npmPick = await vscode.window.showQuickPick(
    [
      { label: 'npm', value: 'npm' as const },
      { label: 'pnpm', value: 'pnpm' as const },
      { label: 'yarn', value: 'yarn' as const },
    ],
    { title: 'Package Manager', placeHolder: 'Select package manager' }
  );
  if (!npmPick) return undefined;

  const es5Pick = await vscode.window.showQuickPick(
    [
      { label: 'No (Recommended)', value: false },
      { label: 'Yes (Compile to ES5)', value: true },
    ],
    { title: 'Compile to ES5?', placeHolder: 'Choose whether to transpile to ES5' }
  );
  if (!es5Pick) return undefined;

  return {
    description: description.trim() || `${projectName} Taro React mini program`,
    typescript: tsPick.value,
    buildEs5: es5Pick.value,
    css: cssPick.value,
    compiler: compilerPick.value,
    npm: npmPick.value,
  };
}

export function buildTaroCliArgs(
  npxArgs: string[],
  projectName: string,
  taroOpts: TaroInitOptions
): string[] {
  return [
    ...npxArgs,
    '--yes',
    '@tarojs/cli',
    'init',
    projectName,
    '--name',
    projectName,
    '--description',
    taroOpts.description,
    taroOpts.typescript ? '--typescript' : '--no-typescript',
    taroOpts.buildEs5 ? '--build-es5' : '--no-build-es5',
    '--framework',
    'React',
    '--compiler',
    taroOpts.compiler,
    '--css',
    taroOpts.css,
    '--npm',
    taroOpts.npm,
    '--template',
    'default',
    '--autoInstall',
  ];
}
