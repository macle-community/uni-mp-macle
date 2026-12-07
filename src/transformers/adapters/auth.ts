/**
 * Auth API adapters: wx.login -> ma.getAuthCode, wx.getUserProfile -> ma.getOpenUserInfo
 */

export const MACLE_LOGIN_ADAPTER = `(function(opts) {
  var o = Object.assign({}, opts);
  if (!Array.isArray(o.scopes) || o.scopes.length === 0) {
    o.scopes = ["AUTH_BASE"];
  }
  var normalize = function(res) {
    if (res && typeof res === "object") {
      if (res.authCode && !res.code) res.code = res.authCode;
      if (res.code && !res.authCode) res.authCode = res.code;
    }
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
  delete o.lang;
  delete o.desc;
  var normalize = function(res) {
    if (res && typeof res === "object") {
      var info = res.userInfo && typeof res.userInfo === "object" ? res.userInfo : {};
      res.userInfo = Object.assign({ nickName: "", avatarUrl: "", country: "" }, info);
    }
    return res;
  };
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
