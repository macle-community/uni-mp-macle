/**
 * Auth API adapters: wx.login -> ma.getAuthCode, wx.getUserProfile -> ma.getOpenUserInfo
 *
 * The normalization logic lives in `core/domain/auth-normalize.ts` so the build-time
 * adapter and the H5 runtime bridge cannot drift apart.
 */
import {
  AUTH_RESULT_NORMALIZE_BODY_JS,
  AUTH_SCOPES_DEFAULT_JS,
  USER_PROFILE_DROP_OPTIONS_JS,
  USER_PROFILE_NORMALIZE_FUNCTION_JS,
} from '../../domain/auth-normalize';

export const MACLE_LOGIN_ADAPTER = `(function(opts) {
  var o = Object.assign({}, opts);
  ${AUTH_SCOPES_DEFAULT_JS}
  var normalize = function(res) {
    ${AUTH_RESULT_NORMALIZE_BODY_JS}
    return res;
  };
  var origSuccess = o.success;
  if (typeof origSuccess === "function") {
    o.success = function(res) {
      return origSuccess.call(this, normalize(res));
    };
  }
  var ret = ma.getAuthCode(o);
  if (ret && typeof ret.then === "function") {
    return ret.then(normalize);
  }
  return ret;
})`;

export const MACLE_USER_PROFILE_ADAPTER = `(function(opts) {
  var o = Object.assign({}, opts);
  ${USER_PROFILE_DROP_OPTIONS_JS}
  ${USER_PROFILE_NORMALIZE_FUNCTION_JS}
  var origSuccess = o.success;
  if (typeof origSuccess === "function") {
    o.success = function(res) {
      return origSuccess.call(this, normalize(res));
    };
  }
  var ret = ma.getOpenUserInfo(o);
  if (ret && typeof ret.then === "function") {
    return ret.then(normalize);
  }
  return ret;
})`;
