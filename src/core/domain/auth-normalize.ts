/**
 * Canonical WeChat→Macle auth normalization logic.
 *
 * The same behavior was previously written out twice as embedded JS string literals:
 * once in `transformers/adapters/auth.ts` (`MACLE_LOGIN_ADAPTER` /
 * `MACLE_USER_PROFILE_ADAPTER`, applied at build time by the Babel visitor) and once
 * in `h5/bridge.ts` (`uniObj.login` / `uniObj.getUserProfile`, applied at H5 runtime).
 * The two copies could drift, so a normalization fix in one path silently missed the
 * other.
 *
 * The snippets below are the single source for both paths. `*_BODY_JS` holds the bare
 * statements (for inlining into an existing callback); `*_FUNCTION_JS` wraps the same
 * statements in a `normalize` helper for call sites that need it more than once.
 */

/** Statements that alias `code`/`authCode` on a Macle auth result. */
export const AUTH_RESULT_NORMALIZE_BODY_JS = `if (res && typeof res === "object") {
  if (res.authCode && !res.code) res.code = res.authCode;
  if (res.code && !res.authCode) res.authCode = res.code;
}`;

/** Statements that default a login request's `scopes` array. */
export const AUTH_SCOPES_DEFAULT_JS = `if (!Array.isArray(o.scopes) || o.scopes.length === 0) {
  o.scopes = ["AUTH_BASE"];
}`;

/** Statements that fill in a `getUserProfile` result's `userInfo` shape. */
export const USER_PROFILE_NORMALIZE_BODY_JS = `if (res && typeof res === "object") {
  var info = res.userInfo && typeof res.userInfo === "object" ? res.userInfo : {};
  res.userInfo = Object.assign({ nickName: "", avatarUrl: "", country: "" }, info);
}`;

/** `userInfo` normalization wrapped in a reusable `normalize(res)` helper. */
export const USER_PROFILE_NORMALIZE_FUNCTION_JS = `var normalize = function(res) {
  ${USER_PROFILE_NORMALIZE_BODY_JS}
  return res;
};`;

/** Option keys dropped from a `getUserProfile` request before calling Macle. */
export const USER_PROFILE_DROPPED_OPTIONS = ['lang', 'desc'] as const;

/** `delete o.<key>;` statements for {@link USER_PROFILE_DROPPED_OPTIONS}. */
export const USER_PROFILE_DROP_OPTIONS_JS = USER_PROFILE_DROPPED_OPTIONS.map(
  (key) => `delete o.${key};`
).join('\n');
