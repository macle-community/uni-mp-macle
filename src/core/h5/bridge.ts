/**
 * Runtime bridge injected into Uni-App H5 builds for Macle H5 Mini Programs.
 * When window.ma (Macle JSSDK) is present, bridges native capabilities onto global uni.
 *
 * Auth normalization comes from `core/domain/auth-normalize.ts`, shared with the
 * build-time adapters in `transformers/adapters/auth.ts`.
 */
import {
  AUTH_RESULT_NORMALIZE_BODY_JS,
  AUTH_SCOPES_DEFAULT_JS,
  USER_PROFILE_DROP_OPTIONS_JS,
  USER_PROFILE_NORMALIZE_BODY_JS,
} from '../domain/auth-normalize';

export const MACLE_H5_BRIDGE_SCRIPT = `(function(global) {
  function getMa() {
    return global.ma || (global.window && global.window.ma);
  }

  function promisifyMa(fn, normalize) {
    return function(opts) {
      var o = Object.assign({}, opts);
      return new Promise(function(resolve, reject) {
        var origSuccess = o.success;
        var origFail = o.fail;
        var origComplete = o.complete;
        o.success = function(res) {
          var out = typeof normalize === "function" ? normalize(res) : res;
          if (typeof origSuccess === "function") origSuccess.call(this, out);
          resolve(out);
        };
        o.fail = function(err) {
          if (typeof origFail === "function") origFail.call(this, err);
          reject(err);
        };
        o.complete = function(res) {
          if (typeof origComplete === "function") origComplete.call(this, res);
        };
        try {
          fn(o);
        } catch (err) {
          if (typeof origFail === "function") origFail(err);
          reject(err);
        }
      });
    };
  }

  function patchUni() {
    var ma = getMa();
    var uniObj = global.uni;
    if (!ma || !uniObj || uniObj.__macleH5Patched) return;
    uniObj.__macleH5Patched = true;

    if (typeof ma.getAuthCode === "function") {
      uniObj.login = function(opts) {
        var o = Object.assign({}, opts);
        ${AUTH_SCOPES_DEFAULT_JS}
        return promisifyMa(ma.getAuthCode.bind(ma), function(res) {
          ${AUTH_RESULT_NORMALIZE_BODY_JS}
          return res;
        })(o);
      };
    }

    if (typeof ma.getOpenUserInfo === "function") {
      uniObj.getUserProfile = function(opts) {
        var o = Object.assign({}, opts);
        ${USER_PROFILE_DROP_OPTIONS_JS}
        return promisifyMa(ma.getOpenUserInfo.bind(ma), function(res) {
          ${USER_PROFILE_NORMALIZE_BODY_JS}
          return res;
        })(o);
      };
    }

    var directAsyncApis = [
      "scanCode",
      "chooseImage",
      "chooseVideo",
      "previewImage",
      "getLocation",
      "getNetworkType",
      "setClipboardData",
      "getClipboardData",
      "navigateToMiniProgram",
      "openDocument",
      "saveImage"
    ];
    for (var i = 0; i < directAsyncApis.length; i++) {
      (function(name) {
        if (typeof ma[name] === "function") {
          uniObj[name] = promisifyMa(ma[name].bind(ma));
        }
      })(directAsyncApis[i]);
    }

    if (ma.miniProgram && typeof ma.miniProgram.close === "function") {
      uniObj.exitMiniProgram = function(opts) {
        return promisifyMa(ma.miniProgram.close.bind(ma.miniProgram))(opts);
      };
    }

    if (typeof ma.getSystemInfoSync === "function") {
      var origGetSystemInfoSync = uniObj.getSystemInfoSync;
      uniObj.getSystemInfoSync = function() {
        try {
          var maInfo = ma.getSystemInfoSync();
          if (maInfo && typeof maInfo === "object") return maInfo;
        } catch (_) {}
        return typeof origGetSystemInfoSync === "function" ? origGetSystemInfoSync.call(uniObj) : {};
      };
    }
  }

  if (typeof global.addEventListener === "function") {
    global.addEventListener("DOMContentLoaded", patchUni);
  }
  patchUni();
})(typeof globalThis !== "undefined" ? globalThis : window);
`;
