/**
 * Pure-JS polyfill adapters for APIs that may be absent on older Macle versions.
 * Each adapter delegates to ma.<api> when available at runtime and falls back to pure JS.
 */

export const MACLE_BASE64_TO_ARRAY_BUFFER_ADAPTER = `(function(base64) {
  if (typeof ma !== "undefined" && typeof ma.base64ToArrayBuffer === "function") {
    return ma.base64ToArrayBuffer(base64);
  }
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var str = String(base64 || "").replace(/[^A-Za-z0-9+/]/g, "");
  var len = str.length;
  var byteLen = Math.floor((len * 3) / 4);
  var bytes = new Uint8Array(Math.max(0, byteLen));
  var p = 0;
  for (var i = 0; i < len; i += 4) {
    var e1 = chars.indexOf(str.charAt(i));
    var e2 = chars.indexOf(str.charAt(i + 1));
    var e3 = chars.indexOf(str.charAt(i + 2));
    var e4 = chars.indexOf(str.charAt(i + 3));
    var n = (e1 << 18) | (e2 << 12) | ((e3 & 63) << 6) | (e4 & 63);
    if (p < byteLen) bytes[p++] = (n >> 16) & 255;
    if (p < byteLen) bytes[p++] = (n >> 8) & 255;
    if (p < byteLen) bytes[p++] = n & 255;
  }
  return bytes.buffer;
})`;

export const MACLE_ARRAY_BUFFER_TO_BASE64_ADAPTER = `(function(buffer) {
  if (typeof ma !== "undefined" && typeof ma.arrayBufferToBase64 === "function") {
    return ma.arrayBufferToBase64(buffer);
  }
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var bytes = buffer instanceof Uint8Array
    ? buffer
    : (ArrayBuffer.isView(buffer)
        ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        : new Uint8Array(buffer || 0));
  var out = "";
  for (var i = 0; i < bytes.length; i += 3) {
    var b1 = bytes[i];
    var b2 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    var b3 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    var n = (b1 << 16) | (b2 << 8) | b3;
    out += chars.charAt((n >> 18) & 63);
    out += chars.charAt((n >> 12) & 63);
    out += i + 1 < bytes.length ? chars.charAt((n >> 6) & 63) : "=";
    out += i + 2 < bytes.length ? chars.charAt(n & 63) : "=";
  }
  return out;
})`;

export const MACLE_NEXT_TICK_ADAPTER = `(function(cb) {
  if (typeof ma !== "undefined" && typeof ma.nextTick === "function") {
    return ma.nextTick(cb);
  }
  if (typeof cb !== "function") return;
  if (typeof Promise === "function") {
    return Promise.resolve().then(cb);
  }
  return setTimeout(cb, 0);
})`;

export const MACLE_CAN_I_USE_ADAPTER = `(function(schema) {
  if (typeof ma !== "undefined" && typeof ma.canIUse === "function") {
    return ma.canIUse(schema);
  }
  return false;
})`;

function buildSafeNoopAsyncAdapter(apiName: string): string {
  return `(function(opts) {
  if (typeof ma !== "undefined" && typeof ma.${apiName} === "function") {
    return ma.${apiName}(opts);
  }
  var res = { errMsg: "${apiName}:ok" };
  if (opts && typeof opts.success === "function") opts.success(res);
  if (opts && typeof opts.complete === "function") opts.complete(res);
  return typeof Promise === "function" ? Promise.resolve(res) : undefined;
})`;
}

export const MACLE_VIBRATE_SHORT_ADAPTER = buildSafeNoopAsyncAdapter('vibrateShort');
export const MACLE_VIBRATE_LONG_ADAPTER = buildSafeNoopAsyncAdapter('vibrateLong');

export const MACLE_REPORT_ANALYTICS_ADAPTER = `(function(eventName, data) {
  if (typeof ma !== "undefined" && typeof ma.reportAnalytics === "function") {
    return ma.reportAnalytics(eventName, data);
  }
  if (typeof ma !== "undefined" && typeof ma.reportEvent === "function") {
    return ma.reportEvent({ eventId: String(eventName || ""), data: data || {} });
  }
})`;
