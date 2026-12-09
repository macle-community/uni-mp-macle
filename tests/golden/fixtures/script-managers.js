// Characterization fixture: manager/context-instance tracking (wx.getXManager().method(...)).
function readIt() {
  const fs = wx.getFileSystemManager();
  fs.readFile({ filePath: 'a.txt', encoding: 'utf8' });
  fs.writeFileSync('b.txt', 'x');
  const rec = wx.getRecorderManager();
  rec.start({ duration: 1000 });
  rec.onStop(() => {});
  let task = wx.downloadFile({ url: 'https://x/y.zip' });
  task.onProgressUpdate(() => {});
  const cam = wx.createCameraContext();
  cam.setZoom({ zoom: 2 });
  const vid = wx.createVideoContext('v', this);
  vid.play();
  const audio = wx.createAudioContext('a');
  audio.setSrc('x.mp3');
  const q = wx.createSelectorQuery();
  q.select('#a').boundingClientRect();
  const map = wx.createMapContext('m');
  map.addMarkers({ markers: [] });
  const upd = wx.getUpdateManager();
  upd.applyUpdate();
}
function lookalike() {
  const fs = { readFile(o) { return o; } };
  fs.readFile({ filePath: 'y' });
}
let late;
function assignLater() {
  late = wx.getFileSystemManager();
  late.readdir('x');
}
function reassigned() {
  let t = wx.getRecorderManager();
  t = { start() {} };
  t.start({ duration: 1 });
}
const other = makeFs();
other.readFile({ filePath: 'z' });
wx.getRecorderManager().stop();
