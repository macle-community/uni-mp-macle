// Characterization fixture: per-call-site API adapters (auth, system info, option sanitising,
// polyfills) injected around `wx.<api>(...)` calls.
function cb() {
  let out;
  wx.login({ success(res) { out = res; }, fail(e) { out = e; } });
  return out;
}
function pr() {
  return wx.login({ scopes: ['AUTH_USER'] });
}
wx.login();
function profile() {
  return wx.getUserProfile({ desc: 'd', lang: 'en', success(r) { return r.userInfo; } });
}
const a = wx.getSystemInfoSync();
wx.getSystemInfo({ success(r) { console.log(r.safeArea); } });
const dec = wx.base64ToArrayBuffer('SGVsbG8=');
const enc = wx.arrayBufferToBase64(dec);
wx.nextTick(() => { ticked = true; });
const can = wx.canIUse('button.open-type.getUserInfo');
wx.vibrateShort({ type: 'light' });
wx.vibrateLong({});
wx.reportAnalytics('purchase', { amount: 10 });
wx.request({ url: 'https://example.com', enableHttp2: true, enableCache: true, method: 'GET', responseType: 'text' });
wx.navigateTo({ url: '/pages/a/index', routeType: 'x' });
wx.showModal({ title: 't', placeholderText: 'p' });
wx.compressImage({ src: 'a.png', compressedWidth: 10, compressedHeight: 10 });
wx.getLocation({ type: 'wgs84', altitude: true, isHighAccuracy: true, highAccuracyExpireTime: 3000 });
const opts = { enableHttp2: true };
wx.request(opts);
wx.request(getOpts());
wx['login']({});
