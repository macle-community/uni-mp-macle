/**
 * System info API adapters: synthesize missing safeArea / platform fields on Macle
 */

const NORMALIZE_SYSTEM_INFO_HELPER = `var normalize = function(res) {
    if (!res || typeof res !== "object") return res;
    if (!res.safeArea) {
      var top = typeof res.statusBarHeight === "number" ? res.statusBarHeight : 0;
      var width = typeof res.windowWidth === "number" ? res.windowWidth : (typeof res.screenWidth === "number" ? res.screenWidth : 0);
      var height = typeof res.screenHeight === "number" ? res.screenHeight : (typeof res.windowHeight === "number" ? res.windowHeight : 0);
      res.safeArea = { left: 0, right: width, top: top, bottom: height, width: width, height: Math.max(0, height - top) };
    }
    if (!res.platform && typeof res.system === "string") {
      var sys = res.system.toLowerCase();
      res.platform = sys.indexOf("ios") >= 0 ? "ios" : (sys.indexOf("android") >= 0 ? "android" : "unknown");
    }
    return res;
  };`;

export const MACLE_SYSTEM_INFO_SYNC_ADAPTER = `(function() {
  ${NORMALIZE_SYSTEM_INFO_HELPER}
  return normalize(ma.getSystemInfoSync());
})`;

export const MACLE_SYSTEM_INFO_ADAPTER = `(function(opts) {
  ${NORMALIZE_SYSTEM_INFO_HELPER}
  var o = Object.assign({}, opts);
  var origSuccess = o.success;
  if (typeof origSuccess === "function") {
    o.success = function(res) {
      return origSuccess.call(this, normalize(res));
    };
  }
  var ret = ma.getSystemInfo(o);
  if (ret && typeof ret.then === "function") {
    return ret.then(normalize);
  }
  return ret;
})`;
