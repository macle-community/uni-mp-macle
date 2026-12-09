// Patterns taken from uni-app's mp-weixin runtime: platform globals are reassigned and copied.
function createApp(vm) {
  return { vm };
}
function createPage(options) {
  return Page(parsePage(options));
}
function parsePage(o) {
  return Object.assign({ data: {} }, o);
}
function createComponent(o) {
  return Component(o);
}
wx.createApp = global.createApp = createApp;
wx.createPage = global.createPage = createPage;
wx.createComponent = global.createComponent = createComponent;
wx.__uni_console__ = true;
wx.$onErrorHandlers = wx.$onErrorHandlers || [];
wx.getAppBaseInfo = wx.getSystemInfoSync;
const newWx = {};
for (const key in wx) {
  if (isWxKey(key)) {
    newWx[key] = wx[key];
  }
}
globalThis.wx = newWx;
const platform = wx;
platform.login({});
Page({ onLoad() { platform.getSystemInfoSync(); } });
