// Characterization fixture: one bundle containing every asset kind the plugin rewrites.
'use strict';

const json = (value) => JSON.stringify(value);
const asset = (fileName, source) => ({ type: 'asset', fileName, source });
const chunk = (fileName, code) => ({ type: 'chunk', fileName, code });

module.exports = {
  'app.js': chunk('app.js', "App({ onLaunch() { wx.login({}); } });"),
  'common/vendor.js': chunk('common/vendor.js', 'const wx$1 = initWx(); wx.getSystemInfoSync();'),
  'app.wxss': asset('app.wxss', '.page { padding: 1rem; }'),
  'app.wxml': asset('app.wxml', ''),
  'app.json': asset(
    'app.json',
    json({
      pages: ['pages/index/index'],
      subpackages: [{ root: 'sub', pages: ['a/index'] }],
      window: { navigationBarTitleText: 'Golden App', backgroundTextStyle: 'light' },
      tabBar: { list: [], position: 'bottom' },
      networkTimeout: { request: 10000 },
      debug: true,
    })
  ),
  'project.config.json': asset(
    'project.config.json',
    json({ appid: 'golden-app', setting: { urlCheck: false } })
  ),
  'pages/index/index.wxml': asset(
    'pages/index/index.wxml',
    '<view wx:if="{{ok}}" bindtap="{{fn}}">hi</view>\n'
  ),
  'pages/index/index.wxss': asset('pages/index/index.wxss', '.a { margin: 0.5rem; }'),
  'pages/index/index.json': asset(
    'pages/index/index.json',
    json({ navigationBarTitleText: 'Home', backgroundColor: '#fff', usingComponents: {} })
  ),
  'utils/helper.wxs': asset('utils/helper.wxs', 'var sub = require("./sub.wxs");'),
  'pages/index/index.js.map': asset('pages/index/index.js.map', '{"version":3,"sources":[]}'),
  'static/logo.txt': asset('static/logo.txt', 'not-really-binary'),
};
