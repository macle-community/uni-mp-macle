/**
 * Rewrites `project.config.json` so the es5/es6 settings match the Macle build options.
 *
 * Behaviour contract (characterised by tests/golden/plugin-project-config-matrix.txt):
 * - An explicit `es5` option overrides both flags (`es6` becomes its negation).
 * - Without an explicit option, `es6` defaults to true and `es5` to !es6, but existing
 *   boolean values are preserved.
 * - Anything unparseable or non-object-shaped is returned untouched.
 */
export function transformProjectConfig(rawSource: string, es5Option?: boolean): string {
  try {
    const cfg: unknown = JSON.parse(rawSource);
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return rawSource;

    const projectConfig = cfg as Record<string, unknown>;
    const setting =
      projectConfig.setting && typeof projectConfig.setting === 'object'
        ? (projectConfig.setting as Record<string, unknown>)
        : {};

    if (typeof es5Option === 'boolean') {
      setting.es5 = es5Option;
      setting.es6 = !es5Option;
    } else {
      if (typeof setting.es6 !== 'boolean') setting.es6 = true;
      if (typeof setting.es5 !== 'boolean') setting.es5 = !setting.es6;
    }

    projectConfig.setting = setting;
    return JSON.stringify(projectConfig, null, 2);
  } catch {
    return rawSource;
  }
}
