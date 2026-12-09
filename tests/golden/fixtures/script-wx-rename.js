// Characterization fixture: pins the CURRENT behaviour of the wx -> ma identifier rename,
// including known defects listed under "out of scope" in docs/refactor/phase1/REFACTOR-PLAN.md.
// Do not "fix" the outputs here in phase 1.
const g = globalThis.wx || window.wx || self.wx;
globalThis.wx = newWx;
wx.$flag = true;
wx.$on('evt', handler);
typeof wx !== 'undefined' && wx.canIUse('x');
init(wx);
function withDefault(api = wx) {
  return api;
}
const tag = `${wx.getSystemInfoSync().platform}`;
const { login, request } = wx;
const apiBag = { login: wx.login, wx };
const dyn = 'chooseImage';
wx[dyn]({ count: 1 });
wx['getStorageInfoSync']();
wx?.getNetworkType?.({});
for (const k in wx) {
  target[k] = wx[k];
}
function scoped() {
  var wx = { a: 1 };
  return wx.a + wx.login;
}
class Holder {
  wx() {
    return wx.login({});
  }
}
const obj = { wx: 1, run() { return wx.scanCode({}); } };
// wx.login in a comment stays
const s = 'wx.login in a string stays';
